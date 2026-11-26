'use strict';

// Confirmation à la source des webhooks (backend QA) : un secret de signature divulgué ne doit pas permettre de fabriquer un événement financier.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { confirmWebhookEventAtSource, webhookVerifyAtSourceEnabled } = require('../api/stripe-policy');

const evt = (over = {}) => ({ id: 'evt_real1', type: 'payment_intent.succeeded', livemode: false, data: { object: { id: 'pi_1', amount: 18540 } }, ...over });
const stripeReturning = (remote) => ({ events: { retrieve: async () => remote } });
const stripeThrowing = (error) => ({ events: { retrieve: async () => { throw error; } } });

test('désactivé par défaut (production inchangée), activé seulement par LYANN_WEBHOOK_VERIFY_AT_SOURCE=1', () => {
    assert.equal(webhookVerifyAtSourceEnabled({}), false);
    assert.equal(webhookVerifyAtSourceEnabled({ LYANN_WEBHOOK_VERIFY_AT_SOURCE: 'true' }), false);
    assert.equal(webhookVerifyAtSourceEnabled({ LYANN_WEBHOOK_VERIFY_AT_SOURCE: '1' }), true);
});

test('événement identique chez Stripe : confirmé', async () => {
    assert.deepEqual(await confirmWebhookEventAtSource(stripeReturning(evt()), evt()), { ok: true });
});

test('événement forgé (identifiant inconnu chez Stripe) : refusé, sans nouvel essai', async () => {
    const missing = Object.assign(new Error('No such event'), { code: 'resource_missing', statusCode: 404 });
    assert.deepEqual(await confirmWebhookEventAtSource(stripeThrowing(missing), evt({ id: 'evt_forged' })), { ok: false, code: 'STRIPE_EVENT_UNCONFIRMED' });
});

test('événement réel détourné (type, objet ou mode modifiés) : refusé', async () => {
    for (const forged of [evt({ type: 'charge.refunded' }), evt({ livemode: true }), evt({ data: { object: { id: 'pi_OTHER', amount: 1 } } })]) {
        const r = await confirmWebhookEventAtSource(stripeReturning(evt()), forged);
        assert.equal(r.ok, false);
        assert.equal(r.code, 'STRIPE_EVENT_UNCONFIRMED');
    }
});

test('identifiant absent ou mal formé : refusé ; Stripe injoignable : refus TEMPORAIRE (Stripe réessaiera)', async () => {
    for (const bad of [null, {}, { id: 'pi_not_an_event' }, { id: 123 }]) assert.equal((await confirmWebhookEventAtSource(stripeReturning(evt()), bad)).ok, false);
    const down = await confirmWebhookEventAtSource(stripeThrowing(Object.assign(new Error('network'), { statusCode: 503 })), evt());
    assert.deepEqual(down, { ok: false, code: 'STRIPE_EVENT_CHECK_UNAVAILABLE', temporary: true });
});

test('le webhook réel applique la confirmation AVANT tout enregistrement ; le backend QA l\'active', () => {
    const server = fs.readFileSync(path.join(__dirname, '..', 'api', 'server.js'), 'utf8');
    const handler = server.slice(server.indexOf("app.post(['/v1/payments/webhook'"));
    const confirmAt = handler.indexOf('confirmWebhookEventAtSource(runtime.stripe, event)');
    assert.ok(confirmAt > 0);
    assert.ok(confirmAt < handler.indexOf("from('stripe_webhook_events').insert"), 'confirmation avant l\'insertion de l\'événement');
    assert.ok(confirmAt < handler.indexOf('admitStripeWebhookEvent') + 400);
    const qa = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'qa', 'hosted-qa-server.js'), 'utf8');
    assert.match(qa, /LYANN_WEBHOOK_VERIFY_AT_SOURCE: '1'/);
});

test('événement d\'un compte connecté : relu DANS ce compte (sinon les événements Connect réels seraient refusés)', async () => {
    const calls = [];
    const stripe = { events: { retrieve: async (id, params, options) => { calls.push({ id, options }); return options && options.stripeAccount === 'acct_1Real' ? evt({ id: 'evt_conn', type: 'account.updated', account: 'acct_1Real', data: { object: { id: 'acct_1Real' } } }) : (() => { throw Object.assign(new Error('No such event'), { code: 'resource_missing', statusCode: 404 }); })(); } } };
    const real = evt({ id: 'evt_conn', type: 'account.updated', account: 'acct_1Real', data: { object: { id: 'acct_1Real' } } });
    assert.deepEqual(await confirmWebhookEventAtSource(stripe, real), { ok: true });
    assert.deepEqual(calls[0].options, { stripeAccount: 'acct_1Real' });
    // compte inventé : introuvable => refusé ; identifiant de compte mal formé : relu sur la plateforme => introuvable => refusé
    assert.equal((await confirmWebhookEventAtSource(stripe, { ...real, account: 'acct_1Forged' })).ok, false);
    assert.equal((await confirmWebhookEventAtSource(stripe, { ...real, account: 'not an account' })).ok, false);
});
