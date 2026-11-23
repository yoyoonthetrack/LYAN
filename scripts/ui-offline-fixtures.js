'use strict';
// Données SYNTHÉTIQUES du banc visuel hors ligne (aucune donnée réelle, aucun compte réel, adresses en .invalid).
const ME = { id: '11111111-1111-4111-8111-111111111111', email: 'membre.synthetique@example.invalid' };
const PRO = { id: '22222222-2222-4222-8222-222222222222', email: 'lyanneur.synthetique@example.invalid' };
const day = 86400000;
const iso = (daysAgo) => new Date(Date.now() - daysAgo * day).toISOString();
const ahead = (days) => new Date(Date.now() + days * day).toISOString();

const authors = [
    { id: 'bbbbbbb1-0000-4000-8000-000000000001', first_name: 'Marie', last_name: 'Lauret', avatar_url: null, territory: 'guadeloupe', city: 'Le Gosier', is_verified: true, is_pro_verified: false, average_rating: 4.8, reviews_count: 12 },
    { id: 'bbbbbbb1-0000-4000-8000-000000000002', first_name: 'Jean-Baptiste', last_name: 'Marlin', avatar_url: null, territory: 'martinique', city: 'Fort-de-France', is_verified: false, is_pro_verified: false, average_rating: null, reviews_count: 0 },
    { id: 'bbbbbbb1-0000-4000-8000-000000000003', first_name: 'Sylvie', last_name: 'Dorval', avatar_url: null, territory: 'guadeloupe', city: 'Sainte-Anne', is_verified: true, is_pro_verified: false, average_rating: 5, reviews_count: 3 },
    { id: 'bbbbbbb1-0000-4000-8000-000000000004', first_name: 'Karine', last_name: 'Thalmas', avatar_url: null, territory: 'guadeloupe', city: 'Les Abymes', is_verified: false, is_pro_verified: false, average_rating: null, reviews_count: 0 }
];

// Cas limites voulus : catégorie très longue, titre très long, description très longue, annonce sans prix ni date.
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
      description: 'Soirée de 40 personnes, sonorisation fournie souhaitée.', budget: null, location: 'Les Abymes (971)', urgency: 'NORMAL', created_at: iso(4), date_mode: 'TO_AGREE', scheduled_at: null, price_mode: 'QUOTE', budget_max: null }
].map((row) => ({ taxonomy_id: null, taxonomy_node_code: null, visibility: 'PUBLIC', status: 'OPEN', safety_status: 'SAFE', target_user_id: null, classification_status: 'UNCLASSIFIED', public_moderation_status: 'approved', ...row }));

const authorOf = (id) => authors.find((a) => a.id === id);
const publicRequests = requests.map((row) => {
    const a = authorOf(row.requester_id);
    return { ...row, description: row.description.length > 120 ? `${row.description.slice(0, 118).trim()}…` : row.description,
        requester: { display_name: `${a.first_name}.${a.last_name[0]}`, avatar_url: null, is_verified: a.is_verified, is_pro_verified: a.is_pro_verified, average_rating: a.average_rating, reviews_count: a.reviews_count } };
});

module.exports = {
    users: { me: ME, pro: PRO },
    publicRequests,
    rpc: {},
    tables: {
        editorial_highlights: [],
        requests,
        public_profiles: [
            ...authors,
            { id: PRO.id, first_name: 'Cédric', last_name: 'Bonnaire', avatar_url: null, territory: 'guadeloupe', city: 'Baie-Mahault', is_pro: true, professional_status: 'ACTIVE', created_at: iso(90), is_verified: true, is_pro_verified: true, average_rating: 4.9, reviews_count: 27 },
            { id: ME.id, first_name: 'Anaïs', last_name: 'Rivière', avatar_url: null, territory: 'guadeloupe', city: 'Le Gosier', is_pro: false, professional_status: null, created_at: iso(30), is_verified: true, is_pro_verified: false, average_rating: null, reviews_count: 0 }
        ],
        services: []
    }
};
