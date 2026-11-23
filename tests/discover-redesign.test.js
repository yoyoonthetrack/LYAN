'use strict';
// Refonte UI/UX finale de Découvrir : contrats qui ne dépendent pas d'un navigateur
// (le rendu réel est vérifié séparément avec scripts/ui-capture.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const html = fs.readFileSync('discover.html', 'utf8');
const main = html.slice(html.indexOf('<main id="discover"'), html.indexOf('</main>'));
const css = fs.readFileSync('discover-v3.css', 'utf8');
const view = require('../editorial-highlights-view.js');
const { SEASONAL_HIGHLIGHTS } = require('../discover-seasonal.js');
const { FAMILIES } = require('../docs/taxonomy/data/families.js');
const { ledeFor } = require('../discover-page.js');

test('the four illustrated services point at official families and groups, never invented categories', () => {
    const cards = [...main.matchAll(/<a class="discover-service"[^>]*href="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, '&'));
    assert.equal(cards.length, 4);
    for (const href of cards) {
        const url = new URL(href, 'https://example.invalid/');
        assert.equal(url.pathname, '/results.html');
        assert.equal(url.searchParams.get('mode'), 'lyanneurs');
        const family = FAMILIES.find((f) => f.code === url.searchParams.get('family'));
        assert.ok(family, `official family: ${href}`);
        const groups = (url.searchParams.get('groups') || '').split(',').filter(Boolean);
        for (const g of groups) assert.ok(family.groups.some((x) => x.code === g), `official group ${g} of ${family.code}`);
    }
    assert.deepEqual(cards.map((c) => new URL(c, 'https://example.invalid/').searchParams.get('family')), ['maison', 'jardin', 'evenement', 'evenement']);
});

test('the ten official domains stay reachable behind « Voir plus »', () => {
    assert.equal((main.match(/class="discover-domain[ "]/g) || []).length, 10);
    assert.match(main, /id="discoverMoreDomains"[^>]*aria-expanded="false"[^>]*aria-controls="discoverAllDomains"/);
    assert.match(main, /id="discoverAllDomains"[^>]*hidden/);
});

test('every photo used by Découvrir exists and stays light', () => {
    const files = [...html.matchAll(/assets\/discover\/photos\/[a-z0-9-]+\.jpg/g)].map((m) => m[0]);
    for (const f of [...files, ...SEASONAL_HIGHLIGHTS.map((r) => r.image_url)]) {
        assert.ok(fs.existsSync(f), `${f} exists`);
        assert.ok(fs.statSync(f).size < 200 * 1024, `${f} is under 200 KB`);
    }
});

test('seasonal cards: internal destinations only, replaceable, and gone after their window', () => {
    for (const row of SEASONAL_HIGHLIGHTS) {
        assert.ok(view.hrefFor(row), `${row.id} has a valid internal destination`);
        assert.ok(row.starts_at && row.ends_at, `${row.id} is date-bounded`);
    }
    const during = new Date('2026-12-10T12:00:00Z');
    assert.deepEqual(view.select(SEASONAL_HIGHLIGHTS, '', 3, during).map((r) => r.id), ['seasonal-chante-nwel', 'seasonal-noel-peyi']);
    assert.equal(view.select(SEASONAL_HIGHLIGHTS, '', 3, new Date('2026-11-01T00:00:00Z')).length, 0, 'not before the season');
    assert.equal(view.select(SEASONAL_HIGHLIGHTS, '', 3, new Date('2027-01-05T00:00:00Z')).length, 0, 'no stale Christmas promotion after the season');
});

test('a free URL can never become a card destination', () => {
    for (const href of ['https://evil.example/', '//evil.example', 'javascript:alert(1)', 'results.html?x=<script>', 'discover.html?mode=lyanneurs']) {
        assert.equal(view.hrefFor({ href }), null, href);
    }
    assert.equal(view.hrefFor({ href: 'results.html?mode=lyanneurs&family=evenement&groups=cuisine' }), 'results.html?mode=lyanneurs&family=evenement&groups=cuisine');
    assert.equal(view.hrefFor({ cta_target: 'annonces' }), 'results.html?mode=annonces', 'table rows keep using the authorised targets');
});

test('the hero lede follows the reader territory and never invents one', () => {
    assert.equal(ledeFor('guadeloupe'), 'en Guadeloupe.');
    assert.equal(ledeFor('reunion'), 'à La Réunion.');
    assert.equal(ledeFor(''), '');
    assert.equal(ledeFor('atlantide'), '');
});

test('CSS: no !important stack in the new Découvrir styles, no raw brand colour, photo scrim stays local', () => {
    assert.doesNotMatch(css, /!important/);
    assert.doesNotMatch(css, /#[0-9A-Fa-f]{6}\b/);
    const scrim = css.slice(css.indexOf('.discover-v3 .discover-hero::before'), css.indexOf('.discover-v3 .discover-hero-body'));
    assert.match(scrim, /linear-gradient\(98deg[\s\S]*?rgba\(10, 38, 27, 0\) 74%\)/, 'the dark gradient fades out before the right of the photo');
    assert.match(css, /\.discover-heading span::after[^}]*var\(--lyann-yellow\)/, 'yellow underline under the heading');
});

test('the two actions sit side by side and keep their existing flows', () => {
    assert.match(css, /\.discover-actions \{[^}]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\)/);
    assert.match(main, /data-lyann-publish/);
    assert.match(main, /id="discoverOfferTalents"/);
});
