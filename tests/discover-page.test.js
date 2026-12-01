const assert = require('node:assert/strict');
const fs = require('node:fs');
const page = fs.readFileSync('discover.html', 'utf8');
const source = fs.readFileSync('discover-page.js', 'utf8');
const shell = fs.readFileSync('app-shell.js', 'utf8');
const main = page.slice(page.indexOf('<main id="discover"'), page.indexOf('</main>'));

// Refonte UI/UX finale : Découvrir suit la maquette de référence. Ordre dans <main> : bandeau photo (titre, accroche, recherche),
// deux parcours côte à côte, Explorer les services (quatre entrées illustrées puis dix domaines), À la une, carte promotionnelle (île fictive), annonces du moment.
const order = ['class="discover-hero"', 'id="discoverSearchForm"', 'discover-action-post', 'id="discoverAllDomains"', 'id="discoverHighlights"', 'discover-map-promo', 'Les annonces du moment'];
let last = -1;
for (const marker of order) {
    const at = main.indexOf(marker);
    assert.ok(at > last, `section out of order or missing: ${marker}`);
    last = at;
}
assert.doesNotMatch(main, /Un besoin \? Un talent près de vous|Les talents de votre quartier|discover-kicker|De quoi avez-vous besoin/, 'the old marketing wording is gone');
assert.doesNotMatch(main, /discoverTalents|Découvrez nos talents|discover-talent-mini/, 'the talents rail is gone from the home');
assert.match(main, /Trouvez le bon talent, <span>près de chez vous<\/span>/);
assert.match(main, /Des talents et des pros de confiance autour de vous/);
assert.doesNotMatch(main.match(/<p class="discover-lede">[\s\S]*?<\/p>/)[0], /uniquement|seulement/i, 'the lede does not limit LYANN to two territories');
assert.match(main, /Quel service recherchez-vous \?/);
assert.match(main, /<button[^>]*discover-action-post[^>]*data-lyann-publish[\s\S]*<span>Poster<\/span> <span>un besoin<\/span>/, 'the publish button delegates to the publish route');
assert.match(main, /mode=annonces" id="discoverOfferTalents"[\s\S]*<span>Proposer<\/span> <span>mes talents<\/span>/);
assert.match(main, /À la une près de chez vous/);
assert.match(main, /id="discoverHighlights"[^>]*hidden/, 'the editorial section stays hidden until real cards exist');
assert.match(main, /id="discoverNeeds"/);
assert.match(main, /class="discover-map-promo" href="results\.html\?mode=annonces&amp;view=map"/, 'the whole promo card is one link to the existing map route');
assert.match(main, /Découvrez les activités près de chez vous/);
assert.match(main, /Repérez les besoins et les talents autour de vous, en un coup d’œil\./);
assert.match(main, /discover-map-promo-cta[\s\S]*Explorer la carte/);
assert.match(main, /<img class="discover-map-promo-art" src="assets\/discover\/map-island\.svg" alt="" width="640" height="480" loading="lazy"/, 'decorative art: empty alt, intrinsic size (no layout shift), lazy');
assert.match(main, /aria-labelledby="discoverMapTitle" aria-describedby="discoverMapDesc"/);
assert.doesNotMatch(main.slice(main.indexOf('discover-map-promo'), main.indexOf('Les annonces du moment')), /\d+\s*(annonces?|talents?|Lyanneurs?)\b/i, 'no fake counters in the promo card');

// La carte promotionnelle n'utilise que les couleurs officielles des repères de la vraie carte.
const pinStyles = require('../needs-map-pin-styles.js').STYLES;
const officialBodies = new Set(Object.values(pinStyles).map((style) => style.to.toLowerCase()));
const promo = main.slice(main.indexOf('<a class="discover-map-promo"'), main.indexOf('</a>', main.indexOf('<a class="discover-map-promo"')));
const legendColors = [...promo.matchAll(/--dot:(#[0-9a-fA-F]{6})/g)].map((m) => m[1].toLowerCase());
assert.equal(legendColors.length, 4, 'four legend keys');
const islandSvg = fs.readFileSync('assets/discover/map-island.svg', 'utf8').toLowerCase();
for (const color of legendColors) {
    assert.ok(officialBodies.has(color), `legend colour ${color} is an official map pin colour`);
    assert.ok(islandSvg.includes(color), `the island illustration carries the pin ${color}`);
}
assert.ok(fs.statSync('assets/discover/map-island.svg').size < 60 * 1024, 'the illustration stays light');
assert.doesNotMatch(islandSvg, /<text|<image|<script|guadeloupe|martinique|r[eé]union/, 'no text, no embedded raster, no real place name in the illustration');
assert.match(main, /id="discoverAdvice"[^>]*hidden/);
assert.doesNotMatch(page, /Bientôt disponible/);
assert.doesNotMatch(page, /nav-link-bokantaj/);
assert.doesNotMatch(page, /id="explorer"/);
assert.match(page, /editorial-highlights-view\.js[\s\S]*discover-page\.js/);
assert.match(page, /editorial-highlights\.css/);
assert.match(page, /discover-page\.js/);
assert.match(page, /explorer-repository\.js/);
assert.match(page, /id="publicMemberProfileModal"/);

assert.match(source, /visibility !== 'PUBLIC'/);
assert.match(source, /discover-need-row/);
assert.doesNotMatch(source, /discover-talent-mini|talentCard|repo\.load\(\)/, 'the talents rail code is removed');
assert.match(source, /\.slice\(0, 4\)/);
assert.match(source, /goOfferTalents/);
assert.match(source, /results\.html\?mode=annonces/);
assert.match(source, /openLyannDetailModal/);
assert.match(source, /knownLoggedOut\(\)[\s\S]{0,120}results\.html\?mode=annonces/, 'a guest opening an annonce du moment goes to the Annonces tab');
assert.match(source, /loadRequests\(\)/);
assert.match(source, /prioritizeTerritory/);
assert.match(source, /editorial_highlights/);
assert.match(source, /HIGHLIGHT_COLUMNS/);
assert.doesNotMatch(source, /select\('\*'\)[^;]*editorial_highlights|editorial_highlights'\)\.select\('\*'\)/, 'columns are listed: created_by is not readable by clients');
assert.match(source, /section\.hidden = true/);
assert.match(source, /no demo|Aucune carte de démonstration/i);
assert.match(source, /seasonalCards/, 'the seasonal fallback only runs when the table has no card');

assert.match(shell, /tab-discover', 'discover\.html', 'ph-house', 'Découvrir'/);

const { eligibleRequest, territoryName, prioritizeTerritory, greetingFor } = require('../discover-page.js');
assert.equal(greetingFor(null), 'Bienvenue sur LYANN');
assert.match(greetingFor({ first_name: 'Yoann' }), /^Bonjour Yoann$/);
const open = { id: 'a', visibility: 'PUBLIC', status: 'OPEN', safety_status: 'SAFE', target_user_id: null, classification_status: 'CLASSIFIED', public_moderation_status: 'approved' };
assert.equal(eligibleRequest(open), true);
assert.equal(eligibleRequest({ ...open, visibility: 'PRIVATE' }), false);
assert.equal(eligibleRequest({ ...open, target_user_id: 'u1' }), false);
assert.equal(eligibleRequest({ ...open, public_moderation_status: 'pending' }), false);
const ranked = prioritizeTerritory([{ id: 'b' }, { id: 'a' }], 'guadeloupe', (row) => (row.id === 'a' ? 'guadeloupe' : 'martinique'));
assert.equal(ranked.localCount, 1);
assert.equal(ranked.items[0].id, 'a');

const v3 = fs.readFileSync('discover-v3.css', 'utf8');
assert.match(v3, /\.discover-v3 \.discover-search-bar/);
assert.match(v3, /\.discover-v3 \.discover-domains/);
assert.match(v3, /\.discover-v3 \.discover-hero /);
assert.match(v3, /\.discover-v3 \.discover-action-post/);
assert.match(v3, /\.discover-v3 \.discover-services/);
assert.match(v3, /\.discover-v3 \.discover-need-row/);
assert.match(v3, /\.discover-v3 \.discover-map-promo \{/);
assert.match(v3, /\.discover-v3 \.discover-map-promo:focus-visible/, 'the promo card has a visible focus state');
assert.match(v3, /\.discover-v3 \.discover-map-promo:active/, 'touch feedback');
assert.match(v3, /@media \(min-width: 640px\)[\s\S]*\.discover-map-promo \{ flex-direction: row/, 'horizontal composition from tablet up');
assert.match(v3, /\.discover-grid-needs > :nth-child\(n \+ 4\)/, 'the mobile home shows three announcements only');

// Annonces du moment : la photo publique de l'auteur remplace l'épingle ; la commune reste écrite.
const needCard = source.slice(source.indexOf('function requestCard(row)'), source.indexOf('const OFFER_AFTER_LOGIN_KEY'));
assert.match(needCard, /class="discover-need-avatar" src="\$\{escapeText\(authorAvatar\(row\)\)\}" alt=""/);
assert.doesNotMatch(needCard, /ph-map-pin/);
assert.match(needCard, /escapeText\(placeLabel\(row\)\)/, 'the place stays as text');
assert.match(source, /function authorAvatar\(row\) \{[\s\S]*row\.profiles\?\.avatar_url[\s\S]*\/\^https\?:\\\/\\\/\/i\.test\(raw\) \? raw : 'default-avatar\.svg'/);
assert.match(needCard, /onerror="this\.onerror=null;this\.src='default-avatar\.svg'"/);
assert.match(v3, /\.discover-v3 \.discover-need-avatar \{[^}]*border-radius: 50%;[^}]*object-fit: cover;/);

console.log('discover page contract passed');
