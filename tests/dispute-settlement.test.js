'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
    computeSettlement, executionGate, previewSettlement, decideSettlement, executeSettlement, createNotifier, KIND, LIVE_EXECUTION_CODE_UNLOCKED
} = require('../api/dispute-settlement');
const {
    evaluateTransfer, fundedChargeTransferDecision, refundIdempotencyKey, applyChargeRefunded
} = require('../api/stripe-policy');
const { settlementCopy } = require('../api/deal-notification-copy');
const { makePayment, makeWorld, createFakeStripe, applyWebhook, makeDeps } = require('./helpers/dispute-settlement-fakes');

const ADMIN = 'admin-1';

async function decided(pct, options) {
    const world = makeWorld(options);
    const stripe = createFakeStripe(world);
    const deps = makeDeps(world, stripe);
    const result = await decideSettlement({ disputeId: 'disp-1', adminId: ADMIN, pct, note: 'Médiation : prestation partielle', deps });
    assert.equal(result.ok, true, JSON.stringify(result));
    return { world, stripe, deps };
}

const exec = (ctx) => executeSettlement({ disputeId: 'disp-1', adminId: ADMIN, deps: ctx.deps });
const ops = (stripe, op) => stripe.calls.filter((c) => c.op === op);

// --- Calcul ---------------------------------------------------------------------------------------------------------

test('calcul : tableau de référence 20,00 € + 1,49 €', () => {
    const payment = makePayment(2000);
    const expected = {
        100: { transfer: 1940, refund: 0, retained: 209 },
        70: { transfer: 1358, refund: 600, retained: 191 },
        50: { transfer: 970, refund: 1000, retained: 179 },
        30: { transfer: 582, refund: 1400, retained: 167 },
        0: { transfer: 0, refund: 2149, retained: 0 }
    };
    for (const [pct, row] of Object.entries(expected)) {
        const plan = computeSettlement(payment, Number(pct));
        assert.equal(plan.ok, true, pct);
        assert.equal(plan.transfer_cents, row.transfer, `versé ${pct}`);
        assert.equal(plan.refund_cents, row.refund, `remboursé ${pct}`);
        assert.equal(plan.retained_cents, row.retained, `conservé ${pct}`);
        assert.equal(plan.refund_cents + plan.transfer_cents + plan.retained_cents, 2149);
    }
});

test('calcul : 100/0 est la libération standard, 0/100 inclut les frais', () => {
    const payment = makePayment(2000);
    const standard = computeSettlement(payment, 100);
    assert.equal(standard.kind, KIND.STANDARD_RELEASE);
    assert.equal(standard.transfer_cents, payment.provider_net_cents);
    const full = computeSettlement(payment, 0);
    assert.equal(full.kind, KIND.FULL_REFUND);
    assert.equal(full.customer_fee_refunded_cents, 149);
    assert.equal(full.ledger.provider_net_reversed_cents, payment.provider_net_cents);
});

test('calcul jalon C : 70 % sur 180 € en v2_5_5 donne 54,00 €, 119,70 € et 15,30 €', () => {
    const plan = computeSettlement({
        service_amount_cents: 18000,
        customer_fee_cents: 900,
        customer_total_cents: 18900,
        provider_fee_cents: 900,
        provider_net_cents: 17100,
        fee_policy_version: 'v2_5_5'
    }, 70);
    assert.equal(plan.ok, true);
    assert.equal(plan.refund_cents, 5400);
    assert.equal(plan.transfer_cents, 11970);
    assert.equal(plan.retained_cents, 1530);
    assert.equal(plan.refund_cents + plan.transfer_cents + plan.retained_cents, 18900);
    assert.ok(plan.transfer_cents <= 17100);
    assert.equal(LIVE_EXECUTION_CODE_UNLOCKED, true);
});

test('calcul : les frais client restent conservés sur une répartition intermédiaire, commission 3 % sur la part brute', () => {
    const plan = computeSettlement(makePayment(2000), 70);
    assert.equal(plan.provider_gross_cents, 1400);
    assert.equal(plan.commission_cents, 42);
    assert.equal(plan.customer_fee_retained_cents, 149);
    assert.equal(plan.customer_fee_refunded_cents, 0);
    assert.deepEqual(plan.ledger, {
        amount_refunded_cents: 600,
        service_refunded_cents: 600,
        customer_fee_refunded_cents: 0,
        provider_fee_reversed_cents: 60 - 42,
        provider_net_reversed_cents: 1940 - 1358
    });
});

test('calcul : frais minimum 1,49 € et frais proportionnels au-delà', () => {
    for (const service of [100, 500, 4000, 4966, 4967, 6000, 100000]) {
        const payment = makePayment(service);
        const expectedFee = Math.max(Math.floor((service * 3 + 50) / 100), 149);
        assert.equal(payment.customer_fee_cents, expectedFee);
        for (const pct of [0, 25, 50, 75, 99]) {
            const plan = computeSettlement(payment, pct);
            if (plan.ok) assert.equal(plan.refund_cents + plan.transfer_cents + plan.retained_cents, payment.customer_total_cents);
        }
    }
});

test('calcul : propriété, la somme est exacte pour tout montant et tout pourcentage', () => {
    let seed = 12345;
    const rand = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    let accepted = 0;
    for (let i = 0; i < 5000; i += 1) {
        const payment = makePayment(1 + rand(500000));
        const pct = rand(101);
        const plan = computeSettlement(payment, pct);
        if (plan.ok) {
            accepted += 1;
            assert.equal(plan.refund_cents + plan.transfer_cents + plan.retained_cents, payment.customer_total_cents);
            assert.ok(plan.transfer_cents >= 0 && plan.refund_cents >= 0 && plan.retained_cents >= 0);
            assert.ok(plan.transfer_cents <= payment.provider_net_cents);
            assert.equal(plan.ledger.provider_net_cents_after, undefined);
            assert.equal(payment.provider_net_cents - plan.ledger.provider_net_reversed_cents, plan.transfer_cents);
        } else {
            assert.ok(['SHARE_TOO_SMALL', 'REFUND_TOO_SMALL'].includes(plan.code), plan.code);
        }
    }
    assert.ok(accepted > 4000);
});

test('calcul : pourcentage invalide, grand livre incohérent', () => {
    const payment = makePayment(2000);
    for (const bad of [70.5, -1, 101, NaN, '70', null, undefined]) {
        assert.equal(computeSettlement(payment, bad).code, 'INVALID_PERCENT', String(bad));
    }
    assert.equal(computeSettlement(makePayment(2000, { customer_total_cents: 2150 }), 50).code, 'LEDGER_MISMATCH');
    assert.equal(computeSettlement(makePayment(2000, { provider_net_cents: 1900 }), 50).code, 'LEDGER_MISMATCH');
    assert.equal(computeSettlement(makePayment(2000, { service_amount_cents: null }), 50).code, 'LEDGER_INCOMPLETE');
    assert.equal(computeSettlement(null, 50).code, 'PAYMENT_NOT_FOUND');
});

// --- Garde d'exécution -----------------------------------------------------------------------------------------------

test('garde : fermée par défaut, Stripe Test et hors production uniquement', () => {
    assert.equal(executionGate({}).code, 'EXECUTION_DISABLED');
    assert.equal(executionGate({ LYANN_DISPUTE_SETTLEMENT_EXECUTION: '0', STRIPE_SECRET_KEY: 'sk_test_x' }).open, false);
    assert.equal(executionGate({ LYANN_DISPUTE_SETTLEMENT_EXECUTION: '1', STRIPE_SECRET_KEY: 'sk_live_x' }).code, 'LIVE_NOT_READY');
    assert.equal(executionGate({ LYANN_DISPUTE_SETTLEMENT_EXECUTION: '1', STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_LIVE_ENABLED: 'true' }).code, 'LIVE_NOT_READY');
    assert.equal(executionGate({ LYANN_DISPUTE_SETTLEMENT_EXECUTION: '1', STRIPE_SECRET_KEY: 'sk_test_x', SUPABASE_URL: 'https://gzispjfoywklpqatjyop.supabase.co' }).code, 'PRODUCTION_FORBIDDEN');
    assert.equal(executionGate({ LYANN_DISPUTE_SETTLEMENT_EXECUTION: '1', STRIPE_SECRET_KEY: 'sk_test_x' }, { productionTarget: true }).code, 'LIVE_NOT_READY');
    assert.equal(executionGate({ LYANN_DISPUTE_SETTLEMENT_EXECUTION: '1', STRIPE_SECRET_KEY: 'sk_test_x', SUPABASE_URL: 'https://tdktfbtqceldlaeqjtow.supabase.co' }).open, true);
});

test('exécution fermée : aucun appel Stripe, aucun verrou, aucune écriture', async () => {
    const ctx = await decided(70);
    ctx.deps.env = {};
    const result = await exec(ctx);
    assert.equal(result.ok, false);
    assert.equal(result.code, 'EXECUTION_DISABLED');
    assert.equal(ctx.stripe.calls.length, 0);
    assert.equal(ctx.world.dispute.settlement_claim_token, undefined);
    assert.equal(ctx.world.payment.stripe_refund_id, null);
    assert.equal(ctx.world.dispute.settlement_status, 'PLANNED');
});

test('exécution refusée en production, clé live ou sans client Stripe', async () => {
    const ctx = await decided(70);
    ctx.deps.productionTarget = () => true;
    assert.equal((await exec(ctx)).code, 'LIVE_NOT_READY');
    ctx.deps.productionTarget = () => false;
    ctx.deps.env.STRIPE_SECRET_KEY = 'sk_live_x';
    assert.equal((await exec(ctx)).code, 'LIVE_NOT_READY');
    ctx.deps.env.STRIPE_SECRET_KEY = 'sk_test_x';
    ctx.deps.stripe = null;
    assert.equal((await exec(ctx)).code, 'STRIPE_CONFIG_MISSING');
    assert.equal(ctx.stripe.calls.length, 0);
});

// --- Décision --------------------------------------------------------------------------------------------------------

test('décision : note obligatoire, pourcentage entier', async () => {
    const world = makeWorld();
    const deps = makeDeps(world, createFakeStripe(world));
    const base = { disputeId: 'disp-1', adminId: ADMIN, deps };
    assert.equal((await decideSettlement({ ...base, pct: 50, note: '  ' })).code, 'NOTE_REQUIRED');
    assert.equal((await decideSettlement({ ...base, pct: 50.5, note: 'x' })).code, 'INVALID_PERCENT');
    assert.equal((await decideSettlement({ ...base, pct: -5, note: 'x' })).code, 'INVALID_PERCENT');
    assert.equal((await decideSettlement({ ...base, pct: '50', note: 'x' })).code, 'INVALID_PERCENT');
    assert.equal((await decideSettlement({ ...base, pct: 100, note: 'x' })).ok, true);
    assert.equal(world.dispute.settlement_status, 'PLANNED');
    assert.equal(world.dispute.status, 'UNDER_REVIEW');
});

test('décision : rien n’est exécuté, les deux parties sont prévenues, l’audit est écrit', async () => {
    const ctx = await decided(70);
    assert.equal(ctx.stripe.calls.length, 0);
    assert.equal(ctx.world.dispute.settlement_status, 'PLANNED');
    assert.equal(ctx.world.dispute.status, 'UNDER_REVIEW');
    assert.equal(ctx.world.dispute.settlement_refund_cents, 600);
    assert.equal(ctx.world.dispute.settlement_release_cents, 1358);
    assert.deepEqual(ctx.world.notifications, [{ phase: 'decided', id: 'disp-1' }]);
    assert.deepEqual(ctx.world.audit, ['DISPUTE_SETTLEMENT_DECIDED']);
});

test('décision : refus selon l’état du paiement et du litige', async () => {
    const cases = [
        [{ paymentExtra: { payment_status: 'SUCCEEDED' } }, 'PAYMENT_STATE'],
        [{ paymentExtra: { payment_status: 'REFUNDED' } }, 'PAYMENT_STATE'],
        [{ paymentExtra: { stripe_transfer_id: 'tr_1' } }, 'TRANSFER_EXISTS'],
        [{ paymentExtra: { transfer_status: 'TRANSFERRED' } }, 'TRANSFER_EXISTS'],
        [{ paymentExtra: { stripe_refund_id: 're_1' } }, 'REFUND_EXISTS'],
        [{ paymentExtra: { stripe_refund_id: 'pending_re_pay-1' } }, 'REFUND_EXISTS'],
        [{ paymentExtra: { amount_refunded_cents: 100 } }, 'REFUND_EXISTS'],
        [{ disputeExtra: { status: 'RESOLVED_PROVIDER' } }, 'DISPUTE_CLOSED'],
        [{ disputeExtra: { status: 'CANCELLED' } }, 'DISPUTE_CLOSED']
    ];
    for (const [options, code] of cases) {
        const world = makeWorld(options);
        const deps = makeDeps(world, createFakeStripe(world));
        const result = await decideSettlement({ disputeId: 'disp-1', adminId: ADMIN, pct: 50, note: 'x', deps });
        assert.equal(result.code, code, JSON.stringify(options));
        assert.equal(world.dispute.settlement_status, null);
    }
});

test('décision : un litige déjà tranché sans règlement peut recevoir sa répartition', async () => {
    for (const status of ['RESOLVED_PARTIAL', 'RESOLVED_CLIENT']) {
        const world = makeWorld({ disputeExtra: { status } });
        const deps = makeDeps(world, createFakeStripe(world));
        const result = await decideSettlement({ disputeId: 'disp-1', adminId: ADMIN, pct: 50, note: 'x', deps });
        assert.equal(result.ok, true, status);
    }
});

test('décision : rejouée avec le même pourcentage, idempotente ; autre pourcentage, refusée', async () => {
    const ctx = await decided(70);
    const same = await decideSettlement({ disputeId: 'disp-1', adminId: ADMIN, pct: 70, note: 'x', deps: ctx.deps });
    assert.equal(same.idempotent, true);
    const other = await decideSettlement({ disputeId: 'disp-1', adminId: ADMIN, pct: 40, note: 'x', deps: ctx.deps });
    assert.equal(other.code, 'ALREADY_DECIDED');
    assert.equal(ctx.world.dispute.provider_share_pct, 70);
});

test('aperçu serveur : montants exacts sans écriture', async () => {
    const world = makeWorld();
    const deps = makeDeps(world, createFakeStripe(world));
    const preview = await previewSettlement({ disputeId: 'disp-1', pct: 30, deps });
    assert.equal(preview.ok, true);
    assert.equal(preview.plan.transfer_cents, 582);
    assert.equal(preview.plan.refund_cents, 1400);
    assert.equal(preview.plan.retained_cents, 167);
    assert.equal(preview.eligible, true);
    assert.equal(world.dispute.settlement_status, null);
    assert.equal(preview.execution.open, true);
    deps.env = {};
    assert.equal((await previewSettlement({ disputeId: 'disp-1', pct: 30, deps })).execution.code, 'EXECUTION_DISABLED');
});

// --- Exécution : chemin nominal ---------------------------------------------------------------------------------------

test('exécution 70/30 : un remboursement de 6,00 €, un transfert de 13,58 € avec source_transaction', async () => {
    const ctx = await decided(70);
    const result = await exec(ctx);
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(result.status, 'DONE');
    const refunds = ops(ctx.stripe, 'refunds.create');
    const transfers = ops(ctx.stripe, 'transfers.create');
    assert.equal(refunds.length, 1);
    assert.equal(refunds[0].params.amount, 600);
    assert.equal(refunds[0].key, 'lyann:dispute:disp-1:refund');
    assert.equal(transfers.length, 1);
    assert.equal(transfers[0].params.amount, 1358);
    assert.equal(transfers[0].params.source_transaction, 'ch_1');
    assert.equal(transfers[0].params.destination, 'acct_pro');
    assert.equal(transfers[0].params.metadata.milestone_id, 'ms-1');
    assert.equal(transfers[0].key, 'lyann:dispute:disp-1:transfer:1');
    assert.equal(ctx.world.payment.payment_status, 'PARTIALLY_REFUNDED');
    assert.equal(ctx.world.payment.amount_refunded_cents, 600);
    assert.equal(ctx.world.payment.transfer_status, 'TRANSFERRED');
    assert.equal(ctx.world.milestone.status, 'RELEASED');
    assert.equal(ctx.world.dispute.settlement_status, 'DONE');
    assert.deepEqual(ctx.world.notifications.map((n) => n.phase), ['decided', 'executed']);
    assert.equal(ctx.world.dispute.settlement_claim_token, null);
});

test('exécution : l’ordre est contrôles, compte Connect, remboursement, transfert', async () => {
    const ctx = await decided(50);
    const order = [];
    const connect = ctx.deps.connectAccount;
    ctx.deps.connectAccount = async (...args) => { order.push('connect'); return connect(...args); };
    await exec(ctx);
    const stripeOrder = ctx.stripe.calls.map((c) => c.op);
    assert.ok(order.length >= 1);
    assert.ok(stripeOrder.indexOf('refunds.create') < stripeOrder.indexOf('transfers.create'));
    assert.ok(stripeOrder.indexOf('charges.retrieve') < stripeOrder.indexOf('refunds.create'));
});

test('exécution 0/100 : même clé d’idempotence que le remboursement standard, aucun transfert', async () => {
    const ctx = await decided(0);
    assert.equal(ctx.world.dispute.status, 'UNDER_REVIEW');
    const result = await exec(ctx);
    assert.equal(result.ok, true, JSON.stringify(result));
    const refunds = ops(ctx.stripe, 'refunds.create');
    assert.equal(refunds.length, 1);
    assert.equal(refunds[0].params.amount, 2149);
    assert.equal(refunds[0].key, refundIdempotencyKey('pay-1'));
    assert.equal(ops(ctx.stripe, 'transfers.create').length, 0);
    assert.equal(ctx.world.payment.payment_status, 'REFUNDED');
    assert.equal(ctx.world.milestone.status, 'CANCELLED');
    assert.equal(ctx.world.dispute.settlement_status, 'DONE');
    assert.equal(ctx.world.dispute.status, 'RESOLVED_CLIENT');
});

test('exécution 100/0 : un seul versement, aucun remboursement, litige résolu après Stripe', async () => {
    const ctx = await decided(100);
    assert.equal(ctx.world.dispute.status, 'UNDER_REVIEW');
    assert.equal(ctx.world.dispute.settlement_refund_cents, 0);
    assert.equal(ctx.world.dispute.settlement_release_cents, ctx.world.payment.provider_net_cents);
    const result = await exec(ctx);
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(ops(ctx.stripe, 'refunds.create').length, 0);
    const transfers = ops(ctx.stripe, 'transfers.create');
    assert.equal(transfers.length, 1);
    assert.equal(transfers[0].params.amount, ctx.world.payment.provider_net_cents);
    assert.equal(ctx.world.payment.payment_status, 'SUCCEEDED');
    assert.equal(ctx.world.payment.transfer_status, 'TRANSFERRED');
    assert.equal(ctx.world.milestone.status, 'RELEASED');
    assert.equal(ctx.world.dispute.settlement_status, 'DONE');
    assert.equal(ctx.world.dispute.status, 'RESOLVED_PROVIDER');
});

test('exécution 0/100 : la mission est annulée, l’annonce est conservée (en pause), ni annulée ni rouverte', async () => {
    const ctx = await decided(0);
    assert.equal(ctx.world.mission.status, 'AGREED');
    assert.equal(ctx.world.request.status, 'IN_PROGRESS');
    assert.equal((await exec(ctx)).ok, true);
    assert.equal(ctx.world.milestone.status, 'CANCELLED');
    assert.equal(ctx.world.mission.status, 'CANCELLED');
    assert.equal(ctx.world.request.status, 'PAUSED');
    assert.notEqual(ctx.world.request.status, 'CANCELLED');
    assert.notEqual(ctx.world.request.status, 'OPEN');
});

test('exécution 0/100 : une annonce déjà ouverte ou fermée par le demandeur n’est pas modifiée', async () => {
    for (const status of ['OPEN', 'CLOSED']) {
        const ctx = await decided(0);
        ctx.world.request.status = status;
        assert.equal((await exec(ctx)).ok, true);
        assert.equal(ctx.world.request.status, status);
    }
});

test('exécution 70/30 : le parcours 0/100 ne touche ni la mission ni l’annonce', async () => {
    const ctx = await decided(70);
    assert.equal((await exec(ctx)).ok, true);
    assert.notEqual(ctx.world.mission.status, 'CANCELLED');
    assert.equal(ctx.world.request.status, 'IN_PROGRESS');
});

test('notifications : un 0/100 prévient chaque partie deux fois (décision, exécution) et jamais avec le texte du remboursement standard', async () => {
    const calls = [];
    const notify = createNotifier({ notifyDealParty: async (payload) => { calls.push(payload); return true; } });
    const world = makeWorld();
    const stripe = createFakeStripe(world);
    const deps = makeDeps(world, stripe, { notify });
    assert.equal((await decideSettlement({ disputeId: 'disp-1', adminId: ADMIN, pct: 0, note: 'Remboursement intégral', deps })).ok, true);
    const ctx = { world, stripe, deps };
    assert.equal((await exec(ctx)).ok, true);
    assert.equal((await exec(ctx)).idempotent, true);
    const types = calls.map((call) => call.type);
    assert.equal(types.includes('MISSION_REFUND_CONFIRMED'), false);
    assert.equal(types.includes('MISSION_REFUNDED'), false);
    const executed = calls.filter((call) => call.type === 'MISSION_DISPUTE_SETTLEMENT_EXECUTED');
    // Le rejeu d'une exécution terminée renvoie les mêmes clés : l'insertion en base (utilisateur, type, entité) l'écarte.
    const keys = new Set(executed.map((call) => [call.userId, call.type, call.counterpartId, call.milestoneId, call.requestId].join(':')));
    assert.equal(keys.size, 2);
    assert.equal(calls.filter((call) => call.type === 'MISSION_DISPUTE_SETTLEMENT_DECIDED').length, 2);
});

test('exécution 0/100 : pas de connexion Connect exigée', async () => {
    const ctx = await decided(0);
    ctx.deps.connectAccount = async () => ({ ok: false, code: 'CONNECT_NOT_READY' });
    assert.equal((await exec(ctx)).ok, true);
});

test('rejouer une exécution terminée ne rappelle pas Stripe', async () => {
    const ctx = await decided(70);
    await exec(ctx);
    const before = ctx.stripe.calls.length;
    const again = await exec(ctx);
    assert.equal(again.ok, true);
    assert.equal(again.idempotent, true);
    assert.equal(ctx.stripe.calls.length, before);
    assert.equal(ops(ctx.stripe, 'refunds.create').length, 1);
    assert.equal(ops(ctx.stripe, 'transfers.create').length, 1);
});

// --- Refus avant toute opération ---------------------------------------------------------------------------------------

test('sans décision enregistrée : aucune opération', async () => {
    const world = makeWorld();
    const stripe = createFakeStripe(world);
    const result = await executeSettlement({ disputeId: 'disp-1', adminId: ADMIN, deps: makeDeps(world, stripe) });
    assert.equal(result.code, 'NO_DECISION');
    assert.equal(stripe.calls.length, 0);
});

test('compte Connect non prêt : aucun remboursement n’est créé', async () => {
    const ctx = await decided(70);
    ctx.deps.connectAccount = async () => ({ ok: false, code: 'CONNECT_NOT_READY' });
    const result = await exec(ctx);
    assert.equal(result.code, 'CONNECT_NOT_READY');
    assert.equal(ops(ctx.stripe, 'refunds.create').length, 0);
    assert.equal(ops(ctx.stripe, 'charges.retrieve').length, 0);
    assert.equal(ctx.world.dispute.settlement_status, 'PLANNED');
    assert.equal(ctx.world.payment.stripe_refund_id, null);
    assert.equal(ctx.world.dispute.settlement_claim_token, null);
});

test('litige Stripe sur la charge, montant différent, mode live : aucun remboursement', async () => {
    for (const [mutate, code] of [
        [(c) => { c.disputed = true; }, 'CHARGE_DISPUTED'],
        [(c) => { c.dispute = 'dp_1'; }, 'CHARGE_DISPUTED'],
        [(c) => { c.amount += 1; }, 'CHARGE_MISMATCH'],
        [(c) => { c.livemode = true; }, 'CHARGE_LIVEMODE'],
        [(c) => { c.status = 'pending'; }, 'CHARGE_MISMATCH'],
        [(c) => { c.currency = 'usd'; }, 'CHARGE_MISMATCH']
    ]) {
        const ctx = await decided(70);
        mutate(ctx.stripe.charge);
        const result = await exec(ctx);
        assert.equal(result.code, code);
        assert.equal(ops(ctx.stripe, 'refunds.create').length, 0, code);
        assert.equal(ops(ctx.stripe, 'transfers.create').length, 0, code);
        assert.equal(ctx.world.payment.stripe_refund_id, null);
    }
});

test('grand livre modifié depuis la décision : refus sans opération', async () => {
    const ctx = await decided(70);
    ctx.world.dispute.settlement_release_cents = 1900;
    const result = await exec(ctx);
    assert.equal(result.code, 'PLAN_MISMATCH');
    assert.equal(ctx.stripe.calls.length, 0);
});

test('paiement dont l’état a changé depuis la décision : refus', async () => {
    for (const [extra, code] of [
        [{ payment_status: 'SUCCEEDED' }, 'PAYMENT_STATE'],
        [{ stripe_transfer_id: 'tr_9' }, 'TRANSFER_EXISTS'],
        [{ stripe_refund_id: 're_other' }, 'REFUND_EXISTS']
    ]) {
        const ctx = await decided(70);
        Object.assign(ctx.world.payment, extra);
        const result = await exec(ctx);
        assert.equal(result.code, code);
        assert.equal(ops(ctx.stripe, 'refunds.create').length, 0);
    }
});

test('jalon déjà libéré : refus', async () => {
    const ctx = await decided(70);
    ctx.world.milestone.status = 'RELEASED';
    assert.equal((await exec(ctx)).code, 'MILESTONE_STATE');
    assert.equal(ctx.stripe.calls.length, 0);
});

test('remboursement existant chez Stripe d’un autre montant : revue manuelle, rien de nouveau créé', async () => {
    const ctx = await decided(70);
    ctx.stripe.refunds_list.push({ id: 're_ext', amount: 100, status: 'succeeded' });
    ctx.stripe.charge.amount_refunded = 100;
    const result = await exec(ctx);
    assert.equal(result.code, 'REFUND_TO_VERIFY');
    assert.equal(ops(ctx.stripe, 'refunds.create').length, 0);
    assert.equal(ctx.world.dispute.settlement_status, 'REVIEW');
    assert.equal((await exec(ctx)).code, 'REVIEW_REQUIRED');
});

// --- Reprise entre les opérations Stripe -------------------------------------------------------------------------------

test('remboursement refusé par Stripe : réservation levée, nouvel essai possible', async () => {
    const ctx = await decided(70);
    ctx.stripe.inject('refunds.create', 'definitive');
    const first = await exec(ctx);
    assert.equal(first.code, 'REFUND_REFUSED');
    assert.equal(ctx.world.payment.stripe_refund_id, null);
    assert.equal(ctx.world.dispute.settlement_status, 'PLANNED');
    const second = await exec(ctx);
    assert.equal(second.ok, true);
    assert.equal(ops(ctx.stripe, 'transfers.create').length, 1);
});

test('remboursement incertain (réponse perdue) : la reprise adopte le remboursement existant, jamais un second', async () => {
    const ctx = await decided(70);
    ctx.stripe.inject('refunds.create', 'lost');
    const first = await exec(ctx);
    assert.equal(first.code, 'REFUND_UNCERTAIN');
    assert.equal(ctx.world.payment.stripe_refund_id, 'pending_re_pay-1');
    assert.equal(ctx.stripe.refunds_list.length, 1);
    const second = await exec(ctx);
    assert.equal(second.ok, true, JSON.stringify(second));
    assert.equal(ctx.stripe.refunds_list.length, 1);
    assert.equal(ops(ctx.stripe, 'refunds.create').length, 1);
    assert.equal(ctx.world.payment.amount_refunded_cents, 600);
    assert.equal(ctx.world.dispute.settlement_status, 'DONE');
});

test('remboursement incertain sans objet créé : la reprise le crée une seule fois', async () => {
    const ctx = await decided(70);
    ctx.stripe.inject('refunds.create', 'uncertain');
    assert.equal((await exec(ctx)).code, 'REFUND_UNCERTAIN');
    assert.equal(ctx.stripe.refunds_list.length, 0);
    assert.equal((await exec(ctx)).ok, true);
    assert.equal(ctx.stripe.refunds_list.length, 1);
});

test('enregistrement du remboursement en échec : la reprise adopte le remboursement', async () => {
    const ctx = await decided(70);
    ctx.world.failures.store.recordRefund = ['fail'];
    const first = await exec(ctx);
    assert.equal(first.code, 'DB_ERROR');
    assert.equal(first.resumable, true);
    assert.equal(ctx.stripe.refunds_list.length, 1);
    const second = await exec(ctx);
    assert.equal(second.ok, true);
    assert.equal(ctx.stripe.refunds_list.length, 1);
    assert.equal(ctx.stripe.transfers_list.length, 1);
});

test('transfert refusé : état REFUND_DONE conservé, le nouvel essai prend un nouveau numéro de clé', async () => {
    const ctx = await decided(70);
    ctx.stripe.inject('transfers.create', 'definitive');
    const first = await exec(ctx);
    assert.equal(first.code, 'TRANSFER_REFUSED');
    assert.equal(ctx.world.dispute.settlement_status, 'REFUND_DONE');
    assert.equal(ctx.world.dispute.settlement_attempt, 2);
    const second = await exec(ctx);
    assert.equal(second.ok, true, JSON.stringify(second));
    assert.equal(ops(ctx.stripe, 'refunds.create').length, 1);
    const keys = ops(ctx.stripe, 'transfers.create').map((c) => c.key);
    assert.deepEqual(keys, ['lyann:dispute:disp-1:transfer:1', 'lyann:dispute:disp-1:transfer:2']);
    assert.equal(ctx.stripe.transfers_list.length, 1);
});

test('transfert incertain (réponse perdue) : la reprise trouve le transfert existant et n’en crée pas un second', async () => {
    const ctx = await decided(70);
    ctx.stripe.inject('transfers.create', 'lost');
    const first = await exec(ctx);
    assert.equal(first.code, 'TRANSFER_UNCERTAIN');
    assert.equal(ctx.world.dispute.settlement_status, 'REFUND_DONE');
    const second = await exec(ctx);
    assert.equal(second.ok, true, JSON.stringify(second));
    assert.equal(ctx.stripe.transfers_list.length, 1);
    assert.equal(ops(ctx.stripe, 'transfers.create').length, 1);
    assert.equal(ctx.world.payment.stripe_transfer_id, ctx.stripe.transfers_list[0].id);
});

test('Connect indisponible après le remboursement : reprise possible plus tard, sans nouveau remboursement', async () => {
    const ctx = await decided(70);
    let ready = true;
    ctx.deps.connectAccount = async () => (ready ? { ok: true, accountId: 'acct_pro' } : { ok: false, code: 'CONNECT_NOT_READY' });
    const original = ctx.deps.connectAccount;
    let calls = 0;
    ctx.deps.connectAccount = async (...a) => { calls += 1; ready = calls === 1; return original(...a); };
    const first = await exec(ctx);
    assert.equal(first.code, 'CONNECT_NOT_READY');
    assert.equal(ctx.world.dispute.settlement_status, 'REFUND_DONE');
    ctx.deps.connectAccount = async () => ({ ok: true, accountId: 'acct_pro' });
    const second = await exec(ctx);
    assert.equal(second.ok, true);
    assert.equal(ops(ctx.stripe, 'refunds.create').length, 1);
    assert.equal(ops(ctx.stripe, 'transfers.create').length, 1);
});

test('transfert existant du même jalon avec un autre montant : revue manuelle, aucun nouveau transfert', async () => {
    const ctx = await decided(70);
    ctx.stripe.transfers_list.push({ id: 'tr_old', amount: 1940, destination: 'acct_pro', metadata: { milestone_id: 'ms-1' }, reversed: false, amount_reversed: 0 });
    const result = await exec(ctx);
    assert.equal(result.code, 'TRANSFER_TO_VERIFY');
    assert.equal(ops(ctx.stripe, 'transfers.create').length, 0);
    assert.equal(ctx.world.dispute.settlement_status, 'REVIEW');
});

test('plafond strict : le transfert créé égale la part décidée et ne dépasse jamais la part nette du Lyanneur', async () => {
    for (const pct of [1, 10, 25, 33, 50, 67, 90, 99]) {
        const ctx = await decided(pct, { serviceCents: 7313 });
        const result = await exec(ctx);
        assert.equal(result.ok, true, `${pct} ${JSON.stringify(result)}`);
        const [transfer] = ops(ctx.stripe, 'transfers.create');
        assert.equal(transfer.params.amount, ctx.world.dispute.settlement_release_cents);
        assert.ok(transfer.params.amount <= ctx.world.payment.provider_net_cents);
        const charge = ctx.stripe.charge;
        assert.ok(transfer.params.amount <= charge.amount - charge.amount_refunded);
        assert.equal(ctx.world.dispute.settlement_refund_cents + transfer.params.amount + ctx.world.dispute.settlement_retained_cents, charge.amount);
    }
});

test('transfert : la charge doit refléter exactement le remboursement décidé, sinon aucun transfert', async () => {
    const ctx = await decided(70);
    ctx.stripe.inject('transfers.create', 'uncertain');
    await exec(ctx);
    ctx.stripe.charge.amount_refunded = 700;
    const result = await exec(ctx);
    assert.equal(result.code, 'CHARGE_REFUND_STATE');
    assert.equal(ops(ctx.stripe, 'transfers.create').length, 1);
});

// --- Concurrence ------------------------------------------------------------------------------------------------------

test('deux administrateurs ou un double clic : un seul exécute, l’autre reçoit un refus', async () => {
    const ctx = await decided(70);
    const results = await Promise.all([
        executeSettlement({ disputeId: 'disp-1', adminId: 'admin-1', deps: ctx.deps }),
        executeSettlement({ disputeId: 'disp-1', adminId: 'admin-2', deps: ctx.deps }),
        executeSettlement({ disputeId: 'disp-1', adminId: 'admin-1', deps: ctx.deps })
    ]);
    const winners = results.filter((r) => r.ok && !r.idempotent);
    assert.equal(winners.length, 1, JSON.stringify(results));
    for (const r of results.filter((x) => !x.ok)) assert.equal(r.code, 'SETTLEMENT_IN_PROGRESS');
    assert.equal(ctx.stripe.refunds_list.length, 1);
    assert.equal(ctx.stripe.transfers_list.length, 1);
});

test('un bail expiré laisse un autre administrateur reprendre ; l’ancien porteur perd ses droits d’écriture', async () => {
    const ctx = await decided(70);
    ctx.stripe.inject('refunds.create', 'uncertain');
    assert.equal((await exec(ctx)).code, 'REFUND_UNCERTAIN');
    // Le bail est libéré en fin d'appel : une reprise immédiate reste possible. Simuler un porteur resté bloqué.
    ctx.world.dispute.settlement_claim_token = 'tok-old';
    ctx.world.dispute.settlement_claimed_until = ctx.world.clock.t + 60_000;
    assert.equal((await exec(ctx)).code, 'SETTLEMENT_IN_PROGRESS');
    ctx.world.clock.t += 121_000;
    const resumed = await exec(ctx);
    assert.equal(resumed.ok, true, JSON.stringify(resumed));
    const stale = await ctx.deps.store.recordRefund({ token: 'tok-old', refundId: 're_zz', amountCents: 600 });
    assert.equal(stale.ok, false);
});

// --- Ordre des webhooks -----------------------------------------------------------------------------------------------

test('webhook avant l’enregistrement du remboursement : l’exécuteur adopte l’état écrit par le webhook', async () => {
    const ctx = await decided(70);
    ctx.world.failures.store.recordRefund = ['fail'];
    const first = await exec(ctx);
    assert.equal(first.code, 'DB_ERROR');
    const synced = applyWebhook(ctx.world, ctx.stripe);
    assert.equal(synced.apply, true);
    assert.equal(ctx.world.payment.payment_status, 'PARTIALLY_REFUNDED');
    assert.match(ctx.world.payment.stripe_refund_id, /^re_/);
    const second = await exec(ctx);
    assert.equal(second.ok, true, JSON.stringify(second));
    assert.equal(ctx.stripe.refunds_list.length, 1);
    assert.equal(ctx.world.dispute.settlement_status, 'DONE');
});

test('webhook après le transfert : la ligne de paiement n’est pas réécrite', async () => {
    const ctx = await decided(70);
    await exec(ctx);
    const snapshot = JSON.stringify(ctx.world.payment);
    const synced = applyWebhook(ctx.world, ctx.stripe);
    assert.equal(synced.persist, false);
    assert.equal(JSON.stringify(ctx.world.payment), snapshot);
});

test('webhook 0/100 avant l’enregistrement : le paiement passe REFUNDED, l’exécuteur termine sans second remboursement', async () => {
    const ctx = await decided(0);
    ctx.world.failures.store.recordRefund = ['fail'];
    assert.equal((await exec(ctx)).code, 'DB_ERROR');
    applyWebhook(ctx.world, ctx.stripe);
    assert.equal(ctx.world.payment.payment_status, 'REFUNDED');
    const second = await exec(ctx);
    assert.equal(second.ok, true, JSON.stringify(second));
    assert.equal(ctx.stripe.refunds_list.length, 1);
    assert.equal(ctx.world.dispute.settlement_status, 'DONE');
});

// --- Non-régression des circuits existants ------------------------------------------------------------------------------

test('non-régression : la libération standard refuse toujours un paiement remboursé ou contesté', () => {
    const base = { payment_status: 'SUCCEEDED', transfer_status: 'PENDING_VALIDATION', client_validated_at: 'x', stripe_refund_id: null, provider_net_cents: 1940, customer_total_cents: 2149 };
    assert.equal(evaluateTransfer({ payment: { ...base, stripe_refund_id: 're_1' }, milestone: { status: 'VALIDATED' }, providerAccountId: 'acct', destinationAccountId: 'acct' }).ok, false);
    assert.equal(fundedChargeTransferDecision({ id: 'ch', status: 'succeeded', paid: true, amount: 2149, amount_refunded: 600, livemode: false, disputed: false }, 2149).ok, false);
    assert.equal(fundedChargeTransferDecision({ id: 'ch', status: 'succeeded', paid: true, amount: 2149, amount_refunded: 0, livemode: false, disputed: true }, 2149).ok, false);
});

test('non-régression : un remboursement standard garde sa clé, le webhook ne change pas pour un paiement sans litige', () => {
    assert.equal(refundIdempotencyKey('pay-1'), 're_payment_pay-1');
    const synced = applyChargeRefunded(
        { payment_status: 'SUCCEEDED', stripe_refund_id: 'pending_re_pay-1', customer_total_cents: 2149, customer_fee_cents: 149, transfer_status: 'PENDING_VALIDATION' },
        { amount_refunded: 2149, refunds: { data: [{ id: 're_1' }] } },
        {}
    );
    assert.equal(synced.payment_status, 'REFUNDED');
});

// --- Notifications ----------------------------------------------------------------------------------------------------

test('notifications : montants enregistrés, un type par moment, aucune promesse non confirmée', () => {
    const plan = computeSettlement(makePayment(2000), 70);
    const decidedReq = settlementCopy('decided', 'requester', plan);
    const decidedPro = settlementCopy('decided', 'provider', plan);
    assert.equal(decidedReq.type, 'MISSION_DISPUTE_SETTLEMENT_DECIDED');
    assert.match(decidedReq.body, /6,00/);
    assert.match(decidedPro.body, /13,58/);
    assert.match(decidedReq.body, /gelés/);
    const doneReq = settlementCopy('executed', 'requester', plan);
    const donePro = settlementCopy('executed', 'provider', plan);
    assert.equal(doneReq.type, 'MISSION_DISPUTE_SETTLEMENT_EXECUTED');
    assert.match(doneReq.body, /6,00/);
    assert.match(donePro.body, /13,58/);
    assert.doesNotMatch(donePro.body, /banque/);
    const full = settlementCopy('executed', 'provider', computeSettlement(makePayment(2000), 0));
    assert.match(full.body, /aucun versement/i);
    assert.equal(settlementCopy('other', 'provider', plan), null);
});
