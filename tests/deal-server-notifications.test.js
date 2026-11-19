const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const server = fs.readFileSync(path.join(__dirname, '..', 'api', 'server.js'), 'utf8');
const policy = require('../deal-notification-policy.js');

function routeBody(method, route) {
    const start = server.indexOf(`app.${method}('${route}'`);
    assert.ok(start > 0, route + ' exists');
    const next = server.indexOf('\napp.', start + 10);
    return server.slice(start, next > 0 ? next : start + 12000);
}

test('cancellation request, cancellation answer and dispute alert the other party', () => {
    const requestCancel = routeBody('post', '/v1/milestones/request-cancel');
    assert.match(requestCancel, /DEAL_NOTIFICATION_COPY\.cancelRequested/);
    assert.match(requestCancel, /userId: loaded\.mission\.helper_id \|\| loaded\.quote\.provider_id/);
    assert.ok(requestCancel.indexOf('notifyDealParty') > requestCancel.indexOf('.maybeSingle();'), 'alert only after the state change succeeded');

    const decideCancel = routeBody('post', '/v1/milestones/decide-cancel');
    assert.match(decideCancel, /accept \? DEAL_NOTIFICATION_COPY\.cancelAccepted : DEAL_NOTIFICATION_COPY\.cancelRefused/);
    assert.match(decideCancel, /userId: mission\.requester_id/);

    const dispute = routeBody('post', '/v1/milestones/raise-dispute');
    assert.match(dispute, /if \(adminRow\.created && providerId\)/);
    assert.match(dispute, /DEAL_NOTIFICATION_COPY\.disputeOpenedProvider/);
    assert.match(dispute, /DEAL_NOTIFICATION_COPY\.disputeOpenedRequester/);
});

test('the idempotent replay of a dispute or a cancellation request does not alert twice', () => {
    const requestCancel = routeBody('post', '/v1/milestones/request-cancel');
    const replay = requestCancel.indexOf("idempotent: true, cancellation_status: 'REQUESTED'");
    assert.ok(replay > 0 && replay < requestCancel.indexOf('notifyDealParty'), 'replay returns before the alert');
    const dispute = routeBody('post', '/v1/milestones/raise-dispute');
    const already = dispute.indexOf("dispute.action === 'already'");
    assert.ok(already > 0 && already < dispute.indexOf('notifyDealParty'), 'already-open dispute returns before the alert');
});

test('an alert failure never changes the money step', () => {
    const helper = server.slice(server.indexOf('async function notifyDealParty'), server.indexOf('const DEAL_NOTIFICATION_COPY'));
    assert.match(helper, /try \{[\s\S]*\} catch \(e\) \{[\s\S]*return false;/);
    assert.match(helper, /lyann_insert_notification/);
    assert.match(helper, /p_entity_type: 'milestone'/);
});

test('new alert types reach the missions preference and the messages route', () => {
    const copy = server.slice(server.indexOf('const DEAL_NOTIFICATION_COPY'), server.indexOf("app.post('/v1/milestones/request-cancel'"));
    const types = [...copy.matchAll(/type: '([A-Z_]+)'/g)].map((m) => m[1]);
    assert.equal(types.length, 5);
    for (const type of types) {
        assert.match(type, /^MISSION_/);
        const target = policy.parseNotificationTarget({
            type,
            entity_type: 'milestone',
            entity_id: '11111111-1111-4111-8111-111111111111:22222222-2222-4222-8222-222222222222:33333333-3333-4333-8333-333333333333'
        }, {});
        assert.equal(target.route, 'messages');
        assert.equal(target.milestoneId, '22222222-2222-4222-8222-222222222222');
        assert.equal(target.requestId, '33333333-3333-4333-8333-333333333333');
        assert.equal(target.contactId, '11111111-1111-4111-8111-111111111111');
    }
});

test('alert copy states what happened and what the funds do', () => {
    const copy = server.slice(server.indexOf('const DEAL_NOTIFICATION_COPY'), server.indexOf("app.post('/v1/milestones/request-cancel'"));
    assert.match(copy, /Le versement est gelé/);
    assert.match(copy, /Les fonds restent sécurisés/);
    assert.doesNotMatch(copy, /remboursé|remboursement/i);
});
