'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('path');
const {
    computeSettlement,
    executeAgreedPartial,
    createAmicableMemoryStore,
    createSupabaseAmicableStore,
    amicablePartialSettled
} = require('../api/dispute-settlement');
const { createFakeStripe } = require('./helpers/dispute-settlement-fakes');
const { applyChargeRefunded, chargeRefundedPersistPatch } = require('../api/stripe-policy');

const OFFER = 'lyann-cancel:v1:7fc0945b-3fda-43cc-8c62-b2490bda7927:30';

function payment10(extra) {
    return Object.assign({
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
        stripe_reversal_id: null,
        service_amount_cents: 1000,
        customer_fee_cents: 149,
        customer_total_cents: 1149,
        provider_fee_cents: 50,
        provider_net_cents: 950,
        amount_refunded_cents: 0,
        service_refunded_cents: 0,
        customer_fee_refunded_cents: 0,
        provider_fee_reversed_cents: 0,
        provider_net_reversed_cents: 0,
        fee_policy_version: 'v2_5_5',
        created_at: '2026-12-11T08:00:00.000Z',
        metadata: {}
    }, extra || {});
}

function milestone(extra) {
    return Object.assign({
        id: 'ms-ami',
        status: 'IN_PROGRESS',
        cancellation_status: 'ACCEPTED',
        cancellation_reason: OFFER
    }, extra || {});
}

function world(paymentExtra, milestoneExtra) {
    const payment = payment10(paymentExtra);
    return {
        clock: { t: Date.parse('2026-12-12T12:40:00.000Z') },
        payment,
        milestone: milestone(milestoneExtra),
        plan: computeSettlement(payment, 30)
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

function seedRefundAndTransfer(stripe, transferExtra) {
    stripe.refunds_list.push({ id: 're_existing', amount: 700, status: 'succeeded', payment_intent: 'pi_ami' });
    stripe.charge.amount_refunded = 700;
    stripe.transfers_list.push(Object.assign({
        id: 'tr_existing',
        amount: 285,
        currency: 'eur',
        destination: 'acct_pro',
        reversed: false,
        amount_reversed: 0,
        source_transaction: 'ch_1',
        metadata: {
            milestone_id: 'ms-ami',
            payment_id: 'pay-ami',
            kind: 'amicable_partial',
            provider_share_pct: '30'
        }
    }, transferExtra || {}));
}

function closedShape(extra) {
    return payment10(Object.assign({
        payment_status: 'PARTIALLY_REFUNDED',
        transfer_status: 'TRANSFERRED',
        stripe_refund_id: 're_existing',
        stripe_transfer_id: 'tr_existing',
        amount_refunded_cents: 700,
        service_refunded_cents: 700,
        customer_fee_refunded_cents: 0,
        provider_fee_reversed_cents: 35,
        provider_net_reversed_cents: 665
    }, extra || {}));
}

test('webhook before the recorder still writes the reversals and does not refund again', async () => {
    const row = world({
        payment_status: 'PARTIALLY_REFUNDED',
        stripe_refund_id: 're_existing',
        amount_refunded_cents: 700,
        service_refunded_cents: 700,
        customer_fee_refunded_cents: 0,
        provider_fee_reversed_cents: 0,
        provider_net_reversed_cents: 0
    });
    const stripe = createFakeStripe(row);
    stripe.refunds_list.push({ id: 're_existing', amount: 700, status: 'succeeded', payment_intent: 'pi_ami' });
    stripe.charge.amount_refunded = 700;
    const result = await run(row, stripe);
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(ops(stripe, 'refunds.create').length, 0);
    assert.equal(ops(stripe, 'transfers.create').length, 1);
    assert.equal(ops(stripe, 'transfers.create')[0].params.amount, 285);
    assert.equal(row.payment.provider_fee_reversed_cents, 35);
    assert.equal(row.payment.provider_net_reversed_cents, 665);
    assert.equal(row.milestone.status, 'RELEASED');
});

test('recorder before the webhook keeps the reversals', () => {
    const row = world();
    const plan = computeSettlement(row.payment, 30);
    const reserved = Object.assign({}, row.payment, { stripe_refund_id: 'pending_re_pay-ami' });
    const charge = { id: 'ch_1', amount_refunded: 700, refunds: { data: [{ id: 're_late' }] } };
    const early = applyChargeRefunded(reserved, charge, {});
    const earlyPatch = chargeRefundedPersistPatch(reserved, early, { coveredBySettlement: false });
    assert.equal(earlyPatch.provider_fee_reversed_cents, undefined);
    assert.equal(earlyPatch.provider_net_reversed_cents, undefined);
    assert.equal(earlyPatch.service_refunded_cents, 700);
    assert.equal(earlyPatch.customer_fee_refunded_cents, 0);

    const recorded = closedShape();
    const late = applyChargeRefunded(recorded, charge, {});
    assert.equal(late.apply, false);
    const latePatch = chargeRefundedPersistPatch(recorded, Object.assign({}, early, { apply: true }), { coveredBySettlement: false });
    assert.equal(latePatch.provider_fee_reversed_cents, undefined);
    assert.equal(latePatch.provider_net_reversed_cents, undefined);
    assert.equal(latePatch.service_refunded_cents, undefined);
    assert.equal(plan.ledger.provider_fee_reversed_cents, 35);
    assert.equal(plan.ledger.provider_net_reversed_cents, 665);
});

test('a partial webhook write is backfilled by the recorder without a second refund', async () => {
    const row = world({
        payment_status: 'PARTIALLY_REFUNDED',
        stripe_refund_id: 're_hook',
        amount_refunded_cents: 700,
        service_refunded_cents: 700,
        customer_fee_refunded_cents: 0,
        provider_fee_reversed_cents: 0,
        provider_net_reversed_cents: 0
    });
    const store = createAmicableMemoryStore(row);
    const claim = await store.claim({ leaseSeconds: 120 });
    const recorded = await store.recordRefund({ token: claim.token, refundId: 're_hook', amountCents: 700 });
    assert.equal(recorded.ok, true);
    assert.equal(recorded.backfilled, true);
    assert.equal(row.payment.provider_fee_reversed_cents, 35);
    assert.equal(row.payment.provider_net_reversed_cents, 665);
    const again = await store.recordRefund({ token: claim.token, refundId: 're_hook', amountCents: 700 });
    assert.equal(again.idempotent, true);
    assert.equal(row.payment.provider_fee_reversed_cents, 35);
});

test('concurrent confirms still create one refund and one transfer, with the ledger closed', async () => {
    const row = world();
    const stripe = createFakeStripe(row);
    const shared = deps(row, stripe);
    const results = await Promise.all([
        executeAgreedPartial({ payment: row.payment, milestone: row.milestone, pct: 30, deps: shared }),
        executeAgreedPartial({ payment: row.payment, milestone: row.milestone, pct: 30, deps: shared }),
        executeAgreedPartial({ payment: row.payment, milestone: row.milestone, pct: 30, deps: shared })
    ]);
    assert.equal(results.filter((item) => item.ok && item.idempotent !== true).length, 1);
    assert.equal(ops(stripe, 'refunds.create').length, 1);
    assert.equal(ops(stripe, 'transfers.create').length, 1);
    assert.equal(row.payment.provider_fee_reversed_cents, 35);
    assert.equal(row.payment.provider_net_reversed_cents, 665);
    assert.equal(row.milestone.status, 'RELEASED');
});

test('resume after a partial failure adopts the existing Stripe objects and closes once', async () => {
    const row = world({
        payment_status: 'PARTIALLY_REFUNDED',
        transfer_status: 'TRANSFERRED',
        stripe_refund_id: 're_existing',
        stripe_transfer_id: 'tr_existing',
        amount_refunded_cents: 700,
        service_refunded_cents: 700,
        customer_fee_refunded_cents: 0,
        provider_fee_reversed_cents: 0,
        provider_net_reversed_cents: 0,
        released_at: null
    });
    const stripe = createFakeStripe(row);
    seedRefundAndTransfer(stripe);
    const result = await run(row, stripe);
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.adopted, true);
    assert.equal(result.stripe_called, false);
    assert.equal(ops(stripe, 'refunds.create').length, 0);
    assert.equal(ops(stripe, 'transfers.create').length, 0);
    assert.equal(ops(stripe, 'transfers.retrieve').length, 1);
    assert.equal(ops(stripe, 'transfers.list').length, 1);
    assert.equal(row.payment.provider_fee_reversed_cents, 35);
    assert.equal(row.payment.provider_net_reversed_cents, 665);
    assert.equal(row.payment.stripe_transfer_id, 'tr_existing');
    assert.equal(row.payment.stripe_refund_id, 're_existing');
    assert.ok(row.payment.released_at);
    assert.equal(row.milestone.status, 'RELEASED');
    assert.equal(amicablePartialSettled(row.payment, row.milestone), true);

    const again = await run(row, stripe);
    assert.equal(again.ok, true);
    assert.equal(again.idempotent, true);
    assert.equal(again.stripe_called, false);
    assert.equal(ops(stripe, 'refunds.create').length, 0);
    assert.equal(ops(stripe, 'transfers.create').length, 0);
    assert.equal(ops(stripe, 'transfers.retrieve').length, 1);
});

test('a resume with the wrong destination, a reversal or a second refund writes nothing', async () => {
    async function attempt(transferExtra, refunds) {
        const row = world({
            payment_status: 'PARTIALLY_REFUNDED',
            transfer_status: 'TRANSFERRED',
            stripe_refund_id: 're_existing',
            stripe_transfer_id: 'tr_existing',
            amount_refunded_cents: 700,
            service_refunded_cents: 700,
            customer_fee_refunded_cents: 0,
            provider_fee_reversed_cents: 0,
            provider_net_reversed_cents: 0
        });
        const stripe = createFakeStripe(row);
        seedRefundAndTransfer(stripe, transferExtra);
        if (refunds) stripe.refunds_list.splice(0, stripe.refunds_list.length, ...refunds);
        const result = await run(row, stripe);
        assert.equal(result.ok, false);
        assert.equal(result.code, 'STRIPE_EVIDENCE_MISMATCH');
        assert.equal(ops(stripe, 'refunds.create').length, 0);
        assert.equal(ops(stripe, 'transfers.create').length, 0);
        assert.equal(row.payment.provider_fee_reversed_cents, 0);
        assert.equal(row.payment.provider_net_reversed_cents, 0);
        assert.equal(row.milestone.status, 'IN_PROGRESS');
        assert.equal(row.payment.stripe_transfer_id, 'tr_existing');
    }
    await attempt({ destination: 'acct_other' });
    await attempt({ amount_reversed: 285, reversed: true });
    await attempt({ amount: 950 });
    await attempt({ source_transaction: 'ch_other' });
    await attempt(null, [
        { id: 're_existing', amount: 700, status: 'succeeded' },
        { id: 're_second', amount: 100, status: 'succeeded' }
    ]);
});

test('a second transfer for the same milestone blocks the resume and creates nothing', async () => {
    const row = world({
        payment_status: 'PARTIALLY_REFUNDED',
        transfer_status: 'TRANSFERRED',
        stripe_refund_id: 're_existing',
        stripe_transfer_id: 'tr_existing',
        amount_refunded_cents: 700,
        service_refunded_cents: 700,
        customer_fee_refunded_cents: 0,
        provider_fee_reversed_cents: 0,
        provider_net_reversed_cents: 0
    });
    const stripe = createFakeStripe(row);
    seedRefundAndTransfer(stripe);
    stripe.transfers_list.push({
        id: 'tr_second',
        amount: 285,
        currency: 'eur',
        destination: 'acct_pro',
        reversed: false,
        amount_reversed: 0,
        source_transaction: 'ch_1',
        metadata: {
            milestone_id: 'ms-ami',
            payment_id: 'pay-ami',
            kind: 'amicable_partial',
            provider_share_pct: '30'
        }
    });
    const result = await run(row, stripe);
    assert.equal(result.ok, false);
    assert.equal(result.code, 'STRIPE_EVIDENCE_MISMATCH');
    assert.equal(ops(stripe, 'refunds.create').length, 0);
    assert.equal(ops(stripe, 'transfers.create').length, 0);
    assert.equal(row.payment.provider_fee_reversed_cents, 0);
    assert.equal(row.milestone.status, 'IN_PROGRESS');
});

test('an amicable settlement is settled only when the accepted split matches, and an admin dispute is not reclassified', () => {
    const closed = closedShape();
    const accepted = milestone();
    assert.equal(amicablePartialSettled(closed, accepted), true);
    assert.equal(amicablePartialSettled(closedShape({ provider_fee_reversed_cents: 0, provider_net_reversed_cents: 0 }), accepted), false);
    assert.equal(amicablePartialSettled(closedShape({ provider_fee_reversed_cents: 10, provider_net_reversed_cents: 20 }), accepted), false);
    assert.equal(amicablePartialSettled(closedShape({ stripe_transfer_id: null, transfer_status: 'PENDING_VALIDATION' }), accepted), false);
    assert.equal(amicablePartialSettled(closedShape({ stripe_reversal_id: 'trr_1' }), accepted), false);
    assert.equal(amicablePartialSettled(closedShape({ payment_status: 'SUCCEEDED', amount_refunded_cents: 0 }), accepted), false);
    assert.equal(amicablePartialSettled(closed, milestone({ cancellation_status: 'REQUESTED' })), false);
    assert.equal(amicablePartialSettled(closed, milestone({ cancellation_reason: 'lyann-cancel:v1:7fc0945b-3fda-43cc-8c62-b2490bda7927:0' })), false);
    assert.equal(amicablePartialSettled(closed, accepted, { hasDispute: true }), false);
});

test('migration 129 keeps the admin DONE branch and adds the amicable branch without opening a dispute', () => {
    const sql = fs.readFileSync(path.join(__dirname, '../129_amicable_partial_finalize.sql'), 'utf8');
    const rollback = fs.readFileSync(path.join(__dirname, '../129_amicable_partial_finalize_rollback.sql'), 'utf8');
    assert.match(sql, /settlement_status = 'DONE'/);
    assert.match(sql, /d\.settlement_transfer_id = p\.stripe_transfer_id/);
    assert.match(sql, /lyann_payment_amicable_partial_settled\(p\.id\)/);
    assert.match(sql, /h\.payment_status = 'SUCCEEDED' OR h\.settled/);
    assert.match(sql, /a\.status NOT IN \('RELEASED', 'CANCELLED'\)/);
    assert.match(sql, /EXISTS \(SELECT 1 FROM public\.disputes d WHERE d\.payment_id = p\.id\)/);
    assert.match(sql, /cancellation_status IS DISTINCT FROM 'ACCEPTED'/);
    assert.match(sql, /stripe_reversal_id/);
    assert.doesNotMatch(sql, /INSERT INTO public\.disputes/i);
    assert.doesNotMatch(sql, /refunds\.create|transfers\.create/);
    assert.match(sql, /WHERE id = p\.id/);
    assert.match(sql, /EXCEPTION/);
    assert.match(sql, /RAISE EXCEPTION 'MILESTONE_NOT_RELEASED'/);
    assert.match(sql, /stripe_transfer_id IS NOT NULL AND p\.stripe_transfer_id IS DISTINCT FROM p_transfer_id/);
    assert.match(rollback, /settlement_status = 'DONE'/);
    assert.doesNotMatch(rollback, /lyann_payment_amicable_partial_settled\(p\.id\)/);
    const server = fs.readFileSync(path.join(__dirname, '../api/dispute-settlement.js'), 'utf8');
    assert.match(server, /rpc\('lyann_amicable_partial_finalize'/);
    assert.match(server, /p_transfer_id: transferId/);
    assert.doesNotMatch(server.split('function createSupabaseAmicableStore')[1].split('function createSupabaseStore')[0], /from\('milestones'\)\s*\.update\(\{[^}]*status: 'RELEASED'/);
});

test('the production recorder uses the settlement ledger when the route plan has none', async () => {
    const calls = [];
    const supabase = {
        rpc: async (name, args) => {
            calls.push({ name, args });
            return { data: { ok: true }, error: null };
        }
    };
    const store = createSupabaseAmicableStore(supabase, {
        paymentId: 'pay-ami',
        milestoneId: 'ms-ami',
        plan: { refund_cents: 700, transfer_cents: 285, retained_cents: 164 }
    });
    const missing = await store.recordTransfer({ token: 'claim', transferId: 'tr_existing', amountCents: 285 });
    assert.equal(missing.ok, false);
    assert.equal(missing.code, 'LEDGER_INCOMPLETE');
    assert.equal(calls.length, 0);
    const recorded = await store.recordTransfer({
        token: 'claim',
        transferId: 'tr_existing',
        amountCents: 285,
        ledger: { provider_fee_reversed_cents: 35, provider_net_reversed_cents: 665 }
    });
    assert.equal(recorded.ok, true);
    assert.equal(calls[0].name, 'lyann_amicable_partial_finalize');
    assert.equal(calls[0].args.p_fee_reversed, 35);
    assert.equal(calls[0].args.p_net_reversed, 665);
    assert.equal(calls[0].args.p_refund_cents, 700);
    assert.equal(calls[0].args.p_transfer_cents, 285);
});

test('confirmation HTTP : le stockage reçoit le grand livre complet, la réponse reste publique', async () => {
    const server = fs.readFileSync(path.join(__dirname, '../api/server.js'), 'utf8');
    const start = server.indexOf("app.post('/v1/milestones/confirm-partial-cancel'");
    const route = server.slice(start, server.indexOf('\n});', start) + 4);
    const {payment, milestone: step} = world();
    let handler, storePlan, calls = 0;
    const read = {select(){return this},eq(){return this},not(){return this},maybeSingle:async()=>({data:payment})};
    const scope = {
        ...require('../api/amicable-cancel'), computeSettlement, process:{env:{}},
        app:{post:(_,fn)=>{handler=fn}},
        requireBearerUser:async()=>({id:payment.requester_id}),
        loadMilestoneDeal:async()=>({milestone:step,quote:{},mission:{requester_id:payment.requester_id}}),
        missionBlocksMoneyStep:()=>false, supabaseAdmin:{from:()=>read},
        stripeRuntime:()=>{ calls++;return {}; },
        createSupabaseAmicableStore:(_,args)=>{storePlan=args.plan;return {}},
        executeAgreedPartial:async()=>({ok:true,idempotent:true,...storePlan})
    };
    require('node:vm').runInNewContext(route,scope);
    const request = {body:{milestone_id:step.id}};
    const response = {status(n){this.http=n;return this},json(data){this.body=data}};
    await handler(request,response);
    assert.equal(response.http,200);
    assert.deepEqual(storePlan.ledger,computeSettlement(payment,30).ledger);
    assert.equal(storePlan.ledger.provider_net_reversed_cents,665);
    assert.equal(response.body.refund_cents,700);
    assert.equal(response.body.transfer_cents,285);
    assert.equal('ledger' in response.body,false);
    scope.computeSettlement = scope.amountsFor;
    await handler(request,response);
    assert.equal(response.http,409);
    assert.equal(response.body.stripe_called,false);
    assert.equal(calls,1);
});
