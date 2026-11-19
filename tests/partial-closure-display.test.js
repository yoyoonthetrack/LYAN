'use strict';
// Une mission clôturée avec des jalons annulés n'est jamais présentée comme une prestation entièrement réalisée.
const test = require('node:test');
const assert = require('node:assert/strict');
const { missionCard, missionPhase } = require('../quote-payment-eligibility.js');

const requester = 'requester-a';
const provider = 'provider-b';

function deal(milestones, payments) {
    return {
        id: 'quote-1', status: 'ACCEPTED', requester_id: requester, provider_id: provider,
        mission_id: 'mission-1', mission_status: 'COMPLETED', description: 'Haie',
        milestones, payments
    };
}
const released = { id: 'm1', title: 'Étape 1', status: 'RELEASED', amount: 20 };
const cancelled = { id: 'm2', title: 'Étape 2', status: 'CANCELLED', amount: 20 };
const paidReleased = { id: 'p1', milestone_id: 'm1', payment_status: 'SUCCEEDED', transfer_status: 'TRANSFERRED' };
const refunded = { id: 'p2', milestone_id: 'm2', payment_status: 'REFUNDED', transfer_status: 'NOT_STARTED' };

test('released plus cancelled and refunded reads "Mission clôturée partiellement" for both users', () => {
    const q = deal([released, cancelled], [paidReleased, refunded]);
    assert.equal(missionPhase(q), 'closed');
    const req = missionCard(q, requester, 'active');
    const pro = missionCard(q, provider, 'active');
    assert.equal(req.status, 'Mission clôturée partiellement');
    assert.equal(pro.status, 'Mission clôturée partiellement');
    assert.match(req.context, /remboursées/);
    assert.match(pro.context, /annulées/);
    assert.equal(req.actions.length, 0);
    assert.equal(pro.actions.length, 0);
});

test('a partial closure never reads as a fully delivered service', () => {
    const q = deal([released, cancelled], [paidReleased, refunded]);
    for (const viewer of [requester, provider]) {
        const view = missionCard(q, viewer, 'active');
        const text = view.status + ' ' + view.context;
        assert.doesNotMatch(text, /Prestation clôturée/);
        assert.doesNotMatch(text, /entièrement réalisée/i);
        assert.doesNotMatch(text, /Votre validation est confirmée/);
    }
});

test('the refund is claimed only when every cancelled milestone is actually REFUNDED', () => {
    const q = deal([released, cancelled], [paidReleased]);
    const req = missionCard(q, requester, 'active');
    assert.equal(req.status, 'Mission clôturée partiellement');
    assert.doesNotMatch(req.context, /remboursées/);
    assert.match(req.context, /annulées/);
});

test('a deal with only released milestones keeps the full closure wording', () => {
    const two = { id: 'm3', title: 'Étape 3', status: 'RELEASED', amount: 20 };
    const q = deal([released, two], [paidReleased, { id: 'p3', milestone_id: 'm3', payment_status: 'SUCCEEDED', transfer_status: 'TRANSFERRED' }]);
    const req = missionCard(q, requester, 'active');
    assert.equal(req.status, 'Prestation clôturée');
    assert.match(req.context, /Votre validation est confirmée/);
    assert.equal(missionCard(q, provider, 'active').status, 'Prestation clôturée');
});

test('a fully cancelled deal is not shown as closed or completed', () => {
    const q = deal([cancelled], [refunded]);
    const view = missionCard(q, requester, 'active');
    assert.notEqual(view.status, 'Prestation clôturée');
    assert.notEqual(view.status, 'Mission clôturée partiellement');
});
