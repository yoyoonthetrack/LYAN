'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const {
    publicPaymentAccess,
    liveArmingComplete,
    stripeTestBetaReady,
    stripeTestBetaUserIds,
    stripeTestBetaPartiesAllowed,
    userMayUseStripeTestBeta,
    isPublicPaymentPath,
    isStripeWebhookPath,
    newPaymentIntakeDecision
} = require('../api/stripe-policy');

const BETA = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';
const NEW_REF = 'bmbmdnytctdxktwjmmqn';
const testKeys = {
    LYANN_PUBLIC_PAYMENTS: 'closed',
    STRIPE_SECRET_KEY: 'sk_test_placeholder',
    STRIPE_PUBLISHABLE_KEY: 'pk_test_placeholder',
    STRIPE_WEBHOOK_SECRET: 'whsec_placeholder',
    LYANN_STRIPE_TEST_BETA_USER_IDS: BETA
};

test('une clé Live garée n’empêche pas la fenêtre Test quand les clés QA sont séparées', () => {
    const parked = {
        ...testKeys,
        STRIPE_SECRET_KEY: 'sk_live_placeholder',
        STRIPE_PUBLISHABLE_KEY: 'pk_live_placeholder',
        STRIPE_WEBHOOK_SECRET: 'whsec_live_placeholder',
        STRIPE_TEST_SECRET_KEY: 'sk_test_placeholder',
        STRIPE_TEST_PUBLISHABLE_KEY: 'pk_test_placeholder',
        STRIPE_TEST_WEBHOOK_SECRET: 'whsec_test_placeholder'
    };
    assert.equal(stripeTestBetaReady(parked).open, true);
    assert.equal(publicPaymentAccess(parked, { userId: BETA }).code, 'STRIPE_TEST_BETA');
    assert.equal(publicPaymentAccess({ ...parked, STRIPE_LIVE_ENABLED: 'true' }, { userId: BETA }).code, 'STRIPE_LIVE_DISABLED');
    assert.equal(publicPaymentAccess(parked, {}).code, 'PAYMENTS_COMING_SOON');
    assert.equal(publicPaymentAccess(testKeys, { userId: BETA, allowlist: [] }).code, 'PAYMENTS_COMING_SOON');
    assert.equal(publicPaymentAccess(testKeys, { userId: OTHER, allowlist: [BETA, OTHER] }).code, 'STRIPE_TEST_BETA');
    assert.equal(stripeTestBetaPartiesAllowed([BETA, OTHER], BETA, OTHER), true);
    assert.equal(stripeTestBetaPartiesAllowed([BETA], BETA, OTHER), false);
    assert.equal(stripeTestBetaPartiesAllowed([BETA, OTHER], BETA, BETA), false);
    const open = { ...parked, LYANN_STRIPE_TEST_OPEN: 'all', LYANN_STRIPE_TEST_BETA_USER_IDS: '' };
    assert.equal(stripeTestBetaReady(open).open, true);
    assert.equal(publicPaymentAccess(open, { userId: OTHER }).code, 'STRIPE_TEST_BETA');
    assert.equal(publicPaymentAccess(open, {}).code, 'PAYMENTS_COMING_SOON');
    assert.equal(publicPaymentAccess({ ...open, STRIPE_LIVE_ENABLED: 'true' }, { userId: OTHER }).code, 'STRIPE_LIVE_DISABLED');
    assert.equal(stripeTestBetaPartiesAllowed([], OTHER, BETA, open), true);
    assert.equal(stripeTestBetaPartiesAllowed([], OTHER, OTHER, open), false);
    assert.equal(newPaymentIntakeDecision({ ...parked, STRIPE_PAYMENTS_INTAKE: 'closed' }).code, 'STRIPE_TEST_BETA');
    assert.equal(newPaymentIntakeDecision({ STRIPE_SECRET_KEY: 'sk_live_placeholder', STRIPE_LIVE_ENABLED: 'true', STRIPE_PAYMENTS_INTAKE: 'closed' }).open, false);
});

test('la fenêtre bêta n’existe qu’en Stripe Test, paiements publics fermés, liste d’identifiants valide', () => {
    assert.equal(stripeTestBetaReady(testKeys).open, true);
    assert.equal(userMayUseStripeTestBeta(testKeys, BETA.toUpperCase()), true);
    assert.equal(userMayUseStripeTestBeta(testKeys, OTHER), false);
    assert.equal(userMayUseStripeTestBeta(testKeys, ''), false);
    assert.deepEqual(publicPaymentAccess(testKeys, { userId: BETA }), { allow: true, code: 'STRIPE_TEST_BETA' });
    assert.equal(publicPaymentAccess(testKeys, { webhook: true }).code, 'STRIPE_TEST_BETA_WEBHOOK');
    assert.equal(publicPaymentAccess(testKeys, {}).code, 'PAYMENTS_COMING_SOON');
    assert.equal(publicPaymentAccess({ ...testKeys, LYANN_STRIPE_TEST_BETA_USER_IDS: '' }, { userId: BETA }).code, 'PAYMENTS_COMING_SOON');
    assert.deepEqual(stripeTestBetaUserIds({ LYANN_STRIPE_TEST_BETA_USER_IDS: `${BETA},pas-un-uuid` }), []);
    assert.equal(stripeTestBetaReady({ ...testKeys, LYANN_PUBLIC_PAYMENTS: '' }).open, false);
    assert.equal(isPublicPaymentPath('/v1/milestones/start-work'), false);
    assert.equal(isStripeWebhookPath('/api/webhooks/stripe'), true);
});

test('Stripe Live reste refusé, même pour un bêta-testeur listé', () => {
    const listed = { ...testKeys, userId: BETA };
    assert.equal(publicPaymentAccess({ ...testKeys, STRIPE_SECRET_KEY: 'sk_live_placeholder' }, listed).code, 'STRIPE_LIVE_DISABLED');
    assert.equal(publicPaymentAccess({ ...testKeys, STRIPE_PUBLISHABLE_KEY: 'pk_live_placeholder' }, listed).code, 'STRIPE_LIVE_DISABLED');
    assert.equal(publicPaymentAccess({ ...testKeys, STRIPE_LIVE_ENABLED: 'true' }, listed).code, 'STRIPE_LIVE_DISABLED');
    assert.equal(publicPaymentAccess({ ...testKeys, STRIPE_SECRET_KEY: 'sk_live_placeholder', STRIPE_LIVE_ENABLED: 'true' }, { webhook: true }).code, 'STRIPE_LIVE_DISABLED');
    const armed = {
        ...testKeys,
        STRIPE_SECRET_KEY: 'sk_live_placeholder',
        STRIPE_PUBLISHABLE_KEY: 'pk_live_placeholder',
        STRIPE_LIVE_ENABLED: 'true',
        STRIPE_LIVE_WEBHOOK_SECRET: 'whsec_live_money',
        STRIPE_LIVE_CONNECT_WEBHOOK_SECRET: 'whsec_live_connect'
    };
    assert.equal(liveArmingComplete(armed), true);
    assert.equal(publicPaymentAccess(armed, { webhook: true }).code, 'LIVE_WEBHOOK');
    assert.equal(publicPaymentAccess(armed, { userId: BETA }).code, 'PAYMENTS_INTAKE_CLOSED');
    assert.equal(publicPaymentAccess({ ...armed, LYANN_PUBLIC_PAYMENTS: '' }, { userId: BETA }).code, 'LIVE_PAYMENTS');
    assert.equal(stripeTestBetaReady({ ...testKeys, STRIPE_WEBHOOK_SECRET: '' }).open, false);
});

test('le paiement du chat ne continue que pour un bêta-testeur confirmé en Stripe Test', () => {
    const chat = fs.readFileSync(path.join(__dirname, '..', 'chat-logic.js'), 'utf8');
    const pay = chat.slice(chat.indexOf("else if (actionId === 'PAY_MISSION')"), chat.indexOf("else if (actionId === 'MARK_DONE')"));
    assert.match(chat, /payments_audience === 'stripe_test_beta'/);
    assert.match(chat, /pk_live_/);
    assert.match(chat, /pk_test_/);
    assert.ok(pay.indexOf('stripeTestCheckoutAllowed') < pay.indexOf('PAYMENTS_PAUSED_MESSAGE'));
    assert.ok(pay.indexOf('if (!allowed)') < pay.indexOf('ensurePayoutReadiness'));
    assert.match(pay, /showStripeTestNotice\(\)/);
    assert.ok(pay.indexOf('showStripeTestNotice()') < pay.indexOf("openChatChildSurface('chatCheckoutOverlay')"));
    assert.match(chat, /Mode test — Aucun argent réel/);
    assert.match(fs.readFileSync(path.join(__dirname, '..', 'api-client.js'), 'utf8'), /PAY_MISSION', label: 'Payer'/);
});

test('passerelle : le public reste fermé, le webhook Test s’ouvre, Live et un en-tête forgé non', async (t) => {
    const saved = { ...process.env };
    const jwt = (payload) => `eyJhbGciOiJub25lIn0.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.sig`;
    const call = async (gateway, url, headers = {}, method = 'POST') => {
        const res = { statusCode: 0, headers: {}, body: '', setHeader(k, v) { this.headers[k] = v; }, end(b) { this.body = b || ''; } };
        await gateway({ url, originalUrl: url, method, headers }, res);
        return { status: res.statusCode, body: res.body ? JSON.parse(res.body) : {} };
    };
    const load = () => {
        delete require.cache[require.resolve('../api/index.js')];
        return require('../api/index.js');
    };
    try {
        for (const key of Object.keys(process.env)) {
            if (/STRIPE|LYANN_PUBLIC_PAYMENTS|LYANN_RUNTIME|LYANN_REBUILD_STRIPE_TEST|LYANN_CUTOVER/.test(key)) delete process.env[key];
        }
        Object.assign(process.env, testKeys, {
            VERCEL_ENV: 'production',
            LYANN_CUTOVER_NEW_PRODUCTION: '1',
            SUPABASE_URL: `https://${NEW_REF}.supabase.co`,
            SUPABASE_SERVICE_ROLE_KEY: jwt({ role: 'service_role', ref: NEW_REF })
        });
        let gateway;
        try { gateway = load(); } catch (error) {
            if (error.code === 'MODULE_NOT_FOUND') return t.skip(`dépendances absentes : ${error.message.split('\n')[0]}`);
            throw error;
        }
        assert.equal((await call(gateway, '/v1/payments/create-milestone-intent')).body.code, 'PAYMENTS_COMING_SOON');
        assert.equal((await call(gateway, '/v1/payments/config', { 'x-forwarded-uri': '/v1/webhooks/stripe' }, 'GET')).body.code, 'PAYMENTS_COMING_SOON');
        const webhook = await call(gateway, '/v1/webhooks/stripe');
        assert.equal(webhook.status, 400);
        assert.equal(webhook.body.code, 'STRIPE_SIGNATURE_REQUIRED');

        process.env.STRIPE_SECRET_KEY = 'sk_live_placeholder';
        process.env.STRIPE_PUBLISHABLE_KEY = 'pk_live_placeholder';
        gateway = load();
        assert.equal((await call(gateway, '/v1/webhooks/stripe')).body.code, 'STRIPE_LIVE_DISABLED');
        assert.equal((await call(gateway, '/v1/payments/create-milestone-intent')).body.code, 'STRIPE_LIVE_DISABLED');
    } finally {
        for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
        Object.assign(process.env, saved);
        delete require.cache[require.resolve('../api/index.js')];
    }
});
