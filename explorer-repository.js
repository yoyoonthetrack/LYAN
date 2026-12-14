(function () {
    'use strict';
    const TTL_MS = 30000;
    const PAGE_SIZE = 500;
    const client = () => window.LYANN_API_CLIENT || window.apiClient;
    const normalize = value => window.LyanAI.normalizeText(String(value || ''));

    // Range through the complete public result set: never silently truncate at the API row cap.
    async function readAll(table, configure = q => q, columns = '*') {
        if (!client()?.supabase) throw new Error('Supabase unavailable');
        const rows = [];
        for (let start = 0; ; start += PAGE_SIZE) {
            const { data, error } = await configure(client().supabase.from(table).select(columns))
                .order('id').range(start, start + PAGE_SIZE - 1);
            if (error) throw error;
            rows.push(...(data || []));
            if (!data || data.length < PAGE_SIZE) return rows;
        }
    }

    function cached(key, loader, force) {
        const cache = window.LYANN_DATA_CACHE;
        // Auth identity belongs in the cache key, even for public discovery.
        const identity = window.LYANN_AUTH_STATE?.getSnapshot?.().userId || 'anonymous';
        const cacheId = `${identity}:${key}`;
        if (force) cache?.invalidate('explorer', cacheId);
        return cache ? cache.dedupe('explorer', cacheId, loader, TTL_MS) : loader();
    }

    async function taxonomy(force = false) {
        if (force && window.LyanAI) window.LyanAI.cachedTaxonomy = null;
        return window.LyanAI.fetchTaxonomyFromDB({ strict: true });
    }

    function mapProfile(p, services = []) {
        return { ...p, services, name: window.formatPublicName(p, null, 'Lyanneur'),
            avatar: window.getLyannAvatarUrl(p.avatar_url), source: 'SUPABASE' };
    }

    // 3.2C-2 : un visiteur lit la liste avec des colonnes publiques explicites (ni biographie, ni champ réservé aux membres). La fiche détaillée,
    // elle, demande un compte (visitor-gate). Les membres gardent la projection complète.
    const PUBLIC_LIST_COLUMNS = 'id,first_name,last_name,avatar_url,territory,city,is_pro,professional_status,created_at,is_verified,is_pro_verified,average_rating,reviews_count,legal_status';
    const isMember = () => Boolean(window.LYANN_AUTH_STATE?.getSnapshot?.().userId);

    async function load(options = {}) {
        return cached('profiles', async () => {
            const [profiles, serviceRows] = await Promise.all([
                readAll('public_profiles', q => q, isMember() ? '*' : PUBLIC_LIST_COLUMNS), readAll('services')
            ]);
            const api = client();
            if (api.decoratePlanBadges) await api.decoratePlanBadges(profiles);
            const services = serviceRows
                .filter(s => api.isPublishedService(s))
                .map(s => api.presentService(s));
            const byOwner = new Map();
            for (const service of services) {
                const id = service.owner_id;
                if (!byOwner.has(id)) byOwner.set(id, []);
                byOwner.get(id).push(service);
            }
            return profiles.map(p => mapProfile(p, byOwner.get(p.id) || []));
        }, options.force);
    }

    const AUTHOR_COLUMNS = 'id, first_name, last_name, avatar_url, city, territory';
    // The verified badge and the review aggregate arrive with migration 37. Until it
    // is applied the view rejects those columns, so the enriched projection falls
    // back to the base one: a card without a badge, never a broken results page.
    const AUTHOR_COLUMNS_WITH_REPUTATION = `${AUTHOR_COLUMNS}, is_verified, is_pro_verified, average_rating, reviews_count`;
    let authorColumns = AUTHOR_COLUMNS_WITH_REPUTATION;

    async function readAuthors(ids) {
        const read = columns => client().supabase.from('public_profiles').select(columns).in('id', ids);
        let { data, error } = await read(authorColumns);
        if (error && authorColumns !== AUTHOR_COLUMNS) {
            authorColumns = AUTHOR_COLUMNS;
            ({ data, error } = await read(authorColumns));
        }
        if (error) throw error;
        if (client().decoratePlanBadges) await client().decoratePlanBadges(data || []);
        return data || [];
    }

    // A row without the column (database before the moderation migration) keeps the previous behaviour.
    function isPubliclyApproved(row) {
        return !row || row.public_moderation_status == null || row.public_moderation_status === 'approved';
    }

    async function loadRequests(options = {}) {
        // Resolve identity before choosing the cache namespace and data boundary.
        await window.LYANN_AUTH_STATE?.ready?.();
        return cached('requests', async () => {
            if (!window.LYANN_AUTH_STATE?.getSnapshot?.().userId) {
                const rows = [];
                let offset = 0;
                do {
                    const response = await (window.lyannBackendFetch || fetch)(`/v1/explorer/requests?offset=${offset}`);
                    if (!response.ok) throw new Error('Public request discovery unavailable');
                    const result = await response.json();
                    if (!Array.isArray(result.requests)) throw new Error('Invalid public discovery response');
                    rows.push(...result.requests.map(r => ({ ...r, status: 'OPEN', profiles: r.requester })));
                    const next = result.nextOffset;
                    if (next !== null && (!Number.isSafeInteger(next) || next <= offset)) throw new Error('Invalid public discovery pagination');
                    offset = next;
                } while (offset !== null);
                if (client()?.decoratePlanBadges) await client().decoratePlanBadges(rows.map(r => r.profiles).filter(Boolean));
                return rows;
            }
            // RLS lets an author read their own announcement while it awaits moderation. Everyone else still
            // sees approved rows only. The author sees theirs at once, with a Vérification mark on the card.
            const userId = window.LYANN_AUTH_STATE?.getSnapshot?.().userId || '';
            const ownPending = row => Boolean(userId) && row.requester_id === userId && row.public_moderation_status === 'pending';
            const requests = (await readAll('requests', q => q.eq('visibility', 'PUBLIC').eq('status', 'OPEN').eq('safety_status', 'SAFE').is('target_user_id', null).in('classification_status', ['CLASSIFIED', 'UNCLASSIFIED'])))
                .filter(row => isPubliclyApproved(row) || ownPending(row));
            const ids = [...new Set(requests.map(r => r.requester_id).filter(Boolean))];
            const profiles = new Map();
            for (let offset = 0; offset < ids.length; offset += 100) {
                (await readAuthors(ids.slice(offset, offset + 100))).forEach(p => profiles.set(p.id, p));
            }
            return requests.map(r => ({ ...r, profiles: profiles.get(r.requester_id) || null }))
                .sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
        }, options.force);
    }

    // Legacy services store a category/title rather than a taxonomy UUID. Match them
    // against the SAME database labels/synonyms used by Requests; do not persist guesses.
    function matchesTaxonomy(record, leaf, specific = false) {
        if (record.taxonomy_id) return record.taxonomy_id === leaf.id;
        const category = normalize(record.category);
        const title = normalize(record.title);
        if (!specific && category && category !== 'general') {
            if (category === normalize(leaf.category)) return true;
        }
        const terms = [specific ? '' : leaf.category, leaf.subcategory, ...(leaf.synonyms || [])].map(normalize).filter(Boolean);
        const hasPhrase = (text, phrase) => {
            const h = ` ${text} `;
            const p = ` ${phrase} `;
            return phrase && h.includes(p);
        };
        if (terms.some(term => hasPhrase(title, term) || (title.length >= 4 && hasPhrase(term, title)))) return true;
        if (specific) return false;
        const generic = new Set(['entretien','reparation','depannage','service','services','aide','cours','travaux','general']);
        return normalize(leaf.category).split(' ').filter(t => t.length >= 4 && !generic.has(t))
            .some(t => hasPhrase(title, t) || hasPhrase(category, t));
    }

    function discover(records, leaves, filters, mode) {
        const query = normalize(filters.query);
        const terms = query.split(' ').filter(term => term.length >= 3);
        const selectedLeaves = leaves.filter(t => (!filters.category || t.category === filters.category) && (!filters.service || t.id === filters.service));
        const areaTerms = normalize(filters.area).split(' ').filter(Boolean);
        // Lyanneurs: when nothing narrows the territory, the reader's own territory comes first, otherwise the territory
        // with the most Lyanneurs. Guadeloupe and Martinique profiles are grouped, never interleaved alphabetically.
        const territoryKey = value => normalize(String(value || '').replace(/\s*\(\d+\)/g, ''));
        const territoryCounts = new Map();
        if (mode === 'lyanneurs') records.forEach(record => { const key = territoryKey(record.territory); territoryCounts.set(key, (territoryCounts.get(key) || 0) + 1); });
        const viewerTerritory = territoryKey(filters.viewerTerritory);
        const territoryRank = record => {
            const key = territoryKey(record.territory);
            return viewerTerritory && key === viewerTerritory ? -Infinity : -(territoryCounts.get(key) || 0);
        };
        return records.filter(record => {
            const services = mode === 'annonces' ? [record] : record.services;
            const related = leaves.filter(t => services.some(s => matchesTaxonomy(s, t)));
            if ((filters.category || filters.service) && !services.some(s => selectedLeaves.some(t => matchesTaxonomy(s, t, !!filters.service)))) return false;
            const text = normalize([record.name, record.first_name, record.last_name, record.profiles?.first_name, record.profiles?.last_name, record.title, record.description, record.bio,
                ...services.flatMap(s => [s.title, s.description, s.category]),
                ...related.flatMap(t => [t.category, t.subcategory, ...(t.synonyms || [])])].filter(Boolean).join(' '));
            if (terms.length && !terms.every(term => ` ${text} `.includes(` ${term} `))) return false;
            const location = normalize(mode === 'annonces' ? record.location : [record.city, record.territory].filter(Boolean).join(' '));
            // Saved territory labels and Request locations can put the same
            // department code before or after the name (971 / Guadeloupe).
            if (mode === 'annonces' && !areaTerms.every(term => location.includes(term))) return false;
            if (mode === 'lyanneurs') {
                const offered = record.services || [];
                if (!offered.some((service) => service && (service.title || service.name))) return false;
                const clean = value => normalize(String(value || '').replace(/\s*\(\d+\)/g, ''));
                if (filters.territory && clean(record.territory) !== clean(filters.territory)) return false;
                if (filters.commune && clean(record.city) !== clean(filters.commune)) return false;
            }
            if (mode === 'annonces') {
                if (record.status !== 'OPEN') return false;
                // The delay filter compares resolved date modes, the same value the
                // card displays, rather than the legacy free-text urgency field.
                if (filters.urgency && window.LYANN_ANNONCE_FORMAT?.dateMode(record) !== filters.urgency) return false;
                if (filters.budget !== '' && (record.budget == null || Number(record.budget) > Number(filters.budget))) return false;
            }
            return true;
        }).map(record => {
            if (mode === 'annonces') return record;
            // Keep all real services, placing the ones explaining this result first.
            const score = service => {
                const taxonomyMatch = (filters.category || filters.service) && selectedLeaves.some(t => matchesTaxonomy(service, t, !!filters.service));
                const textMatch = terms.length && terms.every(t => normalize(service.title).includes(t));
                return Number(Boolean(taxonomyMatch)) * 2 + Number(Boolean(textMatch));
            };
            return { ...record, services: [...record.services].sort((a,b) => score(b) - score(a)) };
        }).sort((a, b) => {
            if (mode === 'annonces') return new Date(b.created_at) - new Date(a.created_at);
            // A published service title match comes before a biography-only match.
            const score = p => terms.length && p.services.some(s => terms.every(t => normalize(s.title).includes(t))) ? 1 : 0;
            const rankA = territoryRank(a), rankB = territoryRank(b);
            return score(b) - score(a) || (rankA === rankB ? 0 : rankA < rankB ? -1 : 1) || territoryKey(a.territory).localeCompare(territoryKey(b.territory), 'fr') || a.name.localeCompare(b.name, 'fr');
        });
    }

    function invalidate() { window.LYANN_DATA_CACHE?.invalidate('explorer'); }
    window.addEventListener('lyann_request_created', invalidate);
    window.LYANN_EXPLORER_REPOSITORY = { load, loadRequests, isPubliclyApproved, taxonomy, discover, invalidate, mapProfile };
})();
