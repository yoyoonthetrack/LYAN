const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const tax = require('../marketplace-taxonomy.js');
const responses = require('./fixtures/taxonomy-search-free-skills.json');
const search = async (query) => responses[query] || [];

test('typed skills with typos resolve to one trade, without asking', async () => {
    const expected = {
        bricollage: 'bricolage',
        babysiting: 'garde_enfants_babysitting_soiree',
        'garde denfan': 'garde_enfants',
        'tondre la pelouse': 'jardinage_entretien',
        'disc jokey': 'dj_sonorisation'
    };
    for (const [text, code] of Object.entries(expected)) {
        const plan = await tax.resolveFreeText(text, search);
        assert.equal(plan.kind, 'add', text);
        assert.equal(plan.hit.node_code, code, text);
    }
});

test('a phrase spanning two trades asks the member to choose', async () => {
    const plan = await tax.resolveFreeText('réparation de robinets', search);
    assert.equal(plan.kind, 'confirm');
    assert.deepEqual(plan.candidates.map((hit) => hit.trade_code), ['bricolage', 'plomberie']);
});

test('a word the taxonomy does not know is never forced into a trade', async () => {
    const piano = await tax.resolveFreeText('accordeur de piano', search);
    assert.equal(piano.kind, 'confirm');
    assert.equal(piano.unknown, true);
    assert.equal((await tax.resolveFreeText('taxidermie', search)).kind, 'free');
});

test('an ambiguous word lists the competing trades', async () => {
    const plan = await tax.resolveFreeText('garde', search);
    assert.equal(plan.kind, 'confirm');
    assert.ok(plan.candidates.some((hit) => hit.trade_code === 'garde_enfants'));
    assert.ok(plan.candidates.some((hit) => hit.trade_code === 'garde_animaux'));
});

test('a server resolution becomes a search filter only when it is reliable', async () => {
    const index = tax.buildIndex([
        { code: 'jardin', kind: 'family', family_code: 'jardin', label_fr: 'Jardin' },
        { code: 'jardinage_entretien', kind: 'trade', parent_code: 'jardin', family_code: 'jardin', group_code: 'g', label_fr: 'Entretien de jardin' },
        { code: 'jardinage_entretien_tonte', kind: 'specialty', parent_code: 'jardinage_entretien', family_code: 'jardin', label_fr: 'Tonte de pelouse' }
    ], [], [], []);
    const node = tax.matchFromFreeText(index, await tax.resolveFreeText('tondre la pelouse', search), 'tondre la pelouse');
    assert.equal(node.level, 'node');
    assert.deepEqual(node.codes.sort(), ['jardinage_entretien', 'jardinage_entretien_tonte']);
    assert.equal(tax.matchFromFreeText(index, await tax.resolveFreeText('accordeur de piano', search), 'accordeur de piano'), null);
    assert.equal(tax.matchFromFreeText(index, { kind: 'free' }, 'taxidermie'), null);
});

test('the skills editor and the Lyanneurs search share the server resolution', () => {
    const editor = fs.readFileSync(path.join(root, 'profile-skills-v2.js'), 'utf8');
    const explorer = fs.readFileSync(path.join(root, 'explorer-ui.js'), 'utf8');
    assert.match(editor, /LYANN_MARKETPLACE_TAXONOMY\.resolveFreeText\(text,/);
    assert.match(editor, /data-keep-free/);
    assert.match(editor, /Déjà couvert par/);
    assert.match(explorer, /localMatch && localMatch\.level === 'text' \? \(serverQueryMatch\(filters\.query\) \|\| localMatch\) : localMatch/);
    assert.match(explorer, /textMatch && V2\(\)\.rowMatchesQuery/);
});

test('a skill with a taxonomy node is shown as classified', () => {
    const ux = require('../taxonomy-ux.js');
    const editor = fs.readFileSync(path.join(root, 'profile-skills-v2.js'), 'utf8');
    assert.match(editor, /return \{ label: node\.label_fr, parent: parent \? \{ label: parent\.label_fr \} : null \};/);
    const nodes = new Map([['plomberie', { label: 'Plomberie', parent: null }]]);
    const described = ux.describeSkill({ title: 'Plomberie', taxonomy_node_code: 'plomberie' }, { features: { taxonomySkills: true }, ctx: { nodes } });
    assert.equal(described.needsPrecision, false);
    assert.equal(described.label, 'Plomberie');
});
