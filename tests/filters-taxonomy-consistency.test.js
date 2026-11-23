'use strict';
// Finalisation UI : les filtres Annonces et Lyanneurs lisent la MÊME taxonomie V2 et l'interprètent de la même façon.
// Fonctions pures + contrôles statiques : aucune lecture ni écriture hébergée, aucune seconde taxonomie.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');

const T = require('../marketplace-taxonomy.js');
const MAP = require('../needs-map-category-families.js');
const PINS = require('../needs-map-pin-styles.js');
const spec = JSON.parse(fs.readFileSync('docs/taxonomy/generated/taxonomy-v2.json', 'utf8'));

const nodes = spec.nodes.map((n) => ({
    code: n.code, kind: n.kind, parent_code: n.parent || null, family_code: n.family, group_code: n.group || null,
    label_fr: n.label, sort_order: n.ord || 0, selectable: n.selectable !== false, active: true
}));
const groups = spec.families.flatMap((f) => (f.groups || []).map((g, i) => ({ code: g.code, family_code: f.code, label_fr: g.label, sort_order: i + 1 })));
const index = T.buildIndex(nodes, groups, [], []);

test('les codes de famille sont identiques dans le référentiel, la carte, les repères et la spécification', () => {
    const codes = T.FAMILIES.map((f) => f.code);
    assert.deepEqual(MAP.FAMILIES.map((f) => f.id), codes, 'carte et référentiel : mêmes familles, même ordre');
    assert.deepEqual(spec.families.map((f) => f.code).filter((code) => code !== 'autres'), codes, 'taxonomy-v2.json : mêmes familles (« autres » = entrée de découverte, jamais un métier)');
    for (const code of codes) {
        assert.ok(PINS.FAMILY_STYLE[code], `la famille ${code} a un style de repère officiel`);
        assert.ok(PINS.STYLES[PINS.FAMILY_STYLE[code]], `le style de repère de ${code} existe`);
    }
    for (const tile of T.TILES) assert.ok(tile.family === 'autres' || codes.includes(tile.family), `la tuile ${tile.code} pointe une famille connue`);
});

test('une annonce et un service portant le même code V2 sont interprétés à l\'identique par chaque filtre', () => {
    const leaves = [];
    const trades = nodes.filter((n) => n.kind === 'trade');
    const specialties = nodes.filter((n) => n.kind === 'specialty');
    const ctx = { index, leaves };
    for (const node of [...trades, ...specialties]) {
        const leaf = { id: `leaf-${node.code}`, node_code: node.code, category: 'Historique', subcategory: 'Historique' };
        leaves.push(leaf);
        const annonce = { id: 'a', taxonomy_node_code: node.code };
        const service = { id: 's', taxonomy_id: leaf.id };
        assert.equal(T.nodeCodeOf(annonce, leaves), T.nodeCodeOf(service, leaves), `${node.code}: même code lu`);
        const trade = T.tradeOfNode(node);
        const filters = [
            { family: node.family_code },
            { family: node.family_code, job: trade },
            { family: node.family_code, job: trade, specialty: node.kind === 'specialty' ? node.code : undefined },
            { family: node.family_code, groups: node.group_code ? [node.group_code] : undefined }
        ];
        for (const filter of filters) {
            assert.equal(T.rowMatches(annonce, filter, ctx), T.rowMatches(service, filter, ctx), `${node.code}: ${JSON.stringify(filter)}`);
            assert.equal(T.rowMatches(annonce, filter, ctx), true, `${node.code} répond à son propre chemin ${JSON.stringify(filter)}`);
        }
        // Les niveaux sont indépendants : un autre métier ou une autre famille ne répond pas.
        const otherTrade = trades.find((t) => t.family_code === node.family_code && t.code !== trade);
        if (otherTrade) assert.equal(T.rowMatches(annonce, { family: node.family_code, job: otherTrade.code }, ctx), false);
        const otherFamily = T.FAMILIES.find((f) => f.code !== node.family_code);
        assert.equal(T.rowMatches(annonce, { family: otherFamily.code }, ctx), false);
    }
});

test('une catégorie sans sous-catégorie choisie couvre tous ses métiers et leurs spécialités', () => {
    const ctx = { index, leaves: [] };
    for (const family of T.FAMILIES) {
        const familyNodes = nodes.filter((n) => n.family_code === family.code && (n.kind === 'trade' || n.kind === 'specialty'));
        assert.ok(familyNodes.length > 0, `${family.code} contient des métiers`);
        for (const node of familyNodes) assert.equal(T.rowMatches({ taxonomy_node_code: node.code }, { family: family.code }, ctx), true);
    }
    // Le métier couvre ses spécialités, la spécialité reste précise.
    const specialty = nodes.find((n) => n.kind === 'specialty');
    const siblings = nodes.filter((n) => n.kind === 'specialty' && n.parent_code === specialty.parent_code && n.code !== specialty.code);
    assert.equal(T.rowMatches({ taxonomy_node_code: specialty.code }, { family: specialty.family_code, job: specialty.parent_code }, ctx), true);
    for (const sibling of siblings) assert.equal(T.rowMatches({ taxonomy_node_code: sibling.code }, { specialty: specialty.code }, ctx), false);
});

test('les lignes historiques sans code V2 ne répondent qu\'à « Autres » ou à aucun filtre précis', () => {
    const ctx = { index, leaves: [] };
    const orphan = { id: 'x', category: 'Divers' };
    assert.equal(T.rowMatches(orphan, {}, ctx), true);
    assert.equal(T.rowMatches(orphan, { family: 'autres' }, ctx), true);
    assert.equal(T.rowMatches(orphan, { family: 'maison' }, ctx), false);
    assert.equal(T.rowMatches(orphan, { family: 'maison', job: 'plomberie' }, ctx), false);
});

test('le sélecteur de la feuille de filtres est un seul parcours à trois niveaux, sans second référentiel', () => {
    const html = fs.readFileSync('results.html', 'utf8');
    const ui = fs.readFileSync('explorer-ui.js', 'utf8');
    const css = fs.readFileSync('explorer.css', 'utf8');
    assert.match(html, /id="explorerSheetTaxo"/);
    assert.match(html, /<select[^>]*id="explorerService"/, 'le champ historique reste présent (valeur lue par les filtres existants)');
    for (const fn of ['renderSheetTaxo', 'onSheetTaxoClick', 'applySheetTradeFilter', 'syncSheetApply', 'tradeCounts']) assert.match(ui, new RegExp(`function ${fn}\\b`), fn);
    assert.match(ui, /communesFor\(territory\)\.includes\(commune\)/, 'changer de territoire retire la commune incompatible');
    assert.match(css, /\.sheet-taxo/);
    assert.doesNotMatch(ui.slice(ui.indexOf('function renderSheetTaxo'), ui.indexOf('function onSheetTaxoClick')), /plomberie|jardinage|électricité/i, 'aucun libellé de métier codé en dur dans le sélecteur');
});
