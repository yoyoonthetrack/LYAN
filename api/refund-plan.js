'use strict';

// Refund plan: the pure, read-only calculation that must precede any refund. It never calls Stripe, never writes,
// and always reports execution as closed. Activation of refunds stays a separate, explicit decision.
//
// Fee rule (decision of the product owner, Staging):
//   - cancellation before the service started, with a legitimate reason: the customer is refunded in full, LYANN fee
//     included;
//   - dispute resolved entirely in favour of the requester: refunded in full, LYANN fee included;
//   - service partly performed: no automatic rule. An administrator records an explicit split and every cent must be
//     accounted for (refunded, released to the Lyanneur, retained). The plan only checks the arithmetic and the bounds.
// A transfer that already left the platform is never refunded from here: it needs a reversal, which is a separate and
// explicitly authorised operation.

const EXECUTION = Object.freeze({ enabled: false, reason: 'Exécution des remboursements désactivée : règles définitives à valider.' });

const SCENARIO = Object.freeze({
    BEFORE_START: 'before_start',
    DISPUTE_FULL_CLIENT: 'dispute_full_client',
    PARTIAL_EXPLICIT: 'partial_explicit'
});

function cents(value) {
    if (value == null || value === '') return 0;
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}

function isWhole(value) {
    return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function refuse(code, extra) {
    return { ok: false, code, execution: EXECUTION, ...(extra || {}) };
}

// Same payment, same cumulative target: same key, so Stripe returns the first refund instead of creating a second one.
// A complement has a larger cumulative target, hence its own key.
function planIdempotencyKey(paymentId, cumulativeTargetCents) {
    return `re_payment_${String(paymentId || '')}_cum_${cents(cumulativeTargetCents)}`;
}

// Earlier refunds are assumed to cover the service amount first; only what exceeds it has already returned fee.
function feeStillRefundable({ total, fee, recorded }) {
    const serviceAmount = total - fee;
    const feeAlreadyReturned = recorded > serviceAmount ? Math.min(fee, recorded - serviceAmount) : 0;
    return fee - feeAlreadyReturned;
}

function hasTransfer(payment) {
    const transfer = String(payment.transfer_status || '').toUpperCase();
    return Boolean(payment.stripe_transfer_id)
        || ['TRANSFERRED', 'TRANSFER_PROCESSING', 'REVERSAL_PROCESSING', 'REVERSED', 'PARTIALLY_REVERSED', 'REVERSAL_FAILED'].includes(transfer);
}

/**
 * @param {object} input
 * @param {object} input.payment        payments row
 * @param {string} input.scenario       one of SCENARIO
 * @param {boolean} [input.started]     the service has started (milestone IN_PROGRESS or later)
 * @param {boolean} [input.legitimate]  the cancellation reason was accepted (before_start)
 * @param {string}  [input.disputeResolution] RESOLVED_CLIENT for dispute_full_client
 * @param {object}  [input.stripeCharge] Stripe charge as read from Stripe (amount, amount_refunded), when available
 * @param {object}  [input.split]       explicit split for partial_explicit
 */
function planRefund(input) {
    const { payment, scenario, started = false, legitimate = false, disputeResolution = null, stripeCharge = null, split = null } = input || {};
    if (!payment || !payment.id) return refuse('PAYMENT_MISSING');
    if (!Object.values(SCENARIO).includes(scenario)) return refuse('SCENARIO_UNKNOWN');

    const status = String(payment.payment_status || '').toUpperCase();
    if (status === 'REFUNDED') return refuse('ALREADY_REFUNDED');
    if (hasTransfer(payment)) return refuse('TRANSFER_EXISTS_NEEDS_REVERSAL');
    const disputed = status === 'DISPUTED';
    if (!['SUCCEEDED', 'PARTIALLY_REFUNDED'].includes(status) && !(disputed && scenario !== SCENARIO.BEFORE_START)) {
        return refuse('PAYMENT_NOT_REFUNDABLE', { payment_status: status });
    }
    if (String(payment.stripe_refund_id || '').startsWith('pending_re_') && !String(payment.stripe_refund_id).startsWith('pending_re_after_')) {
        return refuse('REFUND_ALREADY_RESERVED');
    }

    const total = cents(payment.customer_total_cents);
    const fee = cents(payment.customer_fee_cents);
    const provider = cents(payment.provider_net_cents);
    const recorded = cents(payment.amount_refunded_cents);
    if (total <= 0) return refuse('TOTAL_UNAVAILABLE');
    if (recorded > total) return refuse('LEDGER_EXCEEDS_TOTAL');

    // What Stripe says has already left the charge is read-only evidence. A different figure means the ledger must be
    // reconciled first: no refund is planned on top of an unexplained difference.
    let refundable = total - recorded;
    if (stripeCharge) {
        const chargeAmount = cents(stripeCharge.amount);
        const chargeRefunded = cents(stripeCharge.amount_refunded);
        if (chargeAmount && chargeAmount !== total) return refuse('CHARGE_AMOUNT_MISMATCH', { stripe_amount: chargeAmount, ledger_total: total });
        if (chargeRefunded !== recorded) return refuse('LEDGER_MISMATCH_RECONCILE_FIRST', { stripe_refunded: chargeRefunded, ledger_refunded: recorded });
        refundable = Math.min(refundable, (chargeAmount || total) - chargeRefunded);
    }
    if (refundable <= 0) return refuse('NOTHING_REFUNDABLE');

    if (scenario === SCENARIO.BEFORE_START) {
        if (started) return refuse('SERVICE_ALREADY_STARTED');
        if (legitimate !== true) return refuse('CANCELLATION_REASON_NOT_ACCEPTED');
        return ready({ payment, total, fee, recorded, refund: refundable, release: 0, retained: 0, feeRefund: feeStillRefundable({ total, fee, recorded }) });
    }
    if (scenario === SCENARIO.DISPUTE_FULL_CLIENT) {
        if (String(disputeResolution || '').toUpperCase() !== 'RESOLVED_CLIENT') return refuse('DISPUTE_NOT_RESOLVED_FOR_REQUESTER');
        return ready({ payment, total, fee, recorded, refund: refundable, release: 0, retained: 0, feeRefund: feeStillRefundable({ total, fee, recorded }) });
    }

    // partial_explicit
    if (!split || typeof split !== 'object') return refuse('SPLIT_REQUIRED');
    const { refund_cents: refund, release_cents: release, retained_cents: retained, fee_refund_cents: feeRefund, decision_ref: decisionRef } = split;
    if (![refund, release, retained, feeRefund].every(isWhole)) return refuse('SPLIT_INVALID_AMOUNTS');
    if (!String(decisionRef || '').trim()) return refuse('SPLIT_DECISION_REFERENCE_REQUIRED');
    if (refund + release + retained !== total - recorded) {
        return refuse('SPLIT_DOES_NOT_ADD_UP', { expected_sum: total - recorded, received_sum: refund + release + retained });
    }
    if (refund > refundable) return refuse('REFUND_EXCEEDS_REFUNDABLE', { refundable });
    if (feeRefund > fee || feeRefund > refund) return refuse('FEE_REFUND_EXCEEDS_BOUNDS', { fee });
    if (release > provider) return refuse('RELEASE_EXCEEDS_PROVIDER_NET', { provider_net_cents: provider });
    if (refund <= 0) return refuse('NO_REFUND_IN_SPLIT');
    return ready({ payment, total, fee, recorded, refund, release, retained, feeRefund, decisionRef: String(decisionRef).trim(), partial: true });
}

function ready({ payment, total, fee, recorded, refund, release, retained, feeRefund, decisionRef = null, partial = false }) {
    const cumulative = recorded + refund;
    const final = cumulative >= total;
    return {
        ok: true,
        code: 'PLAN_READY',
        execution: EXECUTION,
        payment_id: payment.id,
        refund_cents: refund,
        fee_refund_cents: Math.max(feeRefund, 0),
        release_cents: release,
        retained_cents: retained,
        cumulative_refunded_cents: cumulative,
        // Final state expected once Stripe confirms: REFUNDED only when the whole customer total went back.
        expected_payment_status: final ? 'REFUNDED' : 'PARTIALLY_REFUNDED',
        closes_milestone: final,
        partial,
        decision_ref: decisionRef,
        idempotency_key: planIdempotencyKey(payment.id, cumulative),
        customer_total_cents: total,
        customer_fee_cents: fee
    };
}

module.exports = { planRefund, planIdempotencyKey, SCENARIO, EXECUTION };
