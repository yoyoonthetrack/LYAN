'use strict';
// Données SYNTHÉTIQUES du banc visuel hors ligne (aucune donnée réelle, aucun compte réel, adresses en .invalid).
const ME = { id: '11111111-1111-4111-8111-111111111111', email: 'membre.synthetique@example.invalid' };
const PRO = { id: '22222222-2222-4222-8222-222222222222', email: 'lyanneur.synthetique@example.invalid' };
const day = 86400000;
const iso = (daysAgo) => new Date(Date.now() - daysAgo * day).toISOString();
const ahead = (days) => new Date(Date.now() + days * day).toISOString();

const taxonomy = require('./ui-offline-taxonomy');
const leafOf = (nodeCode) => taxonomy.leaves.find((leaf) => leaf.node_code === nodeCode) || null;
// Une ligne classée porte le code V2 ET l'identifiant de l'ancienne feuille, comme les données réelles classées.
const classify = (nodeCode) => ({ taxonomy_node_code: nodeCode, taxonomy_id: leafOf(nodeCode) ? leafOf(nodeCode).id : null, classification_status: 'CLASSIFIED' });

const authors = [
    { id: 'bbbbbbb1-0000-4000-8000-000000000001', first_name: 'Marie', last_name: 'Lauret', avatar_url: null, territory: 'guadeloupe', city: 'Le Gosier', is_verified: true, is_pro_verified: false, average_rating: 4.8, reviews_count: 12 },
    { id: 'bbbbbbb1-0000-4000-8000-000000000002', first_name: 'Jean-Baptiste', last_name: 'Marlin', avatar_url: null, territory: 'martinique', city: 'Fort-de-France', is_verified: false, is_pro_verified: false, average_rating: null, reviews_count: 0 },
    { id: 'bbbbbbb1-0000-4000-8000-000000000003', first_name: 'Sylvie', last_name: 'Dorval', avatar_url: null, territory: 'guadeloupe', city: 'Sainte-Anne', is_verified: true, is_pro_verified: false, average_rating: 5, reviews_count: 3 },
    { id: 'bbbbbbb1-0000-4000-8000-000000000004', first_name: 'Karine', last_name: 'Thalmas', avatar_url: null, territory: 'guadeloupe', city: 'Les Abymes', is_verified: false, is_pro_verified: false, average_rating: null, reviews_count: 0 }
];

// Cas limites voulus : catégorie très longue, titre très long, description très longue, annonce sans prix ni date.
const REQUEST_CODES = {
    'aaaaaaa1-0000-4000-8000-000000000001': 'jardinage_entretien_taille_haies',
    'aaaaaaa1-0000-4000-8000-000000000002': 'renovation_salle_de_bain',
    'aaaaaaa1-0000-4000-8000-000000000003': 'traiteur_evenement_buffet_cocktail',
    'aaaaaaa1-0000-4000-8000-000000000004': 'dj_sonorisation_dj_soiree',
    'aaaaaaa1-0000-4000-8000-000000000005': 'plomberie_fuite',
    'aaaaaaa1-0000-4000-8000-000000000006': 'electricite_panne',
    'aaaaaaa1-0000-4000-8000-000000000007': 'jardinage_entretien_taille_haies',
    'aaaaaaa1-0000-4000-8000-000000000008': 'menage_domicile_regulier'
};
const requests = [
    { id: 'aaaaaaa1-0000-4000-8000-000000000001', requester_id: authors[0].id, category: 'Jardin & extérieur', title: 'Taille de haie et évacuation des déchets verts',
      description: 'Haie de 25 mètres à tailler, accès facile par le portail, évacuation des déchets verts à prévoir avant la fin du mois.', budget: 180, location: 'Le Gosier (971)', urgency: 'NORMAL', created_at: iso(1), date_mode: 'FLEXIBLE', scheduled_at: null, price_mode: 'FIXED', budget_max: null },
    { id: 'aaaaaaa1-0000-4000-8000-000000000002', requester_id: authors[1].id, category: 'Rénovation, électricité, plomberie et petits travaux de finition pour appartement ancien',
      title: 'Rénovation complète d’une salle de bain avec remplacement du carrelage, de la plomberie et de l’éclairage',
      description: 'Appartement de 62 m² au deuxième étage. Salle de bain de 6 m² à refaire entièrement : dépose de l’ancien carrelage, reprise des arrivées d’eau, nouvelle douche à l’italienne, meuble vasque et éclairage encastré. Matériaux à fournir par l’artisan, devis détaillé souhaité avec options et délai de réalisation.',
      budget: 950, location: 'Fort-de-France (972)', urgency: 'URGENT', created_at: iso(2), date_mode: 'DATE', scheduled_at: ahead(9), price_mode: 'QUOTE', budget_max: 1000 },
    { id: 'aaaaaaa1-0000-4000-8000-000000000003', requester_id: authors[2].id, category: 'Cuisine', title: 'Traiteur pour un repas de famille',
      description: 'Repas pour douze personnes le 24 décembre, plats créoles traditionnels.', budget: 300, location: 'Sainte-Anne (971)', urgency: 'NORMAL', created_at: iso(3), date_mode: 'DATE', scheduled_at: ahead(31), price_mode: 'FIXED', budget_max: null },
    { id: 'aaaaaaa1-0000-4000-8000-000000000004', requester_id: authors[3].id, category: 'Animation', title: 'DJ pour un anniversaire',
      description: 'Soirée de 40 personnes, sonorisation fournie souhaitée.', budget: null, location: 'Les Abymes (971)', urgency: 'NORMAL', created_at: iso(4), date_mode: 'TO_AGREE', scheduled_at: null, price_mode: 'QUOTE', budget_max: null },
    { id: 'aaaaaaa1-0000-4000-8000-000000000005', requester_id: authors[1].id, category: 'Plomberie', title: 'Fuite sous l’évier de la cuisine',
      description: 'Le siphon goutte depuis hier, besoin d’un plombier dans la semaine.', budget: 90, location: 'Le Lamentin (972)', urgency: 'URGENT', created_at: iso(0.5), date_mode: 'TO_AGREE', scheduled_at: null, price_mode: 'QUOTE', budget_max: null },
    { id: 'aaaaaaa1-0000-4000-8000-000000000006', requester_id: authors[0].id, category: 'Électricité', title: 'Remplacement de trois prises murales',
      description: 'Prises du salon à remplacer, matériel fourni.', budget: 120, location: 'Les Abymes (971)', urgency: 'NORMAL', created_at: iso(5), date_mode: 'DATE', scheduled_at: ahead(6), price_mode: 'FIXED', budget_max: null },
    { id: 'aaaaaaa1-0000-4000-8000-000000000007', requester_id: authors[1].id, category: 'Jardinage', title: 'Tonte de pelouse et débroussaillage léger',
      description: 'Terrain de 400 m², passage toutes les deux semaines.', budget: 60, location: 'Le Lamentin (972)', urgency: 'NORMAL', created_at: iso(6), date_mode: 'FLEXIBLE', scheduled_at: null, price_mode: 'FIXED', budget_max: null },
    { id: 'aaaaaaa1-0000-4000-8000-000000000008', requester_id: authors[2].id, category: 'Ménage', title: 'Ménage hebdomadaire pour un T3',
      description: 'Deux heures par semaine, produits fournis.', budget: 35, location: 'Le Gosier (971)', urgency: 'NORMAL', created_at: iso(7), date_mode: 'FLEXIBLE', scheduled_at: null, price_mode: 'FIXED', budget_max: null }
].map((row) => ({ taxonomy_id: null, taxonomy_node_code: null, visibility: 'PUBLIC', status: 'OPEN', safety_status: 'SAFE', target_user_id: null, classification_status: 'UNCLASSIFIED', public_moderation_status: 'approved', ...row, ...(REQUEST_CODES[row.id] ? classify(REQUEST_CODES[row.id]) : {}) }));

const authorOf = (id) => authors.find((a) => a.id === id);
const publicRequests = requests.map((row) => {
    const a = authorOf(row.requester_id);
    return { ...row, description: row.description.length > 120 ? `${row.description.slice(0, 118).trim()}…` : row.description,
        requester: { display_name: `${a.first_name}.${a.last_name[0]}`, avatar_url: null, is_verified: a.is_verified, is_pro_verified: a.is_pro_verified, average_rating: a.average_rating, reviews_count: a.reviews_count } };
});


// ── Messagerie : une conversation, deux dossiers de mission (devis accepté avec jalons, devis envoyé), messages des deux côtés ──
const CONV = 'cccccccc-0000-4000-8000-000000000001';
const R1 = 'dddddddd-0000-4000-8000-000000000001';
const R2 = 'dddddddd-0000-4000-8000-000000000002';
const INV1 = 'eeeeeeee-0000-4000-8000-000000000001';
const INV2 = 'eeeeeeee-0000-4000-8000-000000000002';
const Q1 = 'ffffffff-0000-4000-8000-000000000001';
const Q2 = 'ffffffff-0000-4000-8000-000000000002';
const M1 = '99999999-0000-4000-8000-000000000001';
const M2 = '99999999-0000-4000-8000-000000000002';
const mineRequests = [
    { id: R1, requester_id: ME.id, category: 'Rénovation', title: 'Rénovation de la salle de bain', description: 'Dépose du carrelage, reprise de la plomberie, nouvel éclairage.', budget: 950, location: 'Le Gosier (971)', status: 'ASSIGNED', created_at: iso(12), visibility: 'PRIVATE', target_user_id: PRO.id },
    { id: R2, requester_id: ME.id, category: 'Jardin & extérieur', title: 'Taille de haie et évacuation des déchets verts', description: 'Haie de 25 mètres, évacuation à prévoir.', budget: 180, location: 'Le Gosier (971)', status: 'OPEN', created_at: iso(5), visibility: 'PRIVATE', target_user_id: PRO.id }
];
const messaging = {
    conversation_participants: [{ conversation_id: CONV, user_id: ME.id }, { conversation_id: CONV, user_id: PRO.id }],
    conversations: [{ id: CONV, mission_id: M1, context_mode: 'MISSION', created_at: iso(12) }],
    request_invitations: [
        { id: INV1, conversation_id: CONV, request_id: R1, requester_id: ME.id, recipient_id: PRO.id, status: 'ACCEPTED', created_at: iso(12) },
        { id: INV2, conversation_id: CONV, request_id: R2, requester_id: ME.id, recipient_id: PRO.id, status: 'ACCEPTED', created_at: iso(5) }
    ],
    missions: [
        { id: M1, status: 'IN_PROGRESS', related_request_id: R1, request_invitation_id: INV1, requester_id: ME.id, provider_id: PRO.id },
        { id: M2, status: 'PENDING', related_request_id: R2, request_invitation_id: INV2, requester_id: ME.id, provider_id: PRO.id }
    ],
    quotes: [
        { id: Q1, request_id: R1, request_invitation_id: INV1, mission_id: M1, requester_id: ME.id, provider_id: PRO.id, status: 'ACCEPTED', total_amount: 950, description: 'Rénovation complète de la salle de bain', created_at: iso(11) },
        { id: Q2, request_id: R2, request_invitation_id: INV2, mission_id: null, requester_id: ME.id, provider_id: PRO.id, status: 'SENT', total_amount: 180, description: 'Taille de haie, évacuation comprise', created_at: iso(2) }
    ],
    milestones: [
        { id: 'a1111111-0000-4000-8000-000000000001', quote_id: Q1, title: 'Dépose et préparation', description: 'Dépose du carrelage et des sanitaires', amount: 300, status: 'RELEASED', display_order: 1 },
        { id: 'a1111111-0000-4000-8000-000000000002', quote_id: Q1, title: 'Plomberie et carrelage', description: 'Reprise des arrivées d’eau, pose du carrelage', amount: 450, status: 'FUNDED', display_order: 2 },
        { id: 'a1111111-0000-4000-8000-000000000003', quote_id: Q1, title: 'Finitions et éclairage', description: 'Joints, peinture, luminaires', amount: 200, status: 'PENDING', display_order: 3 },
        // Jalons annulés (historique) : l'un payé puis remboursé (prestation rendue, frais conservés), l'autre annulé avant tout paiement.
        { id: 'a1111111-0000-4000-8000-000000000004', quote_id: Q1, title: 'Option terrasse', description: 'Retirée du devis', amount: 120, status: 'CANCELLED', display_order: 4 },
        { id: 'a1111111-0000-4000-8000-000000000005', quote_id: Q1, title: 'Peinture du couloir', description: 'Retirée du devis', amount: 80, status: 'CANCELLED', display_order: 5 }
    ],
    payments: [
        { id: 'a3333333-0000-4000-8000-000000000001', quote_id: Q1, milestone_id: 'a1111111-0000-4000-8000-000000000001', requester_id: ME.id, provider_id: PRO.id, payment_status: 'SUCCEEDED', transfer_status: 'TRANSFERRED', stripe_transfer_id: 'tr_test', service_amount_cents: 30000, customer_fee_cents: 900, customer_total_cents: 30900, provider_fee_cents: 900, provider_net_cents: 29100, amount_refunded_cents: 0, customer_fee_refunded_cents: 0 },
        { id: 'a3333333-0000-4000-8000-000000000002', quote_id: Q1, milestone_id: 'a1111111-0000-4000-8000-000000000002', requester_id: ME.id, provider_id: PRO.id, payment_status: 'SUCCEEDED', transfer_status: null, stripe_transfer_id: null, service_amount_cents: 45000, customer_fee_cents: 1350, customer_total_cents: 46350, provider_fee_cents: 1350, provider_net_cents: 43650, amount_refunded_cents: 0, customer_fee_refunded_cents: 0 },
        { id: 'a3333333-0000-4000-8000-000000000004', quote_id: Q1, milestone_id: 'a1111111-0000-4000-8000-000000000004', requester_id: ME.id, provider_id: PRO.id, payment_status: 'REFUNDED', transfer_status: null, stripe_transfer_id: null, service_amount_cents: 12000, customer_fee_cents: 360, customer_total_cents: 12360, provider_fee_cents: 360, provider_net_cents: 11640, amount_refunded_cents: 12000, customer_fee_refunded_cents: 0 }
    ],
    quote_amendments: [],
    quote_revisions: [],
    messages: [
        { id: 'b2222222-0000-4000-8000-000000000001', conversation_id: CONV, sender_id: ME.id, content: 'Bonjour Cédric, merci d’avoir accepté la mission de la salle de bain.', created_at: iso(11), is_read: true, message_type: null },
        { id: 'b2222222-0000-4000-8000-000000000002', conversation_id: CONV, sender_id: PRO.id, content: 'Bonjour ! Je passe lundi matin pour la dépose, est-ce que l’accès au parking est possible ?', created_at: iso(10.9), is_read: true, message_type: null },
        { id: 'b2222222-0000-4000-8000-000000000003', conversation_id: CONV, sender_id: ME.id, content: 'Oui, le portail sera ouvert dès 7h30.', created_at: iso(10.8), is_read: true, message_type: null },
        { id: 'b2222222-0000-4000-8000-000000000004', conversation_id: CONV, sender_id: PRO.id, content: 'Parfait. La dépose est terminée, je prépare le devis pour la suite et je vous envoie les photos.', created_at: iso(8), is_read: true, message_type: null },
        { id: 'b2222222-0000-4000-8000-000000000005', conversation_id: CONV, sender_id: ME.id, content: 'Merci, les photos sont très claires. Pour la haie du jardin, êtes-vous disponible aussi ?', created_at: iso(5), is_read: true, message_type: null },
        { id: 'b2222222-0000-4000-8000-000000000006', conversation_id: CONV, sender_id: PRO.id, content: 'Oui, je vous ai envoyé un devis de 180 € pour la taille et l’évacuation des déchets verts.', created_at: iso(2), is_read: false, message_type: null }
    ]
};

// Lyanneurs de test : métiers répartis sur deux territoires, pour vérifier les mêmes filtres que pour les annonces.
const pros = [
    { id: 'bbbbbbb2-0000-4000-8000-000000000001', first_name: 'Rodrigue', last_name: 'Alcide', territory: 'guadeloupe', city: 'Le Gosier', skill: ['Plomberie – fuites', 'plomberie_fuite'] },
    { id: 'bbbbbbb2-0000-4000-8000-000000000002', first_name: 'Nadège', last_name: 'Fortuné', territory: 'martinique', city: 'Le Lamentin', skill: ['Plomberie – fuites', 'plomberie_fuite'] },
    { id: 'bbbbbbb2-0000-4000-8000-000000000003', first_name: 'Thierry', last_name: 'Bélair', territory: 'guadeloupe', city: 'Les Abymes', skill: ['Électricité – dépannage', 'electricite_panne'] },
    { id: 'bbbbbbb2-0000-4000-8000-000000000004', first_name: 'Mireille', last_name: 'Cadet', territory: 'martinique', city: 'Fort-de-France', skill: ['Taille de haies', 'jardinage_entretien_taille_haies'] },
    { id: 'bbbbbbb2-0000-4000-8000-000000000005', first_name: 'Lucas', last_name: 'Pinel', territory: 'guadeloupe', city: 'Sainte-Anne', skill: ['Traiteur créole', 'traiteur_evenement_buffet_cocktail'] }
];
const proProfiles = pros.map((p) => ({ id: p.id, first_name: p.first_name, last_name: p.last_name, avatar_url: null, territory: p.territory, city: p.city, is_pro: true, professional_status: 'ACTIVE', created_at: iso(60), is_verified: true, is_pro_verified: false, average_rating: null, reviews_count: 0 }));
const proServices = pros.map((p, i) => ({ id: `cccccccc-0000-4000-8000-0000000000${20 + i}`, owner_id: p.id, title: p.skill[0], category: p.skill[0], description: 'Service de test.', is_active: true, base_price: null, ...classify(p.skill[1]) }));

module.exports = {
    users: { me: ME, pro: PRO },
    publicRequests,
    rpc: {},
    tables: {
        editorial_highlights: [],
        requests: [...requests, ...mineRequests],
        ...messaging,
        public_profiles: [
            ...authors,
            ...proProfiles,
            { id: PRO.id, first_name: 'Cédric', last_name: 'Bonnaire', avatar_url: null, territory: 'guadeloupe', city: 'Baie-Mahault', is_pro: true, professional_status: 'ACTIVE', created_at: iso(90), is_verified: true, is_pro_verified: true, average_rating: 4.9, reviews_count: 27 },
            { id: ME.id, first_name: 'Anaïs', last_name: 'Rivière', avatar_url: null, territory: 'guadeloupe', city: 'Le Gosier', is_pro: false, professional_status: null, created_at: iso(30), is_verified: true, is_pro_verified: false, average_rating: null, reviews_count: 0 }
        ],
        services: proServices,
        lyann_taxonomy: taxonomy.leaves,
        lyann_taxonomy_node: taxonomy.nodes,
        lyann_taxonomy_group: taxonomy.groups,
        lyann_taxonomy_term: [],
        lyann_taxonomy_ambiguous_term: []
    }
};
