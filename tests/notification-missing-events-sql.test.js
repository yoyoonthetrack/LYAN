'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const events = fs.readFileSync(path.join(root, '130_notification_missing_events.sql'), 'utf8');
const push = fs.readFileSync(path.join(root, '131_financial_push_generic.sql'), 'utf8');

test('the missing-event migration does not rewrite history', () => {
    assert.match(events, /NE PAS APPLIQUER/);
    assert.doesNotMatch(events, /DELETE FROM public\.notifications/i);
    assert.doesNotMatch(events, /UPDATE public\.notifications/i);
    assert.match(events, /QUOTE_DECLINED/);
    assert.match(events, /PAYMENT_REQUESTED/);
    assert.match(events, /REVIEW_REQUEST/);
    assert.match(events, /REVIEW_RECEIVED/);
    assert.match(events, /REQUEST_PUBLISHED/);
    assert.match(events, /MISSION_STARTED/);
    assert.match(events, /lyann_record_mission_transition/);
    assert.match(events, /MISSION_CANCEL_REQUESTED/);
});

test('financial push stays generic and separate from the API deploy', () => {
    assert.match(push, /NE PAS APPLIQUER/);
    const bodies = push.slice(push.indexOf('v_body := CASE'), push.indexOf('END;'));
    assert.doesNotMatch(bodies, /€|iban|\d+[,.]\d{2}/i);
    assert.match(push, /MISSION_PAYMENT_SECURED/);
    assert.match(push, /PAYOUT_BANK_FAILED/);
    assert.match(push, /ON CONFLICT DO NOTHING/);
    assert.doesNotMatch(push, /DELETE FROM public\.push_deliveries/i);
    assert.doesNotMatch(push, /CREATE OR REPLACE FUNCTION public\.lyann_enqueue_push_from_notification/);
});
