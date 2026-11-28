'use strict';

const PAGE_SIZE = 100;
// Server-only projection. Never accept a caller-supplied select/filter or serialize DB rows.
const SELECT = 'id,category,taxonomy_id,title,description,budget,location,urgency,created_at,requester_id,visibility,status,safety_status,target_user_id,classification_status';
// Structured date and price arrive with migration 37, the author reputation columns
// with the same migration on public_profiles. Until it is applied the database
// rejects them, so each projection degrades to the one that already works rather
// than taking public discovery down.
const SELECT_V2 = `${SELECT},date_mode,scheduled_at,price_mode,budget_max,taxonomy_node_code`;
const PROFILE_SELECT = 'id,first_name,last_name,avatar_url';
const PROFILE_SELECT_V2 = `${PROFILE_SELECT},is_verified,is_pro_verified,average_rating,reviews_count`;
function eligible(row) {
    if (row.public_moderation_status != null && row.public_moderation_status !== 'approved') return false;
    return row.visibility === 'PUBLIC' && row.status === 'OPEN' && row.safety_status === 'SAFE'
        && row.target_user_id === null && ['CLASSIFIED', 'UNCLASSIFIED'].includes(row.classification_status);
}
// Jeu officiel de centres de communes (commune-geo.js, même fichier que la carte). Lu une fois ; absent, la carte publique retombe sur le territoire.
let communeKeys = null;
function loadCommuneKeys() {
    if (communeKeys) return communeKeys;
    communeKeys = new Set();
    try {
        const source = require('fs').readFileSync(require('path').join(__dirname, '..', 'commune-geo.js'), 'utf8');
        for (const match of source.matchAll(/"(\d{2,3})\|([a-z0-9 ]+)"\s*:/g)) communeKeys.add(`${match[1]}|${match[2]}`);
    } catch (_) { /* territoire seul */ }
    return communeKeys;
}
const foldName = (value) => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/\u0153/g, 'oe').replace(/\u00e6/g, 'ae').replace(/[^a-z0-9]+/g, ' ').trim();
// Une commune n'est publiée que si le texte EST exactement un nom de commune du jeu officiel (parenthèses mises à part) : le repère de carte reste le
// centre de la commune. Une adresse, une rue ou un texte libre ne correspond à aucune commune et n'est jamais renvoyé.
function publicCommune(value) {
    const raw = String(value || '').trim();
    if (!raw || raw.length > 80) return null;
    const name = raw.replace(/\s*\([^)]*\)\s*/g, ' ').trim();
    const folded = foldName(name);
    if (!folded || /\d/.test(name)) return null;
    const keys = loadCommuneKeys();
    let code = (raw.match(/\b(97\d)\b/) || [])[1] || null;
    if (!code) {
        const candidates = [...keys].filter((k) => k.endsWith(`|${folded}`));
        if (candidates.length !== 1) return null;
        code = candidates[0].split('|')[0];
    } else if (!keys.has(`${code}|${folded}`)) {
        return null;
    }
    return /^97\d$/.test(code) ? `${name} (${code})` : name;
}
function publicLocation(value) {
    const commune = publicCommune(value);
    if (commune) return commune;
    // Texte libre : ni rue ni commune, seulement un territoire reconnu sans ambiguïté.
    const text = String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const territories = [['guadeloupe', 'Guadeloupe (971)'], ['martinique', 'Martinique (972)'],
        ['guyane', 'Guyane (973)'], ['reunion', 'La Réunion (974)'], ['mayotte', 'Mayotte (976)'],
        ['saint-martin', 'Saint-Martin (978)'], ['saint-barthelemy', 'Saint-Barthélemy (977)']];
    const matches = territories.filter(([key]) => new RegExp(`(^|[^a-z])${key}([^a-z]|$)`).test(text));
    return matches.length === 1 ? matches[0][1] : null;
}
// Visiteur : un extrait suffit à la recherche et aux cartes ; le texte complet est réservé à la fiche (compte requis).
const EXCERPT_LENGTH = 120;
function excerpt(value) {
    const text = String(value || '').replace(/\s+/g, ' ').trim();
    if (text.length <= EXCERPT_LENGTH) return text;
    const cut = text.slice(0, EXCERPT_LENGTH);
    return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), 60)).trim()}…`;
}
function project(row, profile) {
    const first = (profile?.first_name || '').trim();
    const initial = (profile?.last_name || '').replace(/[^a-zA-Z]/g, '').charAt(0).toUpperCase();
    const average = Number(profile?.average_rating);
    return {
        id: row.id, category: row.category, taxonomy_id: row.taxonomy_id,
        taxonomy_node_code: row.taxonomy_node_code || null,
        title: row.title, description: excerpt(row.description), budget: row.budget,
        location: publicLocation(row.location), urgency: row.urgency, created_at: row.created_at,
        // Null until migration 37 adds the columns; the card omits the line either way.
        date_mode: row.date_mode ?? null, scheduled_at: row.scheduled_at ?? null,
        price_mode: row.price_mode ?? null, budget_max: row.budget_max ?? null,
        requester: { display_name: first ? first + (initial ? `.${initial}` : '') : 'Lyanneur',
            avatar_url: profile?.avatar_url || null,
            // Aggregate public reputation only: no identifier, no contact, no raw KYC flag.
            is_verified: profile?.is_verified === true,
            is_pro_verified: profile?.is_pro_verified === true,
            average_rating: Number.isFinite(average) && average > 0 ? average : null,
            reviews_count: Number(profile?.reviews_count) || 0 }
    };
}
function createPublicRequestsHandler(db, configured = true) {
    let requestSelect = SELECT_V2;
    let profileSelect = PROFILE_SELECT_V2;
    return async (req, res) => {
        res.set('Cache-Control', 'no-store');
        const offset = req.query.offset === undefined ? 0 : Number(req.query.offset);
        if (!Number.isSafeInteger(offset) || offset < 0 || Object.keys(req.query).some(k => k !== 'offset')) {
            return res.status(400).json({ error: 'Paramètres de recherche invalides.' });
        }
        if (!configured) return res.status(503).json({ error: 'Recherche temporairement indisponible.' });
        try {
            const readRequests = (select, moderated) => {
                let query = db.from('requests').select(select)
                    .eq('visibility', 'PUBLIC').eq('status', 'OPEN').eq('safety_status', 'SAFE')
                    .is('target_user_id', null).in('classification_status', ['CLASSIFIED', 'UNCLASSIFIED']);
                if (moderated) query = query.eq('public_moderation_status', 'approved');
                return query.order('created_at', { ascending: false }).order('id').range(offset, offset + PAGE_SIZE);
            };
            let moderated = true;
            let { data, error } = await readRequests(requestSelect, moderated);
            if (error && /public_moderation_status/i.test(error.message || '')) {
                moderated = false;
                ({ data, error } = await readRequests(requestSelect, moderated));
            }
            if (error && requestSelect !== SELECT) {
                requestSelect = SELECT;
                ({ data, error } = await readRequests(requestSelect, moderated));
                if (error && /public_moderation_status/i.test(error.message || '')) {
                    moderated = false;
                    ({ data, error } = await readRequests(requestSelect, moderated));
                }
            }
            if (error || !Array.isArray(data)) throw new Error('request_read_failed');
            let hidden = new Set();
            if (typeof db.rpc === 'function') {
                const recipe = await db.rpc('lyann_recipe_account_ids');
                if (recipe.error) throw new Error('recipe_filter_failed');
                hidden = new Set((recipe.data || []).map((row) => (row && row.id) || row).filter(Boolean));
            }
            const rows = data.slice(0, PAGE_SIZE).filter((row) => eligible(row) && !hidden.has(row.requester_id));
            const ids = [...new Set(rows.map(r => r.requester_id).filter(Boolean))];
            const profiles = new Map();
            if (ids.length) {
                const readProfiles = select => db.from('public_profiles').select(select).in('id', ids);
                let result = await readProfiles(profileSelect);
                if (result.error && profileSelect !== PROFILE_SELECT) {
                    profileSelect = PROFILE_SELECT;
                    result = await readProfiles(profileSelect);
                }
                if (result.error || !Array.isArray(result.data)) throw new Error('profile_read_failed');
                result.data.forEach(p => profiles.set(p.id, p));
            }
            return res.json({ requests: rows.map(r => project(r, profiles.get(r.requester_id))),
                nextOffset: data.length > PAGE_SIZE ? offset + PAGE_SIZE : null });
        } catch (_) {
            // Do not serialize database errors, SQL, credentials, or row contents.
            return res.status(503).json({ error: 'Recherche temporairement indisponible.' });
        }
    };
}
module.exports = { createPublicRequestsHandler, publicLocation, excerpt, EXCERPT_LENGTH };
