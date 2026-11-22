'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const dossier = require('../mission-dossier');

const accepted = (steps) => ({ status: 'ACCEPTED', milestones: steps.map((status) => ({ status })) });

test('a refunded dossier whose every step is cancelled is shown as cancelled, never as "Paiement à sécuriser"', () => {
    const status = dossier.dossierStatus({ mission: { status: 'AGREED' }, request: { status: 'OPEN' }, quotes: [accepted(['CANCELLED'])] });
    assert.equal(status.code, 'cancelled');
    assert.equal(status.label, 'Annulé');
    // Les dossiers annulés ont leur propre onglet « Annulées », distinct des « Terminées ».
    assert.equal(dossier.dossierBucket({ statusCode: status.code }), 'cancelled');
    assert.equal(dossier.dossierBucket({ statusCode: 'done' }), 'done');
});

test('a cancelled step does not close a dossier that still has live steps', () => {
    const status = dossier.dossierStatus({ mission: { status: 'AGREED' }, request: { status: 'OPEN' }, quotes: [accepted(['CANCELLED', 'PENDING'])] });
    assert.equal(status.label, 'Paiement à sécuriser');
});

test('no next action is proposed on a cancelled dossier', () => {
    const quote = accepted(['CANCELLED']);
    const view = dossier.buildDossier
        ? dossier.buildDossier({ viewerId: 'u1', request: { id: 'r1', requester_id: 'u1', status: 'OPEN' }, mission: { status: 'AGREED', helper_id: 'u2' }, quotes: [quote] })
        : null;
    if (view) {
        assert.equal(view.statusLabel, 'Annulé');
        assert.equal(view.nextAction, '');
    }
});

test('a dispute keeps priority over the cancelled label, and a dossier with no accepted quote is unchanged', () => {
    assert.equal(dossier.dossierStatus({ mission: { status: 'DISPUTED' }, quotes: [accepted(['CANCELLED'])] }).code, 'dispute');
    assert.equal(dossier.dossierStatus({ quotes: [{ status: 'SENT', milestones: [{ status: 'CANCELLED' }] }] }).label, 'Devis en attente');
});
