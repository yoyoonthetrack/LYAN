const test = require('node:test');
const assert = require('node:assert/strict');
const { templates, validate, render } = require('./email');
const register = require('../api/marketing');
const { processJob } = register;
const fs = require('node:fs');
const { content } = templates[0];
test('four templates, local assets, escaped names and text', () => {
    assert.deepEqual(templates.map(t => t.days), [0, 3, 5, 10]);
    for (const row of templates) {
        const c = validate(row).content;
        assert.ok(fs.existsSync('assets/onboarding/photo-' + c.photo + '.webp'));
        const { html, text } = render({ ...c, title: '<script>' }, '<img>');
        assert.match(html, /Sé lyann a lòt/);
        assert.doesNotMatch(html, /<script>|<img>|{{prenom}}/);
        assert.match(text, /désabonner/);
    }
});
test('reject injected links, subjects and invalid triggers', () => {
    for (const change of [{ photo: '" onload="' }, { page: '//invalid' }, { subject: 'a\nb' }])
        assert.throws(() => validate({ ...templates[0], content: { ...content, ...change } }));
    assert.throws(() => validate({ ...templates[0], days: -1 }));
});
function mock(rows) {
    const db = { from: () => db, select: () => db, eq: () => db, maybeSingle: () => ({ data: rows.shift() }), update: p => { db.patch = p; return db; } };
    return db;
}
test('simulation, exclusion, opt-out and linked unknown never send', async () => {
    for (const [row, state] of [[{ content }, 'simulated'], [null, 'skipped'], [{ content, audience: 'payout', linked: 'x' }, 'skipped']]) {
        const db = mock([row]);
        await processJob(db, { simulation: true }, () => assert.fail());
        assert.equal(db.patch.state, state);
    }
});
test('fake live transport rechecks consent after account lookup and uses permanent key', async () => {
    Object.assign(process.env, { MAIL_MODE: 'live', MAIL_START: '2030-01-01', MAIL_RESEND_KEY: 'mock', MAIL_FROM: 'mock' });
    let calls = 0;
    const send = async (path, payload, key) => { calls++; assert.equal(key, 'job'); return { id: 'fake' }; };
    const row = { content, audience: 'payout', linked: 'x' };
    for (const [status, last, state] of [['active', row, 'skipped'], ['restricted', null, 'skipped'], ['restricted', row, 'accepted']]) {
        const db = mock([row, last]);
        const retrieve = async () => ({ configuration: { recipient: { capabilities: { stripe_balance: { stripe_transfers: { status, status_details: [{ code: 'requirements_past_due' }] } } } } } });
        await processJob(db, { id: 'job', simulation: false }, send, () => ({ inspected: { mode: 'live' }, stripe: { v2: { core: { accounts: { retrieve } } } } }));
        assert.equal(db.patch.state, state);
    }
    assert.equal(calls, 1);
});
test('admin and cron reject anonymous calls before database access', async () => {
    const routes = {};
    const add = (path, fn) => routes[path] = fn;
    register({ get: add, post: add }, null, async () => ({ authorized: false }));
    for (const path of ['/v1/admin/marketing', '/v1/internal/marketing/run']) {
        let code;
        await routes[path]({ headers: {} }, { set() { }, sendStatus: n => code = n });
        assert.equal(code, 403);
    }
});
