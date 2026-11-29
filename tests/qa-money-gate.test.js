'use strict';

// Verrou financier du backend QA : rien qui crée une ressource Stripe, paie, transfère ou rembourse sans armement explicite.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const gate = require('../scripts/qa/money-gate');
const { createQaEntry } = require('../scripts/qa/gateway-entry');

const tmp = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'money-gate-')), 'arm.json');

test('routes verrouillées : seules les écritures financières, jamais les lectures, webhooks, statut ni configuration', () => {
    const f = gate.fenceFor;
    assert.equal(f('POST', '/v1/payments/create-milestone-intent'), 'payment-intent');
    assert.equal(f('POST', '/v1/payments/create-intent'), null, 'historique : déjà fermé (410) par la passerelle');
    assert.equal(f('POST', '/v1/payments/connect/account'), 'connect-account');
    assert.equal(f('POST', '/v1/payments/connect/onboarding-link'), 'connect-onboarding-link');
    assert.equal(f('POST', '/v1/payments/connect/account-session'), 'connect-onboarding-link');
    assert.equal(f('POST', '/v1/payments/customer-session'), 'customer-session');
    assert.equal(f('POST', '/v1/milestones/release-payment'), 'transfer');
    assert.equal(f('POST', '/v1/milestones/claim-transfer'), 'transfer');
    assert.equal(f('POST', '/v1/payments/validate-and-transfer'), null, 'historique : déjà fermé (410) par la passerelle');
    assert.equal(f('POST', '/v1/payments/refund-untransferred'), 'refund');
    assert.equal(f('POST', '/v1/payments/post-transfer-refund-requests/abc/reply'), 'refund');
    assert.equal(f('POST', '/v1/milestones/decide-cancel'), 'refund');
    assert.equal(f('POST', '/v1/payments/create-milestone-intent/'), 'payment-intent', 'barre finale ignorée');
    for (const [m, p] of [['GET', '/v1/payments/connect/status'], ['GET', '/v1/payments/config'], ['POST', '/v1/payments/webhook'], ['POST', '/v1/webhooks/stripe'], ['GET', '/v1/payments/create-milestone-intent'], ['POST', '/v1/milestones/start-work'], ['POST', '/v1/runtime/identity']]) {
        assert.equal(f(m, p), null, m + ' ' + p);
    }
});

test('non armé : refus ; armé : un seul usage, durée limitée, route précise, fichier 0600 exigé', () => {
    const file = tmp();
    let t = 1_000_000;
    const decide = gate.createMoneyGate({ file, now: () => t });
    assert.equal(decide('POST', '/v1/payments/create-milestone-intent').allowed, false);

    gate.writeArm({ routes: ['payment-intent'], ttlMs: 5 * 60 * 1000 }, file, t);
    assert.equal(decide('POST', '/v1/milestones/release-payment').allowed, false, 'une autre famille reste fermée');
    assert.equal(decide('POST', '/v1/payments/create-milestone-intent').allowed, true);
    assert.equal(decide('POST', '/v1/payments/create-milestone-intent').allowed, false, 'usage unique consommé');
    assert.equal(fs.existsSync(file), false);

    gate.writeArm({ routes: ['payment-intent'], ttlMs: 60 * 1000, uses: 2 }, file, t);
    assert.equal(decide('POST', '/v1/payments/create-milestone-intent').allowed, true);
    assert.equal(gate.readArm(file, t).uses, 1);
    t += 61 * 1000;
    assert.equal(decide('POST', '/v1/payments/create-milestone-intent').allowed, false, 'expiré');

    gate.writeArm({ routes: ['payment-intent'], ttlMs: 60 * 1000 }, file, t);
    fs.chmodSync(file, 0o644);
    assert.equal(decide('POST', '/v1/payments/create-milestone-intent').allowed, false, 'fichier lisible par d\'autres : ignoré');
});

test('armement : identifiants, durée et usages bornés ; fichier trafiqué ignoré', () => {
    const file = tmp();
    assert.throws(() => gate.writeArm({ routes: ['payout-everything'], ttlMs: 60000 }, file), /inconnus/);
    assert.throws(() => gate.writeArm({ routes: [], ttlMs: 60000 }, file), /inconnus/);
    assert.throws(() => gate.writeArm({ routes: ['refund'], ttlMs: 2 * 3600 * 1000 }, file), /durée/);
    assert.throws(() => gate.writeArm({ routes: ['refund'], ttlMs: 60000, uses: 50 }, file), /usages/);
    fs.writeFileSync(file, JSON.stringify({ routes: ['payment-intent'], uses: 999, expires_at: new Date(Date.now() + 3600000).toISOString() }), { mode: 0o600 });
    assert.equal(gate.readArm(file), null);
    fs.writeFileSync(file, JSON.stringify({ routes: ['payment-intent'], uses: 1, expires_at: new Date(Date.now() + 10 * 24 * 3600000).toISOString() }), { mode: 0o600 });
    assert.equal(gate.readArm(file), null, 'échéance trop lointaine');
});

test('backend QA : 403 QA_MONEY_NOT_ARMED sans armement, la passerelle n\'est jamais atteinte ; armé, la requête passe une fois', async () => {
    const file = tmp();
    const forwarded = [];
    const server = http.createServer(createQaEntry({
        gateway: async (req, res) => { forwarded.push(req.method + ' ' + req.url); res.statusCode = 200; res.end('{"success":true}'); },
        isQaAuthor: async () => false,
        moneyGate: gate.createMoneyGate({ file })
    }));
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const base = 'http://127.0.0.1:' + server.address().port;
    try {
        const post = (p) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
        const blocked = await post('/v1/payments/create-milestone-intent');
        assert.equal(blocked.status, 403);
        assert.equal((await blocked.json()).code, 'QA_MONEY_NOT_ARMED');
        assert.equal((await post('/v1/payments/connect/account')).status, 403);
        assert.equal((await post('/v1/milestones/release-payment')).status, 403);
        assert.equal(forwarded.length, 0);
        // Les routes non financières traversent le verrou
        assert.equal((await fetch(base + '/v1/payments/config')).status, 200);
        assert.equal((await post('/v1/payments/webhook')).status, 200);

        gate.writeArm({ routes: ['payment-intent'], ttlMs: 60000 }, file);
        assert.equal((await post('/v1/payments/create-milestone-intent')).status, 200);
        assert.equal((await post('/v1/payments/create-milestone-intent')).status, 403, 'un seul PaymentIntent par armement');
        assert.equal(forwarded.filter((l) => /create-milestone-intent/.test(l)).length, 1);
    } finally { server.close(); }
});

test('le point d\'entrée réel installe le verrou et aucun armement n\'existe par défaut dans le dépôt', () => {
    const entry = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'qa', 'gateway-entry.js'), 'utf8');
    assert.match(entry, /moneyGate: createMoneyGate\(/);
    assert.equal(fs.existsSync(path.join(__dirname, '..', 'money-arm.json')), false);
});

test('webhooks Stripe : acceptés seulement depuis cette machine (secret de signature divulgué = inutilisable depuis le réseau local)', async () => {
    const os = require('node:os');
    const own = Object.values(os.networkInterfaces()).flat().find((i) => i && !i.internal && i.family === 'IPv4');
    const { isLocalPeer } = require('../scripts/qa/gateway-entry');
    assert.equal(isLocalPeer('127.0.0.1'), true);
    assert.equal(isLocalPeer('::ffff:127.0.0.1'), true);
    assert.equal(isLocalPeer('203.0.113.9'), false);
    assert.equal(isLocalPeer('192.168.77.77'), false);
    assert.equal(isLocalPeer(''), false);
    if (own) assert.equal(isLocalPeer(own.address), true);

    for (const [peerLocal, expected] of [[true, 200], [false, 403]]) {
        const forwarded = [];
        const server = http.createServer(createQaEntry({
            gateway: async (req, res) => { forwarded.push(req.url); res.statusCode = 200; res.end('{}'); },
            isQaAuthor: async () => false,
            isLocalWebhookPeer: () => peerLocal
        }));
        await new Promise((r) => server.listen(0, '127.0.0.1', r));
        try {
            const base = 'http://127.0.0.1:' + server.address().port;
            for (const p of ['/v1/payments/webhook', '/v1/webhooks/stripe', '/v1/payments/webhook/']) {
                const r = await fetch(base + p, { method: 'POST', body: '{}' });
                assert.equal(r.status, expected, p);
                if (!peerLocal) assert.equal((await r.json()).code, 'QA_WEBHOOK_LOCAL_ONLY');
            }
            assert.equal((await fetch(base + '/v1/payments/config')).status, 200, 'les autres routes ne dépendent pas de ce contrôle');
            assert.equal(forwarded.filter((u) => /webhook|webhooks/.test(u)).length, peerLocal ? 3 : 0);
        } finally { server.close(); }
    }
});

test('un test automatique ne peut pas consommer l\'armement réel de l\'utilisateur', () => {
    const hosted = fs.readFileSync(path.join(__dirname, 'qa-hosted-scripts.test.js'), 'utf8');
    assert.match(hosted, /LYANN_QA_MONEY_ARM_FILE: path\.join\(require\('os'\)\.tmpdir\(\)/, 'le backend lancé par les tests utilise un fichier d\'armement jetable');
    const src = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'qa', 'money-gate.js'), 'utf8');
    assert.match(src, /process\.env\.LYANN_QA_MONEY_ARM_FILE \|\|/);
});
