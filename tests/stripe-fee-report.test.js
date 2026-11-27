'use strict';

// Suivi administrateur des frais Stripe réels : lecture seule, aucune migration. Doublure d'API : aucun appel Stripe.
const test = require('node:test');
const assert = require('node:assert/strict');
const feePolicy = require('../fee-policy');
const { buildReport, main, SANDBOX } = require('../scripts/qa/stripe-fee-report');
const { simulateMission, STRIPE_SCENARIOS, CONNECT_SCENARIOS } = require('../scripts/qa/fee-policy-simulation');

function payment(id, version, chargeId, service = 18000) {
    const c = feePolicy.calculate(service, version);
    return {
        id, stripe_charge_id: chargeId, fee_policy_version: version, service_amount_cents: service, customer_fee_cents: c.customer_fee_cents,
        customer_total_cents: c.customer_total_cents, provider_fee_cents: c.provider_fee_cents, provider_net_cents: c.provider_net_cents,
        lyann_revenue_cents: c.lyann_revenue_cents, amount_gross_cents: c.customer_total_cents, amount_platform_fee_cents: c.lyann_revenue_cents,
        amount_provider_net_cents: c.provider_net_cents
    };
}
const fakeApi = (charges) => (path, params = []) => {
    if (path === '/v1/account') return { id: SANDBOX };
    if (path === '/v1/refunds') return { data: [] };
    const id = path.split('/').pop();
    const c = charges[id];
    return { id, amount: c.amount, currency: 'eur', livemode: false, amount_refunded: 0, application_fee_amount: null,
        payment_method_details: { card: { country: c.country, funding: 'credit', brand: 'visa' } },
        balance_transaction: { amount: c.amount, fee: c.fee, net: c.amount - c.fee, fee_details: [{ type: 'stripe_fee', amount: c.fee }] } };
};

test('le rapport agrège par politique et par origine de carte, sans jamais mélanger 3 % + 3 % et 5 % + 5 %', () => {
    const api = fakeApi({ ch_old1: { amount: 18540, fee: 609, country: 'US' }, ch_new1: { amount: 18900, fee: 295, country: 'FR' }, ch_new2: { amount: 18900, fee: 295, country: 'FR' } });
    const report = buildReport([payment('p1', 'v1_3_3', 'ch_old1'), payment('p2', 'v2_5_5', 'ch_new1'), payment('p3', 'v2_5_5', 'ch_new2'), { id: 'p4' }], api);
    assert.equal(report.tout_conforme, true, JSON.stringify(report.paiements));
    assert.deepEqual(report.par_politique.v1_3_3, { paiements: 1, total_demandeur_cents: 18540, commission_brute_cents: 1080, frais_stripe_cents: 609, marge_nette_cents: 471 });
    assert.deepEqual(report.par_politique.v2_5_5, { paiements: 2, total_demandeur_cents: 37800, commission_brute_cents: 3600, frais_stripe_cents: 590, marge_nette_cents: 3010 });
    assert.equal(report.par_origine_carte['FR/credit'].paiements, 2);
    assert.equal(report.par_origine_carte['US/credit'].frais_stripe_cents, 609);
    assert.equal(report.paiements.find((x) => x.payment_id === 'p4').ignored, 'aucune charge Stripe');
});

test('un paiement dont le montant ne suit pas sa politique rend le rapport non conforme ; mauvais compte : refus', () => {
    const api = fakeApi({ ch_x: { amount: 18540, fee: 609, country: 'FR' } });
    const crossed = { ...payment('p1', 'v2_5_5', 'ch_x'), fee_policy_version: 'v1_3_3' };
    assert.equal(buildReport([crossed], api).tout_conforme, false);
    assert.throws(() => buildReport([], () => ({ id: 'acct_autre' })), /sandbox inattendu/);
});

test('main : lecture seule (aucune commande Stripe autre que « get »), code de sortie 3 si non conforme', () => {
    const calls = [];
    const api = (path, params) => { calls.push(path); return fakeApi({ ch_a: { amount: 18540, fee: 609, country: 'FR' } })(path, params); };
    const logs = []; const original = console.log; console.log = (m) => logs.push(m);
    try {
        const code = main(['--payments-json', 'x.json'], api, () => JSON.stringify([payment('p1', 'v1_3_3', 'ch_a')]));
        assert.equal(code, 0);
        assert.deepEqual([...new Set(calls)].sort(), ['/v1/account', '/v1/charges/ch_a', '/v1/refunds']);
    } finally { console.log = original; }
    assert.ok(logs.some((l) => /v1_3_3 : 1 paiement/.test(l)));
});

test('simulation de mission : frais Stripe fixes multipliés par jalon, gain de la V2 conforme au calcul', () => {
    const eee = STRIPE_SCENARIOS.find((s) => s.id === 'eee');
    const none = CONNECT_SCENARIOS.find((s) => s.id === 'none');
    const payout = CONNECT_SCENARIOS.find((s) => s.id === 'payout');
    const single = simulateMission([600], 'v1_3_3', eee, none);
    const split = simulateMission([180, 180, 240], 'v1_3_3', eee, none);
    assert.equal(split.gross, single.gross);
    assert.equal(single.stripe, Math.round(61800 * 0.015) + 25, 'un paiement de 618,00 €');
    assert.equal(split.stripe, 2 * (Math.round(18540 * 0.015) + 25) + Math.round(24720 * 0.015) + 25, 'trois paiements : trois frais fixes');
    assert.ok(split.stripe > single.stripe, 'découper une mission coûte 0,50 € de frais fixes de plus');
    const v2 = simulateMission([180, 180, 240], 'v2_5_5', eee, payout);
    assert.equal(v2.gross, 6000);
    assert.equal(split.gross, 3600);
    assert.equal(v2.connect, 3 * 25 + Math.round(17100 * 0.0025) * 2 + Math.round(22800 * 0.0025));
});
