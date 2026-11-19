'use strict';
// Notifications internes : libération des fonds, décisions de litige, remboursement confirmé. Pas de push.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { fundsReleasedCopy, refundConfirmedCopy, disputeDecisionCopy, eurosFromCents } = require('../api/deal-notification-copy.js');

const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const BANK_CLAIM = /banque|bancaire|virement|arriv|reçu sur|crédité/i;

test('amounts are formatted in euros from cents', () => {
    assert.equal(eurosFromCents(3104).replace(/\s/g, ' '), '31,04 €');
    assert.equal(eurosFromCents(0), '');
    assert.equal(eurosFromCents(null), '');
});

test('funds released: tells the Lyanneur the Connect transfer is confirmed and never claims a bank arrival', () => {
    const copy = fundsReleasedCopy({ netCents: 3104 });
    assert.equal(copy.type, 'MISSION_PAYMENT_RELEASED');
    assert.match(copy.body, /31,04/);
    assert.match(copy.body, /compte de versement/);
    assert.match(copy.body, /transfert est confirmé/);
    assert.doesNotMatch(copy.title + ' ' + copy.body, BANK_CLAIM);
    assert.doesNotThrow(() => fundsReleasedCopy({}));
    assert.doesNotMatch(fundsReleasedCopy({}).body, /undefined|NaN/);
});

test('refund confirmed: requester and Lyanneur get distinct types and neither claims a bank credit', () => {
    const req = refundConfirmedCopy({ role: 'requester', cents: 2149 });
    const pro = refundConfirmedCopy({ role: 'provider' });
    assert.equal(req.type, 'MISSION_REFUND_CONFIRMED');
    assert.equal(pro.type, 'MISSION_REFUNDED');
    assert.notEqual(req.type, pro.type);
    assert.match(req.body, /21,49/);
    assert.match(req.body, /confirmé par notre prestataire de paiement/);
    assert.doesNotMatch(req.title + ' ' + req.body + ' ' + pro.title + ' ' + pro.body, BANK_CLAIM);
});

test('dispute decisions: one dedicated type per decision, for the right side', () => {
    const matrix = {
        under_review: ['MISSION_DISPUTE_REVIEW', 'MISSION_DISPUTE_REVIEW'],
        keep_frozen: ['MISSION_DISPUTE_REVIEW', 'MISSION_DISPUTE_REVIEW'],
        resolve_client: ['MISSION_DISPUTE_RESOLVED_CLIENT', 'MISSION_DISPUTE_RESOLVED_CLIENT'],
        resolve_provider: ['MISSION_DISPUTE_RESOLVED_PROVIDER', 'MISSION_DISPUTE_RESOLVED_PROVIDER'],
        resolve_partial: ['MISSION_DISPUTE_RESOLVED_PARTIAL', 'MISSION_DISPUTE_RESOLVED_PARTIAL']
    };
    for (const [action, [requesterType, providerType]] of Object.entries(matrix)) {
        const r = disputeDecisionCopy(action, 'requester');
        const p = disputeDecisionCopy(action, 'provider');
        assert.equal(r && r.type, requesterType, action + ' requester');
        assert.equal(p && p.type, providerType, action + ' provider');
    }
    assert.equal(disputeDecisionCopy('unknown', 'requester'), null);
    assert.equal(disputeDecisionCopy('', 'provider'), null);
});

test('dispute decisions: wording matches what the system really does (funds stay frozen, no refund executed)', () => {
    for (const action of ['under_review', 'resolve_client', 'resolve_partial']) {
        for (const role of ['requester', 'provider']) {
            const copy = disputeDecisionCopy(action, role);
            assert.match(copy.body, /Les fonds restent gelés/, action + ' ' + role);
            assert.doesNotMatch(copy.title + ' ' + copy.body, BANK_CLAIM);
        }
    }
    assert.match(disputeDecisionCopy('resolve_client', 'requester').body, /Aucun remboursement n’a encore été exécuté/);
    assert.match(disputeDecisionCopy('resolve_provider', 'provider').body, /valider la prestation pour libérer les fonds/);
});

test('resolve_provider tells the requester explicitly, with a type distinct from WORK_TO_VALIDATE', () => {
    const copy = disputeDecisionCopy('resolve_provider', 'requester');
    assert.equal(copy.type, 'MISSION_DISPUTE_RESOLVED_PROVIDER');
    assert.notEqual(copy.type, 'WORK_TO_VALIDATE');
    assert.match(copy.title, /Lyanneur/);
    assert.match(copy.body, /Aucun fonds n’est libéré sans votre validation/);
    assert.doesNotMatch(copy.title + ' ' + copy.body, BANK_CLAIM);
    const sql = fs.readdirSync(root).filter((f) => /^\d+_.*\.sql$/.test(f)).map(read).join('\n');
    assert.match(sql, /WORK_TO_VALIDATE/);
});

test('every new type is a MISSION type (routed to the conversation) and none is a push type', () => {
    const types = new Set();
    for (const action of ['under_review', 'resolve_client', 'resolve_provider', 'resolve_partial']) {
        for (const role of ['requester', 'provider']) {
            const c = disputeDecisionCopy(action, role);
            if (c) types.add(c.type);
        }
    }
    types.add(fundsReleasedCopy({}).type);
    types.add(refundConfirmedCopy({ role: 'requester' }).type);
    types.add(refundConfirmedCopy({ role: 'provider' }).type);
    const policy = require('../deal-notification-policy.js');
    for (const type of types) {
        assert.match(type, /^MISSION_/);
        assert.equal(policy.isKeptDealType(type), false, type + ' must not be a kept push type');
    }
});

test('the admin decision route notifies both sides and refuses a dispute closed in the meantime', () => {
    const desk = read('api/admin-ops-desk.js');
    assert.match(desk, /disputeDecisionCopy/);
    assert.match(desk, /notifyDisputeDecision\(supabaseAdmin, notifyDealParty, dispute, action\)/);
    assert.match(desk, /\.not\('status', 'in', '\(' \+ Array\.from\(DISPUTE_CLOSED\)\.join\(','\) \+ '\)'\)/);
    const server = read('api/server.js');
    assert.match(server, /registerAdminOpsDesk\(app, \{ supabaseAdmin, verifyAdminPermission, notifyDealParty \}\)/);
});

test('the Lyanneur is notified once the transfer is recorded and before the milestone write', () => {
    const server = read('api/server.js');
    const recorded = server.indexOf('const releaseRecorded = async (transferId) => {');
    assert.ok(recorded > 0);
    const body = server.slice(recorded, recorded + 3200);
    const paymentWrite = body.indexOf("transfer_status: 'TRANSFERRED'");
    const notify = body.indexOf('notifyFundsReleased(');
    const milestoneWrite = body.indexOf("status: 'RELEASED'");
    assert.ok(paymentWrite > 0 && notify > paymentWrite && milestoneWrite > notify);
    assert.match(body, /TRANSFER_DB_SYNC_PENDING/);
    assert.ok(body.indexOf('TRANSFER_DB_SYNC_PENDING') < notify, 'no notification when the transfer is not recorded');
});

test('an idempotent re-release never notifies again', () => {
    const server = read('api/server.js');
    const start = server.indexOf("decision.action === 'already_transferred'");
    const block = server.slice(start, start + 1800);
    assert.doesNotMatch(block, /notifyFundsReleased/);
});

test('refund confirmation is announced only after the payment row says REFUNDED', () => {
    const server = read('api/server.js');
    assert.equal(server.split('await notifyRefundConfirmed({ milestoneId: milestone.id });').length - 1, 4);
    assert.match(server, /\.eq\('payment_status', 'REFUNDED'\)/);
    assert.match(server, /if \(!refundedPayment\) return false;/);
    const hook = server.indexOf('Stripe confirmed a refund LYANN had reserved');
    assert.ok(hook > 0);
    assert.match(server.slice(hook, hook + 400), /synced\.payment_status === 'REFUNDED'/);
});

test('notifications go through the idempotent RPC and no push is wired', () => {
    const server = read('api/server.js');
    assert.match(server, /lyann_insert_notification/);
    for (const file of ['api/deal-notification-copy.js', 'api/admin-ops-desk.js']) {
        assert.doesNotMatch(read(file), /push_deliveries|lyann_enqueue_push|sendPush|webpush|apns|fcm/i, file);
    }
});
