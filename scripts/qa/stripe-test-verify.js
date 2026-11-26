#!/usr/bin/env node
'use strict';

/*
 * Vérifie, sans rien afficher de secret, que les clés Stripe Test saisies appartiennent au MÊME compte de test que le Stripe CLI,
 * que ce compte est bien en mode test, et que le secret de webhook est présent.
 *   node scripts/qa/stripe-test-verify.js [--env-file ~/.lyann-qa/stripe-test.env]
 * Seule opération Stripe : lecture du compte (GET /v1/account). Aucun paiement, aucune écriture.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { evaluateStripeTestEnv } = require('./stripe-test-preflight');

function parseEnvFile(text) {
    const out = {};
    String(text).split(/\r?\n/).forEach((line) => {
        const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
        if (m && !line.trim().startsWith('#')) out[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    });
    return out;
}

async function main(argv = process.argv.slice(2)) {
    const i = argv.indexOf('--env-file');
    const file = i >= 0 ? argv[i + 1] : path.join(os.homedir(), '.lyann-qa', 'stripe-test.env');
    if (!fs.existsSync(file)) { console.error('BLOQUÉ : ' + file + ' absent (clés pas encore saisies).'); return 1; }
    if (fs.statSync(file).mode & 0o077) { console.error('BLOQUÉ : ' + file + ' doit être en 0600.'); return 1; }
    const env = parseEnvFile(fs.readFileSync(file, 'utf8'));
    const verdict = evaluateStripeTestEnv({ ...env, SUPABASE_URL: process.env.SUPABASE_URL || 'https://bmbmdnytctdxktwjmmqn.supabase.co' });
    if (!verdict.ok) { console.error('BLOQUÉ :'); verdict.problems.forEach((p) => console.error(' - ' + p)); return 1; }

    const Stripe = require('stripe');
    const account = await new Stripe(env.STRIPE_SECRET_KEY).accounts.retrieve();
    let cliId = null;
    try {
        cliId = JSON.parse(execFileSync('stripe', ['get', '/v1/account'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })).id;
    } catch (_) { /* CLI non connecté */ }
    const problems = [];
    if (!cliId) problems.push('le Stripe CLI n\'est pas connecté (stripe login)');
    else if (cliId !== account.id) problems.push('les clés et le Stripe CLI visent deux comptes différents');
    // Les endpoints de webhook configurés dans ce compte reçoivent aussi les événements du paiement QA : un endpoint actif vers
    // staging.lyann.app ou lyann.app ferait écrire un événement QA dans une autre base. Seule la lecture est faite ici.
    const endpoints = (await new Stripe(env.STRIPE_SECRET_KEY).webhookEndpoints.list({ limit: 100 })).data
        .filter((e) => e.status === 'enabled' && /(^|\.)lyann\.app(\/|$)/i.test(String(e.url).replace(/^https?:\/\//, '')));
    if (endpoints.length && !argv.includes('--allow-remote-endpoints')) {
        problems.push('endpoint(s) de webhook actif(s) vers un domaine LYANN dans ce compte Stripe : ' + endpoints.map((e) => new URL(e.url).host).join(', ')
            + ' (désactiver ou utiliser un compte de test dédié ; --allow-remote-endpoints pour passer outre)');
    }
    if (problems.length) { console.error('BLOQUÉ :'); problems.forEach((p) => console.error(' - ' + p)); return 1; }
    console.log('Stripe Test : PRÊT — clés test, même compte que le Stripe CLI (' + account.id + '), secret de webhook présent, Live éteint.');
    return 0;
}

if (require.main === module) main().then((c) => process.exit(c), (e) => { console.error('BLOQUÉ : ' + (e && e.type ? e.type : 'erreur') + ' ' + String(e && e.message || '').replace(/(sk|pk|rk|whsec)_[A-Za-z0-9_]+/g, '$1_***')); process.exit(1); });
module.exports = { main };
