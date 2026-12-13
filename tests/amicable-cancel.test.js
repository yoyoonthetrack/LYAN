'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('path');
const {
    encodeOffer,
    parseOffer,
    humanReason,
    offerFromMilestone,
    partyRole,
    mayRespond,
    sameOffer,
    readShare,
    amountsFor,
    amicableFullRefundBlocked
} = require('../api/amicable-cancel');
const { classifyPreTransferRefundBusiness, raiseDisputeDecision } = require('../api/stripe-policy');
const { missionCard, amicableAmounts, amicableConfirmCopy, openPartialShare } = require('../quote-payment-eligibility.js');
const dossier = require('../mission-dossier.js');

const requester = '7fc0945b-3fda-43cc-8c62-b2490bda7927';
const provider = '960eea7d-1111-4111-8111-111111111111';

function payment10() {
    return {
        id: 'pay-10',
        milestone_id: 'milestone-1',
        payment_status: 'SUCCEEDED',
        transfer_status: 'PENDING_VALIDATION',
        service_amount_cents: 1000,
        customer_fee_cents: 149,
        customer_total_cents: 1149,
        provider_fee_cents: 50,
        provider_net_cents: 950,
        fee_policy_version: 'v2_5_5',
        stripe_funds: 'live'
    };
}

function quote(overrides) {
    return Object.assign({
        id: 'quote-1',
        status: 'ACCEPTED',
        requester_id: requester,
        provider_id: provider,
        mission_id: 'mission-1',
        mission_status: 'AGREED',
        description: 'Prestation',
        total_amount: 10,
        fee_policy_version: 'v2_5_5',
        payments: [payment10()],
        milestones: [{ id: 'milestone-1', title: 'Prestation', status: 'FUNDED', amount: 10 }]
    }, overrides || {});
}

test('a 10 € agreement reuses the validated settlement cents and calls no Stripe', () => {
    const full = amountsFor(payment10(), 0);
    assert.equal(full.kind, 'full_refund');
    assert.equal(full.refund_cents, 1149);
    assert.equal(full.transfer_cents, 0);
    assert.equal(full.retained_cents, 0);
    assert.equal(full.customer_fee_cents, 149);
    assert.equal(full.stripe_called, false);
    const partial = amountsFor(payment10(), 30);
    assert.equal(partial.kind, 'partial');
    assert.equal(partial.refund_cents, 700);
    assert.equal(partial.transfer_cents, 285);
    assert.equal(partial.retained_cents, 164);
    assert.equal(partial.stripe_called, false);
    assert.equal(partial.refund_cents + partial.transfer_cents + partial.retained_cents, 1149);
    assert.equal(amountsFor(payment10(), 100).ok, false);
    assert.deepEqual(amicableAmounts(payment10(), 0, 'v2_5_5'), {
        ok: true,
        kind: 'full_refund',
        provider_share_pct: 0,
        refund_cents: 1149,
        transfer_cents: 0,
        retained_cents: 0,
        customer_fee_cents: 149,
        total_cents: 1149
    });
    const shown = amicableAmounts(payment10(), 30, 'v2_5_5');
    assert.equal(shown.refund_cents, partial.refund_cents);
    assert.equal(shown.transfer_cents, partial.transfer_cents);
    assert.equal(shown.retained_cents, partial.retained_cents);
    const moduleSrc = fs.readFileSync(path.join(__dirname, '../api/amicable-cancel.js'), 'utf8');
    assert.doesNotMatch(moduleSrc, /refunds\.create|transfers\.create/);
});

test('either party can ask, only the other can accept, and the client cannot set the cents', () => {
    assert.equal(partyRole(requester, requester, provider), 'requester');
    assert.equal(partyRole(provider, requester, provider), 'provider');
    assert.equal(partyRole('someone-else', requester, provider), null);
    const offer = parseOffer(encodeOffer(requester, 30));
    assert.equal(mayRespond(provider, offer), true);
    assert.equal(mayRespond(requester, offer), false);
    assert.equal(sameOffer(offer, requester, 30), true);
    assert.equal(sameOffer(offer, requester, 0), false);
    assert.equal(readShare({ provider_pct: 30, refund_cents: 1 }, 'IN_PROGRESS').code, 'CLIENT_AMOUNT_FORBIDDEN');
    assert.equal(readShare({ provider_pct: 30 }, 'FUNDED').code, 'PARTIAL_BEFORE_START');
    assert.equal(readShare({}, 'FUNDED').pct, 0);
    assert.equal(readShare({ provider_pct: 30 }, 'IN_PROGRESS').pct, 30);
    assert.equal(readShare({}, 'PENDING').code, 'MILESTONE_NOT_CANCELLABLE');
    const legacy = offerFromMilestone({ cancellation_status: 'REQUESTED' }, requester);
    assert.equal(legacy.pct, 0);
    assert.equal(mayRespond(provider, legacy), true);
    assert.equal(mayRespond(requester, legacy), false);
    assert.equal(humanReason(encodeOffer(provider, 0)), 'Remboursement intégral');
    assert.equal(humanReason(encodeOffer(provider, 30)), 'Part du Lyanneur : 30 %');
});

test('a funded refund needs both parties, and a partial agreement cannot take the full refund route', () => {
    assert.equal(classifyPreTransferRefundBusiness({
        payment: payment10(),
        milestone: { status: 'FUNDED' },
        mission: { status: 'AGREED' }
    }).code, 'BUSINESS_POLICY_REQUIRED');
    assert.equal(classifyPreTransferRefundBusiness({
        payment: payment10(),
        milestone: { status: 'FUNDED', cancellation_status: 'ACCEPTED' },
        mission: { status: 'AGREED' },
        providerConsented: true
    }).decision, 'AUTO_ELIGIBLE');
    const blocked = amicableFullRefundBlocked({
        status: 'IN_PROGRESS',
        cancellation_status: 'ACCEPTED',
        cancellation_reason: encodeOffer(requester, 30)
    }, requester);
    assert.equal(blocked.code, 'PARTIAL_AGREEMENT');
    assert.equal(amicableFullRefundBlocked({
        status: 'FUNDED',
        cancellation_status: 'ACCEPTED',
        cancellation_reason: encodeOffer(provider, 0)
    }, requester), null);
    const payment = {
        payment_status: 'SUCCEEDED',
        transfer_status: 'PENDING_VALIDATION',
        stripe_transfer_id: null,
        client_validated_at: null
    };
    assert.equal(raiseDisputeDecision({
        authUid: provider,
        requesterId: requester,
        providerId: provider,
        milestone: { status: 'IN_PROGRESS' },
        payment
    }).action, 'forbidden');
    assert.equal(raiseDisputeDecision({
        authUid: provider,
        requesterId: requester,
        providerId: provider,
        milestone: { status: 'IN_PROGRESS', cancellation_status: 'REFUSED' },
        payment
    }).action, 'freeze');
    assert.equal(raiseDisputeDecision({
        authUid: requester,
        requesterId: requester,
        providerId: provider,
        milestone: { status: 'FUNDED', cancellation_status: 'REFUSED' },
        payment
    }).action, 'freeze');
});

test('the card shows the cents before confirmation and keeps the simple cancel before payment', () => {
    const unpaid = quote({
        payments: [],
        milestones: [{ id: 'milestone-1', title: 'Prestation', status: 'PENDING', amount: 10 }]
    });
    assert.equal(missionCard(unpaid, requester, 'active', { cancelOk: true }).actions.some((action) => action.id === 'cancel_mission'), true);
    assert.equal(missionCard(unpaid, provider, 'active', { cancelOk: true }).actions.some((action) => action.id === 'cancel_mission'), true);

    const funded = quote();
    const requesterWaiting = missionCard(funded, requester, 'active');
    assert.equal(requesterWaiting.status, 'En attente du professionnel');
    assert.equal(requesterWaiting.actions.some((action) => action.id === 'refund'), false);
    assert.equal(requesterWaiting.actions.some((action) => action.id === 'request_cancel'), true);
    assert.match(requesterWaiting.actions.find((action) => action.id === 'request_cancel').confirmCopy, /Remboursement intégral : 11,49 €/);
    assert.match(requesterWaiting.actions.find((action) => action.id === 'request_cancel').confirmCopy, /Frais de service LYANN remboursés : 1,49 €/);
    const providerFunded = missionCard(funded, provider, 'active');
    assert.equal(providerFunded.actions[0].id, 'start');
    assert.equal(providerFunded.actions.some((action) => action.id === 'request_cancel'), true);

    const started = quote({
        milestones: [{ id: 'milestone-1', title: 'Prestation', status: 'IN_PROGRESS', amount: 10 }]
    });
    const requesterStarted = missionCard(started, requester, 'active');
    assert.equal(requesterStarted.actions[0].id, 'request_cancel');
    assert.equal(requesterStarted.actions.some((action) => action.id === 'request_partial'), true);
    const partialCopy = amicableConfirmCopy(started, started.milestones[0], 30, 'request');
    assert.match(partialCopy, /Remboursement au demandeur : 7,00 €/);
    assert.match(partialCopy, /Rémunération nette du prestataire : 2,85 €/);
    assert.match(partialCopy, /Conservé par LYANN : 1,64 €/);
    assert.match(partialCopy, /Aucun virement ne part/);

    const askedByProvider = quote({
        milestones: [{
            id: 'milestone-1',
            title: 'Prestation',
            status: 'FUNDED',
            amount: 10,
            cancellation_status: 'REQUESTED',
            cancellation_reason: encodeOffer(provider, 0)
        }]
    });
    const askedByRequester = quote({
        milestones: [{
            id: 'milestone-1',
            title: 'Prestation',
            status: 'FUNDED',
            amount: 10,
            cancellation_status: 'REQUESTED',
            cancellation_reason: encodeOffer(requester, 0)
        }]
    });
    const requesterAfterAsk = missionCard(askedByRequester, requester, 'active');
    const providerAsked = missionCard(askedByRequester, provider, 'active');
    assert.equal(requesterAfterAsk.status, 'Annulation demandée');
    assert.equal(requesterAfterAsk.actions.length, 0);
    assert.equal(providerAsked.status, 'Annulation demandée');
    assert.deepEqual(providerAsked.actions.map((action) => action.id), ['accept_cancel', 'refuse_cancel']);
    assert.equal(providerAsked.actions.some((action) => action.id === 'start'), false);

    assert.equal(missionCard(askedByProvider, requester, 'active').actions[0].id, 'accept_cancel');
    assert.match(missionCard(askedByProvider, requester, 'active').context, /11,49 €/);
    assert.equal(missionCard(askedByProvider, provider, 'active').actions.length, 0);

    const refused = quote({
        milestones: [{
            id: 'milestone-1',
            title: 'Prestation',
            status: 'IN_PROGRESS',
            amount: 10,
            cancellation_status: 'REFUSED'
        }]
    });
    assert.equal(missionCard(refused, requester, 'active').actions.some((action) => action.id === 'report'), true);
    assert.equal(missionCard(refused, provider, 'active').actions.some((action) => action.id === 'report'), true);
    assert.equal(missionCard(refused, provider, 'active').actions[0].id, 'done');

    const agreed = quote({
        milestones: [{
            id: 'milestone-1',
            title: 'Prestation',
            status: 'IN_PROGRESS',
            amount: 10,
            cancellation_status: 'ACCEPTED',
            cancellation_reason: encodeOffer(requester, 30)
        }]
    });
    const agreedCard = missionCard(agreed, requester, 'active');
    assert.equal(agreedCard.status, 'Répartition à confirmer');
    assert.equal(agreedCard.actions[0].id, 'confirm_partial');
    assert.equal(agreedCard.actions.some((action) => action.id === 'refund'), false);
    assert.match(agreedCard.context, /7,00 €/);
    assert.match(agreedCard.context, /2,85 €/);
    assert.match(agreedCard.context, /1,64 €/);
    assert.match(agreedCard.context, /Ces montants partent dès cette confirmation/);
    const providerAgreed = missionCard(agreed, provider, 'active');
    assert.equal(providerAgreed.actions.some((action) => action.id === 'confirm_partial'), false);
    assert.match(providerAgreed.context, /Le demandeur confirme pour lancer ces montants/);

    const askedPartial = quote({
        mission_status: 'AGREED',
        milestones: [{
            id: 'milestone-1',
            title: 'Courses',
            status: 'IN_PROGRESS',
            amount: 10,
            cancellation_status: 'REQUESTED',
            cancellation_reason: encodeOffer(provider, 30)
        }]
    });
    const requesterPending = missionCard(askedPartial, requester, 'active');
    const providerPending = missionCard(askedPartial, provider, 'active');
    assert.equal(requesterPending.status, 'Annulation demandée');
    assert.deepEqual(requesterPending.actions.map((action) => action.id), ['accept_cancel', 'refuse_cancel']);
    assert.equal(requesterPending.actions.some((action) => action.id === 'confirm_partial'), false);
    assert.equal(providerPending.actions.length, 0);
    assert.equal(providerPending.actions.some((action) => action.id === 'confirm_partial'), false);
    assert.equal(providerPending.actorToAct, 'requester');
    for (const card of [requesterPending, providerPending]) {
        assert.match(card.context, /Remboursement au demandeur : 7,00 €/);
        assert.match(card.context, /Rémunération nette du prestataire : 2,85 €/);
        assert.match(card.context, /Conservé par LYANN : 1,64 €/);
        assert.doesNotMatch(card.context, /traitement manuel/);
        assert.doesNotMatch(card.context, /remboursement intégral, frais de service LYANN compris/);
    }
    assert.match(providerPending.context, /En attente de l’autre personne/);
    const share = openPartialShare(askedPartial);
    assert.equal(share.plan.refund_cents, 700);
    assert.equal(share.plan.transfer_cents, 285);
    assert.equal(share.plan.retained_cents, 164);
    assert.equal(dossier.dossierStatus({
        mission: { status: 'AGREED' },
        quotes: [{ status: 'ACCEPTED', milestones: askedPartial.milestones }]
    }).label, 'En cours');
    assert.equal(dossier.nextActionLabel('payment_secured', 'lyanneur', askedPartial), 'Annulation en attente');
    assert.equal(dossier.nextActionLabel('payment_secured', 'requester', askedPartial), 'Annulation en attente');

    const server = fs.readFileSync(path.join(__dirname, '../api/server.js'), 'utf8');
    const requestRoute = server.split("app.post('/v1/milestones/request-cancel'")[1].split("app.post('/v1/milestones/decide-cancel'")[0];
    const decideRoute = server.split("app.post('/v1/milestones/decide-cancel'")[1].split("app.post('/v1/payments/validate-and-transfer'")[0];
    assert.doesNotMatch(requestRoute, /refunds\.create|transfers\.create/);
    assert.doesNotMatch(decideRoute, /refunds\.create|transfers\.create/);
    assert.match(server, /amicableFullRefundBlocked/);
    assert.match(server, /readShare\(req\.body/);
    assert.match(server, /stripe_called: false/);
    const chat = fs.readFileSync(path.join(__dirname, '../chat-logic.js'), 'utf8');
    assert.match(chat, /confirmPartialShare/);
    assert.doesNotMatch(chat, /refunds\.create|transfers\.create/);
});
