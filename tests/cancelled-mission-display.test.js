'use strict';

// Affichage d'une mission annulée et remboursée. Aucune donnée financière n'est modifiée : seuls les libellés changent.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const dossier = require('../mission-dossier.js');
const payment = require('../quote-payment-eligibility.js');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

const cancelledQuote = (payments) => ({
    id: 'q1', status: 'ACCEPTED', requester_id: 'A', provider_id: 'B', total_amount: 30, mission_id: 'm1',
    request_id: 'r1', request_title: 'Aide',
    milestones: [{ id: 'ms1', title: 'Prestation', amount: 30, status: 'CANCELLED' }],
    payments
});
const refunded = [{ id: 'p1', milestone_id: 'ms1', payment_status: 'REFUNDED' }];

test('devis accepté dont tous les jalons sont annulés et remboursés : « Mission annulée et remboursée »', () => {
    const asClient = payment.missionCard(cancelledQuote(refunded), 'A', 'active');
    assert.equal(asClient.status, 'Mission annulée et remboursée');
    assert.match(asClient.context, /Vos fonds ont été remboursés/);
    assert.doesNotMatch(asClient.context, /paiement par étape/);
    assert.equal((asClient.actions || []).length, 0);
    const asProvider = payment.missionCard(cancelledQuote(refunded), 'B', 'active');
    assert.equal(asProvider.status, 'Mission annulée et remboursée');
    assert.match(asProvider.context, /Le demandeur a été remboursé/);
});

test('annulée sans remboursement enregistré : « Mission annulée », jamais d’invitation à payer', () => {
    const card = payment.missionCard(cancelledQuote([]), 'A', 'active');
    assert.equal(card.status, 'Mission annulée');
    assert.equal((card.actions || []).some((action) => action.id === 'pay'), false);
});

test('devis accepté sans jalon du tout : comportement historique conservé', () => {
    const card = payment.missionCard({ ...cancelledQuote([]), milestones: [] }, 'A', 'active');
    assert.equal(card.status, 'Devis accepté');
});

test('devis accepté normal : inchangé', () => {
    const quote = { ...cancelledQuote([]), milestones: [{ id: 'ms1', title: 'P', amount: 30, status: 'PENDING' }] };
    assert.equal(payment.missionCard(quote, 'A', 'active').status !== 'Mission annulée', true);
});

test('dossier : mission annulée → « Annulé », bucket Annulées, hors Ouvertes, trouvable par recherche', () => {
    const status = dossier.dossierStatus({ mission: { status: 'CANCELLED' }, request: { status: 'PAUSED' }, quotes: [cancelledQuote(refunded)] });
    assert.equal(status.code, 'cancelled');
    const rows = [
        { requestId: 'r1', invitationId: 'i1', title: 'Aide au déménagement', statusCode: 'cancelled', statusLabel: 'Annulé', roleLabel: 'x', activityAt: 3 },
        { requestId: 'r2', invitationId: 'i2', title: 'Jardin', statusCode: 'done', statusLabel: 'Terminé', roleLabel: 'x', activityAt: 2 },
        { requestId: 'r3', invitationId: 'i3', title: 'Peinture', statusCode: 'in_progress', statusLabel: 'En cours', roleLabel: 'x', activityAt: 1 }
    ];
    const ids = (options) => dossier.filterDossiers(rows, options).map((row) => row.requestId);
    assert.deepEqual(ids({ bucket: 'open' }), ['r3']);
    assert.deepEqual(ids({ bucket: 'cancelled' }), ['r1']);
    assert.deepEqual(ids({ bucket: 'done' }), ['r2']);
    assert.deepEqual(ids({ bucket: 'open', query: 'déménagement' }), ['r1']);
});

test('sélecteur : filtre Annulées présent et pagination de toutes les invitations', () => {
    const surfaces = read('mission-surfaces.js');
    assert.match(surfaces, /data-bucket="cancelled">Annulées</);
    const chat = read('chat-logic.js');
    assert.match(chat, /allPages\(\(page\) => api\.listAcceptedInvitationsBetween\(myUserId, contact\.id, page\)\)/);
    assert.match(chat, /allPages\(\(page\) => api\.listMissionsBetween\(myUserId, contact\.id, page\)\)/);
    const client = read('api-client.js');
    assert.match(client, /query\.range\(offset, offset \+ limit - 1\)/);
});

test('notation : aucune invitation pour une mission entièrement annulée', () => {
    const chat = read('chat-logic.js');
    assert.match(chat, /function quoteFullyCancelled\(quote\)/);
    assert.match(chat, /status === 'ACCEPTED' && !quoteFullyCancelled\(quote\) && quoteIsClosedDeal\(quote\)/);
});

test('boîte de réception : mission annulée → « Annulée » au lieu de « Accepté »', () => {
    assert.match(read('messaging-repository.js'), /linkedMissionStatus === 'CANCELLED' && rawQuote === 'ACCEPTED' \? 'CANCELLED'/);
    assert.match(read('messaging-ui.js'), /status === 'CANCELLED'\) return 'Annulée'/);
});
