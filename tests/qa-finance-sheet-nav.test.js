'use strict';

// Garde les deux corrections d'affichage sans rejouer le parcours financier.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const chat = fs.readFileSync(path.join(root, 'chat-logic.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'style.css'), 'utf8');

test('la feuille de devis passe au-dessus du chat et sous la confirmation', () => {
    const sheets = chat.match(/id = 'quote(?:Review|Revision)Overlay'[\s\S]{0,280}z-index:(\d+)/g) || [];
    assert.ok(sheets.length >= 2);
    sheets.forEach((block) => {
        const z = Number(block.match(/z-index:(\d+)/)[1]);
        assert.ok(z > 999999);
        assert.ok(z < 2147483600);
    });
    assert.match(css, /#lyannDialogOverlay\.modal-overlay[\s\S]{0,240}z-index:\s*2147483600/);
});

test('Finances reste accessible sous 1024 px', () => {
    const mobile = css.slice(css.indexOf('@media (max-width: 767px)'), css.indexOf('@media (min-width: 768px) and (max-width: 1023px)'));
    const tablet = css.slice(css.indexOf('@media (min-width: 768px) and (max-width: 1023px)'), css.indexOf('@media (min-width: 1024px)'));
    for (const block of [mobile, tablet]) {
        const sidebar = block.slice(block.indexOf('.account-desktop-sidebar {'), block.indexOf('}', block.indexOf('.account-desktop-sidebar {')) + 1);
        assert.match(sidebar, /display:\s*flex\s*!important/);
        assert.doesNotMatch(sidebar, /display:\s*none/);
    }
});
