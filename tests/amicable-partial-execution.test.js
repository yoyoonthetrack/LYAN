'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('path');
const {
    computeSettlement,
    executeAgreedPartial,
    createAmicableMemoryStore
} = require('../api/dispute-settlement');
const { createFakeStripe } = require('./helpers/dispute-settlement-fakes');
const { releasePaymentDecision, evaluateTransfer } = require('../api/stripe-policy');

function payment10() {
    return {
        id: 'pay-ami',
        mission_id: 'mis-ami',
        milestone_id: 'ms-ami',
        requester_id: 'user-req',
        provider_id: 'user-pro',
        payment_status: 'SUCCEEDED',
        transfer_status: 'PENDING_VALIDATION',
        stripe_payment_intent_id: 'pi_ami',
        stripe_charge_id: 'ch_1',
        stripe_refund_id: null,
        stripe_transfer_id: null,
        service_amount_cents: 1000,
        customer_fee_cents: 149,
        customer_total_cents: 1149,
        provider_fee_cents: 50,
        provider_net_cents: 950,
        amount_refunded_cents: 0,
        fee_policy_version: 'v2_5_5',
        created_at: '2026-12-11T08:00:00.000Z',
        metadata: {}
    };
}

function world() {
    const payment = payment10();
    const plan = computeSettlement(payment, 30);
    return {
        clock: { t: Date.parse('2026-12-11T09:00:00.000Z') },
        payment,
        milestone: { id: 'ms-ami', status: 'IN_PROGRESS', cancellation_status: 'ACCEPTED' },
        plan
    };
}

function deps(row, stripe, extra) {
    return Object.assign({
        env: { STRIPE_SECRET_KEY: 'sk_test_amicable' },
        stripe,
        store: createAmicableMemoryStore(row),
        connectAccount: async () => ({ ok: true, accountId: 'acct_pro' }),
        liveBetaAllowed: async () => false,
        productionTarget: () => false
    }, extra || {});
}

function run(row, stripe, extra) {
    return executeAgreedPartial({
        payment: row.payment,
        milestone: row.milestone,
        pct: 30,
        deps: deps(row, stripe, extra)
    });
}

function ops(stripe, name) {
    return stripe.calls.filter((call) => call.op === name);
}

test('10 € at 30 % : one refund of 700 and one transfer of 285, closed only after both', async () => {
    const row = world();
    const stripe = createFakeStripe(row);
    const result = await run(row, stripe);
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.status, 'DONE');
    assert.equal(result.refund_cents, 700);
    assert.equal(result.transfer_cents, 285);
    assert.equal(result.retained_cents, 164);
    assert.equal(ops(stripe, 'refunds.create').length, 1);
    assert.equal(ops(stripe, 'transfers.create').length, 1);
    assert.equal(ops(stripe, 'refunds.create')[0].params.amount, 700);
    assert.equal(ops(stripe, 'refunds.create')[0].key, 'lyann:amicable:pay-ami:refund');
    assert.equal(ops(stripe, 'refunds.create')[0].params.metadata.kind, 'amicable_partial');
    assert.equal(ops(stripe, 'transfers.create')[0].params.amount, 285);
    assert.equal(ops(stripe, 'transfers.create')[0].key, 'lyann:amicable:pay-ami:transfer:1');
    assert.equal(ops(stripe, 'transfers.create')[0].params.metadata.kind, 'amicable_partial');
    assert.equal(ops(stripe, 'transfers.create')[0].params.destination, 'acct_pro');
    assert.doesNotMatch(ops(stripe, 'transfers.create')[0].params.description, /litige/i);
    assert.equal(row.payment.payment_status, 'PARTIALLY_REFUNDED');
    assert.equal(row.payment.amount_refunded_cents, 700);
    assert.equal(row.payment.service_refunded_cents, 700);
    assert.equal(row.payment.customer_fee_refunded_cents, 0);
    assert.equal(row.payment.provider_fee_reversed_cents, 35);
    assert.equal(row.payment.provider_net_reversed_cents, 665);
    assert.equal(row.payment.transfer_status, 'TRANSFERRED');
    assert.equal(row.milestone.status, 'RELEASED');
    assert.equal(stripe.refunds_list.length, 1);
    assert.equal(stripe.transfers_list.length, 1);

    const again = await run(row, stripe);
    assert.equal(again.ok, true);
    assert.equal(again.idempotent, true);
    assert.equal(again.stripe_called, false);
    assert.equal(ops(stripe, 'refunds.create').length, 1);
    assert.equal(ops(stripe, 'transfers.create').length, 1);
});

test('a transfer failure keeps the refund and does not close; the retry does not refund again', async () => {
    const row = world();
    const stripe = createFakeStripe(row);
    stripe.inject('transfers.create', 'definitive');
    const first = await run(row, stripe);
    assert.equal(first.code, 'TRANSFER_REFUSED');
    assert.equal(first.resumable, true);
    assert.equal(first.stripe_called, true);
    assert.equal(row.payment.payment_status, 'PARTIALLY_REFUNDED');
    assert.equal(row.payment.amount_refunded_cents, 700);
    assert.equal(row.payment.stripe_transfer_id, null);
    assert.equal(row.milestone.status, 'IN_PROGRESS');
    assert.equal(stripe.refunds_list.length, 1);
    assert.equal(stripe.transfers_list.length, 0);

    const second = await run(row, stripe);
    assert.equal(second.ok, true, JSON.stringify(second));
    assert.equal(second.status, 'DONE');
    assert.equal(ops(stripe, 'refunds.create').length, 1);
    assert.equal(stripe.refunds_list.length, 1);
    assert.equal(stripe.transfers_list.length, 1);
    assert.equal(stripe.transfers_list[0].amount, 285);
    assert.equal(row.milestone.status, 'RELEASED');
});

test('two confirms create a single refund and a single transfer', async () => {
    const row = world();
    const stripe = createFakeStripe(row);
    const shared = deps(row, stripe);
    const results = await Promise.all([
        executeAgreedPartial({ payment: row.payment, milestone: row.milestone, pct: 30, deps: shared }),
        executeAgreedPartial({ payment: row.payment, milestone: row.milestone, pct: 30, deps: shared }),
        executeAgreedPartial({ payment: row.payment, milestone: row.milestone, pct: 30, deps: shared })
    ]);
    const winners = results.filter((item) => item.ok && item.idempotent !== true);
    assert.equal(winners.length, 1, JSON.stringify(results));
    for (const item of results.filter((entry) => !entry.ok)) assert.equal(item.code, 'SETTLEMENT_IN_PROGRESS');
    assert.equal(stripe.refunds_list.length, 1);
    assert.equal(stripe.transfers_list.length, 1);
    assert.equal(row.milestone.status, 'RELEASED');
});

test('Connect is checked before any refund', async () => {
    const row = world();
    const stripe = createFakeStripe(row);
    const result = await run(row, stripe, { connectAccount: async () => ({ ok: false, code: 'CONNECT_NOT_READY' }) });
    assert.equal(result.code, 'CONNECT_NOT_READY');
    assert.equal(result.stripe_called, false);
    assert.equal(ops(stripe, 'refunds.create').length, 0);
    assert.equal(ops(stripe, 'transfers.create').length, 0);
    assert.equal(row.payment.payment_status, 'SUCCEEDED');
    assert.equal(row.payment.stripe_refund_id, null);
    assert.equal(row.milestone.status, 'IN_PROGRESS');
});

test('a live payment outside the beta calls Stripe zero times', async () => {
    const row = world();
    row.payment.stripe_funds = 'live';
    let calls = 0;
    const stripe = new Proxy({}, { get() { calls += 1; throw new Error('stripe'); } });
    const result = await run(row, stripe, {
        env: { STRIPE_SECRET_KEY: 'sk_live_amicable', STRIPE_LIVE_ENABLED: 'true' },
        liveBetaAllowed: async () => false,
        productionTarget: () => true
    });
    assert.equal(result.ok, false);
    assert.equal(result.code, 'LIVE_BETA_FORBIDDEN');
    assert.equal(result.stripe_called, false);
    assert.equal(calls, 0);
    assert.equal(row.payment.payment_status, 'SUCCEEDED');
    assert.equal(row.payment.stripe_refund_id, null);
});

test('the amicable path does not use the admin dispute arm', () => {
    const source = fs.readFileSync(path.join(__dirname, '../api/dispute-settlement.js'), 'utf8');
    const fn = source.split('async function executeAgreedPartial')[1].split('function amicableSettlementView')[0];
    assert.match(fn, /lyann:amicable:/);
    assert.doesNotMatch(fn, /executionGate|LYANN_DISPUTE_SETTLEMENT/);
    const server = fs.readFileSync(path.join(__dirname, '../api/server.js'), 'utf8');
    const route = server.split("app.post('/v1/milestones/confirm-partial-cancel'")[1].split('// 7. LEGACY')[0];
    assert.match(route, /readShare\(req\.body/);
    assert.match(route, /executeAgreedPartial/);
    assert.doesNotMatch(route, /refunds\.create|transfers\.create/);
    assert.match(server, /cancellationHoldsFunds\(milestone\)/);
    assert.match(server, /cancellation_status\.is\.null,cancellation_status\.eq\.REFUSED/);
});

test('funds stay protected while a cancellation is requested or accepted', () => {
    const payment = {
        payment_status: 'SUCCEEDED',
        transfer_status: 'PENDING_VALIDATION',
        stripe_refund_id: null,
        stripe_transfer_id: null,
        client_validated_at: null
    };
    for (const cancellation_status of ['REQUESTED', 'ACCEPTED']) {
        const milestone = { status: 'COMPLETED', cancellation_status };
        assert.equal(releasePaymentDecision({
            authUid: 'user-req',
            requesterId: 'user-req',
            milestone,
            payment
        }).code, 'CANCELLATION_PENDING');
        assert.equal(evaluateTransfer({
            payment,
            milestone,
            providerAccountId: 'acct_pro',
            destinationAccountId: 'acct_pro'
        }).code, 'CANCELLATION_PENDING');
    }
    const refused = releasePaymentDecision({
        authUid: 'user-req',
        requesterId: 'user-req',
        milestone: { status: 'COMPLETED', cancellation_status: 'REFUSED' },
        payment
    });
    assert.equal(refused.action, 'release');
});
