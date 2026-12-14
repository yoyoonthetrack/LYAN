const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const core = fs.readFileSync(path.join(__dirname, '..', 'platform-core.js'), 'utf8');
const slice = (from, to) => core.slice(core.indexOf(from), core.indexOf(to));
const SOURCE = [
    slice('async function setupNativePushNotifications', 'let latestPushToken'),
    slice('function currentPushSessionUser', 'function rememberPendingPushTarget')
].join('\n');

function harness(initial) {
    const calls = [];
    const body = { classes: new Set(), classList: null };
    body.classList = { contains: (c) => body.classes.has(c) };
    const ids = new Set();
    const push = {
        receive: initial,
        checkPermissions: async () => { calls.push('check'); return { receive: push.receive }; },
        requestPermissions: async () => { calls.push('request'); push.receive = 'granted'; return { receive: 'granted' }; },
        addListener: async (name) => { calls.push(`listen:${name}`); },
        register: async () => { calls.push('register'); }
    };
    const window = { CURRENT_USER_ID: null, addEventListener() {} };
    const timers = new Set();
    const context = vm.createContext({
        window,
        document: { body, getElementById: (id) => (ids.has(id) ? {} : null), addEventListener() {} },
        console: { warn() {} },
        setInterval: (fn, ms) => { const t = setInterval(fn, ms); timers.add(t); return t; },
        clearInterval,
        Date,
        Promise,
        getNativePlugin: () => push,
        ensureAndroidPushChannel: async () => { calls.push('channel'); },
        registerPushDevice: async () => {},
        deactivatePushDevice() {},
        openPendingPushNotification() {},
        discardPendingPushNotification() {},
        openLyannNotification() {},
        shouldSkipForegroundPushToast() {},
        rememberPendingPushTarget() {},
        openPushNotification() {}
    });
    vm.runInContext(`${SOURCE}\nwindow.setup = setupNativePushNotifications;`, context);
    const stop = () => timers.forEach((t) => clearInterval(t));
    return { calls, window, body, ids, stop, setup: () => window.setup() };
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('first launch, signed out: no system prompt before login', async () => {
    const h = harness('prompt');
    h.setup();
    await wait(2200);
    h.stop();
    assert.deepEqual(h.calls, ['check']);
});

test('after login: prompt only once the welcome curtain and the terms gate are gone', async () => {
    const h = harness('prompt');
    h.window.CURRENT_USER_ID = 'u1';
    h.ids.add('lyannLoginCurtain');
    const done = h.setup();
    await wait(2200);
    assert.deepEqual(h.calls, ['check'], 'welcome curtain still on screen');
    h.ids.delete('lyannLoginCurtain');
    h.body.classes.add('lyann-cgu-blocking');
    await wait(2200);
    assert.deepEqual(h.calls, ['check'], 'terms still to accept');
    h.body.classes.delete('lyann-cgu-blocking');
    const freed = Date.now();
    await done;
    assert.ok(Date.now() - freed >= 1500, 'steady for 1.5 s before the prompt');
    assert.deepEqual(h.calls.slice(0, 4), ['check', 'request', 'channel', 'listen:registration']);
    assert.ok(h.calls.includes('register'));
});

test('a stored token is sent again once the member is signed in', () => {
    const retry = core.slice(core.indexOf('const retry = () =>'), core.indexOf('window.addEventListener(\'lyann:auth-state\''));
    assert.match(retry, /currentPushSessionUser\(\)/);
    assert.match(retry, /registerPushDevice\(latestPushToken\)/);
});

test('permission already granted or denied: unchanged, no wait', async () => {
    const granted = harness('granted');
    await granted.setup();
    assert.deepEqual(granted.calls.slice(0, 3), ['check', 'channel', 'listen:registration']);
    assert.ok(granted.calls.includes('register'));
    assert.ok(!granted.calls.includes('request'));

    const denied = harness('denied');
    await denied.setup();
    assert.deepEqual(denied.calls, ['check']);
});
