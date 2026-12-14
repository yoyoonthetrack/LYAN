'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const css = fs.readFileSync('style.css', 'utf8');
const scope = css.slice(css.indexOf('/* Saisie mobile :'));
const page = fs.readFileSync('results.html', 'utf8');

test('Composer and dynamic quote inputs can shrink inside their columns', () => {
    for (const id of ['chatInputForm', 'chatInputField', 'chatMilestoneDevisForm', 'chatDirectPriceForm']) {
        assert.ok(page.includes('id="' + id + '"'));
    }
    assert.match(scope, /#chatInputForm #chatInputField\s*\{\s*min-width: 0/);
    assert.match(scope, /\.md-milestone-grid input\s*\{\s*min-width: 0/);
    assert.match(scope, /\.md-milestone-grid input\s*\{[^}]*font-variant-numeric: tabular-nums/);
    assert.match(scope, /\.md-milestone-remove, \.md-assign-remainder\)\s*\{\s*min-height: 44px/);
});
test('Mobile forms preserve focus clearance, keyboard visibility and reduced motion', () => {
    assert.match(scope, /\.modal-body\s*\{[^}]*overscroll-behavior-y: contain;[^}]*scroll-padding-block: 16px/);
    assert.match(scope, /:focus-visible\s*\{\s*outline: 2px solid/);
    assert.match(scope, /prefers-reduced-motion: reduce[^}]+transition: none/);
});
