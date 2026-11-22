#!/usr/bin/env node
'use strict';

/*
 * Crée le compte support aide@lyann.app par l'API d'administration Auth de Supabase (GoTrue), pas par écriture dans auth.*.
 * GoTrue pose lui-même l'utilisateur, l'identité e-mail et le hachage du mot de passe.
 *
 * Par défaut : SIMULATION, aucune écriture. Il faut --execute pour créer, et l'autorisation du propriétaire du projet.
 *   node scripts/create-support-account.js            (simulation : lit seulement)
 *   node scripts/create-support-account.js --execute  (crée)
 * Clé : variable LYANN_NEW_PROD_SERVICE_ROLE_KEY, sinon Trousseau macOS (service lyann-supabase-service-role-newprod, compte lyann).
 * Recommandé : une clé secrète dédiée (sb_secret_..., nommée support-bootstrap), supprimée après usage ; sinon la clé service_role. Elle n'est jamais imprimée. Le mot de passe est aléatoire, jamais affiché, jamais écrit : personne ne le connaît.
 *
 * Suite : scripts/sql/production-finalize-support-account.sql puis production-verify-support-account.sql.
 */

const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { assertTarget, refFromUrl, NEW_PRODUCTION_REF } = require('./verify-new-production-auth');

const SUPPORT_ID = 'a1e00000-1ea1-4000-8000-000000000001';
const SUPPORT_EMAIL = 'aide@lyann.app';
const KEYCHAIN_SERVICE = 'lyann-supabase-service-role-newprod';

function jwtClaims(token) {
    try { return JSON.parse(Buffer.from(String(token).split('.')[1], 'base64url').toString('utf8')); } catch (_) { return null; }
}

// Refuse une clé d'un autre projet ou sans le rôle service_role. Les clés opaques (sb_secret_...) ne se décodent pas :
// l'URL, elle, est déjà verrouillée sur la nouvelle Production.
function assertServiceKey(key) {
    if (!key) throw new Error('clé de service absente');
    if (/^sb_publishable_/.test(key)) throw new Error('refusé : c\'est une clé publiable, pas une clé de service');
    const claims = jwtClaims(key);
    if (claims) {
        if (claims.ref !== NEW_PRODUCTION_REF) throw new Error('refusé : la clé de service n\'appartient pas à la nouvelle Production');
        if (claims.role !== 'service_role') throw new Error('refusé : la clé n\'a pas le rôle service_role');
    } else if (!/^sb_secret_/.test(key)) {
        throw new Error('format de clé de service inconnu');
    }
}

function readServiceKey(env = process.env, run = execFileSync) {
    if (env.LYANN_NEW_PROD_SERVICE_ROLE_KEY) return env.LYANN_NEW_PROD_SERVICE_ROLE_KEY.trim();
    try {
        return String(run('security', ['find-generic-password', '-s', KEYCHAIN_SERVICE, '-a', 'lyann', '-w'], { stdio: ['ignore', 'pipe', 'ignore'] })).trim();
    } catch (_) {
        return '';
    }
}

// Même lecture que readServiceKey, mais explique l'échec sans jamais exposer la valeur.
function readServiceKeyDetailed(env = process.env, run = execFileSync) {
    if (env.LYANN_NEW_PROD_SERVICE_ROLE_KEY) return { key: env.LYANN_NEW_PROD_SERVICE_ROLE_KEY.trim(), why: '' };
    try {
        const key = String(run('security', ['find-generic-password', '-s', KEYCHAIN_SERVICE, '-a', 'lyann', '-w'], { stdio: ['ignore', 'pipe', 'pipe'] })).trim();
        return key ? { key, why: '' } : { key: '', why: 'entrée du Trousseau présente mais vide' };
    } catch (error) {
        const code = error && error.status;
        const hint = code === 44 ? 'entrée introuvable (service ' + KEYCHAIN_SERVICE + ', compte lyann)'
            : code === 36 || code === 51 ? 'accès au Trousseau refusé ou verrouillé'
            : code === 128 ? 'lecture annulée'
            : 'lecture impossible (code ' + (code === undefined ? 'inconnu' : code) + ')';
        return { key: '', why: hint };
    }
}

async function createSupport({ projectUrl, key, execute, fetchImpl = fetch, random = crypto.randomBytes }) {
    assertTarget(projectUrl);
    assertServiceKey(key);
    const base = String(projectUrl).replace(/\/$/, '') + '/auth/v1/admin';
    // Clé secrète opaque (sb_secret_...) : seulement l'en-tête apikey, la passerelle la convertit. Clé JWT historique : les deux.
    const headers = { apikey: key, 'content-type': 'application/json' };
    if (!/^sb_secret_/.test(key)) headers.authorization = 'Bearer ' + key;

    const existing = await fetchImpl(base + '/users?page=1&per_page=50', { headers });
    if (!existing.ok) throw new Error('lecture des comptes refusée (' + existing.status + ')');
    const body = await existing.json();
    const users = Array.isArray(body) ? body : (body.users || []);
    const found = users.filter((u) => String(u.email || '').toLowerCase() === SUPPORT_EMAIL);
    if (found.length) {
        return { state: found.length === 1 && found[0].id === SUPPORT_ID ? 'EXISTS_OK' : 'EXISTS_CONFLICT', users: users.length };
    }
    if (!execute) return { state: 'DRY_RUN', users: users.length };

    const response = await fetchImpl(base + '/users', {
        method: 'POST',
        headers,
        body: JSON.stringify({
            id: SUPPORT_ID,
            email: SUPPORT_EMAIL,
            password: random(32).toString('base64url'),
            email_confirm: true,
            user_metadata: { first_name: 'Aide', last_name: 'LYANN', account_origin: 'lyann_support' }
        })
    });
    if (!response.ok) throw new Error('création refusée (' + response.status + ')');
    const created = await response.json();
    if (created.id !== SUPPORT_ID) throw new Error('identifiant inattendu renvoyé par Auth');
    return { state: 'CREATED', users: users.length + 1 };
}

async function main(argv = process.argv.slice(2)) {
    const projectUrl = process.env.LYANN_NEW_PROD_URL || 'https://' + NEW_PRODUCTION_REF + '.supabase.co';
    const { key, why } = readServiceKeyDetailed();
    if (!key) { console.error('ERREUR : clé de service absente : ' + why); return 2; }
    console.log('clé lue : format ' + (/^sb_secret_/.test(key) ? 'sb_secret_' : /^eyJ/.test(key) ? 'JWT' : /^sb_publishable_/.test(key) ? 'publiable (refusée)' : 'inconnu') + ', ' + key.length + ' caractères');
    try {
        const result = await createSupport({ projectUrl, key, execute: argv.includes('--execute') });
        console.log(result.state + '|' + refFromUrl(projectUrl) + '|comptes visibles : ' + result.users);
        return result.state === 'EXISTS_CONFLICT' ? 1 : 0;
    } catch (error) {
        console.error('ERREUR : ' + (key ? String(error.message).split(key).join('<clé>') : String(error.message)));
        return 2;
    }
}

module.exports = { assertServiceKey, createSupport, readServiceKey, readServiceKeyDetailed, SUPPORT_ID, SUPPORT_EMAIL, KEYCHAIN_SERVICE };
if (require.main === module) main().then((code) => { process.exitCode = code; });
