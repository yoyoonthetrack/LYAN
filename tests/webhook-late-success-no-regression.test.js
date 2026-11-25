const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
    applyPaymentSucceeded,
    canWebhookFundMilestone
} = require('../api/stripe-policy.js');

const intent = { id: 'pi_late', amount: 3149, latest_charge: 'ch_late' };
const paid = (milestoneStatus) => ({
    payment_status: 'SUCCEEDED',
    transfer_status: 'PENDING_VALIDATION',
    customer_total_cents: 3149,
    milestone_status: milestoneStatus,
    stripe_charge_id: 'ch_late'
});

test('a late or replayed payment_intent.succeeded never moves a started milestone back to FUNDED', () => {
    for (const status of ['IN_PROGRESS', 'COMPLETED', 'RELEASED', 'DISPUTED', 'CANCELLED']) {
        assert.equal(canWebhookFundMilestone(status), false, status);
        const replay = applyPaymentSucceeded(paid(status), intent);
        assert.equal(replay.idempotent, true, status);
        assert.equal(replay.milestone_status, null, status);
        assert.equal(replay.preserve_transfer, true, status);
    }
});

test('the first success still funds a milestone waiting for payment', () => {
    for (const status of [null, 'PENDING']) {
        const first = applyPaymentSucceeded({ payment_status: 'CREATED', customer_total_cents: 3149, milestone_status: status }, intent);
        assert.equal(first.ok, true);
        assert.equal(first.payment_status, 'SUCCEEDED');
        assert.equal(first.milestone_status, 'FUNDED');
    }
    assert.equal(canWebhookFundMilestone('FUNDED'), true);
});

test('the replay keeps the payment and transfer states untouched', () => {
    const replay = applyPaymentSucceeded(paid('IN_PROGRESS'), intent);
    assert.equal(replay.payment_status, 'SUCCEEDED');
    assert.equal(replay.transfer_status, 'PENDING_VALIDATION');
});

test('the webhook handler only writes FUNDED over a milestone waiting for payment or already funded', () => {
    const server = fs.readFileSync(path.join(__dirname, '..', 'api', 'server.js'), 'utf8');
    const at = server.indexOf("status: 'FUNDED',\n                                updated_at");
    assert.ok(at > 0);
    const guard = server.slice(at, at + 400);
    assert.match(guard, /\.in\('status', \['PENDING', 'FUNDED'\]\)/);
});

test('un événement « succeeded » dont le PaymentIntent n est pas succeeded ne finance rien (Stripe n a pas confirmé)', () => {
    const created = { payment_status: 'CREATED', customer_total_cents: 3149, milestone_status: 'PENDING' };
    for (const status of ['requires_payment_method', 'requires_action', 'processing', 'canceled', 'requires_confirmation']) {
        const decision = applyPaymentSucceeded(created, { ...intent, status });
        assert.equal(decision.ok, false, status);
        assert.equal(decision.code, 'INTENT_NOT_SUCCEEDED', status);
    }
    assert.equal(applyPaymentSucceeded(created, { ...intent, status: 'succeeded' }).milestone_status, 'FUNDED');
});
