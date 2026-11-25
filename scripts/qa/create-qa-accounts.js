#!/usr/bin/env node
'use strict';

/*
 * Crée les comptes QA (demandeur et Lyanneur) sur la nouvelle Production par l'API d'administration Auth.
 * PRÉPARÉ, NON EXÉCUTÉ : il faut l'autorisation explicite du propriétaire, la fenêtre QA ouverte (scripts/qa/qa-signup-window.sh)
 * et les adresses dans la liste blanche. Le crochet « Before User Created » reste actif : il refuse toute adresse hors liste.
 *
 * Par défaut : SIMULATION (aucune écriture, aucune lecture de clé).  --execute pour créer.
 *   LYANN_QA_REQUESTER_EMAIL=… LYANN_QA_PROVIDER_EMAIL=… node scripts/qa/create-qa-accounts.js [--execute]
 * Les adresses viennent de l'environnement (jamais du dépôt). Les mots de passe sont aléatoires, écrits dans
 * ~/.lyann-qa/credentials.json (mode 0600, dossier 0700) et jamais imprimés. Aucun compte QA n'est administrateur :
 * l'attribution OWNER reste exclusivement dans admin_members.
 */

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { assertTarget, refFromUrl, NEW_PRODUCTION_REF } = require('../verify-new-production-auth');
const { assertServiceKey, readServiceKeyDetailed } = require('../create-support-account');

const ROLES = [
    { role: 'requester', env: 'LYANN_QA_REQUESTER_EMAIL', first: 'QA', last: 'Demandeur' },
    { role: 'provider', env: 'LYANN_QA_PROVIDER_EMAIL', first: 'QA', last: 'Lyanneur' }
];
const EMAIL_RE = /^[a-z0-9._+-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/;

function normalizeEmail(raw) {
    const email = String(raw || '').trim().toLowerCase();
    if (!EMAIL_RE.test(email)) throw new Error('adresse QA invalide ou absente');
    if (/@([^@]*\.)?lyann\.app$/.test(email)) throw new Error('refusé : une adresse @lyann.app ne peut pas être un compte QA');
    return email;
}

function mask(email) { return email.slice(0, 2) + '***@' + email.split('@')[1]; }

function planAccounts(env = process.env) {
    const plan = ROLES.map((r) => ({ ...r, email: normalizeEmail(env[r.env]) }));
    if (new Set(plan.map((p) => p.email)).size !== plan.length) throw new Error('les comptes QA doivent avoir des adresses distinctes');
    return plan;
}

function credentialsPath(home = os.homedir()) { return path.join(home, '.lyann-qa', 'credentials.json'); }

function saveCredentials(entries, home = os.homedir()) {
    const file = credentialsPath(home);
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.chmodSync(path.dirname(file), 0o700);
    let current = {};
    try { current = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { /* nouveau */ }
    fs.writeFileSync(file, JSON.stringify({ ...current, ...entries }, null, 2), { mode: 0o600 });
    fs.chmodSync(file, 0o600);
    return file;
}

async function createQaAccounts({ projectUrl, key, plan, execute, fetchImpl = fetch, random = crypto.randomBytes, home = os.homedir() }) {
    assertTarget(projectUrl);
    if (plan.some((p) => !p.email)) throw new Error('plan incomplet');
    const results = plan.map((p) => ({ role: p.role, email: mask(p.email), state: 'DRY_RUN' }));
    if (!execute) return results;

    assertServiceKey(key);
    const base = String(projectUrl).replace(/\/$/, '') + '/auth/v1/admin';
    const headers = { apikey: key, 'content-type': 'application/json' };
    if (!/^sb_secret_/.test(key)) headers.authorization = 'Bearer ' + key;

    const listed = await fetchImpl(base + '/users?page=1&per_page=200', { headers });
    if (!listed.ok) throw new Error('lecture des comptes refusée (' + listed.status + ')');
    const body = await listed.json();
    const users = Array.isArray(body) ? body : (body.users || []);
    const known = new Set(users.map((u) => String(u.email || '').toLowerCase()));

    const creds = {};
    for (let i = 0; i < plan.length; i += 1) {
        const p = plan[i];
        if (known.has(p.email)) { results[i].state = 'EXISTS'; continue; }
        const password = random(24).toString('base64url') + 'aA1!';
        const res = await fetchImpl(base + '/users', {
            method: 'POST',
            headers,
            body: JSON.stringify({
                email: p.email,
                password,
                email_confirm: true,
                user_metadata: { first_name: p.first, last_name: p.last, account_origin: 'lyann_qa' }
            })
        });
        if (!res.ok) { results[i].state = 'REFUSED_' + res.status; continue; }
        const created = await res.json();
        results[i].state = 'CREATED';
        results[i].id = created.id;
        creds[p.role] = { email: p.email, password };
    }
    if (Object.keys(creds).length) results.credentials_file = saveCredentials(creds, home);
    return results;
}

async function main(argv = process.argv.slice(2)) {
    const execute = argv.includes('--execute');
    const projectUrl = process.env.LYANN_NEW_PROD_URL || 'https://' + NEW_PRODUCTION_REF + '.supabase.co';
    let plan;
    try { plan = planAccounts(); } catch (e) { console.error('ERREUR : ' + e.message + ' (variables LYANN_QA_REQUESTER_EMAIL et LYANN_QA_PROVIDER_EMAIL)'); return 2; }
    let key = '';
    if (execute) {
        const read = readServiceKeyDetailed();
        if (!read.key) { console.error('ERREUR : clé de service absente : ' + read.why); return 2; }
        key = read.key;
    }
    try {
        const results = await createQaAccounts({ projectUrl, key, plan, execute });
        for (const r of results) console.log(`${r.state}|${r.role}|${r.email}${r.id ? '|' + r.id : ''}`);
        if (results.credentials_file) console.log('mots de passe écrits dans ' + results.credentials_file + ' (0600), non affichés');
        console.log('projet : ' + refFromUrl(projectUrl) + (execute ? '' : ' — SIMULATION'));
        return results.some((r) => /^REFUSED/.test(r.state)) ? 1 : 0;
    } catch (error) {
        console.error('ERREUR : ' + (key ? String(error.message).split(key).join('<clé>') : error.message));
        return 2;
    }
}

module.exports = { planAccounts, createQaAccounts, saveCredentials, normalizeEmail, ROLES };
if (require.main === module) main().then((code) => { process.exitCode = code; });
