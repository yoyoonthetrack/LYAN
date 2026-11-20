'use strict';

// Préparation de l'exécution Live de la répartition partielle : le verrou de code reste FERMÉ.
// Ces tests prouvent (1) que rien ne s'ouvre en Live aujourd'hui, (2) que les conditions futures sont complètes et nommées.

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
    SUPABASE_URL: 'https://gzispjfoywklpqatjyop.supabase.co',
    LYANN_DISPUTE_SETTLEMENT_LIVE_ARMED_UNTIL: new Date(NOW + 2 * 3600 * 1000).toISOString(),
    LYANN_DISPUTE_SETTLEMENT_LIVE_ADMINS: 'admin-1, admin-2',
    LYANN_DISPUTE_SETTLEMENT_LIVE_MAX_CENTS: '50000'
});
const ready = (env, ctx) => liveExecutionReadiness(env, { productionTarget: true, adminId: 'admin-1', now: NOW, codeUnlocked: true, ...(ctx || {}) });

test('verrou de code Live : fermé', () => {
    assert.equal(LIVE_EXECUTION_CODE_UNLOCKED, false);
});

test('Live : le portail reste fermé même avec toutes les conditions réunies', () => {
    const env = liveEnv();
    assert.equal(executionGate(env, { productionTarget: true, adminId: 'admin-1', now: NOW }).open, false);
    assert.equal(executionGate(env, { productionTarget: true, adminId: 'admin-1', now: NOW }).code, 'STRIPE_TEST_ONLY');
    // Clé de test sur la base de production : fermé aussi.
    assert.equal(executionGate({ ...env, STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_LIVE_ENABLED: undefined }, { productionTarget: true, adminId: 'admin-1', now: NOW }).code, 'PRODUCTION_FORBIDDEN');
    // Sans indicateur : fermé, quelle que soit la cible.
    assert.equal(executionGate({ ...env, LYANN_DISPUTE_SETTLEMENT_EXECUTION: undefined }, { productionTarget: true }).code, 'EXECUTION_DISABLED');
});

test('Test : le comportement actuel est inchangé (ouvert seulement Stripe Test, hors production)', () => {
    const env = { LYANN_DISPUTE_SETTLEMENT_EXECUTION: '1', STRIPE_SECRET_KEY: 'sk_test_x', SUPABASE_URL: 'https://tdktfbtqceldlaeqjtow.supabase.co' };
    assert.deepEqual(executionGate(env), { open: true, code: 'OPEN', mode: 'test' });
});

test('exécution : aucun appel Stripe en Live, administrateur autorisé et armement présents', async () => {
    const world = makeWorld();
    const stripe = createFakeStripe(world);
    const deps = makeDeps(world, stripe, { env: liveEnv(), productionTarget: () => true });
    const decision = await decideSettlement({ disputeId: 'disp-1', adminId: 'admin-1', pct: 70, note: 'x', deps: makeDeps(world, stripe) });
    assert.equal(decision.ok, true);
    const result = await executeSettlement({ disputeId: 'disp-1', adminId: 'admin-1', deps });
    assert.equal(result.ok, false);
    assert.equal(result.http, 403);
    assert.equal(result.stripe_called, false);
    assert.equal(stripe.calls.filter((c) => c.op === 'refunds.create' || c.op === 'transfers.create').length, 0);
    assert.equal(world.dispute.settlement_status, 'PLANNED');
});

test('conditions Live : toutes réunies seulement avec le verrou de code levé', () => {
    assert.deepEqual(ready(liveEnv()), { ready: true, unmet: [] });
    const locked = liveExecutionReadiness(liveEnv(), { productionTarget: true, adminId: 'admin-1', now: NOW });
    assert.equal(locked.ready, false);
    assert.deepEqual(locked.unmet, ['CODE_LOCKED']);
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

test('serveur : le verrou de production des routes est conservé, la lecture des conditions exige finance.refund', () => {
    const server = fs.readFileSync(path.join(__dirname, '..', 'api', 'server.js'), 'utf8');
    assert.match(server, /rejectProduction: \(req, res\) => \{\s*if \(!isProductionSupabaseTarget\(\)\) return false;\s*res\.status\(403\)/);
    const module = fs.readFileSync(path.join(__dirname, '..', 'api', 'dispute-settlement.js'), 'utf8');
    const route = module.slice(module.indexOf("'/v1/admin/ops/dispute-settlements/live-readiness'"), module.indexOf('Réconciliation après interruption'));
    assert.match(route, /authorize\(req, res, \['finance\.refund'\]\)/);
    assert.doesNotMatch(route, /STRIPE_SECRET_KEY\s*[,)}]|process\.env\.STRIPE_SECRET_KEY/);
});
