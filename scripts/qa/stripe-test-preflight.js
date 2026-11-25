#!/usr/bin/env node
'use strict';

/*
 * Garde-fou Stripe Test : refuse tout ce qui n'est pas strictement du mode test, avant de démarrer un serveur de test.
 *   node scripts/qa/stripe-test-preflight.js [--env-file ~/.lyann-qa/stripe-test.env]
 * Lit les variables du processus (et, au besoin, un fichier .env 0600). N'affiche jamais une clé : seulement des constats.
 * Sortie 0 = prêt pour Stripe Test ; sortie 1 = refusé (liste des raisons).
 */

const fs = require('fs');
const { inspectStripeEnv } = require('../../api/stripe-policy');
const { rebuildStripeTestAllowed, PRODUCTION_REF, STAGING_REF, supabaseRefFromUrl } = Object.assign({}, require('../../api/runtime-isolation'));

const FORBIDDEN_REFS = [PRODUCTION_REF, STAGING_REF, 'gzispjfoywklpqatjyop', 'tdktfbtqceldlaeqjtow'].filter(Boolean);

function parseEnvFile(text) {
    const out = {};
    String(text).split(/\r?\n/).forEach((line) => {
        const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
        if (m && !line.trim().startsWith('#')) out[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    });
    return out;
}

function evaluateStripeTestEnv(env) {
    const e = env || {};
    const problems = [];
    if (String(e.LYANN_REBUILD_STRIPE_TEST || '') !== 'enabled') problems.push('LYANN_REBUILD_STRIPE_TEST doit valoir enabled');
    if (e.STRIPE_LIVE_ENABLED !== undefined && String(e.STRIPE_LIVE_ENABLED) !== '') problems.push('STRIPE_LIVE_ENABLED doit être absent');
    if (!/^sk_test_[A-Za-z0-9]+/.test(String(e.STRIPE_SECRET_KEY || ''))) problems.push('STRIPE_SECRET_KEY doit être une clé sk_test_');
    if (!/^pk_test_[A-Za-z0-9]+/.test(String(e.STRIPE_PUBLISHABLE_KEY || ''))) problems.push('STRIPE_PUBLISHABLE_KEY doit être une clé pk_test_');
    if (!/^whsec_[A-Za-z0-9_]+/.test(String(e.STRIPE_WEBHOOK_SECRET || ''))) problems.push('STRIPE_WEBHOOK_SECRET (whsec_) manquant');
    // Toute valeur d'environnement qui ressemble à une clé Live est fatale, quel que soit son nom.
    for (const [name, value] of Object.entries(e)) {
        if (/(^|[^a-z])(sk|pk|rk)_live_/i.test(String(value))) problems.push('une clé Live est présente dans ' + name);
    }
    const url = String(e.SUPABASE_URL || e.LYANN_SUPABASE_URL || '');
    if (FORBIDDEN_REFS.some((ref) => url.includes(ref))) problems.push('SUPABASE_URL vise l\'ancienne Production ou Staging');
    const stripe = inspectStripeEnv(e);
    if (stripe.mode === 'live') problems.push('mode Stripe live détecté');
    if (!problems.length && !rebuildStripeTestAllowed(e).allowed) problems.push('la garde rebuild refuse Stripe Test');
    return { ok: problems.length === 0, problems: [...new Set(problems)] };
}

function main(argv = process.argv.slice(2)) {
    const env = { ...process.env };
    const i = argv.indexOf('--env-file');
    if (i >= 0) {
        const file = argv[i + 1];
        const mode = fs.statSync(file).mode & 0o077;
        if (mode) { console.error('refusé : ' + file + ' doit être en 0600'); return 1; }
        Object.assign(env, parseEnvFile(fs.readFileSync(file, 'utf8')));
    }
    const result = evaluateStripeTestEnv(env);
    if (result.ok) { console.log('Stripe Test : prêt (clés de test, secret de webhook présent, Live éteint).'); return 0; }
    console.error('Stripe Test : REFUSÉ');
    result.problems.forEach((p) => console.error(' - ' + p));
    return 1;
}

module.exports = { evaluateStripeTestEnv, parseEnvFile };
if (require.main === module) process.exitCode = main();
