#!/usr/bin/env node
'use strict';

/*
 * Pile QA locale pour essais manuels : PostgreSQL 17 jetable + PostgREST + Auth de remplacement + vrai api/server.js.
 * Tout reste sur 127.0.0.1 ; aucune base hébergée, aucun déploiement, aucune donnée réelle (comptes synthétiques @example.test).
 *
 *   node scripts/qa/local-server.js                         API sur 8787, Stripe = doublure locale (ce n'est PAS Stripe)
 *   node scripts/qa/local-server.js --stripe test --env-file ~/.lyann-qa/stripe-test.env
 *       vrai Stripe en MODE TEST (clés sk_test_/pk_test_ + whsec_) ; refusé par le préalable sinon ;
 *       combiner avec scripts/qa/stripe-listen.sh pour recevoir les webhooks Stripe.
 *   --port N   port de l'API (défaut 8787)
 * Ctrl-C arrête et efface tout.
 */

const fs = require('fs');
const path = require('path');
const { startLocalStack } = require('./lib/local-stack');
const { startStripeStub } = require('./lib/stripe-stub');
const { evaluateStripeTestEnv, parseEnvFile } = require('./stripe-test-preflight');

const ROOT = path.join(__dirname, '..', '..');
const PASSWORD = 'Passw0rd!local';

async function main(argv) {
    const arg = (name, fallback) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : fallback; };
    const port = String(Number(arg('--port', '8787')));
    const useRealTest = arg('--stripe', 'stub') === 'test';
    const apiEnv = { PORT: port };
    let stub = null;

    if (useRealTest) {
        const file = arg('--env-file');
        if (!file) throw new Error('--env-file requis avec --stripe test');
        if (fs.statSync(file).mode & 0o077) throw new Error(file + ' doit être en 0600');
        const env = parseEnvFile(fs.readFileSync(file, 'utf8'));
        const verdict = evaluateStripeTestEnv(env);
        if (!verdict.ok) { console.error('Stripe Test refusé :\n - ' + verdict.problems.join('\n - ')); return 1; }
        Object.assign(apiEnv, {
            LYANN_REBUILD_STRIPE_TEST: 'enabled',
            STRIPE_SECRET_KEY: env.STRIPE_SECRET_KEY,
            STRIPE_PUBLISHABLE_KEY: env.STRIPE_PUBLISHABLE_KEY,
            STRIPE_WEBHOOK_SECRET: env.STRIPE_WEBHOOK_SECRET
        });
    } else {
        stub = await startStripeStub();
        Object.assign(apiEnv, {
            NODE_OPTIONS: `--require ${path.join(ROOT, 'scripts', 'qa', 'lib', 'stripe-stub-preload.js')}`,
            LYANN_QA_STRIPE_STUB_PORT: String(stub.port),
            STRIPE_SECRET_KEY: 'sk_test_local_qa_only',
            STRIPE_PUBLISHABLE_KEY: 'pk_test_local_qa_only',
            STRIPE_WEBHOOK_SECRET: 'whsec_local_qa_only'
        });
    }

    const stack = await startLocalStack();
    const emails = { requester: 'qa.demandeur@example.test', provider: 'qa.lyanneur@example.test' };
    stack.db.query("INSERT INTO public.lyann_runtime_config(key,value) VALUES ('qa_signup_enabled','on')");
    for (const email of Object.values(emails)) {
        stack.db.query(`INSERT INTO public.lyann_qa_signup_allowlist(email,label,expires_at) VALUES ('${email}','qa-local', now() + interval '2 days')`);
        stack.createUser({ email, password: PASSWORD });
    }
    await stack.startApi(apiEnv);
    console.log('Pile QA locale prête (données jetables, effacées à l\'arrêt)');
    console.log('  Supabase de remplacement : ' + stack.url);
    console.log('  API LYANN               : ' + stack.apiUrl);
    console.log('  Stripe                  : ' + (useRealTest ? 'MODE TEST réel (webhooks : scripts/qa/stripe-listen.sh ' + port + ')' : 'doublure locale (pas Stripe)'));
    console.log('  Comptes synthétiques    : ' + Object.values(emails).join(', ') + ' / ' + PASSWORD);
    const stop = async () => { try { if (stub) await stub.close(); await stack.stop(); } finally { process.exit(0); } };
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
    return null;
}

main(process.argv.slice(2)).then((code) => { if (code) process.exit(code); }).catch((e) => { console.error('ERREUR : ' + e.message); process.exit(2); });
