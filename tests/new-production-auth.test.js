'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8');
const strip = (sql) => sql.replace(/--[^\n]*/g, '');
const NEW_REF = 'bmbmdnytctdxktwjmmqn';
const OLD_PROD = 'gzispjfoywklpqatjyop';
const STAGING = 'tdktfbtqceldlaeqjtow';
const jwt = (payload) => `eyJhbGciOiJub25lIn0.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.sig`;

// ---------------------------------------------------------------- serveur : cible rebuild

const isolation = require('../api/runtime-isolation');

const rebuild = { LYANN_RUNTIME: 'rebuild', VERCEL_ENV: 'preview', SUPABASE_URL: `https://${NEW_REF}.supabase.co`, STRIPE_SECRET_KEY: 'sk_test_example' };

test('la cible rebuild n\'accepte que la nouvelle Production, en Preview, sans Stripe Live ni lyann.app', () => {
    assert.deepEqual(isolation.assertHostedIsolation(rebuild), { ok: true, code: 'REBUILD_ISOLATED' });
    assert.equal(isolation.assertHostedIsolation({ ...rebuild, SUPABASE_URL: `https://${OLD_PROD}.supabase.co` }).code, 'REBUILD_WRONG_SUPABASE');
    assert.equal(isolation.assertHostedIsolation({ ...rebuild, SUPABASE_URL: `https://${STAGING}.supabase.co` }).code, 'REBUILD_WRONG_SUPABASE');
    assert.equal(isolation.assertHostedIsolation({ ...rebuild, SUPABASE_URL: '' }).code, 'REBUILD_WRONG_SUPABASE');
    assert.equal(isolation.assertHostedIsolation({ ...rebuild, VERCEL_ENV: 'production' }).code, 'REBUILD_ON_VERCEL_PRODUCTION');
    assert.equal(isolation.assertHostedIsolation({ ...rebuild, STRIPE_SECRET_KEY: 'sk_live_example' }).code, 'REBUILD_STRIPE_LIVE');
    assert.equal(isolation.assertHostedIsolation({ ...rebuild, SUPABASE_SERVICE_ROLE_KEY: jwt({ role: 'service_role', ref: OLD_PROD }) }).code, 'SERVICE_ROLE_REF_MISMATCH');
    assert.equal(isolation.assertHostedIsolation({ ...rebuild, SUPABASE_SERVICE_ROLE_KEY: jwt({ role: 'anon', ref: NEW_REF }) }).code, 'SERVICE_ROLE_REF_MISMATCH');
    assert.equal(isolation.assertHostedIsolation({ ...rebuild, SUPABASE_SERVICE_ROLE_KEY: jwt({ role: 'service_role', ref: NEW_REF }) }).ok, true);
    assert.equal(isolation.assertHostedIsolation({ ...rebuild, LYANN_REBUILD_PUBLIC_ORIGIN: 'https://lyann.app' }).code, 'REBUILD_ORIGIN_IS_PRODUCTION');
    assert.equal(isolation.assertHostedIsolation({ ...rebuild, LYANN_REBUILD_PUBLIC_ORIGIN: 'https://admin.lyann.app' }).code, 'REBUILD_ORIGIN_IS_PRODUCTION');
});

test('les gardes existantes ne s\'ouvrent pas à la nouvelle référence', () => {
    const url = `https://${NEW_REF}.supabase.co`;
    assert.equal(isolation.assertHostedIsolation({ VERCEL_ENV: 'production', SUPABASE_URL: url }).code, 'PRODUCTION_SUPABASE_UNEXPECTED');
    assert.equal(isolation.assertHostedIsolation({ LYANN_RUNTIME: 'production', SUPABASE_URL: url }).code, 'PRODUCTION_SUPABASE_UNEXPECTED');
    assert.equal(isolation.assertHostedIsolation({ LYANN_RUNTIME: 'staging', SUPABASE_URL: url }).code, 'STAGING_POINTS_AT_PRODUCTION');
    assert.equal(isolation.assertHostedIsolation({ VERCEL_ENV: 'preview', SUPABASE_URL: url }).code, 'STAGING_POINTS_AT_PRODUCTION');
    // L'ancienne Production et Staging restent acceptées par leurs propres cibles, inchangées.
    assert.equal(isolation.assertHostedIsolation({ VERCEL_ENV: 'production', SUPABASE_URL: `https://${OLD_PROD}.supabase.co` }).code, 'PRODUCTION_ISOLATED');
    assert.equal(isolation.assertHostedIsolation({ LYANN_RUNTIME: 'staging', SUPABASE_URL: `https://${STAGING}.supabase.co` }).code, 'STAGING_ISOLATED');
    assert.equal(isolation.PRODUCTION_REF, OLD_PROD);
    assert.equal(isolation.STAGING_REF, STAGING);
});

test('la bascule armée accepte uniquement la nouvelle Production, et refuse Stripe Live', () => {
    const url = `https://${NEW_REF}.supabase.co`;
    const armed = {
        VERCEL_ENV: 'production',
        LYANN_CUTOVER_NEW_PRODUCTION: '1',
        SUPABASE_URL: url,
        STRIPE_SECRET_KEY: 'sk_live_example',
        STRIPE_PUBLISHABLE_KEY: 'pk_live_example',
        STRIPE_LIVE_ENABLED: 'false'
    };
    assert.equal(isolation.assertHostedIsolation(armed).code, 'CUTOVER_NEW_PRODUCTION');
    assert.equal(isolation.assertHostedIsolation({ ...armed, STRIPE_LIVE_ENABLED: 'true', STRIPE_WEBHOOK_SECRET: 'whsec_example' }).code, 'CUTOVER_STRIPE_LIVE');
    assert.equal(isolation.assertHostedIsolation({
        ...armed,
        STRIPE_SECRET_KEY: 'sk_live_example',
        STRIPE_PUBLISHABLE_KEY: 'pk_live_example',
        STRIPE_LIVE_ENABLED: 'true',
        STRIPE_WEBHOOK_SECRET: 'whsec_test_kept',
        STRIPE_LIVE_WEBHOOK_SECRET: 'whsec_live_money',
        STRIPE_LIVE_CONNECT_WEBHOOK_SECRET: 'whsec_live_connect'
    }).code, 'CUTOVER_NEW_PRODUCTION');
    assert.equal(isolation.assertHostedIsolation({ ...armed, SUPABASE_URL: `https://${OLD_PROD}.supabase.co` }).code, 'PRODUCTION_ISOLATED');
    assert.equal(isolation.assertHostedIsolation({ ...armed, LYANN_CUTOVER_NEW_PRODUCTION: '0' }).code, 'PRODUCTION_SUPABASE_UNEXPECTED');
});

test('la Production Vercel de l\'ancienne référence n\'accepte pas LYANN_RUNTIME=rebuild', () => {
    assert.equal(isolation.assertHostedIsolation({ LYANN_RUNTIME: 'rebuild', VERCEL_ENV: 'production', SUPABASE_URL: `https://${OLD_PROD}.supabase.co` }).ok, false);
});

test('origines navigateur de la cible rebuild : son déploiement seulement, jamais lyann.app', () => {
    const env = { VERCEL_URL: 'rebuild-preview-abc-team.vercel.app', VERCEL_BRANCH_URL: 'rebuild-preview-git-x-team.vercel.app', LYANN_REBUILD_PUBLIC_ORIGIN: 'https://rebuild.example.vercel.app' };
    const ok = (origin) => isolation.rebuildBrowserOriginAllowed(origin, env);
    assert.equal(ok('https://rebuild-preview-abc-team.vercel.app'), true);
    assert.equal(ok('https://rebuild-preview-git-x-team.vercel.app'), true);
    assert.equal(ok('https://rebuild.example.vercel.app'), true);
    assert.equal(ok(undefined), true);
    for (const bad of ['https://lyann.app', 'https://www.lyann.app', 'https://admin.lyann.app', 'https://staging.lyann.app', 'https://evil.vercel.app',
        'http://rebuild-preview-abc-team.vercel.app', 'https://rebuild-preview-abc-team.vercel.app:8443', 'capacitor://localhost', 'null']) {
        assert.equal(ok(bad), false, bad);
    }
    assert.equal(isolation.rebuildBrowserOriginAllowed('https://lyann.app', { LYANN_REBUILD_PUBLIC_ORIGIN: 'https://lyann.app' }), false);
});

test('coque native : refusée par défaut, admise seulement sur demande explicite et seulement ces trois origines exactes', () => {
    const on = { LYANN_REBUILD_NATIVE_ORIGINS: 'enabled' };
    for (const origin of ['capacitor://localhost', 'ionic://localhost', 'https://localhost']) {
        assert.equal(isolation.rebuildBrowserOriginAllowed(origin, {}), false, origin + ' refusée par défaut');
        assert.equal(isolation.rebuildBrowserOriginAllowed(origin, { LYANN_REBUILD_NATIVE_ORIGINS: 'on' }), false);
        assert.equal(isolation.rebuildBrowserOriginAllowed(origin, on), true, origin + ' admise sur demande');
    }
    for (const bad of ['capacitor://evil', 'capacitor://localhost:3000', 'file://', 'null', 'http://localhost', 'https://localhost:3000', 'https://localhost.evil.example', 'https://lyann.app', 'https://evil.example', 'http://192.168.1.27:8787']) {
        assert.equal(isolation.rebuildBrowserOriginAllowed(bad, on), false, bad);
    }
});

test('passerelle : sur la cible rebuild, aucun paiement, administration protégée, origine contrôlée', async (t) => {
    let gateway;
    const saved = { ...process.env };
    Object.assign(process.env, rebuild, { VERCEL_URL: 'rebuild-preview-abc-team.vercel.app' });
    delete process.env.STRIPE_LIVE_ENABLED;
    try {
        delete require.cache[require.resolve('../api/index.js')];
        gateway = require('../api/index.js');
    } catch (error) {
        Object.assign(process.env, saved);
        if (error.code === 'MODULE_NOT_FOUND') return t.skip('dépendances absentes de cet environnement : ' + error.message.split('\n')[0]);
        throw error;
    }
    const call = async (url, headers = {}, method = 'GET') => {
        const res = { statusCode: 0, headers: {}, body: '', setHeader(k, v) { this.headers[k] = v; }, end(b) { this.body = b || ''; } };
        await gateway({ url, originalUrl: url, method, headers }, res);
        return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : {} };
    };
    try {
        assert.equal((await call('/v1/payments/create-milestone-intent', { origin: 'https://rebuild-preview-abc-team.vercel.app' }, 'POST')).body.code, 'REBUILD_PAYMENTS_DISABLED');
        assert.equal((await call('/v1/webhooks/stripe', {}, 'POST')).body.code, 'REBUILD_PAYMENTS_DISABLED');
        assert.equal((await call('/v1/runtime/identity', { origin: 'https://lyann.app' })).body.code, 'REBUILD_ORIGIN_NOT_ALLOWED');
        assert.equal((await call('/v1/admin/ops/team')).body.code, 'ADMIN_AUTH_REQUIRED');
        const identity = await call('/v1/runtime/identity');
        assert.equal(identity.body.rebuild, true);
        assert.equal(identity.body.production, false);
        assert.equal(identity.body.isolation, 'REBUILD_ISOLATED');
        process.env.SUPABASE_URL = `https://${OLD_PROD}.supabase.co`;
        assert.equal((await call('/v1/explorer/requests')).body.code, 'REBUILD_WRONG_SUPABASE');
    } finally {
        for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
        Object.assign(process.env, saved);
        delete require.cache[require.resolve('../api/index.js')];
    }
});

// ---------------------------------------------------------------- client

const runtimeConfig = require('../lyann-runtime-config');

test('le client reconnaît la nouvelle Production sans toucher aux défauts de l\'ancienne', () => {
    assert.equal(runtimeConfig.NEW_PRODUCTION_REF, NEW_REF);
    assert.equal(runtimeConfig.PRODUCTION_REF, OLD_PROD);
    assert.equal(runtimeConfig.PRODUCTION_URL, `https://${OLD_PROD}.supabase.co`);
    assert.equal(runtimeConfig.isSchemaV2Lock(NEW_REF), true);
    assert.equal(runtimeConfig.isSchemaV2Lock(STAGING), true);
    assert.equal(runtimeConfig.isSchemaV2Lock(OLD_PROD), false);
    assert.equal(runtimeConfig.isSchemaV2Lock(''), false);
    assert.equal(runtimeConfig.isSchemaV2Lock(undefined), false);
    const resolve = runtimeConfig.resolveLyannRuntimeConfig;
    // Verrouillée sur la nouvelle référence : configuration injectée obligatoire, jamais le défaut de l'ancienne Production.
    assert.equal(resolve({ lock: NEW_REF, hostname: 'lyann.app' }).code, 'SUPABASE_CONFIG_REQUIRED');
    assert.equal(resolve({ lock: NEW_REF, isNative: true }).code, 'SUPABASE_CONFIG_REQUIRED');
    assert.equal(resolve({ lock: NEW_REF, injectedUrl: `https://${OLD_PROD}.supabase.co`, injectedAnon: 'x' }).code, 'SUPABASE_LOCK_MISMATCH');
    const ok = resolve({ lock: NEW_REF, injectedUrl: `https://${NEW_REF}.supabase.co`, injectedAnon: 'x', hostname: 'preview.vercel.app' });
    assert.equal(ok.ok, true);
    assert.equal(ok.backendOrigin, '', 'aucun backend lyann.app par défaut');
    // Sans verrou, lyann.app garde exactement son comportement.
    assert.equal(resolve({ hostname: 'lyann.app' }).url, `https://${OLD_PROD}.supabase.co`);
});

test('les portes du schéma V2 du client acceptent les deux références V2, jamais l\'ancienne, et les achats restent sur Staging', () => {
    const gated = ['search-engine.js', 'discover-page.js', 'matching-engine.js', 'profile-completion.js', 'annonce-format.js', 'script.js', 'api-client.js', 'profile-skills-v2.js'];
    for (const file of gated) {
        const code = read(file);
        assert.doesNotMatch(code, /LYANN_SUPABASE_LOCK\s*[!=]==\s*'tdktfbtqceldlaeqjtow'/, file + ' : porte réservée à Staging restante');
        assert.doesNotMatch(code, new RegExp(`\\[[^\\]]*${OLD_PROD}[^\\]]*\\]\\.includes`), file + ' : l\'ancienne Production ne doit pas figurer dans une porte V2');
    }
    assert.match(read('script.js'), /\['tdktfbtqceldlaeqjtow','bmbmdnytctdxktwjmmqn'\]\.includes\(window\.LYANN_SUPABASE_LOCK\)/);
    // Achats et abonnements : toujours Staging seulement, côté client comme côté serveur.
    assert.match(read('store-subscriptions.js'), /LYANN_SUPABASE_LOCK!=='tdktfbtqceldlaeqjtow'/);
    assert.match(read('api/store-routes.js'), /tdktfbtqceldlaeqjtow\.supabase\.co/);
    assert.doesNotMatch(read('api/store-routes.js'), new RegExp(NEW_REF));
});

test('aucun identifiant de l\'ancienne Production n\'a été remplacé dans ses configurations', () => {
    assert.match(read('lyann-runtime-config.js'), new RegExp(`var PRODUCTION_REF = '${OLD_PROD}'`));
    assert.match(read('api/runtime-isolation.js'), new RegExp(`const PRODUCTION_REF = '${OLD_PROD}'`));
    assert.match(read('api/server.js'), new RegExp(`const LYANN_PRODUCTION_SUPABASE_REF = '${OLD_PROD}'`));
    assert.match(read('api/index.js'), new RegExp(`const LYANN_PRODUCTION_SUPABASE_HOST = '${OLD_PROD}.supabase.co'`));
    assert.doesNotMatch(read('api/index.js'), new RegExp(NEW_REF), 'la passerelle passe par runtime-isolation, sans référence en dur');
});

// ---------------------------------------------------------------- récepteur local

const receiver = require('../scripts/auth-local-receiver');

const googleUser = (over = {}) => ({
    id: '11111111-2222-4333-8444-555555555555',
    email: 'real.owner@gmail.com',
    email_confirmed_at: '2026-11-22T10:00:00Z',
    app_metadata: { provider: 'google', providers: ['google'] },
    identities: [{ provider: 'google' }],
    ...over
});

test('PKCE : le défi est le SHA-256 du vérificateur, et l\'URL cible le seul rappel loopback', () => {
    const { verifier, challenge } = receiver.pkcePair();
    assert.equal(challenge, crypto.createHash('sha256').update(verifier).digest('base64url'));
    assert.notEqual(receiver.pkcePair().verifier, verifier);
    const url = new URL(receiver.authorizeUrl(`https://${NEW_REF}.supabase.co`, 53682, challenge));
    assert.equal(url.origin, `https://${NEW_REF}.supabase.co`);
    assert.equal(url.pathname, '/auth/v1/authorize');
    assert.equal(url.searchParams.get('provider'), 'google');
    assert.equal(url.searchParams.get('redirect_to'), 'http://127.0.0.1:53682/callback');
    assert.equal(url.searchParams.get('code_challenge_method'), 's256');
    assert.doesNotMatch(url.toString(), /lyann\.app/);
});

test('contrôle d\'identité : seul un compte Google seul, confirmé, à l\'adresse attendue passe', () => {
    const ok = (user) => receiver.evaluateIdentity(user, { expectEmail: 'real.owner@gmail.com' }).every((row) => row.ok);
    assert.equal(ok(googleUser()), true);
    assert.equal(ok(googleUser({ identities: [{ provider: 'google' }, { provider: 'email' }], app_metadata: { provider: 'google', providers: ['google', 'email'] } })), false);
    assert.equal(ok(googleUser({ app_metadata: { provider: 'email', providers: ['email', 'google'] } })), false);
    assert.equal(ok(googleUser({ email: 'other@gmail.com' })), false);
    assert.equal(ok(googleUser({ email: 'real.owner@outlook.com' })), false);
    assert.equal(ok(googleUser({ email_confirmed_at: null })), false);
    assert.equal(ok(googleUser({ id: 'pas-un-uuid' })), false);
    assert.equal(receiver.evaluateIdentity(googleUser(), {}).some((row) => !row.ok), true, 'sans adresse attendue, refus');
    assert.equal(receiver.maskEmail('real.owner@gmail.com'), 'r***@gmail.com');
});

function mockAuth({ user = googleUser(), tokenStatus = 200 } = {}) {
    const calls = { token: [], user: [], logout: [] };
    const server = http.createServer((req, res) => {
        let body = '';
        req.on('data', (chunk) => { body += chunk; });
        req.on('end', () => {
            const url = new URL(req.url, 'http://x');
            const json = (status, value) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
            if (url.pathname === '/auth/v1/token') {
                const parsed = JSON.parse(body || '{}');
                calls.token.push({ query: url.search, ...parsed });
                if (tokenStatus !== 200) return json(tokenStatus, { error: 'invalid_grant' });
                return json(200, { access_token: 'ACCESS-TOKEN-SECRET', refresh_token: 'REFRESH-TOKEN-SECRET', user });
            }
            if (url.pathname === '/auth/v1/user') {
                calls.user.push(req.headers.authorization);
                return req.headers.authorization === 'Bearer ACCESS-TOKEN-SECRET' ? json(200, user) : json(401, {});
            }
            if (url.pathname === '/auth/v1/logout') {
                calls.logout.push({ authorization: req.headers.authorization, query: url.search });
                res.writeHead(204); return res.end();
            }
            json(404, {});
        });
    });
    return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ server, calls, url: `http://127.0.0.1:${server.address().port}` })));
}

const get = (port, pathAndQuery) => new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port, path: pathAndQuery }, (res) => {
        let body = '';
        res.on('data', (c) => { body += c; });
        res.on('end', () => resolve({ status: res.statusCode, body }));
    }).on('error', reject);
});

test('récepteur local : écoute en loopback, échange PKCE, relit l\'identité, révoque la session, ne montre aucun jeton', async () => {
    const auth = await mockAuth();
    try {
        const pkce = receiver.pkcePair();
        const r = receiver.createReceiver({ projectUrl: auth.url, key: 'sb_publishable_TEST', expectEmail: 'real.owner@gmail.com', port: 0, pkce });
        const port = await r.start();
        assert.notEqual(port, 0);
        const page = await get(port, '/callback?code=AUTH-CODE');
        assert.equal(page.status, 200);
        assert.doesNotMatch(page.body, /TOKEN-SECRET/);
        const result = await r.done;
        assert.equal(result.ok, true);
        assert.equal(result.userId, googleUser().id);
        assert.equal(auth.calls.token.length, 1);
        assert.equal(auth.calls.token[0].query, '?grant_type=pkce');
        assert.equal(auth.calls.token[0].auth_code, 'AUTH-CODE');
        assert.equal(crypto.createHash('sha256').update(auth.calls.token[0].code_verifier).digest('base64url'), pkce.challenge);
        assert.deepEqual(auth.calls.user, ['Bearer ACCESS-TOKEN-SECRET']);
        assert.equal(auth.calls.logout.length, 1);
        assert.equal(auth.calls.logout[0].query, '?scope=local');
        assert.doesNotMatch(JSON.stringify(result), /TOKEN-SECRET/);
    } finally { auth.server.close(); }
});

test('récepteur local : un compte e-mail lié à Google est refusé (422) mais la session est tout de même révoquée', async () => {
    const auth = await mockAuth({ user: googleUser({ identities: [{ provider: 'google' }, { provider: 'email' }], app_metadata: { provider: 'email', providers: ['email', 'google'] } }) });
    try {
        const r = receiver.createReceiver({ projectUrl: auth.url, key: 'sb_publishable_TEST', expectEmail: 'real.owner@gmail.com', port: 0 });
        const port = await r.start();
        const page = await get(port, '/callback?code=AUTH-CODE');
        assert.equal(page.status, 422);
        const result = await r.done;
        assert.equal(result.ok, false);
        assert.equal(result.rows.filter((row) => !row.ok).length >= 2, true);
        assert.equal(auth.calls.logout.length, 1);
    } finally { auth.server.close(); }
});

test('récepteur local : rappel en erreur, échange refusé, mauvais chemin et délai ne produisent jamais de succès', async () => {
    const auth = await mockAuth({ tokenStatus: 400 });
    try {
        let r = receiver.createReceiver({ projectUrl: auth.url, key: 'k', expectEmail: 'a@gmail.com', port: 0 });
        let port = await r.start();
        assert.equal((await get(port, '/autre')).status, 404);
        assert.equal((await get(port, '/callback?error=access_denied&error_description=refus')).status, 400);
        let result = await r.done;
        assert.equal(result.ok, false);
        assert.match(result.error, /access_denied/);

        r = receiver.createReceiver({ projectUrl: auth.url, key: 'secret-key-value', expectEmail: 'a@gmail.com', port: 0 });
        port = await r.start();
        assert.equal((await get(port, '/callback?code=BAD')).status, 502);
        result = await r.done;
        assert.equal(result.ok, false);
        assert.match(result.error, /échange du code refusé \(400\)/);
        assert.equal(auth.calls.logout.length, 0, 'aucune session à révoquer');
        assert.doesNotMatch(result.error, /secret-key-value/);

        r = receiver.createReceiver({ projectUrl: auth.url, key: 'k', expectEmail: 'a@gmail.com', port: 0, timeoutMs: 30 });
        await r.start();
        result = await r.done;
        assert.equal(result.ok, false);
        assert.match(result.error, /délai dépassé/);
    } finally { auth.server.close(); }
});

test('récepteur local : la ligne de commande refuse une cible autre que la nouvelle Production et n\'imprime pas la clé', () => {
    const key = 'sb_publishable_SECRET_DO_NOT_PRINT';
    const script = path.join(ROOT, 'scripts', 'auth-local-receiver.js');
    for (const url of [`https://${OLD_PROD}.supabase.co`, `https://${STAGING}.supabase.co`]) {
        const result = spawnSync(process.execPath, [script, '--expect-email', 'a@gmail.com'], { env: { ...process.env, LYANN_NEW_PROD_PUBLISHABLE_KEY: key, LYANN_NEW_PROD_URL: url }, encoding: 'utf8' });
        assert.notEqual(result.status, 0);
        assert.match(result.stderr, /refusé/);
        assert.equal((result.stdout + result.stderr).includes(key), false);
    }
    const noArgs = spawnSync(process.execPath, [script], { env: { ...process.env, LYANN_NEW_PROD_PUBLISHABLE_KEY: key }, encoding: 'utf8' });
    assert.equal(noArgs.status, 2);
    assert.equal(/ECONNREFUSED/.test(noArgs.stderr), false);
});

// ---------------------------------------------------------------- compte support par l'API d'administration

const support = require('../scripts/create-support-account');

function fakeFetch({ users = [], createStatus = 200, createdId = support.SUPPORT_ID } = {}) {
    const calls = [];
    const impl = async (url, options = {}) => {
        calls.push({ url: String(url), method: options.method || 'GET', headers: options.headers || {}, body: options.body ? JSON.parse(options.body) : null });
        if ((options.method || 'GET') === 'GET') return { ok: true, status: 200, json: async () => ({ users }) };
        return { ok: createStatus === 200, status: createStatus, json: async () => ({ id: createdId }) };
    };
    return { impl, calls };
}

test('support : clés refusées (publiable, autre projet, mauvais rôle, format inconnu), clé de service acceptée', () => {
    assert.throws(() => support.assertServiceKey(''), /absente/);
    assert.throws(() => support.assertServiceKey('sb_publishable_abc'), /publiable/);
    assert.throws(() => support.assertServiceKey(jwt({ role: 'service_role', ref: OLD_PROD })), /nouvelle Production/);
    assert.throws(() => support.assertServiceKey(jwt({ role: 'anon', ref: NEW_REF })), /service_role/);
    assert.throws(() => support.assertServiceKey('quelque-chose'), /format/);
    assert.doesNotThrow(() => support.assertServiceKey(jwt({ role: 'service_role', ref: NEW_REF })));
    assert.doesNotThrow(() => support.assertServiceKey('sb_secret_abc'));
});

test('support : la simulation ne fait aucune écriture', async () => {
    const f = fakeFetch();
    const result = await support.createSupport({ projectUrl: `https://${NEW_REF}.supabase.co`, key: 'sb_secret_x', execute: false, fetchImpl: f.impl });
    assert.equal(result.state, 'DRY_RUN');
    assert.deepEqual(f.calls.map((c) => c.method), ['GET']);
});

test('support : création par l\'API d\'administration, identifiant stable, mot de passe aléatoire jamais exposé', async () => {
    const a = fakeFetch();
    const b = fakeFetch();
    const first = await support.createSupport({ projectUrl: `https://${NEW_REF}.supabase.co`, key: 'sb_secret_x', execute: true, fetchImpl: a.impl });
    await support.createSupport({ projectUrl: `https://${NEW_REF}.supabase.co`, key: 'sb_secret_x', execute: true, fetchImpl: b.impl });
    assert.equal(first.state, 'CREATED');
    const post = a.calls.find((c) => c.method === 'POST');
    assert.equal(post.url, `https://${NEW_REF}.supabase.co/auth/v1/admin/users`);
    assert.equal(post.body.id, support.SUPPORT_ID);
    assert.equal(post.body.email, 'aide@lyann.app');
    assert.equal(post.body.email_confirm, true);
    assert.ok(post.body.password.length >= 40);
    assert.notEqual(post.body.password, b.calls.find((c) => c.method === 'POST').body.password);
    assert.equal(JSON.stringify(first).includes(post.body.password), false);
    assert.equal('bio' in post.body.user_metadata, false);
});

test('support : déjà présent, conflit d\'identifiant, refus d\'Auth, mauvais identifiant renvoyé et cibles interdites', async () => {
    const url = `https://${NEW_REF}.supabase.co`;
    const same = fakeFetch({ users: [{ id: support.SUPPORT_ID, email: 'Aide@Lyann.app' }] });
    assert.equal((await support.createSupport({ projectUrl: url, key: 'sb_secret_x', execute: true, fetchImpl: same.impl })).state, 'EXISTS_OK');
    assert.equal(same.calls.some((c) => c.method === 'POST'), false);
    const conflict = fakeFetch({ users: [{ id: '00000000-0000-4000-8000-000000000001', email: 'aide@lyann.app' }] });
    assert.equal((await support.createSupport({ projectUrl: url, key: 'sb_secret_x', execute: true, fetchImpl: conflict.impl })).state, 'EXISTS_CONFLICT');
    await assert.rejects(support.createSupport({ projectUrl: url, key: 'sb_secret_x', execute: true, fetchImpl: fakeFetch({ createStatus: 422 }).impl }), /création refusée \(422\)/);
    await assert.rejects(support.createSupport({ projectUrl: url, key: 'sb_secret_x', execute: true, fetchImpl: fakeFetch({ createdId: 'autre' }).impl }), /identifiant inattendu/);
    for (const bad of [OLD_PROD, STAGING]) {
        const f = fakeFetch();
        await assert.rejects(support.createSupport({ projectUrl: `https://${bad}.supabase.co`, key: 'sb_secret_x', execute: true, fetchImpl: f.impl }), /refusé/);
        assert.equal(f.calls.length, 0, 'aucun appel réseau vers une cible interdite');
    }
});

test('support : la clé vient de l\'environnement ou du Trousseau, et n\'est jamais imprimée', () => {
    assert.equal(support.readServiceKey({ LYANN_NEW_PROD_SERVICE_ROLE_KEY: ' k1 ' }, () => { throw new Error('ne doit pas être appelé'); }), 'k1');
    let seen;
    assert.equal(support.readServiceKey({}, (cmd, args) => { seen = [cmd, ...args]; return 'k2\n'; }), 'k2');
    assert.deepEqual(seen.slice(0, 5), ['security', 'find-generic-password', '-s', support.KEYCHAIN_SERVICE, '-a']);
    assert.equal(support.readServiceKey({}, () => { throw new Error('absent'); }), '');
    const key = 'sb_secret_DO_NOT_PRINT';
    const result = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'create-support-account.js'), '--execute'], {
        env: { ...process.env, LYANN_NEW_PROD_SERVICE_ROLE_KEY: key, LYANN_NEW_PROD_URL: `https://${OLD_PROD}.supabase.co` }, encoding: 'utf8'
    });
    assert.equal(result.status, 2);
    assert.match(result.stderr, /refusé/);
    assert.equal((result.stdout + result.stderr).includes(key), false);
});

// ---------------------------------------------------------------- SQL

test('la finalisation du support ne touche aucune table auth et exige son drapeau', () => {
    const code = strip(read('scripts', 'sql', 'production-finalize-support-account.sql'));
    assert.match(code, /lyann\.allow_support_finalize/);
    assert.doesNotMatch(code, /(INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+auth\./i);
    assert.doesNotMatch(code, /INSERT\s+INTO\s+public\.admin_/i);
    assert.doesNotMatch(code, /\bbio\b/);
});

test('le verrou d\'inscription est fermé par défaut, sans droit pour anon ni authenticated, avec retour arrière', () => {
    const gate = strip(read('scripts', 'sql', 'production-owner-signup-gate.sql'));
    assert.match(gate, /allow_signup_gate/);
    assert.match(gate, /SECURITY DEFINER/);
    assert.match(gate, /SET search_path = public, pg_temp/);
    assert.match(gate, /REVOKE ALL ON FUNCTION public\.hook_before_user_created_owner_only\(jsonb\) FROM PUBLIC, anon, authenticated/);
    assert.match(gate, /GRANT EXECUTE ON FUNCTION public\.hook_before_user_created_owner_only\(jsonb\) TO supabase_auth_admin/);
    assert.match(gate, /v_provider = 'google'/);
    assert.doesNotMatch(gate, /@gmail\.com['"]\s*(,|\))/, 'aucune adresse en dur');
    assert.doesNotMatch(gate, /\bCOMMIT\b/);
    const rollback = strip(read('scripts', 'sql', 'production-owner-signup-gate-rollback.sql'));
    assert.match(rollback, /DROP FUNCTION IF EXISTS public\.hook_before_user_created_owner_only/);
    assert.match(rollback, /owner_signup_email/);
    const behavior = read('scripts', 'sql', 'tests', 'owner-signup-gate-behavior.sql');
    assert.match(behavior, /^BEGIN;$/m);
    assert.match(behavior.trim(), /ROLLBACK;$/);
    assert.match(behavior, /LOCAL SEULEMENT/);
});

test('le contrôle du candidat OWNER est en lecture seule, et l\'attribution exige l\'identifiant relu par le récepteur', () => {
    const verify = strip(read('scripts', 'sql', 'production-verify-owner-candidate.sql'));
    assert.doesNotMatch(verify, /^\s*(INSERT\s+INTO|UPDATE\s+\w|DELETE\s+FROM|TRUNCATE|DROP|ALTER|CREATE|GRANT|REVOKE|COMMIT)\b/im);
    assert.match(verify, /lyann\.owner_user_id/);
    const grant = strip(read('scripts', 'sql', 'production-grant-owner.sql'));
    assert.match(grant, /lyann\.owner_user_id/);
    assert.match(grant, /v_expected <> v_user/);
    assert.ok(grant.indexOf('v_expected <> v_user') < grant.indexOf('INSERT INTO public.admin_members'), 'le contrôle précède l\'écriture');
});

test('le modèle de réglages Auth décrit le récepteur local, le crochet et aucune adresse lyann.app avant l\'ouverture', () => {
    const file = read('config', 'new-production-auth.settings.json');
    const config = JSON.parse(file);
    assert.equal(config.hooks.before_user_created.uri, 'pg-functions://postgres/public/hook_before_user_created_owner_only');
    for (const phase of ['prepare', 'locked']) {
        assert.deepEqual(config.phases[phase].uri_allow_list, ['http://127.0.0.1:53682/callback']);
        assert.equal(config.phases[phase].site_url, 'http://127.0.0.1:53682');
    }
    assert.doesNotMatch(file, /http:\/\/localhost:3000/);
    assert.doesNotMatch(file, /eyJ[A-Za-z0-9_-]{20,}|sb_secret_[A-Za-z0-9]|sb_publishable_[A-Za-z0-9]|-----BEGIN/);
    assert.match(config.recepteur_local.adresse, /127\.0\.0\.1:53682\/callback/);
    assert.equal(receiver.DEFAULT_PORT, 53682);
});

test('le verrou journalise ses refus sans adresse, et le script psql est figé sur la nouvelle Production', () => {
    const gate = read('scripts', 'sql', 'production-owner-signup-gate.sql');
    assert.match(gate, /RAISE LOG 'owner_signup_gate: refus provider=%/);
    assert.doesNotMatch(gate.match(/RAISE LOG[\s\S]*?;/)[0], /v_email,|, v_email\b(?! <>| =)/, 'l\'adresse brute n\'est jamais journalisée');
    const sh = read('scripts', 'new-production-psql.sh');
    assert.match(sh, /REF="bmbmdnytctdxktwjmmqn"/);
    assert.match(sh, /pooler\.supabase\.com/);
    assert.doesNotMatch(sh, /\becho\b[^\n]*PGPASSWORD|set -x/);
    for (const old of [OLD_PROD, STAGING]) {
        const result = spawnSync('zsh', [path.join(ROOT, 'scripts', 'new-production-psql.sh'), '-c', `x ${old}`], { encoding: 'utf8' });
        assert.equal(result.status, 2);
        assert.match(result.stderr, /refusé/);
    }
    for (const flag of ['-h', 'evil', '-U', '-d']) {
        const result = spawnSync('zsh', [path.join(ROOT, 'scripts', 'new-production-psql.sh'), flag === 'evil' ? '--host=evil' : flag + 'x'], { encoding: 'utf8' });
        assert.equal(result.status, 2, flag);
    }
});

test('le guide des manipulations ne contient aucun secret, aucune adresse OWNER, et impose l\'arrêt sans repli', () => {
    const guide = read('docs', 'NEW_PRODUCTION_AUTH_RUNBOOK.md');
    assert.doesNotMatch(guide, /@gmail\.com|eyJ[A-Za-z0-9_-]{20,}|sb_secret_[A-Za-z0-9]|sb_publishable_[A-Za-z0-9]/);
    assert.match(guide, /https:\/\/bmbmdnytctdxktwjmmqn\.supabase\.co\/auth\/v1\/callback/);
    assert.match(guide, /Aucun repli vers une ouverture des inscriptions sans crochet fonctionnel/);
    assert.match(guide, /### STOP/);
    assert.doesNotMatch(read('docs', 'NEW_PRODUCTION_AUTH_ADMIN_PLAN.md'), /Repli : ouvrir/);
});

test('le guide Google décrit un client dédié, sans toucher au client de l\'ancienne Production ni à ses secrets', () => {
    const guide = read('docs', 'NEW_PRODUCTION_AUTH_RUNBOOK.md');
    assert.match(guide, /Lyann Web - Production V2/);
    assert.match(guide, /Create credentials, OAuth client ID/);
    assert.match(guide, /lyann-google-oauth-secret-v2/);
    assert.doesNotMatch(guide, /Add secret/, 'aucun secret ajouté au client existant');
    assert.doesNotMatch(guide, /relevé à l'étape A\.1/);
    assert.match(guide, /Jamais l'identifiant de « Lyann Web »/);
    assert.match(guide, /Ne pas utiliser \*\*Download JSON\*\*/);
    assert.doesNotMatch(read('docs', 'NEW_PRODUCTION_AUTH_ADMIN_PLAN.md'), /second secret|Add secret|Authorized redirect URIs.{0,40}ancien/);
});

test('support : une clé secrète opaque n\'est envoyée que dans apikey, une clé JWT dans les deux en-têtes', async () => {
    const url = `https://${NEW_REF}.supabase.co`;
    const opaque = fakeFetch();
    await support.createSupport({ projectUrl: url, key: 'sb_secret_abc', execute: true, fetchImpl: opaque.impl });
    for (const call of opaque.calls) {
        assert.equal(call.headers.apikey, 'sb_secret_abc');
        assert.equal('authorization' in call.headers, false);
    }
    const legacyKey = jwt({ role: 'service_role', ref: NEW_REF });
    const legacy = fakeFetch();
    await support.createSupport({ projectUrl: url, key: legacyKey, execute: false, fetchImpl: legacy.impl });
    assert.equal(legacy.calls[0].headers.authorization, 'Bearer ' + legacyKey);
});

test('support : la lecture de la clé explique l\'échec sans jamais exposer la valeur', () => {
    const fail = (status) => () => { const e = new Error('boom'); e.status = status; throw e; };
    assert.equal(support.readServiceKeyDetailed({ LYANN_NEW_PROD_SERVICE_ROLE_KEY: ' sb_secret_x ' }).key, 'sb_secret_x');
    assert.match(support.readServiceKeyDetailed({}, () => '\n').why, /vide/);
    assert.match(support.readServiceKeyDetailed({}, fail(44)).why, /introuvable/);
    assert.match(support.readServiceKeyDetailed({}, fail(36)).why, /refusé|verrouillé/);
    assert.match(support.readServiceKeyDetailed({}, fail(7)).why, /code 7/);
    assert.equal(support.readServiceKeyDetailed({}, () => 'sb_secret_kc\n').key, 'sb_secret_kc');
});

test('installation du verrou : adresse saisie sans écho, transmise par l\'entrée standard, jamais écrite ni passée en argument', () => {
    const script = read('scripts', 'install-owner-signup-gate.sh');
    assert.match(script, /read -rs "addr\?/);
    assert.match(script, /read -rs "again\?/);
    assert.match(script, /! -t 0/, 'un terminal interactif est exigé');
    assert.match(script, /\^\[a-z0-9\._\+-\]\+@gmail\\\.com\$/, 'seule une adresse Gmail sûre passe');
    assert.match(script, /print -r -- "SET lyann\.owner_email = '\$\{addr\}';"[\s\S]*\| "\$HERE\/new-production-psql\.sh" -X -q -f -/);
    assert.match(script, /print -r -- "SET lyann\.allow_signup_gate = 'on';"/);
    assert.match(script, /unset addr again/);
    // l'adresse ne doit apparaître dans aucune commande, aucun écho, aucun fichier
    const code = script.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
    assert.doesNotMatch(code, /\bexport\b.*addr|echo[^\n]*\$\{?addr|>\s*[^\n&|]*\baddr|tee |\/tmp\//);
    assert.doesNotMatch(code, /@gmail\.com['"]?\s*$/m);
    assert.doesNotMatch(script, new RegExp(OLD_PROD + '|' + STAGING));
    assert.doesNotMatch(script, /yoann|danier/i);
    // aucune ouverture des inscriptions, aucun compte, aucun rôle
    assert.doesNotMatch(code, /disable_signup|admin\/users|grant-owner|production-grant-owner/);
});

test('installation du verrou : sans terminal interactif, rien n\'est exécuté', () => {
    const r = spawnSync('zsh', [path.join(ROOT, 'scripts', 'install-owner-signup-gate.sh')], { input: 'x@gmail.com\nx@gmail.com\n', encoding: 'utf8' });
    assert.equal(r.status, 2);
    assert.match(r.stderr, /terminal interactif/);
    assert.equal(r.stdout, '');
});

test('contrôle du verrou : couvre droits, refus, fermeture par défaut et n\'affiche jamais l\'adresse', () => {
    const raw = read('scripts', 'sql', 'production-verify-owner-signup-gate.sql');
    const sql = strip(raw);
    assert.match(sql, /to_regprocedure\('public\.hook_before_user_created_owner_only\(jsonb\)'\) IS NULL[\s\S]*crochet absent/);
    for (const needle of ["'EXECUTE : anon'", "'EXECUTE : authenticated'", "'EXECUTE : PUBLIC'", "'EXECUTE : supabase_auth_admin'",
        "allow_signup_gate", "'configuration vide : propriétaire refusé'", "'configuration absente : propriétaire refusé'",
        "'valeur configurée après les essais annulés'", "'propriétaire + e-mail/mot de passe'", "'autre Gmail + google'", "'support aide@lyann.app + google'"]) {
        assert.ok(sql.includes(needle), needle);
    }
    // les essais d'écriture sont des sous-transactions annulées, et aucun résultat ne contient d'adresse
    assert.equal((sql.match(/RAISE EXCEPTION 'annulation volontaire'/g) || []).length, 2);
    assert.doesNotMatch(sql, /\bCOMMIT\b|\bDROP\b|\bTRUNCATE\b|\bGRANT\b|\bALTER\b|auth\.users/i);
    // le SELECT final n'affiche que le nom, l'attendu et le constaté (jamais la valeur configurée ni l'adresse d'essai)
    const finalSelect = sql.slice(sql.lastIndexOf('SELECT line FROM'));
    assert.doesNotMatch(finalSelect, /owner_signup_email|v_owner|\bcfg\b|\bev\b/);
    // le constaté des essais de comportement est un mot fixe, pas une adresse
    assert.match(sql, /CASE WHEN verdict = '\{\}'::jsonb THEN 'allowed' ELSE 'refused' END/);
    assert.doesNotMatch(raw, /yoann|danier/i);
    // les valeurs écrites par les essais sont relues : PASS exige « intacte »
    assert.match(sql, /'intacte'/);
});

test('contrôle du verrou : le crochet ne dépend d\'aucun drapeau de session au moment de l\'exécution par Auth', () => {
    const gate = strip(read('scripts', 'sql', 'production-owner-signup-gate.sql'));
    const fn = gate.slice(gate.indexOf('CREATE OR REPLACE FUNCTION'));
    assert.doesNotMatch(fn, /allow_signup_gate|current_setting/);
    assert.match(fn, /SECURITY DEFINER[\s\S]*SET search_path = public, pg_temp/);
    assert.match(fn, /GRANT EXECUTE ON FUNCTION public\.hook_before_user_created_owner_only\(jsonb\) TO supabase_auth_admin/);
    // le drapeau n'existe que dans le bloc d'installation, qui précède la fonction
    assert.ok(gate.indexOf('allow_signup_gate') < gate.indexOf('CREATE OR REPLACE FUNCTION'));
});

test('récepteur local : la saisie de l\'adresse est masquée, gère l\'effacement et l\'interruption, et exige un terminal', async () => {
    const { EventEmitter } = require('events');
    const fake = () => {
        const input = new EventEmitter();
        Object.assign(input, { isTTY: true, raw: false, setRawMode(v) { input.raw = v; }, resume() {}, pause() {}, setEncoding() {} });
        const written = [];
        return { input, written, output: { write: (s) => written.push(s) } };
    };
    const ok = fake();
    const pending = receiver.askHidden('Adresse : ', ok);
    assert.equal(ok.input.raw, true);
    ok.input.emit('data', 'abcx');
    ok.input.emit('data', '\u007f');
    ok.input.emit('data', 'd@gmail.com\r');
    assert.equal(await pending, 'abcd@gmail.com');
    assert.equal(ok.input.raw, false);
    assert.equal(ok.input.listenerCount('data'), 0);
    assert.equal(ok.written.join('').includes('abcd'), false, 'la saisie ne doit jamais être répétée à l\'écran');

    const ctrlC = fake();
    const aborted = receiver.askHidden('Adresse : ', ctrlC);
    ctrlC.input.emit('data', 'abc\u0003');
    await assert.rejects(aborted, /interrompue/);
    assert.equal(ctrlC.input.raw, false);

    await assert.rejects(receiver.askHidden('Adresse : ', { input: { isTTY: false }, output: { write() {} } }), /terminal interactif/);

    const source = read('scripts', 'auth-local-receiver.js');
    assert.match(source, /askHidden\('Adresse Gmail attendue/);
});

test('récepteur local : la durée d\'attente se règle de 1 à 15 minutes et n\'accepte rien d\'autre', () => {
    const script = path.join(ROOT, 'scripts', 'auth-local-receiver.js');
    const env = { ...process.env, LYANN_NEW_PROD_PUBLISHABLE_KEY: 'sb_publishable_example' };
    for (const bad of ['0', '16', '99', 'abc', '2.5', '-1']) {
        const r = spawnSync(process.execPath, [script, '--expect-email', 'a@gmail.com', '--timeout-minutes', bad], { env, encoding: 'utf8' });
        assert.equal(r.status, 2, bad);
        assert.match(r.stderr, /1 à 15 minutes/);
        assert.equal(/ECONNREFUSED|écoute/.test(r.stdout + r.stderr), false);
    }
    const source = read('scripts', 'auth-local-receiver.js');
    assert.match(source, /timeoutMs: minutes \* 60000/);
});

test('contrôle du candidat OWNER : adresse saisie sans écho, lecture seule, arrêt au moindre FAIL, aucune attribution', () => {
    const script = read('scripts', 'verify-owner-candidate.sh');
    const code = script.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');
    assert.match(code, /read -rs "addr\?/);
    assert.match(code, /read -rs "again\?/);
    assert.match(code, /! -t 0/);
    assert.match(code, /\^\[a-z0-9\._\+-\]\+@gmail\\\.com\$/);
    assert.match(code, /\^\[0-9a-f\]\{8\}-/, 'l\'identifiant du récepteur est un UUID');
    assert.match(code, /print -r -- "SET lyann\.owner_email = '\$\{addr\}';"/);
    assert.match(code, /print -r -- "SET lyann\.owner_user_id = '\$\{uid\}';"/);
    assert.match(code, /production-verify-owner-candidate\.sql/);
    assert.match(code, /new-production-psql\.sh" -X -q -At -F '\|' -f -/);
    assert.match(code, /--phase locked/);
    assert.match(code, /grep -q '\^FAIL\|'/);
    assert.match(code, /unset addr again/);
    // jamais l'adresse en argument, en écho ou dans un fichier ; jamais d'attribution ni d'ouverture
    assert.doesNotMatch(code, /echo[^\n]*\$\{?addr|>\s*[^\n&|]*\baddr|\btee\b|\/tmp\/|\bexport\b[^\n]*addr/);
    assert.doesNotMatch(code, /production-grant-owner|grant-owner|disable_signup|admin\/users|INSERT|UPDATE|DELETE/);
    assert.doesNotMatch(script, new RegExp(OLD_PROD + '|' + STAGING + '|yoann|danier', 'i'));
});

test('contrôle du candidat OWNER : sans identifiant valide, sans clé ou sans terminal, rien n\'est lu', () => {
    const script = path.join(ROOT, 'scripts', 'verify-owner-candidate.sh');
    const env = { ...process.env, LYANN_NEW_PROD_PUBLISHABLE_KEY: 'sb_publishable_example' };
    const bad = spawnSync('zsh', [script, 'pas-un-uuid'], { env, input: 'x\nx\n', encoding: 'utf8' });
    assert.equal(bad.status, 2);
    assert.match(bad.stderr, /usage/);
    const noKey = spawnSync('zsh', [script, '661e60fd-869e-423f-969f-e0bec71773fc'], { env: { ...process.env, LYANN_NEW_PROD_PUBLISHABLE_KEY: '' }, input: 'x\nx\n', encoding: 'utf8' });
    assert.equal(noKey.status, 2);
    assert.match(noKey.stderr, /LYANN_NEW_PROD_PUBLISHABLE_KEY/);
    const noTty = spawnSync('zsh', [script, '661e60fd-869e-423f-969f-e0bec71773fc'], { env, input: 'x@gmail.com\nx@gmail.com\n', encoding: 'utf8' });
    assert.equal(noTty.status, 2);
    assert.match(noTty.stderr, /terminal interactif/);
    assert.equal(noTty.stdout, '');
});
