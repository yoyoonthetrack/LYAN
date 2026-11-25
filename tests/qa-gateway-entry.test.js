'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { createQaEntry, suspiciousPath, DEFAULT_PROTECTED_REQUEST_IDS } = require('../scripts/qa/gateway-entry');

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
