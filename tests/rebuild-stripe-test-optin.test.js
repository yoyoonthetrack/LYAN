'use strict';
/*
 * Cible rebuild : les paiements restent coupés par défaut. L'essai Stripe Test exige un choix explicite (LYANN_REBUILD_STRIPE_TEST=enabled)
 * ET des clés de test complètes ET un secret de webhook ; Stripe Live reste refusé dans tous les cas. Valeurs fictives uniquement, aucun réseau.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const isolation = require('../api/runtime-isolation');

const NEW_REF = 'bmbmdnytctdxktwjmmqn';
const base = {
    LYANN_RUNTIME: 'rebuild',
    VERCEL_ENV: 'preview',
    SUPABASE_URL: `https://${NEW_REF}.supabase.co`,
    STRIPE_SECRET_KEY: 'sk_test_placeholder',
    STRIPE_PUBLISHABLE_KEY: 'pk_test_placeholder',
    STRIPE_WEBHOOK_SECRET: 'whsec_placeholder',
};

test('par défaut, aucun paiement sur la cible rebuild, même avec des clés de test complètes', () => {
    assert.equal(isolation.rebuildStripeTestAllowed(base).allowed, false);
    assert.equal(isolation.rebuildStripeTestAllowed({ ...base, LYANN_REBUILD_STRIPE_TEST: 'true' }).allowed, false, 'seule la valeur « enabled » est acceptée');
    assert.equal(isolation.rebuildStripeTestAllowed({}).allowed, false);
});

test('l\'essai Stripe Test s\'ouvre uniquement avec le drapeau, les deux clés de test et le secret de webhook', () => {
    const on = { ...base, LYANN_REBUILD_STRIPE_TEST: 'enabled' };
    assert.deepEqual(isolation.rebuildStripeTestAllowed(on), { allowed: true, code: 'REBUILD_STRIPE_TEST' });
    const { STRIPE_WEBHOOK_SECRET, ...noWebhook } = on;
    assert.equal(isolation.rebuildStripeTestAllowed(noWebhook).allowed, false, 'webhook obligatoire');
    const { STRIPE_PUBLISHABLE_KEY, ...noPublishable } = on;
    assert.equal(isolation.rebuildStripeTestAllowed(noPublishable).allowed, false, 'clé publiable de test obligatoire');
    assert.equal(isolation.rebuildStripeTestAllowed({ ...on, STRIPE_SECRET_KEY: 'sk_live_placeholder' }).allowed, false);
    assert.equal(isolation.rebuildStripeTestAllowed({ ...on, STRIPE_PUBLISHABLE_KEY: 'pk_live_placeholder' }).allowed, false);
    assert.equal(isolation.rebuildStripeTestAllowed({ ...on, STRIPE_LIVE_ENABLED: 'true' }).allowed, false);
    assert.equal(isolation.rebuildStripeTestAllowed({ ...on, STRIPE_SECRET_KEY: 'rk_unknown' }).allowed, false);
});

test('Stripe Live reste refusé par l\'isolation rebuild, drapeau ou non', () => {
    const live = { ...base, LYANN_REBUILD_STRIPE_TEST: 'enabled', STRIPE_SECRET_KEY: 'sk_live_placeholder', STRIPE_PUBLISHABLE_KEY: 'pk_live_placeholder', STRIPE_LIVE_ENABLED: 'true' };
    assert.equal(isolation.assertHostedIsolation(live).code, 'REBUILD_STRIPE_LIVE');
    assert.equal(isolation.rebuildStripeTestAllowed(live).allowed, false);
});

test('passerelle : sans drapeau 403 ; avec drapeau et clés de test, le webhook exige une signature (fermé par défaut)', async (t) => {
    const saved = { ...process.env };
    const call = async (gateway, url, method = 'POST') => {
        const res = { statusCode: 0, headers: {}, body: '', setHeader(k, v) { this.headers[k] = v; }, end(b) { this.body = b || ''; } };
        await gateway({ url, originalUrl: url, method, headers: {} }, res);
        return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : {} };
    };
    const load = () => {
        delete require.cache[require.resolve('../api/index.js')];
        return require('../api/index.js');
    };
    try {
        Object.assign(process.env, base, { VERCEL_URL: 'rebuild-preview-abc-team.vercel.app' });
        delete process.env.STRIPE_LIVE_ENABLED;
        delete process.env.LYANN_REBUILD_STRIPE_TEST;
        let gateway;
        try { gateway = load(); } catch (error) {
            if (error.code === 'MODULE_NOT_FOUND') return t.skip(`dépendances absentes : ${error.message.split('\n')[0]}`);
            throw error;
        }
        assert.equal((await call(gateway, '/v1/webhooks/stripe')).body.code, 'REBUILD_PAYMENTS_DISABLED');
        assert.equal((await call(gateway, '/v1/payments/create-milestone-intent')).body.code, 'REBUILD_PAYMENTS_DISABLED');

        process.env.LYANN_REBUILD_STRIPE_TEST = 'enabled';
        gateway = load();
        const unsigned = await call(gateway, '/v1/webhooks/stripe');
        assert.equal(unsigned.status, 400);
        assert.equal(unsigned.body.code, 'STRIPE_SIGNATURE_REQUIRED');

        delete process.env.STRIPE_WEBHOOK_SECRET;
        gateway = load();
        assert.equal((await call(gateway, '/v1/webhooks/stripe')).body.code, 'REBUILD_PAYMENTS_DISABLED', 'sans secret de webhook, la porte reste fermée');
    } finally {
        for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
        Object.assign(process.env, saved);
        delete require.cache[require.resolve('../api/index.js')];
    }
});
