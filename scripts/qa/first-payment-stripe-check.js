#!/usr/bin/env node
'use strict';

/*
 * LECTURE SEULE du côté Stripe après (ou avant) le premier paiement Test, via le profil CLI « lyann-qa » du sandbox QA exclusivement.
 *   node scripts/qa/first-payment-stripe-check.js [--expect-cents 18540]
 * Attendu avant : 0 PaymentIntent, 0 transfert. Attendu après : exactement 1 PaymentIntent « succeeded » de 18540 centimes en EUR, 0 transfert,
 * 0 remboursement. Exit 0 si conforme, 3 sinon. Aucun secret ni donnée de carte n'est affiché.
 */

const { execFileSync } = require('child_process');

const SANDBOX = 'acct_1Ug20qQ9wJIVxGWh';
const PROFILE = process.env.LYANN_STRIPE_CLI_PROFILE || 'lyann-qa';

function get(path, params = {}, run = execFileSync) {
    const args = ['-p', PROFILE, 'get', path];
    for (const [k, v] of Object.entries(params)) args.push('-d', `${k}=${v}`);
    const out = run('stripe', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return JSON.parse(out.slice(out.indexOf('{')));
}

function evaluate({ account, intents, transfers, refunds }, expectCents = 18540) {
    const problems = [];
    if (account.id !== SANDBOX) problems.push('identité du sandbox inattendue');
    const succeeded = intents.filter((i) => i.status === 'succeeded');
    const open = intents.filter((i) => !['succeeded', 'canceled'].includes(i.status));
    if (intents.length > 1) problems.push(`${intents.length} PaymentIntents (attendu : 1 au plus)`);
    for (const i of intents) {
        if (i.amount !== expectCents) problems.push(`montant ${i.amount} ≠ ${expectCents}`);
        if (i.currency !== 'eur') problems.push('devise ≠ eur');
        if (i.livemode) problems.push('mode Live détecté');
    }
    if (transfers.length) problems.push(`${transfers.length} transfert(s) : aucune libération attendue`);
    if (refunds.length) problems.push(`${refunds.length} remboursement(s) inattendu(s)`);
    return { problems, ok: problems.length === 0, state: intents.length === 0 ? 'AVANT_PAIEMENT' : succeeded.length === 1 ? 'PAYÉ' : open.length ? 'EN_COURS' : 'AUTRE' };
}

function main(argv = process.argv.slice(2), api = get) {
    const i = argv.indexOf('--expect-cents');
    const expect = i >= 0 ? Number(argv[i + 1]) : 18540;
    const account = api('/v1/account');
    const intents = api('/v1/payment_intents', { limit: 20 }).data;
    const transfers = api('/v1/transfers', { limit: 20 }).data;
    const refunds = api('/v1/refunds', { limit: 20 }).data;
    const r = evaluate({ account, intents, transfers, refunds }, expect);
    console.log(JSON.stringify({
        sandbox: account.id, etat: r.state, conforme: r.ok, problemes: r.problems,
        payment_intents: intents.map((p) => ({ id: p.id, status: p.status, amount: p.amount, currency: p.currency, transfer_group: p.transfer_group || null, on_behalf_of: p.on_behalf_of || null, has_transfer_data: Boolean(p.transfer_data), last_error: p.last_payment_error && p.last_payment_error.code || null })),
        transferts: transfers.length, remboursements: refunds.length
    }, null, 1));
    return r.ok ? 0 : 3;
}

if (require.main === module) { try { process.exitCode = main(); } catch (e) { console.error('lecture impossible : ' + String(e.message).slice(0, 200)); process.exitCode = 1; } }
module.exports = { evaluate, main, SANDBOX };
