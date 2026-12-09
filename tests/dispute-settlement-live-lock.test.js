'use strict';

// Exécution Live de la répartition : ouverte seulement si toutes les conditions sont réunies.
// L'ancienne base reste refusée. Les tests n'appellent jamais Stripe Live : le client est un faux.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const {
    executionGate, liveExecutionReadiness, liveCeilingCheck, chargeCheck, executeSettlement, decideSettlement,
    LIVE_EXECUTION_CODE_UNLOCKED
} = require('../api/dispute-settlement');
const { makeWorld, createFakeStripe, makeDeps } = require('./helpers/dispute-settlement-fakes');

const NOW = Date.parse('2026-12-01T10:00:00Z');
const liveEnv = () => ({
    LYANN_DISPUTE_SETTLEMENT_EXECUTION: '1',
    STRIPE_SECRET_KEY: 'sk_live_fake',
    STRIPE_LIVE_ENABLED: 'true',
    SUPABASE_URL: 'https://bmbmdnytctdxktwjmmqn.supabase.co',
    LYANN_DISPUTE_SETTLEMENT_LIVE_ARMED_UNTIL: new Date(NOW + 2 * 3600 * 1000).toISOString(),
    LYANN_DISPUTE_SETTLEMENT_LIVE_ADMINS: 'admin-1, admin-2',
    LYANN_DISPUTE_SETTLEMENT_LIVE_MAX_CENTS: '50000'
});
const ready = (env, ctx) => liveExecutionReadiness(env, { productionTarget: true, adminId: 'admin-1', now: NOW, codeUnlocked: true, ...(ctx || {}) });

test('verrou de code Live : levé', () => {
    assert.equal(LIVE_EXECUTION_CODE_UNLOCKED, true);
});

test('Live : ouvert seulement avec toutes les conditions, ancienne base toujours refusée', () => {
    const env = liveEnv();
    assert.deepEqual(executionGate(env, { productionTarget: false, adminId: 'admin-1', now: NOW }), { open: true, code: 'OPEN', mode: 'live' });
    assert.equal(executionGate({ ...env, SUPABASE_URL: 'https://gzispjfoywklpqatjyop.supabase.co' }, { productionTarget: true, adminId: 'admin-1', now: NOW }).code, 'PRODUCTION_FORBIDDEN');
    assert.equal(executionGate({ ...env, STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_LIVE_ENABLED: undefined }, { productionTarget: true, adminId: 'admin-1', now: NOW }).code, 'LIVE_NOT_READY');
    assert.equal(executionGate({ ...env, LYANN_DISPUTE_SETTLEMENT_EXECUTION: undefined }, { productionTarget: true }).code, 'EXECUTION_DISABLED');
});

test('Test : le comportement actuel est inchangé (ouvert seulement Stripe Test, hors production)', () => {
    const env = { LYANN_DISPUTE_SETTLEMENT_EXECUTION: '1', STRIPE_SECRET_KEY: 'sk_test_x', SUPABASE_URL: 'https://tdktfbtqceldlaeqjtow.supabase.co' };
    assert.deepEqual(executionGate(env), { open: true, code: 'OPEN', mode: 'test' });
});

test('exécution Live : un remboursement, puis refus hors bêta, aucun appel sur l’ancienne base', async () => {
    const world = makeWorld({ paymentExtra: { stripe_funds: 'live' } });
    const stripe = createFakeStripe(world, { livemode: true });
    const decision = await decideSettlement({ disputeId: 'disp-1', adminId: 'admin-1', pct: 0, note: 'x', deps: makeDeps(world, stripe) });
    assert.equal(decision.ok, true);
    assert.equal(world.dispute.status, 'UNDER_REVIEW');
    const armed = {
        ...liveEnv(),
        LYANN_DISPUTE_SETTLEMENT_LIVE_ARMED_UNTIL: new Date(Date.now() + 2 * 3600 * 1000).toISOString()
    };
    const liveDeps = makeDeps(world, stripe, {
        env: armed,
        productionTarget: () => false,
        liveBetaAllowed: async () => true
    });
    const result = await executeSettlement({ disputeId: 'disp-1', adminId: 'admin-1', deps: liveDeps });
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(stripe.calls.filter((c) => c.op === 'refunds.create').length, 1);
    assert.equal(stripe.calls.filter((c) => c.op === 'transfers.create').length, 0);
    assert.equal(world.payment.payment_status, 'REFUNDED');
    assert.equal(world.dispute.status, 'RESOLVED_CLIENT');
    assert.equal(world.dispute.settlement_status, 'DONE');
    const again = await executeSettlement({ disputeId: 'disp-1', adminId: 'admin-1', deps: liveDeps });
    assert.equal(again.idempotent, true);
    assert.equal(stripe.calls.filter((c) => c.op === 'refunds.create').length, 1);

    const blocked = makeWorld({ paymentExtra: { stripe_funds: 'live' } });
    const blockedStripe = createFakeStripe(blocked, { livemode: true });
    await decideSettlement({ disputeId: 'disp-1', adminId: 'admin-1', pct: 0, note: 'x', deps: makeDeps(blocked, blockedStripe) });
    const refused = await executeSettlement({
        disputeId: 'disp-1',
        adminId: 'admin-1',
        deps: makeDeps(blocked, blockedStripe, { env: armed, productionTarget: () => false, liveBetaAllowed: async () => false })
    });
    assert.equal(refused.code, 'LIVE_BETA_FORBIDDEN');
    assert.equal(blockedStripe.calls.filter((c) => c.op === 'refunds.create' || c.op === 'transfers.create').length, 0);
    assert.equal(blocked.dispute.settlement_status, 'PLANNED');
    assert.notEqual(blocked.dispute.status, 'RESOLVED_CLIENT');

    const legacy = makeWorld({ paymentExtra: { stripe_funds: 'live' } });
    const legacyStripe = createFakeStripe(legacy, { livemode: true });
    await decideSettlement({ disputeId: 'disp-1', adminId: 'admin-1', pct: 0, note: 'x', deps: makeDeps(legacy, legacyStripe) });
    const legacyResult = await executeSettlement({
        disputeId: 'disp-1',
        adminId: 'admin-1',
        deps: makeDeps(legacy, legacyStripe, {
            env: { ...armed, SUPABASE_URL: 'https://gzispjfoywklpqatjyop.supabase.co' },
            productionTarget: () => true,
            liveBetaAllowed: async () => true
        })
    });
    assert.equal(legacyResult.code, 'PRODUCTION_FORBIDDEN');
    assert.equal(legacyStripe.calls.length, 0);
});

test('conditions Live : toutes réunies sur la nouvelle production', () => {
    assert.deepEqual(ready(liveEnv()), { ready: true, unmet: [] });
    const withoutOverride = liveExecutionReadiness(liveEnv(), { productionTarget: false, adminId: 'admin-1', now: NOW });
    assert.equal(withoutOverride.ready, true);
});

test('conditions Live : chaque condition manquante est nommée', () => {
    const cases = [
        [{ LYANN_DISPUTE_SETTLEMENT_EXECUTION: undefined }, {}, 'EXECUTION_FLAG_ABSENT'],
        [{ STRIPE_SECRET_KEY: 'sk_test_x' }, {}, 'STRIPE_KEY_NOT_LIVE'],
        [{ STRIPE_LIVE_ENABLED: 'false' }, {}, 'STRIPE_LIVE_NOT_ENABLED'],
        [{ SUPABASE_URL: 'https://tdktfbtqceldlaeqjtow.supabase.co' }, { productionTarget: false }, 'NOT_PRODUCTION_TARGET'],
        [{ LYANN_DISPUTE_SETTLEMENT_LIVE_ARMED_UNTIL: undefined }, {}, 'LIVE_ARM_ABSENT_OR_EXPIRED'],
        [{ LYANN_DISPUTE_SETTLEMENT_LIVE_ARMED_UNTIL: new Date(NOW - 1000).toISOString() }, {}, 'LIVE_ARM_ABSENT_OR_EXPIRED'],
        [{ LYANN_DISPUTE_SETTLEMENT_LIVE_ARMED_UNTIL: new Date(NOW + 25 * 3600 * 1000).toISOString() }, {}, 'LIVE_ARM_ABSENT_OR_EXPIRED'],
        [{ LYANN_DISPUTE_SETTLEMENT_LIVE_ADMINS: '' }, {}, 'ADMIN_NOT_ALLOWLISTED'],
        [{}, { adminId: 'admin-9' }, 'ADMIN_NOT_ALLOWLISTED'],
        [{}, { adminId: null }, 'ADMIN_NOT_ALLOWLISTED'],
        [{ LYANN_DISPUTE_SETTLEMENT_LIVE_MAX_CENTS: undefined }, {}, 'CEILING_MISSING'],
        [{ LYANN_DISPUTE_SETTLEMENT_LIVE_MAX_CENTS: '0' }, {}, 'CEILING_MISSING'],
        [{ LYANN_DISPUTE_SETTLEMENT_LIVE_MAX_CENTS: 'abc' }, {}, 'CEILING_MISSING']
    ];
    for (const [patch, ctx, code] of cases) {
        const result = ready({ ...liveEnv(), ...patch }, ctx);
        assert.equal(result.ready, false, code);
        assert.ok(result.unmet.includes(code), `${code} attendu, reçu ${result.unmet.join(',')}`);
    }
});

test('plafond Live : remboursement + versement', () => {
    const env = { LYANN_DISPUTE_SETTLEMENT_LIVE_MAX_CENTS: '3000' };
    assert.equal(liveCeilingCheck({ refund_cents: 900, transfer_cents: 2037 }, env).ok, true);
    assert.equal(liveCeilingCheck({ refund_cents: 3149, transfer_cents: 0 }, env).code, 'LIVE_CEILING_EXCEEDED');
    assert.equal(liveCeilingCheck({ refund_cents: 1, transfer_cents: 0 }, {}).code, 'LIVE_CEILING_MISSING');
});

test('charge : le mode de la charge doit correspondre au mode d’exécution', () => {
    const payment = { stripe_charge_id: 'ch_1', customer_total_cents: 3149 };
    const charge = (livemode) => ({ id: 'ch_1', livemode, status: 'succeeded', amount: 3149, currency: 'eur', amount_refunded: 0 });
    assert.equal(chargeCheck(charge(false), payment, 0).ok, true);
    assert.equal(chargeCheck(charge(true), payment, 0).code, 'CHARGE_LIVEMODE');
    assert.equal(chargeCheck(charge(true), payment, 0, { live: true }).ok, true);
    assert.equal(chargeCheck(charge(false), payment, 0, { live: true }).code, 'CHARGE_LIVEMODE');
});

test('migration : le statut financier n’est écrit qu’après l’enregistrement Stripe', () => {
    const sql = fs.readFileSync(path.join(__dirname, '..', '128_dispute_settlement_live_resolution.sql'), 'utf8');
    const decide = sql.slice(sql.indexOf('FUNCTION public.lyann_dispute_settlement_decide'), sql.indexOf('FUNCTION public.lyann_dispute_settlement_record_refund'));
    assert.doesNotMatch(decide, /status = 'RESOLVED_/);
    assert.match(sql, /status = 'RESOLVED_CLIENT'/);
    assert.match(sql, /status = 'RESOLVED_PROVIDER'/);
    assert.match(sql, /status = 'RESOLVED_PARTIAL'/);
    assert.match(decide, /p_pct > 100/);
});

test('serveur : le verrou de production des routes est conservé, la lecture des conditions exige finance.refund', () => {
    const server = fs.readFileSync(path.join(__dirname, '..', 'api', 'server.js'), 'utf8');
    assert.match(server, /rejectProduction: \(req, res\) => \{\s*if \(!isProductionSupabaseTarget\(\)\) return false;\s*res\.status\(403\)/);
    const module = fs.readFileSync(path.join(__dirname, '..', 'api', 'dispute-settlement.js'), 'utf8');
    const route = module.slice(module.indexOf("'/v1/admin/ops/dispute-settlements/live-readiness'"), module.indexOf('Réconciliation après interruption'));
    assert.match(route, /authorize\(req, res, \['finance\.refund'\]\)/);
    assert.doesNotMatch(route, /STRIPE_SECRET_KEY\s*[,)}]|process\.env\.STRIPE_SECRET_KEY/);
});
