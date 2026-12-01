'use strict';

// Assistant de publication : la recherche v2 (lyann_taxonomy_search) rattache le besoin à la taxonomie affichée,
// propose plusieurs métiers à confirmer quand elle hésite, et laisse l'ancien calcul décider quand elle est absente.

const test = require('node:test');
const assert = require('node:assert/strict');
const { LyanAIClassifier } = require('../ai-classifier');

const TAXONOMY = [
    { id: 'p1', universe: 'Maison & Travaux', category: 'Plomberie', subcategory: 'Fuite & Dépannage', node_code: 'plomberie', synonyms: ['fuite d eau'] },
    { id: 'p2', universe: 'Maison & Travaux', category: 'Plomberie', subcategory: 'Installation sanitaire', node_code: 'plomberie', synonyms: ['wc'] },
    { id: 'b1', universe: 'Maison & Travaux', category: 'Bricolage', subcategory: 'Montage meuble', node_code: 'bricolage_montage_meubles', synonyms: [] },
    { id: 'g1', universe: 'Aide du Quotidien', category: 'Garde d’enfants', subcategory: 'Babysitting', node_code: 'garde_enfants_babysitting_soiree', synonyms: [] },
    { id: 'a1', universe: 'Animaux', category: 'Garde d animaux', subcategory: 'Chats & NAC', node_code: 'garde_animaux_chats_nac', synonyms: [] },
    { id: 'd1', universe: 'Événementiel', category: 'DJ & Son', subcategory: 'Animation musicale', node_code: null, synonyms: [] }
];

const hit = (node_code, trade_code, score, extra = {}) => ({ node_code, trade_code, score, kind: node_code === trade_code ? 'trade' : 'specialty', label_fr: extra.label || node_code, selectable: true, needs_clarification: false, ...extra });

function classifier(hits) {
    const ai = new LyanAIClassifier();
    ai.cachedTaxonomy = TAXONOMY;
    if (hits) ai.searchClient = { rpc: async (name) => (name === 'lyann_taxonomy_search' ? { data: hits, error: null } : { data: null, error: 'x' }) };
    return ai;
}

test.before(() => { test.mock.method(console, 'log', () => {}); });

test('une spécialité reconnue choisit la sous-catégorie correspondante', async () => {
    const r = await classifier([hit('plomberie_fuite', 'plomberie', 100, { label: 'Fuite & recherche de fuite' })]).classifyNeed("J'ai une fuite");
    assert.equal(r.classification_status, 'CLASSIFIED');
    assert.deepEqual([r.universe, r.category, r.subcategory, r.taxonomy_id], ['Maison & Travaux', 'Plomberie', 'Fuite & Dépannage', 'p1']);
});

test('un métier sans spécialité certaine garde la catégorie et laisse « Demande libre »', async () => {
    const r = await classifier([hit('bricolage', 'bricolage', 30, { label: 'Bricolage & petits travaux' })]).classifyNeed('bricollage');
    assert.equal(r.classification_status, 'CLASSIFIED');
    assert.deepEqual([r.category, r.subcategory, r.taxonomy_id], ['Bricolage', 'Demande libre', null]);
});

test('une feuille sans node_code est retrouvée par la correspondance historique', async () => {
    const r = await classifier([hit('dj_sonorisation', 'dj_sonorisation', 26), hit('dj_sonorisation_dj_soiree', 'dj_sonorisation', 26)]).classifyNeed('disc jokey');
    assert.deepEqual([r.classification_status, r.category, r.subcategory], ['CLASSIFIED', 'DJ & Son', 'Animation musicale']);
});

test('deux métiers aussi plausibles : rien n’est choisi, les deux sont proposés à confirmer', async () => {
    const r = await classifier([hit('garde_enfants', 'garde_enfants', 80), hit('garde_animaux', 'garde_animaux', 80)]).classifyNeed('Garde');
    assert.equal(r.classification_status, 'UNCLASSIFIED');
    assert.deepEqual(r.candidates.map((c) => c.category), ['Garde d’enfants', 'Garde d animaux']);
});

test('une question de précision de la taxonomie empêche le classement automatique', async () => {
    const r = await classifier([hit('garde_enfants', 'garde_enfants', 90, { needs_clarification: true })]).classifyNeed('Garde ponctuelle');
    assert.equal(r.classification_status, 'UNCLASSIFIED');
});

test('sans recherche v2, ou sans métier rattachable, l’ancien calcul s’applique', async () => {
    const offline = await classifier(null).classifyNeed('Plomberie : fuite sous l’évier');
    assert.deepEqual([offline.classification_status, offline.subcategory], ['CLASSIFIED', 'Fuite & Dépannage']);
    const unknown = await classifier([hit('ferronnerie_soudure', 'ferronnerie_soudure', 80)]).classifyNeed('zxqw blabla');
    assert.equal(unknown.classification_status, 'UNCLASSIFIED');
    assert.deepEqual(unknown.candidates, []);
    const weak = await classifier([hit('plomberie_fuite', 'plomberie', 12)]).classifyNeed('quelque chose');
    assert.equal(weak.classification_status, 'UNCLASSIFIED');
});
