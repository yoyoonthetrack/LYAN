'use strict';
// Refonte UI/UX finale : cartes d'annonces pleine largeur, filtres lisibles, messagerie structurée.
// Contrats statiques ; le rendu réel est vérifié avec scripts/ui-capture.js (navigateur).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

const ui = fs.readFileSync('explorer-ui.js', 'utf8');
const cardCss = fs.readFileSync('explorer-annonces-ux.css', 'utf8');
const explorerCss = fs.readFileSync('explorer.css', 'utf8');
const style = fs.readFileSync('style.css', 'utf8');
const chat = fs.readFileSync('chat-logic.js', 'utf8');
const palette = fs.readFileSync('lyann-palette-v31b.css', 'utf8');

function rule(css, selector) {
    const start = css.indexOf(selector + ' {');
    assert.ok(start >= 0, `rule ${selector}`);
    return css.slice(start, css.indexOf('}', start));
}

test('annonce card: no photo column, identity row on top, title and description full width', () => {
    assert.match(ui, /explorer-annonce-top/);
    assert.match(ui, /explorer-annonce-labels/);
    assert.match(ui, /explorer-annonce-main/);
    assert.doesNotMatch(cardCss, /grid-template-columns:\s*72px/);
    assert.match(rule(cardCss, '.explorer-annonce-labels'), /max-width:\s*40%/);
});

test('annonce card: category badge is truncated with an ellipsis, never overflows', () => {
    assert.match(cardCss, /text-overflow:\s*ellipsis/);
    assert.match(cardCss, /minmax\(0,\s*1fr\)\s*auto/);
});

test('filter sheet: groups, fields and selections are told apart without white on white', () => {
    assert.match(explorerCss, /\.explorer-drawer-btn\.is-set/);
    assert.match(explorerCss, /\.explorer-drawer-option\.is-selected/);
    assert.match(explorerCss, /var\(--lyann-border-control/);
    assert.match(explorerCss, /var\(--lyann-green-tint/);
});

test('messaging: thread background differs from the header and bubbles are outlined', () => {
    assert.match(palette, /--lyann-thread-bg:\s*#E8EFE3/i);
    assert.match(style, /\.chat-messages-scroll\s*\{\s*background:\s*var\(--lyann-thread-bg/);
    assert.match(style, /chat-msg-bubble\.received\s*\{[^}]*border:\s*1px solid var\(--lyann-border-soft/);
});

test('messaging: milestone rows are structured and statuses are shown in French', () => {
    assert.match(chat, /chat-dossier-milestone-title/);
    assert.match(chat, /chat-dossier-milestone-amount/);
    assert.match(chat, /chat-dossier-milestone-state/);
    assert.match(chat, /milestoneStatusLabel\(milestone\.status\)/);
    assert.doesNotMatch(chat, /String\(milestone\.status \|\| ''\)\.toLowerCase\(\)\);\s*\n\s*line\.textContent/);
});

test('messaging: mission, quote, event and system notice each have their own tint', () => {
    for (const selector of ['.chat-active-dossier', '.chat-dossier-milestone', '.chat-timeline-card.chat-dossier-event', '.chat-notice-compact', '.devis-card-bubble']) {
        assert.ok(style.includes(selector), selector);
    }
    assert.match(style, /\.chat-mission-pick\s*\{[^}]*inset 5px 0 0/);
    assert.match(style, /\.chat-mission-filter\.is-active\s*\{[^}]*background:\s*var\(--lyann-green-primary/);
});

test('messaging restyle does not touch payment or quote logic', () => {
    const quotePayment = fs.readFileSync('quote-payment-eligibility.js', 'utf8');
    assert.doesNotMatch(quotePayment, /lyann-thread-bg|chat-dossier-milestone/);
});
