'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const script = path.join(__dirname, '..', 'scripts', 'historical-import.js');

function run(envPatch) {
    const env = { ...process.env };
    delete env.LYANN_HISTORICAL_IMPORT;
    delete env.LYANN_HISTORICAL_IMPORT_COMMIT;
    delete env.LYANN_OLD_DUMP;
    Object.assign(env, envPatch);
    return spawnSync(process.execPath, [script], { encoding: 'utf8', env });
}

test('historical import stays disarmed', () => {
    const source = fs.readFileSync(script, 'utf8');
    assert.equal(/insert\s+into\s+(public\.)?payments/i.test(source), false);
    assert.equal(/insert\s+into\s+(public\.)?missions/i.test(source), false);
    assert.match(source, /NULL::uuid/);
    assert.match(source, /mission_guard/);
    assert.equal(source.includes('pi_'), false);
    assert.equal(source.includes('acct_'), false);
    const disarmed = run({});
    assert.equal(disarmed.status, 2);
    assert.match(source, /i\.provider IN \('google', 'apple'\)/);
    assert.match(source, /une identité Apple ou Google reste sur un compte réservé/);
    assert.match(source, /for \(const provider of \['google', 'apple'\]\)/);
    assert.match(disarmed.stderr, /import historique non armé/);
    const half = run({ LYANN_HISTORICAL_IMPORT: 'on' });
    assert.equal(half.status, 2);
    assert.match(half.stderr, /import historique non armé/);
});
