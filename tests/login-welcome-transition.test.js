const assert = require('assert');
const fs = require('fs');
const path = require('path');
const test = require('node:test');

const read = (name) => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const script = read('script.js');
const style = read('style.css');
const gateSource = read('mobile-auth-gate.js');

test('the welcome screen appears only once the sign-in has returned a session', () => {
    const handler = script.slice(script.indexOf("throw new Error('Session invalide. Identifiants incorrects.')"));
    assert.ok(handler.indexOf('showLyannWelcome()') > 0, 'shown after the session check');
    const catchBlock = handler.slice(handler.indexOf('} catch (err) {'));
    assert.match(catchBlock.slice(0, 120), /hideLyannWelcome\(\)/, 'an error removes it before the alert');
});

test('the welcome screen has no artificial delay and uses the real logo', () => {
    const block = script.slice(script.indexOf('function showLyannWelcome'), script.indexOf('(function installLyannPageTransitions'));
    assert.match(block, /lyann-boot-logo\.webp/);
    assert.match(block, /prefers-reduced-motion: reduce/);
    assert.match(block, /Bienvenue sur LYANN/);
    const delays = [...block.matchAll(/setTimeout\([^,]+,\s*(\d+)\)/g)].map((m) => Number(m[1]));
    assert.deepStrictEqual(delays.sort((a, b) => a - b), [240, 8000], 'only the fade-out and a safety exit');
});

test('compliance screens, the offline panel and alerts stay above the welcome screen', () => {
    const z = Number(/\.lyann-welcome \{[^}]*z-index: (\d+)/.exec(style)[1]);
    assert.ok(z > 2147483040, 'above the bottom navigation');
    assert.ok(z < 2147483600, 'below LYANN alerts');
    assert.match(style, /body\.lyann-cgu-blocking \.lyann-welcome,\s*html\.lyann-gate-offline \.lyann-welcome \{\s*display: none;/);
    assert.match(gateSource, /:has\(body\.lyann-cgu-blocking\)::before[^{]*\{display:none\}/);
});

test('the next page continues the welcome only for a member arriving from a fresh sign-in', () => {
    assert.match(gateSource, /welcome = kind === 'member' && welcomeSince > 0 && Date\.now\(\) - welcomeSince < 15000/);
    assert.match(gateSource, /kind === 'guest-entry' && !hadTokenAtStart\) sessionStorage\.setItem\('lyann_welcome_pending'/);
    assert.match(gateSource, /function showPanel\(\) \{\s*endWelcome\(true\);/);
    assert.match(gateSource, /function toWelcome\(\) \{\s*endWelcome\(true\);/);
    assert.match(gateSource, /maybeEndWelcome\(\) \{ if \(welcomeRevealed && doc\.readyState === 'complete'\)/);
    assert.doesNotThrow(() => require('../mobile-auth-gate.js'));
});
