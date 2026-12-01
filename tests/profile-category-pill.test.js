const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const css = fs.readFileSync(path.join(root, 'style.css'), 'utf8');
const script = fs.readFileSync(path.join(root, 'script.js'), 'utf8');

function rule(selector) {
    const at = css.indexOf(`${selector} {`);
    assert.ok(at >= 0, `règle absente : ${selector}`);
    return css.slice(at, css.indexOf('}', at));
}

test('profile category pill stays on one line inside its card', () => {
    const pill = rule('#lyannProfileAnnonces .explorer-annonce-taxonomy');
    assert.match(pill, /display:\s*block/);
    assert.match(pill, /max-width:\s*100%/);
    assert.match(pill, /overflow:\s*hidden/);
    assert.match(pill, /white-space:\s*nowrap/);
});

test('long profile category label fades out instead of overflowing', () => {
    const fade = rule('#lyannProfileAnnonces .explorer-annonce-taxonomy.is-clipped::after');
    assert.match(fade, /linear-gradient\(to right/);
    assert.match(fade, /pointer-events:\s*none/);
    assert.match(script, /function markClippedProfileCategories\(box\)/);
    assert.match(script, /classList\.toggle\('is-clipped', pill\.scrollWidth > pill\.clientWidth \+ 1\)/);
});

test('profile category pill keeps the full label for accessibility', () => {
    assert.match(script, /<span class="explorer-annonce-taxonomy" title="\$\{esc\(category\)\}">\$\{esc\(category\)\}<\/span>/);
});
