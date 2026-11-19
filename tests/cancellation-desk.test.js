'use strict';
// "Annulation à traiter": traceable in the back-office, never presented as finished before the funds are processed.
const test = require('node:test');
const assert = require('node:assert/strict');
const { classifyCancellation, funds } = require('../api/cancellation-desk.js');
const { missionCard } = require('../quote-payment-eligibility.js');

const ms = (over) => ({ id: 'm1', status: 'IN_PROGRESS', cancellation_status: 'ACCEPTED', ...over });
const pay = (over) => ({ id: 'p1', payment_status: 'SUCCEEDED', transfer_status: 'PENDING_VALIDATION', customer_total_cents: 3149, provider_net_cents: 3000, amount_refunded_cents: 0, ...over });

test('accepted cancellation with secured funds is "Annulation à traiter", unfinished, with a take-charge action', () => {
    const v = classifyCancellation({ milestone: ms(), payment: pay(), handled: null });
    assert.equal(v.state, 'TO_PROCESS');
    assert.equal(v.label, 'Annulation à traiter');
    assert.equal(v.finished, false);
    assert.deepEqual(v.actions, ['take_charge', 'note']);
    assert.equal(v.funds.secured_cents, 3149);
    assert.equal(v.funds.released_cents, 0);
    assert.equal(v.funds.refunded_cents, 0);
});

test('once taken in charge it reads "en cours de traitement" and is still not finished', () => {
    const v = classifyCancellation({ milestone: ms(), payment: pay(), handled: { id: 'e1' } });
    assert.equal(v.state, 'IN_PROGRESS');
    assert.equal(v.finished, false);
    assert.ok(!v.actions.includes('take_charge'));
});

test('the desk never offers a refund execution while refunds are disabled', () => {
    const v = classifyCancellation({ milestone: ms(), payment: pay(), handled: null });
    assert.equal(v.refund_execution.available, false);
    assert.ok(v.actions.every((a) => ['take_charge', 'note', 'reconcile'].includes(a)));
});

test('finished only when the refund is confirmed and the milestone is CANCELLED', () => {
    const done = classifyCancellation({ milestone: ms({ status: 'CANCELLED' }), payment: pay({ payment_status: 'REFUNDED', amount_refunded_cents: 3149 }) });
    assert.equal(done.state, 'DONE');
    assert.equal(done.finished, true);
    assert.equal(done.funds.refunded_cents, 3149);
    assert.equal(done.funds.secured_cents, 0);
    const half = classifyCancellation({ milestone: ms(), payment: pay({ payment_status: 'REFUNDED', amount_refunded_cents: 3149 }) });
    assert.equal(half.state, 'REVIEW');
    assert.equal(half.finished, false);
});

test('a reserved refund is "initié, non confirmé" and a transferred payment goes to administrative review', () => {
    assert.equal(classifyCancellation({ milestone: ms(), payment: pay({ stripe_refund_id: 'pending_re_p1' }) }).state, 'REFUND_INITIATED');
    const sent = classifyCancellation({ milestone: ms({ status: 'RELEASED' }), payment: pay({ transfer_status: 'TRANSFERRED', stripe_transfer_id: 'tr_1' }) });
    assert.equal(sent.state, 'REVIEW');
    assert.equal(sent.funds.released_cents, 3000);
    assert.equal(sent.funds.secured_cents, 0);
});

test('a cancellation waiting for the Lyanneur is visible but needs no admin action', () => {
    const v = classifyCancellation({ milestone: ms({ cancellation_status: 'REQUESTED' }), payment: pay() });
    assert.equal(v.state, 'AWAITING_PROVIDER');
    assert.deepEqual(v.actions, []);
});

test('funds ledger never goes negative', () => {
    assert.equal(funds(pay({ amount_refunded_cents: 9999 })).secured_cents, 0);
});

test('both users see "Annulation à traiter" and never a finished or refunded wording after acceptance', () => {
    const deal = {
        id: 'q1', status: 'ACCEPTED', requester_id: 'a', provider_id: 'b', mission_id: 'mi', mission_status: 'AGREED', description: 'x',
        milestones: [{ id: 'm1', title: 'Étape', status: 'IN_PROGRESS', amount: 31.49, cancellation_status: 'ACCEPTED' }],
        payments: [{ id: 'p1', milestone_id: 'm1', payment_status: 'SUCCEEDED', transfer_status: 'PENDING_VALIDATION' }]
    };
    for (const viewer of ['a', 'b']) {
        const card = missionCard(deal, viewer, 'active');
        assert.equal(card.status, 'Annulation à traiter');
        assert.match(card.context, /rien n’est encore remboursé/);
        assert.doesNotMatch(card.status + card.context, /clôtur|terminée|remboursée\b/);
    }
});
