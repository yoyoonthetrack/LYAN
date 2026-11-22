#!/usr/bin/env node
'use strict';

/*
 * Vérifie les réglages Auth PUBLICS de la nouvelle Production, par le point /auth/v1/settings.
 * Lecture seule, sans jeton d'administration : seule la clé publiable du projet est nécessaire.
 * Les secrets (clients OAuth, SMTP, clé Apple) et l'URL du site ne sont pas exposés par ce point :
 * ils se vérifient dans le tableau de bord, voir docs/NEW_PRODUCTION_AUTH_ADMIN_PLAN.md.
 *
 * Phases :
 *   prepare  OWNER pas encore connecté : Google actif, inscriptions ouvertes (la première connexion Google en a besoin)
 *   locked   OWNER attribué, LYANN pas ouvert au public : inscriptions fermées
 *   public   ouverture : inscriptions ouvertes, Google et Apple actifs
 *
 * Usage :
 *   LYANN_NEW_PROD_PUBLISHABLE_KEY=... node scripts/verify-new-production-auth.js --phase prepare
 * La clé n'est jamais imprimée. Sortie : PASS|FAIL|réglage|attendu|constaté, code 0 seulement si tout est PASS.
 */

const NEW_PRODUCTION_REF = 'bmbmdnytctdxktwjmmqn';
const FORBIDDEN_REFS = {
    gzispjfoywklpqatjyop: 'ancienne Production',
    tdktfbtqceldlaeqjtow: 'Staging'
};

const PHASES = {
    prepare: { providers: ['email', 'google'], disable_signup: false },
    locked: { providers: ['email', 'google'], disable_signup: true },
    public: { providers: ['apple', 'email', 'google'], disable_signup: false }
};

function refFromUrl(value) {
    try {
        const match = new URL(String(value || '')).hostname.match(/^([a-z0-9]+)\.supabase\.co$/i);
        return match ? match[1].toLowerCase() : '';
    } catch (_) {
        return '';
    }
}

function assertTarget(url) {
    const ref = refFromUrl(url);
    if (!ref) throw new Error('URL de projet invalide');
    if (FORBIDDEN_REFS[ref]) throw new Error('refusé : cette URL est celle de ' + FORBIDDEN_REFS[ref]);
    if (ref !== NEW_PRODUCTION_REF) throw new Error('refusé : seul ' + NEW_PRODUCTION_REF + ' est vérifié par ce script');
    return ref;
}

function evaluate(settings, phase) {
    const expected = PHASES[phase];
    if (!expected) throw new Error('phase inconnue : ' + phase);
    const external = (settings && settings.external) || {};
    const enabled = Object.keys(external).filter((key) => external[key] === true).sort();
    const rows = [
        ['fournisseurs actifs', expected.providers.join(','), enabled.join(',')],
        ['inscriptions fermées (disable_signup)', String(expected.disable_signup), String(Boolean(settings && settings.disable_signup))],
        ['confirmation de l\'adresse e-mail exigée (mailer_autoconfirm faux)', 'false', String(Boolean(settings && settings.mailer_autoconfirm))],
        ['SAML', 'false', String(Boolean(settings && settings.saml_enabled))]
    ];
    return rows.map(([name, wanted, actual]) => ({ name, expected: wanted, actual, ok: wanted === actual }));
}

async function fetchSettings(url, key, fetchImpl = fetch) {
    const response = await fetchImpl(String(url).replace(/\/$/, '') + '/auth/v1/settings', { headers: { apikey: key } });
    if (!response.ok) throw new Error('réponse ' + response.status + ' du point /auth/v1/settings');
    return response.json();
}

async function main(argv = process.argv.slice(2)) {
    const at = argv.indexOf('--phase');
    const phase = at >= 0 ? argv[at + 1] : '';
    const key = process.env.LYANN_NEW_PROD_PUBLISHABLE_KEY || '';
    const url = process.env.LYANN_NEW_PROD_URL || 'https://' + NEW_PRODUCTION_REF + '.supabase.co';
    if (!PHASES[phase]) { console.error('Usage : --phase prepare|locked|public'); return 2; }
    if (!key) { console.error('LYANN_NEW_PROD_PUBLISHABLE_KEY est requis (clé publiable du projet).'); return 2; }
    try {
        assertTarget(url);
        const rows = evaluate(await fetchSettings(url, key), phase);
        for (const r of rows) console.log((r.ok ? 'PASS' : 'FAIL') + '|' + r.name + '|' + r.expected + '|' + r.actual);
        return rows.every((r) => r.ok) ? 0 : 1;
    } catch (error) {
        console.error('ERREUR : ' + String(error.message).replace(key, '<clé>'));
        return 2;
    }
}

module.exports = { assertTarget, evaluate, fetchSettings, refFromUrl, PHASES, NEW_PRODUCTION_REF };
if (require.main === module) main().then((code) => { process.exitCode = code; });
