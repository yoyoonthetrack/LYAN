'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');

test('voluntary legal reading leaves the document and does not replay CGU acceptance', () => {
    const script = fs.readFileSync('script.js', 'utf8');
    const shell = fs.readFileSync('app-shell.js', 'utf8');
    const platform = fs.readFileSync('platform-core.js', 'utf8');
    const legal = fs.readFileSync('legal.html', 'utf8');
    const privacy = fs.readFileSync('confidentialite.html', 'utf8');
    assert.match(script, /function lyannLegalPageName/);
    assert.match(script, /window\.lyannExitLegalPages = function/);
    assert.match(script, /window\.lyannStepBackFromLegal = function/);
    assert.match(script, /link\.hasAttribute\('data-legal-back'\)\) return/);
    assert.doesNotMatch(script, /data-legal-back[\s\S]{0,240}history\.back\(\)/);
    assert.match(script, /voluntaryLegalRead/);
    assert.match(script, /if \(!voluntaryLegalRead && typeof window\.lyannEnsureCguAcceptance === 'function'\)/);
    assert.ok(script.indexOf('lyannEnsureCguAcceptance(profileData)') < script.indexOf('lyannEnsureAdultDeclaration(profileData)'));
    assert.match(shell, /viewType = 'LEGAL'/);
    assert.match(shell, /lyannStepBackFromLegal/);
    assert.match(shell, /results\.html\?mode=annonces&action=profile/);
    assert.match(shell, /results\.html\?mode=annonces&action=messages/);
    assert.match(platform, /lyannStepBackFromLegal/);
    assert.match(legal, /data-legal-back data-legal-exit/);
    assert.match(privacy, /data-legal-back/);
    assert.match(legal, /lyann_accept_current_cgu|Conditions générales/);
});

test('header photographs are separate from the titles and the search field', () => {
    const html = fs.readFileSync('results.html', 'utf8');
    const css = fs.readFileSync('results-v3.css', 'utf8');
    for (const file of ['header-annonces-mobile.webp', 'header-annonces-desktop.webp', 'header-lyanneurs-mobile.webp', 'header-lyanneurs-desktop.webp']) {
        assert.ok(fs.statSync(`assets/universe-v3/${file}`).size > 8000, file);
        assert.match(html, new RegExp(file.replace('.', '\\.')));
    }
    assert.match(html, /<h1 id="explorerTitle" class="sr-only">/);
    assert.match(html, /id="explorerSearchInput"/);
    assert.match(css, /main#explorer \.results-v3-photo \{ display: none !important; \}/);
    assert.match(css, /height: 200px; max-height: 200px/);
    assert.match(css, /aspect-ratio: 1024 \/ 438/);
    assert.doesNotMatch(html, /results-v3-overlay/);
});
