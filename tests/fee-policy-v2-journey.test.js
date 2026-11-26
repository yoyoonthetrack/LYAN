'use strict';

// Politique tarifaire versionnée, sur PostgreSQL 17 réel (schéma réel + migration 110), PostgREST, api/server.js réel et une doublure Stripe.
// Prouve : avant activation tout reste 3 % + 3 % ; après activation les NOUVEAUX devis passent en 5 % + 5 % ; les devis et paiements
// historiques ne bougent pas, même modifiés ; le montant Stripe est celui que le serveur a confirmé ; les versements, litiges 0/100 et
// 70/30 suivent la politique du paiement ; rien ne peut changer la politique d'un devis ou d'un paiement.
// Aucun appel Stripe réel, aucun projet hébergé. Ignoré si PostgreSQL 17 ou PostgREST sont absents.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { findPgBin } = require('./helpers/pg-bin');
const { calculateMilestonePricing } = require('../api/stripe-policy');
const { computeSettlement } = require('../api/dispute-settlement');

const POSTGREST = process.env.LYANN_POSTGREST_BIN || path.join(os.homedir(), '.lyann-qa', 'bin', 'postgrest');
const SKIP = !findPgBin() ? 'PostgreSQL 17 absent' : !fs.existsSync(POSTGREST) ? 'PostgREST absent (docs/QA_LOCAL_STACK.md)' : false;
const ROOT = path.join(__dirname, '..');

const FIELDS = ['service_amount_cents', 'customer_fee_cents', 'customer_total_cents', 'provider_fee_cents', 'provider_net_cents', 'lyann_revenue_cents'];
const MISSION_600 = [
    { title: 'Diagnostic et acompte', description: 'Jalon 1', amount: 180, percentage: 30 },
    { title: 'Intervention', description: 'Jalon 2', amount: 180, percentage: 30 },
    { title: 'Finition', description: 'Jalon 3', amount: 240, percentage: 40 }
];
const ONE = (amount) => [{ title: 'Prestation', description: 'Parcours tarifaire', amount, percentage: 100 }];

test('politique tarifaire versionnée : 3 % + 3 % historique, 5 % + 5 % pour les nouveaux devis (réel PostgreSQL)', { skip: SKIP, timeout: 900000 }, async (t) => {
    const { setupJourney } = require('../scripts/qa/lib/journey');
    const j = await setupJourney();
    t.after(() => j.stop());
    const { A, B, stub, stack, post, webhook, intentEvent, deal, connect, state, payments, milestone } = j;
    connect(B.user.id, true);

    const sql = (text) => stack.db.query(text);
    const quoteVersion = (quoteId) => stack.db.value(`SELECT fee_policy_version FROM public.quotes WHERE id = '${quoteId}'`);
    const paymentVersion = (milestoneId) => stack.db.value(`SELECT fee_policy_version FROM public.payments WHERE milestone_id = '${milestoneId}' ORDER BY created_at DESC LIMIT 1`);
    const expectRow = (row, amount, version) => {
        const expected = calculateMilestonePricing(amount, version);
        for (const key of FIELDS) assert.equal(Number(row[key]), Number(expected[key]), `${version} ${amount} € : ${key}`);
    };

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
    // Devis envoyé mais pas encore accepté (pour tester la révision d'un devis antérieur à l'activation).
    async function sentQuote(label, milestones) {
        const request = await A.client.from('requests').insert({
            requester_id: A.user.id, visibility: 'PUBLIC', title: `QA ${label}`, description: 'Parcours local synthétique. Aucun paiement réel.',
            category: 'Jardinage', location: 'Le Gosier', urgency: 'Normale', status: 'OPEN', price_mode: 'QUOTE', date_mode: 'FLEXIBLE'
        }).select('id').single();
        assert.equal(request.error, null);
        const invite = await A.client.rpc('send_request_invitations', { p_request_id: request.data.id, p_recipient_ids: [B.user.id] });
        assert.equal(invite.error, null);
        const found = await A.client.from('request_invitations').select('id').eq('request_id', request.data.id).eq('recipient_id', B.user.id).limit(1);
        const invitationId = found.data[0].id;
        assert.equal((await B.client.rpc('accept_request_invitation', { p_invitation_id: invitationId })).error, null);
        const quote = await B.client.rpc('create_request_quote', { p_invitation_id: invitationId, p_description: label, p_valid_until: null, p_milestones_json: milestones });
        assert.equal(quote.error, null, quote.error && quote.error.message);
        return { quoteId: quote.data.quote_id || quote.data.id, version: quote.data.version || 1 };
    }

    // ───────────────────────── Avant activation : tout reste 3 % + 3 % ─────────────────────────
    const settings = stack.db.rows('SELECT active_version FROM public.fee_policy_settings');
    assert.deepEqual(settings, [{ active_version: 'v1_3_3' }], 'la migration est inerte : version active v1_3_3');

    await t.test('parité SQL / serveur : 0,01 € à 2 000 €, deux versions, mêmes centimes (empreinte de 400 000 calculs)', async () => {
        const crypto = require('crypto');
        for (const version of ['v1_3_3', 'v2_5_5']) {
            const lines = [];
            for (let s = 1; s <= 200000; s += 1) {
                const p = calculateMilestonePricing(BigInt(s), version);
                lines.push(`${s}:${p.customer_fee_cents}:${p.provider_fee_cents}:${p.customer_total_cents}:${p.provider_net_cents}:${p.lyann_revenue_cents}`);
            }
            const expected = crypto.createHash('md5').update(lines.join('\n')).digest('hex');
            const actual = stack.db.value(`SELECT md5(string_agg(s || ':' || f.customer_fee || ':' || f.provider_fee || ':' || f.customer_total || ':' || f.provider_net || ':' || f.revenue, E'\\n' ORDER BY s)) FROM generate_series(1, 200000) s, LATERAL public.lyann_fee_pricing(s::bigint, '${version}') f`);
            assert.equal(actual, expected, `${version} : SQL et serveur divergent`);
        }
    });

    const historic = await deal('Mission QA 600 €', MISSION_600);
    const pendingQuote = await sentQuote('Devis envoyé avant activation', ONE(100));
    await t.test('avant activation : le devis et le paiement du jalon 1 de 180 € sont en 3 % + 3 % (185,40 €)', async () => {
        assert.equal(quoteVersion(historic.quoteId), 'v1_3_3');
        const first = await pay(historic.milestones[0].id);
        assert.equal(first.amounts.customer_total_cents, 18540);
        assert.equal(first.amounts.fee_policy_version, 'v1_3_3');
        assert.equal(stub.intent(first.payment_intent_id).amount, 18540, 'Stripe débite le montant confirmé par le serveur');
        expectRow(payments(historic.milestones[0].id)[0], 180, 'v1_3_3');
        assert.equal(paymentVersion(historic.milestones[0].id), 'v1_3_3');
    });
    const frozenBefore = payments(historic.milestones[0].id)[0];

    // ───────────────────────── Activation (script préparé, local uniquement) ─────────────────────────
    await t.test('activation : seule la version active change, aucune ligne existante n’est touchée', async () => {
        const before = stack.db.rows('SELECT id, fee_policy_version, customer_total_cents FROM public.payments ORDER BY id');
        const quotesBefore = stack.db.rows('SELECT id, fee_policy_version FROM public.quotes ORDER BY id');
        sql(fs.readFileSync(path.join(ROOT, '110_fee_policy_activate_v2_5_5.sql'), 'utf8'));
        assert.equal(stack.db.value('SELECT public.lyann_active_fee_policy()'), 'v2_5_5');
        assert.deepEqual(stack.db.rows('SELECT id, fee_policy_version, customer_total_cents FROM public.payments ORDER BY id'), before);
        assert.deepEqual(stack.db.rows('SELECT id, fee_policy_version FROM public.quotes ORDER BY id'), quotesBefore);
    });

    await t.test('nouvelle prestation de 180 € : 9,00 € de frais, 189,00 € à payer, net Lyanneur 171,00 €, commission brute 18,00 €', async () => {
        const fresh = await deal('Nouveau 180 €', ONE(180));
        assert.equal(quoteVersion(fresh.quoteId), 'v2_5_5');
        const intent = await post('/v1/payments/create-milestone-intent', A.token, { milestone_id: fresh.milestoneId });
        assert.equal(intent.status, 200, JSON.stringify(intent.body));
        assert.deepEqual(
            { fee: intent.body.amounts.customer_fee_cents, total: intent.body.amounts.customer_total_cents, providerFee: intent.body.amounts.provider_fee_cents, net: intent.body.amounts.provider_net_cents, revenue: intent.body.amounts.lyann_revenue_cents, version: intent.body.amounts.fee_policy_version },
            { fee: 900, total: 18900, providerFee: 900, net: 17100, revenue: 1800, version: 'v2_5_5' });
        assert.equal(stub.intent(intent.body.payment_intent_id).amount, 18900, 'le PaymentIntent Stripe porte exactement le total confirmé par le serveur');
        stub.pay(intent.body.payment_intent_id);
        await webhook(intentEvent('payment_intent.succeeded', intent.body.payment_intent_id));
        assert.deepEqual(state(fresh.milestoneId), { milestone: 'FUNDED', payments: ['SUCCEEDED/PENDING_VALIDATION'] });
        expectRow(payments(fresh.milestoneId)[0], 180, 'v2_5_5');
        assert.equal(paymentVersion(fresh.milestoneId), 'v2_5_5');
        const transfer = await release(fresh.milestoneId);
        assert.equal(transfer.amount, 17100, 'le Lyanneur reçoit 171,00 €, la commission brute LYANN reste 18,00 €');
        const row = payments(fresh.milestoneId)[0];
        assert.equal(row.customer_total_cents - row.provider_net_cents, row.lyann_revenue_cents);
        assert.equal(row.lyann_revenue_cents, 1800);
    });

    await t.test('mission historique de 600 € : jalon 1 inchangé, jalons 2 et 3 restent en 3 % + 3 % après activation', async () => {
        assert.equal(quoteVersion(historic.quoteId), 'v1_3_3', 'la version du devis ne bouge pas');
        assert.deepEqual(payments(historic.milestones[0].id)[0], frozenBefore, 'le paiement déjà financé n’est pas recalculé');
        const second = await pay(historic.milestones[1].id);
        assert.equal(second.amounts.customer_total_cents, 18540);
        assert.equal(stub.intent(second.payment_intent_id).amount, 18540);
        const third = await pay(historic.milestones[2].id);
        assert.equal(third.amounts.customer_total_cents, 24720, '240 € + 7,20 € de frais (3 %)');
        assert.equal(stub.intent(third.payment_intent_id).amount, 24720);
        expectRow(payments(historic.milestones[1].id)[0], 180, 'v1_3_3');
        expectRow(payments(historic.milestones[2].id)[0], 240, 'v1_3_3');
        assert.equal(paymentVersion(historic.milestones[2].id), 'v1_3_3');
        const transfer = await release(historic.milestones[1].id);
        assert.equal(transfer.amount, 17460, 'versement historique : 174,60 €');
    });

    await t.test('devis envoyé avant l’activation puis révisé après : reste en 3 % + 3 %, même modifié', async () => {
        assert.equal(quoteVersion(pendingQuote.quoteId), 'v1_3_3');
        const revised = await B.client.rpc('revise_sent_quote', {
            p_quote_id: pendingQuote.quoteId, p_description: 'Devis révisé après activation', p_valid_until: null,
            p_milestones_json: ONE(200), p_expected_version: pendingQuote.version
        });
        assert.equal(revised.error, null, revised.error && revised.error.message);
        assert.equal(quoteVersion(pendingQuote.quoteId), 'v1_3_3', 'une révision ne change pas silencieusement les frais acceptés');
        const accepted = await A.client.rpc('accept_request_quote', { p_quote_id: pendingQuote.quoteId, p_expected_version: revised.data.version || (pendingQuote.version + 1) });
        assert.equal(accepted.error, null, accepted.error && accepted.error.message);
        const ms = stack.db.rows(`SELECT id FROM public.milestones WHERE quote_id = '${pendingQuote.quoteId}' ORDER BY display_order`)[0].id;
        const paid = await pay(ms);
        assert.equal(paid.amounts.customer_total_cents, 20600, '200 € + 6,00 €');
        expectRow(payments(ms)[0], 200, 'v1_3_3');
    });

    await t.test('mission nouvelle de 600 € en trois jalons : 5 % + 5 % sur chaque jalon, minimum de 1,49 € conservé', async () => {
        const fresh = await deal('Nouvelle mission 600', MISSION_600);
        assert.equal(quoteVersion(fresh.quoteId), 'v2_5_5');
        const totals = [];
        for (const m of fresh.milestones) {
            const paid = await pay(m.id);
            totals.push(paid.amounts.customer_total_cents);
            assert.equal(stub.intent(paid.payment_intent_id).amount, paid.amounts.customer_total_cents);
        }
        assert.deepEqual(totals, [18900, 18900, 25200], '180 + 9, 180 + 9, 240 + 12');
        const small = await deal('Nouveau 5 €', ONE(5));
        const paidSmall = await pay(small.milestoneId);
        assert.equal(paidSmall.amounts.customer_fee_cents, 149, 'le minimum de 1,49 € s’applique encore');
        assert.equal(paidSmall.amounts.provider_fee_cents, 25, 'retenue Lyanneur : 5 % de 5,00 €');
        assert.equal(paidSmall.amounts.customer_total_cents, 649);
    });

    await t.test('avenant sur un devis de la nouvelle politique, avant paiement : le tarif reste 5 % + 5 %', async () => {
        const fresh = await deal('Avenant v2', ONE(100));
        assert.equal(quoteVersion(fresh.quoteId), 'v2_5_5');
        const versionNow = Number(stack.db.value(`SELECT version FROM public.quotes WHERE id = '${fresh.quoteId}'`));
        const proposed = await B.client.rpc('propose_quote_amendment', {
            p_quote_id: fresh.quoteId, p_description: 'Avenant', p_milestones_json: ONE(150), p_expected_version: versionNow
        });
        assert.equal(proposed.error, null, proposed.error && proposed.error.message);
        const amendmentId = proposed.data.amendment_id || proposed.data.id;
        const accepted = await A.client.rpc('accept_quote_amendment', { p_amendment_id: amendmentId });
        assert.equal(accepted.error, null, accepted.error && accepted.error.message);
        assert.equal(quoteVersion(fresh.quoteId), 'v2_5_5');
        const ms = stack.db.rows(`SELECT id, amount FROM public.milestones WHERE quote_id = '${fresh.quoteId}' AND status <> 'CANCELLED' ORDER BY display_order`);
        const paid = await pay(ms[0].id);
        assert.equal(paid.amounts.customer_total_cents, Number(calculateMilestonePricing(Number(ms[0].amount), 'v2_5_5').customer_total_cents));
        assert.equal(paid.amounts.fee_policy_version, 'v2_5_5');
    });

    await t.test('rien ne peut changer la politique d’un devis, d’un paiement ou d’une version', async () => {
        const anyQuote = stack.db.value(`SELECT id FROM public.quotes WHERE id = '${historic.quoteId}'`);
        assert.throws(() => sql(`UPDATE public.quotes SET fee_policy_version = 'v2_5_5' WHERE id = '${anyQuote}'`), /ne peut pas être modifiée|fee_policy_immutable/);
        assert.throws(() => sql(`UPDATE public.payments SET fee_policy_version = 'v2_5_5' WHERE milestone_id = '${historic.milestones[0].id}'`), /ne peut pas être modifiée|fee_policy_immutable/);
        assert.throws(() => sql("UPDATE public.fee_policies SET provider_percent = 9 WHERE version = 'v2_5_5'"), /immuable|fee_policy_immutable/);
        assert.throws(() => sql("DELETE FROM public.fee_policies WHERE version = 'v1_3_3'"), /immuable|fee_policy_immutable/);
        assert.equal(quoteVersion(historic.quoteId), 'v1_3_3');
        // Un nouveau devis reçoit la version active (le client n'envoie ni ne choisit de version).
        const forced = await sentQuote('Version forcée', ONE(50));
        assert.equal(quoteVersion(forced.quoteId), 'v2_5_5');
        // Le client authentifié ne lit pas les tables de règles ; il lit seulement la version active.
        const noTable = await A.client.from('fee_policy_settings').select('*');
        assert.ok(noTable.error || (noTable.data || []).length === 0, 'tables de règles non exposées');
        const active = await A.client.rpc('lyann_active_fee_policy');
        assert.equal(active.error, null);
        assert.equal(active.data, 'v2_5_5');
    });

    await t.test('garde-fou SQL : un paiement ne peut être créé qu’aux montants et à la version du devis', async () => {
        const fresh = await deal('Garde v2', ONE(180));
        const base = (pricing) => ({
            requester_id: A.user.id, provider_id: B.user.id,
            service_amount_cents: Number(pricing.service_amount_cents), customer_fee_cents: Number(pricing.customer_fee_cents),
            customer_total_cents: Number(pricing.customer_total_cents), provider_fee_cents: Number(pricing.provider_fee_cents),
            provider_net_cents: Number(pricing.provider_net_cents), lyann_revenue_cents: Number(pricing.lyann_revenue_cents),
            amount_refunded_cents: 0, currency: 'EUR',
            amount_gross_cents: Number(pricing.customer_total_cents), amount_platform_fee_cents: Number(pricing.lyann_revenue_cents), amount_provider_net_cents: Number(pricing.provider_net_cents),
            metadata: {}
        });
        const call = (row) => sql(`SELECT public.lyann_insert_milestone_payment('${fresh.milestoneId}', '${JSON.stringify(row)}'::jsonb)`);
        // Montants 3 % sur un devis 5 % : refusé.
        assert.throws(() => call({ ...base(calculateMilestonePricing(180, 'v1_3_3')), fee_policy_version: 'v2_5_5' }), /frais ne correspondent pas/);
        // Version déclarée différente de celle du devis : refusé.
        assert.throws(() => call({ ...base(calculateMilestonePricing(180, 'v2_5_5')), fee_policy_version: 'v1_3_3' }), /tarif du devis ne correspond pas/);
        // Ancien serveur (sans version, montants 3 %) sur un devis 5 % : refusé, rien n'est créé.
        assert.throws(() => call(base(calculateMilestonePricing(180, 'v1_3_3'))), /frais ne correspondent pas/);
        assert.equal(payments(fresh.milestoneId).length, 0);
        // Version inconnue côté serveur : le paiement est refusé avant tout appel Stripe.
        sql("SET lyann.fee_policy_admin = 'on'; ALTER TABLE public.quotes DISABLE TRIGGER trg_quotes_fee_policy_immutable;");
        sql("INSERT INTO public.fee_policies (version, customer_percent, provider_percent, customer_minimum_cents) VALUES ('v9_test', 7, 7, 149) ON CONFLICT DO NOTHING");
        sql(`UPDATE public.quotes SET fee_policy_version = 'v9_test' WHERE id = '${fresh.quoteId}'`);
        const refused = await post('/v1/payments/create-milestone-intent', A.token, { milestone_id: fresh.milestoneId });
        assert.equal(refused.status, 409);
        assert.equal(refused.body.code, 'FEE_POLICY_UNKNOWN', 'version non connue du code : refus, jamais de calcul au mauvais taux');
        assert.equal(payments(fresh.milestoneId).length, 0);
        assert.equal(stub.state.intents.size > 0, true);
        sql(`UPDATE public.quotes SET fee_policy_version = 'v2_5_5' WHERE id = '${fresh.quoteId}'; ALTER TABLE public.quotes ENABLE TRIGGER trg_quotes_fee_policy_immutable;`);
    });

    await t.test('litiges 0/100 et 70/30 : la retenue Lyanneur suit la politique du paiement (3 % historique, 5 % nouveau)', async () => {
        const cases = [
            { version: 'v1_3_3', pct: 70, amount: 180, expect: { refund: 5400, transfer: 12222, retained: 918, commission: 378, reversed: 162 } },
            { version: 'v2_5_5', pct: 70, amount: 180, expect: { refund: 5400, transfer: 11970, retained: 1530, commission: 630, reversed: 270 } },
            { version: 'v1_3_3', pct: 0, amount: 180, expect: { refund: 18540, transfer: 0, retained: 0, commission: 0, reversed: 540 } },
            { version: 'v2_5_5', pct: 0, amount: 180, expect: { refund: 18900, transfer: 0, retained: 0, commission: 0, reversed: 900 } }
        ];
        for (const c of cases) {
            // Un devis de l'ancienne politique : on le crée avant un retour temporaire à v1_3_3 pour le test, via le script de retour arrière d'activation.
            if (c.version === 'v1_3_3') sql(fs.readFileSync(path.join(ROOT, '110_fee_policy_activate_v2_5_5_rollback.sql'), 'utf8'));
            const d = await deal(`Litige ${c.version} ${c.pct}`, ONE(c.amount));
            if (c.version === 'v1_3_3') sql(fs.readFileSync(path.join(ROOT, '110_fee_policy_activate_v2_5_5.sql'), 'utf8'));
            assert.equal(quoteVersion(d.quoteId), c.version);
            await pay(d.milestoneId);
            await post('/v1/milestones/start-work', B.token, { milestone_id: d.milestoneId });
            await post('/v1/milestones/submit-completion', B.token, { milestone_id: d.milestoneId });
            const raised = await post('/v1/milestones/raise-dispute', A.token, { milestone_id: d.milestoneId, reason: 'Travail non conforme' });
            assert.equal(raised.status, 200, JSON.stringify(raised.body));
            const paymentRow = stack.db.rows(`SELECT * FROM public.payments WHERE milestone_id = '${d.milestoneId}'`)[0];
            const plan = computeSettlement(paymentRow, c.pct);
            assert.equal(plan.ok, true, JSON.stringify(plan));
            assert.equal(plan.fee_policy_version, c.version);
            assert.deepEqual({ refund: plan.refund_cents, transfer: plan.transfer_cents, retained: plan.retained_cents, commission: plan.commission_cents }, { refund: c.expect.refund, transfer: c.expect.transfer, retained: c.expect.retained, commission: c.expect.commission });
            assert.equal(plan.refund_cents + plan.transfer_cents + plan.retained_cents, Number(paymentRow.customer_total_cents), 'la somme redonne exactement le total payé');
            // La fonction SQL recalcule seule et refuse tout plan qui ne correspond pas à la politique du paiement.
            const decide = (p) => JSON.parse(stack.db.value(`SELECT public.lyann_dispute_settlement_decide('${raised.body.dispute_id}', '${A.user.id}', ${c.pct}, 'décision test', '${JSON.stringify(p)}'::jsonb)::text`));
            const wrong = decide({ total_cents: plan.total_cents, refund_cents: plan.refund_cents, transfer_cents: plan.transfer_cents + 100, retained_cents: plan.retained_cents - 100 });
            assert.equal(wrong.ok, false);
            assert.equal(wrong.code, 'PLAN_MISMATCH');
            const decided = decide({ total_cents: plan.total_cents, refund_cents: plan.refund_cents, transfer_cents: plan.transfer_cents, retained_cents: plan.retained_cents });
            assert.equal(decided.ok, true, JSON.stringify(decided));
            // Exécution du remboursement enregistré : le registre garde la retenue de la politique du paiement.
            const claim = JSON.parse(stack.db.value(`SELECT public.lyann_dispute_settlement_claim('${raised.body.dispute_id}', '${A.user.id}', 120)::text`));
            assert.equal(claim.ok, true, JSON.stringify(claim));
            const recorded = JSON.parse(stack.db.value(`SELECT public.lyann_dispute_settlement_record_refund('${raised.body.dispute_id}', '${claim.token}', 're_local_${c.version}_${c.pct}', ${plan.refund_cents})::text`));
            assert.equal(recorded.ok, true, JSON.stringify(recorded));
            const after = stack.db.rows(`SELECT provider_fee_reversed_cents FROM public.payments WHERE id = '${paymentRow.id}'`)[0];
            assert.equal(Number(after.provider_fee_reversed_cents), c.expect.reversed, `${c.version} ${c.pct}/${100 - c.pct} : retenue annulée`);
        }
        assert.equal(stack.db.value('SELECT public.lyann_active_fee_policy()'), 'v2_5_5');
    });

    await t.test('webhook rejoué ou tardif et double clic : un seul paiement, montant inchangé, tarif du devis', async () => {
        const d = await deal('Idempotence v2', ONE(180));
        const results = await Promise.all(Array.from({ length: 4 }, () => post('/v1/payments/create-milestone-intent', A.token, { milestone_id: d.milestoneId })));
        const ok = results.filter((r) => r.status === 200);
        assert.ok(ok.length >= 1);
        for (const r of ok) assert.equal(r.body.amounts.customer_total_cents, 18900);
        assert.equal(new Set(ok.map((r) => r.body.payment_intent_id)).size, 1);
        assert.equal(payments(d.milestoneId).length, 1);
        const intentId = ok[0].body.payment_intent_id;
        stub.pay(intentId);
        const hooks = await Promise.all([1, 2, 3].map(() => webhook(intentEvent('payment_intent.succeeded', intentId))));
        assert.deepEqual(hooks.map((h) => h.status), [200, 200, 200]);
        assert.deepEqual(state(d.milestoneId), { milestone: 'FUNDED', payments: ['SUCCEEDED/PENDING_VALIDATION'] });
        // Rouvrir un paiement déjà sécurisé est refusé et ne crée rien.
        const again = await post('/v1/payments/create-milestone-intent', A.token, { milestone_id: d.milestoneId });
        assert.equal(again.status, 400);
        assert.equal(milestone(d.milestoneId).status, 'FUNDED');
        expectRow(payments(d.milestoneId)[0], 180, 'v2_5_5');
    });

    await t.test('script de contrôle en lecture seule : tout est conforme sur la base locale (hors identifiants QA hébergés)', async () => {
        const script = fs.readFileSync(path.join(ROOT, 'scripts/qa/sql/fee-policy-check.sql'), 'utf8');
        assert.doesNotMatch(script.replace(/--.*$/gm, ''), /\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|TRUNCATE|GRANT)\b/i, 'lecture seule');
        const before = stack.db.value('SELECT count(*) FROM public.payments') + '/' + stack.db.value('SELECT count(*) FROM public.quotes');
        const out = stack.db.query(script).split('\n').filter(Boolean);
        const failed = out.filter((line) => /\|f$/.test(line) && !/QA/.test(line));
        assert.deepEqual(failed, [], 'contrôles en échec : ' + failed.join(' ; '));
        assert.ok(out.some((line) => /^montants conformes à la version\|t$/.test(line)), out.join('\n'));
        assert.equal(stack.db.value('SELECT count(*) FROM public.payments') + '/' + stack.db.value('SELECT count(*) FROM public.quotes'), before);
    });

    await t.test('retour arrière de l’activation : les nouveaux devis repassent en 3 % + 3 %, les devis 5 % + 5 % existants gardent leur tarif', async () => {
        const kept = await deal('Créé en v2 avant retour', ONE(100));
        assert.equal(quoteVersion(kept.quoteId), 'v2_5_5');
        sql(fs.readFileSync(path.join(ROOT, '110_fee_policy_activate_v2_5_5_rollback.sql'), 'utf8'));
        assert.equal(stack.db.value('SELECT public.lyann_active_fee_policy()'), 'v1_3_3');
        assert.equal(quoteVersion(kept.quoteId), 'v2_5_5', 'le devis déjà présenté à 5 % + 5 % garde son tarif');
        const paid = await pay(kept.milestoneId);
        assert.equal(paid.amounts.customer_total_cents, 10500);
        const next = await deal('Créé après retour', ONE(100));
        assert.equal(quoteVersion(next.quoteId), 'v1_3_3');
        // Le retour arrière complet de la migration est refusé tant que des lignes portent une autre politique.
        assert.throws(() => sql(fs.readFileSync(path.join(ROOT, '110_fee_policy_versioning_rollback.sql'), 'utf8')), /Retour arrière refusé|fee_policy_in_use/);
    });
});
