'use strict';
// Refund confirmation, partial refunds, interruptions and reconciliation. No Stripe write is ever attempted.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { applyChargeRefunded } = require('../api/stripe-policy.js');
const { runRefundReconciliation, recordExternalRefundFinding, confirmStaleReservations } = require('../api/refund-reconciliation.js');

const reserved = { id: 'p1', payment_status: 'SUCCEEDED', transfer_status: 'PENDING_VALIDATION', stripe_refund_id: 'pending_re_p1', customer_total_cents: 3849, milestone_id: 'm1' };
const charge = (amount) => ({ id: 'ch_1', amount_refunded: amount, refunds: { data: [{ id: 're_1' }] } });

test('a reserved refund fully confirmed by Stripe is REFUNDED with the amount recorded', () => {
    const r = applyChargeRefunded(reserved, charge(3849));
    assert.equal(r.payment_status, 'REFUNDED');
    assert.equal(r.amount_refunded_cents, 3849);
    assert.equal(r.stripe_refund_id, 're_1');
});

test('a partial refund is PARTIALLY_REFUNDED and never REFUNDED', () => {
    const r = applyChargeRefunded(reserved, charge(1000));
    assert.equal(r.payment_status, 'PARTIALLY_REFUNDED');
    assert.equal(r.amount_refunded_cents, 1000);
});

test('replayed or late event on a confirmed refund changes nothing', () => {
    const done = { ...reserved, payment_status: 'REFUNDED', stripe_refund_id: 're_1' };
    assert.equal(applyChargeRefunded(done, charge(3849)).action, 'already_synced');
    assert.equal(applyChargeRefunded(done, charge(3849)).apply, false);
});

test('a refund made outside LYANN is observed, never written', () => {
    const none = { ...reserved, stripe_refund_id: null };
    const r = applyChargeRefunded(none, charge(3849));
    assert.equal(r.apply, false);
    assert.equal(r.action, 'observe');
});

test('a transferred payment is never rewritten by a pre-transfer refund event', () => {
    const sent = { ...reserved, transfer_status: 'TRANSFERRED', stripe_transfer_id: 'tr_1', stripe_refund_id: null };
    assert.equal(applyChargeRefunded(sent, charge(3849)).apply, false);
});

function fakeAdmin({ rows = [], payments = {}, events = [] } = {}) {
    const calls = { rpc: [], updates: [], inserts: [] };
    const builder = (table) => {
        const state = { table, filters: {} };
        const api = {
            select() { return api; },
            eq(k, v) { state.filters[k] = v; return api; },
            contains() { return api; },
            order() { return api; },
            limit() { return Promise.resolve({ data: table === 'admin_audit_events' ? events : [], error: null }); },
            maybeSingle() { return Promise.resolve({ data: payments[state.filters.id] || null, error: null }); },
            update(patch) { calls.updates.push({ table, patch, filters: state.filters }); return api; },
            insert(row) { calls.inserts.push({ table, row }); return Promise.resolve({ error: null }); },
            then(resolve) { resolve({ data: [{ id: state.filters.id }], error: null }); }
        };
        return api;
    };
    return {
        calls,
        from: builder,
        rpc: async (name, args) => { calls.rpc.push({ name, args }); return { data: rows, error: null }; }
    };
}

test('stale reservation fully refunded on Stripe is applied once, from a read-only Stripe call', async () => {
    const admin = fakeAdmin({
        rows: [{ payment_id: 'p1', stale: true, payment_status: 'SUCCEEDED', verdict: 'initiated' }],
        payments: { p1: { id: 'p1', stripe_payment_intent_id: 'pi_1', customer_total_cents: 3849, stripe_refund_id: 'pending_re_p1', payment_status: 'SUCCEEDED' } }
    });
    const stripe = { refunds: { list: async () => ({ data: [{ id: 're_9', status: 'succeeded', amount: 3849 }] }), create: () => { throw new Error('forbidden'); } } };
    const out = await runRefundReconciliation({ supabaseAdmin: admin, stripe, apply: true });
    assert.equal(out.stale_reservations[0].applied, true);
    assert.equal(admin.calls.updates[0].patch.payment_status, 'REFUNDED');
    assert.equal(admin.calls.updates[0].patch.amount_refunded_cents, 3849);
    assert.equal(admin.calls.updates[0].filters.stripe_refund_id, 'pending_re_p1');
});

test('stale reservation partially refunded or unreadable is left untouched', async () => {
    const admin = fakeAdmin({
        rows: [{ payment_id: 'p1', stale: true, payment_status: 'SUCCEEDED' }],
        payments: { p1: { id: 'p1', stripe_payment_intent_id: 'pi_1', customer_total_cents: 3849, stripe_refund_id: 'pending_re_p1' } }
    });
    const partial = { refunds: { list: async () => ({ data: [{ id: 're_9', status: 'succeeded', amount: 100 }] }) } };
    const p = await confirmStaleReservations({ supabaseAdmin: admin, stripe: partial, rows: [{ payment_id: 'p1', stale: true, payment_status: 'SUCCEEDED' }], apply: true });
    assert.equal(p[0].applied, false);
    const broken = { refunds: { list: async () => { throw new Error('network'); } } };
    const b = await confirmStaleReservations({ supabaseAdmin: admin, stripe: broken, rows: [{ payment_id: 'p1', stale: true, payment_status: 'SUCCEEDED' }], apply: true });
    assert.equal(b[0].applied, false);
    assert.match(b[0].note, /verrou/);
    assert.equal(admin.calls.updates.length, 0);
});

test('dry run never applies', async () => {
    const admin = fakeAdmin({ rows: [{ payment_id: 'p1', stale: true, payment_status: 'SUCCEEDED' }], payments: { p1: { id: 'p1', stripe_payment_intent_id: 'pi_1', customer_total_cents: 10, stripe_refund_id: 'pending_re_p1' } } });
    const stripe = { refunds: { list: async () => ({ data: [{ id: 're_9', status: 'succeeded', amount: 10 }] }) } };
    await runRefundReconciliation({ supabaseAdmin: admin, stripe, apply: false });
    assert.equal(admin.calls.updates.length, 0);
    assert.deepEqual(admin.calls.rpc.map((c) => c.args.p_apply), [false, false]);
});

test('an external refund is recorded once per Stripe event', async () => {
    const first = fakeAdmin({ events: [] });
    assert.equal(await recordExternalRefundFinding(first, { id: 'p1', milestone_id: 'm1' }, { id: 'ch_1', amount_refunded: 500 }, 'evt_1'), true);
    assert.equal(first.calls.inserts[0].row.action, 'REFUND_OUTSIDE_LYANN_DETECTED');
    const again = fakeAdmin({ events: [{ id: 'x' }] });
    assert.equal(await recordExternalRefundFinding(again, { id: 'p1' }, { id: 'ch_1' }, 'evt_1'), false);
    assert.equal(again.calls.inserts.length, 0);
});

test('migration 102 only cancels on a full, confirmed, untransferred, undisputed refund and moves no money', () => {
    const sql = fs.readFileSync(path.join(__dirname, '..', '102_refund_milestone_sync_staging.sql'), 'utf8');
    assert.match(sql, /pending_re\\_%/);
    assert.match(sql, /v_refunded < v_total/);
    assert.match(sql, /TRANSFERRED.*REVERSAL_FAILED/s);
    assert.match(sql, /m\.status = 'RELEASED'/);
    assert.match(sql, /FROM public\.disputes d/);
    assert.match(sql, /status IN \('FUNDED', 'IN_PROGRESS', 'COMPLETED'\)/);
    assert.doesNotMatch(sql, /stripe_transfer_id\s*=\s*'/i);
    assert.doesNotMatch(sql, /payment_status\s*=\s*'(REFUNDED|SUCCEEDED)'\s*,/);
    assert.match(sql, /REVOKE ALL ON FUNCTION public\.lyann_refund_reconciliation/);
});
