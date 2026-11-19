'use strict';
// Releasing the last milestone must leave the milestone, the request and the mission consistent.
// Defect found by the E2E audit: the transfer was created but the milestone stayed COMPLETED because
// the migration 88 guard refused the automatic COMPLETED on the request.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

test('migration 101 lets COMPLETED through only when every payment is settled', () => {
    const sql = read('101_request_completion_after_final_release_staging.sql');
    assert.match(sql, /lyann_request_money_settled/);
    assert.match(sql, /a\.status = 'RELEASED'/);
    assert.match(sql, /a\.status NOT IN \('RELEASED', 'CANCELLED'\)/);
    assert.match(sql, /'SUCCEEDED', 'REQUIRES_ACTION', 'PROCESSING', 'DISPUTED', 'PARTIALLY_REFUNDED'/);
    assert.match(sql, /NEW\.status = 'COMPLETED' AND public\.lyann_request_money_settled/);
});

test('migration 101 requires a confirmed Stripe transfer and refuses every pending money state', () => {
    const sql = read('101_request_completion_after_final_release_staging.sql');
    assert.match(sql, /h\.transfer_status = 'TRANSFERRED'/);
    assert.match(sql, /h\.stripe_transfer_id IS NOT NULL/);
    assert.match(sql, /a\.status = 'RELEASED'\s+AND a\.id IN \(SELECT milestone_id FROM delivered\)/);
    assert.match(sql, /a\.status = 'CANCELLED'\s+AND EXISTS \(SELECT 1 FROM held h WHERE h\.milestone_id = a\.id\)/);
    assert.match(sql, /h\.milestone_id NOT IN \(SELECT id FROM accepted\)/);
});

test('migration 101 never presents a cancelled deal as completed', () => {
    const sql = read('101_request_completion_after_final_release_staging.sql');
    assert.match(sql, /lyann_request_cancelled_without_delivery/);
    assert.match(sql, /m\.status = 'CANCELLED'/);
    assert.match(sql, /NEW\.status = 'COMPLETED'\s+AND public\.lyann_request_cancelled_without_delivery\(NEW\.id\)/);
    assert.match(sql, /REVOKE ALL ON FUNCTION public\.lyann_request_cancelled_without_delivery\(uuid\) FROM PUBLIC, anon/);
});

test('migration 101 keeps CLOSED, CANCELLED and DELETE refused on paid requests', () => {
    const sql = read('101_request_completion_after_final_release_staging.sql');
    assert.match(sql, /NEW\.status IN \('CLOSED', 'COMPLETED', 'CANCELLED', 'CANCELED'\)/);
    assert.match(sql, /TG_OP = 'DELETE'/);
    assert.match(sql, /lyann_request_has_engaged_money\(OLD\.id\)/);
    assert.doesNotMatch(sql, /NEW\.status IN \('COMPLETED'\)\s+THEN\s+RETURN NEW/);
});

test('migration 101 does not expose the helper to anon and never targets Production', () => {
    const sql = read('101_request_completion_after_final_release_staging.sql');
    assert.match(sql, /REVOKE ALL ON FUNCTION public\.lyann_request_money_settled\(uuid\) FROM PUBLIC, anon/);
    assert.doesNotMatch(sql, /gzispjfoywklpqatjyop/);
});

test('migration 101 rollback restores the migration 88 guard', () => {
    const sql = read('101_request_completion_after_final_release_rollback.sql');
    assert.match(sql, /DROP FUNCTION IF EXISTS public\.lyann_request_money_settled/);
    assert.match(sql, /DROP FUNCTION IF EXISTS public\.lyann_request_cancelled_without_delivery/);
    assert.doesNotMatch(sql, /lyann_request_money_settled\(NEW\.id\)/);
});

test('release-payment reports a refused RELEASED write instead of ignoring it', () => {
    const server = read('api/server.js');
    assert.match(server, /milestone RELEASED write refused/);
    assert.match(server, /state_synced: !releasedWrite\.error/);
});

test('an idempotent release repairs a milestone left behind and never creates a second transfer', () => {
    const server = read('api/server.js');
    const start = server.indexOf("decision.action === 'already_transferred'");
    assert.ok(start > 0);
    const block = server.slice(start, start + 1400);
    assert.match(block, /\.update\(\{ status: 'RELEASED'/);
    assert.match(block, /\.eq\('status', 'COMPLETED'\)/);
    assert.match(block, /closeRequestWhenQuoteIsSettled\(quote\)/);
    assert.doesNotMatch(block, /stripe\.transfers\.create/);
});
