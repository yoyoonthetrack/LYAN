'use strict';
// Référentiel SYNTHÉTIQUE pour le banc visuel hors ligne : la structure (familles, groupes, métiers, spécialités) est celle du dépôt
// (docs/taxonomy/generated/taxonomy-v2.json). Aucune lecture de donnée hébergée.
const v2 = require('../docs/taxonomy/generated/taxonomy-v2.json');

const nodes = v2.nodes.map((n) => ({
    code: n.code, kind: n.kind, parent_code: n.parent || null, family_code: n.family, group_code: n.group || null,
    label_fr: n.label, sort_order: n.ord || 0, selectable: n.selectable !== false, active: true
}));
const groups = v2.families.flatMap((f) => (f.groups || []).map((g, i) => ({ code: g.code, family_code: f.code, label_fr: g.label, sort_order: i + 1 })));

// Anciennes feuilles (lyann_taxonomy) : une par métier utilisé par les données de test, rattachée à son code V2.
const legacy = [
    ['Plomberie', 'Fuite d’eau', 'plomberie_fuite'], ['Rénovation', 'Salle de bain', 'renovation_salle_de_bain'],
    ['Jardinage', 'Taille de haies', 'jardinage_entretien_taille_haies'], ['Cuisine', 'Traiteur', 'traiteur_evenement_buffet_cocktail'],
    ['Animation', 'DJ', 'dj_sonorisation_dj_soiree'], ['Électricité', 'Panne', 'electricite_panne'],
    ['Ménage', 'Ménage régulier', 'menage_domicile_regulier']
];
const leaves = legacy.map(([category, subcategory, node_code], i) => ({
    id: `00000000-0000-4000-8000-0000000000${String(i + 10)}`, category, subcategory, synonyms: [], active: true, node_code, universe: 'Services'
}));

module.exports = { nodes, groups, leaves };
