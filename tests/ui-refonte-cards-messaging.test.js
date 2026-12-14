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
    assert.match(rule(cardCss, '.explorer-annonce-labels'), /max-width:\s*100%/);
});

test('annonce card header: the author name wraps (never cut, never one letter per line); the category has its own row with an ellipsis', () => {
    const name = rule(cardCss, '.explorer-annonce-identity .explorer-person-name');
    assert.match(name, /white-space:\s*normal/);
    assert.doesNotMatch(name, /white-space:\s*nowrap|-webkit-line-clamp|text-overflow:\s*ellipsis/);
    const labels = rule(cardCss, '.explorer-annonce-compact .explorer-annonce-labels');
    assert.match(labels, /grid-area:\s*labels/);
    assert.match(rule(cardCss, '.explorer-annonce-top'), /grid-template-areas:\s*"author fav"\s*"labels labels"/);
    assert.match(labels, /max-width:\s*100%/);
    const tag = rule(cardCss, '.explorer-annonce-compact .explorer-annonce-taxonomy');
    assert.match(tag, /white-space:\s*nowrap/);
    assert.match(tag, /text-overflow:\s*ellipsis/);
    const author = cardCss.split('.explorer-annonce-compact .explorer-annonce-author {').slice(1).map(part => part.split('}')[0]).join(' ');
    assert.match(author, /grid-area:\s*author/);
    assert.match(author, /flex:\s*1 1 0/);
    assert.match(author, /min-width:\s*0/);
    assert.match(cardCss, /minmax\(0,\s*1fr\)\s*auto/);
    const ui = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'explorer-ui.js'), 'utf8');
    assert.doesNotMatch(ui, /escape\(authorName\)\}\$\{own \? ' · Votre annonce'/, 'le suffixe « Votre annonce » ne s\'ajoute plus au nom');
    assert.match(ui, /explorer-annonce-own">Votre annonce/);
    assert.match(ui, /explorer-annonce-verify">Vérification/);
    assert.match(fs.readFileSync('explorer-repository.js', 'utf8'), /ownPending\(row\)/);
});

test('annonce card header: the stylesheet is well formed and only the small-screen media query reflows the category row', () => {
    const bare = cardCss.replace(/\/\*[\s\S]*?\*\//g, '');
    let depth = 0;
    for (const ch of bare) { depth += ch === '{' ? 1 : ch === '}' ? -1 : 0; assert.ok(depth >= 0, 'accolade fermante orpheline'); }
    assert.equal(depth, 0, 'accolades équilibrées');
    // Hors requête média, aucune règle ne donne à la catégorie une base de 100 % (le nom de l'auteur tomberait à 0 px, lettre par lettre).
    const outsideMedia = bare.replace(/@media[^{]*\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, '');
    assert.doesNotMatch(outsideMedia, /explorer-annonce-labels[^{]*\{[^}]*flex:\s*1 1 100%/);
    assert.match(cardCss, /@media \(max-width: 360px\)[\s\S]*flex-wrap:\s*wrap/);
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
