'use strict';

// Isolation du Stripe Test QA : un paiement QA ne doit jamais atteindre un endpoint historique (staging.lyann.app, lyann.app…).
// Tout est testé avec des faux clients Stripe : aucune requête réseau, rien n'est écrit ni désactivé.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const iso = require('../scripts/qa/stripe-isolation');

const ACCT = 'acct_1ABCDEFGHIJKLMNO';
const SK = 'sk_test_51ABCDEFGHIJKLMNO' + 'x'.repeat(60);
const PK = 'pk_test_51ABCDEFGHIJKLMNO' + 'y'.repeat(60);
const WH = 'whsec_' + 'z'.repeat(32);
const ENV = { STRIPE_SECRET_KEY: SK, STRIPE_PUBLISHABLE_KEY: PK, STRIPE_WEBHOOK_SECRET: WH };
const CLI = { accountId: ACCT, webhookSecret: WH };

test('domaines historiques reconnus, domaines non historiques acceptés', () => {
    for (const url of ['https://staging.lyann.app/v1/payments/webhook', 'https://lyann.app/v1/payments/webhook', 'https://www.lyann.app/x', 'https://admin.lyann.app/', 'https://lyann-git-main-x.vercel.app/hook', 'https://tdktfbtqceldlaeqjtow.supabase.co/functions/v1/x', 'https://gzispjfoywklpqatjyop.supabase.co/x', 'pas une url', '']) {
        assert.equal(iso.isHistoricWebhookUrl(url), true, url);
    }
    for (const url of ['https://qa-hooks.example.net/stripe', 'https://bmbmdnytctdxktwjmmqn.supabase.co/functions/v1/x']) assert.equal(iso.isHistoricWebhookUrl(url), false, url);
});

test('seuls les endpoints ACTIFS vers un domaine historique bloquent ; v1 et destinations v2', () => {
    const v1 = [
        { id: 'we_stagingEnabled', url: 'https://staging.lyann.app/v1/payments/webhook', status: 'enabled' },
        { id: 'we_prodDisabled', url: 'https://lyann.app/v1/payments/webhook', status: 'disabled' },
        { id: 'we_qaOk', url: 'https://qa-hooks.example.net/stripe', status: 'enabled' }
    ];
    const problems = iso.webhookEndpointProblems(v1, []);
    assert.equal(problems.length, 1);
    assert.match(problems[0], /staging\.lyann\.app/);
    assert.deepEqual(iso.webhookEndpointProblems([v1[1], v1[2]], []), []);
    const v2 = [
        { id: 'we_v2Staging', type: 'webhook_endpoint', status: 'enabled', webhook_endpoint: { url: 'https://staging.lyann.app/v1/payments/webhook' } },
        { id: 'we_v2Off', type: 'webhook_endpoint', status: 'disabled', webhook_endpoint: { url: 'https://lyann.app/x' } },
        { id: 'we_v2Bridge', type: 'amazon_eventbridge', status: 'enabled' }
    ];
    assert.equal(iso.webhookEndpointProblems([], v2).length, 1);
});

test('identité : sandbox indépendant, clés, profil CLI et secret de webhook du même compte', () => {
    assert.deepEqual(iso.identityProblems({ env: ENV, accountId: ACCT, cli: CLI }), []);
    const has = (res, re) => res.some((p) => re.test(p));
    // Compte historique
    const hist = 'acct_1U1RkJLqYzmscXLu';
    const histEnv = { ...ENV, STRIPE_SECRET_KEY: 'sk_test_51U1RkJLqYzmscXLu' + 'x'.repeat(60), STRIPE_PUBLISHABLE_KEY: 'pk_test_51U1RkJLqYzmscXLu' + 'y'.repeat(60) };
    assert.ok(has(iso.identityProblems({ env: histEnv, accountId: hist, cli: { accountId: hist, webhookSecret: WH } }), /historique/));
    // Clé publiable d'un autre compte, ou illisible
    assert.ok(has(iso.identityProblems({ env: { ...ENV, STRIPE_PUBLISHABLE_KEY: 'pk_test_51ZZZZZZZZZZZZZZZ' + 'y'.repeat(60) }, accountId: ACCT, cli: CLI }), /clé publiable appartient à un autre compte/));
    assert.ok(has(iso.identityProblems({ env: { ...ENV, STRIPE_PUBLISHABLE_KEY: 'pk_test_unknownformat' }, accountId: ACCT, cli: CLI }), /clé publiable ne permet pas/));
    // Profil CLI sur un autre compte, absent, secret de webhook d'une autre session
    assert.ok(has(iso.identityProblems({ env: ENV, accountId: ACCT, cli: { accountId: 'acct_1OTHEROTHEROTHER', webhookSecret: WH } }), /profil du Stripe CLI/));
    assert.ok(has(iso.identityProblems({ env: ENV, accountId: ACCT, cli: null }), /illisible/));
    assert.ok(has(iso.identityProblems({ env: { ...ENV, STRIPE_WEBHOOK_SECRET: 'whsec_' + 'q'.repeat(32) }, accountId: ACCT, cli: CLI }), /STRIPE_WEBHOOK_SECRET n'est pas celui/));
    assert.ok(has(iso.identityProblems({ env: ENV, accountId: ACCT, cli: { accountId: ACCT, webhookSecret: '' } }), /session `stripe listen` illisible/));
    // Aucun secret dans les messages
    const all = iso.identityProblems({ env: { ...ENV, STRIPE_WEBHOOK_SECRET: 'whsec_' + 'q'.repeat(32) }, accountId: ACCT, cli: CLI }).join(' ');
    assert.equal(/sk_test_|pk_test_|whsec_[a-z]/.test(all), false);
});

function fakeStripe({ endpoints = [], destinations = [], v2Fails = false } = {}) {
    const calls = [];
    return {
        calls,
        accounts: { retrieve: async () => { calls.push('accounts.retrieve'); return { id: ACCT }; } },
        webhookEndpoints: { list: async () => { calls.push('webhookEndpoints.list'); return { data: endpoints }; } },
        v2: { core: { eventDestinations: { list() { calls.push('eventDestinations.list'); return { async *[Symbol.asyncIterator]() { if (v2Fails) throw new Error('forbidden'); yield* destinations; } }; } } } }
    };
}

test('verifyStripeQaIsolation : lectures seules, refus si un endpoint historique est actif, avertissement si v2 illisible', async () => {
    const clean = fakeStripe();
    const ok = await iso.verifyStripeQaIsolation({ env: ENV, stripe: clean, cli: CLI });
    assert.deepEqual(ok.problems, []);
    assert.deepEqual(clean.calls.filter((c) => !/\.(retrieve|list)$/.test(c)), [], 'aucune écriture');

    const dirty = fakeStripe({ endpoints: [{ id: 'we_staging0001', url: 'https://staging.lyann.app/v1/payments/webhook', status: 'enabled' }] });
    const refused = await iso.verifyStripeQaIsolation({ env: ENV, stripe: dirty, cli: CLI });
    assert.equal(refused.problems.length, 1);
    assert.match(refused.problems[0], /domaine historique/);

    const v2 = await iso.verifyStripeQaIsolation({ env: ENV, stripe: fakeStripe({ v2Fails: true }), cli: CLI });
    assert.deepEqual(v2.problems, []);
    assert.equal(v2.warnings.length, 1);
});

test('readCliIdentity : profil dédié, valeurs non affichées, absence => null', () => {
    const seen = [];
    const run = (cmd, args) => {
        seen.push(args.join(' '));
        if (args[0] === 'get') return '▸ Running in test\n{"id":"' + ACCT + '"}';
        return WH + '\n';
    };
    assert.deepEqual(iso.readCliIdentity('lyann-qa', run), { accountId: ACCT, livemode: false, webhookSecret: WH });
    assert.ok(seen.every((a) => /-p lyann-qa/.test(a)), 'toujours le profil dédié, jamais le profil par défaut');
    assert.equal(iso.readCliIdentity('absent', () => { throw new Error('not logged in'); }), null);
});

test('le démarrage du backend QA et les scripts de saisie appellent bien ce contrôle avant tout lancement', () => {
    const root = path.join(__dirname, '..');
    const server = fs.readFileSync(path.join(root, 'scripts', 'qa', 'hosted-qa-server.js'), 'utf8');
    assert.ok(server.indexOf('verifyStripeQaIsolation({') > 0);
    assert.ok(server.indexOf('verifyStripeQaIsolation({') < server.indexOf("argv.includes('--execute')"), 'avant la simulation comme avant le lancement');
    const listen = fs.readFileSync(path.join(root, 'scripts', 'qa', 'stripe-listen.sh'), 'utf8');
    assert.match(listen, /PROFILE="\$\{LYANN_STRIPE_CLI_PROFILE:-lyann-qa\}"/);
    assert.match(listen, /acct_1U1RkJLqYzmscXLu\) echo "refusé/);
    assert.match(listen, /stripe listen -p "\$PROFILE" --forward-to/);
    const keys = fs.readFileSync(path.join(root, 'scripts', 'qa', 'stripe-test-keys.sh'), 'utf8');
    assert.match(keys, /compte historique/);
    // Aucun script QA ne désactive ni ne modifie un webhook
    for (const file of ['stripe-isolation.js', 'stripe-test-verify.js', 'hosted-qa-server.js', 'stripe-listen.sh']) {
        const text = fs.readFileSync(path.join(root, 'scripts', 'qa', file), 'utf8');
        assert.equal(/webhookEndpoints\.(update|del|create)|webhook_endpoints\/we_|eventDestinations\.(update|disable|delete|create)/.test(text), false, file);
    }
});
