'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {
    publicPaymentAccess,
    liveArmingComplete,
    stripeTestBetaReady,
    stripeLiveBetaUserIds,
    stripeLiveBetaPartiesAllowed,
    userMayUseStripeLiveBeta,
    liveBetaMoneyDecision,
    eventDestinationEndpoint,
    liveWebhookEndpointReport,
    LIVE_WEBHOOK_PLAN,
    LIVE_BETA_SERVICE_CEILING_CENTS,
    liveTransferDecision,
    liveRefundDecision,
    releaseUsesOriginAccount,
    platformSecretOwnsAccount,
    preTransferRefundExecutionEnabled,
    preparePreTransferRefund,
    failedIntentRetryDecision,
    admitStripeWebhookEvent,
    newPaymentIntakeDecision
} = require('../api/stripe-policy');

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const C = '33333333-3333-4333-8333-333333333333';
const armed = {
    LYANN_PUBLIC_PAYMENTS: 'closed',
    STRIPE_LIVE_ENABLED: 'true',
    STRIPE_SECRET_KEY: 'sk_live_placeholder',
    STRIPE_PUBLISHABLE_KEY: 'pk_live_placeholder',
    STRIPE_LIVE_WEBHOOK_SECRET: 'whsec_live_money',
    STRIPE_LIVE_CONNECT_WEBHOOK_SECRET: 'whsec_live_connect',
    LYANN_STRIPE_TEST_BETA_USER_IDS: A,
    LYANN_STRIPE_LIVE_BETA_USER_IDS: `${A},${B}`
};
const testOnly = {
    LYANN_PUBLIC_PAYMENTS: 'closed',
    STRIPE_SECRET_KEY: 'sk_test_placeholder',
    STRIPE_PUBLISHABLE_KEY: 'pk_test_placeholder',
    STRIPE_WEBHOOK_SECRET: 'whsec_test',
    LYANN_STRIPE_TEST_BETA_USER_IDS: A,
    LYANN_STRIPE_LIVE_BETA_USER_IDS: `${A},${B}`
};

test('la liste Live est distincte, fermée sans armement, et exige les deux participants sous 20 €', () => {
    assert.equal(LIVE_BETA_SERVICE_CEILING_CENTS, 2000);
    assert.equal(liveArmingComplete(testOnly), false);
    assert.equal(stripeTestBetaReady(testOnly).open, true);
    assert.equal(userMayUseStripeLiveBeta(testOnly, A, [A, B]), false);
    assert.equal(publicPaymentAccess(testOnly, { userId: A, liveAllowlist: [A, B] }).code, 'STRIPE_TEST_BETA');
    assert.equal(publicPaymentAccess(armed, { userId: A, liveAllowlist: [A, B] }).code, 'STRIPE_LIVE_BETA');
    assert.equal(publicPaymentAccess(armed, { userId: C, liveAllowlist: [A, B] }).code, 'PAYMENTS_INTAKE_CLOSED');
    assert.equal(publicPaymentAccess(armed, { userId: A, allowlist: [A, B], liveAllowlist: [] }).code, 'PAYMENTS_INTAKE_CLOSED');
    assert.equal(publicPaymentAccess(armed, { webhook: true }).code, 'LIVE_WEBHOOK');
    assert.equal(stripeLiveBetaPartiesAllowed([A, B], A, B), true);
    assert.equal(stripeLiveBetaPartiesAllowed([A, B], A, C), false);
    assert.equal(stripeLiveBetaPartiesAllowed([A, B], A, A), false);
    assert.deepEqual(stripeLiveBetaUserIds({ LYANN_STRIPE_LIVE_BETA_USER_IDS: `${A},pas-un-uuid` }), []);
    assert.equal(liveBetaMoneyDecision(armed, { allowlist: [A, B], requesterId: A, providerId: B, serviceCents: 2000 }).ok, true);
    assert.equal(liveBetaMoneyDecision(armed, { allowlist: [A, B], requesterId: A, providerId: B, serviceCents: 2001 }).code, 'LIVE_BETA_CEILING');
    assert.equal(liveBetaMoneyDecision(armed, { allowlist: [A], requesterId: A, providerId: B, serviceCents: 1000 }).code, 'LIVE_BETA_PARTIES');
    assert.equal(liveBetaMoneyDecision(testOnly, { allowlist: [A, B], requesterId: A, providerId: B, serviceCents: 1000 }).code, 'LIVE_NOT_ARMED');
    assert.equal(liveBetaMoneyDecision({ ...armed, LYANN_PUBLIC_PAYMENTS: '' }, { allowlist: [A, B], requesterId: A, providerId: B, serviceCents: 1000 }).code, 'PUBLIC_PAYMENTS_NOT_CLOSED');
});

test('le versement et le remboursement Live restent fermés hors bêta, et l’exécution automatique reste désactivée', () => {
    assert.equal(preTransferRefundExecutionEnabled(), false);
    assert.equal(liveTransferDecision(armed).code, 'LIVE_TRANSFERS_CLOSED');
    assert.equal(liveTransferDecision(armed, { liveBeta: true }).code, 'LIVE_BETA_TRANSFER');
    assert.equal(liveTransferDecision(testOnly, { liveBeta: true }).code, 'TEST_TRANSFERS_UNCHANGED');
    assert.equal(liveRefundDecision(armed, true).code, 'LIVE_REFUNDS_CLOSED');
    assert.equal(liveRefundDecision(armed, true, { liveBeta: true }).code, 'LIVE_BETA_REFUND');
    assert.equal(liveRefundDecision(armed, false, { liveBeta: true }).code, 'STRIPE_MODE_MISMATCH');
    const account = 'acct_1OriginAccount';
    const liveSecret = 'sk_live_51OriginAccount' + 'x'.repeat(20);
    assert.equal(platformSecretOwnsAccount(liveSecret, account), true);
    assert.equal(releaseUsesOriginAccount({
        secretKind: 'live', intentRetrieved: true, intentLivemode: true, sameAccount: true
    }).code, 'LIVE_TRANSFER_FORBIDDEN');
    assert.equal(releaseUsesOriginAccount({
        secretKind: 'live', intentRetrieved: true, intentLivemode: true, sameAccount: true, liveBeta: true
    }).code, 'SAME_LIVE_ACCOUNT');
    const prepared = preparePreTransferRefund({
        authUid: A,
        requesterId: A,
        payment: {
            id: 'pay',
            payment_status: 'SUCCEEDED',
            transfer_status: 'PENDING_VALIDATION',
            stripe_payment_intent_id: 'pi_live',
            customer_total_cents: 2149,
            customer_fee_cents: 149
        },
        milestone: { status: 'FUNDED' },
        mission: { status: 'AGREED' },
        livemode: true,
        env: armed,
        liveBetaControlled: true,
        providerConsented: true
    });
    assert.equal(prepared.execute, true);
    assert.equal(prepared.code, 'LIVE_BETA_REFUND');
    const needsAgreement = preparePreTransferRefund({
        authUid: A,
        requesterId: A,
        payment: {
            id: 'pay',
            payment_status: 'SUCCEEDED',
            transfer_status: 'PENDING_VALIDATION',
            stripe_payment_intent_id: 'pi_live',
            customer_total_cents: 2149,
            customer_fee_cents: 149
        },
        milestone: { status: 'FUNDED' },
        mission: { status: 'AGREED' },
        livemode: true,
        env: armed,
        liveBetaControlled: true
    });
    assert.equal(needsAgreement.execute, false);
    assert.equal(needsAgreement.code, 'BUSINESS_POLICY_REQUIRED');
    const blocked = preparePreTransferRefund({
        authUid: A,
        requesterId: A,
        payment: {
            id: 'pay',
            payment_status: 'SUCCEEDED',
            transfer_status: 'PENDING_VALIDATION',
            stripe_payment_intent_id: 'pi_live',
            customer_total_cents: 2149,
            customer_fee_cents: 149
        },
        milestone: { status: 'FUNDED' },
        mission: { status: 'AGREED' },
        livemode: true,
        env: armed
    });
    assert.equal(blocked.execute, false);
    assert.equal(blocked.code, 'LIVE_REFUNDS_CLOSED');
});

test('une tentative Live répétée réutilise le même paiement, et la désactivation fige l’argent déjà engagé', () => {
    const row = { customer_total_cents: 2149 };
    const open = { status: 'requires_payment_method', livemode: true, amount: 2149, currency: 'eur', metadata: { milestone_id: 'm-1' } };
    assert.equal(failedIntentRetryDecision(row, open, 'm-1').code, 'STRIPE_MODE_MISMATCH');
    assert.equal(failedIntentRetryDecision(row, open, 'm-1', true).action, 'reuse');
    assert.equal(failedIntentRetryDecision(row, { ...open, status: 'processing' }, 'm-1', true).action, 'wait');
    assert.equal(admitStripeWebhookEvent({ livemode: true, id: 'evt_1' }, { ...armed, STRIPE_LIVE_ENABLED: 'false' }).code, 'LIVE_EVENT_BLOCKED');
    assert.equal(admitStripeWebhookEvent({ livemode: true, id: 'evt_1' }, armed).code, 'ADMITTED');
    assert.equal(liveTransferDecision({ STRIPE_SECRET_KEY: 'sk_test_placeholder' }, { liveBeta: true }).code, 'TEST_TRANSFERS_UNCHANGED');
    assert.equal(releaseUsesOriginAccount({
        secretKind: 'test', intentRetrieved: false, intentLivemode: null, sameAccount: false, liveBeta: true
    }).code, 'PAYMENT_ACCOUNT_UNKNOWN');
});

test('le contrôle des webhooks Live ne dépend d’aucun secret', () => {
    const events = [...LIVE_WEBHOOK_PLAN.platformEvents, ...LIVE_WEBHOOK_PLAN.connectedAccountEvents];
    const ready = liveWebhookEndpointReport([{
        url: LIVE_WEBHOOK_PLAN.endpoint,
        status: 'enabled',
        livemode: true,
        enabled_events: events
    }]);
    assert.equal(ready.ok, true);
    const testEndpoint = liveWebhookEndpointReport([{
        url: LIVE_WEBHOOK_PLAN.endpoint,
        status: 'enabled',
        livemode: false,
        enabled_events: events
    }]);
    assert.equal(testEndpoint.ok, false);
    assert.equal(testEndpoint.liveEndpoints, 0);
    const missing = liveWebhookEndpointReport([{
        url: LIVE_WEBHOOK_PLAN.endpoint,
        status: 'enabled',
        livemode: true,
        enabled_events: ['payment_intent.succeeded']
    }]);
    assert.equal(missing.ok, false);
    assert.ok(missing.missingMoney.includes('charge.dispute.created'));
    assert.equal(JSON.stringify(missing).includes('whsec_'), false);
    const v1 = {
        url: LIVE_WEBHOOK_PLAN.endpoint,
        status: 'enabled',
        livemode: true,
        enabled_events: [...LIVE_WEBHOOK_PLAN.platformEvents, 'account.updated', 'payout.paid', 'payout.failed']
    };
    const thin = eventDestinationEndpoint({
        type: 'webhook_endpoint',
        status: 'enabled',
        event_payload: 'thin',
        webhook_endpoint: { url: LIVE_WEBHOOK_PLAN.endpoint },
        enabled_events: [
            'v2.core.account.updated',
            'v2.core.account[configuration.recipient].updated',
            'v2.core.account[configuration.recipient].capability_status_updated',
            'v2.core.account[requirements].updated',
            'v1.payout.paid',
            'v1.payout.failed'
        ]
    });
    assert.equal(liveWebhookEndpointReport([v1]).missingConnect.length, 6);
    assert.equal(eventDestinationEndpoint({
        type: 'webhook_endpoint', status: 'enabled', livemode: true, enabled_events: ['v2.core.account.updated']
    }), null);
    assert.equal(liveWebhookEndpointReport([v1, thin]).ok, true);
    const checker = fs.readFileSync('scripts/verify-live-webhooks.js', 'utf8');
    assert.equal(checker.includes("include: ['webhook_endpoint.url']"), true);
});

test('suspendre les nouveaux encaissements Live laisse les webhooks et les paiements déjà engagés', () => {
    const suspended = { ...armed, STRIPE_PAYMENTS_INTAKE: 'closed' };
    const intake = newPaymentIntakeDecision(suspended);
    assert.equal(intake.open, false);
    assert.equal(intake.webhooksOpen, true);
    assert.equal(publicPaymentAccess(suspended, { webhook: true }).code, 'LIVE_WEBHOOK');
    assert.equal(liveBetaMoneyDecision(suspended, {
        allowlist: [A, B], requesterId: A, providerId: B, serviceCents: 2000
    }).ok, true);
    assert.equal(admitStripeWebhookEvent({ livemode: true, id: 'evt_1' }, suspended).code, 'ADMITTED');
    assert.equal(preTransferRefundExecutionEnabled(), false);
    const source = fs.readFileSync(require('node:path').join(__dirname, '../api/server.js'), 'utf8');
    const gate = source.indexOf("const liveIntakeSuspended = String(process.env.STRIPE_PAYMENTS_INTAKE || '').trim() === 'closed'");
    const create = source.indexOf('paymentIntents.create', gate);
    assert.ok(gate > 0 && create > gate);
});
