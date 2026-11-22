'use strict';

// Approbation / refus manuel d'une annonce sans les colonnes de verrou humain
// (requests ne les a pas). Aucune base : un faux client Supabase en mémoire.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { decideRequestModeration } = require('../api/request-moderation-decision');
const { createModerationCenter } = require('../api/admin-moderation-center');
const { registerContentModerationRoutes } = require('../api/content-moderation-routes');

const HUMAN_COLUMNS = ['human_moderation_lock', 'human_decision', 'previous_public_status'];
const ID = 'c02361df-02a1-4724-8898-fa0d9ba84ec4';
const QA_ID = '3a11a22e-91d4-4dbf-ab70-38184d8f692c';

// requests : aucune colonne human_*. Toute écriture qui en contient échoue comme sur la base.
function createFake(store, hooks = {}) {
    store.writes = store.writes || [];
    const columns = {
        requests: new Set(['id', 'title', 'description', 'requester_id', 'status', 'visibility', 'public_moderation_status', 'media_urls', 'location', 'created_at'])
    };
    const apply = (row, filters) => filters.every((f) => {
        if (f.type === 'eq') return row[f.col] === f.val;
        if (f.type === 'in') return f.val.includes(row[f.col]);
        if (f.type === 'is') return (row[f.col] == null) === (f.val === null);
        return true;
    });
    function from(table) {
        const q = { filters: [], op: 'select', payload: null };
        const run = (single) => {
            if (hooks.fail && hooks.fail(table, q.op)) return { data: null, error: { message: 'boom' } };
            if (q.op === 'update' && columns[table]) {
                const unknown = Object.keys(q.payload).filter((k) => !columns[table].has(k));
                if (unknown.length) return { data: null, error: { message: `column ${unknown[0]} of relation ${table} does not exist` } };
            }
            let rows = (store[table] || []).filter((r) => apply(r, q.filters));
            if (q.op === 'update') {
                if (hooks.beforeUpdate) hooks.beforeUpdate(table, q, store);
                rows = (store[table] || []).filter((r) => apply(r, q.filters));
                store.writes.push({ table, op: 'update', payload: { ...q.payload }, matched: rows.length });
                rows.forEach((r) => {
                    Object.assign(r, q.payload);
                    if (hooks.afterRowUpdate) hooks.afterRowUpdate(table, r, store);
                });
            }
            return { data: single ? (rows[0] ? { ...rows[0] } : null) : rows, error: null };
        };
        const api = {
            select() { return api; },
            eq(col, val) { q.filters.push({ type: 'eq', col, val }); return api; },
            in(col, val) { q.filters.push({ type: 'in', col, val }); return api; },
            is(col, val) { q.filters.push({ type: 'is', col, val }); return api; },
            update(payload) { q.op = 'update'; q.payload = payload; return api; },
            upsert(payload) { store.writes.push({ table, op: 'upsert', payload }); return Promise.resolve({ data: null, error: null }); },
            insert(payload) {
                store[table] = (store[table] || []).concat(payload);
                store.writes.push({ table, op: 'insert', payload });
                return Promise.resolve({ data: payload, error: null });
            },
            order() { return api; },
            limit() { return api; },
            maybeSingle() { return Promise.resolve(run(true)); },
            then(resolve, reject) { return Promise.resolve(run(false)).then(resolve, reject); }
        };
        return api;
    }
    return { from };
}

function freshStore() {
    return {
        requests: [
            { id: ID, title: 'Fuite d’eau voiture', requester_id: 'owner-1', status: 'OPEN', visibility: 'PUBLIC', public_moderation_status: 'pending', media_urls: [] },
            { id: QA_ID, title: '[QA] Test', requester_id: 'owner-1', status: 'OPEN', visibility: 'PUBLIC', public_moderation_status: 'pending', media_urls: [] }
        ],
        moderation_jobs: [
            { id: 'job-1', subject_type: 'request', subject_id: ID, status: 'queued', attempts: 0 },
            { id: 'job-qa', subject_type: 'request', subject_id: QA_ID, status: 'queued', attempts: 0 }
        ],
        admin_audit_events: []
    };
}

const requestWrites = (store) => store.writes.filter((w) => w.table === 'requests' && w.op === 'update');

test('approve: pending -> approved, job queued -> done, no human column written', async () => {
    const store = freshStore();
    const out = await decideRequestModeration({ supabaseAdmin: createFake(store), id: ID, decision: 'approved' });
    assert.equal(out.ok, true);
    assert.equal(out.changed, true);
    assert.equal(store.requests[0].public_moderation_status, 'approved');
    assert.equal(store.moderation_jobs[0].status, 'done');
    assert.equal(store.moderation_jobs[0].reason_code, 'admin_approved');
    assert.ok(store.moderation_jobs[0].finished_at);
    for (const write of requestWrites(store)) {
        for (const column of HUMAN_COLUMNS) assert.ok(!(column in write.payload), `${column} must not be written on requests`);
    }
    assert.deepEqual(requestWrites(store)[0].payload, { public_moderation_status: 'approved' });
});

test('the other announcement and its job are untouched', async () => {
    const store = freshStore();
    await decideRequestModeration({ supabaseAdmin: createFake(store), id: ID, decision: 'approved' });
    assert.equal(store.requests[1].public_moderation_status, 'pending');
    assert.equal(store.moderation_jobs[1].status, 'queued');
    assert.ok(store.writes.every((w) => !(w.table === 'requests' && w.payload && w.matched > 1)));
});

test('reject: pending -> rejected and job closed with admin_rejected', async () => {
    const store = freshStore();
    const out = await decideRequestModeration({ supabaseAdmin: createFake(store), id: ID, decision: 'rejected' });
    assert.equal(out.ok, true);
    assert.equal(store.requests[0].public_moderation_status, 'rejected');
    assert.equal(store.moderation_jobs[0].status, 'done');
    assert.equal(store.moderation_jobs[0].reason_code, 'admin_rejected');
});

test('a repeated approval writes nothing more on the announcement', async () => {
    const store = freshStore();
    const db = createFake(store);
    await decideRequestModeration({ supabaseAdmin: db, id: ID, decision: 'approved' });
    const writesAfterFirst = requestWrites(store).length;
    const second = await decideRequestModeration({ supabaseAdmin: db, id: ID, decision: 'approved' });
    assert.equal(second.ok, true);
    assert.equal(second.changed, false);
    assert.equal(requestWrites(store).length, writesAfterFirst);
    assert.equal(store.moderation_jobs[0].status, 'done');
});

test('a repeated approval heals a job left open by a partial failure', async () => {
    const store = freshStore();
    let failJobs = true;
    const db = createFake(store, { fail: (table, op) => failJobs && table === 'moderation_jobs' && op === 'update' });
    const first = await decideRequestModeration({ supabaseAdmin: db, id: ID, decision: 'approved' });
    assert.equal(first.ok, false);
    assert.equal(first.status, 500);
    assert.equal(first.changed, true);
    assert.match(first.error, /Relancez la même décision/);
    assert.equal(store.requests[0].public_moderation_status, 'approved');
    assert.equal(store.moderation_jobs[0].status, 'queued');
    failJobs = false;
    const retry = await decideRequestModeration({ supabaseAdmin: db, id: ID, decision: 'approved' });
    assert.equal(retry.ok, true);
    assert.equal(retry.changed, false);
    assert.equal(store.moderation_jobs[0].status, 'done');
});

test('a finished job is not rewritten by a repeated decision', async () => {
    const store = freshStore();
    store.moderation_jobs[0].status = 'done';
    store.moderation_jobs[0].reason_code = 'approved';
    store.requests[0].public_moderation_status = 'approved';
    const out = await decideRequestModeration({ supabaseAdmin: createFake(store), id: ID, decision: 'approved' });
    assert.equal(out.ok, true);
    assert.equal(store.moderation_jobs[0].reason_code, 'approved');
});

test('a concurrent decision is refused, not overwritten', async () => {
    const store = freshStore();
    const db = createFake(store, {
        beforeUpdate: (table, q, s) => { if (table === 'requests') s.requests[0].public_moderation_status = 'rejected'; }
    });
    const out = await decideRequestModeration({ supabaseAdmin: db, id: ID, decision: 'approved' });
    assert.equal(out.ok, false);
    assert.equal(out.status, 409);
    assert.equal(store.requests[0].public_moderation_status, 'rejected');
    assert.equal(store.moderation_jobs[0].status, 'queued');
});

test('rejecting an already visible announcement fails when the database keeps it approved', async () => {
    const store = freshStore();
    store.requests[0].public_moderation_status = 'approved';
    // Le trigger enforce_request_moderation remet approved pour un retrait par le service.
    const db = createFake(store, { afterRowUpdate: (table, row) => { if (table === 'requests' && row.public_moderation_status === 'rejected') row.public_moderation_status = 'approved'; } });
    const out = await decideRequestModeration({ supabaseAdmin: db, id: ID, decision: 'rejected' });
    assert.equal(out.ok, false);
    assert.equal(out.status, 409);
    assert.equal(store.moderation_jobs[0].status, 'queued');
});

test('unknown announcement, bad decision and read errors are refused without any write', async () => {
    const store = freshStore();
    const db = createFake(store);
    assert.equal((await decideRequestModeration({ supabaseAdmin: db, id: 'nope', decision: 'approved' })).status, 404);
    assert.equal((await decideRequestModeration({ supabaseAdmin: db, id: ID, decision: 'hide' })).status, 400);
    const broken = createFake(store, { fail: (table, op) => table === 'requests' && op === 'select' });
    assert.equal((await decideRequestModeration({ supabaseAdmin: broken, id: ID, decision: 'approved' })).status, 500);
    assert.equal(store.writes.length, 0);
});

test('a missing legacy status (null) can be decided', async () => {
    const store = freshStore();
    store.requests[0].public_moderation_status = null;
    const out = await decideRequestModeration({ supabaseAdmin: createFake(store), id: ID, decision: 'approved' });
    assert.equal(out.ok, true);
    assert.equal(store.requests[0].public_moderation_status, 'approved');
});

test('moderation center: approval is audited once, a repeat adds no second audit', async () => {
    const store = freshStore();
    const center = createModerationCenter({ supabaseAdmin: createFake(store) });
    const first = await center.applyContentDecision({ subject: 'request', id: ID, decision: 'approved', reason: 'QA', actorId: 'admin-1' });
    assert.equal(first.ok, true);
    assert.equal(first.visible, true);
    assert.equal(first.audit_stored, true);
    assert.equal(first.row.public_moderation_status, 'approved');
    assert.equal(store.admin_audit_events.length, 1);
    assert.equal(store.admin_audit_events[0].action, 'CONTENT_MODERATION');
    assert.equal(store.admin_audit_events[0].target_type, 'request');
    assert.deepEqual(store.admin_audit_events[0].before_state, { public_moderation_status: 'pending' });
    assert.deepEqual(store.admin_audit_events[0].after_state, { public_moderation_status: 'approved' });
    assert.equal(store.admin_audit_events[0].actor_id, 'admin-1');
    const repeat = await center.applyContentDecision({ subject: 'request', id: ID, decision: 'approved', actorId: 'admin-1' });
    assert.equal(repeat.ok, true);
    assert.equal(repeat.unchanged, true);
    assert.equal(store.admin_audit_events.length, 1);
    assert.equal(store.requests[1].public_moderation_status, 'pending');
});

test('moderation center: refusal is audited, hide and restore are not offered for announcements', async () => {
    const store = freshStore();
    const center = createModerationCenter({ supabaseAdmin: createFake(store) });
    const rejected = await center.applyContentDecision({ subject: 'request', id: ID, decision: 'rejected', actorId: 'admin-1' });
    assert.equal(rejected.ok, true);
    assert.equal(rejected.visible, false);
    assert.equal(store.admin_audit_events.length, 1);
    for (const decision of ['hide', 'restore']) {
        const out = await center.applyContentDecision({ subject: 'request', id: QA_ID, decision, actorId: 'admin-1' });
        assert.equal(out.ok, false);
        assert.equal(out.status, 400);
    }
    assert.equal(store.requests[1].public_moderation_status, 'pending');
    assert.equal(store.admin_audit_events.length, 1);
});

test('moderation center keeps the Bokantaj human lock behaviour', async () => {
    const store = {
        bokantaj_posts: [{ id: 'p1', content: 'x', public_moderation_status: 'approved', human_moderation_lock: false }],
        moderation_jobs: [], admin_audit_events: []
    };
    const db = createFake(store);
    // bokantaj_posts : pas de liste de colonnes imposée dans le faux client
    const center = createModerationCenter({ supabaseAdmin: db });
    const hidden = await center.applyContentDecision({ subject: 'post', id: 'p1', decision: 'hide', actorId: 'a' });
    assert.equal(hidden.ok, true);
    assert.equal(store.bokantaj_posts[0].human_moderation_lock, true);
    assert.equal(store.bokantaj_posts[0].human_decision, 'hide');
    assert.equal(store.bokantaj_posts[0].public_moderation_status, 'rejected');
});

function opsHarness(store, hooks) {
    const handlers = {};
    const app = { post(route, handler) { handlers[route] = handler; }, get(route, handler) { handlers[route] = handler; }, all() {}, use() {}, put() {}, patch() {}, delete() {} };
    const audits = [];
    const db = createFake(store, hooks);
    if (hooks && hooks.rpc) db.rpc = hooks.rpc;
    registerContentModerationRoutes(app, {
        supabaseAdmin: db,
        verifyAdminPermission: async () => ({ authorized: true, userId: 'owner-admin' }),
        recordMaisonAudit: async (...args) => { audits.push(args); }
    });
    async function call(subject, id, decision) {
        let status = 200; let body;
        const res = { status(code) { status = code; return res; }, json(payload) { body = payload; return res; } };
        await handlers['/v1/admin/ops/moderation/:subject/:id']({ body: { decision }, params: { subject, id }, headers: {} }, res);
        return { status, body };
    }
    return { call, audits };
}

test('ops route: approving an announcement works, audits once and closes the job', async () => {
    const store = freshStore();
    const { call, audits } = opsHarness(store);
    const out = await call('request', ID, 'approve');
    assert.equal(out.status, 200);
    assert.equal(out.body.success, true);
    assert.equal(out.body.visible, true);
    assert.equal(out.body.lifecycle_status, 'PUBLISHED_VISIBLE');
    assert.equal(store.requests[0].public_moderation_status, 'approved');
    assert.equal(store.moderation_jobs[0].status, 'done');
    assert.equal(audits.length, 1);
    assert.deepEqual(audits[0].slice(0, 3), ['owner-admin', 'CONTENT_MODERATION', ID]);
    assert.equal(store.requests[1].public_moderation_status, 'pending');
    assert.equal(store.moderation_jobs[1].status, 'queued');

    const again = await call('request', ID, 'approve');
    assert.equal(again.status, 200);
    assert.equal(again.body.unchanged, true);
    assert.equal(audits.length, 1);
});

test('ops route: refusal works and a visible announcement cannot be silently kept', async () => {
    const store = freshStore();
    const { call, audits } = opsHarness(store);
    const rejected = await call('request', ID, 'reject');
    assert.equal(rejected.status, 200);
    assert.equal(rejected.body.lifecycle_status, 'REJECTED');
    assert.equal(rejected.body.visible, false);
    assert.equal(audits.length, 1);

    const store2 = freshStore();
    store2.requests[0].public_moderation_status = 'approved';
    const stubborn = opsHarness(store2, { afterRowUpdate: (table, row) => { if (table === 'requests' && row.public_moderation_status === 'rejected') row.public_moderation_status = 'approved'; } });
    const refused = await stubborn.call('request', ID, 'reject');
    assert.equal(refused.status, 409);
    assert.equal(refused.body.success, false);
    assert.equal(stubborn.audits.length, 0);
    assert.equal(store2.moderation_jobs[0].status, 'queued');
});

test('ops route: unknown announcement is 404 and writes nothing', async () => {
    const store = freshStore();
    const { call, audits } = opsHarness(store);
    const out = await call('request', '00000000-0000-4000-8000-000000000000', 'approve');
    assert.equal(out.status, 404);
    assert.equal(audits.length, 0);
    assert.equal(store.writes.length, 0);
});

test('ops route keeps the human lock columns for Bokantaj posts', async () => {
    const store = {
        bokantaj_posts: [{ id: 'p1', content: 'x', public_moderation_status: 'pending', human_moderation_lock: false, media_urls: [] }],
        moderation_jobs: [{ id: 'j', subject_type: 'post', subject_id: 'p1', status: 'queued' }]
    };
    const { call, audits } = opsHarness(store);
    const out = await call('post', 'p1', 'reject');
    assert.equal(out.status, 200);
    assert.equal(store.bokantaj_posts[0].human_moderation_lock, true);
    assert.equal(store.bokantaj_posts[0].human_decision, 'reject');
    assert.equal(store.moderation_jobs[0].status, 'done');
    assert.equal(audits.length, 1);
});

test('no administrative route writes the human lock columns for requests', () => {
    const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
    const helper = read('api/request-moderation-decision.js').replace(/\/\/.*$/gm, '');
    for (const column of HUMAN_COLUMNS) {
        assert.ok(!helper.includes(column), `${column} absent from the request decision code`);
    }
    assert.match(read('api/admin-moderation-center.js'), /subject === 'request'\) return applyRequestDecision/);
    assert.match(read('api/content-moderation-routes.js'), /if \(subject === 'request'\) \{[\s\S]{0,200}decideRequestModeration/);
    assert.doesNotMatch(helper, /previous_public_status|\.delete\(|stripe|payment/i);
    // Un seul appel de fonction est autorisé : le retrait d'une annonce approuvée (migration 101).
    const rpcCalls = [...helper.matchAll(/rpc\(\s*'([a-z_]+)'/g)].map((m) => m[1]);
    assert.deepEqual(rpcCalls, ['admin_withdraw_request']);
    assert.equal((helper.match(/\.rpc\(/g) || []).length, 1);
});

function withRpc(db, handler) { return Object.assign(db, { rpc: async (name, args) => handler(name, args) }); }

test('withdrawing an approved announcement goes through admin_withdraw_request, closes the job, audits once', async () => {
    const store = freshStore();
    store.requests[0].public_moderation_status = 'approved';
    const calls = [];
    const db = withRpc(createFake(store), async (name, args) => {
        calls.push([name, args]);
        store.requests[0].public_moderation_status = 'rejected';
        return { data: 'rejected', error: null };
    });
    const out = await decideRequestModeration({ supabaseAdmin: db, id: ID, decision: 'rejected' });
    assert.equal(out.ok, true);
    assert.equal(out.changed, true);
    assert.equal(out.before, 'approved');
    assert.deepEqual(calls, [['admin_withdraw_request', { p_request_id: ID }]]);
    assert.equal(requestWrites(store).length, 0, 'aucun UPDATE direct : la fonction écrit seule');
    assert.equal(store.moderation_jobs[0].status, 'done');
    assert.equal(store.moderation_jobs[0].reason_code, 'admin_rejected');
});

test('withdrawal: function missing on the database falls back to the guarded update and fails with an explicit 409', async () => {
    const store = freshStore();
    store.requests[0].public_moderation_status = 'approved';
    const db = withRpc(createFake(store, { afterRowUpdate: (table, row) => { if (table === 'requests' && row.public_moderation_status === 'rejected') row.public_moderation_status = 'approved'; } }),
        async () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.admin_withdraw_request(p_request_id) in the schema cache' } }));
    const out = await decideRequestModeration({ supabaseAdmin: db, id: ID, decision: 'rejected' });
    assert.equal(out.ok, false);
    assert.equal(out.status, 409);
    assert.match(out.error, /migration 101/);
    assert.equal(store.moderation_jobs[0].status, 'queued');
});

test('withdrawal: other function errors are a 500, nothing else is written; a changed status is a 409', async () => {
    const store = freshStore();
    store.requests[0].public_moderation_status = 'approved';
    const broken = withRpc(createFake(store), async () => ({ data: null, error: { code: '57014', message: 'timeout' } }));
    const failed = await decideRequestModeration({ supabaseAdmin: broken, id: ID, decision: 'rejected' });
    assert.equal(failed.status, 500);
    assert.equal(store.writes.length, 0);
    const raced = withRpc(createFake(store), async () => ({ data: 'pending', error: null }));
    assert.equal((await decideRequestModeration({ supabaseAdmin: raced, id: ID, decision: 'rejected' })).status, 409);
    const gone = withRpc(createFake(store), async () => ({ data: 'not_found', error: null }));
    assert.equal((await decideRequestModeration({ supabaseAdmin: gone, id: ID, decision: 'rejected' })).status, 404);
    assert.equal(store.moderation_jobs[0].status, 'queued');
});

test('withdrawal: a repeated withdrawal of an already rejected announcement does not call the function', async () => {
    const store = freshStore();
    store.requests[0].public_moderation_status = 'rejected';
    let called = false;
    const db = withRpc(createFake(store), async () => { called = true; return { data: 'rejected', error: null }; });
    const out = await decideRequestModeration({ supabaseAdmin: db, id: ID, decision: 'rejected' });
    assert.equal(out.ok, true);
    assert.equal(out.changed, false);
    assert.equal(called, false);
});

test('ops route: withdrawing a visible announcement is audited and the announcement is no longer visible', async () => {
    const store = freshStore();
    store.requests[0].public_moderation_status = 'approved';
    const harness = opsHarness(store, { rpc: async () => { store.requests[0].public_moderation_status = 'rejected'; return { data: 'rejected', error: null }; } });
    const out = await harness.call('request', ID, 'reject');
    assert.equal(out.status, 200);
    assert.equal(out.body.visible, false);
    assert.equal(out.body.lifecycle_status, 'REJECTED');
    assert.equal(harness.audits.length, 1);
});

test('admin screen: an announcement offers Retirer when visible and Réapprouver when refused, never Masquer', () => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'admin-script.js'), 'utf8');
    const block = src.match(/window\.modRowActions = function\(row\) \{[\s\S]*?\n    \};/)[0];
    const sandbox = { window: {} };
    new Function('window', block)(sandbox.window);
    const decisions = (row) => [...sandbox.window.modRowActions(row).matchAll(/adminDecideModeration\('[a-z]+','[^']+','([a-z]+)'\)/g)].map((m) => m[1]);
    assert.deepEqual(decisions({ subject: 'request', id: '1', status_key: 'approved', visible: true }), ['rejected']);
    assert.deepEqual(decisions({ subject: 'request', id: '1', status_key: 'rejected' }), ['approved']);
    assert.deepEqual(decisions({ subject: 'request', id: '1', status_key: 'pending' }), ['approved', 'rejected']);
    assert.deepEqual(decisions({ subject: 'post', id: '1', status_key: 'approved', visible: true }), ['hide']);
});
