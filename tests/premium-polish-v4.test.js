const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (name) => fs.readFileSync(path.join(root, name), 'utf8');

test('a signed-in native open lands on Annonces and keeps a deep link', () => {
    const html = read('index.html');
    assert.match(html, /page = 'results\.html\?mode=annonces'/);
    assert.match(html, /page = 'bienvenue\.html'/);
    assert.match(html, /view\|action\|post_id\|chat\|contact\|openLyann\|payment/);
});

test('search sits in the photo banner and cards stay full width', () => {
    const html = read('results.html');
    const header = html.slice(html.indexOf('results-v3-header'), html.indexOf('explorer-quickbar'));
    assert.match(header, /id="explorerSearchForm"/);
    const css = read('results-v3.css');
    const explorer = read('explorer-ui.js');
    assert.doesNotMatch(css, /padding-right:\s*72px/);
    assert.match(css, /position:\s*fixed/);
    assert.match(explorer, /Poster un besoin/);
    assert.match(explorer, /Proposer mes talents/);
});

test('the skills shortcut opens the skills step with the stored profile', () => {
    const src = read('profile-completion.js');
    assert.match(src, /skillsDirect = step === 'skills'/);
    assert.match(src, /const asked = skillsDirect \? 2 : Number\(step\)/);
    assert.match(src, /await loadExistingProfile\(\)/);
});

test('each dossier offers Discuter and Voir le dossier', () => {
    const src = read('messaging-ui.js');
    assert.match(src, /Discuter/);
    assert.match(src, /Voir le dossier/);
    assert.match(src, /function openDirectoryMission/);
    assert.match(src, /surfaces\.openDossier\(/);
});

test('publication confirms on the server, then returns to Annonces', () => {
    const src = read('script.js');
    assert.match(src, /Votre annonce est publiée !/);
    assert.match(src, /Sé lyann a lòt/);
    assert.match(src, /}, 1800\)/);
    assert.match(src, /lyannRefreshExplorerResults/);
});

test('the capsule is milky white glass and the temporary selector is gone', () => {
    const css = read('style.css');
    const shell = read('app-shell.js');
    const completion = read('profile-completion.js');
    assert.match(css, /rgba\(255, 255, 255, 0\.58\)/);
    assert.match(css, /backdrop-filter: blur\(24px\)/);
    assert.match(css, /lyann-nav-veil/);
    assert.match(css, /pointer-events: none/);
    assert.doesNotMatch(css, /lyann-capsule-compare/);
    assert.doesNotMatch(shell, /lyann_capsule_tone/);
    assert.doesNotMatch(shell, /applyCapsulePreview/);
    assert.match(shell, /ensureNavVeil/);
    assert.match(completion, /async function saveSkillsOnly/);
    assert.match(completion, /Enregistrer mes compétences/);
    assert.match(completion, /skillsDirect && currentStep === 2/);
    assert.doesNotMatch(completion, /skillsDirect && currentStep === 2\) \{\s*saveCompletedProfile/);
});

test('a scroll that starts on a favorite does not save, and a profile save refreshes the open page', () => {
    const src = read('script.js');
    const css = read('style.css');
    const completion = read('profile-completion.js');
    assert.match(src, /FAV_MOVE_PX = 10/);
    assert.match(src, /pointercancel/);
    assert.match(src, /favGesture\.moved/);
    assert.match(completion, /async function refreshVisibleProfile/);
    assert.match(completion, /__lyannProfileKeepScroll/);
    assert.match(src, /LYANN_ASSIST_PHONE = '\+33756866976'/);
    assert.match(css, /body\.is-native-app \.drawer-primary-nav/);
});
