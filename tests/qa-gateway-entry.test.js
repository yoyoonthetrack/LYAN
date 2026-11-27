'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { createQaEntry, suspiciousPath, DEFAULT_PROTECTED_REQUEST_IDS, DISPUTE_C_MILESTONE, DISPUTE_C_REFUND_CENTS, DISPUTE_C_TRANSFER_CENTS } = require('../scripts/qa/gateway-entry');
const { computeSettlement, LIVE_EXECUTION_CODE_UNLOCKED } = require('../api/dispute-settlement');
const MILESTONE_B = 'f92c210e-e9ff-4a22-ad1b-952a85af8cf8';
const PLAN_C = { refundCents: DISPUTE_C_REFUND_CENTS, transferCents: DISPUTE_C_TRANSFER_CENTS };

const QA_REQUEST = '11111111-1111-4111-8111-111111111111';
const OTHER_REQUEST = '22222222-2222-4222-8222-222222222222';

async function withEntry(fn) {
    const forwarded = [];
    const logs = [];
    const gateway = async (req, res) => { forwarded.push({ method: req.method, url: req.url, headers: { ...req.headers } }); res.statusCode = 200; res.end('{"success":true}'); };
    const isQaAuthor = async (id) => id === QA_REQUEST;
    const server = http.createServer(createQaEntry({ gateway, isQaAuthor, log: (l) => logs.push(l) }));
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${server.address().port}`;
    try { await fn({ base, forwarded, logs }); } finally { server.close(); }
}

test('fenêtre de recette : 0 % et 70 % pour un litige QA, jamais un litige canonique', () => {
    const { admitRecipeSettlement } = require('../scripts/qa/gateway-entry');
    const qa = { windowOpen: true, qa: true, milestoneId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', disputeId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', execute: false, body: { confirm: true, pct: 0, note: 'recette' } };
    assert.equal(admitRecipeSettlement(qa).code, 'ADMITTED');
    assert.equal(admitRecipeSettlement({ ...qa, body: { confirm: true, pct: 70, note: 'recette' } }).code, 'ADMITTED');
    assert.equal(admitRecipeSettlement({ ...qa, body: { confirm: true, pct: 50, note: 'recette' } }).code, 'QA_DISPUTE_AMOUNT');
    assert.equal(admitRecipeSettlement({ ...qa, windowOpen: false }).code, 'QA_ADMIN_WRITE_FENCED');
    assert.equal(admitRecipeSettlement({ ...qa, qa: false }).code, 'QA_REQUEST_NOT_QA_AUTHOR');
    assert.equal(admitRecipeSettlement({ ...qa, disputeId: 'c564b36b-c6f2-4afb-841b-e77748de10e2' }).code, 'QA_DISPUTE_CANONICAL');
    assert.equal(admitRecipeSettlement({ ...qa, milestoneId: DISPUTE_C_MILESTONE }).code, 'QA_DISPUTE_CANONICAL');
    assert.equal(admitRecipeSettlement({ ...qa, execute: true, body: { confirm: true } }).code, 'ADMITTED');
    assert.equal(admitRecipeSettlement({ ...qa, execute: true, body: { confirm: true, amount_cents: 1 } }).code, 'QA_DISPUTE_AMOUNT');
});

test('les annonces préexistantes sont protégées par identifiant exact, quel que soit leur titre', () => {
    assert.deepEqual(DEFAULT_PROTECTED_REQUEST_IDS, ['3a11a22e-91d4-4dbf-ab70-38184d8f692c', 'c02361df-02a1-4724-8898-fa0d9ba84ec4']);
});

test('écritures administrateur : seule la décision d\'une annonce d\'auteur QA est transmise', async () => {
    await withEntry(async ({ base, forwarded }) => {
        const post = (p, m = 'POST') => fetch(base + p, { method: m });
        for (const id of DEFAULT_PROTECTED_REQUEST_IDS) {
            const r = await post('/v1/admin/moderation-center/content/request/' + id);
            assert.equal(r.status, 403);
            assert.equal((await r.json()).code, 'QA_PROTECTED_REQUEST');
            assert.equal((await post('/v1/admin/moderation-center/content/request/' + id.toUpperCase())).status, 403, 'casse sans effet');
        }
        assert.equal((await (await post('/v1/admin/moderation-center/content/request/' + OTHER_REQUEST)).json()).code, 'QA_REQUEST_NOT_QA_AUTHOR');
        for (const [p, m] of [['/v1/admin/moderation-center/content/bokantaj_post/' + QA_REQUEST, 'POST'], ['/v1/admin/moderation-center/users/' + QA_REQUEST + '/sanction', 'POST'],
            ['/v1/admin/team/x', 'PUT'], ['/v1/admin/x', 'DELETE'], ['/v1/admin/moderation-center/content/request/' + QA_REQUEST + '/x', 'POST']]) {
            assert.equal((await post(p, m)).status, 403, m + ' ' + p);
        }
        assert.equal(forwarded.length, 0, 'rien n\'a atteint la passerelle');
        assert.equal((await post('/v1/admin/moderation-center/content/request/' + QA_REQUEST)).status, 200);
        assert.equal(forwarded.length, 1);
        // Les lectures administrateur passent (la passerelle exige le jeton et le rôle).
        assert.equal((await fetch(base + '/v1/admin/moderation-center')).status, 200);
    });
});

test('porte réduite : /v1 seulement, chemins douteux refusés, en-têtes de réécriture retirés, journal sans secret', async () => {
    await withEntry(async ({ base, forwarded, logs }) => {
        for (const p of ['/', '/package.json', '/v1', '/v1/../package.json', '/v1/%2e%2e/package.json', '/v1//x', '/v1/a%5cb']) assert.equal((await fetch(base + p)).status, 404, p);
        assert.equal(forwarded.length, 0);
        await fetch(base + '/v1/runtime/identity?token=SECRETVALUE', { headers: { authorization: 'Bearer SECRETTOKEN', 'x-original-url': '/package.json', origin: 'capacitor://localhost' } });
        assert.equal(forwarded.length, 1);
        assert.equal('x-original-url' in forwarded[0].headers, false);
        await new Promise((r) => setTimeout(r, 20));
        const text = logs.join('\n');
        assert.match(text, /GET \/v1\/runtime\/identity origin=capacitor:\/\/localhost -> 200/);
        assert.equal(/SECRET/.test(text), false, 'ni jeton ni paramètre dans le journal');
    });
    assert.equal(suspiciousPath('/v1/payments/webhook'), false);
});

test('fenêtre litige C : seul un FINANCE, le jalon C et 70 % franchissent les plafonds', async () => {
    const disputeC = '33333333-3333-4333-8333-333333333333';
    const disputeB = '44444444-4444-4444-8444-444444444444';
    const forwarded = [];
    const gateway = async (req, res) => {
        assert.equal(req.readable, true);
        const chunks = [];
        await new Promise((resolve, reject) => { req.on('data', (c) => chunks.push(c)); req.on('end', resolve); req.on('error', reject); });
        forwarded.push(Buffer.concat(chunks).toString('utf8'));
        res.statusCode = 200;
        res.end('{"success":true}');
    };
    const plan = computeSettlement({
        service_amount_cents: 18000, customer_fee_cents: 900, customer_total_cents: 18900,
        provider_fee_cents: 900, provider_net_cents: 17100, fee_policy_version: 'v2_5_5'
    }, 70);
    assert.equal(plan.refund_cents, 5400);
    assert.equal(plan.transfer_cents, 11970);
    assert.equal(plan.retained_cents, 1530);
    assert.equal(LIVE_EXECUTION_CODE_UNLOCKED, false);
    const server = http.createServer(createQaEntry({
        gateway,
        isQaAuthor: async () => false,
        disputeWindow: true,
        disputeMilestoneOf: async (id) => (id === disputeC ? DISPUTE_C_MILESTONE : MILESTONE_B),
        financeAdminOf: async (authorization) => authorization === 'Bearer finance-test',
        settlementPlanOf: async (id) => (id === disputeC ? PLAN_C : { refundCents: 18900, transferCents: 0 })
    }));
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${server.address().port}`;
    const post = (path, body, token) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: token } : {}) }, body: JSON.stringify(body) });
    try {
        const stranger = await post('/v1/admin/ops/disputes/' + disputeC + '/settlement', { confirm: true, pct: 70 }, 'Bearer demandeur');
        assert.equal((await stranger.json()).code, 'QA_FINANCE_REQUIRED');
        assert.equal((await (await post('/v1/admin/ops/disputes/' + disputeB + '/settlement', { confirm: true, pct: 70 }, 'Bearer finance-test')).json()).code, 'QA_DISPUTE_NOT_C');
        for (const pct of [0, 30, 100]) {
            assert.equal((await (await post('/v1/admin/ops/disputes/' + disputeC + '/settlement', { confirm: true, pct }, 'Bearer finance-test')).json()).code, 'QA_DISPUTE_AMOUNT', String(pct));
        }
        assert.equal((await (await post('/v1/admin/team/x', {}, 'Bearer finance-test')).json()).code, 'QA_ADMIN_WRITE_FENCED');
        const closed = http.createServer(createQaEntry({
            gateway, isQaAuthor: async () => false, disputeWindow: false,
            disputeMilestoneOf: async () => DISPUTE_C_MILESTONE,
            financeAdminOf: async () => true,
            settlementPlanOf: async () => PLAN_C
        }));
        await new Promise((r) => closed.listen(0, '127.0.0.1', r));
        const shut = await fetch('http://127.0.0.1:' + closed.address().port + '/v1/admin/ops/disputes/' + disputeC + '/settlement', {
            method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer finance-test' },
            body: JSON.stringify({ confirm: true, pct: 70 })
        });
        assert.equal((await shut.json()).code, 'QA_ADMIN_WRITE_FENCED');
        closed.close();
        const ok = await post('/v1/admin/ops/disputes/' + disputeC + '/settlement', { confirm: true, pct: 70 }, 'Bearer finance-test');
        assert.equal(ok.status, 200);
        assert.match(forwarded[0], /"pct":70/);
        const execute = await post('/v1/admin/ops/disputes/' + disputeC + '/settlement/execute', { confirm: true }, 'Bearer finance-test');
        assert.equal(execute.status, 200);
        assert.equal(forwarded.length, 2);
    } finally { server.close(); }
});

test('la variable du jalon B n’ouvre pas la fenêtre C', async () => {
    const previousB = process.env.LYANN_QA_DISPUTE_B_WINDOW;
    const previousC = process.env.LYANN_QA_DISPUTE_C_WINDOW;
    process.env.LYANN_QA_DISPUTE_B_WINDOW = '1';
    delete process.env.LYANN_QA_DISPUTE_C_WINDOW;
    const server = http.createServer(createQaEntry({
        gateway: async (_req, res) => { res.statusCode = 200; res.end('{"success":true}'); },
        isQaAuthor: async () => false
    }));
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    try {
        const res = await fetch('http://127.0.0.1:' + server.address().port + '/v1/admin/ops/disputes/33333333-3333-4333-8333-333333333333/settlement', {
            method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer finance-test' },
            body: JSON.stringify({ confirm: true, pct: 70 })
        });
        assert.equal((await res.json()).code, 'QA_ADMIN_WRITE_FENCED');
    } finally {
        server.close();
        if (previousB === undefined) delete process.env.LYANN_QA_DISPUTE_B_WINDOW;
        else process.env.LYANN_QA_DISPUTE_B_WINDOW = previousB;
        if (previousC === undefined) delete process.env.LYANN_QA_DISPUTE_C_WINDOW;
        else process.env.LYANN_QA_DISPUTE_C_WINDOW = previousC;
    }
});

test('annonces QA : identifiant exact + auteur QA + postérieure au compte, jamais le préfixe du titre', () => {
    const { evaluateRequest, PROTECTED_REQUEST_IDS } = require('../scripts/qa/qa-requests');
    assert.deepEqual(PROTECTED_REQUEST_IDS, DEFAULT_PROTECTED_REQUEST_IDS);
    const author = { id: 'u1', created_at: '2026-11-25T10:00:00Z', user_metadata: { account_origin: 'lyann_qa' } };
    const request = { created_at: '2026-11-25T12:00:00Z', title: 'Peinture' };
    const id = '11111111-1111-4111-8111-111111111111';
    assert.equal(evaluateRequest({ id, request, author }).ok, true, 'sans préfixe [QA], un auteur QA suffit');
    assert.equal(evaluateRequest({ id, request: { ...request, title: '[QA] x' }, author: { ...author, user_metadata: {} } }).ok, false, 'préfixe [QA] sans auteur QA : refusé');
    assert.equal(evaluateRequest({ id, request: { ...request, created_at: '2026-11-24T00:00:00Z' }, author }).ok, false);
    for (const p of PROTECTED_REQUEST_IDS) {
        assert.equal(evaluateRequest({ id: p, request: { ...request, title: '[QA] x' }, author }).ok, false, p);
        assert.equal(evaluateRequest({ id: p.toUpperCase(), request, author }).ok, false);
    }
    assert.equal(evaluateRequest({ id: 'abc', request, author }).ok, false);
    assert.equal(evaluateRequest({ id, request: null, author }).ok, false);
});
