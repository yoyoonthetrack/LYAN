#!/usr/bin/env node
'use strict';

/*
 * Récepteur local d'une connexion Google sur la nouvelle Production, par PKCE.
 *
 * Pourquoi : une redirection vers http://localhost qui « échoue » ne prouve rien. Ce récepteur écoute réellement sur
 * 127.0.0.1, échange le code reçu contre une session, relit l'identité auprès de Supabase, vérifie les fournisseurs,
 * puis révoque la session. Aucun jeton n'est imprimé, écrit sur disque ni conservé.
 *
 * Usage :
 *   LYANN_NEW_PROD_PUBLISHABLE_KEY=... node scripts/auth-local-receiver.js [--expect-email adresse@gmail.com] [--port 53682] [--timeout-minutes 5]
 * Sans --expect-email, l'adresse est demandée au clavier, deux fois, sans écho (recommandé : rien dans les arguments).
 * Ouvrir l'adresse affichée dans un navigateur, se connecter avec Google. Sortie : PASS|FAIL par contrôle, puis
 * l'identifiant du compte, à reporter dans lyann.owner_user_id pour l'attribution OWNER. Code 0 seulement si tout passe.
 *
 * Prérequis hébergés (modification de réglages, autorisation requise) : Google activé, et la liste de redirections
 * contient exactement http://127.0.0.1:<port>/callback.
 */

const http = require('http');
const crypto = require('crypto');
const { assertTarget, NEW_PRODUCTION_REF } = require('./verify-new-production-auth');

const DEFAULT_PORT = 53682;
const DEFAULT_TIMEOUT_MINUTES = 5;
const MAX_TIMEOUT_MINUTES = 15;
const HOST = '127.0.0.1';

function base64url(buffer) {
    return Buffer.from(buffer).toString('base64url');
}

function pkcePair(random = crypto.randomBytes) {
    const verifier = base64url(random(48));
    const challenge = base64url(crypto.createHash('sha256').update(verifier).digest());
    return { verifier, challenge };
}

function callbackUrl(port) {
    return `http://${HOST}:${port}/callback`;
}

function authorizeUrl(projectUrl, port, challenge) {
    const url = new URL(String(projectUrl).replace(/\/$/, '') + '/auth/v1/authorize');
    url.searchParams.set('provider', 'google');
    url.searchParams.set('redirect_to', callbackUrl(port));
    url.searchParams.set('code_challenge', challenge);
    url.searchParams.set('code_challenge_method', 's256');
    url.searchParams.set('prompt', 'select_account');
    return url.toString();
}

function maskEmail(email) {
    const [name, domain] = String(email || '').split('@');
    return name ? name.slice(0, 1) + '***@' + (domain || '') : '';
}

// Contrôles purs, testables hors ligne. `user` est la réponse de GET /auth/v1/user.
function evaluateIdentity(user, { expectEmail } = {}) {
    const identities = Array.isArray(user && user.identities) ? user.identities : [];
    const providers = identities.map((identity) => identity.provider).sort();
    const appMeta = (user && user.app_metadata) || {};
    const metaProviders = Array.isArray(appMeta.providers) ? appMeta.providers.slice().sort() : [];
    const email = String((user && user.email) || '').toLowerCase();
    const expected = String(expectEmail || '').toLowerCase();
    const rows = [
        ['adresse attendue', 'true', String(Boolean(expected) && email === expected)],
        ['adresse Gmail', 'true', String(/^[^@\s]+@gmail\.com$/.test(email))],
        ['adresse confirmée par Google', 'true', String(Boolean(user && user.email_confirmed_at))],
        ['fournisseur de création', 'google', String(appMeta.provider || '')],
        ['fournisseurs du compte (app_metadata)', 'google', metaProviders.join(',')],
        ['identités rattachées', 'google', providers.join(',')],
        ['identifiant présent', 'true', String(/^[0-9a-f-]{36}$/i.test(String((user && user.id) || '')))]
    ];
    return rows.map(([name, wanted, actual]) => ({ name, expected: wanted, actual, ok: wanted === actual }));
}

async function exchangeAndVerify({ projectUrl, key, code, verifier, expectEmail, fetchImpl = fetch }) {
    const base = String(projectUrl).replace(/\/$/, '') + '/auth/v1';
    const headers = { apikey: key, 'content-type': 'application/json' };
    const tokenResponse = await fetchImpl(base + '/token?grant_type=pkce', {
        method: 'POST', headers, body: JSON.stringify({ auth_code: code, code_verifier: verifier })
    });
    if (!tokenResponse.ok) throw new Error('échange du code refusé (' + tokenResponse.status + ')');
    const session = await tokenResponse.json();
    const accessToken = String((session && session.access_token) || '');
    if (!accessToken) throw new Error('aucune session reçue');
    try {
        // Preuve indépendante : l'identité est relue avec le jeton, pas lue dans la réponse d'échange.
        const userResponse = await fetchImpl(base + '/user', { headers: { apikey: key, authorization: 'Bearer ' + accessToken } });
        if (!userResponse.ok) throw new Error('lecture de l\'identité refusée (' + userResponse.status + ')');
        const user = await userResponse.json();
        const sameAsSession = Boolean(session.user && session.user.id && session.user.id === user.id);
        const rows = [{ name: 'session établie et identité relue avec son jeton', expected: 'true', actual: String(sameAsSession), ok: sameAsSession }]
            .concat(evaluateIdentity(user, { expectEmail }));
        return { rows, userId: String(user.id || ''), email: String(user.email || '') };
    } finally {
        // La session ne sert qu'à la preuve : elle est révoquée dans tous les cas.
        await fetchImpl(base + '/logout?scope=local', { method: 'POST', headers: { apikey: key, authorization: 'Bearer ' + accessToken } }).catch(() => {});
    }
}

const PAGE = (title, body) => `<!doctype html><meta charset="utf-8"><title>${title}</title><body style="font:16px system-ui;max-width:32rem;margin:4rem auto"><h1>${title}</h1><p>${body}</p>`;

// Serveur à usage unique : un seul rappel est accepté, puis il se ferme.
function createReceiver({ projectUrl, key, expectEmail, port = DEFAULT_PORT, fetchImpl = fetch, timeoutMs = 300000, pkce = pkcePair() }) {
    let settled = false;
    let server;
    const done = new Promise((resolve) => {
        const finish = (result) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            setImmediate(() => server.close(() => resolve(result)));
        };
        const timer = setTimeout(() => finish({ ok: false, error: 'délai dépassé : aucune connexion reçue' }), timeoutMs);
        server = http.createServer(async (req, res) => {
            const url = new URL(req.url, `http://${HOST}:${port}`);
            if (url.pathname !== '/callback' || req.method !== 'GET') {
                res.writeHead(404, { 'content-type': 'text/plain' });
                return res.end('Not found');
            }
            if (settled) {
                res.writeHead(409, { 'content-type': 'text/html; charset=utf-8' });
                return res.end(PAGE('Déjà traité', 'Ce récepteur n\'accepte qu\'une seule connexion.'));
            }
            const error = url.searchParams.get('error') || url.searchParams.get('error_code');
            const code = url.searchParams.get('code');
            if (error || !code) {
                res.writeHead(400, { 'content-type': 'text/html; charset=utf-8' });
                res.end(PAGE('Connexion refusée', 'Consultez le terminal.'));
                return finish({ ok: false, error: 'rappel sans code : ' + String(error || 'code absent').slice(0, 80) });
            }
            try {
                const result = await exchangeAndVerify({ projectUrl, key, code, verifier: pkce.verifier, expectEmail, fetchImpl });
                const ok = result.rows.every((row) => row.ok);
                res.writeHead(ok ? 200 : 422, { 'content-type': 'text/html; charset=utf-8' });
                res.end(PAGE(ok ? 'Connexion vérifiée' : 'Connexion à contrôler', 'Vous pouvez fermer cet onglet. Aucun jeton n\'a été conservé.'));
                finish({ ok, ...result });
            } catch (failure) {
                res.writeHead(502, { 'content-type': 'text/html; charset=utf-8' });
                res.end(PAGE('Échec', 'Consultez le terminal.'));
                finish({ ok: false, error: String(failure.message).replace(key, '<clé>') });
            }
        });
        server.on('error', (failure) => finish({ ok: false, error: 'écoute impossible : ' + failure.code }));
    });
    return {
        start: () => new Promise((resolve) => server.listen(port, HOST, () => resolve(server.address().port))),
        done,
        authorizeUrl: (listeningPort = port) => authorizeUrl(projectUrl, listeningPort, pkce.challenge)
    };
}

// Saisie sans écho (mode brut) : rien n'est affiché, rien n'entre dans l'historique du shell ni dans la liste des processus.
function askHidden(question, { input = process.stdin, output = process.stderr } = {}) {
    return new Promise((resolve, reject) => {
        if (!input.isTTY || typeof input.setRawMode !== 'function') return reject(new Error('terminal interactif requis'));
        output.write(question);
        let value = '';
        const finish = (fn, arg) => {
            input.removeListener('data', onData);
            input.setRawMode(false);
            input.pause();
            output.write('\n');
            fn(arg);
        };
        const onData = (chunk) => {
            for (const ch of String(chunk)) {
                if (ch === '\r' || ch === '\n' || ch === '\u0004') return finish(resolve, value);
                if (ch === '\u0003') return finish(reject, new Error('saisie interrompue'));
                if (ch === '\u007f' || ch === '\b') value = value.slice(0, -1);
                else if (ch >= ' ') value += ch;
            }
        };
        input.setRawMode(true);
        input.resume();
        input.setEncoding('utf8');
        input.on('data', onData);
    });
}

async function main(argv = process.argv.slice(2)) {
    const arg = (name) => { const at = argv.indexOf(name); return at >= 0 ? argv[at + 1] : ''; };
    const key = process.env.LYANN_NEW_PROD_PUBLISHABLE_KEY || '';
    const projectUrl = process.env.LYANN_NEW_PROD_URL || 'https://' + NEW_PRODUCTION_REF + '.supabase.co';
    let expectEmail = arg('--expect-email');
    const port = Number(arg('--port') || DEFAULT_PORT);
    const minutes = Number(arg('--timeout-minutes') || DEFAULT_TIMEOUT_MINUTES);
    const interactive = Boolean(process.stdin.isTTY);
    if (!key || (!expectEmail && !interactive) || !Number.isInteger(port) || port < 1024 || port > 65535
        || !Number.isInteger(minutes) || minutes < 1 || minutes > MAX_TIMEOUT_MINUTES) {
        console.error('Usage : LYANN_NEW_PROD_PUBLISHABLE_KEY=... node scripts/auth-local-receiver.js [--expect-email adresse@gmail.com] [--port 53682] [--timeout-minutes ' + DEFAULT_TIMEOUT_MINUTES + ']');
        console.error('Durée d\'attente : 1 à ' + MAX_TIMEOUT_MINUTES + ' minutes.');
        console.error('Sans --expect-email, l\'adresse est demandée au clavier (saisie masquée, terminal interactif requis).');
        return 2;
    }
    try { assertTarget(projectUrl); } catch (error) { console.error('ERREUR : ' + error.message); return 2; }
    if (!expectEmail) {
        const first = (await askHidden('Adresse Gmail attendue (saisie masquée) : ')).trim().toLowerCase();
        const second = (await askHidden('Saisissez-la une seconde fois : ')).trim().toLowerCase();
        if (!first || first !== second) { console.error('ERREUR : les deux saisies diffèrent ou sont vides.'); return 2; }
        expectEmail = first;
    }
    const receiver = createReceiver({ projectUrl, key, expectEmail, port, timeoutMs: minutes * 60000 });
    await receiver.start();
    const until = new Date(Date.now() + minutes * 60000);
    console.log('Récepteur en écoute sur ' + callbackUrl(port) + ' (une seule connexion, ' + minutes + ' minutes, jusqu\'à ' + until.toLocaleTimeString('fr-FR') + ').');
    console.log('Ouvrez cette adresse dans le navigateur et connectez-vous avec Google :\n' + receiver.authorizeUrl());
    const result = await receiver.done;
    if (result.error) { console.error('ERREUR : ' + result.error); return 1; }
    for (const row of result.rows) console.log((row.ok ? 'PASS' : 'FAIL') + '|' + row.name + '|' + row.expected + '|' + row.actual);
    console.log('COMPTE|' + maskEmail(result.email) + '|' + result.userId);
    return result.ok ? 0 : 1;
}

module.exports = { pkcePair, authorizeUrl, callbackUrl, evaluateIdentity, exchangeAndVerify, createReceiver, maskEmail, askHidden, DEFAULT_PORT };
if (require.main === module) main().then((code) => { process.exitCode = code; });
