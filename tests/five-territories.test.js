const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');

const sandbox = {
    window: {},
    navigator: {},
    sessionStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    document: {
        addEventListener() {},
        getElementById() { return null; },
        querySelector() { return null; },
        querySelectorAll() { return []; }
    }
};
sandbox.window = sandbox;
sandbox.window.document = sandbox.document;
vm.createContext(sandbox);
vm.runInContext(read('profile-completion.js'), sandbox);
vm.runInContext(read('commune-geo.js'), sandbox);
vm.runInContext(read('commune-distance.js'), sandbox);

const dataset = sandbox.LYANN_TERRITORY_DATASET;
const expected = [
    'Guadeloupe (971)',
    'Martinique (972)',
    'Guyane (973)',
    'La Réunion (974)',
    'Saint-Martin (978)'
];
assert.deepEqual(Object.keys(dataset), expected);
assert.equal(Object.hasOwn(dataset, 'Mayotte (976)'), false);
assert.equal(Object.hasOwn(dataset, 'France Métropolitaine'), false);

const saintMartin = Object.values(dataset['Saint-Martin (978)']).flat();
for (const place of ['Marigot', 'Grand-Case', 'Orient Bay', 'Philipsburg', 'Simpson Bay', 'Cole Bay']) {
    assert.equal(saintMartin.includes(place), true, place);
}
assert.equal(saintMartin.includes('Gustavia'), false);

assert.equal(sandbox.lyannTerritoryKeyFromHint('Saint-Martin'), 'Saint-Martin (978)');
assert.equal(sandbox.lyannTerritoryKeyFromHint('Mayotte (976)'), '');
assert.equal(sandbox.lyannTerritoryKeyFromHint('France Métropolitaine'), '');

const marieMartinique = sandbox.findTerritoryAndIslandForCommune('Sainte-Marie', 'Martinique (972)');
const marieReunion = sandbox.findTerritoryAndIslandForCommune('Sainte-Marie', 'La Réunion (974)');
assert.equal(marieMartinique.territory, 'Martinique (972)');
assert.equal(marieReunion.territory, 'La Réunion (974)');
assert.equal(sandbox.findTerritoryAndIslandForCommune('Sainte-Marie', ''), null);

const pierreMartinique = sandbox.findTerritoryAndIslandForCommune('Saint-Pierre', 'Martinique');
const pierreReunion = sandbox.findTerritoryAndIslandForCommune('Saint-Pierre', 'La Réunion (974)');
assert.equal(pierreMartinique.territory, 'Martinique (972)');
assert.equal(pierreReunion.territory, 'La Réunion (974)');
assert.equal(sandbox.findTerritoryAndIslandForCommune('Saint-Pierre'), null);

const geo = sandbox.LYANN_GEO;
const marie972 = geo.coordinatesFor('Sainte-Marie', 'Martinique (972)');
const marie974 = geo.coordinatesFor('Sainte-Marie', 'La Réunion (974)');
assert.deepEqual(marie972, sandbox.LYANN_COMMUNE_GEO['972|sainte marie']);
assert.deepEqual(marie974, sandbox.LYANN_COMMUNE_GEO['974|sainte marie']);
assert.notDeepEqual(marie972, marie974);
assert.equal(geo.coordinatesFor('Sainte-Marie'), null);

const philipsburg = geo.coordinatesFor('Philipsburg', 'Saint-Martin (978)');
const marigot = geo.coordinatesFor('Marigot', 'Saint-Martin');
assert.ok(philipsburg && marigot);
assert.ok(philipsburg[0] > 18 && philipsburg[0] < 18.13);
assert.ok(marigot[0] > 18 && marigot[0] < 18.13);

const map = require('../needs-map.js');
assert.equal(map.resolveTerritoryKey('Saint-Martin'), 'saint-martin');
assert.equal(map.resolveTerritoryKey('La Réunion (974)'), 'reunion');
assert.equal(map.territoryOfPoint(philipsburg[0], philipsburg[1]), 'saint-martin');
assert.equal(map.territoryOfPoint(marigot[0], marigot[1]), 'saint-martin');
assert.equal(map.territoryOfPoint(marie972[0], marie972[1]), 'martinique');
assert.equal(map.territoryOfPoint(marie974[0], marie974[1]), 'reunion');

const reunionRow = {
    id: 'reunion-marie',
    title: 'Peinture',
    category: 'Travaux',
    visibility: 'PUBLIC',
    status: 'OPEN',
    safety_status: 'SAFE',
    target_user_id: null,
    classification_status: 'CLASSIFIED',
    public_moderation_status: 'approved',
    location: 'Sainte-Marie',
    territory: 'La Réunion (974)'
};
const placed = map.groupByCommune([reunionRow], geo);
assert.equal(placed.mapped, 1);
assert.equal(map.territoryOfPoint(placed.groups[0].lat, placed.groups[0].lng), 'reunion');

const { saintMartinDutchSideBlocked, stripeTestBetaReady } = require('../api/stripe-policy.js');
assert.equal(saintMartinDutchSideBlocked('Philipsburg'), true);
assert.equal(saintMartinDutchSideBlocked('Simpson Bay'), true);
assert.equal(saintMartinDutchSideBlocked('Cole Bay'), true);
assert.equal(saintMartinDutchSideBlocked('Marigot'), false);
assert.equal(saintMartinDutchSideBlocked('Les Abymes'), false);
assert.equal(stripeTestBetaReady({
    LYANN_PUBLIC_PAYMENTS: 'closed',
    LYANN_STRIPE_TEST_OPEN: 'all',
    STRIPE_SECRET_KEY: 'sk_test_placeholder',
    STRIPE_PUBLISHABLE_KEY: 'pk_test_placeholder',
    STRIPE_WEBHOOK_SECRET: 'whsec_placeholder'
}).code, 'STRIPE_TEST_OPEN');
assert.equal(stripeTestBetaReady({
    LYANN_PUBLIC_PAYMENTS: 'closed',
    LYANN_STRIPE_TEST_OPEN: 'all',
    STRIPE_SECRET_KEY: 'sk_live_placeholder',
    STRIPE_PUBLISHABLE_KEY: 'pk_live_placeholder',
    STRIPE_WEBHOOK_SECRET: 'whsec_placeholder',
    STRIPE_LIVE_ENABLED: 'true'
}).open, false);

const htmlNames = [
    'feed.html', 'discover.html', 'results.html', 'bienvenue.html', 'about.html',
    'legal.html', 'professional.html', 'pricing.html', 'how-it-works.html',
    'confidentialite.html', 'payment-portal.html', 'admin.html'
];
for (const name of htmlNames) {
    const html = read(name);
    assert.equal(html.includes('Mayotte (976)'), false, name);
    assert.equal(html.includes('France Métropolitaine'), false, name);
    assert.equal(html.includes('976 Mayotte'), false, name);
    assert.match(html, /Saint-Martin/, name);
}

const sql = read('116_message_receive_rls_and_territories.sql');
assert.match(sql, /row_security = off/);
assert.match(sql, /LYANN_TERRITORY_RETIRED/);
assert.equal(sql.toLowerCase().includes('delete from'), false);
