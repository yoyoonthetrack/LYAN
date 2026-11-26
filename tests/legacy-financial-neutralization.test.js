'use strict';

// Aucun ancien serveur ou ancien script ne doit pouvoir créer un paiement hors de la politique tarifaire versionnée
// (ancienne tarification : 3,5 % en destination charge, ou 3 % + 4,90 €).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { findPgBin } = require('./helpers/pg-bin');
const feePolicy = require('../fee-policy');

const ROOT = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const POSTGREST = process.env.LYANN_POSTGREST_BIN || path.join(os.homedir(), '.lyann-qa', 'bin', 'postgrest');
const SKIP = !findPgBin() ? 'PostgreSQL 17 absent' : !fs.existsSync(POSTGREST) ? 'PostgREST absent (docs/QA_LOCAL_STACK.md)' : false;

test('le serveur racine ne démarre plus et ne peut pas être chargé', () => {
    const run = spawnSync(process.execPath, ['server.js'], { cwd: ROOT, encoding: 'utf8', env: { PATH: process.env.PATH } });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /désactivé/);
    assert.throws(() => require('../server.js'), /désactivé/);
    const source = read('server.js').replace(/\/\*[\s\S]*?\*\//, '');
    assert.doesNotMatch(source, /require\(['"](express|stripe|@supabase|body-parser|cors)/, 'aucune dépendance de paiement chargée');
    assert.doesNotMatch(source, /app\.(post|get|listen)|paymentIntents|PLATFORM_COMMISSION_RATE|0\.035|express\.static/);
});

test('npm start et main pointent sur le seul serveur versionné ; aucun script npm ne lance un ancien serveur', () => {
    const pkg = JSON.parse(read('package.json'));
    assert.equal(pkg.main, 'api/server.js');
    assert.equal(pkg.scripts.start, 'node api/server.js');
    for (const [name, command] of Object.entries(pkg.scripts)) {
        assert.doesNotMatch(command, /(^|[\s;&])(node\s+)?\.?\/?server\.js|server_python/, `script npm « ${name} »`);
    }
});

test('ancien serveur racine et serveur Python exclus des déploiements, du paquet natif et de Vercel', () => {
    const ignore = read('.vercelignore').split('\n').map((l) => l.trim());
    assert.ok(ignore.includes('/server.js'));
    assert.ok(ignore.includes('/api/server_python.py'));
    assert.match(read('build_mobile.js'), /'server\.js'/);
    for (const file of ['vercel.json', 'vercel.rebuild-preview.json', 'vercel.staging-preview.json', 'vercel.staging.json']) {
        const config = read(file);
        assert.doesNotMatch(config, /server_python|"src"\s*:\s*"server\.js"|"dest(ination)?"\s*:\s*"\/server\.js"/, file);
    }
    // La seule fonction exécutant du code de paiement est api/index.js → api/server.js.
    assert.match(read('api/index.js'), /require\('\.\/server\.js'\)/);
});

test('api/server.js : aucune ancienne tarification, routes historiques fermées avant tout calcul', () => {
    const server = read('api/server.js');
    assert.doesNotMatch(server, /\b0\.035\b|\*\s*0\.03\b|\b4\.90\b|PLATFORM_COMMISSION_RATE|basePrice/, 'aucune formule historique, même inatteignable');
    for (const route of ['/v1/payments/create-intent', '/v1/payments/validate-and-transfer']) {
        const start = server.indexOf(`app.post('${route}'`);
        assert.ok(start > 0, route);
        const body = server.slice(start, server.indexOf('\n});', start));
        assert.match(body, /LEGACY_ENDPOINT_DISABLED/);
        assert.doesNotMatch(body, /stripe|transfers\.create|paymentIntents/i, `${route} ne touche plus à Stripe`);
    }
});

test('un PaymentIntent n’est créé que par create-milestone-intent, avec la version du devis', () => {
    const server = read('api/server.js');
    const routeStart = server.indexOf("app.post('/v1/payments/create-milestone-intent'");
    const nextRoute = server.indexOf('\napp.', routeStart + 10);
    const sites = [...server.matchAll(/paymentIntents\.create\(/g)].map((m) => m.index);
    assert.equal(sites.length, 2, 'création du PaymentIntent : reprise + premier essai seulement');
    for (const at of sites) assert.ok(at > routeStart && at < nextRoute, 'PaymentIntent créé hors de create-milestone-intent');
    const handler = server.slice(routeStart, nextRoute);
    assert.match(handler, /feePolicy\.normalizeVersion\(quote\.fee_policy_version\)/);
    assert.match(handler, /calculateMilestonePricing\(milestone\.amount, feePolicyVersion\)/);
    assert.match(handler, /FEE_POLICY_UNKNOWN/);
    // Les autres fichiers côté serveur ne créent ni PaymentIntent ni charge.
    for (const file of fs.readdirSync(path.join(ROOT, 'api')).filter((f) => f.endsWith('.js') && f !== 'server.js')) {
        assert.doesNotMatch(read(path.join('api', file)), /paymentIntents\.create|charges\.create|checkout\.sessions\.create/, file);
    }
});

test('aucun ancien taux ou frais fixe de 4,90 € dans le code livrable (hors tests, docs et scripts de validation figés)', () => {
    const offenders = [];
    const walk = (dir) => {
        for (const entry of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
            const rel = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                if (/^(node_modules|ios|android|www|artifacts|docs|tests|test-results|vendor|assets|\.git|supabase|work|scratch)$/.test(entry.name) && dir === '.') continue;
                if (entry.name === 'node_modules' || entry.name === '.git') continue;
                walk(rel);
            } else if (/\.(js|py|html)$/.test(entry.name) && !/^test_/.test(entry.name)) {
                const text = read(rel);
                if (/PLATFORM_COMMISSION_RATE|\b0\.035\b|protectionFee\s*[:=]\s*4\.9|commissionRate\s*[:=]\s*3\b|commission_fee\s*=\s*base_price\s*\*\s*0\.03/.test(text)) offenders.push(rel);
            }
        }
    };
    walk('.');
    assert.deepEqual(offenders, []);
});

test('ancien client de paiement : plus de taux ni d’appel create-intent', () => {
    const client = read('payment-script.js');
    assert.doesNotMatch(client, /create-intent|commissionRate:\s*3|protectionFee:\s*4\.9/);
    assert.match(client, /commissionRate:\s*null/);
    assert.match(client, /financialUnavailable\('Paiement du devis'\)/);
});

test('serveur Python : démarrage refusé par défaut, aucune clé ni projet codés en dur, calcul versionné identique à fee-policy.js', () => {
    const run = spawnSync('python3', ['api/server_python.py'], { cwd: ROOT, encoding: 'utf8', env: { PATH: process.env.PATH } });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /maquette désactivée/);
    const source = read('api/server_python.py');
    assert.doesNotMatch(source, /eyJhbGciOi|gzispjfoywklpqatjyop/, 'plus de clé ni de projet codés en dur');
    assert.doesNotMatch(source, /srv_cents \* 3 \+ 50/);
    const cases = [1, 149, 2969, 2970, 2990, 4950, 4984, 10000, 18000, 24000, 99999, 100000];
    const script = `
import importlib.util, json, sys
spec = importlib.util.spec_from_file_location('srv', 'api/server_python.py'); m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
out = {}
for v in ('v1_3_3', 'v2_5_5'):
    out[v] = {str(c): m.calculate_financials(c / 100, v) for c in ${JSON.stringify(cases)}}
try:
    m.calculate_financials(1.0, 'v9_9_9'); out['unknown'] = 'accepted'
except ValueError:
    out['unknown'] = 'refused'
print(json.dumps(out))`;
    const py = spawnSync('python3', ['-c', script], { cwd: ROOT, encoding: 'utf8' });
    assert.equal(py.status, 0, py.stderr);
    const result = JSON.parse(py.stdout);
    assert.equal(result.unknown, 'refused');
    for (const version of ['v1_3_3', 'v2_5_5']) {
        for (const cents of cases) {
            const expected = feePolicy.calculate(cents, version);
            const got = result[version][String(cents)];
            for (const key of ['service_amount_cents', 'customer_fee_cents', 'customer_total_cents', 'provider_fee_cents', 'provider_net_cents', 'lyann_revenue_cents']) {
                assert.equal(got[key], expected[key], `${version} ${cents} ${key}`);
            }
        }
    }
});

test('ancien script de test navigateur : montants issus de la politique versionnée', () => {
    const script = read('test_e2e_real_browser.py');
    assert.doesNotMatch(script, /\* 0\.03|4\.90|159\.40/);
    assert.match(script, /require\('\.\/fee-policy'\)/);
});

test('contrat client ancien : une route ou une RPC historique ne crée aucun paiement, même appelée avec des droits clients', { skip: SKIP, timeout: 600000 }, async (t) => {
    const { setupJourney } = require('../scripts/qa/lib/journey');
    const j = await setupJourney();
    t.after(() => j.stop());
    const { A, stack, stub, post, deal } = j;
    const d = await deal('Ancien client', [{ title: 'Prestation', description: 'x', amount: 180, percentage: 100 }]);
    const before = () => stack.db.value('SELECT count(*) FROM public.payments');
    const intents = stub.state.intents.size;
    // Routes historiques HTTP : fermées.
    const legacy = await post('/v1/payments/create-intent', A.token, { missionId: d.requestId, amount: 180 });
    assert.ok([410, 503].includes(legacy.status), String(legacy.status));
    const transfer = await post('/v1/payments/validate-and-transfer', A.token, { missionId: d.requestId, providerAmount: 180, providerStripeAccountId: 'acct_x' });
    assert.ok([410, 503].includes(transfer.status), String(transfer.status));
    // Ancienne RPC SQL (3 % sans minimum) : refusée à un client authentifié.
    const rpc = await A.client.rpc('create_milestone_payment_secure', { p_milestone_id: d.milestoneId });
    assert.ok(rpc.error, 'ancienne RPC fermée');
    // Insertion directe dans payments par un client : refusée par RLS / privilèges.
    const direct = await A.client.from('payments').insert({ milestone_id: d.milestoneId, requester_id: A.user.id, service_amount_cents: 18000, customer_total_cents: 18540 });
    assert.ok(direct.error, 'insertion directe refusée');
    assert.equal(before(), '0');
    assert.equal(stub.state.intents.size, intents, 'aucun PaymentIntent créé par un chemin historique');
    // Un ancien serveur (sans version, 3 %) face à un devis 5 % ne peut pas créer le paiement.
    stack.db.query(require('fs').readFileSync(path.join(ROOT, '110_fee_policy_activate_v2_5_5.sql'), 'utf8'));
    const fresh = await deal('Ancien serveur après activation', [{ title: 'Prestation', description: 'x', amount: 180, percentage: 100 }]);
    const row = JSON.stringify({
        requester_id: A.user.id, provider_id: j.B.user.id, service_amount_cents: 18000, customer_fee_cents: 540, customer_total_cents: 18540,
        provider_fee_cents: 540, provider_net_cents: 17460, lyann_revenue_cents: 1080, amount_refunded_cents: 0, currency: 'EUR', metadata: {}
    });
    assert.throws(() => stack.db.query(`SELECT public.lyann_insert_milestone_payment('${fresh.milestoneId}', '${row}'::jsonb)`), /frais ne correspondent pas/);
    assert.equal(before(), '0');
});
