'use strict';

// Accord d'annulation amiable. Les centimes viennent de computeSettlement, le même calcul
// que le règlement de litige déjà validé. Ce module ne crée aucun remboursement ni transfert.

const { computeSettlement } = require('./dispute-settlement');

const TOKEN = /^lyann-cancel:v1:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):(\d{1,2})$/i;
const MONEY_KEYS = ['amount', 'amount_cents', 'refund_cents', 'transfer_cents', 'retained_cents', 'requested_cents'];

function encodeOffer(by, pct) {
    return 'lyann-cancel:v1:' + String(by || '').toLowerCase() + ':' + String(pct);
}

function parseOffer(reason) {
    const line = String(reason || '').split('\n')[0].trim();
    const match = TOKEN.exec(line);
    if (!match) return null;
    const pct = Number(match[2]);
    if (!Number.isInteger(pct) || pct < 0 || pct > 99) return null;
    return { by: match[1].toLowerCase(), pct };
}

function humanReason(reason) {
    const offer = parseOffer(reason);
    if (!offer) return reason || null;
    return offer.pct === 0 ? 'Remboursement intégral' : ('Part du Lyanneur : ' + offer.pct + ' %');
}

function offerFromMilestone(milestone, requesterId) {
    const parsed = parseOffer(milestone && milestone.cancellation_reason);
    if (parsed) return parsed;
    const status = String(milestone && milestone.cancellation_status || '').toUpperCase();
    if (status !== 'REQUESTED' && status !== 'ACCEPTED' && status !== 'REFUSED') return null;
    const by = String(requesterId || '').toLowerCase();
    if (!by) return null;
    return { by, pct: 0, legacy: true };
}

function partyRole(userId, requesterId, providerIds) {
    const id = String(userId || '').toLowerCase();
    if (!id) return null;
    if (id === String(requesterId || '').toLowerCase()) return 'requester';
    const ids = Array.isArray(providerIds) ? providerIds : [providerIds];
    if (ids.some((item) => item && id === String(item).toLowerCase())) return 'provider';
    return null;
}

function mayRespond(userId, offer) {
    if (!offer || !userId) return false;
    return String(offer.by) !== String(userId).toLowerCase();
}

function sameOffer(existing, userId, pct) {
    return !!(existing
        && String(existing.by) === String(userId || '').toLowerCase()
        && existing.pct === pct);
}

function normalizeShare(status, pct) {
    const phase = String(status || '');
    const n = Number(pct);
    if (phase === 'FUNDED') {
        if (pct == null || pct === '' || n === 0) return { ok: true, pct: 0, kind: 'full_refund' };
        return { ok: false, http: 409, code: 'PARTIAL_BEFORE_START' };
    }
    if (phase === 'IN_PROGRESS') {
        if (!Number.isInteger(n) || n < 0 || n > 99) return { ok: false, http: 400, code: 'SHARE_REQUIRED' };
        return { ok: true, pct: n, kind: n === 0 ? 'full_refund' : 'partial' };
    }
    return { ok: false, http: 409, code: 'MILESTONE_NOT_CANCELLABLE' };
}

function readShare(body, status) {
    const source = body && typeof body === 'object' ? body : {};
    if (MONEY_KEYS.some((key) => source[key] != null)) {
        return { ok: false, http: 400, code: 'CLIENT_AMOUNT_FORBIDDEN' };
    }
    const missing = source.provider_pct == null || source.provider_pct === '';
    return normalizeShare(status, missing ? 0 : source.provider_pct);
}

function fullRefundFromTotal(payment) {
    const service = Number(payment && payment.service_amount_cents);
    const fee = Number(payment && payment.customer_fee_cents);
    const total = Number(payment && payment.customer_total_cents);
    if (![service, fee, total].every((value) => Number.isInteger(value) && value >= 0)) return null;
    if (service <= 0 || total !== service + fee) return null;
    return {
        ok: true,
        kind: 'full_refund',
        provider_share_pct: 0,
        requester_share_pct: 100,
        refund_cents: total,
        transfer_cents: 0,
        retained_cents: 0,
        customer_fee_cents: fee,
        commission_cents: 0,
        total_cents: total,
        stripe_called: false
    };
}

function amountsFor(payment, pct) {
    const n = Number(pct);
    if (!Number.isInteger(n) || n < 0 || n > 99) {
        return { ok: false, code: 'SHARE_REQUIRED', stripe_called: false };
    }
    const plan = computeSettlement(payment, n);
    if (plan && plan.ok) {
        return {
            ok: true,
            kind: n === 0 ? 'full_refund' : 'partial',
            provider_share_pct: plan.provider_share_pct,
            requester_share_pct: plan.requester_share_pct,
            refund_cents: plan.refund_cents,
            transfer_cents: plan.transfer_cents,
            retained_cents: plan.retained_cents,
            customer_fee_cents: plan.customer_fee_cents,
            commission_cents: plan.commission_cents,
            total_cents: plan.total_cents,
            stripe_called: false
        };
    }
    if (n === 0) {
        const fallback = fullRefundFromTotal(payment);
        if (fallback) return fallback;
    }
    return { ok: false, code: (plan && plan.code) || 'AMOUNTS_UNREADABLE', stripe_called: false };
}

function publicPlan(plan) {
    if (!plan || plan.ok !== true) return { stripe_called: false };
    return {
        provider_share_pct: plan.provider_share_pct,
        refund_cents: plan.refund_cents,
        transfer_cents: plan.transfer_cents,
        retained_cents: plan.retained_cents,
        customer_fee_cents: plan.customer_fee_cents,
        stripe_called: false
    };
}

function amicableFullRefundBlocked(milestone, requesterId) {
    const offer = offerFromMilestone(milestone, requesterId);
    if (!offer || offer.pct === 0) return null;
    if (String(milestone && milestone.cancellation_status || '').toUpperCase() !== 'ACCEPTED') return null;
    return {
        http: 409,
        code: 'PARTIAL_AGREEMENT',
        error: 'L’accord porte sur une rémunération partielle. Le remboursement intégral n’est pas lancé.'
    };
}

module.exports = {
    encodeOffer,
    parseOffer,
    humanReason,
    offerFromMilestone,
    partyRole,
    mayRespond,
    sameOffer,
    normalizeShare,
    readShare,
    amountsFor,
    publicPlan,
    amicableFullRefundBlocked
};
