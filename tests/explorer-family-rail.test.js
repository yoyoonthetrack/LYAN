'use strict';

// Lyanneurs et Annonces : la famille suivante dépasse à toutes les largeurs d'iPhone, la rangée se découvre une fois
// par page et la famille choisie vient au centre en douceur (mécanisme partagé lyann-rail.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('la tuile suivante dépasse quelle que soit la largeur de l’iPhone', () => {
    const css = read('results-v3.css');
    assert.match(css, /\.explorer-family-grid \{[^}]*container-type: inline-size;/);
    assert.match(css, /\.explorer-family-grid > \.lyann-family \{ flex: 0 0 78px; flex-basis: clamp\(66px, calc\(\(100cqi - 24px\) \/ 4\.45\), 86px\);/);
});

test('les familles passent par le mécanisme partagé des rangées', () => {
    const explorer = read('explorer-ui.js');
    assert.match(explorer, /window\.LYANN_RAIL\.center\(host, activeTile, \{ instant: firstPaint \}\)/);
    assert.match(explorer, /window\.LYANN_RAIL\.hint\(host, `families-\$\{mode\}`\)/);
});
