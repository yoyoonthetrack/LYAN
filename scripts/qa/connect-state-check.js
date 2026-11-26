#!/usr/bin/env node
'use strict';

/*
 * Relit auprès de Stripe (mode test), côté serveur, l'état d'un compte Connect et applique la règle de paiement du backend
 * (providerCanBePaid / connectPayoutReady). Lecture seule, aucun secret affiché. Une redirection de retour ne prouve rien : seul ce
 * contrôle (ou /v1/payments/connect/status) fait foi.
 *   node scripts/qa/connect-state-check.js --account acct_… [--env-file ~/.lyann-qa/stripe-test.env]
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { evaluateStripeTestEnv, parseEnvFile } = require('./stripe-test-preflight');
const { connectPayoutReady } = require('../../api/stripe-policy');

async function main(argv = process.argv.slice(2)) {
    const arg = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
    const accountId = String(arg('--account', ''));
    const file = arg('--env-file', path.join(os.homedir(), '.lyann-qa', 'stripe-test.env'));
    if (!/^acct_[A-Za-z0-9]+$/.test(accountId)) { console.error('BLOQUÉ : --account acct_… requis'); return 2; }
    if (!fs.existsSync(file)) { console.error('BLOQUÉ : clés Stripe Test absentes'); return 1; }
    if (fs.statSync(file).mode & 0o077) { console.error('BLOQUÉ : ' + file + ' doit être en 0600'); return 1; }
    const env = parseEnvFile(fs.readFileSync(file, 'utf8'));
    const verdict = evaluateStripeTestEnv({ ...env, SUPABASE_URL: 'https://bmbmdnytctdxktwjmmqn.supabase.co' });
    if (!verdict.ok) { console.error('BLOQUÉ :\n - ' + verdict.problems.join('\n - ')); return 1; }
    const Stripe = require('stripe');
    const stripe = new Stripe(env.STRIPE_SECRET_KEY);
    const account = await stripe.v2.core.accounts.retrieve(accountId, { include: ['configuration.recipient', 'requirements'] });
    const ready = connectPayoutReady(account);
    const cap = account?.configuration?.recipient?.capabilities?.stripe_balance?.stripe_transfers || {};
    const summary = account?.requirements?.summary?.minimum_deadline || null;
    console.log(JSON.stringify({
        account: account.id,
        livemode: account.livemode === true,
        transfers_capability: cap.status || null,
        transfers_status_details: (cap.status_details || []).map((d) => d.code),
        minimum_deadline: summary ? summary.status : null,
        backend_rule: ready.code,
        payable: ready.ok === true,
        status: ready.status
    }, null, 2));
    if (account.livemode === true) { console.error('REFUSÉ : compte Live'); return 1; }
    return ready.ok ? 0 : 3;
}

if (require.main === module) main().then((c) => process.exit(c), (e) => { console.error('ERREUR : ' + String(e && e.message || e).replace(/(sk|pk|rk|whsec)_[A-Za-z0-9_]+/g, '$1_***')); process.exit(1); });
module.exports = { main };
