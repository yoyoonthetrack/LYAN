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

function suspiciousPath(rawUrl) {
    const raw = String(rawUrl || '').split('?')[0];
    let decoded;
    try { decoded = decodeURIComponent(raw); } catch (_) { return true; }
    return raw.includes('\\') || /%5c|%2e|%2f/i.test(raw) || decoded.includes('..') || decoded.includes('//') || decoded !== path.posix.normalize(decoded);
}

// `isQaAuthor(requestId)` -> true seulement si l'annonce existe ET que son auteur est un compte QA.
function createQaEntry({ gateway, isQaAuthor, protectedIds = DEFAULT_PROTECTED_REQUEST_IDS, log = () => {} }) {
    const protectedSet = new Set(protectedIds.map((id) => id.toLowerCase()));
    return async function qaEntry(req, res) {
        const started = Date.now();
        const origin = req.headers.origin || '';
        const pathname = String(req.url || '').split('?')[0];
        res.on('finish', () => log(`${req.method} ${pathname.slice(0, 120)} origin=${origin || '-'} -> ${res.statusCode} ${Date.now() - started}ms`));

        for (const name of STRIPPED_HEADERS) delete req.headers[name];
        if (!pathname.startsWith('/v1/') || suspiciousPath(req.url)) return sendJson(res, 404, 'NOT_FOUND', 'Introuvable.');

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
    const entry = createQaEntry({ gateway, isQaAuthor, protectedIds: [...DEFAULT_PROTECTED_REQUEST_IDS, ...extra], log: (line) => console.log(line) });
    const port = Number(process.env.PORT || 8787);
    const bind = process.env.LYANN_API_BIND || '127.0.0.1';
    http.createServer(entry).listen(port, bind, () => console.log(`Passerelle QA à l'écoute sur http://${bind}:${port}`));
}

module.exports = { createQaEntry, suspiciousPath, DEFAULT_PROTECTED_REQUEST_IDS, MODERATION_ROUTE };
if (require.main === module) start();
