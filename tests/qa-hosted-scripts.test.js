'use strict';

// Garde-fous des scripts préparés pour l'hébergé (non exécutés ici) : simulation par défaut, refus des cibles interdites,
// préalable Stripe Test qui refuse Live, aucun secret ni adresse réelle écrits ou affichés.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { evaluateStripeTestEnv } = require('../scripts/qa/stripe-test-preflight');
const { planAccounts, createQaAccounts, normalizeEmail } = require('../scripts/qa/create-qa-accounts');

const URL_OK = 'https://bmbmdnytctdxktwjmmqn.supabase.co';
const GOOD = {
    LYANN_REBUILD_STRIPE_TEST: 'enabled', STRIPE_SECRET_KEY: 'sk_test_abc123', STRIPE_PUBLISHABLE_KEY: 'pk_test_abc123', STRIPE_WEBHOOK_SECRET: 'whsec_abc123'
};

test('préalable Stripe Test : accepte un jeu complet de clés de test', () => {
    assert.deepEqual(evaluateStripeTestEnv(GOOD), { ok: true, problems: [] });
});

test('préalable Stripe Test : refuse Live, drapeau absent, whsec absent, Live activé, base interdite', () => {
    const bad = (patch) => evaluateStripeTestEnv({ ...GOOD, ...patch });
    assert.equal(bad({ STRIPE_SECRET_KEY: 'sk_live_abc123' }).ok, false);
    assert.equal(bad({ STRIPE_PUBLISHABLE_KEY: 'pk_live_abc123' }).ok, false);
    assert.equal(bad({ LYANN_REBUILD_STRIPE_TEST: undefined }).ok, false);
    assert.equal(bad({ STRIPE_WEBHOOK_SECRET: '' }).ok, false);
    assert.equal(bad({ STRIPE_LIVE_ENABLED: 'true' }).ok, false);
    assert.equal(bad({ SUPABASE_URL: 'https://gzispjfoywklpqatjyop.supabase.co' }).ok, false);
    assert.equal(bad({ SUPABASE_URL: 'https://tdktfbtqceldlaeqjtow.supabase.co' }).ok, false);
    // Une clé Live cachée sous un autre nom est fatale, même si les clés principales sont de test.
    const hidden = bad({ SOME_OTHER_VAR: 'sk_live_zzz' });
    assert.equal(hidden.ok, false);
    assert.ok(hidden.problems.some((p) => p.includes('SOME_OTHER_VAR')));
    // Aucun message ne reprend la valeur d'une clé.
    assert.equal(JSON.stringify(hidden).includes('sk_live_zzz'), false);
});

test('comptes QA : adresses distinctes, jamais @lyann.app, simulation sans écriture ni clé', async () => {
    assert.throws(() => normalizeEmail('x@lyann.app'), /lyann\.app/);
    assert.throws(() => normalizeEmail('x@sub.lyann.app'), /lyann\.app/);
    assert.throws(() => planAccounts({ LYANN_QA_REQUESTER_EMAIL: 'a@example.test', LYANN_QA_PROVIDER_EMAIL: 'a@example.test' }), /distinctes/);
    const plan = planAccounts({ LYANN_QA_REQUESTER_EMAIL: 'req@example.test', LYANN_QA_PROVIDER_EMAIL: 'pro@example.test' });
    let calls = 0;
    const out = await createQaAccounts({ projectUrl: URL_OK, key: '', plan, execute: false, fetchImpl: () => { calls += 1; } });
    assert.equal(calls, 0);
    assert.deepEqual(out.map((r) => r.state), ['DRY_RUN', 'DRY_RUN']);
    assert.equal(JSON.stringify(out).includes('req@example.test'), false, 'adresses masquées');
});

test('comptes QA : refuse l\'ancienne Production et Staging', async () => {
    const plan = planAccounts({ LYANN_QA_REQUESTER_EMAIL: 'req@example.test', LYANN_QA_PROVIDER_EMAIL: 'pro@example.test' });
    for (const bad of ['https://gzispjfoywklpqatjyop.supabase.co', 'https://tdktfbtqceldlaeqjtow.supabase.co']) {
        await assert.rejects(createQaAccounts({ projectUrl: bad, key: 'x', plan, execute: true, fetchImpl: () => { throw new Error('ne doit pas être appelé'); } }), /refusé/);
    }
});

test('comptes QA : création par l\'API d\'administration, mots de passe en 0600 et jamais retournés', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lyann-qa-home-'));
    const plan = planAccounts({ LYANN_QA_REQUESTER_EMAIL: 'req@example.test', LYANN_QA_PROVIDER_EMAIL: 'pro@example.test' });
    const key = 'sb_secret_testtesttest';
    const seen = [];
    const fetchImpl = async (url, init = {}) => {
        seen.push({ url, method: init.method || 'GET', headers: init.headers, body: init.body });
        if (!init.method) return { ok: true, json: async () => ({ users: [] }) };
        return { ok: true, json: async () => ({ id: 'id-' + seen.length }) };
    };
    const out = await createQaAccounts({ projectUrl: URL_OK, key, plan, execute: true, fetchImpl, home });
    assert.deepEqual(out.map((r) => r.state), ['CREATED', 'CREATED']);
    const file = path.join(home, '.lyann-qa', 'credentials.json');
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.equal(fs.statSync(path.dirname(file)).mode & 0o777, 0o700);
    const creds = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.ok(creds.requester.password.length >= 24);
    for (const call of seen.filter((c) => c.method === 'POST')) {
        const body = JSON.parse(call.body);
        assert.equal(body.email_confirm, true);
        assert.equal('app_metadata' in body, false, 'aucun rôle administrateur transmis');
        assert.equal(call.url.startsWith(URL_OK + '/auth/v1/admin/'), true);
    }
    assert.equal(JSON.stringify(out).includes(creds.requester.password), false);
    fs.rmSync(home, { recursive: true, force: true });
});

test('comptes QA : une adresse refusée par le crochet est signalée, rien n\'est écrit pour elle', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'lyann-qa-home-'));
    const plan = planAccounts({ LYANN_QA_REQUESTER_EMAIL: 'req@example.test', LYANN_QA_PROVIDER_EMAIL: 'pro@example.test' });
    const fetchImpl = async (url, init = {}) => (!init.method ? { ok: true, json: async () => ({ users: [] }) } : { ok: false, status: 422, json: async () => ({}) });
    const out = await createQaAccounts({ projectUrl: URL_OK, key: 'sb_secret_testtesttest', plan, execute: true, fetchImpl, home });
    assert.deepEqual(out.map((r) => r.state), ['REFUSED_422', 'REFUSED_422']);
    assert.equal(fs.existsSync(path.join(home, '.lyann-qa', 'credentials.json')), false);
    fs.rmSync(home, { recursive: true, force: true });
});

test('fenêtre QA : toute écriture est une simulation sans --execute (aucune connexion)', () => {
    const script = path.join(__dirname, '..', 'scripts', 'qa', 'qa-signup-window.sh');
    for (const cmd of ['install', 'open', 'close', 'clear', 'rollback', 'add']) {
        const out = execFileSync('zsh', [script, cmd], { encoding: 'utf8' });
        assert.match(out, /simulation/, cmd);
    }
});

test('aucun script QA ne contient d\'adresse réelle ni de clé en clair', () => {
    const dir = path.join(__dirname, '..', 'scripts', 'qa');
    const files = [];
    (function walk(d) { fs.readdirSync(d, { withFileTypes: true }).forEach((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : files.push(path.join(d, e.name)))); })(dir);
    for (const f of files) {
        const text = fs.readFileSync(f, 'utf8');
        assert.equal(/sk_live_|pk_live_|rk_live_/.test(text), false, f);
        assert.equal(/[A-Za-z0-9._-]+@gmail\.com/.test(text.replace(/owner\.local@gmail\.com/g, '')), false, f);
    }
});

test('nettoyage QA : ne touche que account_origin = lyann_qa, jamais le support ni Google, simulation par défaut', async () => {
    const { cleanupQaAccounts } = require('../scripts/qa/cleanup-qa-accounts');
    const users = [
        { id: 'u1', email: 'req@example.test', user_metadata: { account_origin: 'lyann_qa' }, app_metadata: { provider: 'email' } },
        { id: 'u2', email: 'owner@example.test', user_metadata: {}, app_metadata: { provider: 'google' } },
        { id: 'u3', email: 'aide@lyann.app', user_metadata: { account_origin: 'lyann_qa' }, app_metadata: { provider: 'email' } },
        { id: 'u4', email: 'autre@example.test', user_metadata: { account_origin: 'lyann_qa' }, app_metadata: { provider: 'google' } }
    ];
    const deleted = [];
    const fetchImpl = async (url, init = {}) => {
        if (init.method === 'DELETE') { deleted.push(url.split('/').pop()); return { ok: true }; }
        return { ok: true, json: async () => ({ users }) };
    };
    const dry = await cleanupQaAccounts({ projectUrl: URL_OK, key: 'sb_secret_testtesttest', execute: false, fetchImpl });
    assert.deepEqual(dry.results.map((r) => r.state), ['DRY_RUN']);
    assert.deepEqual(deleted, []);
    const real = await cleanupQaAccounts({ projectUrl: URL_OK, key: 'sb_secret_testtesttest', execute: true, fetchImpl });
    assert.deepEqual(deleted, ['u1']);
    assert.deepEqual(real.results.map((r) => r.state), ['DELETED']);
    await assert.rejects(cleanupQaAccounts({ projectUrl: 'https://tdktfbtqceldlaeqjtow.supabase.co', key: 'x', execute: true, fetchImpl }), /refusé/);
});

test('backend de test local : préalable (Live, Staging, adresse publique, clés) et démarrage en mode rebuild isolé', async () => {
    const { preflight, buildServerEnv, SUPABASE_URL } = require('../scripts/qa/hosted-qa-server');
    const base = { stripe: GOOD, serviceKey: 'sb_secret_fakefakefake', anonKey: 'sb_publishable_fake', bind: '127.0.0.1' };
    assert.deepEqual(preflight(base), []);
    assert.ok(preflight({ ...base, stripe: { ...GOOD, STRIPE_SECRET_KEY: 'sk_live_abc' } }).length > 0);
    assert.ok(preflight({ ...base, bind: '0.0.0.0' }).some((p) => /bind/.test(p)));
    assert.ok(preflight({ ...base, bind: '8.8.8.8' }).some((p) => /bind/.test(p)));
    assert.deepEqual(preflight({ ...base, bind: '192.168.1.20' }), []);
    assert.ok(preflight({ ...base, serviceKey: 'sb_publishable_x' }).length > 0, 'une clé publiable n\'est pas une clé de service');
    assert.ok(preflight({ ...base, anonKey: '' }).length > 0);
    assert.equal(SUPABASE_URL, URL_OK);

    // L'environnement donné au serveur n'embarque aucun travailleur automatique ni clé IA.
    const env = buildServerEnv({ stripe: GOOD, serviceKey: base.serviceKey, anonKey: base.anonKey, port: 0, bind: '127.0.0.1', empty: '/dev/null' });
    for (const name of ['OPENAI_API_KEY', 'LYANN_AI_API_KEY', 'MODERATION_WORKER_SECRET', 'CRON_SECRET', 'PUSH_CRON_SECRET', 'STRIPE_LIVE_ENABLED']) assert.equal(name in env, false, name);
    assert.equal(env.LYANN_RUNTIME, 'rebuild');

    // Démarrage réel en mode rebuild (clés factices, aucune requête sortante déclenchée) : l'identité annonce l'isolation.
    const { spawn } = require('child_process');
    const port = 20000 + Math.floor(Math.random() * 20000);
    const child = spawn(process.execPath, [path.join(__dirname, '..', 'api', 'server.js')], {
        cwd: path.join(__dirname, '..'), stdio: 'ignore', env: { ...buildServerEnv({ stripe: GOOD, serviceKey: base.serviceKey, anonKey: base.anonKey, port, bind: '127.0.0.1', empty: '/dev/null' }) }
    });
    try {
        let identity = null;
        for (let i = 0; i < 60 && !identity; i += 1) {
            try { identity = await (await fetch(`http://127.0.0.1:${port}/v1/runtime/identity`)).json(); } catch (_) { await new Promise((r) => setTimeout(r, 250)); }
        }
        assert.ok(identity, 'le serveur répond');
        assert.equal(identity.isolation, 'REBUILD_ISOLATED');
        assert.equal(identity.rebuild, true);
        assert.equal(identity.production, false);
        assert.equal(identity.staging, false);
    } finally { child.kill('SIGTERM'); }
});

test('Info.plist versionné : aucune ouverture du réseau local (réservée au build QA, réversible)', () => {
    const plist = fs.readFileSync(path.join(__dirname, '..', 'ios', 'App', 'App', 'Info.plist'), 'utf8');
    assert.equal(/NSAllowsLocalNetworking|NSAllowsArbitraryLoads|NSLocalNetworkUsageDescription/.test(plist), false);
});
