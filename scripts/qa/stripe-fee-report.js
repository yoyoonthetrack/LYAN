#!/usr/bin/env node
'use strict';

/*
 * LECTURE SEULE — suivi administrateur des frais Stripe RÉELS, sans migration ni écriture.
 *   node scripts/qa/stripe-fee-report.js --payments-json <fichier|->
 * Entrée : un tableau JSON de lignes `payments` (export d'une requête SELECT séparée sur Supabase, avec stripe_charge_id,
 * fee_policy_version et les colonnes *_cents). Pour chaque paiement réussi, la charge Stripe est relue (profil CLI « lyann-qa »,
 * sandbox uniquement) avec sa balance_transaction : frais Stripe, commission brute, marge nette de traitement, pays/financement de
 * la carte. Agrégats par politique tarifaire (3 % + 3 % jamais mélangé avec 5 % + 5 %) et par origine de carte.
 * Les frais Connect ne figurent pas sur la charge : ils apparaissent sur les transferts / versements et ne sont pas lus ici.
 * Les remboursements ne restituent pas les frais Stripe : ils sont signalés par paiement. Exit 0 si tout est conforme, 3 sinon.
 */

const fs = require('fs');
const { execFileSync } = require('child_process');
const { reconcilePayment } = require('../../api/commission-reconciliation');

const SANDBOX = 'acct_1Ug20qQ9wJIVxGWh';
const PROFILE = process.env.LYANN_STRIPE_CLI_PROFILE || 'lyann-qa';

function stripeGet(path, params = [], run = execFileSync) {
    const args = ['-p', PROFILE, 'get', path];
    for (const p of params) args.push('-d', p);
    const out = run('stripe', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return JSON.parse(out.slice(out.indexOf('{')));
}

const eur = (cents) => (cents == null ? 'n/a' : (cents / 100).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €');

function buildReport(payments, api) {
    const account = api('/v1/account');
    if (account.id !== SANDBOX) throw new Error('sandbox inattendu : lecture refusée');
    const rows = [];
    const byPolicy = {};
    const byOrigin = {};
    const add = (bucket, key, row) => {
        const b = bucket[key] || (bucket[key] = { paiements: 0, total_demandeur_cents: 0, commission_brute_cents: 0, frais_stripe_cents: 0, marge_nette_cents: 0 });
        b.paiements += 1;
        b.total_demandeur_cents += row.total_cents;
        b.commission_brute_cents += row.gross_cents;
        b.frais_stripe_cents += row.stripe_fee_cents;
        b.marge_nette_cents += row.net_margin_cents;
    };
    for (const payment of payments) {
        const chargeId = payment.stripe_charge_id;
        if (!/^ch_[A-Za-z0-9]+$/.test(String(chargeId || ''))) { rows.push({ payment_id: payment.id, ignored: 'aucune charge Stripe' }); continue; }
        const charge = api('/v1/charges/' + chargeId, ['expand[]=balance_transaction']);
        const balanceTransaction = charge.balance_transaction && typeof charge.balance_transaction === 'object' ? charge.balance_transaction : null;
        const refunds = api('/v1/refunds', ['charge=' + chargeId, 'limit=10']).data;
        const r = reconcilePayment({ payment, charge, balanceTransaction, refunds });
        const b = r.breakdown || {};
        const card = charge.payment_method_details && charge.payment_method_details.card;
        const origin = card ? `${card.country || '??'}/${card.funding || '??'}` : 'inconnue';
        const row = {
            payment_id: payment.id, charge: chargeId, politique: r.fee_policy_version, origine_carte: origin, livemode: Boolean(charge.livemode),
            total_cents: Number(charge.amount), gross_cents: b.gross_commission_cents, stripe_fee_cents: b.stripe_fee_cents, net_margin_cents: b.net_margin_cents,
            taux_stripe_effectif_pct: balanceTransaction && charge.amount ? Number((balanceTransaction.fee / charge.amount * 100).toFixed(3)) : null,
            rembourse: refunds.length > 0, conforme: r.ok, verifications_en_echec: r.checks.filter((x) => !x.ok).map((x) => x.name)
        };
        rows.push(row);
        if (b.stripe_fee_cents != null) { add(byPolicy, row.politique, row); add(byOrigin, origin, row); }
    }
    const failed = rows.filter((x) => x.conforme === false);
    return { sandbox: account.id, lecture_seule: true, paiements: rows, par_politique: byPolicy, par_origine_carte: byOrigin, tout_conforme: failed.length === 0 };
}

function main(argv = process.argv.slice(2), api = stripeGet, readFile = fs.readFileSync) {
    const i = argv.indexOf('--payments-json');
    if (i < 0) throw new Error('--payments-json requis');
    const payments = JSON.parse(readFile(argv[i + 1] === '-' ? 0 : argv[i + 1], 'utf8'));
    if (!Array.isArray(payments)) throw new Error('un tableau JSON de paiements est attendu');
    const report = buildReport(payments, api);
    console.log(JSON.stringify(report, null, 1));
    for (const [policy, b] of Object.entries(report.par_politique)) {
        console.log(`${policy} : ${b.paiements} paiement(s), commission brute ${eur(b.commission_brute_cents)}, frais Stripe ${eur(b.frais_stripe_cents)}, marge nette ${eur(b.marge_nette_cents)}`);
    }
    return report.tout_conforme ? 0 : 3;
}

if (require.main === module) { try { process.exitCode = main(); } catch (e) { console.error('rapport impossible : ' + String(e.message).slice(0, 200)); process.exitCode = 1; } }
module.exports = { buildReport, main, SANDBOX };
