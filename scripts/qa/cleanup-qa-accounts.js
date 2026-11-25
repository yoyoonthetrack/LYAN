#!/usr/bin/env node
'use strict';

/*
 * Nettoyage contrôlé du périmètre QA sur la nouvelle Production — PRÉPARÉ, NON EXÉCUTÉ.
 * Ne supprime QUE les comptes dont les métadonnées portent account_origin = 'lyann_qa' (posées par create-qa-accounts.js).
 * Aucun autre compte, aucune annonce hors de ces comptes, jamais le propriétaire ni le support. SIMULATION par défaut.
 *   node scripts/qa/cleanup-qa-accounts.js [--execute]
 * Ce chemin ne convient qu'à des comptes SANS activité (aucun message, devis ni paiement : les protections de la base refusent la
 * suppression, et le compte est alors signalé « BLOCKED » et conservé). Pour des comptes qui ont servi à un parcours complet :
 * scripts/qa/purge-qa-perimeter.sh (suppression transactionnelle de tout le périmètre, testée sur une base réelle locale).
 * Avant : scripts/new-production-psql.sh -f scripts/sql/production-qa-perimeter-report.sql
 * Après : fermer la fenêtre (qa-signup-window.sh close, clear) et relancer le rapport.
 */

const { assertTarget, refFromUrl, NEW_PRODUCTION_REF } = require('../verify-new-production-auth');
const { assertServiceKey, readServiceKeyDetailed, SUPPORT_EMAIL } = require('../create-support-account');

const mask = (email) => String(email).slice(0, 2) + '***@' + String(email).split('@')[1];

async function cleanupQaAccounts({ projectUrl, key, execute, fetchImpl = fetch }) {
    assertTarget(projectUrl);
    assertServiceKey(key);
    const base = String(projectUrl).replace(/\/$/, '') + '/auth/v1/admin';
    const headers = { apikey: key, 'content-type': 'application/json' };
    if (!/^sb_secret_/.test(key)) headers.authorization = 'Bearer ' + key;
    const listed = await fetchImpl(base + '/users?page=1&per_page=200', { headers });
    if (!listed.ok) throw new Error('lecture des comptes refusée (' + listed.status + ')');
    const body = await listed.json();
    const users = Array.isArray(body) ? body : (body.users || []);
    const targets = users.filter((u) => (u.user_metadata || {}).account_origin === 'lyann_qa'
        && String(u.email || '').toLowerCase() !== SUPPORT_EMAIL
        && !(u.app_metadata && u.app_metadata.provider === 'google'));
    const out = [];
    for (const u of targets) {
        if (!execute) { out.push({ email: mask(u.email), state: 'DRY_RUN' }); continue; }
        const res = await fetchImpl(base + '/users/' + encodeURIComponent(u.id), { method: 'DELETE', headers });
        out.push({ email: mask(u.email), state: res.ok ? 'DELETED' : 'BLOCKED_' + res.status });
    }
    return { scanned: users.length, results: out };
}

async function main(argv = process.argv.slice(2)) {
    const execute = argv.includes('--execute');
    const projectUrl = process.env.LYANN_NEW_PROD_URL || 'https://' + NEW_PRODUCTION_REF + '.supabase.co';
    const { key, why } = readServiceKeyDetailed();
    if (!key) { console.error('ERREUR : clé de service absente : ' + why); return 2; }
    try {
        const { scanned, results } = await cleanupQaAccounts({ projectUrl, key, execute });
        results.forEach((r) => console.log(`${r.state}|${r.email}`));
        console.log(`comptes examinés : ${scanned} ; périmètre QA : ${results.length} ; projet ${refFromUrl(projectUrl)}${execute ? '' : ' — SIMULATION'}`);
        return results.some((r) => /^BLOCKED/.test(r.state)) ? 1 : 0;
    } catch (error) {
        console.error('ERREUR : ' + String(error.message).split(key).join('<clé>'));
        return 2;
    }
}

module.exports = { cleanupQaAccounts };
if (require.main === module) main().then((code) => { process.exitCode = code; });
