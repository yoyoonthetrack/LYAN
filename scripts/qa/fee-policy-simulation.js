#!/usr/bin/env node
'use strict';

/*
 * SIMULATION de rentabilité — ce n'est PAS une transaction réelle, aucune donnée n'est lue ni écrite.
 *   node scripts/qa/fee-policy-simulation.js [--json] [--connect-cents <n>]
 *
 * Compare la politique historique v1_3_3 (3 % + 3 %) et la nouvelle v2_5_5 (5 % + 5 %) pour des prestations de 10 € à 1 000 €.
 * Les commissions viennent de fee-policy.js (même règle que le serveur et SQL). Les frais Stripe sont des HYPOTHÈSES à confirmer
 * sur le tarif réel du compte ; un seul point observé existe : 6,09 € sur 185,40 € (carte de test US 4242 en sandbox).
 *
 * Choix de modélisation :
 *  - les frais Stripe sont prélevés sur le montant payé par le demandeur (prestation + frais de protection) ;
 *  - le Lyanneur reçoit prestation − retenue ; LYANN garde donc commission brute − frais Stripe (− éventuels frais Connect) ;
 *  - un remboursement ne restitue pas les frais Stripe déjà prélevés : une annulation ou un litige perdu coûte donc plus que la marge.
 */

const FEE_POLICY = require('../../fee-policy');

const AMOUNTS_EUR = [10, 20, 50, 100, 180, 500, 1000];
const VERSIONS = ['v1_3_3', 'v2_5_5'];
// Hypothèses de frais Stripe (proportion + fixe en centimes). Aucune n'est un tarif confirmé.
const STRIPE_SCENARIOS = [
    { id: 'eee', label: 'Carte européenne standard (hypothèse 1,5 % + 0,25 €)', percent: 1.5, fixedCents: 25 },
    { id: 'intl', label: 'Carte hors EEE (hypothèse 3,25 % + 0,25 €)', percent: 3.25, fixedCents: 25 },
    { id: 'observe', label: 'Taux observé extrapolé (6,09 € / 185,40 € = 3,285 %, sans fixe)', percent: (609 / 18540) * 100, fixedCents: 0 }
];

// Frais Connect : HYPOTHÈSES (aucune n'est un tarif confirmé du compte). Ils se paient par versement au Lyanneur, pas par paiement du demandeur.
const CONNECT_SCENARIOS = [
    { id: 'none', label: 'Aucun frais Connect', percent: 0, fixedCents: 0 },
    { id: 'payout', label: 'Frais Connect par versement (hypothèse 0,25 % du net + 0,25 €)', percent: 0.25, fixedCents: 25 }
];
// Missions types : un seul paiement, ou plusieurs jalons (chaque jalon est un paiement Stripe distinct : frais fixes multipliés).
const MISSIONS_EUR = [[100], [180], [600], [180, 180, 240], [50, 50, 50, 50], [1000], [250, 250, 250, 250]];

const eur = (cents) => (cents / 100).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
const stripeFee = (totalCents, scenario) => Math.round(totalCents * scenario.percent / 100) + scenario.fixedCents;

function simulate({ connectCents = 0 } = {}) {
    const rows = [];
    for (const amount of AMOUNTS_EUR) {
        const service = Math.round(amount * 100);
        for (const version of VERSIONS) {
            const p = FEE_POLICY.calculate(service, version);
            const margins = {};
            for (const s of STRIPE_SCENARIOS) {
                const fee = stripeFee(p.customer_total_cents, s);
                margins[s.id] = { stripe_fee_cents: fee, margin_cents: p.lyann_revenue_cents - fee - connectCents };
            }
            rows.push({
                amount_eur: amount, version, label: FEE_POLICY.describe(version).label,
                service_cents: service, customer_fee_cents: p.customer_fee_cents, customer_total_cents: p.customer_total_cents,
                provider_fee_cents: p.provider_fee_cents, provider_net_cents: p.provider_net_cents,
                gross_commission_cents: p.lyann_revenue_cents,
                gross_rate_percent: Number((p.lyann_revenue_cents / service * 100).toFixed(2)),
                minimum_applied: p.customer_minimum_applied, connect_cents: connectCents, margins
            });
        }
    }
    return rows;
}

const connectFee = (netCents, scenario) => Math.round(netCents * scenario.percent / 100) + scenario.fixedCents;

// Marge d'une mission entière : somme des jalons, frais Stripe prélevés sur CHAQUE paiement, frais Connect sur CHAQUE versement.
function simulateMission(milestonesEur, version, stripeScenario, connectScenario) {
    const total = { service: 0, customerTotal: 0, gross: 0, stripe: 0, connect: 0, providerNet: 0 };
    for (const amount of milestonesEur) {
        const p = FEE_POLICY.calculate(Math.round(amount * 100), version);
        total.service += p.service_amount_cents;
        total.customerTotal += p.customer_total_cents;
        total.gross += p.lyann_revenue_cents;
        total.providerNet += p.provider_net_cents;
        total.stripe += stripeFee(p.customer_total_cents, stripeScenario);
        total.connect += connectFee(p.provider_net_cents, connectScenario);
    }
    return { ...total, net_margin_cents: total.gross - total.stripe - total.connect, margin_percent_of_service: Number(((total.gross - total.stripe - total.connect) / total.service * 100).toFixed(2)) };
}

function renderMissions() {
    const out = [];
    for (const connect of CONNECT_SCENARIOS) {
        for (const stripe of STRIPE_SCENARIOS) {
            out.push('');
            out.push(`Missions — ${stripe.label} ; ${connect.label}`);
            out.push('| Mission (jalons) | 3 % + 3 % : brute | frais Stripe+Connect | marge nette | 5 % + 5 % : brute | frais Stripe+Connect | marge nette | gain de marge |');
            out.push('|:---|---:|---:|---:|---:|---:|---:|---:|');
            for (const m of MISSIONS_EUR) {
                const a = simulateMission(m, 'v1_3_3', stripe, connect);
                const b = simulateMission(m, 'v2_5_5', stripe, connect);
                out.push(`| ${m.join(' + ')} € | ${eur(a.gross)} | ${eur(a.stripe + a.connect)} | ${eur(a.net_margin_cents)} | ${eur(b.gross)} | ${eur(b.stripe + b.connect)} | ${eur(b.net_margin_cents)} | ${eur(b.net_margin_cents - a.net_margin_cents)} |`);
            }
        }
    }
    return out.join('\n');
}

function render(rows) {
    const out = [];
    out.push('SIMULATION — pas une transaction réelle. Frais Stripe = hypothèses à confirmer ; frais Connect non inclus sauf --connect-cents.');
    out.push('');
    out.push('| Prestation | Politique | Frais demandeur | Total à payer | Commission Lyanneur | Net Lyanneur | Commission brute LYANN | Taux brut | Minimum 1,49 € |');
    out.push('|---:|:---|---:|---:|---:|---:|---:|---:|:---|');
    for (const r of rows) {
        out.push(`| ${eur(r.service_cents)} | ${r.label} | ${eur(r.customer_fee_cents)} | ${eur(r.customer_total_cents)} | ${eur(r.provider_fee_cents)} | ${eur(r.provider_net_cents)} | ${eur(r.gross_commission_cents)} | ${r.gross_rate_percent} % | ${r.minimum_applied ? 'oui' : 'non'} |`);
    }
    for (const s of STRIPE_SCENARIOS) {
        out.push('');
        out.push(`Marge après frais Stripe — ${s.label}`);
        out.push('| Prestation | 3 % + 3 % : frais Stripe | marge | 5 % + 5 % : frais Stripe | marge | gain de marge |');
        out.push('|---:|---:|---:|---:|---:|---:|');
        for (const amount of AMOUNTS_EUR) {
            const a = rows.find((r) => r.amount_eur === amount && r.version === 'v1_3_3');
            const b = rows.find((r) => r.amount_eur === amount && r.version === 'v2_5_5');
            out.push(`| ${eur(a.service_cents)} | ${eur(a.margins[s.id].stripe_fee_cents)} | ${eur(a.margins[s.id].margin_cents)} | ${eur(b.margins[s.id].stripe_fee_cents)} | ${eur(b.margins[s.id].margin_cents)} | ${eur(b.margins[s.id].margin_cents - a.margins[s.id].margin_cents)} |`);
        }
    }
    out.push(renderMissions());
    return out.join('\n');
}

if (require.main === module) {
    const argv = process.argv.slice(2);
    const c = argv.indexOf('--connect-cents');
    const rows = simulate({ connectCents: c >= 0 ? Number(argv[c + 1]) || 0 : 0 });
    console.log(argv.includes('--json') ? JSON.stringify({ simulation: true, stripe_scenarios: STRIPE_SCENARIOS, rows }, null, 2) : render(rows));
}

module.exports = { simulate, simulateMission, render, STRIPE_SCENARIOS, CONNECT_SCENARIOS, MISSIONS_EUR, AMOUNTS_EUR };
