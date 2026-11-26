#!/usr/bin/env node
'use strict';

/*
 * Vérifie, sans rien afficher de secret ni rien écrire chez Stripe, que les clés Stripe Test appartiennent à un sandbox QA INDÉPENDANT :
 * clé secrète, clé publiable, profil du Stripe CLI et secret de webhook du même compte ; compte non historique ; aucun webhook actif
 * vers un domaine historique LYANN ; accès aux fonctions nécessaires (lectures seules).
 *   node scripts/qa/stripe-test-verify.js [--env-file ~/.lyann-qa/stripe-test.env] [--cli-profile lyann-qa]
 * Aucun paiement, aucun PaymentIntent, aucun compte Connect créé, aucun webhook modifié.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { evaluateStripeTestEnv, parseEnvFile } = require('./stripe-test-preflight');
const { DEFAULT_CLI_PROFILE, readCliIdentity, inspectStripeAccount, identityProblems, webhookEndpointProblems } = require('./stripe-isolation');

async function capabilityReport(stripe) {
    const checks = [
        ['PaymentIntents Test (lecture du solde et des intentions)', async () => { await stripe.balance.retrieve(); await stripe.paymentIntents.list({ limit: 1 }); }],
        ['Connect v2 (comptes destinataires)', async () => { await stripe.v2.core.accounts.list({ limit: 1 }); }],
        ['Remboursements Test (lecture)', async () => { await stripe.refunds.list({ limit: 1 }); }],
        ['Litiges Test (lecture)', async () => { await stripe.disputes.list({ limit: 1 }); }],
        ['Webhooks (lecture des endpoints)', async () => { await stripe.webhookEndpoints.list({ limit: 1 }); }]
    ];
    const out = [];
    for (const [label, fn] of checks) {
        try { await fn(); out.push({ label, ok: true }); } catch (e) { out.push({ label, ok: false, why: String((e && (e.code || e.type)) || 'erreur') }); }
    }
    return out;
}

async function main(argv = process.argv.slice(2)) {
    const arg = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
    const file = arg('--env-file', path.join(os.homedir(), '.lyann-qa', 'stripe-test.env'));
    const profile = arg('--cli-profile', DEFAULT_CLI_PROFILE);
    if (!fs.existsSync(file)) { console.error('BLOQUÉ : ' + file + ' absent (clés pas encore saisies : scripts/qa/stripe-test-keys.sh).'); return 1; }
    if (fs.statSync(file).mode & 0o077) { console.error('BLOQUÉ : ' + file + ' doit être en 0600.'); return 1; }
    const env = parseEnvFile(fs.readFileSync(file, 'utf8'));
    const verdict = evaluateStripeTestEnv({ ...env, SUPABASE_URL: process.env.SUPABASE_URL || 'https://bmbmdnytctdxktwjmmqn.supabase.co' });
    if (!verdict.ok) { console.error('BLOQUÉ :'); verdict.problems.forEach((p) => console.error(' - ' + p)); return 1; }

    const Stripe = require('stripe');
    const stripe = new Stripe(env.STRIPE_SECRET_KEY);
    const info = await inspectStripeAccount(stripe);
    const cli = readCliIdentity(profile);
    const problems = [
        ...identityProblems({ env, accountId: info.accountId, cli }),
        ...webhookEndpointProblems(info.endpointsV1, info.destinationsV2)
    ];
    const caps = await capabilityReport(stripe);
    caps.filter((c) => !c.ok).forEach((c) => problems.push('fonction indisponible : ' + c.label + ' (' + c.why + ')'));
    info.warnings.forEach((w) => console.log('ATTENTION : ' + w));
    caps.forEach((c) => console.log((c.ok ? 'OK      ' : 'ÉCHEC   ') + c.label));
    if (problems.length) { console.error('BLOQUÉ :'); [...new Set(problems)].forEach((p) => console.error(' - ' + p)); return 1; }
    console.log('Stripe Test QA : PRÊT — sandbox indépendant ' + info.accountId + ' (clés, profil CLI « ' + profile + ' » et secret de webhook du même compte ; aucun webhook actif vers un domaine historique ; Live exclu).');
    return 0;
}

if (require.main === module) main().then((c) => process.exit(c), (e) => { console.error('BLOQUÉ : ' + (e && e.type ? e.type : 'erreur') + ' ' + String(e && e.message || '').replace(/(sk|pk|rk|whsec)_[A-Za-z0-9_]+/g, '$1_***')); process.exit(1); });
module.exports = { main, capabilityReport };
