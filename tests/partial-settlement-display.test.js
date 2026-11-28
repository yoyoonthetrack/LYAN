'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const policy = require('../finance-policy-ui');
const quotes = require('../quote-payment-eligibility');

const root = path.join(__dirname, '..');

const partial = {
    id: 'p70',
    requester_id: 'client',
    provider_id: 'helper',
    payment_status: 'PARTIALLY_REFUNDED',
    transfer_status: 'TRANSFERRED',
    stripe_transfer_id: 'tr_test',
    customer_total_cents: 18900,
    amount_refunded_cents: 5400,
    service_amount_cents: 18000,
    customer_fee_cents: 900,
    provider_fee_cents: 900,
    provider_fee_reversed_cents: 270,
    provider_net_cents: 17100,
    provider_net_reversed_cents: 5130,
    provider_share_pct: 10
};

function line(userId, pay) {
    return policy.ledgerLines(userId, [pay])[0];
}

test('règlement 70/30 : le demandeur voit le paiement, le remboursement et le reste', () => {
    const view = line('client', partial);
    assert.equal(view.label, 'Mission clôturée partiellement');
    assert.equal(view.cents, 18900);
    assert.equal(view.refundedCents, 5400);
    assert.match(view.detail, /Paiement initial 189,00 €/);
    assert.match(view.detail, /Montant remboursé 54,00 €/);
    assert.match(view.detail, /Montant non remboursé 135,00 €/);
    assert.doesNotMatch(view.detail, /Gain attendu/);
});

test('règlement 70/30 : le Lyanneur voit le transfert et la commission retenus', () => {
    const view = line('helper', partial);
    assert.equal(view.label, 'Règlement partiel terminé');
    assert.equal(view.cents, 11970);
    assert.equal(view.commissionKeptCents, 630);
    assert.match(view.detail, /Montant transféré 119,70 €/);
    assert.match(view.detail, /Commission retenue 6,30 €/);
    assert.doesNotMatch(view.label + view.detail, /Gain attendu/);
    assert.doesNotMatch(view.label + view.detail, /À recevoir/);
    const summary = policy.dossierSummary('helper', {
        requester_id: 'client',
        provider_id: 'helper',
        milestones: [{ id: 'm', title: 'Aide', amount: 180, status: 'RELEASED' }],
        payments: [Object.assign({ milestone_id: 'm' }, partial)]
    });
    assert.match(summary, /Règlement partiel terminé/);
    assert.match(summary, /119,70 €/);
    assert.doesNotMatch(summary, /Gain attendu/);
    assert.doesNotMatch(summary, /à recevoir/);
});

test('sans les montants du grand livre, aucun pourcentage n’est inventé', () => {
    const incomplete = Object.assign({}, partial);
    delete incomplete.provider_net_reversed_cents;
    delete incomplete.provider_fee_reversed_cents;
    const view = line('helper', incomplete);
    assert.equal(view.label, 'Règlement partiel terminé');
    assert.equal(view.cents, null);
    assert.match(view.detail, /indisponible/);
    assert.notEqual(view.cents, 11970);
    assert.doesNotMatch(view.label, /Gain attendu/);
});

test('remboursement intégral et transfert normal gardent leurs libellés', () => {
    const refunded = line('client', {
        id: 'full',
        requester_id: 'client',
        provider_id: 'helper',
        payment_status: 'REFUNDED',
        customer_total_cents: 18900,
        amount_refunded_cents: 18900,
        provider_net_cents: 17100,
        provider_net_reversed_cents: 17100,
        provider_fee_cents: 900,
        provider_fee_reversed_cents: 900
    });
    assert.equal(refunded.label, 'Remboursé');
    assert.equal(refunded.cents, 18900);
    assert.match(refunded.detail, /Montant non remboursé 0,00 €/);

    const provider = line('helper', {
        id: 'zero',
        requester_id: 'client',
        provider_id: 'helper',
        payment_status: 'REFUNDED',
        transfer_status: 'NOT_STARTED',
        customer_total_cents: 18900,
        amount_refunded_cents: 18900,
        provider_net_cents: 17100,
        provider_net_reversed_cents: 17100,
        provider_fee_cents: 900,
        provider_fee_reversed_cents: 900
    });
    assert.equal(provider.label, 'Remboursé');
    assert.equal(provider.cents, 0);
    assert.match(provider.detail, /Montant transféré 0,00 €/);
    assert.doesNotMatch(provider.label, /Gain attendu/);

    const untransferred = line('helper', {
        id: 'cancel',
        requester_id: 'client',
        provider_id: 'helper',
        payment_status: 'REFUNDED',
        transfer_status: 'PENDING_VALIDATION',
        customer_total_cents: 2149,
        amount_refunded_cents: 2149,
        provider_net_cents: 1900,
        provider_net_reversed_cents: 0,
        provider_fee_cents: 100,
        provider_fee_reversed_cents: 0
    });
    assert.equal(untransferred.cents, 0);
    assert.match(untransferred.detail, /Montant transféré 0,00 €/);
    assert.match(untransferred.detail, /Commission retenue 0,00 €/);

    const transferred = line('helper', {
        id: 'ok',
        requester_id: 'client',
        provider_id: 'helper',
        payment_status: 'SUCCEEDED',
        transfer_status: 'TRANSFERRED',
        stripe_transfer_id: 'tr_ok',
        provider_net_cents: 17100,
        provider_net_reversed_cents: 0,
        provider_fee_cents: 900,
        provider_fee_reversed_cents: 0,
        customer_total_cents: 18900
    });
    assert.equal(transferred.label, 'Transfert Stripe créé — versement bancaire non confirmé');
    assert.equal(transferred.cents, 17100);
    assert.doesNotMatch(transferred.label, /Gain attendu/);

    const waiting = line('helper', {
        id: 'wait',
        requester_id: 'client',
        provider_id: 'helper',
        payment_status: 'SUCCEEDED',
        transfer_status: 'PENDING_VALIDATION',
        provider_net_cents: 1746
    });
    assert.equal(waiting.label, 'À recevoir — versement pas encore confirmé');
});

test('le dossier clos reprend le libellé du règlement partiel', () => {
    const quote = {
        id: 'q',
        status: 'ACCEPTED',
        requester_id: 'client',
        provider_id: 'helper',
        description: 'Aide',
        total_amount: 180,
        milestones: [{ id: 'm', title: 'Aide', amount: 180, status: 'RELEASED' }],
        payments: [Object.assign({ milestone_id: 'm' }, partial)]
    };
    assert.equal(quotes.missionCard(quote, 'client', 'active').status, 'Mission clôturée partiellement');
    assert.equal(quotes.missionCard(quote, 'helper', 'active').status, 'Règlement partiel terminé');
    const refundedQuote = {
        id: 'q2',
        status: 'ACCEPTED',
        requester_id: 'client',
        provider_id: 'helper',
        description: 'Aide',
        total_amount: 180,
        milestones: [{ id: 'm', title: 'Aide', amount: 180, status: 'CANCELLED' }],
        payments: [{ id: 'r', milestone_id: 'm', requester_id: 'client', provider_id: 'helper', payment_status: 'REFUNDED', customer_total_cents: 18900 }]
    };
    assert.equal(quotes.missionCard(refundedQuote, 'client', 'active').status, 'Mission annulée et remboursée');
    assert.equal(quotes.missionCard(refundedQuote, 'helper', 'active').status, 'Mission annulée et remboursée');
});

test('les vues lisent les colonnes du grand livre', () => {
    const script = fs.readFileSync(path.join(root, 'script.js'), 'utf8');
    const repo = fs.readFileSync(path.join(root, 'messaging-repository.js'), 'utf8');
    assert.match(script, /provider_net_reversed_cents/);
    assert.match(script, /if \(line\.detail\) return line\.detail/);
    assert.match(repo, /provider_fee_reversed_cents/);
    assert.doesNotMatch(fs.readFileSync(path.join(root, 'finance-policy-ui.js'), 'utf8'), /provider_share_pct/);
});
