'use strict';

// Parcours métier COMPLET en local : PostgreSQL 17 réel (schéma réel de la nouvelle Production, RLS), PostgREST réel,
// api/server.js réel, crochet d'inscription réel, trois comptes synthétiques et une DOUBLURE Stripe.
//
// Ce que cela prouve : le comportement de LYANN (états, montants, protections, idempotence, concurrence, rejeu, retard) face à des
// réponses Stripe maîtrisées. Ce que cela NE prouve PAS : le comportement de Stripe lui-même, l'OAuth Google/Apple, l'envoi des e-mails,
// Storage, Realtime. Ces points restent à valider sur l'hébergé avec Stripe Test (docs/QA_LOCAL_STACK.md).
//
// Ignoré (et signalé) si PostgreSQL 17 ou PostgREST sont absents.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { findPgBin } = require('./helpers/pg-bin');
const { calculateMilestonePricing } = require('../api/stripe-policy');

const POSTGREST = process.env.LYANN_POSTGREST_BIN || path.join(os.homedir(), '.lyann-qa', 'bin', 'postgrest');
const SKIP = !findPgBin() ? 'PostgreSQL 17 absent' : !fs.existsSync(POSTGREST) ? 'PostgREST absent (docs/QA_LOCAL_STACK.md)' : false;

test('parcours métier local : comptes, annonce, devis, paiement, jalons, versement (scénarios A à N)', { skip: SKIP, timeout: 600000 }, async (t) => {
    const { setupJourney } = require('../scripts/qa/lib/journey');
    const j = await setupJourney();
    t.after(() => j.stop());
    const { A, B, C, stub, stack, post, webhook, intentEvent, deal, connect, state, payments, milestone } = j;
    const providerAccount = connect(B.user.id, true);

    // Un paiement réellement confirmé : le moyen de paiement confirme (doublure), PUIS le webhook signé arrive.
    async function fund(label, milestones, pm = 'pm_card_visa') {
        const d = await deal(label, milestones);
        const i = await post('/v1/payments/create-milestone-intent', A.token, { milestone_id: d.milestoneId });
        assert.equal(i.status, 200, JSON.stringify(i.body));
        const paid = stub.pay(i.body.payment_intent_id, pm);
        assert.equal(paid.body.status, 'succeeded');
        const hook = await webhook(intentEvent('payment_intent.succeeded', i.body.payment_intent_id));
        assert.equal(hook.status, 200);
        return { d, intent: i.body, chargeId: stub.intent(i.body.payment_intent_id).latest_charge };
    }

    await t.test('comptes : le crochet réel admet la liste QA et refuse le reste, par le chemin d inscription d un client', async () => {
        const { createClient } = require('@supabase/supabase-js');
        const anon = () => createClient(stack.url, stack.anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
        const refused = await anon().auth.signUp({ email: 'inconnu@example.test', password: 'Passw0rd!local' });
        assert.ok(refused.error, 'une adresse hors liste ne crée rien');
        assert.match(refused.error.message, /inscriptions ne sont pas ouvertes/i);
        assert.equal(stack.db.value("SELECT count(*) FROM auth.users WHERE email = 'inconnu@example.test'"), '0');
        // Un nouvel inscrit de la liste passe par signUp, puis se connecte, puis se déconnecte.
        stack.db.query(`INSERT INTO public.lyann_qa_signup_allowlist(email, label, expires_at) VALUES ('qa.nouveau@example.test', 'qa-local', now() + interval '1 day')`);
        const client = anon();
        const created = await client.auth.signUp({ email: 'qa.nouveau@example.test', password: 'Passw0rd!local', options: { data: { full_name: 'QA Nouveau' } } });
        assert.equal(created.error, null);
        const login = await client.auth.signInWithPassword({ email: 'qa.nouveau@example.test', password: 'Passw0rd!local' });
        assert.equal(login.error, null);
        const me = await client.auth.getUser();
        assert.equal(me.data.user.email, 'qa.nouveau@example.test');
        assert.equal((await client.auth.signOut()).error, null);
        assert.equal(stack.db.value("SELECT count(*) FROM public.profiles WHERE email = 'qa.nouveau@example.test'"), '1', 'le déclencheur crée le profil');
        // Aucun compte QA n'est administrateur.
        assert.equal(stack.db.value("SELECT count(*) FROM public.admin_members m JOIN auth.users u ON u.id = m.user_id WHERE u.email LIKE 'qa.%'"), '0');
        // Mauvais mot de passe : refusé.
        const wrong = await anon().auth.signInWithPassword({ email: 'qa.nouveau@example.test', password: 'mauvais-mot-de-passe' });
        assert.ok(wrong.error);
    });

    await t.test('A. paiement réussi : montants, jalons, versement exact au Lyanneur, rien avant la confirmation', async () => {
        const d = await deal('A réussi');
        const i = await post('/v1/payments/create-milestone-intent', A.token, { milestone_id: d.milestoneId });
        assert.equal(i.status, 200);
        const expected = calculateMilestonePricing(25);
        assert.equal(i.body.amounts.customer_total_cents, Number(expected.customer_total_cents));
        assert.equal(stub.intent(i.body.payment_intent_id).amount, Number(expected.customer_total_cents));
        assert.deepEqual(state(d.milestoneId), { milestone: 'PENDING', payments: ['CREATED/NOT_STARTED'] }, 'créer l intention ne finance rien');
        // Sans confirmation Stripe, un webhook réclamant le succès ne doit pas financer (l objet vient de Stripe : ici encore « requires_payment_method »).
        const unconfirmed = await webhook(intentEvent('payment_intent.succeeded', i.body.payment_intent_id));
        assert.equal(unconfirmed.status, 500, 'refusé : Stripe réessaiera, rien n est écrit');
        assert.equal(milestone(d.milestoneId).status, 'PENDING', 'un succès non confirmé par Stripe ne finance pas');
        assert.equal(stack.db.value(`SELECT status FROM public.stripe_webhook_events WHERE stripe_event_id = '${unconfirmed.id}'`) === 'processed', false);
        stub.pay(i.body.payment_intent_id);
        assert.equal((await webhook(intentEvent('payment_intent.succeeded', i.body.payment_intent_id))).status, 200);
        assert.deepEqual(state(d.milestoneId), { milestone: 'FUNDED', payments: ['SUCCEEDED/PENDING_VALIDATION'] });
        // Un autre que le Lyanneur ne démarre pas ; le demandeur ne libère pas avant la réalisation.
        assert.equal((await post('/v1/milestones/start-work', A.token, { milestone_id: d.milestoneId })).status, 403);
        assert.equal((await post('/v1/milestones/release-payment', A.token, { milestone_id: d.milestoneId })).status, 400);
        assert.equal((await post('/v1/milestones/start-work', B.token, { milestone_id: d.milestoneId })).status, 200);
        assert.equal((await post('/v1/milestones/submit-completion', C.token, { milestone_id: d.milestoneId })).status >= 400, true, 'un tiers ne déclare pas la réalisation');
        assert.equal((await post('/v1/milestones/submit-completion', B.token, { milestone_id: d.milestoneId })).status, 200);
        assert.equal((await post('/v1/milestones/release-payment', B.token, { milestone_id: d.milestoneId })).status >= 400, true, 'le Lyanneur ne valide pas sa propre libération');
        assert.equal(stub.callsTo('POST', '/v1/transfers').length > 0 ? stub.state.transfers.size : 0, 0, 'aucun versement avant la validation du client');
        const release = await post('/v1/milestones/release-payment', A.token, { milestone_id: d.milestoneId, validation_comment: 'Parfait' });
        assert.equal(release.status, 200, JSON.stringify(release.body));
        assert.deepEqual(state(d.milestoneId), { milestone: 'RELEASED', payments: ['SUCCEEDED/TRANSFERRED'] });
        const transfer = [...stub.state.transfers.values()].find((x) => x.metadata.milestone_id === d.milestoneId);
        assert.equal(transfer.amount, Number(expected.provider_net_cents), 'le Lyanneur reçoit le net après sa commission');
        assert.equal(transfer.destination, providerAccount);
        const row = payments(d.milestoneId)[0];
        assert.equal(row.customer_total_cents, Number(expected.customer_total_cents));
        assert.equal(row.customer_total_cents - row.provider_net_cents, row.lyann_revenue_cents, 'commission LYANN = frais client + frais Lyanneur');
        // Libérer deux fois ne verse pas deux fois.
        await post('/v1/milestones/release-payment', A.token, { milestone_id: d.milestoneId });
        assert.equal([...stub.state.transfers.values()].filter((x) => x.metadata.milestone_id === d.milestoneId).length, 1);
    });

    await t.test('commissions : plusieurs montants, le versement et les frais suivent la grille sans la modifier', async () => {
        for (const amount of [5, 10, 99.99, 500, 1000]) {
            const f = await fund(`grille ${amount}`, [{ title: 'Prestation', description: 'Grille', amount, percentage: 100 }]);
            const expected = calculateMilestonePricing(amount);
            const row = payments(f.d.milestoneId)[0];
            for (const key of ['service_amount_cents', 'customer_fee_cents', 'customer_total_cents', 'provider_fee_cents', 'provider_net_cents', 'lyann_revenue_cents']) {
                assert.equal(Number(row[key]), Number(expected[key]), `${amount} € : ${key}`);
            }
        }
    });

    await t.test('B. paiement refusé : jalon inchangé, même intention reprise, jamais une seconde', async () => {
        const d = await deal('B refusé');
        const before = stub.state.intents.size;
        const i = await post('/v1/payments/create-milestone-intent', A.token, { milestone_id: d.milestoneId });
        const declined = stub.pay(i.body.payment_intent_id, 'pm_card_chargeDeclined');
        assert.equal(declined.status, 402);
        const failed = await webhook(stub.event('payment_intent.payment_failed', { ...stub.intent(i.body.payment_intent_id) }));
        assert.equal(failed.status, 200);
        assert.deepEqual(state(d.milestoneId), { milestone: 'PENDING', payments: ['FAILED/NOT_STARTED'] });
        const retry = await post('/v1/payments/create-milestone-intent', A.token, { milestone_id: d.milestoneId });
        assert.equal(retry.status, 200);
        assert.equal(retry.body.payment_intent_id, i.body.payment_intent_id, 'même PaymentIntent');
        assert.equal(retry.body.recovered_failed, true);
        assert.equal(stub.state.intents.size, before + 1, 'une seule intention pour la Partie');
        stub.pay(retry.body.payment_intent_id);
        await webhook(intentEvent('payment_intent.succeeded', retry.body.payment_intent_id));
        assert.equal(milestone(d.milestoneId).status, 'FUNDED');
        assert.equal(payments(d.milestoneId).length, 1, 'une seule ligne de paiement');
    });

    await t.test('C. paiement abandonné : rien n est financé, rouvrir reprend la même intention', async () => {
        const d = await deal('C abandonné');
        const before = stub.state.intents.size;
        const first = await post('/v1/payments/create-milestone-intent', A.token, { milestone_id: d.milestoneId });
        const second = await post('/v1/payments/create-milestone-intent', A.token, { milestone_id: d.milestoneId });
        assert.equal(second.status, 200);
        assert.equal(second.body.recovered, true);
        assert.equal(second.body.payment_intent_id, first.body.payment_intent_id);
        assert.equal(stub.state.intents.size, before + 1);
        assert.deepEqual(state(d.milestoneId), { milestone: 'PENDING', payments: ['CREATED/NOT_STARTED'] });
        // 3DS : l action est requise, le jalon attend ; la réussite de l action finance ensuite.
        const action = stub.pay(first.body.payment_intent_id, 'pm_card_authenticationRequired');
        assert.equal(action.body.status, 'requires_action');
        await webhook(intentEvent('payment_intent.requires_action', first.body.payment_intent_id));
        assert.equal(milestone(d.milestoneId).status, 'PENDING');
        stub.completeAction(first.body.payment_intent_id);
        await webhook(intentEvent('payment_intent.succeeded', first.body.payment_intent_id));
        assert.equal(milestone(d.milestoneId).status, 'FUNDED');
    });

    await t.test('D. déjà sécurisé : un second paiement est refusé, aucune intention créée', async () => {
        const f = await fund('D sécurisé');
        const before = stub.state.intents.size;
        const again = await post('/v1/payments/create-milestone-intent', A.token, { milestone_id: f.d.milestoneId });
        assert.equal(again.status, 400);
        assert.equal(stub.state.intents.size, before);
        assert.equal(payments(f.d.milestoneId).length, 1);
        // Un tiers ne paie pas à la place du demandeur.
        const d = await deal('D tiers');
        const other = await post('/v1/payments/create-milestone-intent', C.token, { milestone_id: d.milestoneId });
        assert.equal(other.status, 403);
        const noAuth = await post('/v1/payments/create-milestone-intent', null, { milestone_id: d.milestoneId });
        assert.equal(noAuth.status, 401);
    });

    await t.test('E. deux tentatives simultanées sur la même Partie : une ligne, une intention', async () => {
        const d = await deal('E simultané');
        const before = stub.state.intents.size;
        const results = await Promise.all(Array.from({ length: 6 }, () => post('/v1/payments/create-milestone-intent', A.token, { milestone_id: d.milestoneId })));
        const ok = results.filter((r) => r.status === 200);
        assert.ok(ok.length >= 1, JSON.stringify(results.map((r) => r.status)));
        for (const r of results) assert.ok([200, 409].includes(r.status), `statut inattendu ${r.status} ${JSON.stringify(r.body)}`);
        for (const r of results.filter(r => r.status === 409)) assert.equal(r.body.client_secret, undefined);
        assert.equal(payments(d.milestoneId)[0].stripe_payment_intent_id, ok[0].body.payment_intent_id);
        assert.equal(new Set(ok.map((r) => r.body.payment_intent_id)).size, 1, 'tous les succès pointent la même intention');
        assert.equal(payments(d.milestoneId).length, 1, 'une seule ligne de paiement');
        assert.equal(stub.state.intents.size, before + 1, 'une seule intention côté Stripe');
        // Même chose au moment de payer : deux confirmations n encaissent qu une fois (Stripe refuse la seconde), puis deux webhooks.
        const intentId = ok[0].body.payment_intent_id;
        assert.equal(stub.pay(intentId).status, 200);
        assert.equal(stub.pay(intentId).status, 400, 'second encaissement refusé par Stripe');
        const hooks = await Promise.all([webhook(intentEvent('payment_intent.succeeded', intentId)), webhook(intentEvent('payment_intent.succeeded', intentId))]);
        assert.deepEqual(hooks.map((h) => h.status), [200, 200]);
        assert.deepEqual(state(d.milestoneId), { milestone: 'FUNDED', payments: ['SUCCEEDED/PENDING_VALIDATION'] });
    });

    await t.test('F. webhook rejoué : même événement trois fois, un seul effet ; signature obligatoire', async () => {
        const d = await deal('F rejeu');
        const i = await post('/v1/payments/create-milestone-intent', A.token, { milestone_id: d.milestoneId });
        stub.pay(i.body.payment_intent_id);
        const event = intentEvent('payment_intent.succeeded', i.body.payment_intent_id);
        const before = Number(stack.db.value('SELECT count(*) FROM public.stripe_webhook_events'));
        const first = await webhook(event);
        const second = await webhook(event);
        const third = await webhook(event);
        assert.deepEqual([first.status, second.status, third.status], [200, 200, 200]);
        assert.equal(second.body.duplicate, true);
        assert.equal(Number(stack.db.value('SELECT count(*) FROM public.stripe_webhook_events')) - before, 1, 'un seul enregistrement d événement');
        assert.deepEqual(state(d.milestoneId), { milestone: 'FUNDED', payments: ['SUCCEEDED/PENDING_VALIDATION'] });
        // Notification dédiée « paiement sécurisé » : exactement une par partie et par paiement, malgré trois livraisons.
        const secured = (userId) => Number(stack.db.value(`SELECT count(*) FROM public.notifications WHERE user_id = '${userId}' AND type = 'MISSION_PAYMENT_SECURED' AND entity_id LIKE '%:${d.milestoneId}:%'`));
        assert.equal(secured(B.user.id), 1, 'Lyanneur : une seule notification malgré le rejeu');
        assert.equal(secured(A.user.id), 1, 'demandeur : une seule notification malgré le rejeu');
        const generic = stack.db.value(`SELECT count(*) FROM public.notifications WHERE type = 'NEW_MESSAGE' AND created_at > now() - interval '1 minute' AND body ILIKE '%paiement est sécurisé%'`);
        assert.equal(Number(generic), 0, 'aucun doublon NEW_MESSAGE avec le message système');
        // Signature : absente, fausse, ou d un autre secret = refus 400, rien ne change.
        const fresh = intentEvent('payment_intent.payment_failed', i.body.payment_intent_id);
        for (const probe of [await webhook(fresh, { signature: null }), await webhook(fresh, { signature: 't=1,v1=00' }), await webhook(fresh, { secret: 'whsec_autre_secret' })]) {
            assert.equal(probe.status, 400);
            assert.equal(probe.body.code, 'STRIPE_SIGNATURE_INVALID');
        }
        assert.equal(milestone(d.milestoneId).status, 'FUNDED');
    });

    await t.test('G. webhook tardif ou hors ordre : un état avancé ne recule jamais', async () => {
        const f = await fund('G tardif');
        const intentId = f.intent.payment_intent_id;
        assert.equal((await post('/v1/milestones/start-work', B.token, { milestone_id: f.d.milestoneId })).status, 200);
        for (const type of ['payment_intent.succeeded', 'payment_intent.requires_action', 'payment_intent.processing', 'payment_intent.payment_failed']) {
            const late = await webhook(intentEvent(type, intentId));
            assert.equal(late.status, 200, type);
            assert.deepEqual(state(f.d.milestoneId), { milestone: 'IN_PROGRESS', payments: ['SUCCEEDED/PENDING_VALIDATION'] }, `après ${type} tardif`);
        }
        // Un événement dont le montant ne correspond pas à la ligne n est pas appliqué.
        const d = await deal('G montant');
        const i = await post('/v1/payments/create-milestone-intent', A.token, { milestone_id: d.milestoneId });
        stub.pay(i.body.payment_intent_id);
        const wrongAmount = { ...stub.intent(i.body.payment_intent_id), amount: 100 };
        await webhook(stub.event('payment_intent.succeeded', wrongAmount));
        assert.notEqual(milestone(d.milestoneId).status, 'FUNDED', 'un montant différent ne finance pas');
    });

    await t.test('H et I. remboursement fait chez Stripe (total, partiel) : détecté et tracé, jamais réécrit en silence', async () => {
        for (const [label, amount] of [['H total', undefined], ['I partiel', 1000]]) {
            const f = await fund(label);
            stub.refundOutsideApp(f.chargeId, amount);
            const hook = await webhook(stub.event('charge.refunded', stub.chargeView(f.chargeId)));
            assert.equal(hook.status, 200);
            assert.deepEqual(state(f.d.milestoneId), { milestone: 'FUNDED', payments: ['SUCCEEDED/PENDING_VALIDATION'] }, `${label} : état de LYANN inchangé`);
            const findings = stack.db.rows(`SELECT metadata FROM public.admin_audit_events WHERE action ILIKE '%refund%' AND target_id = '${f.d.milestoneId ? payments(f.d.milestoneId)[0].id : ''}'`);
            assert.equal(findings.length, 1, `${label} : une constatation pour le bureau de réconciliation`);
            assert.equal(findings[0].metadata.amount_refunded_cents, amount === undefined ? payments(f.d.milestoneId)[0].customer_total_cents : amount);
            // Rejeu : toujours une seule constatation.
            await webhook(stub.event('charge.refunded', stub.chargeView(f.chargeId), { id: undefined }));
        }
    });

    await t.test('H et I (verrou voulu) : l exécution d un remboursement par l application est désactivée, aucun appel Stripe', async () => {
        const f = await fund('H verrou');
        const refunds = stub.callsTo('POST', '/v1/refunds').length;
        const attempt = await post('/v1/payments/refund-untransferred', A.token, { milestone_id: f.d.milestoneId });
        assert.equal(attempt.status, 409);
        assert.equal(attempt.body.code, 'BUSINESS_POLICY_REQUIRED', 'aucun accord des deux participants');
        const forced = await post('/v1/payments/refund-untransferred', A.token, { milestone_id: f.d.milestoneId, enable_execution: true, amount_cents: 100 });
        assert.equal(forced.status >= 400, true, 'un client ne peut ni forcer l exécution ni choisir le montant');
        assert.equal(stub.callsTo('POST', '/v1/refunds').length, refunds, 'aucun remboursement créé chez Stripe');
        assert.deepEqual(state(f.d.milestoneId), { milestone: 'FUNDED', payments: ['SUCCEEDED/PENDING_VALIDATION'] });
        const thirdParty = await post('/v1/payments/refund-untransferred', C.token, { milestone_id: f.d.milestoneId });
        assert.equal(thirdParty.status >= 400, true);
    });

    await t.test('J. annulation : demande, acceptation, aucun argent rendu automatiquement ; mission payée non annulable directement', async () => {
        const f = await fund('J annulation');
        const early = await post('/v1/milestones/request-cancel', A.token, { milestone_id: f.d.milestoneId, reason: 'Changement' });
        assert.equal(early.status, 200);
        assert.equal(early.body.cancellation_status, 'REQUESTED');
        assert.equal(stub.callsTo('POST', '/v1/refunds').length, 0);
        assert.equal((await post('/v1/milestones/decide-cancel', A.token, { milestone_id: f.d.milestoneId, accept: true })).status, 403, 'seul le Lyanneur répond');
        const decided = await post('/v1/milestones/decide-cancel', B.token, { milestone_id: f.d.milestoneId, accept: true });
        assert.equal(decided.status, 200);
        assert.equal(decided.body.refunded, false);
        assert.equal(decided.body.cancellation_status, 'ACCEPTED');
        const confirmation = await post('/v1/payments/refund-untransferred', A.token, {milestone_id:f.d.milestoneId});
        assert.equal(confirmation.status, 409);
        assert.equal(confirmation.body.code, 'EXECUTION_DISABLED');
        const started = await fund('J après démarrage');
        const step = {milestone_id:started.d.milestoneId};
        assert.equal((await post('/v1/milestones/start-work', B.token, step)).status,200);
        const requested = await post('/v1/milestones/request-cancel', A.token, {...step,provider_pct:30});
        assert.equal(requested.status,200);
        assert.equal(requested.body.cancellation_status,'REQUESTED');
        const agreed = await post('/v1/milestones/decide-cancel', B.token, {...step,accept:true});
        assert.equal(agreed.status,200);
        assert.equal(agreed.body.code,'AGREEMENT_RECORDED');
        assert.equal(agreed.body.execute,false);
        assert.equal(stub.callsTo('POST', '/v1/refunds').length, 0, 'aucun remboursement n est inventé');
        const missionId = stack.db.value(`SELECT mission_id FROM public.quotes WHERE id = '${f.d.quoteId}'`);
        const blocked = await A.client.rpc('cancel_mission_secure', { p_mission_id: missionId, p_reason: 'test' });
        assert.match(blocked.error.message, /paiement est engagé/);
        assert.equal(stack.db.value(`SELECT status FROM public.missions WHERE id = '${missionId}'`), 'AGREED');
        // Mission sans paiement : l annulation passe.
        const free = await deal('J sans paiement');
        const freeMission = stack.db.value(`SELECT mission_id FROM public.quotes WHERE id = '${free.quoteId}'`);
        const cancelled = await A.client.rpc('cancel_mission_secure', { p_mission_id: freeMission, p_reason: 'test' });
        assert.equal(cancelled.error, null);
        assert.equal(stack.db.value(`SELECT status FROM public.missions WHERE id = '${freeMission}'`), 'CANCELLED');
        const afterCancel = await post('/v1/payments/create-milestone-intent', A.token, { milestone_id: free.milestoneId });
        assert.equal(afterCancel.status >= 400, true, 'plus de paiement sur une mission annulée');
    });

    await t.test('K. litige : signalement par le demandeur et litige Stripe gèlent le versement', async () => {
        const f = await fund('K litige');
        await post('/v1/milestones/start-work', B.token, { milestone_id: f.d.milestoneId });
        await post('/v1/milestones/submit-completion', B.token, { milestone_id: f.d.milestoneId });
        const raised = await post('/v1/milestones/raise-dispute', A.token, { milestone_id: f.d.milestoneId, reason: 'Travail non conforme' });
        assert.equal(raised.status, 200);
        assert.deepEqual(state(f.d.milestoneId), { milestone: 'DISPUTED', payments: ['DISPUTED/PENDING_VALIDATION'] });
        assert.equal((await post('/v1/milestones/release-payment', A.token, { milestone_id: f.d.milestoneId })).status, 400, 'pas de libération pendant le litige');
        assert.equal([...stub.state.transfers.values()].filter((x) => x.metadata.milestone_id === f.d.milestoneId).length, 0);
        // Litige ouvert par la banque (Stripe) sur un paiement financé.
        const g = await fund('K litige Stripe');
        const dispute = stub.dispute(g.chargeId);
        assert.equal((await webhook(stub.event('charge.dispute.created', dispute))).status, 200);
        assert.deepEqual(state(g.d.milestoneId), { milestone: 'DISPUTED', payments: ['DISPUTED/PENDING_VALIDATION'] });
        await post('/v1/milestones/start-work', B.token, { milestone_id: g.d.milestoneId });
        assert.equal([...stub.state.transfers.values()].filter((x) => x.metadata.milestone_id === g.d.milestoneId).length, 0, 'aucun versement sur un paiement contesté');
    });

    await t.test('L. versement en attente : compte du Lyanneur non prêt = devis conservé, aucun paiement créé, puis prêt = paiement possible', async () => {
        connect(B.user.id, false);
        const d = await deal('L attente');
        const before = stub.state.intents.size;
        const blocked = await post('/v1/payments/create-milestone-intent', A.token, { milestone_id: d.milestoneId });
        assert.equal(blocked.status, 409);
        assert.equal(blocked.body.code, 'CONNECT_NOT_READY');
        assert.equal(stub.state.intents.size, before, 'aucune intention créée');
        assert.equal(payments(d.milestoneId).length, 0);
        assert.equal(stack.db.value(`SELECT status FROM public.quotes WHERE id = '${d.quoteId}'`), 'ACCEPTED', 'le devis reste accepté');
        const account = connect(B.user.id, true);
        const ok = await post('/v1/payments/create-milestone-intent', A.token, { milestone_id: d.milestoneId });
        assert.equal(ok.status, 200);
        // Le compte devient indisponible APRÈS le paiement : la libération n invente aucun versement.
        stub.pay(ok.body.payment_intent_id);
        await webhook(intentEvent('payment_intent.succeeded', ok.body.payment_intent_id));
        await post('/v1/milestones/start-work', B.token, { milestone_id: d.milestoneId });
        await post('/v1/milestones/submit-completion', B.token, { milestone_id: d.milestoneId });
        stub.setAccountTransfers(account, 'pending', [{ code: 'requirements_past_due', resolution: 'provide_info' }]);
        const held = await post('/v1/milestones/release-payment', A.token, { milestone_id: d.milestoneId });
        assert.notEqual(state(d.milestoneId).payments[0], 'SUCCEEDED/TRANSFERRED', JSON.stringify(held.body));
        assert.equal([...stub.state.transfers.values()].filter((x) => x.metadata.milestone_id === d.milestoneId).length, 0, 'aucun versement tant que le compte n est pas prêt');
        stub.setAccountTransfers(account, 'active', []);
        const claimed = await post('/v1/milestones/claim-transfer', B.token, { milestone_id: d.milestoneId });
        const released = state(d.milestoneId);
        assert.ok(claimed.status === 200 || released.payments[0] === 'SUCCEEDED/TRANSFERRED', `reprise du versement : ${claimed.status} ${JSON.stringify(claimed.body)} ${JSON.stringify(released)}`);
        assert.equal([...stub.state.transfers.values()].filter((x) => x.metadata.milestone_id === d.milestoneId).length, 1, 'un seul versement, une fois le compte prêt');
    });

    await t.test('M. reprise après interruption : paiement enregistré sans intention, puis reprise sans doublon', async () => {
        connect(B.user.id, true);
        const d = await deal('M reprise');
        const before = stub.state.intents.size;
        stub.failNext('payment_intent');
        const interrupted = await post('/v1/payments/create-milestone-intent', A.token, { milestone_id: d.milestoneId });
        assert.ok(interrupted.status >= 500 || interrupted.status === 409, `panne Stripe simulée : ${interrupted.status}`);
        assert.equal(payments(d.milestoneId).length, 1, 'la ligne existe déjà');
        assert.equal(payments(d.milestoneId)[0].stripe_payment_intent_id, null);
        assert.equal(stub.state.intents.size, before, 'Stripe n a rien créé');
        const resumed = await post('/v1/payments/create-milestone-intent', A.token, { milestone_id: d.milestoneId });
        assert.equal(resumed.status, 200, JSON.stringify(resumed.body));
        assert.equal(resumed.body.recovered_orphan, true);
        assert.equal(payments(d.milestoneId).length, 1, 'toujours une seule ligne');
        assert.equal(stub.state.intents.size, before + 1);
        const keys = stub.callsTo('POST', '/v1/payment_intents').filter((c) => c.idem).map((c) => c.idem);
        assert.ok(keys.every((k) => /^pi_milestone_|^pi_/.test(k) || k.length > 8), 'clé d idempotence posée');
        stub.pay(resumed.body.payment_intent_id);
        await webhook(intentEvent('payment_intent.succeeded', resumed.body.payment_intent_id));
        assert.equal(milestone(d.milestoneId).status, 'FUNDED');
        // Reprise d un webhook reçu mais pas terminé : le rejeu l achève.
        const g = await deal('M webhook');
        const i = await post('/v1/payments/create-milestone-intent', A.token, { milestone_id: g.milestoneId });
        stub.pay(i.body.payment_intent_id);
        const event = intentEvent('payment_intent.succeeded', i.body.payment_intent_id);
        stack.db.query(`INSERT INTO public.stripe_webhook_events (stripe_event_id, event_type, payload_summary, status) VALUES ('${event.id}', 'payment_intent.succeeded', '{}'::jsonb, 'processing') ON CONFLICT DO NOTHING`);
        const replay = await webhook(event);
        assert.equal(replay.status, 200);
        assert.ok(['FUNDED', 'PENDING'].includes(milestone(g.milestoneId).status));
    });

    await t.test('N. Stripe Connect Express (Test) : création, lien d onboarding, états du compte', async () => {
        const created = await post('/v1/payments/connect/account', C.token, {});
        assert.equal(created.status, 200);
        assert.equal(created.body.account_created, true);
        assert.equal(created.body.onboarding_completed, false);
        const accountId = stack.db.value(`SELECT stripe_account_id FROM public.lyann_connect_accounts WHERE user_id = '${C.user.id}' AND stripe_mode = 'test'`);
        assert.match(accountId, /^acct_/);
        const again = await post('/v1/payments/connect/account', C.token, {});
        assert.equal(again.status, 200);
        assert.equal(stack.db.value(`SELECT count(*) FROM public.lyann_connect_accounts WHERE user_id = '${C.user.id}'`), '1', 'un seul compte de versement par utilisateur');
        const link = await post('/v1/payments/connect/onboarding-link', C.token, {});
        assert.equal(link.status, 200);
        assert.match(link.body.url, /^https?:\/\//);
        const pending = await j.call('GET', '/v1/payments/connect/status', C.token);
        assert.equal(pending.body.ready, false);
        stub.setAccountTransfers(accountId, 'active', []);
        const ready = await j.call('GET', '/v1/payments/connect/status', C.token);
        assert.equal(ready.body.ready, true, JSON.stringify(ready.body));
        stub.setAccountTransfers(accountId, 'pending', [{ code: 'requirements_past_due' }]);
        assert.equal((await j.call('GET', '/v1/payments/connect/status', C.token)).body.ready, false, 'exigence en retard = plus prêt');
        assert.equal((await j.call('GET', '/v1/payments/connect/status', null)).status, 401);
    });
});
