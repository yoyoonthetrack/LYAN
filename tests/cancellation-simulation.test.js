const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const policy = require('../api/stripe-policy');
const simulation = require('../cancellation-simulation');

const payment = {
    service_amount_cents: 800,
    customer_fee_cents: 149,
    customer_total_cents: 949,
    amount_refunded_cents: 0,
    customer_fee_refunded_cents: 0
};

function simulate(extra) {
    return simulation.simulateFromBreakdown(Object.assign({
        breakdown: policy.optionARefundBreakdown(payment),
        milestoneStatus: 'FUNDED',
        providerLegalStatus: 'individual',
        requesterLegalStatus: 'individual'
    }, extra));
}

test('l’annulation ordinaire et la rétractation restent deux calculs distincts', () => {
    const result = simulate();
    const breakdown = policy.optionARefundBreakdown(payment);
    const text = simulation.linesFor(result).join('\n');
    assert.equal(result.executed, false);
    assert.equal(result.stripe_refund, false);
    assert.equal(result.automatic_refund, false);
    assert.equal(result.contract, 'peer');
    assert.equal(result.fee_decision, 'not_recorded');
    assert.equal(result.decided_refund_cents, null);
    assert.equal(result.ordinary.applies_when, 'fee_retention_authorized');
    assert.equal(result.ordinary.simulated_refund_cents, breakdown.remaining_service_cents);
    assert.equal(result.ordinary.fee_refund_cents, 0);
    assert.equal(result.ordinary.fees_retained_cents, breakdown.customer_fee_cents);
    assert.equal(result.legal_withdrawal.applies_when, 'fee_refund_mandatory');
    assert.equal(result.legal_withdrawal.simulated_refund_cents, breakdown.remaining_total_cents);
    assert.equal(result.legal_withdrawal.fee_refund_cents, breakdown.customer_fee_cents);
    assert.equal(result.legal_withdrawal.prorata, false);
    assert.match(text, /Aucun remboursement n’est envoyé/);
    assert.match(text, /Annulation ordinaire/);
    assert.match(text, /Rétractation légale/);
    assert.match(text, /n’est pas décidé/);
    assert.equal(policy.preTransferRefundExecutionEnabled(), false);
});

test('le statut des parties ne choisit pas le remboursement des frais', () => {
    const peer = simulate();
    const business = simulate({ providerLegalStatus: 'professional', requesterLegalStatus: 'individual' });
    const missing = simulate({ providerLegalStatus: null, requesterLegalStatus: null });
    assert.equal(business.contract, 'professional_consumer');
    assert.equal(missing.contract, 'unspecified');
    assert.deepEqual(peer.ordinary, business.ordinary);
    assert.deepEqual(peer.legal_withdrawal, business.legal_withdrawal);
    assert.deepEqual(peer.ordinary, missing.ordinary);
    assert.equal(peer.decided_refund_cents, null);
    assert.equal(business.decided_refund_cents, null);
    assert.equal(missing.decided_refund_cents, null);
    assert.match(simulation.linesFor(business).join('\n'), /professionnel-consommateur/);
});

test('une autorisation enregistrée conserve les frais, une obligation les rend', () => {
    const retained = simulate({ feeRetentionAuthorized: true });
    const mandatory = simulate({ feeRefundMandatory: true });
    const both = simulate({ feeRetentionAuthorized: true, feeRefundMandatory: true });
    assert.equal(retained.fee_decision, 'retain_authorized');
    assert.equal(retained.decided_refund_cents, 800);
    assert.equal(mandatory.fee_decision, 'refund_mandatory');
    assert.equal(mandatory.decided_refund_cents, 949);
    assert.equal(both.fee_decision, 'conflict');
    assert.equal(both.decided_refund_cents, null);
    assert.equal(retained.automatic_refund, false);
    assert.equal(mandatory.stripe_refund, false);
});

test('après démarrage, le mécanisme existant reste seul', () => {
    const result = simulate({ milestoneStatus: 'IN_PROGRESS' });
    assert.equal(result.regime, 'existing_after_start');
    assert.equal(result.simulated_refund_cents, null);
    assert.match(simulation.linesFor(result).join('\n'), /déjà prévue/);
});

test('l’exécution anticipée ne fabrique pas de quote-part', () => {
    const result = simulate({ earlyExecutionAt: '2026-11-30T12:00:00Z' });
    assert.equal(result.prorata, false);
    assert.equal(result.legal_withdrawal.early_execution, true);
    assert.equal(result.legal_withdrawal.prorata, false);
    assert.equal(result.legal_withdrawal.simulated_refund_cents, 949);
    assert.equal(result.ordinary.simulated_refund_cents, 800);
    assert.equal(result.decided_refund_cents, null);
});

test('la préparation SQL n’écrit ni dans les paiements ni dans les missions', () => {
    const sql = fs.readFileSync(path.join(__dirname, '../123_cancellation_simulation.sql'), 'utf8');
    assert.match(sql, /lyann_cancellation_declarations/);
    assert.match(sql, /declared_at/);
    assert.match(sql, /existing_after_start/);
    assert.match(sql, /stripe_refund', false/);
    assert.match(sql, /fee_retention_authorized/);
    assert.match(sql, /fee_refund_mandatory/);
    assert.match(sql, /not_recorded/);
    assert.doesNotMatch(sql, /v_contract = 'peer'/);
    assert.doesNotMatch(sql, /UPDATE public\.payments|UPDATE public\.milestones|stripe\.refunds|STRIPE_LIVE/i);
    assert.match(sql, /FORCE ROW LEVEL SECURITY/);
});
