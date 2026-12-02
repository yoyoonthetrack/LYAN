const assert = require('assert');
const fs = require('fs');
const path = require('path');
const test = require('node:test');

const read = (name) => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const script = read('script.js');
const style = read('style.css');
const gate = read('mobile-auth-gate.js');
const handler = script.slice(script.indexOf("loginForm.addEventListener('submit'"), script.indexOf("const switchToSignupBtn"));
const machine = gate.slice(gate.indexOf('// ---- Transition après connexion'), gate.indexOf('function reveal()'));

test('the login form drives a single transition: mask on submit, removed before the error, handed over on success', () => {
    assert.match(script, /querySelector\('button\[type="submit"\]'\)\?\.addEventListener\('mousedown', \(e\) => e\.preventDefault\(\)\)/, 'the field keeps the keyboard until the mask covers the page');
    const begin = handler.indexOf('transition?.begin()');
    assert.ok(begin > handler.indexOf("if (!email || !password)"), 'the mask only follows a complete form');
    assert.ok(begin < handler.indexOf('LYANN_API_CLIENT.login('), 'the mask is up before the network call');
    const catchBlock = handler.slice(handler.indexOf('} catch (err) {'));
    assert.match(catchBlock.slice(0, 80), /await transition\?\.fail\(\);/, 'the login page is back before the alert');
    assert.ok(handler.indexOf('transition?.succeed()') > handler.indexOf('await updateHeaderAuthState()'));
    assert.doesNotMatch(script, /showLyannWelcome|hideLyannWelcome|lyann_welcome_pending/);
    assert.doesNotMatch(style, /\.lyann-welcome\b/);
});

test('the welcome lasts at least 2 s, waits for the page and leaves in one fade that is never replayed', () => {
    assert.match(machine, /var MIN_WELCOME_MS = 2000;/);
    assert.match(machine, /var FADE_MS = 300;/);
    const tick = machine.slice(machine.indexOf('function tick()'), machine.indexOf('function welcome('));
    assert.match(tick, /if \(shown < MIN_WELCOME_MS\) return;/);
    assert.ok(tick.indexOf("classList.contains('lyann-cgu-blocking')) { abortTransition(); return; }") < tick.indexOf('MIN_WELCOME_MS'), 'mandatory CGU never wait behind the welcome');
    assert.match(tick, /if \(!pageReady\(\) && shown < MAX_WELCOME_MS\) return;/);
    assert.match(tick, /saved\.phase = 'done';[\s\S]*fadeOut\('done'\)/);
    assert.match(machine, /function pageReady\(\) \{[\s\S]*state === STATES\.AUTHENTICATED[\s\S]*doc\.readyState === 'complete'[\s\S]*!busyInView\(\)/);
    assert.match(machine, /arriving\.phase === 'welcome' && Date\.now\(\) - Number\(arriving\.at \|\| 0\) < HANDOFF_TTL_MS/, 'only a pending handover shows it, never a done one');
    assert.match(machine, /var resume = saved && saved\.shownAt/, 'a second load during the welcome keeps the original start');
});

test('Android counts the minimum in displayed frames; iOS keeps elapsed time', () => {
    assert.match(machine, /var paintedClock = html\.classList\.contains\('lyann-native-android'\);/);
    assert.ok(gate.indexOf("html.classList.add('lyann-native-android')") < gate.indexOf('var paintedClock'), 'the platform class exists before it is read');
    const tick = machine.slice(machine.indexOf('function tick()'), machine.indexOf('function countPainted('));
    const wall = tick.indexOf('if (shown < MIN_WELCOME_MS) return;');
    const painted = tick.indexOf('if (paintedClock && paintedMs < MIN_WELCOME_MS && shown < MAX_WELCOME_MS) return;');
    assert.ok(wall > 0 && painted > wall, 'elapsed time still required everywhere, frames on top on Android only');
    assert.match(machine, /paintedMs \+= Math\.min\(now - last, 100\);/, 'a frozen frame never counts for more than 100 ms');
    assert.match(machine, /if \(paintedClock\) countPainted\(el, Date\.now\(\) - shownAt\);/);
});

test('the curtain covers everything but alerts, keeps a fixed height and skips the native page cross-fade', () => {
    assert.match(gate, /#lyannLoginCurtain\{position:fixed;[^}]*z-index:2147483050;/);
    assert.ok(2147483050 > 2147483040 && 2147483050 < 2147483200, 'above the tab bar, below the age and terms gates');
    assert.match(style, /#lyannAdultGate,\s*#lyannLegalStatusGate \{[^}]*z-index: 2147483200;/);
    assert.ok(2147483200 < 2147483600, 'the age gate stays below LYANN alerts');
    assert.match(machine, /curtain\.style\.minHeight = height \+ 'px';/);
    assert.match(machine, /html\.appendChild\(curtain\)/, 'outside body: the gate hides body children while checking');
    assert.match(machine, /addEventListener\('pageswap'[\s\S]*skipTransition\(\)/);
    assert.match(machine, /addEventListener\('pagereveal'[\s\S]*skipTransition\(\)/);
    assert.match(machine, /stillLogo \? 'logo-app-256\.png' : 'lyann-welcome-logo\.webp'/);
    assert.doesNotMatch(gate, /#lyannLoginCurtain img\{[^}]*mix-blend-mode/, 'the logo is transparent: no blend, no light square');
    assert.match(gate, /@media \(prefers-reduced-motion: reduce\)\{#lyannLoginCurtain/);
});

test('the gate hands over only on a real sign-in and drops the curtain whenever another screen must show', () => {
    assert.match(gate, /if \(kind === 'guest-entry' && \(phase !== 'idle' \|\| !hadTokenAtStart\)\) handoff\(\);/);
    assert.match(gate, /function showPanel\(\) \{\s*abortTransition\(\);/);
    assert.match(gate, /function toWelcome\(\) \{\s*abortTransition\(\);/);
    assert.match(gate, /if \(recoveryPending\(\)\) \{ abortTransition\(\); reveal\(\); return; \}/);
    assert.doesNotThrow(() => require('../mobile-auth-gate.js'));
});
