const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');
const up = read('100_missions_disputes_direct_write_lockdown_staging.sql');
const down = read('100_missions_disputes_direct_write_lockdown_rollback.sql');

test('migration 100 removes the three client write policies and the write grants', () => {
    assert.match(up, /DROP POLICY "Involved parties can update missions" ON public\.missions;/);
    assert.match(up, /DROP POLICY "Users can create missions" ON public\.missions;/);
    assert.match(up, /DROP POLICY disputes_insert_policy ON public\.disputes;/);
    assert.match(up, /REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public\.missions FROM anon, authenticated;/);
    assert.match(up, /REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public\.disputes FROM anon, authenticated;/);
});

test('migration 100 keeps reads, targets Staging only and is not applied by default', () => {
    assert.doesNotMatch(up, /REVOKE[^;]*SELECT/);
    assert.match(up, /PREPARED, NOT APPLIED\. Staging only \(tdktfbtqceldlaeqjtow\)/);
    assert.doesNotMatch(up, /gzispjfoywklpqatjyop/);
    assert.match(up, /SELECT was removed from authenticated/);
    assert.match(up, /^BEGIN;/m);
    assert.match(up, /COMMIT;\s*$/);
});

test('migration 100 rollback restores the captured policies and grants', () => {
    assert.match(down, /CREATE POLICY "Involved parties can update missions" ON public\.missions FOR UPDATE TO public\s+USING \(\(auth\.uid\(\) = requester_id\) OR \(auth\.uid\(\) = helper_id\)\);/);
    assert.match(down, /CREATE POLICY "Users can create missions" ON public\.missions FOR INSERT TO public\s+WITH CHECK/);
    assert.match(down, /CREATE POLICY disputes_insert_policy ON public\.disputes FOR INSERT TO public/);
    assert.match(down, /GRANT INSERT, UPDATE, DELETE, TRUNCATE ON public\.missions TO anon, authenticated;/);
});

test('no web or native client code writes to missions or disputes', () => {
    const clientFiles = fs.readdirSync(root).filter((name) => /\.(js|html)$/.test(name)
        && !['server.js', 'build_mobile.js', 'watch.js'].includes(name));
    const offenders = [];
    for (const name of clientFiles) {
        const source = read(name);
        if (/from\(\s*['"](missions|disputes)['"]\s*\)\s*\.\s*(insert|update|delete|upsert)\b/.test(source)) offenders.push(name);
    }
    assert.deepEqual(offenders, []);
});

test('the server writes disputes and missions through the service-role client', () => {
    const server = read('api/server.js');
    assert.match(server, /supabaseAdmin\s*\.from\('disputes'\)\s*\.insert\(draft\)/);
    assert.match(server, /supabaseAdmin\.from\('missions'\)\.insert\(/);
});
