const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const policy = require('../api/stripe-policy');
const simulation = require('../auto-release-simulation');

const ready = {
    completedAt: '2026-01-15T10:00:00.000Z',
    armedAt: '2026-01-01T00:00:00.000Z',
    now: '2026-01-20T10:00:00.000Z',
    milestoneId: 'milestone-simulation',
    milestoneStatus: 'COMPLETED',
    paymentStatus: 'SUCCEEDED',
    providerAccountId: 'acct_simulation',
    amountCents: 8000
};

test('dix jours calendaires après la déclaration, sans transfert', () => {
    const plan = simulation.planAutoRelease(ready);
    assert.equal(plan.execute, false);
    assert.equal(plan.create_transfer, false);
    assert.equal(plan.manual_release, 'preserved');
    assert.equal(plan.eligible, true);
    assert.equal(plan.reason, 'waiting');
    assert.equal(plan.release_at, '2026-01-25T10:00:00.000Z');
    assert.deepEqual(plan.reminders.map((item) => item.at), [
        '2026-01-17T10:00:00.000Z',
        '2026-01-23T10:00:00.000Z'
    ]);
    assert.equal(plan.idempotency_key, policy.transferIdempotencyKey(ready.milestoneId));
    assert.equal(policy.preTransferRefundExecutionEnabled(), false);
});

test('un passage à l’heure d’été reste un jour calendaire', () => {
    assert.equal(simulation.addCalendarDays('2026-03-28T10:00:00.000Z', 2), '2026-03-30T09:00:00.000Z');
});

test('une mission déjà terminée avant l’armement est exclue', () => {
    const plan = simulation.planAutoRelease(Object.assign({}, ready, {
        completedAt: '2025-12-01T10:00:00.000Z',
        armedAt: '2026-01-01T00:00:00.000Z'
    }));
    assert.equal(plan.reason, 'not_retroactive');
    assert.equal(plan.create_transfer, false);
    assert.equal(simulation.planAutoRelease(Object.assign({}, ready, { armedAt: null })).reason, 'not_retroactive');
});

test('un litige, une contestation ou une annulation suspend le déclenchement', () => {
    for (const extra of [
        { paymentStatus: 'DISPUTED' },
        { milestoneStatus: 'DISPUTED' },
        { chargeDisputed: true },
        { cancellationStatus: 'REQUESTED' },
        { missionStatus: 'DISPUTED' }
    ]) {
        const plan = simulation.planAutoRelease(Object.assign({}, ready, extra));
        assert.equal(plan.reason, 'suspended');
        assert.equal(plan.execute, false);
        assert.equal(plan.create_transfer, false);
        assert.deepEqual(plan.reminders, []);
    }
});

test('validation manuelle et simulation partagent le même verrou de versement', () => {
    const transferred = simulation.planAutoRelease(Object.assign({}, ready, { transferId: 'tr_existing' }));
    const locked = simulation.planAutoRelease(Object.assign({}, ready, { transferStatus: 'TRANSFER_PROCESSING' }));
    const listed = simulation.planAutoRelease(Object.assign({}, ready, {
        existingTransfers: [{ id: 'tr_existing', amount: 8000, destination: 'acct_simulation', metadata: { milestone_id: ready.milestoneId } }]
    }));
    assert.equal(transferred.reason, 'already_transferred');
    assert.equal(locked.reason, 'existing_lock');
    assert.equal(listed.reason, 'already_transferred');
    assert.equal(transferred.create_transfer, false);
    assert.equal(locked.create_transfer, false);
    assert.equal(listed.create_transfer, false);
    assert.equal(policy.evaluateTransfer({
        payment: { payment_status: 'SUCCEEDED', stripe_transfer_id: 'tr_existing' },
        milestone: { status: 'COMPLETED' },
        providerAccountId: 'acct_simulation',
        destinationAccountId: 'acct_simulation'
    }).code, 'ALREADY_TRANSFERRED');
});

test('la préparation SQL ne crée aucun transfert et n’arme pas le passé', () => {
    const sql = fs.readFileSync(path.join(__dirname, '../124_auto_release_simulation.sql'), 'utf8');
    assert.match(sql, /Libération automatique désactivée/);
    assert.match(sql, /execution_enabled = false/);
    assert.match(sql, /armed_at IS NULL/);
    assert.match(sql, /interval '10 days'/);
    assert.match(sql, /interval '2 days'/);
    assert.match(sql, /interval '8 days'/);
    assert.match(sql, /tr_milestone_/);
    assert.doesNotMatch(sql, /UPDATE public\.milestones|UPDATE public\.payments|transfers\.create|STRIPE_LIVE/i);
});
