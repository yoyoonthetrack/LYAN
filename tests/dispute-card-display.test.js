'use strict';
// Audit E2E : un dossier en litige s'affichait "Paiement à sécuriser / Vous pouvez maintenant sécuriser le paiement".
const test = require('node:test');
const assert = require('node:assert/strict');
const { missionCard, missionPhase, payableMilestoneForQuote } = require('../quote-payment-eligibility.js');

const requester = 'requester-a';
const provider = 'provider-b';

function disputedQuote(overrides = {}) {
    return {
        id: 'quote-1',
        status: 'ACCEPTED',
        requester_id: requester,
        provider_id: provider,
        mission_id: 'mission-1',
        mission_status: 'AGREED',
        description: 'Haie',
        payments: [{ id: 'pay-1', milestone_id: 'milestone-1', payment_status: 'DISPUTED', transfer_status: 'PENDING_VALIDATION' }],
        milestones: [{ id: 'milestone-1', title: 'Prestation', status: 'DISPUTED', amount: 33 }],
        ...overrides
    };
}

test('a disputed milestone is in the litige phase, never in the payment phase', () => {
    assert.equal(missionPhase(disputedQuote()), 'litige');
});

test('requester and Lyanneur both read "Litige en cours" and get no payment or release action', () => {
    for (const viewer of [requester, provider]) {
        const view = missionCard(disputedQuote(), viewer, 'active');
        assert.equal(view.status, 'Litige en cours');
        assert.match(view.context, /litige est ouvert/i);
        assert.match(view.context, /gelés/);
        assert.doesNotMatch(view.status + ' ' + view.context, /sécuriser/i);
        assert.equal(view.actions.length, 0, 'no action while funds are frozen');
        assert.equal(view.actorToAct, null);
        assert.equal(view.phase, 'litige');
        assert.equal(view.closed, false);
    }
});

test('the litige phase never exposes a payment, a cancel or a release', () => {
    assert.equal(payableMilestoneForQuote(disputedQuote(), requester), null);
    const view = missionCard(disputedQuote(), requester, 'active');
    const ids = view.actions.map((a) => a.id);
    for (const forbidden of ['pay', 'release', 'cancel_mission', 'refund', 'request_cancel']) {
        assert.ok(!ids.includes(forbidden), forbidden + ' must not be offered');
    }
});

test('a payment row marked DISPUTED is enough to show the litige, even if the milestone row is stale', () => {
    const stale = disputedQuote({ milestones: [{ id: 'milestone-1', title: 'Prestation', status: 'COMPLETED', amount: 33 }] });
    assert.equal(missionPhase(stale), 'litige');
    assert.equal(missionCard(stale, requester, 'active').status, 'Litige en cours');
});

test('once the dispute is decided for the Lyanneur the card returns to validation', () => {
    const back = disputedQuote({
        payments: [{ id: 'pay-1', milestone_id: 'milestone-1', payment_status: 'SUCCEEDED', transfer_status: 'PENDING_VALIDATION' }],
        milestones: [{ id: 'milestone-1', title: 'Prestation', status: 'COMPLETED', amount: 33 }]
    });
    const view = missionCard(back, requester, 'active');
    assert.equal(view.phase, 'validation');
    assert.ok(view.actions.some((a) => a.id === 'release'));
});

test('a released milestone stays closed even if the payment later shows DISPUTED', () => {
    const released = disputedQuote({
        payments: [{ id: 'pay-1', milestone_id: 'milestone-1', payment_status: 'DISPUTED', transfer_status: 'TRANSFERRED' }],
        milestones: [{ id: 'milestone-1', title: 'Prestation', status: 'RELEASED', amount: 33 }]
    });
    assert.equal(missionPhase(released), 'closed');
});

test('the stepper keeps the work step current during a litige', () => {
    const view = missionCard(disputedQuote(), requester, 'active');
    const states = view.steps.map((s) => s.state);
    assert.deepEqual(states, ['done', 'done', 'current', 'todo']);
});
