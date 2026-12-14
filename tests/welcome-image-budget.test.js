const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const images = fs.readFileSync(path.join(root, 'bienvenue.html'), 'utf8').match(/<img\b[^>]*>/gi);

test('Bienvenue conserve le logo et la première image du film immédiatement disponibles', () => {
    for (const src of ['lyann-boot-logo.webp', 'lyann-home-story.jpg']) {
        const image = images.find(tag => tag.includes('src="' + src + '"'));
        assert.ok(image);
        assert.doesNotMatch(image, /loading="lazy"/);
    }
});

test('Bienvenue diffère les photos secondaires et les sources distantes', () => {
    const cards = images.filter(tag => /src="(?:https:|maison-|caribbean-mutual-help)|class="(?:photo-category-img|flash-avatar)"/.test(tag));
    assert.ok(cards.length);
    for (const card of cards) {
        assert.match(card, /loading="lazy"/);
        assert.match(card, /decoding="async"/);
    }
});

test('Les images locales uniques sans chargement différé restent sous 750 Kio', () => {
    const sources = new Set(images.filter(tag => !tag.includes('loading="lazy"'))
        .map(tag => tag.match(/\ssrc="([^"]+)"/)?.[1])
        .filter(src => src && !/^(?:data:|https?:|\/)/.test(src)));
    const bytes = [...sources].reduce((sum, src) => sum + fs.statSync(path.join(root, src)).size, 0);
    assert.ok(bytes < 750 * 1024, bytes + ' octets');
});
