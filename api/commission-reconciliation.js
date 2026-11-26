'use strict';

/*
 * Rapprochement d'un paiement LYANN avec les données Stripe réelles. Fonction pure, sans réseau, sans écriture.
 *
 * Modèle de commission : chaque paiement porte la version de politique tarifaire de son devis (fee-policy.js : v1_3_3 = 3 % + 3 %,
 * v2_5_5 = 5 % + 5 %, minimum demandeur 1,49 € par jalon). Un paiement sans version est v1_3_3. Le rapprochement relit la version
 * du paiement : un paiement historique n'est jamais comparé au nouveau taux, ni l'inverse. Trois grandeurs sont toujours séparées :
 *   - commission brute LYANN  = frais demandeur + retenue Lyanneur (avant frais Stripe) ;
 *   - frais Stripe            = frais de traitement réellement facturés sur la transaction de solde ;
 *   - marge nette de traitement = commission brute - frais Stripe.
 * Aucun taux n'est défini ici : tout est relu depuis calculateMilestonePricing, la règle unique du serveur.
 */

const { calculateMilestonePricing } = require('./stripe-policy');
const FEE_POLICY = require('../fee-policy');

const PRICING_FIELDS = [
    'service_amount_cents', 'customer_fee_cents', 'customer_total_cents',
    'provider_fee_cents', 'provider_net_cents', 'lyann_revenue_cents'
];

function toInt(value) {
    const n = Number(value);
    return Number.isInteger(n) ? n : null;
}

function commissionBreakdown(pricing, stripeFeeCents) {
    const gross = Number(pricing.customer_fee_cents) + Number(pricing.provider_fee_cents);
    const stripeFee = stripeFeeCents == null ? null : Number(stripeFeeCents);
    return {
        gross_commission_cents: gross,
        customer_fee_cents: Number(pricing.customer_fee_cents),
        provider_fee_cents: Number(pricing.provider_fee_cents),
        stripe_fee_cents: stripeFee,
        net_margin_cents: stripeFee == null ? null : gross - stripeFee
    };
}

function reconcilePayment({ payment, charge, balanceTransaction, refunds } = {}) {
    const checks = [];
    const check = (name, ok, detail) => checks.push({ name, ok: Boolean(ok), ...(detail === undefined ? {} : { detail }) });

    if (!payment) return { ok: false, checks: [{ name: 'ligne de paiement présente', ok: false }] };

    const service = toInt(payment.service_amount_cents);
    let expected = null;
    const version = FEE_POLICY.normalizeVersion(payment.fee_policy_version);
    const policy = FEE_POLICY.find(version);
    check('politique tarifaire du paiement connue (' + version + ')', policy != null);
    try {
        if (policy && service != null && service > 0) expected = calculateMilestonePricing(BigInt(service), version);
    } catch (_) { expected = null; }
    check('montant de prestation lisible', expected != null);

    if (expected) {
        for (const field of PRICING_FIELDS) {
            check('ligne conforme à la politique ' + version + ' (' + policy.customerPercent + ' % + ' + policy.providerPercent + ' %) : ' + field, toInt(payment[field]) === Number(expected[field]),
                { enregistré: toInt(payment[field]), attendu: Number(expected[field]) });
        }
        check('amount_gross_cents = total demandeur', toInt(payment.amount_gross_cents) === Number(expected.customer_total_cents));
        check('amount_platform_fee_cents = commission brute', toInt(payment.amount_platform_fee_cents) === Number(expected.lyann_revenue_cents));
        check('amount_provider_net_cents = net Lyanneur', toInt(payment.amount_provider_net_cents) === Number(expected.provider_net_cents));
    }

    const hasRefund = Array.isArray(refunds) && refunds.length > 0;
    let stripeFee = null;
    if (charge) {
        check('montant débité = total demandeur', toInt(charge.amount) === toInt(payment.customer_total_cents),
            { débité: toInt(charge.amount), attendu: toInt(payment.customer_total_cents) });
        check('devise EUR', String(charge.currency || '').toLowerCase() === 'eur');
        check('aucun remboursement', !hasRefund && (charge.amount_refunded === undefined || toInt(charge.amount_refunded) === 0));
        check('aucun frais d\'application Stripe Connect (charges et transferts séparés)', charge.application_fee_amount == null);
    }
    if (balanceTransaction) {
        stripeFee = toInt(balanceTransaction.fee);
        const detailsTotal = Array.isArray(balanceTransaction.fee_details)
            ? balanceTransaction.fee_details.reduce((sum, f) => sum + Number(f.amount || 0), 0)
            : stripeFee;
        check('frais Stripe = somme du détail des frais', stripeFee === detailsTotal, { frais: stripeFee, détail: detailsTotal });
        check('net Stripe = montant - frais', toInt(balanceTransaction.net) === toInt(balanceTransaction.amount) - stripeFee);
        if (charge) check('transaction de solde = montant débité', toInt(balanceTransaction.amount) === toInt(charge.amount));
    }

    const breakdown = expected ? commissionBreakdown(expected, stripeFee) : null;
    if (breakdown && balanceTransaction && !hasRefund) {
        // Avant toute libération : le net encaissé par Stripe couvre exactement le net dû au Lyanneur plus la marge.
        check('net Stripe = net Lyanneur + marge nette', toInt(balanceTransaction.net) === Number(expected.provider_net_cents) + breakdown.net_margin_cents);
    }

    const warnings = [];
    if (breakdown && breakdown.net_margin_cents != null && breakdown.net_margin_cents < 0) {
        warnings.push('marge nette négative : les frais Stripe dépassent la commission brute sur ce paiement');
    }
    if (breakdown && FEE_POLICY.calculate(service, version).customer_minimum_applied) {
        warnings.push('frais minimaux demandeur appliqués (1,49 €) : la part demandeur dépasse ' + policy.customerPercent + ' %');
    }

    return {
        ok: checks.every((c) => c.ok),
        checks,
        warnings,
        breakdown,
        fee_policy_version: version,
        provider_net_cents: expected ? Number(expected.provider_net_cents) : null,
        customer_total_cents: expected ? Number(expected.customer_total_cents) : null
    };
}

module.exports = { reconcilePayment, commissionBreakdown, PRICING_FIELDS };
