const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const script = fs.readFileSync(path.join(root, 'script.js'), 'utf8');
const client = fs.readFileSync(path.join(root, 'api-client.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'explorer-annonces-ux.css'), 'utf8');
const router = fs.readFileSync(path.join(root, 'app-router.js'), 'utf8');
const { greetingFor } = require('../discover-page.js');

test('a request cannot be published without a commune, and the stored place uses that commune', () => {
    assert.match(script, /if \(!cityVal\) \{\s*refuse\('Choisissez la commune de la mission\.', 4\);/);
    assert.match(script, /currentStep === 4[\s\S]{0,400}Choisissez la commune de la mission\./);
    assert.match(script, /city: cityVal,\s*territory: territoryKey,/);
    assert.match(client, /city: payload\.city \|\| null,\s*territory: payload\.territory \|\| null,/);
    assert.doesNotMatch(script, /Ton besoin est maintenant visible/);
});

test('the first valid title suggestion is selected and can still be edited', () => {
    assert.match(script, /first\.checked = true;\s*applyWizardTitle\(choices\[0\], \{ picked: true \}\);/);
    assert.match(script, /Ce titre est proposé\. Vous pouvez le modifier\./);
    assert.match(script, /Ce titre reprend vos mots\. Vous pouvez le modifier\./);
    assert.doesNotMatch(script, /Les propositions de titre sont indisponibles/);
    assert.doesNotMatch(script, /LYANN organise\.\.\./);
    assert.match(script, /Nous préparons le titre et la catégorie\./);
});

test('a draft survives the login asked at publication', () => {
    assert.match(script, /window\._lyannPublishResumeStep = 6;/);
    assert.match(router, /action === 'publish'[\s\S]{0,280}_lyannPublishResumeStep = 6/);
    assert.match(script, /keepDraft/);
    assert.doesNotMatch(script, /modalRequestHelp\.classList\.remove\('active'\);\s*document\.body\.style\.overflow = '';\s*const authModal/);
});

test('on iPhone the annonce list keeps its photo header above the cards', () => {
    assert.match(css, /body\.is-native-app main#explorer\[data-mode="annonces"\] \.results-v3-header \{\s*display: block;/);
    assert.doesNotMatch(css, /results-v3-header \{\s*display: none !important;/);
    assert.match(css, /body\.is-native-app \.explorer-page\[data-mode="annonces"\] \.explorer-annonce-actions \{\s*flex-direction: row;\s*flex-wrap: nowrap;/, 'the two card actions sit side by side on iPhone');
    assert.match(css, /explorer-annonce-actions \.btn \{\s*flex: 1 1 0;\s*width: auto;\s*min-width: 0;\s*min-height: 46px;/, 'each action keeps a comfortable touch height');
    const ui = fs.readFileSync(path.join(root, 'explorer-ui.js'), 'utf8');
    const card = ui.slice(ui.indexOf('function requestCard'), ui.indexOf('function formatDisplayName'));
    assert.ok(card.indexOf('explorer-btn-lyanner') < card.indexOf('data-action="detail"'));
});

test('on iPhone the "Poster une annonce" button stays visible in the Annonces tab', () => {
    assert.doesNotMatch(css, /explorer-results-heading \{\s*display: none !important;/);
    assert.match(css, /body\.is-native-app \.explorer-page\[data-mode="annonces"\] \.explorer-results-heading,[\s\S]{0,120}\{\s*display: block;/);
    assert.match(css, /explorer-results-heading > :not\(\.explorer-publish\) \{\s*display: none;/);
    assert.match(css, /explorer-results-heading \.explorer-publish \{\s*display: inline-flex;/);
    const ui = fs.readFileSync(path.join(root, 'explorer-ui.js'), 'utf8');
    assert.match(ui, /publishBtn\.hidden = mode === 'lyanneurs'/);
});

test('the Annonces photo banner on iPhone is shown whole: no fixed height, no crop', () => {
    const results = fs.readFileSync(path.join(root, 'results-v3.css'), 'utf8');
    for (const source of [css, results]) {
        assert.doesNotMatch(source, /results-v3-photo\.is-annonces \{[^}]*(height: \d+px|object-position: center 100%)/);
    }
    assert.match(results, /main#explorer \.results-v3-photo \{[^}]*aspect-ratio: 1024 \/ 438/);
});

test('a signed-in person without a first name is still greeted', () => {
    assert.equal(greetingFor(null), 'Bienvenue sur LYANN');
    assert.equal(greetingFor({ first_name: 'yoann' }), 'Bonjour Yoann');
});
