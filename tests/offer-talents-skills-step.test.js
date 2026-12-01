const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const completion = read('profile-completion.js');
const discover = read('discover-page.js');
const script = read('script.js');
const onboarding = read('onboarding.js');

test('skills entry opens step 3 only when identity and commune are already stored', () => {
    assert.match(completion, /const asked = step === 'skills' \? \(identityAndPlaceComplete\(\) \? 2 : 0\) : Number\(step\);/);
    assert.match(completion, /storedIdentityAndPlace = !!String\(fn\)\.trim\(\) && !!String\(territory\)\.trim\(\) && !!String\(rawCity\)\.trim\(\);/);
    assert.match(completion, /storedIdentityAndPlace = false;\s*await loadExistingProfile\(\);/);
    assert.match(completion, /return storedIdentityAndPlace && !!city && \(!!LYANN_TERRITORY_DATASET\[territory\]/);
});

test('« Proposer mes talents » and the skills shortcuts use the skills entry', () => {
    assert.equal((discover.match(/openCompleteProfileModal\('skills'\)/g) || []).length, 2);
    assert.doesNotMatch(discover, /openCompleteProfileModal\(\)/);
    assert.match(script, /closest\('#btnAddSkill'\)[\s\S]{0,240}openCompleteProfileModal\('skills'\)/);
    assert.match(script, /openCompleteProfileModal\(\\'skills\\'\);"><i class="ph ph-plus" aria-hidden="true"><\/i> Compétences<\/button>/);
    assert.match(script, /class="lyann-zero-data" onclick="if\(typeof window\.openCompleteProfileModal==='function'\) window\.openCompleteProfileModal\('skills'\);"/);
});

test('new members keep the full onboarding from step 1', () => {
    assert.match(onboarding, /obBtnFinalProfile[\s\S]*?window\.openCompleteProfileModal\(\);/);
});

test('stored territory is kept when the commune is missing or shared by two territories', () => {
    assert.match(completion, /findTerritoryAndIslandForCommune\(rawCity, territory\)/);
    assert.match(completion, /setupLocationCascading\(territoryKeyFromHint\(territory\) \|\| territory, null, rawCity\)/);
});

test('the V2 skills editor loads its taxonomy on every page', () => {
    assert.match(completion, /!window\.LYANN_MARKETPLACE_TAXONOMY && 'marketplace-taxonomy\.js/);
    assert.match(completion, /!window\.LYANN_TAXONOMY_UX && 'taxonomy-ux\.js/);
    assert.match(read('profile-skills-v2.js'), /if \(status\.textContent === loading\) say\(''\);/);
});

test('« Autre » replaces the category list with the field and recenters it once the keyboard is open', () => {
    const skills = read('profile-skills-v2.js');
    const other = skills.slice(skills.indexOf("const otherBtn = event.target.closest('[data-other]');"), skills.indexOf("const addBtn = event.target.closest('[data-add]');"));
    assert.match(other, /steps\.hidden = true;\s*other\.hidden = false;/);
    assert.match(other, /scrollIntoView\(\{ block: 'center'/);
    assert.match(other, /const viewport = root\.visualViewport \|\| root;/);
    assert.match(skills, /if \(steps\.hidden\) \{ paintSteps\(\); return; \}/, 'Retour brings the list back');
    assert.match(skills, /function paintSteps\(\) \{\s*other\.hidden = true;\s*steps\.hidden = false;/);
});
