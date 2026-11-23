'use strict';
/*
 * Worker de modération — compatibilité avec l'environnement Vercel cible (aucun réseau, aucun secret réel).
 *  · le cron déclaré dans vercel.json appelle une route qui existe, en GET, et que les réécritures acheminent vers l'API ;
 *  · l'authentification accepte CRON_SECRET (envoyé par Vercel en « Authorization: Bearer ») ou MODERATION_WORKER_SECRET, et rien d'autre ;
 *  · sans clé OpenAI le worker ne publie jamais : l'annonce reste « pending » (décision manuelle du propriétaire) ;
 *  · le projet Preview isolé ne déclare AUCUN cron (Vercel ne planifie les crons que sur les déploiements de production) :
 *    le déclenchement manuel passe par la console administrateur, protégée par la permission moderation.manage.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const prodConfig = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
const previewConfig = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.rebuild-preview.json'), 'utf8'));
const { registerContentModerationRoutes } = require('../api/content-moderation-routes');

const WORKER_PATH = '/v1/internal/moderation/run';

function fakeApp(deps) {
    const routes = {};
    const app = {};
    for (const verb of ['get', 'post', 'put', 'patch', 'delete', 'all']) {
        app[verb] = (route, ...handlers) => { routes[`${verb.toUpperCase()} ${route}`] = handlers[handlers.length - 1]; };
    }
    registerContentModerationRoutes(app, deps);
    return routes;
}

function fakeAdmin(calls) {
    return {
        rpc: async (name) => { calls.push(name); return { data: null, error: null }; },
        from: () => { throw new Error('aucune lecture de table attendue sans job'); },
    };
}

function call(handler, { method = 'GET', authorization } = {}) {
    return new Promise((resolve, reject) => {
        const req = { method, headers: authorization ? { authorization } : {}, body: {} };
        const res = {
            statusCode: 200,
            status(code) { this.statusCode = code; return this; },
            json(body) { resolve({ status: this.statusCode, body }); return this; },
            end() { resolve({ status: this.statusCode, body: null }); return this; },
        };
        Promise.resolve(handler(req, res)).catch(reject);
    });
}

function withEnv(values, fn) {
    const saved = {};
    for (const key of Object.keys(values)) { saved[key] = process.env[key]; if (values[key] === undefined) delete process.env[key]; else process.env[key] = values[key]; }
    return Promise.resolve().then(fn).finally(() => { for (const key of Object.keys(saved)) { if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key]; } });
}

test('vercel.json : le cron vise la route du worker, et la route est servie par la fonction API', () => {
    const crons = prodConfig.crons || [];
    assert.equal(crons.length, 1);
    assert.equal(crons[0].path, WORKER_PATH);
    assert.match(crons[0].schedule, /^\* \* \* \* \*$/, 'toutes les minutes : exige un plan Vercel Pro (Hobby : une exécution par jour au plus)');
    const rewrite = prodConfig.rewrites.find((r) => r.source === '/v1/(.*)');
    assert.ok(rewrite && rewrite.destination === '/api', 'la route /v1/* est réécrite vers la fonction API');
    assert.ok(prodConfig.functions['api/index.js'].maxDuration >= 60, 'durée suffisante pour 4 annonces et leurs images');
});

test('projet Preview isolé : aucun cron (Vercel ne planifie que la production), mais la route reste joignable pour un déclenchement manuel', () => {
    assert.equal(previewConfig.crons, undefined);
    assert.ok(previewConfig.rewrites.some((r) => r.source === '/v1/(.*)' && r.destination === '/api'));
    assert.ok(previewConfig.functions['api/index.js'].maxDuration >= 60, 'même durée maximale que la production');
});

test('route du worker : GET et POST acceptés, autres méthodes refusées ; Bearer CRON_SECRET ou MODERATION_WORKER_SECRET seulement', async () => {
    const calls = [];
    const routes = fakeApp({ supabaseAdmin: fakeAdmin(calls) });
    const handler = routes[`ALL ${WORKER_PATH}`];
    assert.equal(typeof handler, 'function');
    await withEnv({ CRON_SECRET: 'cron-secret-test-value', MODERATION_WORKER_SECRET: 'worker-secret-test-value', OPENAI_API_KEY: undefined }, async () => {
        assert.equal((await call(handler, { method: 'DELETE', authorization: 'Bearer cron-secret-test-value' })).status, 405);
        assert.equal((await call(handler)).status, 401, 'sans en-tête');
        assert.equal((await call(handler, { authorization: 'Bearer faux' })).status, 401);
        assert.equal((await call(handler, { authorization: 'cron-secret-test-value' })).status, 401, 'sans le préfixe Bearer');
        const viaCron = await call(handler, { method: 'GET', authorization: 'Bearer cron-secret-test-value' });
        assert.equal(viaCron.status, 200);
        assert.equal(viaCron.body.processed, 0);
        const viaWorker = await call(handler, { method: 'POST', authorization: 'Bearer worker-secret-test-value' });
        assert.equal(viaWorker.status, 200);
    });
    assert.ok(calls.includes('requeue_stale_moderation_jobs') && calls.includes('claim_moderation_job'));
});

test('route du worker : aucun secret configuré = personne n\'est autorisé (jamais de route ouverte par oubli)', async () => {
    const routes = fakeApp({ supabaseAdmin: fakeAdmin([]) });
    await withEnv({ CRON_SECRET: undefined, MODERATION_WORKER_SECRET: undefined }, async () => {
        assert.equal((await call(routes[`ALL ${WORKER_PATH}`], { authorization: 'Bearer ' })).status, 401);
        assert.equal((await call(routes[`ALL ${WORKER_PATH}`], { authorization: 'Bearer undefined' })).status, 401);
    });
});

test('sans clé OpenAI, la classification ne publie jamais : décision « pending » (nouvelle tentative technique)', async () => {
    const { classifyContent } = require('../api/content-moderation');
    const outcome = await classifyContent({ text: 'Je cherche quelqu\'un pour tondre ma pelouse', media: [], apiKey: '', fetchImpl: global.fetch });
    assert.equal(outcome.decision, 'pending');
    assert.equal(outcome.reason, 'unconfigured');
});

test('déclenchement manuel : route administrateur protégée par moderation.manage, sans secret de worker', async () => {
    const asked = [];
    const routes = fakeApp({
        supabaseAdmin: fakeAdmin([]),
        verifyAdminPermission: async (req, permission) => { asked.push(permission); return { authorized: false, status: 403, error: 'Accès refusé.' }; },
    });
    const handler = routes['POST /v1/admin/ops/moderation/run-once'];
    assert.equal(typeof handler, 'function');
    const denied = await call(handler, { method: 'POST' });
    assert.equal(denied.status, 403);
    assert.deepEqual(asked, ['moderation.manage']);
});
