'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { evaluate, SANDBOX } = require('../scripts/qa/first-payment-stripe-check');

const account = { id: SANDBOX };
const pi = (o = {}) => ({ id: 'pi_1', status: 'succeeded', amount: 18540, currency: 'eur', livemode: false, ...o });

test('avant paiement : rien chez Stripe = conforme', () => {
    const r = evaluate({ account, intents: [], transfers: [], refunds: [] });
    assert.equal(r.ok, true);
    assert.equal(r.state, 'AVANT_PAIEMENT');
});

test('après le premier paiement : un seul PaymentIntent de 185,40 € réussi, aucun transfert ni remboursement', () => {
    const r = evaluate({ account, intents: [pi()], transfers: [], refunds: [] });
    assert.equal(r.ok, true);
    assert.equal(r.state, 'PAYÉ');
});

test('anomalies détectées : double PaymentIntent, mauvais montant, transfert, remboursement, Live, autre compte', () => {
    assert.match(evaluate({ account, intents: [pi(), pi({ id: 'pi_2' })], transfers: [], refunds: [] }).problems.join(), /2 PaymentIntents/);
    assert.match(evaluate({ account, intents: [pi({ amount: 18000 })], transfers: [], refunds: [] }).problems.join(), /montant 18000/);
    assert.match(evaluate({ account, intents: [pi()], transfers: [{}], refunds: [] }).problems.join(), /transfert/);
    assert.match(evaluate({ account, intents: [pi()], transfers: [], refunds: [{}] }).problems.join(), /remboursement/);
    assert.match(evaluate({ account, intents: [pi({ livemode: true })], transfers: [], refunds: [] }).problems.join(), /Live/);
    assert.match(evaluate({ account: { id: 'acct_1U1RkJLqYzmscXLu' }, intents: [], transfers: [], refunds: [] }).problems.join(), /identité/);
});
