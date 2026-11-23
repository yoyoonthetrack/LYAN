'use strict';
// Présentation financière d'un dossier : actif à financer / sécurisé / libéré / remboursé / historique des jalons annulés.
// Fonctions de lecture seule : elles ne calculent aucune règle (frais = forecastMilestoneCharge ou paiement enregistré).
const assert = require('node:assert/strict');
const { test } = require('node:test');
const P = require('../finance-policy-ui.js');

const ms = (id, amount, status, title) => ({ id, title: title || id, amount, status });
const pay = (milestone, service, fee, extra = {}) => ({
    milestone_id: milestone, payment_status: 'SUCCEEDED', service_amount_cents: service, customer_fee_cents: fee,
    customer_total_cents: service + fee, amount_refunded_cents: 0, customer_fee_refunded_cents: 0, ...extra
});

test('exemple du dossier : 300 libéré, 450 sécurisé, 200 à financer (frais 6 €, total 206 €)', () => {
    const quote = {
        milestones: [ms('m1', 300, 'RELEASED'), ms('m2', 450, 'FUNDED'), ms('m3', 200, 'PENDING')],
        payments: [pay('m1', 30000, 900), pay('m2', 45000, 1350)]
    };
    const b = P.dossierBreakdown(quote);
    assert.equal(b.released.serviceCents, 30000);
    assert.equal(b.secured.serviceCents, 45000);
    assert.deepEqual({ s: b.remaining.serviceCents, f: b.remaining.feeCents, t: b.remaining.totalCents }, { s: 20000, f: 600, t: 20600 });
    assert.equal(b.refunded.count, 0);
    assert.equal(b.cancelled.length, 0);
    const forecast = P.forecastQuoteCharges(quote.milestones);
    assert.deepEqual([forecast.serviceCents, forecast.customerFeeCents, forecast.customerTotalCents], [95000, 2850, 97850]);
});

test('le total du jalon vient de la logique existante ; sans montant valide rien n\'est inventé', () => {
    assert.deepEqual(P.payableTotalForMilestone({ amount: 200 }), { serviceCents: 20000, feeCents: 600, totalCents: 20600 });
    assert.deepEqual(P.payableTotalForMilestone({ amount: 1 }), { serviceCents: 100, feeCents: 149, totalCents: 249 }, 'minimum 1,49 € appliqué par la logique existante');
    assert.equal(P.payableTotalForMilestone({ amount: 0 }), null);
    assert.equal(P.payableTotalForMilestone({ amount: null }), null);
    assert.equal(P.payableTotalForMilestone({ amount: 'abc' }), null);
    assert.equal(P.payableTotalForMilestone(null), null);
    for (const amount of [0.01, 1, 49.5, 200, 450, 1000]) {
        const mine = P.payableTotalForMilestone({ amount });
        const reference = P.forecastMilestoneCharge(amount);
        assert.equal(mine.totalCents, reference.customerTotalCents);
        assert.equal(mine.feeCents, reference.customerFeeCents);
        assert.equal(mine.serviceCents + mine.feeCents, mine.totalCents);
    }
});

test('jalon annulé payé puis remboursé : reste dans l\'historique, remboursement distingué, jamais dans le reste à financer', () => {
    const quote = {
        milestones: [ms('m1', 300, 'FUNDED'), ms('m2', 120, 'CANCELLED', 'Option terrasse'), ms('m3', 80, 'CANCELLED', 'Peinture couloir')],
        payments: [pay('m1', 30000, 900), pay('m2', 12000, 360, { payment_status: 'REFUNDED', amount_refunded_cents: 12000, customer_fee_refunded_cents: 0 })]
    };
    const b = P.dossierBreakdown(quote);
    assert.equal(b.active.length, 1);
    assert.equal(b.cancelled.length, 2);
    assert.equal(b.remaining.count, 0, 'un jalon annulé n\'est jamais à financer');
    assert.equal(b.secured.serviceCents, 30000);
    assert.equal(b.refunded.totalCents, 12000);
    assert.equal(b.refunded.feeCents, 0, 'les frais conservés ne sont pas comptés comme remboursés');
    const paid = b.cancelled.find((line) => line.id === 'm2');
    assert.equal(paid.paid, true);
    assert.equal(paid.paidTotalCents, 12360);
    assert.equal(paid.refundedTotalCents, 12000);
    const unpaid = b.cancelled.find((line) => line.id === 'm3');
    assert.equal(unpaid.paid, false);
});

test('remboursement non encore confirmé : jamais présenté comme remboursé', () => {
    const quote = { milestones: [ms('m1', 120, 'CANCELLED')], payments: [pay('m1', 12000, 360)] };
    const b = P.dossierBreakdown(quote);
    assert.equal(b.refunded.count, 0);
    assert.equal(b.refunded.totalCents, 0);
    assert.equal(b.cancelled[0].paid, true);
    assert.equal(b.cancelled[0].refundRecorded, false);
});

test('statut remboursé sans détail = total payé ; remboursement partiel sans détail = montant inconnu (non inventé)', () => {
    const full = P.dossierBreakdown({ milestones: [ms('m1', 100, 'CANCELLED')], payments: [{ milestone_id: 'm1', payment_status: 'REFUNDED', service_amount_cents: 10000, customer_fee_cents: 300, customer_total_cents: 10300 }] });
    assert.equal(full.refunded.totalCents, 10300);
    const partial = P.dossierBreakdown({ milestones: [ms('m1', 100, 'FUNDED')], payments: [{ milestone_id: 'm1', payment_status: 'PARTIALLY_REFUNDED', service_amount_cents: 10000, customer_fee_cents: 300, customer_total_cents: 10300 }] });
    assert.equal(partial.refunded.totalCents, 0);
    assert.equal(partial.refunded.unknownCount, 1);
});

test('paiement échoué ou créé : le jalon reste à financer, rien n\'est sécurisé', () => {
    const quote = { milestones: [ms('m1', 200, 'PENDING')], payments: [pay('m1', 20000, 600, { payment_status: 'FAILED' }), pay('m1', 20000, 600, { payment_status: 'CREATED' })] };
    const b = P.dossierBreakdown(quote);
    assert.equal(b.secured.serviceCents, 0);
    assert.equal(b.remaining.totalCents, 20600);
});

test('une opération effectuée n\'est jamais perdue : tout paiement réussi apparaît dans sécurisé, libéré, remboursé ou historique', () => {
    const quote = {
        milestones: [ms('a', 100, 'RELEASED'), ms('b', 100, 'FUNDED'), ms('c', 100, 'CANCELLED'), ms('d', 100, 'IN_PROGRESS')],
        payments: [pay('a', 10000, 300), pay('b', 10000, 300), pay('c', 10000, 300, { payment_status: 'REFUNDED', amount_refunded_cents: 10000 }), pay('d', 10000, 300)]
    };
    const b = P.dossierBreakdown(quote);
    const counted = b.secured.count + b.released.count + b.cancelled.filter((line) => line.paid).length;
    assert.equal(counted, 4);
});

test('le total annoncé sur le bouton est identique au calcul serveur (api/stripe-policy) pour chaque montant de 0,01 € à 1 000,00 €', () => {
    const { calculateMilestonePricing } = require('../api/stripe-policy');
    for (let cents = 1; cents <= 100000; cents += 1) {
        const server = calculateMilestonePricing(cents / 100);
        const shown = P.payableTotalForMilestone({ amount: cents / 100 });
        if (shown.totalCents !== Number(server.customer_total_cents) || shown.feeCents !== Number(server.customer_fee_cents) || shown.serviceCents !== Number(server.service_amount_cents)) {
            assert.fail(`écart à ${cents / 100} € : affiché ${JSON.stringify(shown)} / serveur ${server.service_amount_cents}+${server.customer_fee_cents}=${server.customer_total_cents}`);
        }
    }
});
