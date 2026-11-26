'use strict';

// Retour d'onboarding Connect du banc QA : isolé (adresse privée du backend QA), refusé partout ailleurs, et jamais une validation.

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const policy = require('../api/stripe-policy');
const { createQaEntry, QA_CONNECT_RETURN_PATH } = require('../scripts/qa/gateway-entry');

const QA = {
    LYANN_QA_CONNECT_RETURN_ORIGIN: 'http://192.168.1.27:8787',
    SUPABASE_URL: 'https://bmbmdnytctdxktwjmmqn.supabase.co',
    STRIPE_SECRET_KEY: 'sk_test_' + 'a'.repeat(24)
};

test('en QA, les deux URL Stripe pointent vers la page du backend QA, quelle que soit l\'URL demandée par le client', () => {
    for (const asked of ['https://lyann.app/?action=finances&connect=return', 'https://evil.example/?connect=return', 'capacitor://localhost/feed.html', '', undefined]) {
        assert.equal(policy.safeStripeReturnUrl(asked, QA), 'http://192.168.1.27:8787/v1/qa/connect-return?connect=return');
    }
    assert.equal(policy.safeStripeReturnUrl('https://lyann.app/?connect=refresh', QA), 'http://192.168.1.27:8787/v1/qa/connect-return?connect=refresh');
});

test('sans opt-in, ou hors cible QA / Stripe Test / adresse privée, le comportement historique est inchangé', () => {
    const history = 'https://lyann.app/?action=finances&connect=return';
    const without = { ...QA }; delete without.LYANN_QA_CONNECT_RETURN_ORIGIN;
    assert.equal(policy.safeStripeReturnUrl(history, without), history);
    const refused = [
        { ...QA, SUPABASE_URL: 'https://gzispjfoywklpqatjyop.supabase.co' },
        { ...QA, SUPABASE_URL: 'https://tdktfbtqceldlaeqjtow.supabase.co' },
        { ...QA, STRIPE_SECRET_KEY: 'sk_live_' + 'a'.repeat(24) },
        { ...QA, STRIPE_LIVE_ENABLED: '1' },
        { ...QA, VERCEL_ENV: 'preview' },
        { ...QA, VERCEL: '1' },
        { ...QA, LYANN_QA_CONNECT_RETURN_ORIGIN: 'https://192.168.1.27:8787' },
        { ...QA, LYANN_QA_CONNECT_RETURN_ORIGIN: 'http://lyann.app' },
        { ...QA, LYANN_QA_CONNECT_RETURN_ORIGIN: 'http://8.8.8.8:8787' },
        { ...QA, LYANN_QA_CONNECT_RETURN_ORIGIN: 'http://user:pw@192.168.1.27:8787' },
        { ...QA, LYANN_QA_CONNECT_RETURN_ORIGIN: 'http://192.168.1.27:8787/autre' }
    ];
    for (const env of refused) {
        const noOptIn = { ...env }; delete noOptIn.LYANN_QA_CONNECT_RETURN_ORIGIN;
        const got = policy.safeStripeReturnUrl(history, env);
        assert.equal(got, policy.safeStripeReturnUrl(history, noOptIn), 'identique à la politique sans opt-in : ' + env.LYANN_QA_CONNECT_RETURN_ORIGIN + ' ' + env.SUPABASE_URL);
        assert.equal(got.includes('/v1/qa/connect-return'), false);
    }
});

test('la page de retour est statique, sans script ni écho de paramètre, et dit qu\'elle ne valide rien', async () => {
    const forwarded = [];
    const server = http.createServer(createQaEntry({ gateway: async (req, res) => { forwarded.push(req.url); res.end('x'); }, isQaAuthor: async () => false }));
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const base = 'http://127.0.0.1:' + server.address().port;
    try {
        const res = await fetch(base + QA_CONNECT_RETURN_PATH + '?connect=return&x=<script>alert(1)</script>');
        assert.equal(res.status, 200);
        assert.match(res.headers.get('content-type'), /text\/html/);
        assert.match(res.headers.get('content-security-policy'), /default-src 'none'/);
        assert.equal(res.headers.get('cache-control'), 'no-store');
        const html = await res.text();
        assert.match(html, /ne confirme pas que votre compte de versement est actif/);
        assert.equal(/<script|alert\(1\)|https?:\/\/(?!www\.w3)/i.test(html), false);
        assert.equal((await fetch(base + QA_CONNECT_RETURN_PATH, { method: 'POST' })).status, 405);
        assert.equal(forwarded.length, 0, 'la page ne passe pas par la passerelle ni l\'application');
    } finally { server.close(); }
});

test('le serveur QA transmet l\'origine de retour construite sur son adresse privée', () => {
    const { buildServerEnv } = require('../scripts/qa/hosted-qa-server');
    const env = buildServerEnv({ stripe: { STRIPE_SECRET_KEY: QA.STRIPE_SECRET_KEY, STRIPE_PUBLISHABLE_KEY: 'pk_test_' + 'b'.repeat(24), STRIPE_WEBHOOK_SECRET: 'whsec_' + 'c'.repeat(20) }, serviceKey: 'x', anonKey: 'y', port: 8787, bind: '192.168.1.27', empty: '/dev/null' });
    assert.equal(env.LYANN_QA_CONNECT_RETURN_ORIGIN, 'http://192.168.1.27:8787');
    assert.equal(policy.qaConnectReturnOrigin({ ...env, SUPABASE_URL: QA.SUPABASE_URL }), 'http://192.168.1.27:8787');
});
