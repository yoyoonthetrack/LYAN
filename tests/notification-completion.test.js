'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('path');
const policy = require('../deal-notification-policy');
const { routeFor, keepNewerDeviceToken } = require('../api/push-queue');
const { refundConfirmedCopy } = require('../api/deal-notification-copy');

const PROVIDER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const REQUEST = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const OTHER = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const MILESTONE = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const MISSION = '11111111-1111-4111-8111-111111111111';

test('a blocked requester opens the mission, and the provider opens Finances', () => {
    const requester = policy.planNotificationNavigation({
        type: 'PAYOUT_READY',
        entity_type: 'conversation',
        entity_id: PROVIDER + ':' + REQUEST
    }, { viewerId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' });
    assert.equal(requester.route, 'messages');
    assert.equal(requester.payload.contactId, PROVIDER);
    assert.equal(requester.payload.requestId, REQUEST);
    assert.equal(JSON.stringify(requester.payload).includes('execute'), false);

    const legacy = policy.planNotificationNavigation({
        type: 'PAYOUT_READY',
        entity_id: PROVIDER
    }, { viewerId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' });
    assert.equal(legacy.route, 'finances');
    assert.equal(legacy.payload.requestId, undefined);

    const provider = policy.planNotificationNavigation({
        type: 'PAYOUT_ACCOUNT_ACTIVE',
        entity_type: 'payout_account',
        entity_id: PROVIDER
    }, { viewerId: PROVIDER });
    assert.equal(provider.route, 'finances');
    assert.equal(provider.payload.contactId, undefined);
    assert.equal(routeFor({ type: 'PAYOUT_READY', entityId: PROVIDER + ':' + REQUEST }).requestId, REQUEST);
    assert.equal(routeFor({ type: 'PAYOUT_BANK_FAILED', entityId: 'po_test' }).route, 'finances');
});

test('a milestone notice opens that step, and a mission notice opens that dossier', () => {
    const refund = policy.planNotificationNavigation({
        type: 'MISSION_REFUND_CONFIRMED',
        entity_type: 'milestone',
        entity_id: PROVIDER + ':' + MILESTONE + ':' + REQUEST
    }, { viewerId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' });
    assert.equal(refund.route, 'messages');
    assert.equal(refund.payload.milestoneId, MILESTONE);
    assert.equal(refund.payload.requestId, REQUEST);
    assert.equal(refund.payload.contactId, PROVIDER);

    const started = policy.planNotificationNavigation({
        type: 'MISSION_STARTED',
        entity_type: 'mission',
        entity_id: PROVIDER + ':' + MISSION
    }, { viewerId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' });
    assert.equal(started.payload.missionId, MISSION);
    assert.equal(started.payload.contactId, PROVIDER);
});

test('À faire follows the resource, not a later notice or a read flag', () => {
    const quote = PROVIDER + ':' + OTHER;
    const received = {
        type: 'QUOTE_RECEIVED',
        entity_id: quote,
        created_at: '2026-12-14T08:00:00.000Z',
        read: true
    };
    const accepted = {
        type: 'MISSION_ACCEPTED',
        entity_id: quote,
        created_at: '2026-12-14T09:00:00.000Z'
    };
    assert.equal(policy.actionStillPending(received, [received, accepted]), true);
    assert.equal(policy.actionStillPending(received, {
        quotes: [{ id: OTHER, status: 'SENT' }]
    }), true);
    assert.equal(policy.actionStillPending(received, {
        quotes: [{ id: OTHER, status: 'ACCEPTED' }]
    }), false);
    const validate = {
        type: 'WORK_TO_VALIDATE',
        entity_id: PROVIDER + ':' + MILESTONE + ':' + REQUEST,
        read: true
    };
    assert.equal(policy.actionStillPending(validate, {
        quotes: [{ id: OTHER, milestones: [{ id: MILESTONE, status: 'COMPLETED' }] }]
    }), true);
    assert.equal(policy.actionStillPending(validate, {
        quotes: [{ id: OTHER, milestones: [{ id: MILESTONE, status: 'RELEASED' }] }]
    }), false);
    assert.equal(policy.notificationPresentation('WORK_TO_VALIDATE').category, 'action');
    assert.equal(policy.notificationPresentation('MISSION_PAYMENT_SECURED').category, 'important');
    assert.equal(policy.notificationPresentation('REQUEST_PUBLISHED').category, 'info');
});

test('a partial refund is its own confirmed notice and a full refund stays unchanged', () => {
    const partial = refundConfirmedCopy({ role: 'requester', cents: 500, partial: true });
    const full = refundConfirmedCopy({ role: 'requester', cents: 500 });
    assert.equal(partial.type, 'MISSION_REFUND_PARTIAL');
    assert.match(partial.body, /partiel/);
    assert.equal(full.type, 'MISSION_REFUND_CONFIRMED');
    assert.doesNotMatch(full.body, /partiel/);
});

test('an older registration cannot replace a token renewed moments ago', () => {
    const now = Date.parse('2026-12-14T10:00:00.000Z');
    assert.equal(keepNewerDeviceToken({
        token: 'new-token',
        updated_at: '2026-12-14T09:59:30.000Z'
    }, 'old-token', now), true);
    assert.equal(keepNewerDeviceToken({
        token: 'same-token',
        updated_at: '2026-12-14T09:59:30.000Z'
    }, 'same-token', now), false);
    assert.equal(keepNewerDeviceToken({
        token: 'old-token',
        updated_at: '2026-12-14T08:00:00.000Z'
    }, 'fresh-token', now), false);
    assert.equal(keepNewerDeviceToken({
        token: 'old-token',
        active: false,
        updated_at: '2026-12-14T09:59:30.000Z'
    }, 'fresh-token', now), false);
});

test('opening a notice never starts a payment, and the bell keeps pending actions after they are read', () => {
    const root = path.join(__dirname, '..');
    const ui = fs.readFileSync(path.join(root, 'notifications-ui.js'), 'utf8');
    const messaging = fs.readFileSync(path.join(root, 'messaging-ui.js'), 'utf8');
    const dispatch = fs.readFileSync(path.join(root, 'api/push-dispatch.js'), 'utf8');
    assert.match(ui, /notificationListFilter === 'todo'\) return notificationNeedsAction\(n, facts\)/);
    assert.doesNotMatch(ui, /todo'\) return notificationNeedsAction\(n\) && !n\.read/);
    assert.doesNotMatch(ui, /actionStillPending\(n, notifs\)/);
    assert.match(messaging, /scopeSource === 'notification'/);
    assert.match(messaging, /openDossier\(/);
    assert.doesNotMatch(dispatch, /status === 400/);
    assert.doesNotMatch(ui, /release_funds|execute_transfer/);
});
