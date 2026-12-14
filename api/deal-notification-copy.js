'use strict';
// In-app notification wording for money events and dispute decisions. No push.
// Idempotence comes from the unique index (user_id, type, entity_id) on notifications:
// one type per event, one entity id per milestone.
// Wording rule: only what the server has confirmed. A Stripe Connect transfer is never announced as money
// that reached a bank account, and a refund is never announced before Stripe confirms it.

function eurosFromCents(cents) {
    const value = Number(cents);
    if (!Number.isFinite(value) || value <= 0) return '';
    return (value / 100).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
}

// Stripe confirmed the charge (payment_intent.succeeded applied server-side). The amounts come from the payment row
// (customer_total_cents for the requester, provider_net_cents for the provider), never from a literal.
// The provider is told what they will receive "after validation and release": nothing is released yet.
function paymentSecuredCopy({ role, totalCents, netCents, milestoneTitle } = {}) {
    const title = String(milestoneTitle == null ? '' : milestoneTitle).replace(/\s+/g, ' ').trim().slice(0, 120);
    const target = title ? 'le jalon ' + title : 'cette étape';
    if (role === 'provider') {
        const net = eurosFromCents(netCents);
        return {
            type: 'MISSION_PAYMENT_SECURED',
            title: 'Fonds sécurisés',
            body: 'Les fonds ' + (title ? 'du jalon ' + title : 'de cette étape') + ' sont sécurisés.'
                + (net ? ' Vous recevrez ' + net + ' après validation et libération, sous réserve des conditions applicables.'
                    : ' Le versement aura lieu après validation et libération, sous réserve des conditions applicables.')
        };
    }
    const total = eurosFromCents(totalCents);
    return {
        type: 'MISSION_PAYMENT_SECURED',
        title: 'Paiement sécurisé',
        body: 'Votre paiement' + (total ? ' de ' + total : '') + ' est sécurisé pour ' + target + '.'
    };
}

// Provider: the transfer to the Connect account is recorded server-side.
function fundsReleasedCopy({ netCents } = {}) {
    const amount = eurosFromCents(netCents);
    return {
        type: 'MISSION_PAYMENT_RELEASED',
        title: 'Fonds libérés',
        body: (amount ? 'Le paiement de ' + amount : 'Le paiement de cette étape')
            + ' a été libéré vers votre compte de versement. Le transfert est confirmé.'
    };
}

// Requester: Stripe confirmed the refund. Provider: the stage was refunded to the requester.
function refundConfirmedCopy({ role, cents, partial } = {}) {
    if (role === 'provider') {
        return {
            type: partial ? 'MISSION_REFUND_PARTIAL' : 'MISSION_REFUNDED',
            title: partial ? 'Remboursement partiel' : 'Étape remboursée',
            body: partial
                ? 'Une partie du paiement de cette étape a été remboursée au demandeur.'
                : 'Le paiement de cette étape a été remboursé au demandeur. Aucun versement ne vous est dû pour cette étape.'
        };
    }
    const amount = eurosFromCents(cents);
    if (partial) {
        return {
            type: 'MISSION_REFUND_PARTIAL',
            title: 'Remboursement partiel confirmé',
            body: 'Le remboursement partiel' + (amount ? ' de ' + amount : '') + ' est confirmé par notre prestataire de paiement.'
        };
    }
    return {
        type: 'MISSION_REFUND_CONFIRMED',
        title: 'Remboursement confirmé',
        body: 'Le remboursement' + (amount ? ' de ' + amount : '') + ' est confirmé par notre prestataire de paiement.'
    };
}

const FROZEN = 'Les fonds restent gelés.';

// One type per decision, so a dispute that goes "en examen" then "résolu" notifies twice, and a replay never does.
function disputeDecisionCopy(action, role) {
    const isRequester = role === 'requester';
    switch (action) {
    case 'under_review':
    case 'keep_frozen':
        return {
            type: 'MISSION_DISPUTE_REVIEW',
            title: 'Litige en cours d’examen',
            body: (isRequester ? 'LYANN examine votre litige. ' : 'LYANN examine le litige ouvert sur cette étape. ') + FROZEN
        };
    case 'resolve_client':
        return {
            type: 'MISSION_DISPUTE_RESOLVED_CLIENT',
            title: isRequester ? 'Litige : décision en votre faveur' : 'Litige : décision en faveur du demandeur',
            body: (isRequester ? 'LYANN a tranché en votre faveur. ' : 'LYANN a tranché en faveur du demandeur. ')
                + FROZEN + ' Aucun remboursement n’a encore été exécuté.'
        };
    case 'resolve_provider':
        // The requester also receives WORK_TO_VALIDATE when the stage goes back to validation. That message says the
        // work is waiting; this one explains why, so the decision is never silent. The two types are distinct, so the
        // one-notification-per-type-and-dossier index keeps each of them unique.
        if (isRequester) {
            return {
                type: 'MISSION_DISPUTE_RESOLVED_PROVIDER',
                title: 'Litige tranché en faveur du Lyanneur',
                body: 'Après examen, LYANN a donné raison au Lyanneur. Aucun fonds n’est libéré sans votre validation : vérifiez la prestation puis validez-la pour libérer le paiement.'
            };
        }
        return {
            type: 'MISSION_DISPUTE_RESOLVED_PROVIDER',
            title: 'Litige : décision en votre faveur',
            body: 'LYANN a tranché en votre faveur. Le demandeur peut maintenant valider la prestation pour libérer les fonds.'
        };
    case 'resolve_partial':
        return {
            type: 'MISSION_DISPUTE_RESOLVED_PARTIAL',
            title: 'Litige : décision partielle',
            body: 'LYANN a rendu une décision partielle. ' + FROZEN + ' Le règlement n’a pas encore été exécuté.'
        };
    default:
        return null;
    }
}

// Répartition d'un litige. Deux moments, un type chacun : la décision (fonds encore gelés) puis l'exécution confirmée.
// Seuls les montants enregistrés par le serveur sont annoncés ; un versement n'est jamais présenté comme arrivé en banque.
function settlementCopy(phase, role, plan) {
    if (!plan) return null;
    const isRequester = role === 'requester';
    const refund = eurosFromCents(plan.refund_cents);
    const transfer = eurosFromCents(plan.transfer_cents);
    const pct = Number(plan.provider_share_pct);
    const requesterPct = 100 - pct;
    if (phase === 'decided') {
        const split = pct + ' % pour le Lyanneur, ' + requesterPct + ' % pour le demandeur';
        let detail;
        if (isRequester) detail = refund ? 'Vous serez remboursé de ' + refund + '.' : 'Aucun remboursement n’est prévu.';
        else detail = transfer ? 'Vous recevrez ' + transfer + ' après la commission LYANN' + (Number.isFinite(Number(plan.commission_percent)) ? ' de ' + Number(plan.commission_percent) + ' %' : '') + '.' : 'Aucun versement n’est prévu pour vous.';
        return {
            type: 'MISSION_DISPUTE_SETTLEMENT_DECIDED',
            title: 'Litige : répartition décidée',
            body: 'LYANN a décidé la répartition suivante : ' + split + '. ' + detail
                + ' Les fonds restent gelés jusqu’à l’exécution du règlement.'
        };
    }
    if (phase === 'executed') {
        if (isRequester) {
            return {
                type: 'MISSION_DISPUTE_SETTLEMENT_EXECUTED',
                title: 'Litige : règlement exécuté',
                body: (refund ? 'Le remboursement de ' + refund + ' est confirmé par notre prestataire de paiement. ' : '')
                    + (transfer ? 'Le Lyanneur reçoit le solde attribué par la décision.' : 'La décision est entièrement exécutée.')
            };
        }
        return {
            type: 'MISSION_DISPUTE_SETTLEMENT_EXECUTED',
            title: 'Litige : règlement exécuté',
            body: transfer
                ? 'Le versement de ' + transfer + ' vers votre compte de versement est confirmé. Le solde a été remboursé au demandeur.'
                : 'La décision est exécutée : le paiement a été remboursé au demandeur et aucun versement ne vous est dû pour cette étape.'
        };
    }
    return null;
}

module.exports = { eurosFromCents, paymentSecuredCopy, fundsReleasedCopy, refundConfirmedCopy, disputeDecisionCopy, settlementCopy };
