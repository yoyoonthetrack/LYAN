'use strict';

// Mission QA de 600 € (jalons 180 / 180 / 240 €, jalon 1 déjà financé) : elle doit rester ENTIÈREMENT en v1_3_3 (3 % + 3 %)
// avant, pendant et après l'activation de v2_5_5, y compris si l'activation est ensuite annulée. Reproduit sur PostgreSQL 17 réel,
// PostgREST, api/server.js réel et une doublure Stripe. Aucun appel Stripe réel, aucun projet hébergé, aucun nouveau paiement réel.
// Ignoré si PostgreSQL 17 ou PostgREST sont absents.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { findPgBin } = require('./helpers/pg-bin');
const { planRefund, SCENARIO } = require('../api/refund-plan');

const ROOT = path.join(__dirname, '..');
const POSTGREST = process.env.LYANN_POSTGREST_BIN || path.join(os.homedir(), '.lyann-qa', 'bin', 'postgrest');
const SKIP = !findPgBin() ? 'PostgreSQL 17 absent' : !fs.existsSync(POSTGREST) ? 'PostgREST absent (docs/QA_LOCAL_STACK.md)' : false;
const MISSION_600 = [
    { title: 'Jalon 1', description: 'Mission QA 600 €', amount: 180, percentage: 30 },
    { title: 'Jalon 2', description: 'Mission QA 600 €', amount: 180, percentage: 30 },
    { title: 'Jalon 3', description: 'Mission QA 600 €', amount: 240, percentage: 40 }
];
const sqlFile = (name) => fs.readFileSync(path.join(ROOT, name), 'utf8');

test('mission QA de 600 € : tout reste en 3 % + 3 % après activation de la V2 (réel PostgreSQL)', { skip: SKIP, timeout: 900000 }, async (t) => {
    const { setupJourney } = require('../scripts/qa/lib/journey');
    const j = await setupJourney();
    t.after(() => j.stop());
    const { A, B, stub, stack, post, webhook, intentEvent, deal, connect, payments } = j;
    connect(B.user.id, true);
    const sql = (text) => stack.db.query(text);

    async function pay(milestoneId) {
        const intent = await post('/v1/payments/create-milestone-intent', A.token, { milestone_id: milestoneId });
        assert.equal(intent.status, 200, JSON.stringify(intent.body));
        assert.equal(stub.pay(intent.body.payment_intent_id).body.status, 'succeeded');
        assert.equal((await webhook(intentEvent('payment_intent.succeeded', intent.body.payment_intent_id))).status, 200);
        return intent.body;
    }
    async function release(milestoneId) {
        assert.equal((await post('/v1/milestones/start-work', B.token, { milestone_id: milestoneId })).status, 200);
        assert.equal((await post('/v1/milestones/submit-completion', B.token, { milestone_id: milestoneId })).status, 200);
        const released = await post('/v1/milestones/release-payment', A.token, { milestone_id: milestoneId, validation_comment: 'Conforme' });
        assert.equal(released.status, 200, JSON.stringify(released.body));
        return [...stub.state.transfers.values()].find((x) => x.metadata.milestone_id === milestoneId);
    }
    const secured = () => stack.db.rows("SELECT body FROM public.notifications WHERE type = 'MISSION_PAYMENT_SECURED' ORDER BY created_at").map((n) => n.body).join('\n');
    const version = (table, id) => stack.db.value(`SELECT fee_policy_version FROM public.${table} WHERE id = '${id}'`);

    // État avant activation : le jalon 1 est financé, comme sur le projet QA hébergé (paiement 847e8d6b…).
    const mission = await deal('Mission QA 600 €', MISSION_600);
    const [m1, m2, m3] = mission.milestones.map((m) => m.id);
    const first = await pay(m1);
    assert.deepEqual(
        { fee: first.amounts.customer_fee_cents, total: first.amounts.customer_total_cents, net: first.amounts.provider_net_cents, version: first.amounts.fee_policy_version },
        { fee: 540, total: 18540, net: 17460, version: 'v1_3_3' });
    const frozen = payments(m1)[0];
    for (const [field, expected] of [['service_amount_cents', 18000], ['customer_fee_cents', 540], ['customer_total_cents', 18540], ['provider_fee_cents', 540], ['provider_net_cents', 17460], ['lyann_revenue_cents', 1080]]) {
        assert.equal(Number(frozen[field]), expected, field);
    }
    const quoteRowBefore = JSON.stringify(stack.db.rows(`SELECT * FROM public.quotes WHERE id = '${mission.quoteId}'`));
    const milestonesBefore = JSON.stringify(stack.db.rows(`SELECT id, amount, display_order FROM public.milestones WHERE quote_id = '${mission.quoteId}' ORDER BY display_order`));
    assert.match(secured(), /185,40 €/, 'notification du paiement du jalon 1 : 185,40 €');

    // Activation V2 (script préparé, local).
    sql(sqlFile('110_fee_policy_activate_v2_5_5.sql'));
    assert.equal(stack.db.value('SELECT public.lyann_active_fee_policy()'), 'v2_5_5');

    await t.test('le paiement déjà effectué et le devis sont strictement inchangés', () => {
        assert.deepEqual(payments(m1)[0], frozen);
        assert.equal(JSON.stringify(stack.db.rows(`SELECT * FROM public.quotes WHERE id = '${mission.quoteId}'`)), quoteRowBefore);
        assert.equal(JSON.stringify(stack.db.rows(`SELECT id, amount, display_order FROM public.milestones WHERE quote_id = '${mission.quoteId}' ORDER BY display_order`)), milestonesBefore);
        assert.equal(version('quotes', mission.quoteId), 'v1_3_3');
    });

    await t.test('jalons 2 et 3 : 180 € + 5,40 € et 240 € + 7,20 €, jamais en V2 ; le jalon 1 est versé 174,60 €', async () => {
        const two = await pay(m2);
        assert.equal(two.amounts.customer_total_cents, 18540, '180 € + 5,40 €');
        assert.equal(two.amounts.fee_policy_version, 'v1_3_3');
        assert.equal(stub.intent(two.payment_intent_id).amount, 18540);
        const three = await pay(m3);
        assert.equal(three.amounts.customer_total_cents, 24720, '240 € + 7,20 €');
        assert.equal(three.amounts.customer_fee_cents, 720);
        assert.equal(stub.intent(three.payment_intent_id).amount, 24720);
        for (const id of [m2, m3]) assert.equal(stack.db.value(`SELECT fee_policy_version FROM public.payments WHERE milestone_id = '${id}'`), 'v1_3_3');
        const text = secured();
        assert.match(text, /247,20 €/, 'notification du jalon 3 : 247,20 €');
        assert.match(text, /232,80 €/, 'net Lyanneur du jalon 3 : 232,80 €');
        assert.doesNotMatch(text, /189,00 €|252,00 €|171,00 €|228,00 €/, 'aucun montant V2 dans les notifications de la mission');
        assert.equal((await release(m1)).amount, 17460);
        assert.equal((await release(m2)).amount, 17460);
        assert.equal((await release(m3)).amount, 23280, '240 € − 7,20 €');
        const releaseNotes = stack.db.rows("SELECT body FROM public.notifications WHERE body ILIKE '%libér%' OR type = 'MISSION_FUNDS_RELEASED'").map((n) => n.body).join('\n');
        assert.match(releaseNotes, /174,60 €/);
        assert.match(releaseNotes, /232,80 €/);
        assert.doesNotMatch(releaseNotes, /171,00 €|228,00 €/);
        assert.deepEqual(payments(m1)[0].customer_total_cents, frozen.customer_total_cents);
    });

    await t.test('remboursement selon les conditions d’origine, avant et après activation', async () => {
        const rows = payments(m3);
        // Plan de remboursement d'un paiement V1 non versé : frais d'origine (7,20 €), jamais ceux de la V2.
        const plan = planRefund({ payment: { ...rows[0], transfer_status: 'PENDING_VALIDATION', stripe_transfer_id: null }, scenario: SCENARIO.BEFORE_START, started: false, legitimate: true });
        assert.equal(plan.ok, true, JSON.stringify(plan));
        assert.equal(plan.refund_cents, 24720);
        assert.equal(plan.fee_refund_cents, 720);
        // Un jalon déjà versé n'est pas remboursable par ce chemin.
        assert.equal(planRefund({ payment: rows[0], scenario: SCENARIO.BEFORE_START, started: false, legitimate: true }).code, 'TRANSFER_EXISTS_NEEDS_REVERSAL');
    });

    await t.test('annuler l’activation puis la rejouer ne touche jamais la mission', () => {
        const before = JSON.stringify(stack.db.rows('SELECT id, fee_policy_version, customer_total_cents, provider_net_cents FROM public.payments ORDER BY id'));
        sql(sqlFile('110_fee_policy_activate_v2_5_5_rollback.sql'));
        assert.equal(stack.db.value('SELECT public.lyann_active_fee_policy()'), 'v1_3_3');
        sql(sqlFile('110_fee_policy_activate_v2_5_5.sql'));
        assert.equal(JSON.stringify(stack.db.rows('SELECT id, fee_policy_version, customer_total_cents, provider_net_cents FROM public.payments ORDER BY id')), before);
        assert.equal(version('quotes', mission.quoteId), 'v1_3_3');
    });

    await t.test('une nouvelle mission créée après activation est en V2, sans effet sur la mission QA', async () => {
        const fresh = await deal('Nouvelle mission', [{ title: 'Prestation', description: 'Après activation', amount: 180, percentage: 100 }]);
        assert.equal(version('quotes', fresh.quoteId), 'v2_5_5');
        assert.equal(version('quotes', mission.quoteId), 'v1_3_3');
        const intent = await post('/v1/payments/create-milestone-intent', A.token, { milestone_id: fresh.milestoneId });
        assert.equal(intent.body.amounts.customer_total_cents, 18900);
    });
});
