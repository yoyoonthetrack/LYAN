'use strict';

/*
 * Point d'entrée HTTP du backend de test LOCAL. Il place la PASSERELLE DE SÉCURITÉ (api/index.js) devant l'application Express :
 * lancer api/server.js seul contournerait la passerelle (isolation rebuild, contrôle d'origine, routes historiques coupées, signature de
 * webhook exigée, frontière administrateur globale, garde Stripe Test). En plus de la passerelle, ce point d'entrée ajoute :
 *   - une porte d'accès réduite : seules les routes /v1/* répondent (le serveur Express sert sinon la racine du dépôt en statique) ;
 *     chemins douteux (.., %2e, antislash, //) et en-têtes de réécriture (x-original-url…) refusés/retirés ;
 *   - une CLÔTURE QA des écritures administrateur : aucune écriture /v1/admin/** n'est transmise, sauf la décision de modération d'une
 *     annonce dont l'auteur est un compte QA (account_origin = lyann_qa) et qui n'est pas dans la liste protégée. Les annonces
 *     préexistantes, quel que soit leur titre, ne peuvent donc pas être décidées par ce backend. Une fenêtre séparée, fermée
 *     par défaut, peut laisser passer uniquement le règlement 70/30 du jalon C pour un administrateur FINANCE ;
 *   - un journal d'accès sans secret : méthode, chemin sans paramètres, origine, statut. Jamais d'en-tête, de corps ni de jeton.
 */

const http = require('http');
const path = require('path');

const UUID = '[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}';
const MODERATION_ROUTE = new RegExp('^/v1/admin/moderation-center/content/request/(' + UUID + ')$');
// Fenêtre fermée par défaut. LYANN_QA_DISPUTE_C_WINDOW=1 ne laisse passer que le jalon C, à 70 %.
// L'ancienne variable du jalon B n'ouvre plus rien.
const DISPUTE_C_MILESTONE = 'f8f8001d-3efe-4d5e-8e2c-fb44dee2518a';
const DISPUTE_C_PCT = 70;
const DISPUTE_C_REFUND_CENTS = 5400;
const DISPUTE_C_TRANSFER_CENTS = 11970;
const DISPUTE_C_DECISION = new RegExp('^/v1/admin/ops/disputes/(' + UUID + ')/settlement$');
const DISPUTE_C_EXECUTE = new RegExp('^/v1/admin/ops/disputes/(' + UUID + ')/settlement/execute$');
const CANONICAL_DISPUTE_IDS = new Set([
    'c564b36b-c6f2-4afb-841b-e77748de10e2',
    '5f976633-d8c1-4ee4-9759-f5170773f5d4'
]);
const CANONICAL_MILESTONE_IDS = new Set([DISPUTE_C_MILESTONE]);
// Annonces préexistantes sur la nouvelle Production : interdites de modification, quoi qu'il arrive.
const DEFAULT_PROTECTED_REQUEST_IDS = ['3a11a22e-91d4-4dbf-ab70-38184d8f692c', 'c02361df-02a1-4724-8898-fa0d9ba84ec4'];
const STRIPPED_HEADERS = ['x-vercel-original-url', 'x-forwarded-uri', 'x-original-url', 'x-rewrite-url'];

function disputeCRoute(method, pathname) {
    if (String(method || '').toUpperCase() !== 'POST') return null;
    const decision = DISPUTE_C_DECISION.exec(pathname);
    if (decision) return { disputeId: decision[1].toLowerCase(), execute: false };
    const execute = DISPUTE_C_EXECUTE.exec(pathname);
    if (execute) return { disputeId: execute[1].toLowerCase(), execute: true };
    return null;
}

// La fenêtre ne remplace pas verifyAdminPermission. Elle exige en plus un rôle FINANCE,
// le jalon C, une décision à 70 % et le plan exact 5 400 / 11 970.
function admitDisputeCWrite({ windowOpen, milestoneId, finance, execute, body, plan }) {
    if (windowOpen !== true) return { allow: false, code: 'QA_ADMIN_WRITE_FENCED' };
    if (finance !== true) return { allow: false, code: 'QA_FINANCE_REQUIRED' };
    if (String(milestoneId || '').toLowerCase() !== DISPUTE_C_MILESTONE) return { allow: false, code: 'QA_DISPUTE_NOT_C' };
    if (!body || typeof body !== 'object' || Array.isArray(body) || body.confirm !== true) return { allow: false, code: 'QA_DISPUTE_BODY' };
    if (!plan || plan.refundCents !== DISPUTE_C_REFUND_CENTS || plan.transferCents !== DISPUTE_C_TRANSFER_CENTS) {
        return { allow: false, code: 'QA_DISPUTE_AMOUNT' };
    }
    if (execute) {
        if (body.pct != null || body.amount != null || body.amount_cents != null) return { allow: false, code: 'QA_DISPUTE_AMOUNT' };
        return { allow: true, code: 'ADMITTED' };
    }
    if (body.pct !== DISPUTE_C_PCT) return { allow: false, code: 'QA_DISPUTE_AMOUNT' };
    return { allow: true, code: 'ADMITTED' };
}

// Fenêtre de recette, fermée par défaut. Elle ne laisse passer que 0 % ou 70 % sur un litige
// dont le demandeur est un compte QA, jamais un litige canonique déjà réglé.
function admitRecipeSettlement({ windowOpen, qa, milestoneId, disputeId, execute, body }) {
    if (windowOpen !== true) return { allow: false, code: 'QA_ADMIN_WRITE_FENCED' };
    if (qa !== true) return { allow: false, code: 'QA_REQUEST_NOT_QA_AUTHOR' };
    const dispute = String(disputeId || '').toLowerCase();
    const milestone = String(milestoneId || '').toLowerCase();
    if (!dispute || CANONICAL_DISPUTE_IDS.has(dispute) || CANONICAL_MILESTONE_IDS.has(milestone)) {
        return { allow: false, code: 'QA_DISPUTE_CANONICAL' };
    }
    if (!body || typeof body !== 'object' || Array.isArray(body) || body.confirm !== true) {
        return { allow: false, code: 'QA_DISPUTE_BODY' };
    }
    if (execute) {
        if (body.pct != null || body.amount != null || body.amount_cents != null) return { allow: false, code: 'QA_DISPUTE_AMOUNT' };
        return { allow: true, code: 'ADMITTED' };
    }
    if (body.pct !== 0 && body.pct !== 70) return { allow: false, code: 'QA_DISPUTE_AMOUNT' };
    if (!String(body.note || '').trim()) return { allow: false, code: 'QA_DISPUTE_BODY' };
    return { allow: true, code: 'ADMITTED' };
}

function readSmallBody(req, limit = 2048) {
    return new Promise((resolve, reject) => {
        const chunks = [];
        let size = 0;
        const cleanup = () => { req.off('data', onData); req.off('end', onEnd); req.off('error', onError); };
        const onData = (chunk) => {
            size += chunk.length;
            if (size > limit) { cleanup(); reject(Object.assign(new Error('body'), { code: 'QA_DISPUTE_BODY' })); return; }
            chunks.push(chunk);
        };
        const onEnd = () => { cleanup(); resolve(Buffer.concat(chunks)); };
        const onError = (error) => { cleanup(); reject(error); };
        req.on('data', onData);
        req.on('end', onEnd);
        req.on('error', onError);
    });
}

function replayBody(req, buf) {
    const { PassThrough } = require('stream');
    const stream = new PassThrough();
    for (const name of ['on', 'once', 'off', 'removeListener', 'addListener', 'prependListener', 'pipe', 'unpipe', 'resume', 'pause', 'read', 'destroy', 'listenerCount']) {
        if (typeof stream[name] === 'function') req[name] = stream[name].bind(stream);
    }
    // Le flux d'origine est déjà terminé. raw-body refuse req.readable === false avant de lire.
    Object.defineProperty(req, 'readable', { configurable: true, get() { return stream.readable; } });
    stream.end(buf);
}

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

function createQaEntry({ gateway, isQaAuthor, protectedIds = DEFAULT_PROTECTED_REQUEST_IDS, moneyGate = null, isLocalWebhookPeer = isLocalPeer, disputeMilestoneOf = async () => null, financeAdminOf = async () => false, settlementPlanOf = async () => null, qaDisputeOf = async () => ({ qa: false, milestoneId: null }), disputeWindow = process.env.LYANN_QA_DISPUTE_C_WINDOW === '1', recipeSettlementWindow = process.env.LYANN_QA_RECIPE_SETTLEMENT === '1', log = () => {} }) {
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
            const settlement = disputeCRoute(req.method, pathname);
            if (settlement && recipeSettlementWindow === true) {
                let raw;
                try { raw = await readSmallBody(req); } catch (_) { return sendJson(res, 403, 'QA_DISPUTE_BODY', 'Corps de règlement refusé.'); }
                let body;
                try { body = JSON.parse(raw.length ? raw.toString('utf8') : '{}'); } catch (_) { return sendJson(res, 403, 'QA_DISPUTE_BODY', 'Corps de règlement refusé.'); }
                let qaDispute = { qa: false, milestoneId: null };
                try { qaDispute = await qaDisputeOf(settlement.disputeId) || qaDispute; } catch (_) { qaDispute = { qa: false, milestoneId: null }; }
                const admitted = admitRecipeSettlement({
                    windowOpen: true,
                    qa: qaDispute.qa === true,
                    milestoneId: qaDispute.milestoneId,
                    disputeId: settlement.disputeId,
                    execute: settlement.execute,
                    body
                });
                if (!admitted.allow) return sendJson(res, 403, admitted.code, 'Règlement de recette refusé.');
                replayBody(req, raw);
            } else if (settlement && disputeWindow === true) {
                let raw;
                try { raw = await readSmallBody(req); } catch (_) { return sendJson(res, 403, 'QA_DISPUTE_BODY', 'Corps de règlement refusé.'); }
                let body;
                try { body = JSON.parse(raw.length ? raw.toString('utf8') : '{}'); } catch (_) { return sendJson(res, 403, 'QA_DISPUTE_BODY', 'Corps de règlement refusé.'); }
                let milestoneId = null;
                let finance = false;
                let plan = null;
                try { milestoneId = await disputeMilestoneOf(settlement.disputeId); } catch (_) { milestoneId = null; }
                try { finance = await financeAdminOf(req.headers.authorization) === true; } catch (_) { finance = false; }
                try { plan = await settlementPlanOf(settlement.disputeId); } catch (_) { plan = null; }
                const admitted = admitDisputeCWrite({ windowOpen: true, milestoneId, finance, execute: settlement.execute, body, plan });
                if (!admitted.allow) return sendJson(res, 403, admitted.code, 'Règlement hors du jalon C, du rôle FINANCE ou du montant autorisé.');
                replayBody(req, raw);
            } else {
            const match = MODERATION_ROUTE.exec(pathname);
            if (!match) return sendJson(res, 403, 'QA_ADMIN_WRITE_FENCED', 'Écriture administrateur non autorisée sur le backend de test.');
            const id = match[1].toLowerCase();
            if (protectedSet.has(id)) return sendJson(res, 403, 'QA_PROTECTED_REQUEST', 'Annonce préexistante protégée.');
            let qa = false;
            try { qa = await isQaAuthor(id); } catch (_) { qa = false; }
            if (!qa) return sendJson(res, 403, 'QA_REQUEST_NOT_QA_AUTHOR', 'Cette annonce n\'appartient pas à un compte QA.');
            }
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
    const { computeSettlement } = require('../../api/dispute-settlement');
    const disputeMilestoneOf = async (disputeId) => {
        const row = await admin.from('disputes').select('milestone_id').eq('id', disputeId).maybeSingle();
        return row.data ? row.data.milestone_id : null;
    };
    const financeAdminOf = async (authorization) => {
        const token = String(authorization || '').replace(/^Bearer\s+/i, '').trim();
        if (!token) return false;
        const user = await admin.auth.getUser(token);
        const userId = user.data && user.data.user && user.data.user.id;
        if (!userId) return false;
        const member = await admin.from('admin_members').select('status, admin_roles!role_id(code)').eq('user_id', userId).eq('status', 'ACTIVE').maybeSingle();
        return Boolean(member.data && member.data.admin_roles && member.data.admin_roles.code === 'FINANCE');
    };
    const qaDisputeOf = async (disputeId) => {
        const dispute = await admin.from('disputes').select('milestone_id').eq('id', disputeId).maybeSingle();
        const milestoneId = dispute.data && dispute.data.milestone_id;
        if (!milestoneId) return { qa: false, milestoneId: null };
        const milestone = await admin.from('milestones').select('quote_id').eq('id', milestoneId).maybeSingle();
        const quote = milestone.data && milestone.data.quote_id
            ? await admin.from('quotes').select('mission_id').eq('id', milestone.data.quote_id).maybeSingle()
            : { data: null };
        const mission = quote.data && quote.data.mission_id
            ? await admin.from('missions').select('requester_id').eq('id', quote.data.mission_id).maybeSingle()
            : { data: null };
        const requesterId = mission.data && mission.data.requester_id;
        if (!requesterId) return { qa: false, milestoneId };
        const user = await admin.auth.admin.getUserById(requesterId);
        const qa = Boolean(user.data && user.data.user && (user.data.user.user_metadata || {}).account_origin === 'lyann_qa');
        return { qa, milestoneId };
    };
    const settlementPlanOf = async (disputeId) => {
        const dispute = await admin.from('disputes').select('payment_id').eq('id', disputeId).maybeSingle();
        if (!dispute.data || !dispute.data.payment_id) return null;
        const payment = await admin.from('payments').select('service_amount_cents, customer_fee_cents, customer_total_cents, provider_fee_cents, provider_net_cents, fee_policy_version').eq('id', dispute.data.payment_id).maybeSingle();
        if (!payment.data) return null;
        const plan = computeSettlement(payment.data, DISPUTE_C_PCT);
        if (!plan.ok) return null;
        return { refundCents: plan.refund_cents, transferCents: plan.transfer_cents };
    };
    const extra = String(process.env.LYANN_QA_PROTECTED_REQUEST_IDS || '').split(',').map((s) => s.trim()).filter(Boolean);
    const { createMoneyGate } = require('./money-gate');
    const entry = createQaEntry({ gateway, isQaAuthor, disputeMilestoneOf, financeAdminOf, settlementPlanOf, qaDisputeOf, protectedIds: [...DEFAULT_PROTECTED_REQUEST_IDS, ...extra], moneyGate: createMoneyGate({ log: (line) => console.log(line) }), log: (line) => console.log(line) });
    const port = Number(process.env.PORT || 8787);
    const bind = process.env.LYANN_API_BIND || '127.0.0.1';
    http.createServer(entry).listen(port, bind, () => console.log(`Passerelle QA à l'écoute sur http://${bind}:${port}`));
}

module.exports = {
    isLocalPeer,
    STRIPE_WEBHOOK_PATHS, QA_CONNECT_RETURN_PATH, QA_CONNECT_RETURN_HTML, createQaEntry, suspiciousPath, DEFAULT_PROTECTED_REQUEST_IDS, MODERATION_ROUTE, DISPUTE_C_MILESTONE, DISPUTE_C_PCT, DISPUTE_C_REFUND_CENTS, DISPUTE_C_TRANSFER_CENTS, admitDisputeCWrite, admitRecipeSettlement };
if (require.main === module) start();
