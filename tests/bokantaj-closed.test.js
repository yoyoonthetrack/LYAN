'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const features = require('../lyann-features');
const pushQueue = require('../api/push-queue');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const PAGES = ['about', 'bienvenue', 'confidentialite', 'discover', 'feed', 'how-it-works', 'legal', 'payment-portal', 'pricing', 'professional', 'results', 'index'];

test('Bokantaj is closed by default, and only an explicit server switch reopens it', () => {
    assert.equal(features.flags.bokantaj, false);
    assert.equal(features.bokantajEnabled(), false);
    assert.equal(features.bokantajEnabled({}), false);
    assert.equal(features.bokantajEnabled({ LYANN_BOKANTAJ_ENABLED: 'false' }), false);
    assert.equal(features.bokantajEnabled({ LYANN_BOKANTAJ_ENABLED: 'true' }), true);
});

test('a Bokantaj address lands on Découvrir and keeps the non-Bokantaj parameters', () => {
    assert.equal(features.isBokantajPath('/feed.html'), true);
    assert.equal(features.isBokantajPath('/feed'), true);
    assert.equal(features.isBokantajPath('/discover.html'), false);
    assert.equal(features.bokantajFallbackUrl('?post=abc', '#post-abc'), 'discover.html');
    assert.equal(features.bokantajFallbackUrl('?action=finances&connect=return', ''), 'discover.html?action=finances&connect=return');
    assert.equal(features.bokantajFallbackUrl('?openWizard=true&post=1', ''), 'discover.html?openWizard=true');
    assert.equal(features.bokantajFallbackUrl('?chat=42', '#messages'), 'discover.html?chat=42#messages');
});

test('the page switch redirects feed.html before anything is painted', () => {
    const replaced = [];
    const attrs = {};
    const window = {
        document: { documentElement: { setAttribute: (k, v) => { attrs[k] = v; } } },
        location: { pathname: '/feed.html', search: '?post=1&action=messages', hash: '', replace: (url) => replaced.push(url) }
    };
    vm.runInNewContext(read('lyann-features.js'), { window, URLSearchParams, globalThis: window });
    assert.deepEqual(replaced, ['discover.html?action=messages']);
    assert.equal(attrs['data-bokantaj'], 'off');
    assert.equal(window.LYANN_FLAGS.bokantajEnabled(), false);
    for (const page of PAGES) {
        const html = read(page + '.html');
        const head = html.slice(0, html.indexOf('</head>'));
        assert.match(head, /<meta charset="UTF-8">\s*<script src="lyann-features\.js"><\/script>/, page);
    }
});

test('Bokantaj notifications are recognised, hidden and never pushed', async () => {
    assert.equal(features.isBokantajNotification({ type: 'BOKANTAJ' }), true);
    assert.equal(features.isBokantajNotification({ type: 'BOKANTAJ_COMMENT' }), true);
    assert.equal(features.isBokantajNotification({ type: 'OPPORTUNITY', entity_type: 'post' }), true);
    assert.equal(features.isBokantajNotification({ type: 'NEW_MESSAGE', entity_type: 'conversation' }), false);
    assert.equal(features.isBokantajNotification({ type: 'OPPORTUNITY', entity_type: 'request' }), false);

    const completed = [];
    const rows = [
        { id: 1, recipientId: 'u', eventType: 'BOKANTAJ', title: 'Nouveau lyann sur Bokantaj', body: 'x', createdAt: new Date().toISOString() }
    ];
    const result = await pushQueue.drainQueue({
        enabled: true,
        claim: async () => rows,
        complete: async (row, outcome) => completed.push([row.id, outcome.status, outcome.lastError]),
        send: async () => { throw new Error('a closed feature must not be sent'); },
        tokensFor: async () => []
    });
    assert.equal(result.processed, 1);
    assert.deepEqual(completed, [[1, 'skipped', 'FEATURE_DISABLED']]);

    assert.match(read('api-client.js'), /query\.not\('type', 'in'/);
    assert.match(read('notification-engine.js'), /n\.user_id === userId && !isClosedFeatureNotification\(n\)/);
});

test('every entry point is hidden while the switch is off, without deleting anything', () => {
    const css = read('style.css');
    for (const selector of ['a[href^="feed.html"]', '.nav-link-bokantaj', '#sdActionBokantaj', '[data-bokantaj-entry]', '.profile-section-card:has(#accountBokantajContainer)']) {
        assert.ok(css.includes('html[data-bokantaj="off"] ' + selector), selector);
    }
    assert.match(read('script.js'), /data-fav-filter="BOKANTAJ_POST" data-bokantaj-entry/);
    assert.match(read('notifications-ui.js'), /<label data-bokantaj-entry[^>]*>\s*<input type="checkbox" class="lyann-pref-bokantaj">/);
    assert.match(read('api-client.js'), /fav\.entity_type === 'BOKANTAJ_POST' && !bokantajOpen\) continue;/);
    assert.match(read('app-router.js'), /register\('bokantaj', async \(payload = \{\}\) => \{\s*if \(!\(window\.LYANN_FLAGS && window\.LYANN_FLAGS\.bokantajEnabled\(\)\)\)/);
    assert.ok(fs.existsSync(path.join(__dirname, '..', 'feed.html')), 'the Bokantaj page itself is kept');
});

test('the API and the database refuse Bokantaj writes while it is closed', () => {
    const server = read('api/server.js');
    assert.match(server, /'\/v1\/admin\/maison\/profiles\/:id\/bokantaj',\s*'\/v1\/admin\/editorial\/proposals\/:id\/publish',\s*'\/v1\/admin\/editorial\/collect',\s*'\/v1\/editorial\/collect\/scheduled'/);
    assert.match(server, /code: 'BOKANTAJ_DISABLED'/);

    const sql = read('126_bokantaj_feature_gate.sql');
    assert.match(sql, /INSERT INTO public\.lyann_feature_flags \(key, enabled\) VALUES \('bokantaj', false\)/);
    assert.match(sql, /BEFORE INSERT OR UPDATE ON public\.bokantaj_posts/);
    assert.match(sql, /BEFORE INSERT OR UPDATE ON public\.bokantaj_comments/);
    assert.match(sql, /BEFORE INSERT ON public\.bokantaj_likes/);
    assert.match(sql, /BEFORE INSERT ON public\.notifications/);
    assert.doesNotMatch(sql, /\bDELETE FROM\b|\bDROP TABLE\b|\bTRUNCATE\b/i);
    const rollback = read('126_bokantaj_feature_gate_rollback.sql');
    for (const name of ['trg_lyann_bokantaj_notification_gate', 'trg_lyann_bokantaj_gate_likes', 'trg_lyann_bokantaj_gate_comments', 'trg_lyann_bokantaj_gate_posts']) {
        assert.ok(rollback.includes('DROP TRIGGER IF EXISTS ' + name), name);
    }
});
