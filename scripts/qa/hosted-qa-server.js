#!/usr/bin/env node
'use strict';

/*
 * Backend de test LOCAL (sur ce Mac) branché sur la nouvelle Production Supabase (bmbmdnytctdxktwjmmqn) et sur Stripe TEST.
 * PRÉPARÉ, NON LANCÉ : démarrage uniquement après autorisation explicite (--execute). Rien n'est déployé, aucun secret hébergé modifié,
 * aucune protection Vercel touchée.
 *
 * Pourquoi local : la Preview Vercel est protégée et l'application native ne doit embarquer aucun secret de contournement. Un backend
 * sur le réseau local, joint par l'iPhone sur le même Wi-Fi, n'exige ni déploiement ni exception de protection. Les secrets (clé service
 * Supabase, clés Stripe test) restent dans ce processus serveur : Trousseau macOS et ~/.lyann-qa/stripe-test.env (0600), jamais dans un
 * bundle, jamais affichés.
 *
 *   node scripts/qa/hosted-qa-server.js --env-file ~/.lyann-qa/stripe-test.env                 simulation : contrôles seulement
 *   node scripts/qa/hosted-qa-server.js --env-file … --execute [--bind 192.168.x.y] [--port 8787]   lance le serveur
 *
 * Garde-fous (tous vérifiés avant le démarrage) : mode rebuild de la nouvelle Production uniquement ; clés Stripe sk_test_/pk_test_ et
 * whsec_ ; aucun Live ; pas de clé OpenAI/IA ni de secret de worker de modération (le worker automatique reste inactif) ;
 * pas de .env implicite ; le serveur refuse lui-même (assertHostedIsolation) toute autre cible.
 *
 * Le processus lancé est scripts/qa/gateway-entry.js : la passerelle de sécurité api/index.js DEVANT l'application (jamais api/server.js
 * seul), routes /v1/* uniquement, écritures administrateur clôturées aux annonces des comptes QA.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { evaluateStripeTestEnv, parseEnvFile } = require('./stripe-test-preflight');
const { assertHostedIsolation, NEW_PRODUCTION_REF } = require('../../api/runtime-isolation');
const { readArm } = require('./money-gate');
const { verifyStripeQaIsolation, readCliIdentity, DEFAULT_CLI_PROFILE } = require('./stripe-isolation');
const { readServiceKeyDetailed, assertServiceKey } = require('../create-support-account');

const ROOT = path.join(__dirname, '..', '..');
const SUPABASE_URL = 'https://' + NEW_PRODUCTION_REF + '.supabase.co';

function buildServerEnv({ stripe, serviceKey, anonKey, port, bind, empty, recipeMoney = false }) {
    return {
        PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR,
        NODE_ENV: 'production',
        LYANN_RUNTIME: 'rebuild',
        LYANN_DOTENV_PATH: empty,
        PORT: String(port), LYANN_API_BIND: bind,
        SUPABASE_URL, SUPABASE_ANON_KEY: anonKey, SUPABASE_SERVICE_ROLE_KEY: serviceKey,
        LYANN_REBUILD_STRIPE_TEST: 'enabled',
        LYANN_REBUILD_NATIVE_ORIGINS: 'enabled', // capacitor://localhost et ionic://localhost seulement
        // Retour d'onboarding Connect : page statique du backend QA lui-même (adresse privée), jamais lyann.app.
        LYANN_QA_CONNECT_RETURN_ORIGIN: 'http://' + bind + ':' + port,
        // Un événement signé n'est appliqué que s'il existe chez Stripe (le secret du CLI ayant été partagé, la signature seule ne suffit plus).
        LYANN_WEBHOOK_VERIFY_AT_SOURCE: '1',
        STRIPE_SECRET_KEY: stripe.STRIPE_SECRET_KEY,
        STRIPE_PUBLISHABLE_KEY: stripe.STRIPE_PUBLISHABLE_KEY,
        STRIPE_WEBHOOK_SECRET: stripe.STRIPE_WEBHOOK_SECRET,
        ...(recipeMoney ? {
            STRIPE_TEST_AUTO_REFUND: 'true',
            LYANN_CUSTOMER_FEE_REFUND: 'refund',
            LYANN_DISPUTE_SETTLEMENT_EXECUTION: '1',
            LYANN_QA_RECIPE_SETTLEMENT: '1'
        } : {})
        // Volontairement absents hors --recipe-money : OPENAI_API_KEY, LYANN_AI_API_KEY, MODERATION_WORKER_SECRET,
        // CRON_SECRET, PUSH_*, LYANN_QA_DISPUTE_C_WINDOW, STRIPE_LIVE_ENABLED.
    };
}

// Contrôles purs (testables sans réseau) : renvoie la liste des raisons de refus.
function preflight({ stripe, serviceKey, anonKey, bind }) {
    const problems = [];
    const verdict = evaluateStripeTestEnv({ ...stripe, SUPABASE_URL });
    problems.push(...verdict.problems);
    try { assertServiceKey(serviceKey); } catch (e) { problems.push(e.message); }
    if (!anonKey) problems.push('clé publiable du projet absente (LYANN_NEW_PROD_PUBLISHABLE_KEY)');
    if (!/^(127\.0\.0\.1|(10|192\.168)\.\d+\.\d+(\.\d+)?|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)$/.test(bind)) problems.push('--bind doit être 127.0.0.1 ou une adresse privée du réseau local (jamais 0.0.0.0)');
    const probe = buildServerEnv({ stripe, serviceKey, anonKey, port: 0, bind, empty: '/dev/null' });
    const iso = assertHostedIsolation(probe);
    if (!iso.ok) problems.push('isolation : ' + iso.code);
    return [...new Set(problems)];
}

async function main(argv = process.argv.slice(2)) {
    const arg = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
    const file = arg('--env-file');
    const bind = arg('--bind', '127.0.0.1');
    const port = Number(arg('--port', '8787'));
    if (!file) { console.error('--env-file requis'); return 2; }
    if (fs.statSync(file).mode & 0o077) { console.error('refusé : ' + file + ' doit être en 0600'); return 2; }
    const stripe = parseEnvFile(fs.readFileSync(file, 'utf8'));
    const { key: serviceKey, why } = readServiceKeyDetailed();
    const anonKey = process.env.LYANN_NEW_PROD_PUBLISHABLE_KEY || process.env.SUPABASE_ANON_KEY || '';
    const problems = preflight({ stripe, serviceKey, anonKey, bind });
    if (!serviceKey) problems.push('clé de service absente : ' + why);
    if (problems.length) { console.error('Backend de test REFUSÉ :\n - ' + [...new Set(problems)].join('\n - ')); return 1; }
    // Isolation Stripe : sandbox QA indépendant (clés, profil CLI et secret de webhook du même compte, aucun webhook actif vers un domaine
    // historique LYANN). Lectures seules ; un endpoint historique actif est un refus, jamais désactivé par ce script.
    const Stripe = require('stripe');
    const isolation = await verifyStripeQaIsolation({ env: stripe, stripe: new Stripe(stripe.STRIPE_SECRET_KEY), cli: readCliIdentity(arg('--cli-profile', DEFAULT_CLI_PROFILE)) });
    isolation.warnings.forEach((w) => console.log('ATTENTION : ' + w));
    if (isolation.problems.length) { console.error('Backend de test REFUSÉ (isolation Stripe) :\n - ' + isolation.problems.join('\n - ')); return 1; }
    console.log('Isolation Stripe OK : sandbox ' + isolation.accountId + ', aucun webhook actif vers un domaine historique.');
    console.log('Contrôles OK : cible ' + NEW_PRODUCTION_REF + ' (rebuild), Stripe TEST, Live exclu, aucun travailleur automatique, liaison ' + bind + ':' + port);
    if (!argv.includes('--execute')) { console.log('[simulation] le serveur n\'est pas lancé (ajouter --execute après autorisation).'); return 0; }

    const empty = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lyann-hosted-qa-')), 'empty.env');
    fs.writeFileSync(empty, '');
    const recipeMoney = argv.includes('--recipe-money');
    if (recipeMoney && !String(stripe.STRIPE_SECRET_KEY || '').startsWith('sk_test_')) {
        console.error('Backend de test REFUSÉ : --recipe-money exige une clé Stripe Test.');
        return 1;
    }
    if (recipeMoney) console.log('Fenêtre recette OUVERTE : remboursements et règlements 0/70 en Stripe Test seulement. Relancer sans --recipe-money pour la refermer.');
    const child = spawn(process.execPath, [path.join(__dirname, 'gateway-entry.js')], { cwd: ROOT, stdio: 'inherit', env: buildServerEnv({ stripe, serviceKey, anonKey, port, bind, empty, recipeMoney }) });
    const stop = () => child.kill('SIGTERM');
    process.on('SIGINT', stop); process.on('SIGTERM', stop);
    console.log('Verrou financier : ' + (readArm() ? 'ARMÉ (voir node scripts/qa/payment-arm.js status)' : 'NON ARMÉ — toute création de compte Connect, de PaymentIntent, transfert ou remboursement est refusée (node scripts/qa/payment-arm.js arm … après confirmation)'));
    console.log('Backend de test lancé : http://' + bind + ':' + port + ' (Ctrl-C pour arrêter). Webhooks : scripts/qa/stripe-listen.sh ' + port);
    return new Promise((resolve) => child.on('exit', (code) => resolve(code || 0)));
}

module.exports = { preflight, buildServerEnv, SUPABASE_URL };
if (require.main === module) main().then((code) => { process.exitCode = code; }).catch((e) => { console.error('ERREUR : ' + String(e.message).slice(0, 200)); process.exitCode = 2; });
