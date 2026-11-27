'use strict';

// Migrations 109 (notifications) et 110 (politique tarifaire versionnée) sur PostgreSQL 17 réel, avec le schéma réel de la
// nouvelle Production : application, ordre, idempotence, retours arrière, privilèges, RLS, clients anciens, cycle de vie 5 % + 5 %.
// Rien n'est appliqué à un projet hébergé. Ignoré si PostgreSQL 17 ou PostgREST sont absents.

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { findPgBin } = require('./helpers/pg-bin');
const { planRefund, SCENARIO } = require('../api/refund-plan');

const ROOT = path.join(__dirname, '..');
const sqlFile = (name) => fs.readFileSync(path.join(ROOT, name), 'utf8');
const POSTGREST = process.env.LYANN_POSTGREST_BIN || path.join(os.homedir(), '.lyann-qa', 'bin', 'postgrest');
const SKIP = !findPgBin() ? 'PostgreSQL 17 absent' : !fs.existsSync(POSTGREST) ? 'PostgREST absent (docs/QA_LOCAL_STACK.md)' : false;
const ONE = (amount) => [{ title: 'Prestation', description: 'Migrations', amount, percentage: 100 }];
const normalize = (text) => text.replace(/\s+/g, ' ').trim();

test('migrations 109 et 110 : application, ordre, idempotence, rollbacks, privilèges, RLS, cycle de vie (réel PostgreSQL)', { skip: SKIP, timeout: 900000 }, async (t) => {
    const { setupJourney } = require('../scripts/qa/lib/journey');
    const j = await setupJourney();
    t.after(() => j.stop());
    const { A, B, stub, stack, post, webhook, intentEvent, deal, connect, state, payments, milestone } = j;
    connect(B.user.id, true);
    const sql = (text) => stack.db.query(text);
    const value = (text) => stack.db.value(text);
    const apply = (name) => sql(sqlFile(name));

    const conversation = () => value(`SELECT c.id FROM public.conversations c
        JOIN public.conversation_participants p1 ON p1.conversation_id = c.id AND p1.user_id = '${A.user.id}'
        JOIN public.conversation_participants p2 ON p2.conversation_id = c.id AND p2.user_id = '${B.user.id}' LIMIT 1`);
    const newMessageCount = () => Number(value(`SELECT count(*) FROM public.notifications WHERE user_id = '${B.user.id}' AND type = 'NEW_MESSAGE'`));
    async function chat(content, metadata = {}) {
        const sent = await A.client.from('messages').insert({ conversation_id: conversation(), sender_id: A.user.id, content, message_type: 'text', metadata, client_message_id: crypto.randomUUID() });
        assert.equal(sent.error, null, sent.error && sent.error.message);
    }
    const definitions = () => value(`SELECT md5(string_agg(pg_get_functiondef(p.oid), '' ORDER BY p.proname)) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'public' AND p.proname IN ('lyann_notify_on_message', 'lyann_guard_payment_insert', 'lyann_insert_milestone_payment', 'lyann_dispute_settlement_decide', 'lyann_dispute_settlement_record_refund')`);
    const fixture = fs.readFileSync(path.join(ROOT, 'tests/fixtures/new-production/production-schema-load.sql'), 'utf8');

    await deal('Base migrations', ONE(25)); // crée la conversation Demandeur / Lyanneur

    await t.test('109 : le message « paiement sécurisé » ne crée plus de NEW_MESSAGE, un message humain en crée toujours un', async () => {
        const before = newMessageCount();
        await chat('Bonjour, une question');
        assert.equal(newMessageCount(), before + 1, 'message humain notifié');
        await chat('Votre paiement est sécurisé.', { kind: 'payment_secured_notice' });
        assert.equal(newMessageCount(), before + 1, 'marqueur : aucune notification en doublon');
        await chat('Les fonds sont sécurisés.', { kind: 'payout_ready' });
        assert.equal(newMessageCount(), before + 1, 'comportement existant conservé pour payout_ready');
    });

    await t.test('109 : idempotente, rollback fidèle au schéma d’origine, historique des notifications préservé', async () => {
        const historyBefore = stack.db.rows('SELECT id FROM public.notifications').map((r) => r.id);
        assert.ok(historyBefore.length > 0);
        const applied = definitions();
        apply('109_payment_secured_notice_skip.sql');
        apply('109_payment_secured_notice_skip.sql');
        assert.equal(definitions(), applied, 'rejouable sans effet');
        apply('109_payment_secured_notice_skip_rollback.sql');
        // La fonction restaurée est celle du schéma de la nouvelle Production (avant 109) : même corps, à l'espacement près.
        const bodyOf = (text, from) => {
            const start = text.indexOf(from);
            const open = text.indexOf('AS $', start);
            const tag = text.slice(open + 3, text.indexOf('$', open + 4) + 1);
            const bodyStart = open + 3 + tag.length;
            return normalize(text.slice(bodyStart, text.indexOf(tag, bodyStart)));
        };
        assert.equal(bodyOf(sqlFile('109_payment_secured_notice_skip_rollback.sql'), 'CREATE OR REPLACE FUNCTION public.lyann_notify_on_message()'),
            bodyOf(fixture, 'CREATE FUNCTION public.lyann_notify_on_message()'), 'rollback = corps d’origine');
        assert.equal(value("SELECT md5(btrim(regexp_replace(prosrc, '\\s+', ' ', 'g'))) FROM pg_proc WHERE oid = 'public.lyann_notify_on_message()'::regprocedure"),
            crypto.createHash('md5').update(bodyOf(fixture, 'CREATE FUNCTION public.lyann_notify_on_message()')).digest('hex'), 'la base locale porte bien le corps d’origine après rollback');
        const before = newMessageCount();
        await chat('Votre paiement est sécurisé (ancien comportement).', { kind: 'payment_secured_notice' });
        assert.equal(newMessageCount(), before + 1, 'après rollback : ancien comportement (notification émise)');
        apply('109_payment_secured_notice_skip.sql');
        const afterReapply = newMessageCount();
        await chat('Votre paiement est sécurisé (de nouveau).', { kind: 'payment_secured_notice' });
        assert.equal(newMessageCount(), afterReapply, 'réapplication : plus de doublon');
        assert.equal(definitions(), applied);
        // Aucune notification existante supprimée ni modifiée par l'aller-retour : tous les identifiants d'avant sont là.
        const still = stack.db.rows('SELECT id FROM public.notifications').map((r) => r.id);
        for (const id of historyBefore) assert.ok(still.includes(id), `notification ${id} conservée`);
    });

    await t.test('privilèges : fonctions sensibles fermées aux clients, chemins de recherche épinglés', async () => {
        const can = (role, fn) => value(`SELECT has_function_privilege('${role}', '${fn}', 'EXECUTE')`) === 't';
        for (const role of ['anon', 'authenticated']) {
            assert.equal(can(role, 'public.lyann_notify_on_message()'), false, `${role} : notify`);
            assert.equal(can(role, 'public.lyann_fee_pricing(bigint, text)'), false, `${role} : lyann_fee_pricing`);
            assert.equal(can(role, 'public.lyann_fee_provider_percent(text)'), false, `${role} : lyann_fee_provider_percent`);
            assert.equal(can(role, 'public.create_milestone_payment_secure(uuid)'), false, `${role} : ancienne RPC de paiement`);
            assert.equal(can(role, 'public.lyann_insert_milestone_payment(uuid, jsonb)'), false, `${role} : insertion de paiement`);
        }
        assert.equal(can('anon', 'public.lyann_active_fee_policy()'), false, 'anon ne lit pas la politique active');
        assert.equal(can('authenticated', 'public.lyann_active_fee_policy()'), true, 'un membre connecté peut afficher la commission à venir');
        assert.equal(can('service_role', 'public.lyann_fee_pricing(bigint, text)'), true);
        const unpinned = stack.db.rows(`SELECT proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname = 'public' AND p.prosecdef AND p.proname IN ('lyann_notify_on_message','lyann_fee_pricing','lyann_fee_provider_percent','lyann_active_fee_policy','lyann_quote_fee_policy_on_insert','lyann_guard_payment_insert','lyann_insert_milestone_payment','lyann_dispute_settlement_decide','lyann_dispute_settlement_record_refund')
              AND NOT EXISTS (SELECT 1 FROM unnest(coalesce(p.proconfig, '{}')) c WHERE c LIKE 'search_path=%')`);
        assert.deepEqual(unpinned, [], 'chemin de recherche épinglé sur toutes les fonctions SECURITY DEFINER touchées');
    });

    await t.test('RLS : tables de politiques sous RLS sans accès client, colonnes de version non modifiables par un client', async () => {
        for (const table of ['fee_policies', 'fee_policy_settings']) {
            assert.equal(value(`SELECT relrowsecurity FROM pg_class WHERE oid = 'public.${table}'::regclass`), 't', `${table} : RLS activée`);
            for (const role of ['anon', 'authenticated']) {
                for (const privilege of ['SELECT', 'INSERT', 'UPDATE', 'DELETE']) {
                    assert.equal(value(`SELECT has_table_privilege('${role}', 'public.${table}', '${privilege}')`), 'f', `${role} ${privilege} ${table}`);
                }
            }
        }
        const read = await A.client.from('fee_policies').select('*');
        assert.ok(read.error || (read.data || []).length === 0);
        const write = await A.client.from('fee_policy_settings').update({ active_version: 'v2_5_5' }).eq('id', true);
        assert.ok(write.error || (write.data || []).length === 0);
        assert.equal(value('SELECT active_version FROM public.fee_policy_settings'), 'v1_3_3', 'un client ne change pas la version active');
        // Un client ne réécrit pas la version d'un devis qu'il possède, ni celle d'un paiement.
        const q = value("SELECT id FROM public.quotes LIMIT 1");
        const attempt = await B.client.from('quotes').update({ fee_policy_version: 'v2_5_5' }).eq('id', q).select('id');
        assert.ok(attempt.error || (attempt.data || []).length === 0, 'mise à jour client de fee_policy_version refusée');
        assert.equal(value(`SELECT fee_policy_version FROM public.quotes WHERE id = '${q}'`), 'v1_3_3');
        // Les policies RLS de payments / quotes ne sont pas élargies par la 110 (aucune nouvelle policy).
        assert.equal(value("SELECT count(*) FROM pg_policies WHERE tablename IN ('fee_policies','fee_policy_settings')"), '0');
    });

    await t.test('ordre d’exécution : 109→110 ou 110→109 donnent exactement les mêmes définitions ; retours arrière enchaînés', async () => {
        const reference = definitions();
        // Retour arrière complet, dans l'ordre inverse.
        apply('110_fee_policy_versioning_rollback.sql');
        apply('109_payment_secured_notice_skip_rollback.sql');
        assert.equal(value("SELECT count(*) FROM information_schema.columns WHERE table_name IN ('quotes','payments') AND column_name = 'fee_policy_version'"), '0');
        const origin = definitions();
        assert.notEqual(origin, reference);
        // Ordre 110 puis 109.
        apply('110_fee_policy_versioning.sql');
        apply('109_payment_secured_notice_skip.sql');
        const first = definitions();
        // Retour, puis ordre 109 puis 110.
        apply('110_fee_policy_versioning_rollback.sql');
        apply('109_payment_secured_notice_skip_rollback.sql');
        assert.equal(definitions(), origin, 'le retour arrière redonne exactement l’état d’origine');
        apply('109_payment_secured_notice_skip.sql');
        apply('110_fee_policy_versioning.sql');
        assert.equal(definitions(), first, 'l’ordre n’a pas d’importance');
        assert.equal(first, reference);
        // Les paiements créés après un aller-retour de migration restent corrects.
        const d = await deal('Après aller-retour', ONE(180));
        const i = await post('/v1/payments/create-milestone-intent', A.token, { milestone_id: d.milestoneId });
        assert.equal(i.status, 200, JSON.stringify(i.body));
        assert.equal(i.body.amounts.customer_total_cents, 18540);
        assert.equal(i.body.amounts.fee_policy_version, 'v1_3_3');
    });

    // ───────────────────────── Cycle de vie après activation ─────────────────────────
    async function fund(label, amount) {
        const d = await deal(label, ONE(amount));
        const i = await post('/v1/payments/create-milestone-intent', A.token, { milestone_id: d.milestoneId });
        assert.equal(i.status, 200, JSON.stringify(i.body));
        assert.equal(stub.pay(i.body.payment_intent_id).body.status, 'succeeded');
        assert.equal((await webhook(intentEvent('payment_intent.succeeded', i.body.payment_intent_id))).status, 200);
        return { d, intent: i.body, chargeId: stub.intent(i.body.payment_intent_id).latest_charge };
    }
    const quoteVersion = (quoteId) => value(`SELECT fee_policy_version FROM public.quotes WHERE id = '${quoteId}'`);

    await t.test('gardes d’ordre : 109 et 110 refusent de remplacer une fonction qui a dérivé du schéma attendu, sans rien changer', async () => {
        const reference = definitions();
        apply('110_fee_policy_versioning_rollback.sql');
        apply('109_payment_secured_notice_skip_rollback.sql');
        try {
            sql('ALTER FUNCTION public.lyann_guard_payment_insert() COST 77');
            assert.throws(() => apply('110_fee_policy_versioning.sql'), /110 refusée/);
            assert.equal(value("SELECT to_regclass('public.fee_policies') IS NULL"), 't', '110 refusée : aucune table créée');
            sql('ALTER FUNCTION public.lyann_guard_payment_insert() COST 100');
            sql('ALTER FUNCTION public.lyann_notify_on_message() COST 77');
            assert.throws(() => apply('109_payment_secured_notice_skip.sql'), /109 refusée/);
            sql('ALTER FUNCTION public.lyann_notify_on_message() COST 100');
        } finally {
            sql('ALTER FUNCTION public.lyann_guard_payment_insert() COST 100');
            sql('ALTER FUNCTION public.lyann_notify_on_message() COST 100');
        }
        apply('109_payment_secured_notice_skip.sql');
        apply('110_fee_policy_versioning.sql');
        assert.equal(definitions(), reference, 'retour exact à l’état avant essai');
    });

    await t.test('activation puis cycle de vie 5 % + 5 % : notifications, remboursement détecté, annulation, plans de remboursement', async () => {
        const legacy = await fund('Historique avant activation', 180); // payé en v1_3_3
        apply('110_fee_policy_activate_v2_5_5.sql');
        const f = await fund('Nouveau après activation', 180);
        assert.equal(quoteVersion(legacy.d.quoteId), 'v1_3_3');
        assert.equal(quoteVersion(f.d.quoteId), 'v2_5_5');

        // Notifications : montants réels de chaque politique.
        const notes = (milestoneId) => stack.db.rows(`SELECT user_id, type, body FROM public.notifications WHERE type = 'MISSION_PAYMENT_SECURED' AND body LIKE '%' ORDER BY created_at`)
            .filter((n) => n.body);
        const secured = notes();
        assert.ok(secured.some((n) => /185,40 €/.test(n.body)), 'paiement historique : 185,40 €');
        assert.ok(secured.some((n) => /189,00 €/.test(n.body)), 'nouveau paiement : 189,00 €');
        assert.ok(secured.some((n) => /174,60 €/.test(n.body)), 'net Lyanneur historique : 174,60 €');
        assert.ok(secured.some((n) => /171,00 €/.test(n.body)), 'net Lyanneur nouveau : 171,00 €');

        // Versement : au net de SA politique.
        assert.equal((await post('/v1/milestones/start-work', B.token, { milestone_id: f.d.milestoneId })).status, 200);
        assert.equal((await post('/v1/milestones/submit-completion', B.token, { milestone_id: f.d.milestoneId })).status, 200);
        const released = await post('/v1/milestones/release-payment', A.token, { milestone_id: f.d.milestoneId, validation_comment: 'Conforme' });
        assert.equal(released.status, 200, JSON.stringify(released.body));
        const transfer = [...stub.state.transfers.values()].find((x) => x.metadata.milestone_id === f.d.milestoneId);
        assert.equal(transfer.amount, 17100);
        assert.equal((await post('/v1/milestones/start-work', B.token, { milestone_id: legacy.d.milestoneId })).status, 200);
        assert.equal((await post('/v1/milestones/submit-completion', B.token, { milestone_id: legacy.d.milestoneId })).status, 200);
        assert.equal((await post('/v1/milestones/release-payment', A.token, { milestone_id: legacy.d.milestoneId })).status, 200);
        assert.equal([...stub.state.transfers.values()].find((x) => x.metadata.milestone_id === legacy.d.milestoneId).amount, 17460);
        const releaseNotes = stack.db.rows("SELECT body FROM public.notifications WHERE type = 'MISSION_FUNDS_RELEASED' OR body ILIKE '%libér%'").map((n) => n.body).join('\n');
        assert.match(releaseNotes, /171,00 €/);
        assert.match(releaseNotes, /174,60 €/);

        // Remboursement fait chez Stripe (total et partiel) sur un paiement 5 % : détecté, jamais réécrit.
        for (const [label, amount] of [['total', undefined], ['partiel', 1000]]) {
            const g = await fund('Remboursement ' + label, 180);
            stub.refundOutsideApp(g.chargeId, amount);
            assert.equal((await webhook(stub.event('charge.refunded', stub.chargeView(g.chargeId)))).status, 200);
            const row = payments(g.d.milestoneId)[0];
            assert.equal(row.customer_total_cents, 18900, 'montants du paiement non réécrits');
            assert.deepEqual(state(g.d.milestoneId), { milestone: 'FUNDED', payments: ['SUCCEEDED/PENDING_VALIDATION'] });
            const findings = stack.db.rows(`SELECT metadata FROM public.admin_audit_events WHERE action ILIKE '%refund%' AND target_id = '${row.id}'`);
            assert.equal(findings.length, 1, 'une constatation, rejeu compris');
            assert.equal(findings[0].metadata.amount_refunded_cents, amount === undefined ? 18900 : amount);
        }

        // Règles de remboursement inchangées : exécution fermée, aucun appel Stripe.
        const h = await fund('Verrou remboursement v2', 180);
        const refundsBefore = stub.callsTo('POST', '/v1/refunds').length;
        const locked = await post('/v1/payments/refund-untransferred', A.token, { milestone_id: h.d.milestoneId });
        assert.equal(locked.status, 409);
        assert.equal(locked.body.code, 'EXECUTION_DISABLED');
        assert.equal(stub.callsTo('POST', '/v1/refunds').length, refundsBefore);

        // Annulation d'une mission payée en 5 % : même chemin qu'avant (aucun argent rendu automatiquement).
        const early = await post('/v1/milestones/request-cancel', A.token, { milestone_id: h.d.milestoneId, reason: 'Changement' });
        assert.equal(early.status, 409);
        assert.equal(early.body.code, 'BUSINESS_POLICY_REQUIRED');

        // Plans de remboursement (calcul pur, lecture seule) : valeurs enregistrées du paiement, pour les deux politiques.
        const v2 = stack.db.rows(`SELECT * FROM public.payments WHERE milestone_id = '${h.d.milestoneId}'`)[0];
        const v1 = stack.db.rows(`SELECT * FROM public.payments WHERE milestone_id = '${legacy.d.milestoneId}'`)[0];
        const full = planRefund({ payment: { ...v2, transfer_status: 'PENDING_VALIDATION', stripe_transfer_id: null }, scenario: SCENARIO.BEFORE_START, started: false, legitimate: true });
        assert.equal(full.ok, true, JSON.stringify(full));
        assert.equal(full.refund_cents, 18900, 'avant démarrage : remboursement intégral, frais de protection compris');
        assert.equal(full.fee_refund_cents, 900);
        const historic = planRefund({ payment: { ...v1, payment_status: 'SUCCEEDED', transfer_status: 'PENDING_VALIDATION', stripe_transfer_id: null }, scenario: SCENARIO.BEFORE_START, started: false, legitimate: true });
        assert.equal(historic.refund_cents, 18540, 'paiement historique : remboursement d’origine');
        assert.equal(historic.fee_refund_cents, 540);
        // Un transfert déjà parti n'est jamais remboursé depuis ce plan (inversion = opération distincte autorisée).
        assert.equal(planRefund({ payment: v1, scenario: SCENARIO.BEFORE_START, started: false, legitimate: true }).code, 'TRANSFER_EXISTS_NEEDS_REVERSAL');
        // Répartition partielle explicite 70/30 en v2 : somme exacte exigée.
        const split = planRefund({
            payment: { ...v2, transfer_status: 'PENDING_VALIDATION', stripe_transfer_id: null }, scenario: SCENARIO.PARTIAL_EXPLICIT,
            split: { refund_cents: 5400, release_cents: 11970, retained_cents: 1530, fee_refund_cents: 0, decision_ref: 'litige-test' }
        });
        assert.equal(split.ok, true, JSON.stringify(split));
        assert.equal(planRefund({
            payment: { ...v2, transfer_status: 'PENDING_VALIDATION', stripe_transfer_id: null }, scenario: SCENARIO.PARTIAL_EXPLICIT,
            split: { refund_cents: 5400, release_cents: 12222, retained_cents: 918, fee_refund_cents: 0, decision_ref: 'litige-test' }
        }).code, 'SPLIT_DOES_NOT_ADD_UP', 'un plan calculé en 3 % ne passe pas sur un paiement 5 % : la somme ne retombe pas sur le total payé');
        assert.equal(planRefund({ payment: v2, scenario: 'inconnu' }).code, 'SCENARIO_UNKNOWN');
        assert.equal(milestone(h.d.milestoneId).status, 'FUNDED');
    });
});
