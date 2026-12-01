const test = require('node:test');
const assert = require('node:assert/strict');
const policy = require('../api/stripe-policy');
const simulation = require('../auto-release-simulation');

const requester = 'requester-simulation';
const milestoneId = 'milestone-simulation';

function payment(extra) {
    return Object.assign({
        payment_status: 'SUCCEEDED',
        transfer_status: 'PENDING_VALIDATION',
        provider_net_cents: 8000
    }, extra);
}

function milestone(extra) {
    return Object.assign({ id: milestoneId, status: 'COMPLETED' }, extra);
}

function automatic(extra) {
    return simulation.planAutoRelease(Object.assign({
        completedAt: '2026-01-15T10:00:00.000Z',
        armedAt: '2026-01-01T00:00:00.000Z',
        now: '2026-01-26T10:00:00.000Z',
        milestoneId: milestoneId,
        milestoneStatus: 'COMPLETED',
        paymentStatus: 'SUCCEEDED',
        transferStatus: 'PENDING_VALIDATION',
        providerAccountId: 'acct_simulation',
        amountCents: 8000
    }, extra));
}

test('la validation manuelle et la simulation dues partagent une seule clé et un seul versement', () => {
    const row = payment();
    const step = milestone();
    const manual = policy.releasePaymentDecision({
        authUid: requester,
        requesterId: requester,
        milestone: step,
        payment: row
    });
    const auto = automatic();
    assert.equal(manual.action, 'release');
    assert.equal(manual.createTransfer, true);
    assert.equal(auto.reason, 'due_simulation');
    assert.equal(auto.execute, false);
    assert.equal(auto.create_transfer, false);
    assert.equal(auto.manual_release, 'preserved');
    assert.equal(auto.idempotency_key, policy.transferIdempotencyKey(milestoneId));

    const inFlight = automatic({ transferStatus: 'TRANSFER_PROCESSING', clientValidatedAt: '2026-01-26T10:00:00.000Z' });
    assert.equal(inFlight.reason, 'existing_lock');
    assert.equal(inFlight.create_transfer, false);

    const done = automatic({ transferId: 'tr_existing', transferStatus: 'TRANSFERRED', milestoneStatus: 'RELEASED' });
    const manualDone = policy.releasePaymentDecision({
        authUid: requester,
        requesterId: requester,
        milestone: milestone({ status: 'RELEASED' }),
        payment: payment({ stripe_transfer_id: 'tr_existing', transfer_status: 'TRANSFERRED' })
    });
    assert.equal(done.reason, 'already_transferred');
    assert.equal(done.create_transfer, false);
    assert.equal(manualDone.createTransfer, false);
    assert.equal(policy.preTransferRefundExecutionEnabled(), false);
});

test('un litige ou une annulation empêche le versement automatique sans retirer la validation manuelle hors litige', () => {
    const disputed = automatic({ paymentStatus: 'DISPUTED' });
    const cancelled = automatic({ cancellationStatus: 'REQUESTED' });
    const manualDisputed = policy.releasePaymentDecision({
        authUid: requester,
        requesterId: requester,
        milestone: milestone(),
        payment: payment({ payment_status: 'DISPUTED' })
    });
    const manualClear = policy.releasePaymentDecision({
        authUid: requester,
        requesterId: requester,
        milestone: milestone(),
        payment: payment()
    });
    assert.equal(disputed.reason, 'suspended');
    assert.equal(disputed.create_transfer, false);
    assert.ok(disputed.suspended.includes('dispute'));
    assert.equal(cancelled.reason, 'suspended');
    assert.ok(cancelled.suspended.includes('cancellation'));
    assert.equal(cancelled.create_transfer, false);
    assert.equal(manualDisputed.createTransfer, false);
    assert.equal(manualClear.action, 'release');
    assert.equal(policy.evaluateTransfer({
        payment: payment({ payment_status: 'DISPUTED' }),
        milestone: milestone(),
        providerAccountId: 'acct_simulation',
        destinationAccountId: 'acct_simulation'
    }).code, 'DISPUTED');
});

test('une mission historique reste hors de la libération automatique', () => {
    const historical = automatic({
        completedAt: '2025-06-01T10:00:00.000Z',
        armedAt: '2026-01-01T00:00:00.000Z'
    });
    const manual = policy.releasePaymentDecision({
        authUid: requester,
        requesterId: requester,
        milestone: milestone(),
        payment: payment()
    });
    assert.equal(historical.reason, 'not_retroactive');
    assert.equal(historical.eligible, false);
    assert.equal(historical.create_transfer, false);
    assert.equal(historical.execute, false);
    assert.equal(manual.action, 'release');
});
