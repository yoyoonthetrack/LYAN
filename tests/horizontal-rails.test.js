'use strict';

// Rangées horizontales (sections du compte, familles de métiers) : geste horizontal jamais bloqué par le verrou de défilement,
// découverte unique et interruptible, centrage doux de l'élément actif, tuile suivante visible.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('le verrou de défilement laisse le geste aux rangées horizontales', () => {
    const surfaces = read('surface-manager.js');
    const block = surfaces.slice(surfaces.indexOf('function shouldBlockBackgroundScroll'), surfaces.indexOf('function watchOverlays'));
    assert.ok(block.indexOf('insideHorizontalScroller(target)') > -1);
    assert.ok(block.indexOf('insideHorizontalScroller(target)') < block.indexOf('scrollableParent(target)'), 'avant la recherche du défileur vertical');
    assert.match(surfaces, /overflowX === 'auto' \|\| overflowX === 'scroll'\) && node\.scrollWidth > node\.clientWidth \+ 1/);
});

test('la découverte est unique, interrompue au contact et absente en mouvement réduit', () => {
    const rail = read('lyann-rail.js');
    assert.match(rail, /prefers-reduced-motion: reduce/);
    assert.match(rail, /if \(!rail \|\| !key \|\| seen\(key\)\) return;/);
    assert.match(rail, /remember\(key\);/);
    assert.match(rail, /addEventListener\('touchstart', down/);
    assert.match(rail, /if \(rail\.scrollWidth <= rail\.clientWidth \+ 1 \|\| busy\(rail\)\) return;/, 'pas de recentrage sous le doigt');
});

test('la rangée du compte repart de sa position, centre l’onglet actif et se découvre une fois', () => {
    const script = read('script.js');
    assert.match(script, /window\.LYANN_RAIL\.center\(rail, activeSection, \{ instant: railFrom === null \}\);\s*window\.LYANN_RAIL\.hint\(rail, 'account-sections'\);/);
    assert.match(script, /const railFrom = previousRail \? previousRail\.scrollLeft : null;/);
    for (const page of ['about', 'bienvenue', 'confidentialite', 'discover', 'feed', 'how-it-works', 'legal', 'payment-portal', 'pricing', 'professional', 'results']) {
        assert.match(read(`${page}.html`), /<script src="lyann-rail\.js"><\/script>/, page);
    }
    assert.match(read('style.css'), /\.account-desktop-sidebar \{\s*touch-action: pan-x;\s*overscroll-behavior-x: contain;/);
});
