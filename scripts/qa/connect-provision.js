#!/usr/bin/env node
'use strict';

/*
 * Connect Test du Lyanneur QA, par le backend QA (jamais directement chez Stripe) et avec la session du compte QA.
 *   node scripts/qa/connect-provision.js preflight                 lectures seules (profil, backend, verrou)
 *   node scripts/qa/connect-provision.js create                    POST /v1/payments/connect/account       (verrou : connect-account armé)
 *   node scripts/qa/connect-provision.js link [--open]             POST /v1/payments/connect/onboarding-link (verrou : connect-onboarding-link armé)
 *   node scripts/qa/connect-provision.js status                    GET  /v1/payments/connect/status (lecture directe chez Stripe côté serveur)
 * Environnement : SUPABASE_ANON_KEY (ou LYANN_NEW_PROD_PUBLISHABLE_KEY), LYANN_QA_BACKEND (http://<IPv4 privée>:8787).
 * Garde-fous : projet bmbmdnytctdxktwjmmqn uniquement ; l'utilisateur connecté doit être le Lyanneur attendu (--expect-user) ; mot de passe lu
 * dans ~/.lyann-qa/credentials.json (0600), jamais affiché ; jeton jamais affiché ; le lien d'onboarding n'est ni imprimé ni journalisé :
 * il est ouvert directement dans le navigateur local (--open) ou écrit dans ~/.lyann-qa/connect-link.txt (0600, supprimé à la lecture).
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const PROJECT_REF = 'bmbmdnytctdxktwjmmqn';
const SUPABASE_URL = `https://${PROJECT_REF}.supabase.co`;
const EXPECTED_PROVIDER = 'da5ffd3f-0d61-4db7-81cf-5ca68a551aa6';
const PRIVATE_HOST = /^http:\/\/(10(\.\d{1,3}){3}|192\.168(\.\d{1,3}){2}|172\.(1[6-9]|2\d|3[01])(\.\d{1,3}){2}|127\.0\.0\.1):\d{2,5}$/;

function arg(argv, name, fallback) { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : fallback; }

function backendOrigin(env = process.env) {
    const origin = String(env.LYANN_QA_BACKEND || '').replace(/\/+$/, '');
    if (!PRIVATE_HOST.test(origin)) throw new Error('LYANN_QA_BACKEND doit être http://<IPv4 privée>:<port>');
    return origin;
}

function redact(text) {
    return String(text).replace(/eyJ[A-Za-z0-9_.-]{10,}/g, '<jwt>').replace(/https:\/\/connect\.stripe\.com\/[^\s"']+/g, '<lien-stripe>')
        .replace(/(sk|rk|pk)_(test|live)_[A-Za-z0-9]+/g, '<clé>').replace(/whsec_[A-Za-z0-9]+/g, '<whsec>')
        .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '<email>');
}

async function signIn(env = process.env, expectUser = EXPECTED_PROVIDER) {
    const anon = env.SUPABASE_ANON_KEY || env.LYANN_NEW_PROD_PUBLISHABLE_KEY;
    if (!anon) throw new Error('clé anon absente (SUPABASE_ANON_KEY)');
    const file = path.join(os.homedir(), '.lyann-qa', 'credentials.json');
    if (fs.statSync(file).mode & 0o077) throw new Error('credentials.json doit être en 0600');
    const creds = JSON.parse(fs.readFileSync(file, 'utf8')).provider;
    const r = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
        method: 'POST', headers: { apikey: anon, 'content-type': 'application/json' }, body: JSON.stringify({ email: creds.email, password: creds.password })
    });
    const body = await r.json().catch(() => ({}));
    if (!r.ok || !body.access_token) throw new Error('connexion du compte Lyanneur QA refusée (' + r.status + ')');
    if (!body.user || body.user.id !== expectUser) throw new Error('refusé : la session n\'est pas celle du Lyanneur QA attendu');
    return { token: body.access_token, userId: body.user.id };
}

async function api(origin, token, method, route, payload) {
    const r = await fetch(origin + route, {
        method, headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: payload ? JSON.stringify(payload) : undefined
    });
    const json = await r.json().catch(() => ({}));
    return { status: r.status, json };
}

const returnUrls = (origin) => ({ return_url: `${origin}/v1/qa/connect-return?connect=return`, refresh_url: `${origin}/v1/qa/connect-return?connect=refresh` });

function summarize(j) {
    const pick = ['success', 'created', 'code', 'error', 'account_created', 'onboarding_completed', 'transfers_active', 'payout_ready', 'status', 'requirements_due', 'requirements_past_due'];
    return Object.fromEntries(Object.entries(j || {}).filter(([k]) => pick.includes(k)).map(([k, v]) => [k, typeof v === 'string' ? redact(v) : v]));
}

async function main(argv = process.argv.slice(2)) {
    const [cmd] = argv;
    const origin = backendOrigin();
    const expectUser = arg(argv, '--expect-user', EXPECTED_PROVIDER);
    const session = await signIn(process.env, expectUser);
    if (cmd === 'preflight' || cmd === 'status') {
        const s = await api(origin, session.token, 'GET', '/v1/payments/connect/status');
        console.log(JSON.stringify({ http: s.status, ...summarize(s.json) }));
        return s.status === 200 ? 0 : 1;
    }
    if (cmd === 'create') {
        const before = await api(origin, session.token, 'GET', '/v1/payments/connect/status');
        if (before.status === 200 && before.json.account_created) { console.log('refusé : un compte Connect existe déjà pour ce profil (aucune création en double)'); return 3; }
        const r = await api(origin, session.token, 'POST', '/v1/payments/connect/account', {});
        console.log(JSON.stringify({ http: r.status, ...summarize(r.json) }));
        return r.status === 200 ? 0 : 1;
    }
    if (cmd === 'link') {
        const r = await api(origin, session.token, 'POST', '/v1/payments/connect/onboarding-link', returnUrls(origin));
        const url = r.json && r.json.url;
        if (r.status !== 200 || !/^https:\/\/connect\.stripe\.com\//.test(String(url))) { console.log(JSON.stringify({ http: r.status, ...summarize(r.json) })); return 1; }
        if (argv.includes('--open')) { execFileSync('open', [url]); console.log('lien d\'onboarding ouvert dans le navigateur local (non journalisé, expire rapidement)'); }
        else {
            const f = path.join(os.homedir(), '.lyann-qa', 'connect-link.txt');
            fs.writeFileSync(f, url + '\n', { mode: 0o600 });
            console.log('lien écrit dans ' + f + ' (0600) ; à ouvrir puis supprimer');
        }
        return 0;
    }
    console.error('usage : preflight | status | create | link [--open]');
    return 2;
}

if (require.main === module) main().then((c) => { process.exitCode = c; }, (e) => { console.error('refusé : ' + redact(e.message)); process.exitCode = 1; });
module.exports = { backendOrigin, redact, returnUrls, summarize, PRIVATE_HOST, EXPECTED_PROVIDER };
