'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { planRefund, planIdempotencyKey, SCENARIO } = require('../api/refund-plan');
const { applyChargeRefunded } = require('../api/stripe-policy');

const payment = (extra) => ({
    id: 'pay-1',
    payment_status: 'SUCCEEDED',
    transfer_status: 'PENDING_VALIDATION',
    customer_total_cents: 2149,
    customer_fee_cents: 149,
    provider_net_cents: 1940,
    amount_refunded_cents: 0,
    stripe_refund_id: null,
    stripe_transfer_id: null,
    ...(extra || {})
});

test('before the service starts, a legitimate cancellation refunds everything, LYANN fee included', () => {
    const plan = planRefund({ payment: payment(), scenario: SCENARIO.BEFORE_START, started: false, legitimate: true });
    assert.equal(plan.ok, true);
    assert.equal(plan.refund_cents, 2149);
    assert.equal(plan.fee_refund_cents, 149);
    assert.equal(plan.expected_payment_status, 'REFUNDED');
    assert.equal(plan.closes_milestone, true);
    assert.equal(plan.execution.enabled, false);
});

test('before_start refuses a started service and an unaccepted reason', () => {
    assert.equal(planRefund({ payment: payment(), scenario: SCENARIO.BEFORE_START, started: true, legitimate: true }).code, 'SERVICE_ALREADY_STARTED');
    assert.equal(planRefund({ payment: payment(), scenario: SCENARIO.BEFORE_START, started: false, legitimate: false }).code, 'CANCELLATION_REASON_NOT_ACCEPTED');
});

test('a dispute resolved entirely for the requester refunds everything, and only then', () => {
    const disputed = payment({ payment_status: 'DISPUTED' });
    const ok = planRefund({ payment: disputed, scenario: SCENARIO.DISPUTE_FULL_CLIENT, disputeResolution: 'RESOLVED_CLIENT' });
    assert.equal(ok.ok, true);
    assert.equal(ok.refund_cents, 2149);
    assert.equal(ok.fee_refund_cents, 149);
    assert.equal(planRefund({ payment: disputed, scenario: SCENARIO.DISPUTE_FULL_CLIENT, disputeResolution: 'RESOLVED_PARTIAL' }).code, 'DISPUTE_NOT_RESOLVED_FOR_REQUESTER');
    assert.equal(planRefund({ payment: disputed, scenario: SCENARIO.DISPUTE_FULL_CLIENT, disputeResolution: 'RESOLVED_PROVIDER' }).code, 'DISPUTE_NOT_RESOLVED_FOR_REQUESTER');
    assert.equal(planRefund({ payment: disputed, scenario: SCENARIO.BEFORE_START, started: false, legitimate: true }).code, 'PAYMENT_NOT_REFUNDABLE');
});

test('a transfer that already left is never refunded from the plan', () => {
    for (const extra of [{ transfer_status: 'TRANSFERRED' }, { stripe_transfer_id: 'tr_1' }, { transfer_status: 'REVERSAL_PROCESSING' }]) {
        const plan = planRefund({ payment: payment(extra), scenario: SCENARIO.BEFORE_START, started: false, legitimate: true });
        assert.equal(plan.code, 'TRANSFER_EXISTS_NEEDS_REVERSAL');
        assert.equal(plan.ok, false);
    }
});

test('an already refunded or reserved payment is refused (no double refund)', () => {
    assert.equal(planRefund({ payment: payment({ payment_status: 'REFUNDED' }), scenario: SCENARIO.BEFORE_START, legitimate: true }).code, 'ALREADY_REFUNDED');
    assert.equal(planRefund({ payment: payment({ stripe_refund_id: 'pending_re_pay-1' }), scenario: SCENARIO.BEFORE_START, legitimate: true }).code, 'REFUND_ALREADY_RESERVED');
});

test('Stripe read-only evidence must match the ledger before anything is planned', () => {
    const charge = { amount: 2149, amount_refunded: 0 };
    assert.equal(planRefund({ payment: payment(), scenario: SCENARIO.BEFORE_START, legitimate: true, stripeCharge: charge }).ok, true);
    assert.equal(planRefund({ payment: payment(), scenario: SCENARIO.BEFORE_START, legitimate: true, stripeCharge: { amount: 2149, amount_refunded: 500 } }).code, 'LEDGER_MISMATCH_RECONCILE_FIRST');
    assert.equal(planRefund({ payment: payment(), scenario: SCENARIO.BEFORE_START, legitimate: true, stripeCharge: { amount: 3000, amount_refunded: 0 } }).code, 'CHARGE_AMOUNT_MISMATCH');
});

test('partial refund then complement: the complement covers only what is left, with its own idempotency key', () => {
    const first = planRefund({ payment: payment(), scenario: SCENARIO.PARTIAL_EXPLICIT, split: { refund_cents: 1000, release_cents: 1000, retained_cents: 149, fee_refund_cents: 0, decision_ref: 'DEC-1' } });
    assert.equal(first.ok, true);
    assert.equal(first.expected_payment_status, 'PARTIALLY_REFUNDED');
    assert.equal(first.closes_milestone, false);
    const afterFirst = payment({ payment_status: 'PARTIALLY_REFUNDED', amount_refunded_cents: 1000, stripe_refund_id: 're_1' });
    const complement = planRefund({ payment: afterFirst, scenario: SCENARIO.BEFORE_START, started: false, legitimate: true, stripeCharge: { amount: 2149, amount_refunded: 1000 } });
    assert.equal(complement.ok, true);
    assert.equal(complement.refund_cents, 1149);
    assert.equal(complement.cumulative_refunded_cents, 2149);
    assert.equal(complement.expected_payment_status, 'REFUNDED');
    assert.notEqual(complement.idempotency_key, first.idempotency_key);
    assert.equal(complement.idempotency_key, planIdempotencyKey('pay-1', 2149));
});

test('same plan, same idempotency key (a retry cannot create a second refund)', () => {
    const a = planRefund({ payment: payment(), scenario: SCENARIO.BEFORE_START, legitimate: true });
    const b = planRefund({ payment: payment(), scenario: SCENARIO.BEFORE_START, legitimate: true });
    assert.equal(a.idempotency_key, b.idempotency_key);
});

test('partial_explicit needs a recorded decision and every cent accounted for', () => {
    const base = { refund_cents: 1000, release_cents: 1000, retained_cents: 149, fee_refund_cents: 0, decision_ref: 'DEC-2' };
    const run = (split) => planRefund({ payment: payment(), scenario: SCENARIO.PARTIAL_EXPLICIT, split });
    assert.equal(run(undefined).code, 'SPLIT_REQUIRED');
    assert.equal(run({ ...base, decision_ref: '  ' }).code, 'SPLIT_DECISION_REFERENCE_REQUIRED');
    assert.equal(run({ ...base, retained_cents: 100 }).code, 'SPLIT_DOES_NOT_ADD_UP');
    assert.equal(run({ ...base, refund_cents: 1000.5 }).code, 'SPLIT_INVALID_AMOUNTS');
    assert.equal(run({ ...base, release_cents: 1950, refund_cents: 100, retained_cents: 99 }).code, 'RELEASE_EXCEEDS_PROVIDER_NET');
    assert.equal(run({ ...base, fee_refund_cents: 200 }).code, 'FEE_REFUND_EXCEEDS_BOUNDS');
    assert.equal(run({ refund_cents: 0, release_cents: 1940, retained_cents: 209, fee_refund_cents: 0, decision_ref: 'DEC-3' }).code, 'NO_REFUND_IN_SPLIT');
});

test('a plan never claims execution is open', () => {
    const plan = planRefund({ payment: payment(), scenario: SCENARIO.BEFORE_START, legitimate: true });
    assert.equal(plan.execution.enabled, false);
    assert.equal(planRefund({ payment: payment({ transfer_status: 'TRANSFERRED' }), scenario: SCENARIO.BEFORE_START, legitimate: true }).execution.enabled, false);
});

// ---- webhook transition: partial, then complement

const refundEvent = (cumulative, id) => ({ id: 'ch_1', amount: 2149, amount_refunded: cumulative, refunds: { data: [{ id }] } });

test('a complement moves PARTIALLY_REFUNDED to REFUNDED once the cumulative amount covers the total', () => {
    const partial = payment({ payment_status: 'PARTIALLY_REFUNDED', amount_refunded_cents: 1000, stripe_refund_id: 're_1' });
    const step = applyChargeRefunded(partial, refundEvent(2149, 're_2'), {});
    assert.equal(step.apply, true);
    assert.equal(step.action, 'advance_partial');
    assert.equal(step.payment_status, 'REFUNDED');
    assert.equal(step.amount_refunded_cents, 2149);
    assert.equal(step.stripe_refund_id, 're_2');
    assert.equal(step.expectStatus, 'PARTIALLY_REFUNDED');
});

test('a second partial keeps PARTIALLY_REFUNDED and records the new cumulative amount', () => {
    const partial = payment({ payment_status: 'PARTIALLY_REFUNDED', amount_refunded_cents: 1000, stripe_refund_id: 're_1' });
    const step = applyChargeRefunded(partial, refundEvent(1500, 're_2'), {});
    assert.equal(step.payment_status, 'PARTIALLY_REFUNDED');
    assert.equal(step.amount_refunded_cents, 1500);
});

test('a replayed or older figure changes nothing', () => {
    const partial = payment({ payment_status: 'PARTIALLY_REFUNDED', amount_refunded_cents: 1500, stripe_refund_id: 're_2' });
    assert.equal(applyChargeRefunded(partial, refundEvent(1500, 're_2'), {}).apply, false);
    assert.equal(applyChargeRefunded(partial, refundEvent(1000, 're_1'), {}).apply, false);
    assert.equal(applyChargeRefunded(partial, refundEvent(1500, 're_2'), {}).action, 'already_synced');
});

test('a charge without a cumulative amount never advances a partial refund', () => {
    const partial = payment({ payment_status: 'PARTIALLY_REFUNDED', amount_refunded_cents: 1000, stripe_refund_id: 're_1' });
    const step = applyChargeRefunded(partial, { id: 'ch_1', refunds: { data: [{ id: 're_2' }] } }, {});
    assert.equal(step.apply, false);
});

test('the fee policy still decides what "full" means for a complement', () => {
    const partial = payment({ payment_status: 'PARTIALLY_REFUNDED', amount_refunded_cents: 1000, stripe_refund_id: 're_1' });
    const retain = { LYANN_CUSTOMER_FEE_REFUND: 'retain' };
    assert.equal(applyChargeRefunded(partial, refundEvent(2000, 're_2'), retain).payment_status, 'REFUNDED');
    assert.equal(applyChargeRefunded(partial, refundEvent(2000, 're_2'), {}).payment_status, 'PARTIALLY_REFUNDED');
});

// ---- real events no longer embed charge.refunds (Stripe API 2026-07-29)

const { chargeWithRefunds } = require('../api/refund-reconciliation');

test('a charge without embedded refunds receives the Stripe refund list, newest first', async () => {
    let asked = null;
    const stripe = { refunds: { list: async (q) => { asked = q; return { data: [{ id: 're_new', status: 'succeeded' }, { id: 're_old', status: 'succeeded' }, { id: 're_bad', status: 'failed' }] }; } } };
    const enriched = await chargeWithRefunds(stripe, { id: 'ch_1', amount_refunded: 1500 });
    assert.deepEqual(asked, { charge: 'ch_1', limit: 10 });
    assert.deepEqual(enriched.refunds.data.map((r) => r.id), ['re_new', 're_old']);
    assert.equal(enriched.amount_refunded, 1500);
});

test('an event that already carries refunds is left alone, and a Stripe read failure is not swallowed', async () => {
    const stripe = { refunds: { list: async () => { throw new Error('boom'); } } };
    const carried = { id: 'ch_1', refunds: { data: [{ id: 're_1' }] } };
    assert.equal(await chargeWithRefunds(stripe, carried), carried);
    await assert.rejects(() => chargeWithRefunds(stripe, { id: 'ch_1' }));
    await assert.rejects(() => chargeWithRefunds(null, { id: 'ch_1' }));
});

test('a real-shaped event, once enriched, completes a reserved refund', async () => {
    const stripe = { refunds: { list: async () => ({ data: [{ id: 're_real', status: 'succeeded' }] }) } };
    const reserved = payment({ stripe_refund_id: 'pending_re_pay-1' });
    const charge = await chargeWithRefunds(stripe, { id: 'ch_1', amount: 2149, amount_refunded: 2149 });
    const step = applyChargeRefunded(reserved, charge, {});
    assert.equal(step.apply, true);
    assert.equal(step.payment_status, 'REFUNDED');
    assert.equal(step.stripe_refund_id, 're_real');
});
