'use strict';

// Échanges entre deux comptes synthétiques, en local, sur la vraie base (RLS), le vrai PostgREST et le vrai api/server.js :
// messagerie et cloisonnement, devis modifié puis accepté, paiement du montant modifié, avenant refusé une fois payé, notifications,
// finances visibles de chacun (et de personne d'autre). Aucune donnée réelle, aucun appel Stripe réel.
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

test('échanges : messagerie, devis modifié, paiement, notifications, finances par utilisateur', { skip: SKIP, timeout: 300000 }, async (t) => {
    const { setupJourney } = require('../scripts/qa/lib/journey');
    const j = await setupJourney();
    t.after(() => j.stop());
    const { A, B, C, stack, stub, call, post, webhook, intentEvent, deal, connect, state, payments } = j;
    connect(B.user.id, true);
    const d = await deal('Échanges');
    const conversationId = stack.db.value(`SELECT c.id FROM public.conversations c JOIN public.conversation_participants p ON p.conversation_id = c.id WHERE p.user_id = '${A.user.id}' LIMIT 1`);

    await t.test('messagerie : les deux parties échangent, un tiers ne lit ni n écrit, personne ne signe pour l autre', async () => {
        const a = await A.client.from('messages').insert({ conversation_id: conversationId, sender_id: A.user.id, content: 'Bonjour, quand pouvez-vous venir ?', message_type: 'text', client_message_id: 'qa-1' }).select('id').single();
        assert.equal(a.error, null);
        const b = await B.client.from('messages').insert({ conversation_id: conversationId, sender_id: B.user.id, content: 'Demain matin', message_type: 'text', client_message_id: 'qa-2' }).select('id').single();
        assert.equal(b.error, null);
        for (const who of [A, B]) {
            const read = await who.client.from('messages').select('content').eq('conversation_id', conversationId);
            const texts = read.data.map((m) => m.content);
            assert.ok(texts.includes('Bonjour, quand pouvez-vous venir ?') && texts.includes('Demain matin'));
        }
        assert.deepEqual((await C.client.from('messages').select('content').eq('conversation_id', conversationId)).data, []);
        assert.ok((await C.client.from('messages').insert({ conversation_id: conversationId, sender_id: C.user.id, content: 'intrus', message_type: 'text', client_message_id: 'qa-3' })).error);
        assert.ok((await B.client.from('messages').insert({ conversation_id: conversationId, sender_id: A.user.id, content: 'usurpation', message_type: 'text', client_message_id: 'qa-4' })).error);
        // Rejouer le même identifiant client ne duplique pas le message.
        const dup = await A.client.from('messages').insert({ conversation_id: conversationId, sender_id: A.user.id, content: 'Bonjour, quand pouvez-vous venir ?', message_type: 'text', client_message_id: 'qa-1' });
        const copies = stack.db.value(`SELECT count(*) FROM public.messages WHERE conversation_id = '${conversationId}' AND client_message_id = 'qa-1'`);
        assert.equal(copies, '1', `un seul message pour un même identifiant client (${dup.error ? 'refusé' : 'accepté'})`);
    });

    await t.test('devis modifié : le Lyanneur propose, le demandeur accepte, le paiement suit le nouveau montant', async () => {
        const quote = stack.db.rows(`SELECT version, total_amount FROM public.quotes WHERE id = '${d.quoteId}'`)[0];
        assert.equal(Number(quote.total_amount), 25);
        const stranger = await C.client.rpc('propose_quote_amendment', { p_quote_id: d.quoteId, p_description: 'x', p_milestones_json: [{ title: 'Prestation', description: 'x', amount: 1, percentage: 100 }], p_expected_version: quote.version });
        assert.ok(stranger.error, 'un tiers ne modifie pas le devis');
        const proposed = await B.client.rpc('propose_quote_amendment', { p_quote_id: d.quoteId, p_description: 'Plus de travail', p_milestones_json: [{ title: 'Prestation', description: 'Élargie', amount: 40, percentage: 100 }], p_expected_version: quote.version });
        assert.equal(proposed.error, null, proposed.error && proposed.error.message);
        assert.equal(proposed.data.status, 'PROPOSED');
        assert.equal(Number(stack.db.value(`SELECT amount FROM public.milestones WHERE quote_id = '${d.quoteId}'`)), 25, 'rien ne change avant l acceptation');
        const selfAccept = await B.client.rpc('accept_quote_amendment', { p_amendment_id: proposed.data.amendment_id });
        assert.ok(selfAccept.error, 'le Lyanneur n accepte pas son propre avenant');
        const accepted = await A.client.rpc('accept_quote_amendment', { p_amendment_id: proposed.data.amendment_id });
        assert.equal(accepted.error, null);
        assert.equal(Number(stack.db.value(`SELECT amount FROM public.milestones WHERE quote_id = '${d.quoteId}'`)), 40);
        // L'avenant remplace les étapes : l'ancienne n'existe plus, la nouvelle porte le montant accepté.
        assert.equal(stack.db.value(`SELECT count(*) FROM public.milestones WHERE id = '${d.milestoneId}'`), '0');
        d.milestoneId = stack.db.value(`SELECT id FROM public.milestones WHERE quote_id = '${d.quoteId}'`);
        const intent = await post('/v1/payments/create-milestone-intent', A.token, { milestone_id: d.milestoneId });
        assert.equal(intent.status, 200);
        assert.equal(intent.body.amounts.customer_total_cents, Number(calculateMilestonePricing(40).customer_total_cents), 'le paiement suit le montant accepté');
        stub.pay(intent.body.payment_intent_id);
        await webhook(intentEvent('payment_intent.succeeded', intent.body.payment_intent_id));
        assert.deepEqual(state(d.milestoneId), { milestone: 'FUNDED', payments: ['SUCCEEDED/PENDING_VALIDATION'] });
        // Une fois payé, le montant est verrouillé : un avenant ne passe plus.
        const late = await B.client.rpc('propose_quote_amendment', { p_quote_id: d.quoteId, p_description: 'Trop tard', p_milestones_json: [{ title: 'Prestation', description: 'x', amount: 10, percentage: 100 }], p_expected_version: 2 });
        const lateAccepted = late.error ? null : await A.client.rpc('accept_quote_amendment', { p_amendment_id: late.data.amendment_id });
        assert.ok(late.error || (lateAccepted && lateAccepted.error), 'un montant payé ne se modifie pas sans traitement spécifique');
        assert.equal(Number(stack.db.value(`SELECT amount FROM public.milestones WHERE quote_id = '${d.quoteId}'`)), 40);
        assert.equal(payments(d.milestoneId)[0].customer_total_cents, Number(calculateMilestonePricing(40).customer_total_cents));
    });

    await t.test('mission suivie jusqu au bout, notifications aux deux parties', async () => {
        assert.equal((await post('/v1/milestones/start-work', B.token, { milestone_id: d.milestoneId })).status, 200);
        assert.equal((await post('/v1/milestones/submit-completion', B.token, { milestone_id: d.milestoneId })).status, 200);
        assert.equal((await post('/v1/milestones/release-payment', A.token, { milestone_id: d.milestoneId })).status, 200);
        assert.deepEqual(state(d.milestoneId), { milestone: 'RELEASED', payments: ['SUCCEEDED/TRANSFERRED'] });
        const types = (user) => stack.db.rows(`SELECT type FROM public.notifications WHERE user_id = '${user.user.id}'`).map((r) => r.type);
        assert.ok(types(A).length >= 2 && types(B).length >= 2, 'chaque partie reçoit ses notifications');
        assert.ok(types(A).includes('NEW_MESSAGE') && types(B).includes('NEW_MESSAGE'));
        assert.equal(stack.db.value(`SELECT count(*) FROM public.notifications WHERE user_id = '${C.user.id}'`), '0', 'le tiers ne reçoit rien');
        const own = await A.client.from('notifications').select('id').eq('user_id', B.user.id);
        assert.deepEqual(own.data, [], 'on ne lit pas les notifications d un autre');
    });

    await t.test('finances : chaque partie voit son paiement, un tiers non ; aucune écriture directe', async () => {
        const row = payments(d.milestoneId)[0];
        const snapshot = (token) => call('GET', `/v1/payments/finance-snapshot?payment_id=${row.id}`, token);
        assert.equal((await snapshot(A.token)).status, 200);
        assert.equal((await snapshot(B.token)).status, 200);
        assert.equal((await snapshot(C.token)).status, 403);
        assert.equal((await snapshot(null)).status, 401);
        const viaRest = (who) => who.client.from('payments').select('id, customer_total_cents').eq('id', row.id);
        assert.equal((await viaRest(A)).data.length, 1);
        assert.equal((await viaRest(B)).data.length, 1);
        assert.equal((await viaRest(C)).data.length, 0, 'RLS : un tiers ne lit pas un paiement');
        const forged = await A.client.from('payments').update({ payment_status: 'REFUNDED' }).eq('id', row.id).select('id');
        assert.ok(forged.error || forged.data.length === 0, 'un client ne réécrit pas son paiement');
        const created = await A.client.from('payments').insert({ milestone_id: d.milestoneId, requester_id: A.user.id, provider_id: B.user.id, customer_total_cents: 1 });
        assert.ok(created.error, 'un client ne crée pas de paiement');
        assert.equal(payments(d.milestoneId)[0].payment_status, 'SUCCEEDED');
        // Gains du Lyanneur : le net versé correspond à ce que lit son relevé.
        const net = payments(d.milestoneId)[0];
        assert.equal(net.provider_net_cents, Number(calculateMilestonePricing(40).provider_net_cents));
        const transfer = [...stub.state.transfers.values()].find((x) => x.metadata.milestone_id === d.milestoneId);
        assert.equal(transfer.amount, net.provider_net_cents);
    });
});
