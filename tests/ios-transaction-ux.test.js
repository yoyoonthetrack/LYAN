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
    assert.match(css, /explorer-annonce-actions \{\s*flex-direction: column;/);
    const ui = fs.readFileSync(path.join(root, 'explorer-ui.js'), 'utf8');
    const card = ui.slice(ui.indexOf('function requestCard'), ui.indexOf('function formatDisplayName'));
    assert.ok(card.indexOf('explorer-btn-lyanner') < card.indexOf('data-action="detail"'));
});

test('a signed-in person without a first name is still greeted', () => {
    assert.equal(greetingFor(null), 'Bienvenue sur LYANN');
    assert.equal(greetingFor({ first_name: 'yoann' }), 'Bonjour Yoann');
});
