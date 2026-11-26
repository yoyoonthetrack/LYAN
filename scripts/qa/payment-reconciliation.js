#!/usr/bin/env node
'use strict';

/*
 * LECTURE SEULE : rapproche une ligne de paiement (JSON fourni) des données Stripe réelles du sandbox QA.
 *   node scripts/qa/payment-reconciliation.js --payment-json <fichier|-> [--charge ch_...]
 * La ligne de paiement vient d'une lecture Supabase séparée ; seul le profil CLI « lyann-qa » est utilisé côté Stripe.
 * Affiche commission brute, frais Stripe et marge nette de traitement, séparément. Exit 0 si conforme, 3 sinon.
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

function eur(cents) {
    return cents == null ? 'n/a' : (cents / 100).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
}

function main(argv = process.argv.slice(2), api = stripeGet, readFile = fs.readFileSync) {
    const i = argv.indexOf('--payment-json');
    if (i < 0) throw new Error('--payment-json requis');
    const source = argv[i + 1] === '-' ? 0 : argv[i + 1];
    const payment = JSON.parse(readFile(source, 'utf8'));
    const account = api('/v1/account');
    if (account.id !== SANDBOX) throw new Error('sandbox inattendu : lecture refusée');
    const c = argv.indexOf('--charge');
    const chargeId = c >= 0 ? argv[c + 1] : payment.stripe_charge_id;
    if (!/^ch_[A-Za-z0-9]+$/.test(String(chargeId || ''))) throw new Error('identifiant de charge absent ou illisible');
    const charge = api('/v1/charges/' + chargeId, ['expand[]=balance_transaction']);
    const balanceTransaction = charge.balance_transaction && typeof charge.balance_transaction === 'object' ? charge.balance_transaction : null;
    const refunds = api('/v1/refunds', ['charge=' + chargeId, 'limit=10']).data;
    const r = reconcilePayment({ payment, charge, balanceTransaction, refunds });
    const b = r.breakdown || {};
    console.log(JSON.stringify({
        sandbox: account.id,
        politique_tarifaire: r.fee_policy_version,
        charge: chargeId,
        livemode: Boolean(charge.livemode),
        carte: charge.payment_method_details && charge.payment_method_details.card
            ? { marque: charge.payment_method_details.card.brand, pays: charge.payment_method_details.card.country, financement: charge.payment_method_details.card.funding }
            : null,
        debite: eur(charge.amount),
        commission_brute_lyann: eur(b.gross_commission_cents),
        dont_frais_demandeur: eur(b.customer_fee_cents),
        dont_retenue_lyanneur: eur(b.provider_fee_cents),
        frais_stripe: eur(b.stripe_fee_cents),
        marge_nette_de_traitement: eur(b.net_margin_cents),
        net_a_verser_lyanneur: eur(r.provider_net_cents),
        net_stripe_disponible_apres_frais: balanceTransaction ? eur(balanceTransaction.net) : 'n/a',
        conforme: r.ok,
        verifications_en_echec: r.checks.filter((x) => !x.ok),
        avertissements: r.warnings
    }, null, 1));
    return r.ok ? 0 : 3;
}

if (require.main === module) { try { process.exitCode = main(); } catch (e) { console.error('rapprochement impossible : ' + String(e.message).slice(0, 200)); process.exitCode = 1; } }
module.exports = { main, SANDBOX };
