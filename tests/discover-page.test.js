const assert = require('node:assert/strict');
const fs = require('node:fs');
const page = fs.readFileSync('discover.html', 'utf8');
const source = fs.readFileSync('discover-page.js', 'utf8');
const shell = fs.readFileSync('app-shell.js', 'utf8');
const main = page.slice(page.indexOf('<main id="discover"'), page.indexOf('</main>'));

// Refonte UI/UX finale : Découvrir suit la maquette de référence. Ordre dans <main> : bandeau photo (titre, accroche, recherche),
// deux parcours côte à côte, Explorer les services (quatre entrées illustrées puis dix domaines), À la une, annonces du moment, entrée carte.
const order = ['class="discover-hero"', 'id="discoverSearchForm"', 'discover-action-post', 'id="discoverAllDomains"', 'id="discoverHighlights"', 'Les annonces du moment', 'discover-map-banner'];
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
assert.match(main, /<button[^>]*discover-action-post[^>]*data-lyann-publish[\s\S]*<span>Poster<\/span> <span>une annonce<\/span>/, 'the publish button delegates to the publish route');
assert.match(main, /mode=annonces" id="discoverOfferTalents"[\s\S]*<span>Proposer<\/span> <span>mes talents<\/span>/);
assert.match(main, /À la une près de chez vous/);
assert.match(main, /id="discoverHighlights"[^>]*hidden/, 'the editorial section stays hidden until real cards exist');
assert.match(main, /id="discoverNeeds"/);
assert.match(main, /discover-map-banner" href="results\.html\?mode=annonces&amp;view=map"/);
assert.match(main, /class="discover-map-art"/, 'the map entry carries its small vector illustration');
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
assert.match(v3, /\.discover-v3 \.discover-map-banner/);

console.log('discover page contract passed');
