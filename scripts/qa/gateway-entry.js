'use strict';

/*
 * Point d'entrée HTTP du backend de test LOCAL. Il place la PASSERELLE DE SÉCURITÉ (api/index.js) devant l'application Express :
 * lancer api/server.js seul contournerait la passerelle (isolation rebuild, contrôle d'origine, routes historiques coupées, signature de
 * webhook exigée, frontière administrateur globale, garde Stripe Test). En plus de la passerelle, ce point d'entrée ajoute :
 *   - une porte d'accès réduite : seules les routes /v1/* répondent (le serveur Express sert sinon la racine du dépôt en statique) ;
 *     chemins douteux (.., %2e, antislash, //) et en-têtes de réécriture (x-original-url…) refusés/retirés ;
 *   - une CLÔTURE QA des écritures administrateur : aucune écriture /v1/admin/** n'est transmise, sauf la décision de modération d'une
 *     annonce dont l'auteur est un compte QA (account_origin = lyann_qa) et qui n'est pas dans la liste protégée. Les annonces
 *     préexistantes, quel que soit leur titre, ne peuvent donc pas être décidées par ce backend ;
 *   - un journal d'accès sans secret : méthode, chemin sans paramètres, origine, statut. Jamais d'en-tête, de corps ni de jeton.
 */

const http = require('http');
const path = require('path');

const UUID = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
const MODERATION_ROUTE = new RegExp('^/v1/admin/moderation-center/content/request/(' + UUID + ')$');
// Annonces préexistantes sur la nouvelle Production : interdites de modification, quoi qu'il arrive.
const DEFAULT_PROTECTED_REQUEST_IDS = ['3a11a22e-91d4-4dbf-ab70-38184d8f692c', 'c02361df-02a1-4724-8898-fa0d9ba84ec4'];
const STRIPPED_HEADERS = ['x-vercel-original-url', 'x-forwarded-uri', 'x-original-url', 'x-rewrite-url'];

function sendJson(res, status, code, error) {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ success: false, code, error }));
}

const QA_CONNECT_RETURN_PATH = '/v1/qa/connect-return';
// Page statique de retour d'onboarding Connect (QA). Elle n'affiche rien venant de l'URL et ne valide rien : le statut du compte est
// toujours relu côté serveur auprès de Stripe (/v1/payments/connect/status). Aucun script, aucune ressource externe.
const QA_CONNECT_RETURN_HTML = '<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
    + '<meta name="robots" content="noindex,nofollow"><title>LYANN QA — retour Stripe</title>'
    + '<style>body{font-family:-apple-system,system-ui,sans-serif;margin:0;padding:32px 24px;background:#f6faf7;color:#16352a}main{max-width:480px;margin:0 auto}h1{font-size:1.3rem}p{line-height:1.5}.tag{display:inline-block;background:#fff3d6;color:#8a6405;border-radius:8px;padding:2px 8px;font-size:.8rem}</style></head>'
    + '<body><main><span class="tag">Environnement de test LYANN</span><h1>Retour depuis Stripe reçu</h1>'
    + '<p>Ce retour ne confirme pas que votre compte de versement est actif. LYANN interroge Stripe côté serveur pour connaître l\'état réel du compte.</p>'
    + '<p>Fermez cette page et revenez dans LYANN, puis ouvrez « Compte de versement » pour voir l\'état vérifié.</p></main></body></html>';

function suspiciousPath(rawUrl) {
    const raw = String(rawUrl || '').split('?')[0];
    let decoded;
    try { decoded = decodeURIComponent(raw); } catch (_) { return true; }
    return raw.includes('\\') || /%5c|%2e|%2f/i.test(raw) || decoded.includes('..') || decoded.includes('//') || decoded !== path.posix.normalize(decoded);
}

// `isQaAuthor(requestId)` -> true seulement si l'annonce existe ET que son auteur est un compte QA.
const STRIPE_WEBHOOK_PATHS = new Set(['/v1/payments/webhook', '/v1/webhooks/stripe']);

// Un pair est « local » s'il vient de cette machine (boucle locale ou l'une de ses propres adresses) : c'est le cas du Stripe CLI (stripe listen).
function isLocalPeer(address) {
    const os = require('os');
    const a = String(address || '').replace(/^::ffff:/i, '');
    if (!a) return false;
    if (a === '127.0.0.1' || a === '::1') return true;
    return Object.values(os.networkInterfaces()).some((list) => (list || []).some((i) => i.address === a));
}

function createQaEntry({ gateway, isQaAuthor, protectedIds = DEFAULT_PROTECTED_REQUEST_IDS, moneyGate = null, isLocalWebhookPeer = isLocalPeer, log = () => {} }) {
    const protectedSet = new Set(protectedIds.map((id) => id.toLowerCase()));
    return async function qaEntry(req, res) {
        const started = Date.now();
        const origin = req.headers.origin || '';
        const pathname = String(req.url || '').split('?')[0];
        res.on('finish', () => log(`${req.method} ${pathname.slice(0, 120)} origin=${origin || '-'} -> ${res.statusCode} ${Date.now() - started}ms`));

        for (const name of STRIPPED_HEADERS) delete req.headers[name];
        if (!pathname.startsWith('/v1/') || suspiciousPath(req.url)) return sendJson(res, 404, 'NOT_FOUND', 'Introuvable.');

        if (pathname === QA_CONNECT_RETURN_PATH) {
            if (!['GET', 'HEAD'].includes(req.method)) return sendJson(res, 405, 'METHOD_NOT_ALLOWED', 'Méthode non autorisée.');
            res.statusCode = 200;
            res.setHeader('Content-Type', 'text/html; charset=utf-8');
            res.setHeader('Cache-Control', 'no-store');
            res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'");
            res.setHeader('X-Content-Type-Options', 'nosniff');
            res.setHeader('Referrer-Policy', 'no-referrer');
            return res.end(req.method === 'HEAD' ? undefined : QA_CONNECT_RETURN_HTML);
        }

        // Webhooks : seul le Stripe CLI de cette machine les transmet ; une machine du réseau local qui connaîtrait le secret de signature est refusée.
        if (STRIPE_WEBHOOK_PATHS.has(pathname.replace(/\/+$/, '')) && !isLocalWebhookPeer(req.socket && req.socket.remoteAddress)) {
            return sendJson(res, 403, 'QA_WEBHOOK_LOCAL_ONLY', 'Les webhooks Stripe du backend de test ne sont acceptés que depuis cette machine.');
        }

        const write = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
        if (write && pathname.startsWith('/v1/admin')) {
            const match = MODERATION_ROUTE.exec(pathname);
            if (!match) return sendJson(res, 403, 'QA_ADMIN_WRITE_FENCED', 'Écriture administrateur non autorisée sur le backend de test.');
            const id = match[1].toLowerCase();
            if (protectedSet.has(id)) return sendJson(res, 403, 'QA_PROTECTED_REQUEST', 'Annonce préexistante protégée.');
            let qa = false;
            try { qa = await isQaAuthor(id); } catch (_) { qa = false; }
            if (!qa) return sendJson(res, 403, 'QA_REQUEST_NOT_QA_AUTHOR', 'Cette annonce n\'appartient pas à un compte QA.');
        }
        // Verrou financier : création de ressources Stripe, paiements, transferts et remboursements exigent un armement explicite (money-gate.js).
        if (moneyGate) {
            const decision = moneyGate(req.method, pathname);
            if (!decision.allowed) return sendJson(res, 403, 'QA_MONEY_NOT_ARMED', 'Opération financière non armée sur le backend de test. Aucune transaction n\'a été créée.');
        }
        try {
            return await gateway(req, res);
        } catch (error) {
            if (!res.headersSent) return sendJson(res, 500, 'GATEWAY_ERROR', 'Erreur interne.');
            return undefined;
        }
    };
}

function start() {
    const { createClient } = require('@supabase/supabase-js');
    const gateway = require('../../api/index.js');
    const admin = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { autoRefreshToken: false, persistSession: false } });
    const isQaAuthor = async (id) => {
        const row = await admin.from('requests').select('requester_id').eq('id', id).maybeSingle();
        if (row.error || !row.data || !row.data.requester_id) return false;
        const user = await admin.auth.admin.getUserById(row.data.requester_id);
        return Boolean(user.data && user.data.user && (user.data.user.user_metadata || {}).account_origin === 'lyann_qa');
    };
    const extra = String(process.env.LYANN_QA_PROTECTED_REQUEST_IDS || '').split(',').map((s) => s.trim()).filter(Boolean);
    const { createMoneyGate } = require('./money-gate');
    const entry = createQaEntry({ gateway, isQaAuthor, protectedIds: [...DEFAULT_PROTECTED_REQUEST_IDS, ...extra], moneyGate: createMoneyGate({ log: (line) => console.log(line) }), log: (line) => console.log(line) });
    const port = Number(process.env.PORT || 8787);
    const bind = process.env.LYANN_API_BIND || '127.0.0.1';
    http.createServer(entry).listen(port, bind, () => console.log(`Passerelle QA à l'écoute sur http://${bind}:${port}`));
}

module.exports = {
    isLocalPeer,
    STRIPE_WEBHOOK_PATHS, QA_CONNECT_RETURN_PATH, QA_CONNECT_RETURN_HTML, createQaEntry, suspiciousPath, DEFAULT_PROTECTED_REQUEST_IDS, MODERATION_ROUTE };
if (require.main === module) start();
