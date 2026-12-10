'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { registerDisputeSettlement, paymentCoveredBySettlement } = require('../api/dispute-settlement');
const { makeWorld, createFakeStripe, createMemoryStore } = require('./helpers/dispute-settlement-fakes');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

function harness({ rights = ['disputes.manage', 'finance.refund'], env = {}, productionTarget = false } = {}) {
    const world = makeWorld();
    const stripe = createFakeStripe(world);
    const routes = {};
    const app = {
        get: (route, handler) => { routes['GET ' + route] = handler; },
        post: (route, handler) => { routes['POST ' + route] = handler; }
    };
    const saved = {};
    const wanted = { LYANN_DISPUTE_SETTLEMENT_EXECUTION: undefined, STRIPE_SECRET_KEY: 'sk_test_fake', SUPABASE_URL: 'https://tdktfbtqceldlaeqjtow.supabase.co', ...env };
    for (const key of Object.keys(wanted)) {
        saved[key] = process.env[key];
        if (wanted[key] === undefined) delete process.env[key]; else process.env[key] = wanted[key];
    }
    registerDisputeSettlement(app, {
        supabaseAdmin: null,
        store: createMemoryStore(world),
        verifyAdminPermission: async (req, permission) => (rights.includes(permission)
            ? { authorized: true, userId: 'admin-1', email: 'a@x', role: 'ADMIN' }
            : { authorized: false, status: 403, error: 'Refusé' }),
        notifyDealParty: async () => true,
        getStripe: () => stripe,
        productionTarget: () => productionTarget,
        rejectProduction: (req, res) => {
            if (!productionTarget) return false;
            res.status(403).json({ success: false, code: 'PRODUCTION_FORBIDDEN' });
            return true;
        },
        connectAccount: async () => ({ ok: true, accountId: 'acct_pro' })
    });
    const restore = () => {
        for (const key of Object.keys(saved)) {
            if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key];
        }
    };
    const call = async (key, { params = { id: 'disp-1' }, query = {}, body = {} } = {}) => {
        const out = { status: 200, body: null };
        const res = {
            status(code) { out.status = code; return res; },
            json(payload) { out.body = payload; return res; }
        };
        await routes[key]({ params, query, body, headers: {} }, res);
        return out;
    };
    return { world, stripe, routes, call, restore };
}

test('routes : aperçu, décision, exécution et réconciliation sont enregistrés', () => {
    const h = harness();
    try {
        assert.ok(h.routes['GET /v1/admin/ops/disputes/:id/settlement-preview']);
        assert.ok(h.routes['POST /v1/admin/ops/disputes/:id/settlement']);
        assert.ok(h.routes['POST /v1/admin/ops/disputes/:id/settlement/execute']);
        assert.ok(h.routes['GET /v1/admin/ops/dispute-settlements/pending']);
    } finally { h.restore(); }
});

test('routes : l’aperçu renvoie les montants exacts', async () => {
    const h = harness();
    try {
        const out = await h.call('GET /v1/admin/ops/disputes/:id/settlement-preview', { query: { pct: '50' } });
        assert.equal(out.status, 200);
        assert.equal(out.body.plan.refund_cents, 1000);
        assert.equal(out.body.plan.transfer_cents, 970);
        assert.equal(out.body.plan.retained_cents, 179);
        assert.equal(out.body.execution.open, false);
    } finally { h.restore(); }
});

test('routes : décision refusée sans droit disputes.manage, sans confirmation, sans note', async () => {
    let h = harness({ rights: ['finance.refund'] });
    try {
        const out = await h.call('POST /v1/admin/ops/disputes/:id/settlement', { body: { pct: 50, note: 'x', confirm: true } });
        assert.equal(out.status, 403);
        assert.equal(h.world.dispute.settlement_status, null);
    } finally { h.restore(); }
    h = harness();
    try {
        assert.equal((await h.call('POST /v1/admin/ops/disputes/:id/settlement', { body: { pct: 50, note: 'x' } })).body.code, 'CONFIRMATION_REQUIRED');
        assert.equal((await h.call('POST /v1/admin/ops/disputes/:id/settlement', { body: { pct: 50, note: '', confirm: true } })).body.code, 'NOTE_REQUIRED');
        assert.equal((await h.call('POST /v1/admin/ops/disputes/:id/settlement', { body: { pct: '7x', note: 'x', confirm: true } })).body.code, 'INVALID_PERCENT');
        assert.equal(h.world.dispute.settlement_status, null);
        assert.equal((await h.call('POST /v1/admin/ops/disputes/:id/settlement', { body: { pct: 100, note: 'x', confirm: true } })).body.status, 'PLANNED');
        assert.equal(h.world.dispute.status, 'UNDER_REVIEW');
    } finally { h.restore(); }
});

test('routes : décision enregistrée sans aucun appel Stripe', async () => {
    const h = harness();
    try {
        const out = await h.call('POST /v1/admin/ops/disputes/:id/settlement', { body: { pct: 70, note: 'Médiation', confirm: true } });
        assert.equal(out.status, 200, JSON.stringify(out.body));
        assert.equal(out.body.status, 'PLANNED');
        assert.equal(h.stripe.calls.length, 0);
    } finally { h.restore(); }
});

test('routes : l’exécution exige finance.refund, une confirmation et l’indicateur ouvert', async () => {
    let h = harness({ rights: ['disputes.manage'] });
    try {
        await h.call('POST /v1/admin/ops/disputes/:id/settlement', { body: { pct: 70, note: 'x', confirm: true } });
        assert.equal((await h.call('POST /v1/admin/ops/disputes/:id/settlement/execute', { body: { confirm: true } })).status, 403);
        assert.equal(h.stripe.calls.length, 0);
    } finally { h.restore(); }

    h = harness();
    try {
        await h.call('POST /v1/admin/ops/disputes/:id/settlement', { body: { pct: 70, note: 'x', confirm: true } });
        assert.equal((await h.call('POST /v1/admin/ops/disputes/:id/settlement/execute', { body: {} })).body.code, 'CONFIRMATION_REQUIRED');
        const closed = await h.call('POST /v1/admin/ops/disputes/:id/settlement/execute', { body: { confirm: true } });
        assert.equal(closed.status, 409);
        assert.equal(closed.body.code, 'EXECUTION_DISABLED');
        assert.equal(h.stripe.calls.length, 0);
    } finally { h.restore(); }

    h = harness({ env: { LYANN_DISPUTE_SETTLEMENT_EXECUTION: '1' } });
    try {
        await h.call('POST /v1/admin/ops/disputes/:id/settlement', { body: { pct: 70, note: 'x', confirm: true } });
        const done = await h.call('POST /v1/admin/ops/disputes/:id/settlement/execute', { body: { confirm: true } });
        assert.equal(done.status, 200, JSON.stringify(done.body));
        assert.equal(done.body.status, 'DONE');
        assert.equal(h.world.milestone.status, 'RELEASED');
    } finally { h.restore(); }
});

test('routes : cible de production et clé live refusées même avec l’indicateur ouvert', async () => {
    let h = harness({ env: { LYANN_DISPUTE_SETTLEMENT_EXECUTION: '1' }, productionTarget: true });
    try {
        assert.equal((await h.call('POST /v1/admin/ops/disputes/:id/settlement', { body: { pct: 70, note: 'x', confirm: true } })).status, 403);
        assert.equal((await h.call('POST /v1/admin/ops/disputes/:id/settlement/execute', { body: { confirm: true } })).status, 403);
        assert.equal(h.stripe.calls.length, 0);
    } finally { h.restore(); }
    h = harness({ env: { LYANN_DISPUTE_SETTLEMENT_EXECUTION: '1', STRIPE_SECRET_KEY: 'sk_live_fake' } });
    try {
        await h.call('POST /v1/admin/ops/disputes/:id/settlement', { body: { pct: 70, note: 'x', confirm: true } });
        const out = await h.call('POST /v1/admin/ops/disputes/:id/settlement/execute', { body: { confirm: true } });
        assert.equal(out.body.code, 'LIVE_NOT_READY');
        assert.equal(h.stripe.calls.length, 0);
    } finally { h.restore(); }
});

test('webhook : un remboursement couvert par un règlement n’est pas signalé comme externe', async () => {
    const rows = [{ id: 'disp-1' }];
    const fakeDb = (data, error) => ({
        from: () => ({ select: () => ({ eq: () => ({ in: () => ({ limit: async () => ({ data, error }) }) }) }) })
    });
    assert.equal(await paymentCoveredBySettlement(fakeDb(rows, null), 'pay-1'), true);
    assert.equal(await paymentCoveredBySettlement(fakeDb([], null), 'pay-1'), false);
    assert.equal(await paymentCoveredBySettlement(fakeDb(null, { message: 'x' }), 'pay-1'), false);
    const server = read('api/server.js');
    assert.match(server, /paymentCoveredBySettlement\(supabaseAdmin, refundedPayment\.id\)/);
});

test('câblage serveur : routes enregistrées, liste des litiges tolérante à l’absence de migration', () => {
    const server = read('api/server.js');
    assert.match(server, /require\('\.\/dispute-settlement'\)\.registerDisputeSettlement\(app/);
    assert.match(server, /productionTarget: \(\) => isProductionSupabaseTarget\(\)/);
    // La liste des litiges garde sa requête d'origine ; la répartition est lue à part.
    assert.match(server, /'id, dispute_number, mission_id, milestone_id, payment_id, status, reason, description, frozen_amount, requester_id, provider_id, resolution_type, resolution_note, created_at'/);
    assert.match(server, /settlement_status, settlement_total_cents/);
    assert.match(server, /dispute_settlements: disputeSettlements/);
});

test('standard inchangé : libération et remboursement standard ne référencent pas le règlement de litige', () => {
    const server = read('api/server.js');
    const releaseStart = server.indexOf('const releaseRecorded = async (transferId)');
    const releaseEnd = server.indexOf("app.post('/v1/milestones/release-payment'");
    assert.ok(releaseStart > 0 && releaseEnd > releaseStart);
    assert.doesNotMatch(server.slice(releaseStart, releaseEnd), /settlement/i);
    const refundStart = server.indexOf("app.post('/v1/payments/refund-untransferred'");
    const refundEnd = server.indexOf('// Finance reconciliation desk');
    assert.ok(refundStart > 0 && refundEnd > refundStart);
    assert.doesNotMatch(server.slice(refundStart, refundEnd), /settlement/i);
    const desk = read('api/admin-ops-desk.js');
    assert.match(desk, /resolve_provider: \{ status: 'RESOLVED_PROVIDER', resolution_type: 'FULL_RELEASE' \}/);
    assert.match(desk, /stripe_execution: false/);
});

test('interface : la fiche de litige existante reçoit les choix rapides, l’aperçu serveur et l’exécution', () => {
    const script = read('admin-script.js');
    assert.match(script, /window\.adminSettleDispute\('\$\{row\.id\}',100\)/);
    assert.match(script, /Verser au Lyanneur/);
    assert.match(script, /Rembourser le demandeur/);
    assert.match(script, /\[\[70, '70\/30'\], \[50, '50\/50'\], \[30, '30\/70'\], \[0, '0\/100'\]\]/);
    assert.match(script, /Autre %/);
    assert.match(script, /settlement-preview\?pct=/);
    assert.match(script, /window\.adminSettleDispute = async function/);
    assert.match(script, /window\.adminExecuteSettlement = async function/);
    assert.match(script, /const settlementPending = settlement && \(settlement\.settlement_status === 'PLANNED' \|\| settlement\.settlement_status === 'REFUND_DONE'\)/);
    assert.match(script, /const actions = settlementPending\s*\?\s*`<div style="display:flex;flex-direction:column;gap:6px;">\$\{settlementSummary\}<\/div>`/);
    assert.doesNotMatch(script, /pct === 100[\s\S]{0,120}resolve_provider/);
    assert.match(script, /Justification de la décision \(obligatoire\)/);
    assert.match(script, /confirm: true/);
    assert.doesNotMatch(script, /sec-settlements|settlementPage|settlement\.html/);
});

test('webhook : le remboursement d’un règlement n’est annoncé qu’une fois, par l’exécuteur', () => {
    const server = read('api/server.js');
    assert.match(server, /const coveredBySettlement = refundedPayment \? await paymentCoveredBySettlement/);
    assert.match(server, /if \(!coveredBySettlement\) await notifyRefundConfirmed\(\{ milestoneId: refundedPayment\.milestone_id \}\)/);
    // Les routes de remboursement standard gardent leur notification.
    assert.equal((server.match(/await notifyRefundConfirmed\(\{ milestoneId: milestone\.id \}\)/g) || []).length, 4);
});

test('migration 106 : 0/100 annule la mission et met l’annonce en pause, seulement si toutes les étapes du devis sont annulées', () => {
    const sql = read('106_dispute_settlement_full_refund_keeps_request_staging.sql');
    assert.match(sql, /IF v_full THEN[\s\S]*NOT EXISTS \(SELECT 1 FROM public\.milestones WHERE quote_id = v_quote AND status <> 'CANCELLED'\)/);
    assert.match(sql, /UPDATE public\.missions SET status = 'CANCELLED'/);
    assert.match(sql, /UPDATE public\.requests SET status = 'PAUSED', auto_close_at = NULL/);
    assert.match(sql, /status IN \('IN_PROGRESS', 'ASSIGNED'\)/);
    assert.doesNotMatch(sql, /UPDATE public\.requests SET status = '(CANCELLED|OPEN|CLOSED)'/);
    const elseBranch = sql.slice(sql.indexOf("    ELSE\n        UPDATE public.disputes SET settlement_status = 'REFUND_DONE'"));
    assert.doesNotMatch(elseBranch.split('END IF;')[0], /missions|requests/);
    assert.match(read('106_dispute_settlement_full_refund_keeps_request_rollback.sql'), /UPDATE public\.requests SET status = 'CANCELLED'/);
});

test('migration 105 : fonctions réservées à service_role, DONE écrit avant RELEASED, retour arrière présent', () => {
    const sql = read('105_dispute_settlement_staging.sql');
    assert.match(sql, /REVOKE ALL ON FUNCTION public\.%s FROM PUBLIC, anon, authenticated/);
    assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.%s TO service_role/);
    assert.ok(sql.indexOf("SET settlement_status = 'DONE', settlement_transfer_id") < sql.indexOf("UPDATE public.milestones SET status = 'RELEASED'"));
    assert.match(read('105_dispute_settlement_rollback.sql'), /Rollback 105 refused: dispute settlements exist/);
});
