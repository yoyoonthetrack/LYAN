(() => {
    'use strict';
    function init() {
        const root = document.getElementById('explorer');
        if (!root) return;
        const $ = id => document.getElementById(id);
        function ensureExplorerFab(host, mode) {
            if (!host) return;
            let fab = document.getElementById('explorerFab');
            if (!fab) {
                fab = document.createElement('button');
                fab.type = 'button';
                fab.id = 'explorerFab';
                fab.className = 'explorer-fab';
                fab.innerHTML = '<i class="ph ph-plus" aria-hidden="true"></i><span></span>';
                host.appendChild(fab);
                let lastY = 0;
                window.addEventListener('scroll', () => {
                    const y = window.scrollY || document.documentElement.scrollTop || 0;
                    const compact = y > 64 && y >= lastY;
                    lastY = y;
                    fab.classList.toggle('is-compact', compact);
                }, { passive: true });
                fab.addEventListener('click', (event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    if (host.dataset.mode === 'annonces') {
                        const publish = host.querySelector('.explorer-results-heading .explorer-publish');
                        if (publish) {
                            window.openLyannWizard?.(document.getElementById('explorerSearchInput')?.value || '');
                            return;
                        }
                        window.LYANN_ROUTER?.go?.('publish');
                        return;
                    }
                    if (window.LYANN_AUTH_STATE && typeof window.LYANN_AUTH_STATE.isAuthenticated === 'function' && !window.LYANN_AUTH_STATE.isAuthenticated()) {
                        document.querySelector('.open-login-trigger')?.click();
                        return;
                    }
                    if (typeof window.openCompleteProfileModal === 'function') window.openCompleteProfileModal('skills');
                });
            }
            const annonces = mode === 'annonces';
            const label = annonces ? 'Poster un besoin' : 'Proposer mes talents';
            const text = fab.querySelector('span');
            if (text) text.textContent = label;
            fab.setAttribute('aria-label', label);
        }
        const repo = window.LYANN_EXPLORER_REPOSITORY;
        const escape = value => window.escapeHtmlAttr(String(value ?? ''));
        const params = new URLSearchParams(location.search);
        const V2 = () => window.LYANN_MARKETPLACE_TAXONOMY;
        const cleanGroups = value => String(value || '').split(',').map(g => g.trim()).filter(g => /^[a-z0-9_]+$/.test(g)).join(',');
        /** Référentiel V2 chargé en lecture ; null tant qu'il n'est pas disponible (lignes historiques : pont minimal). */
        let v2Index = null;
        // Recherche non comprise localement (faute, verbe) : relue une fois par le serveur, le résultat (ou null) reste en mémoire.
        const serverQueryMatches = new Map();
        function serverQueryMatch(query) {
            const key = String(query || '').trim().toLowerCase();
            if (serverQueryMatches.has(key)) return serverQueryMatches.get(key);
            if (!key || key.length < 3 || !window.LyanAI?.searchTaxonomyNodes || !V2()?.resolveFreeText) return null;
            serverQueryMatches.set(key, null);
            const requestedMode = mode;
            const epoch = window.__lyannNavEpoch || 0;
            const generation = resultsGeneration;
            V2().resolveFreeText(key, async (q) => {
                const found = await window.LyanAI.searchTaxonomyNodes(q);
                if (!found) throw new Error('taxonomy search unavailable');
                return found.hits;
            }).then((plan) => {
                const match = V2().matchFromFreeText(v2Index, plan, key);
                if (!match) return;
                serverQueryMatches.set(key, match);
                if (!resultsPaintAllowed(epoch, requestedMode, generation)) return;
                if (String(filters.query || '').trim().toLowerCase() === key) render();
            }).catch(() => serverQueryMatches.delete(key));
            return null;
        }
        let mode = params.get('mode') === 'annonces' ? 'annonces' : 'lyanneurs';
        let filters = { query: params.get('query') || params.get('searchInput') || '',
            category: params.get('category') || '', service: params.get('service') || '',
            area: params.get('area') ?? params.get('citySelect') ?? params.get('locationSelect') ?? '',
            territory: params.get('territory') || '', commune: params.get('commune') || '', urgency: params.get('urgency') || '', budget: params.get('budget') || '',
            // Référentiel V2 : family = code de famille, groups = groupes (liste), job = code de métier, specialty = code de spécialité.
            family: V2().normalizeFamilyParam(params.get('family')), groups: cleanGroups(params.get('groups')), job: params.get('job') || '', specialty: params.get('specialty') || '' };
        const explicitFilter = ['query','searchInput','category','service','area','citySelect','locationSelect','territory','commune','urgency','budget','family','groups','job','specialty'].some(key => params.has(key));
        if (!explicitFilter) {
            try {
                const saved = JSON.parse(sessionStorage.getItem('lyann-explorer-filters:' + mode) || 'null');
                if (saved && typeof saved === 'object') {
                    filters = {
                        query: saved.query || '', category: saved.category || '', service: saved.service || '',
                        area: saved.area || '', territory: saved.territory || '', commune: saved.commune || '',
                        urgency: saved.urgency || '', budget: saved.budget || '', family: V2().normalizeFamilyParam(saved.family),
                        groups: cleanGroups(saved.groups), job: saved.job || '', specialty: saved.specialty || ''
                    };
                }
            } catch (_) {}
        }
        // "Liste / Carte" only exists for annonces; the same filters feed both.
        let view = params.get('view') === 'map' ? 'map' : 'list';
        let needsMap = null;
        let revealMap = view === 'map';
        let leaves = [], records = [], revision = 0, savedArea = '', viewerTerritory = '';
        let catalogReady = false;
        const remembered = { annonces: null, lyanneurs: null };
        const modeTokens = { annonces: 0, lyanneurs: 0 };
        // Bumped on every search and every mode switch. A response may update
        // its own cache, but it may paint only when this generation is still current.
        let resultsGeneration = 0;
        let paintedEpoch = 0;
        let listScrollY = 0;
        let lastSearchArea = filters.area;
        /** @type {string[]|null} null = toutes les familles visuelles */
        let mapFamilyFilter = null;
        let mapPinStyle = '';
        let mapCategorySheetOpen = false;
        // The delay filter offers the same date modes the cards display, so a chosen
        // option always matches what a reader sees on the results.
        const dateModeLabel = value => window.LYANN_ANNONCE_FORMAT?.dateModeLabel(value) || value;
        const name = profile => window.formatPublicName(profile || {}, null, 'Lyanneur');
        const avatar = profile => escape(window.getLyannAvatarUrl(profile?.avatar_url));
        const currentUserId = () => window.LYANN_AUTH_STATE?.getSnapshot?.().userId || window.LYANN_API_CLIENT?.getCurrentUserId?.();
        function favorite(type, id) {
            return `<button type="button" class="lyann-favorite-btn btn-fav-toggle" data-favorite-type="${type}" data-favorite-id="${escape(id)}" data-fav-type="${type}" data-fav-id="${escape(id)}" data-surface="search-explorer" aria-label="Ajouter aux favoris"><i class="ph ph-bookmark-simple" aria-hidden="true"></i></button>`;
        }
        // The avatar and name zone opens the canonical public profile. A heading must
        // stay a real heading, so the whole zone is covered by one overlay control
        // instead of wrapping the markup. The anonymous discovery contract withholds
        // the author identifier, so no affordance is rendered without one.
        function profileZoneTrigger(memberId, label) {
            if (memberId) return `<button type="button" class="explorer-person-overlay" data-action="profile" data-id="${escape(memberId)}" aria-label="Voir le profil de ${escape(label)}"></button>`;
            if (currentUserId()) return '';
            return `<button type="button" class="explorer-person-overlay" data-action="profile" aria-label="Se connecter pour voir le profil de ${escape(label)}"></button>`;
        }
        const format = () => window.LYANN_ANNONCE_FORMAT;
        // One fact per line, each icon decorative and each line labelled for
        // screen readers. A missing fact drops its line instead of showing a filler.
        function factLine(icon, label, text, hint, extraClass = '') {
            if (!text) return '';
            const cls = extraClass ? ` class="explorer-annonce-fact ${extraClass}"` : ' class="explorer-annonce-fact"';
            return `<li${cls}${hint ? ` title="${escape(hint)}"` : ''}><span class="explorer-fact-icon" aria-hidden="true">${icon}</span><span class="sr-only">${escape(label)} : </span><span class="explorer-fact-text">${escape(text)}</span></li>`;
        }
        function annonceFact(phIcon, label, text, hint, extraClass = '') {
            if (!text) return '';
            const cls = extraClass ? ` class="explorer-annonce-fact ${extraClass}"` : ' class="explorer-annonce-fact"';
            return `<li${cls}${hint ? ` title="${escape(hint)}"` : ''}><i class="ph ${phIcon} explorer-fact-icon" aria-hidden="true"></i><span class="sr-only">${escape(label)} : </span><span class="explorer-fact-text">${escape(text)}</span></li>`;
        }
        // Annonce locations are municipality-level, so the distance is an
        // approximation between commune centres and is only shown when the viewer's
        // own commune or an opted-in precise position is known.
        function placeText(r) {
            const place = String(r.location || '').replace(/\s*\([^)]*\)\s*/g, '').trim();
            const distance = window.LYANN_GEO?.describeDistanceTo?.(r.location) || null;
            return [place || 'Lieu non précisé', distance].filter(Boolean).join(' · ');
        }
        function typePill(kind) {
            const label = kind === 'annonce' ? 'Annonce' : 'Profil';
            return `<span class="explorer-type-pill is-${kind}">${label}</span>`;
        }
        function annonceMedia(r) {
            const profile = r.profiles || {};
            const raw = profile.avatar_url || profile.avatar || '';
            const url = typeof raw === 'string' && /^https?:\/\//i.test(raw) ? raw : 'default-avatar.svg';
            return `<img class="explorer-annonce-photo" src="${escape(url)}" alt="" loading="lazy" onerror="this.onerror=null;this.src='default-avatar.svg'">`;
        }
        function annonceCategory(r) {
            const precise = V2()?.categoryLabel?.(r, v2Ctx()) || '';
            const line = format()?.categoryLine(r, leaves) || '';
            const readable = precise || (line && !/^g[ée]n[ée]ral$/i.test(String(line).trim()) ? line : '');
            if (readable) return readable;
            const family = r._v2Family || (v2Index ? V2()?.familyOf?.(r, v2Ctx()) : '');
            return V2()?.familyMeta?.(family)?.short || '';
        }
        function cardPriceText(record) {
            const label = format()?.priceLabel(record) || '';
            if (label === 'Les Lyanneurs me proposent leurs prix') return 'Prix sur proposition';
            return label;
        }
        function requestCard(r, showType = false) {
            const own = Boolean(currentUserId()) && r.requester_id === currentUserId();
            const verifying = own && r.public_moderation_status === 'pending';
            const authorName = name(r.profiles);
            const taxonomy = annonceCategory(r);
            const age = format()?.relativeAge(r.created_at);
            const badge = format()?.verifiedLabel(r.profiles);
            const rating = format()?.ratingLabel(r.profiles);
            const distanceKnown = Boolean(window.LYANN_GEO?.referencePoint?.());
            const title = String(r.title || '').replace(/\s+/g, ' ').trim();
            const description = String(r.description || '').replace(/\s+/g, ' ').trim();
            // Première ligne pleine largeur : petite photo, identité (nom, réputation, ancienneté) et catégorie en pastille compacte
            // (largeur plafonnée, « … » si elle est longue : elle n'élargit jamais la carte). Titre, description et infos pratiques
            // occupent ensuite toute la largeur de la carte, sans retrait dû à la photo.
            return `<article class="explorer-card explorer-annonce explorer-annonce-compact" data-request-id="${escape(r.id)}">
                <div class="explorer-annonce-top">
                    <div class="explorer-person explorer-person-zone explorer-annonce-author">${profileZoneTrigger(r.requester_id || r.profiles?.id, authorName)}
                        <span class="explorer-annonce-media">${annonceMedia(r)}</span>
                        <span class="explorer-annonce-identity">
                            <span class="explorer-person-name">${escape(authorName)}</span>
                            <span class="explorer-annonce-byline">${own ? '<span class="explorer-annonce-own">Votre annonce</span>' : ''}${verifying ? '<span class="explorer-annonce-verify">Vérification</span>' : ''}${age ? `<span class="explorer-annonce-age">${escape(age)}</span>` : ''}${badge ? `<span class="explorer-person-badge"><i class="ph-fill ph-seal-check" aria-hidden="true"></i>${escape(badge)}</span>` : ''}${rating ? `<span class="explorer-person-rating"><i class="ph-fill ph-star" aria-hidden="true"></i><span class="sr-only">Note : </span>${escape(rating)}</span>` : ''}</span>
                        </span>
                    </div>
                    <div class="explorer-annonce-labels">
                        ${showType ? typePill('annonce') : ''}
                        ${taxonomy ? `<span class="explorer-annonce-taxonomy" title="${escape(taxonomy)}">${escape(taxonomy)}</span>` : ''}
                    </div>
                    ${favorite('REQUEST', r.id)}
                </div>
                <div class="explorer-annonce-main">
                    <h2 class="explorer-annonce-title">${escape(title)}</h2>
                    ${description ? `<p class="explorer-annonce-excerpt">${escape(description)}</p>` : ''}
                    <ul class="explorer-annonce-facts">
                        ${annonceFact('ph-map-pin', 'Lieu', placeText(r), distanceKnown ? 'Distance approximative entre communes' : '', 'explorer-fact-location')}
                        ${annonceFact('ph-currency-eur', 'Prix', cardPriceText(r), '', 'explorer-fact-price')}
                        ${annonceFact('ph-calendar-blank', 'Date', format()?.dateLabel(r), '', 'explorer-fact-date')}
                    </ul>
                </div>
                <div class="explorer-card-actions explorer-annonce-actions">${!own && r.status === 'OPEN' ? `<button class="btn btn-primary explorer-btn-lyanner" data-action="help" data-id="${escape(r.id)}"><i class="ph ph-handshake" aria-hidden="true"></i> Lyanner</button>` : ''}<button class="btn ${!own && r.status === 'OPEN' ? 'btn-outline' : 'btn-primary'}" data-action="detail" data-id="${escape(r.id)}">Voir l'annonce</button></div>
            </article>`;
        }
        function formatDisplayName(p) {
            if (!p) return 'Lyanneur';
            if (typeof window.formatPublicName === 'function') {
                return window.formatPublicName(p, null, 'Lyanneur');
            }
            const first = window.capitalizeLyannName ? window.capitalizeLyannName(p.first_name || '') : String(p.first_name || '').trim();
            const last = p.last_name ? String(p.last_name).trim() : '';
            const initial = last.match(/[A-Za-zÀ-ÿ]/);
            if (first && initial) return `${first} ${initial[0].toUpperCase()}.`;
            if (first) return first;
            return String(p.name || 'Lyanneur').trim();
        }

        function getSeedProfileMetadata(p) {
            const catalog = window.LYANN_MAISON_CATALOG || [];
            if (p && catalog.length) {
                const match = catalog.find(m => 
                    (p.first_name && m.first_name.toLowerCase() === p.first_name.toLowerCase() && p.last_name && m.last_name.toLowerCase() === p.last_name.toLowerCase()) ||
                    (p.name && m.first_name && p.name.toLowerCase().includes(m.first_name.toLowerCase()) && m.last_name && p.name.toLowerCase().includes(m.last_name.substring(0, 1).toLowerCase()))
                );
                if (match) return match;
            }
            return null;
        }

        function formatRadiusText(p) {
            const seed = getSeedProfileMetadata(p);
            const raw = seed?.intervention_radius_km ?? p.intervention_radius_km ?? p.radius ?? p.intervention_radius;
            if (raw === null || raw === undefined) return "Se déplace jusqu'à 20 km";
            const str = String(raw).toLowerCase();
            if (str.includes('toute') || str.includes('territoire') || str.includes('île') || str.includes('ile') || Number(raw) >= 50) {
                return "Se déplace dans toute l'île";
            }
            const num = parseInt(str.replace(/\D/g, ''), 10);
            if (!isNaN(num) && num > 0) {
                return `Se déplace jusqu'à ${num} km`;
            }
            return `Se déplace jusqu'à 20 km`;
        }

        function formatBioQuote(p, skillsText) {
            const seed = getSeedProfileMetadata(p);
            let bio = (seed?.bio || p.bio || p.short_bio || p.headline || '').trim();
            if (bio) {
                bio = bio.replace(/^["«“'\s]+|["»”'\s]+$/g, '');
            } else {
                const city = p.city || 'Guadeloupe';
                const skillsSnippet = skillsText ? skillsText.split(' · ').slice(0, 2).join(' & ') : 'services de proximité';
                bio = `Disponible sur ${city} et aux alentours pour vos besoins en ${skillsSnippet}.`;
            }
            return `« ${bio} »`;
        }

        function formatStatsLine(p) {
            const seed = getSeedProfileMetadata(p);
            const ratingNum = Number(seed?.rating ?? p.rating ?? p.average_rating ?? p.avg_rating);
            const reviewsCount = Number(seed?.reviews_count ?? p.reviews_count ?? p.reviewsCount ?? 0);
            const speed = seed?.response_speed || p.response_speed || p.response_rate_text || '';
            const parts = [];
            if (reviewsCount > 0 && ratingNum > 0) {
                parts.push(`⭐ ${ratingNum.toFixed(1).replace('.', ',')}`, `${reviewsCount} avis`);
            } else {
                parts.push('Nouveau sur LYANN');
            }
            if (speed) parts.push(`⚡ ${speed}`);
            return parts.join(' · ');
        }

        // Compact row: photo, public name, main skill, rating only when it is real, approximate zone, favourite and chevron.
        function profileCard(p, showType = false) {
            const displayName = formatDisplayName(p);
            const place = (window.formatProfileLocation
                ? window.formatProfileLocation(p.city, p.territory)
                : ([p.city, p.territory].filter(Boolean).join(' · ') || ''))
                // Some profiles store the territory in lower case ("martinique"): show it as a proper name.
                .replace(/( · )(\p{Ll})/u, (_, sep, first) => sep + first.toUpperCase());
            const rawSkills = Array.isArray(p.skills) && p.skills.length ? p.skills : (Array.isArray(p.intervention_zone) && p.intervention_zone.length ? p.intervention_zone : (p.services || []).map(s => s.title || s.name).filter(Boolean));
            const matchedService = taxonomyActive() && V2()
                ? (p.services || []).find(service => V2().rowMatches(service, taxonomyFilter(), v2Ctx()))
                : null;
            const primarySkill = (matchedService && (matchedService.title || matchedService.name)) || rawSkills[0] || '';
            const seed = getSeedProfileMetadata(p);
            const ratingLabel = format()?.ratingLabel({
                ...p,
                average_rating: seed?.rating ?? p.average_rating ?? p.rating ?? p.avg_rating,
                reviews_count: seed?.reviews_count ?? p.reviews_count ?? p.reviewsCount
            });
            return `<article class="explorer-card explorer-profile-card explorer-profile-row" data-member-id="${escape(p.id)}">
                ${showType ? typePill('profile') : ''}
                ${profileZoneTrigger(p.id, displayName)}
                <img class="explorer-profile-avatar" src="${avatar(p)}" alt="" loading="lazy" onerror="window.handleAvatarError(this)">
                <div class="explorer-profile-main">
                    <h2 class="explorer-profile-name">${escape(displayName)}</h2>
                    ${primarySkill ? `<p class="explorer-profile-primary-skill">${escape(primarySkill)}</p>` : ''}
                    <p class="explorer-profile-meta">${ratingLabel ? `<span class="explorer-profile-rating"><i class="ph-fill ph-star" aria-hidden="true"></i><span class="sr-only">Note : </span>${escape(ratingLabel)}</span>` : ''}${place ? `<span class="explorer-profile-place"><i class="ph ph-map-pin" aria-hidden="true"></i><span>${escape(place)}</span></span>` : ''}</p>
                </div>
                ${favorite('PROFILE', p.id)}
                <i class="ph ph-caret-right explorer-row-chevron" aria-hidden="true"></i>
            </article>`;
        }
        const territories = () => Object.keys(window.LYANN_TERRITORY_DATASET || {});
        function inferGeography(value, territoryHint = '') {
            const clean = v => window.LyanAI.normalizeText(String(v || '').replace(/\s*\(\d+\)/g, ''));
            const territory = territories().find(t => clean(t) === clean(territoryHint || value));
            const matches = (territory ? [territory] : territories()).flatMap(t => Object.values(window.LYANN_TERRITORY_DATASET[t]).flat().filter(c => clean(c) === clean(value)).map(c => ({territory:t, commune:c})));
            return matches.length === 1 ? matches[0] : {territory:territory || '', commune:''};
        }
        function communesFor(territory) {
            const source = territory
                ? Object.values(window.LYANN_TERRITORY_DATASET?.[territory] || {}).flat()
                : territories().flatMap(t => Object.values(window.LYANN_TERRITORY_DATASET?.[t] || {}).flat());
            return [...new Set(source)].sort((a, b) => a.localeCompare(b, 'fr'));
        }
        function syncCommunes(territory, selected = '') {
            const communes = communesFor(territory);
            const known = selected && !communes.includes(selected) ? [...communes, selected] : communes;
            $('explorerCommune').innerHTML = '<option value="">Toutes les communes</option>' + known.map(c => `<option value="${escape(c)}">${escape(c)}</option>`).join('');
            $('explorerCommune').disabled = false;
            $('explorerCommune').value = known.includes(selected) ? selected : '';
        }
        const territoryDrawerLabel = value => {
            const match = String(value || '').match(/^(.*?)\s*\((\d+)\)\s*$/);
            return (match ? match[1] : String(value || '')).trim();
        };
        function paintDrawer(selectId, keepOpen = true) {
            const select = $(selectId);
            const host = document.querySelector(`[data-drawer="${selectId}"]`);
            if (!select || !host) return;
            const current = [...select.options].find(option => option.value === select.value) || select.options[0];
            const groups = new Map();
            for (const option of select.options) {
                const parts = option.textContent.split(' — ');
                const group = parts.length > 1 ? parts[0] : '';
                const label = parts.length > 1 ? parts.slice(1).join(' — ') : option.textContent;
                if (!groups.has(group)) groups.set(group, []);
                groups.get(group).push({ value: option.value, label, selected: option.value === select.value });
            }
            const wasOpen = keepOpen && host.querySelector('.explorer-drawer-panel') && !host.querySelector('.explorer-drawer-panel').hidden;
            host.innerHTML = `<button type="button" class="explorer-drawer-btn${select.value ? ' is-set' : ''}" aria-expanded="${wasOpen ? 'true' : 'false'}">${escape(current?.textContent || '')}</button><div class="explorer-drawer-panel"${wasOpen ? '' : ' hidden'}>${select.options.length > 9 ? `<input type="search" class="explorer-drawer-search" placeholder="Rechercher dans la liste" aria-label="Rechercher dans la liste" autocomplete="off">` : ''}${[...groups.entries()].map(([group, items]) => `${group ? `<p class="explorer-drawer-group">${escape(group)}</p>` : ''}${items.map(item => `<button type="button" class="explorer-drawer-option${item.selected ? ' is-selected' : ''}" data-value="${escape(item.value)}">${escape(item.label)}</button>`).join('')}`).join('')}</div>`;
        }
        function paintDrawers() {
            ['explorerService', 'explorerTerritory', 'explorerCommune'].forEach(paintDrawer);
        }
        // Changer de territoire retire une commune qui n'en fait pas partie ; choisir une commune sans territoire retrouve son territoire quand il est unique.
        $('explorerTerritory').addEventListener('change', () => {
            const territory = $('explorerTerritory').value;
            const commune = $('explorerCommune').value;
            syncCommunes(territory, territory && commune && !communesFor(territory).includes(commune) ? '' : commune);
        });
        $('explorerCommune').addEventListener('change', () => {
            const commune = $('explorerCommune').value;
            if (!commune || $('explorerTerritory').value) return;
            const geo = inferGeography(commune);
            if (geo.territory) { $('explorerTerritory').value = geo.territory; syncCommunes(geo.territory, commune); }
        });
        function syncUrl() {
            const next = new URLSearchParams();
            next.set('mode', mode);
            if (mode === 'annonces' && view === 'map') next.set('view', 'map');
            Object.entries(filters).forEach(([key, value]) => {
                if (value || key === 'area') next.set(key, value);
            });
            history.replaceState(null, '', `${location.pathname}?${next}`);
            try { sessionStorage.setItem('lyann-explorer-filters:' + mode, JSON.stringify(filters)); } catch (_) {}
        }
        const mapAvailable = () => mode === 'annonces' && view === 'map' && Boolean(window.LYANN_NEEDS_MAP);
        function setSurface(showMap) {
            const host = $('explorerMap');
            if (host) host.hidden = !showMap;
            $('explorerResults').hidden = showMap;
            $('explorerRanking').hidden = showMap;
        }
        function destroyNeedsMap() {
            needsMap?.destroy();
            needsMap = null;
        }
        const mapFamiliesApi = () => window.LYANN_MAP_CATEGORY_FAMILIES;
        function mapFamiliesActive() {
            const api = mapFamiliesApi();
            if (!api || !Array.isArray(mapFamilyFilter) || !mapFamilyFilter.length) return false;
            return mapFamilyFilter.length < api.FAMILIES.length;
        }
        function rowsForMapFamilies(results) {
            const api = mapFamiliesApi();
            if (!api || !mapFamiliesActive()) return results;
            return api.filterRowsByFamilies(results, mapFamilyFilter, leaves);
        }
        function rowsForMapPin(results) {
            const pins = window.LYANN_MAP_PIN_STYLES;
            if (!pins || !mapPinStyle) return results;
            return pins.filterRows(results, mapPinStyle, leaves);
        }
        function closeMapCategorySheet() {
            mapCategorySheetOpen = false;
            document.body.classList.remove('explorer-map-category-sheet-open');
            $('explorerMapCategorySheet')?.close();
        }
        function openMapCategorySheet() {
            if (!window.LYANN_MAP_PIN_STYLES) return;
            mapCategorySheetOpen = true;
            document.body.classList.add('explorer-map-category-sheet-open');
            renderMapCategoryGrid();
            $('explorerMapCategorySheet')?.showModal();
            render({ quiet: true });
        }
        function renderMapCategoryGrid() {
            const pins = window.LYANN_MAP_PIN_STYLES;
            const host = $('explorerMapCategoryGrid');
            if (!pins || !host) return;
            const chip = (id, label, icon, active) => {
                const color = id === 'all' ? '#5C5146' : pins.specFor(id).to;
                return `<button type="button" role="radio" class="explorer-map-category-chip${active ? ' is-active' : ''}" data-pin-style="${escape(id)}" aria-checked="${active ? 'true' : 'false'}" style="--pin-main:${color}"><span class="explorer-map-category-mark" aria-hidden="true">${pins.iconSvg(icon)}</span><span>${escape(label)}</span></button>`;
            };
            host.innerHTML = chip('all', 'Toutes les catégories', 'all', !mapPinStyle)
                + pins.CATALOG.map((id) => {
                    const spec = pins.specFor(id);
                    return chip(id, spec.label, spec.icon, mapPinStyle === id);
                }).join('');
        }
        function onMapCategoryGridClick(event) {
            const button = event.target.closest('[data-pin-style]');
            const pins = window.LYANN_MAP_PIN_STYLES;
            if (!button || !pins) return;
            event.preventDefault();
            event.stopPropagation();
            mapPinStyle = pins.nextStyle(mapPinStyle, button.dataset.pinStyle);
            closeMapCategorySheet();
            render({ quiet: true });
        }
        function clearMapCategoryFilter() {
            mapPinStyle = '';
            closeMapCategorySheet();
            render({ quiet: true });
        }
        function ensureNeedsMap() {
            if (!needsMap) {
                needsMap = window.LYANN_NEEDS_MAP.mount($('explorerMap'), {
                    onOpen: row => window.openLyannDetailModal(row.id, row),
                    onShowList: () => setView('list'),
                    onReset: () => reset(),
                    onCategoriesOpen: () => openMapCategorySheet(),
                    onClearCategoryFilter: () => { mapPinStyle = ''; closeMapCategorySheet(); render({ quiet: true }); }
                });
            }
            return needsMap;
        }
        function applyMapViewLayout() {
            document.body.classList.toggle('explorer-annonces-map-view', mapAvailable());
            root.dataset.explorerView = mode === 'annonces' ? view : 'list';
        }
        function setView(next) {
            const target = next === 'map' && window.LYANN_NEEDS_MAP ? 'map' : 'list';
            if (mode !== 'annonces' || target === view) return;
            if (view === 'list') listScrollY = window.scrollY;
            view = target;
            revealMap = false;
            syncControls();
            syncUrl();
            render({ quiet: true });
            if (view === 'list' && listScrollY) {
                requestAnimationFrame(() => window.scrollTo({ top: listScrollY, behavior: 'auto' }));
            }
        }
        function syncControls() {
            root.dataset.mode = mode;
            const toggle = $('explorerViewToggle');
            if (toggle) {
                toggle.hidden = mode !== 'annonces' || !window.LYANN_NEEDS_MAP;
                toggle.querySelectorAll('button[data-view]').forEach(button => {
                    const active = button.dataset.view === (mapAvailable() ? 'map' : 'list');
                    button.classList.toggle('is-active', active);
                    button.setAttribute('aria-pressed', active ? 'true' : 'false');
                });
            }
            document.body.dataset.explorerMode = mode;
            const title = $('explorerTitle');
            const subtitle = $('explorerSubtitle');
            const copy = mode === 'annonces'
                ? { title: 'Annonces', subtitle: 'Des besoins réels autour de vous', art: 'annonces' }
                : { title: 'Lyanneurs', subtitle: 'Des talents et des pros près de chez vous', art: 'lyanneurs' };
            if (title) title.textContent = copy.title;
            if (subtitle) subtitle.textContent = copy.subtitle;
            const filterTitle = $('explorerFilterTitle');
            const filterSub = $('explorerFilterSub');
            if (filterTitle) filterTitle.textContent = mode === 'annonces' ? 'Filtrer les annonces' : 'Filtrer les Lyanneurs';
            if (filterSub) filterSub.textContent = mode === 'annonces'
                ? 'Affinez le service ou le lieu.'
                : 'Affinez le métier, le territoire ou la commune.';
            root.dataset.universe = copy.art;
            const header = root.querySelector('.lyann-universe-header');
            if (header) header.dataset.universe = copy.art;
            const wide = $('universeArtWide');
            const tall = $('universeArtTall');
            if (wide) wide.src = `assets/universe/${copy.art}-landscape.webp`;
            if (tall) tall.src = `assets/universe/${copy.art}-portrait.webp`;
            document.querySelectorAll('[data-explorer-nav]').forEach(link => {
                link.classList.toggle('active', link.getAttribute('data-explorer-nav') === mode);
            });
            const profileOpen = document.getElementById('publicMemberProfileModal')?.classList.contains('active');
            const messagingOpen = document.body.classList.contains('lyann-messaging-open');
            if (!profileOpen && !messagingOpen && window.LYANN_ROUTER && typeof window.LYANN_ROUTER.syncShellTab === 'function') {
                window.LYANN_ROUTER.syncShellTab(mode === 'annonces' ? 'tab-annonces' : 'tab-lyanneurs');
            } else if (!profileOpen && !messagingOpen) {
                const selectedId = mode === 'annonces' ? 'tab-annonces' : 'tab-lyanneurs';
                document.querySelectorAll('.mobile-bottom-nav .nav-tab').forEach(tab => {
                    const on = tab.id === selectedId;
                    tab.classList.toggle('active', on);
                    tab.setAttribute('aria-selected', on ? 'true' : 'false');
                    if (on) tab.setAttribute('aria-current', 'page');
                    else tab.removeAttribute('aria-current');
                });
            }
            $('explorerPanel').setAttribute('aria-labelledby', 'explorerTitle');
            $('explorerSearchInput').placeholder = mode === 'annonces' ? 'Rechercher une annonce, un besoin…' : 'Rechercher un talent, un service…';
            const publishBtn = root.querySelector('.explorer-results-heading .explorer-publish');
            if (publishBtn) publishBtn.hidden = mode === 'lyanneurs';
            ensureExplorerFab(root, mode);
            root.querySelector('label[for="explorerSearchInput"]').textContent = `Rechercher dans les ${mode}`;
            $('explorerSearchInput').value = filters.query;
            const fold = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
            const tradeFirst = ['plomb', 'electr', 'macon', 'menuis', 'peint', 'clim', 'jardin', 'couvr', 'carrel', 'serrur', 'chauff', 'bricol'];
            const rank = label => {
                const name = fold(label);
                const index = tradeFirst.findIndex(key => name.includes(key));
                return index === -1 ? tradeFirst.length : index;
            };
            const categories = [...new Set(leaves.map(t => t.category))].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b, 'fr'));
            $('explorerCategory').innerHTML = '<option value="">Toutes les catégories</option>' + categories.map(c => `<option value="${escape(c)}">${escape(c)}</option>`).join('');
            $('explorerCategory').value = filters.category;
            renderCategoryPills();
            $('explorerRequestFilters').hidden = true;
            $('explorerAreaLabel').hidden = true;
            $('explorerProfileGeography').hidden = false;
            $('explorerSavedArea').hidden = !savedArea;
            // A refresh must not discard a territory the reader has chosen but not applied yet.
            if (!$('explorerFilters')?.open) {
                $('explorerService').innerHTML = '<option value="">Tous les services</option>' + leaves.filter(t => !filters.category || t.category === filters.category).map(t => `<option value="${escape(t.id)}">${escape(t.category)} — ${escape(t.subcategory)}</option>`).join('');
                $('explorerService').value = filters.service;
                for (const key of ['area','urgency','budget']) $('explorer' + key[0].toUpperCase() + key.slice(1)).value = filters[key];
                const territoryOptions = '<option value="">Tous les territoires</option>' + territories().map(t => `<option value="${escape(t)}">${escape(territoryDrawerLabel(t))}</option>`).join('');
                if ($('explorerTerritory').dataset.options !== territoryOptions) {
                    $('explorerTerritory').dataset.options = territoryOptions;
                    $('explorerTerritory').innerHTML = territoryOptions;
                }
                $('explorerTerritory').value = filters.territory;
                syncCommunes(filters.territory, filters.commune);
                paintDrawers();
            }
            const chips = [];
            for (const key of ['query','service','area','territory','commune']) {
                if (!filters[key] || mode === 'lyanneurs' && key === 'area') continue;
                const label = key === 'service' ? leaves.find(t => t.id === filters.service)?.subcategory : key === 'territory' ? territoryDrawerLabel(filters[key]) : filters[key];
                chips.push(`<button data-remove="${key}" aria-label="Retirer le filtre ${escape(label)}">${escape(label)} ×</button>`);
            }
            // Métier V2 : famille, métier et spécialité sont portés par la barre compacte (renderTaxoBar), pas par des pastilles.
            // Territoire rapide, à côté de la recherche
            const quick = $('explorerTerritoryQuick');
            if (quick) {
                const territoryOptions = '<option value="">Tous les territoires</option>' + territories().map(t => `<option value="${escape(t)}">${escape(territoryDrawerLabel(t))}</option>`).join('');
                if (quick.dataset.options !== territoryOptions) {
                    quick.dataset.options = territoryOptions;
                    quick.innerHTML = territoryOptions;
                }
                quick.value = filters.territory;
            }
            $('explorerActiveFilters').innerHTML = chips.join('');
            const filterIcon = $('explorerFiltersIcon');
            if (filterIcon) {
                const active = Boolean(filters.service || filters.territory || filters.commune || filters.area);
                filterIcon.classList.toggle('has-active-filters', active);
                filterIcon.hidden = false;
            }
        }
        // Familles de métiers V2 : huit pastilles rondes, puis un panneau « métiers » (et spécialités) sous la famille choisie.
        // La carte utilise les mêmes huit familles. Les codes viennent du référentiel lu en base.
        let refineOpen = false;
        let refineTrigger = null;
        let lastResultCount = null;
        const legacyFamilyForRow = (row, list) => {
            const api = mapFamiliesApi();
            if (!api) return '';
            const category = String(row?.category || '').trim();
            if (mode === 'annonces' || row?.taxonomy_id || (category && category.toLowerCase() !== 'general')) return api.familyForRow(row, list);
            return api.familyForCategory(row?.title);
        };
        const v2Ctx = () => ({ index: v2Index, leaves, legacyFamilyForRow });
        const taxonomyFilter = () => ({ family: filters.family, groups: filters.groups ? filters.groups.split(',') : [], job: filters.job, specialty: filters.specialty });
        const taxonomyActive = () => Boolean(filters.family || filters.groups || filters.job || filters.specialty);
        const recordRows = record => (mode === 'annonces' ? [record] : (record.services || []));
        const recordMatchesTaxonomy = (record, filter = taxonomyFilter()) => recordRows(record).some(row => V2().rowMatches(row, filter, v2Ctx()));
        const nodeLabel = code => v2Index?.byCode.get(code)?.label_fr || '';
        const groupsLabel = () => {
            const wanted = (filters.groups || '').split(',').filter(Boolean).sort().join(',');
            const tile = V2().TILES.find(t => t.family === filters.family && t.groups && [...t.groups].sort().join(',') === wanted);
            if (tile) return tile.label;
            return (v2Index?.families[filters.family]?.groups || []).filter(g => wanted.split(',').includes(g.code)).map(g => g.label).filter(Boolean).join(' · ');
        };
        function renderCategoryPills() {
            const host = $('explorerCategoryPills');
            if (!host || !V2()) return;
            const signature = V2().FAMILIES.map(f => f.code + (filters.family === f.code ? '*' : '')).join(',');
            if (host.dataset.pills === signature && host.childElementCount === V2().FAMILIES.length) return;
            host.dataset.pills = signature;
            // Le focus clavier survit au rendu : on le rend à la famille qui l'avait.
            const focused = host.contains(document.activeElement) ? document.activeElement.dataset.family : null;
            host.innerHTML = V2().FAMILIES.map(f => {
                const active = filters.family === f.code;
                return `<button type="button" class="lyann-family${active ? ' is-active' : ''}" data-family="${escape(f.code)}" aria-pressed="${active ? 'true' : 'false'}">`
                    + `<span class="lyann-family-disc">${V2().iconSvg(f.icon, 'lyann-family-icon')}</span><span class="lyann-family-label">${escape(f.short)}</span></button>`;
            }).join('');
            if (focused) host.querySelector(`[data-family="${focused}"]`)?.focus({ preventScroll: true });
            // Mobile : la rangée défile ; la famille choisie reste visible (rien à faire quand la grille tient en largeur).
            const activeTile = host.querySelector('.lyann-family.is-active');
            const firstPaint = host.dataset.railReady !== '1';
            host.dataset.railReady = '1';
            if (window.LYANN_RAIL) {
                if (activeTile) window.LYANN_RAIL.center(host, activeTile, { instant: firstPaint });
                else window.LYANN_RAIL.hint(host, `families-${mode}`);
            } else if (activeTile && host.scrollWidth > host.clientWidth + 1) {
                const left = activeTile.offsetLeft - (host.clientWidth - activeTile.offsetWidth) / 2;
                host.scrollLeft = Math.max(0, left);
            }
            renderTaxoBar();
            renderRefine();
        }
        // Métiers et spécialités d'une famille (limités aux sous-groupes d'une entrée de Découvrir) ; null si la famille n'a pas de métiers (« Autres »).
        function familyScope() {
            const family = v2Index?.families[filters.family];
            if (!family || !family.trades) return null;
            const allowed = new Set(taxonomyFilter().groups);
            const groups = family.groups.filter(g => !allowed.size || allowed.has(g.code));
            return { family, groups, total: groups.reduce((n, g) => n + g.trades.length, 0) };
        }
        const taxoName = () => groupsLabel() || V2()?.familyMeta(filters.family)?.short || (filters.family === 'autres' ? 'Autres besoins' : 'Métiers');
        // Barre compacte : famille, métier choisi, puis le nombre de résultats. Pas le nombre de métiers du référentiel.
        function renderTaxoBar() {
            const bar = $('explorerTaxoBar');
            if (!bar) return;
            if (!taxonomyActive() || !V2()) { bar.hidden = true; closeRefine({ restoreFocus: false }); return; }
            const scope = familyScope();
            let detail = '';
            if (filters.specialty) detail = [nodeLabel(filters.job), nodeLabel(filters.specialty)].filter(Boolean).join(' › ');
            else if (filters.job) detail = nodeLabel(filters.job);
            else if (lastResultCount != null) {
                const noun = mode === 'annonces' ? (lastResultCount > 1 ? 'annonces' : 'annonce') : (lastResultCount > 1 ? 'Lyanneurs' : 'Lyanneur');
                detail = `${lastResultCount} ${noun}`;
            }
            bar.querySelector('.explorer-taxo-label').innerHTML = `<strong>${escape(taxoName())}</strong>${detail ? `<span class="sep" aria-hidden="true">&nbsp;·&nbsp;</span><span>${escape(detail)}</span>` : ''}`;
            $('explorerRefineBtn').hidden = !scope;
            bar.hidden = false;
        }
        // Comptes calculés sur les mêmes résultats que la liste, hors critères de métier. Un profil compte une fois par métier.
        function tradeCounts() {
            const base = repo.discover(records, leaves, { ...filters, family: '', groups: '', job: '', specialty: '' }, mode)
                .filter(record => recordMatchesTaxonomy(record, { family: filters.family, groups: taxonomyFilter().groups, job: '', specialty: '' }));
            const counts = {};
            let historicalOnly = 0;
            base.forEach(record => {
                const seen = new Set();
                let coded = false;
                recordRows(record).forEach(row => {
                    const node = v2Index?.byCode.get(V2().nodeCodeOf(row, leaves));
                    if (!node || !V2().rowMatches(row, { family: filters.family, groups: taxonomyFilter().groups, job: '', specialty: '' }, v2Ctx())) return;
                    coded = true;
                    const trade = V2().tradeOfNode(node);
                    if (trade && !seen.has(trade)) { counts[trade] = (counts[trade] || 0) + 1; seen.add(trade); }
                    if (node.kind === 'specialty' && !seen.has(node.code)) { counts[node.code] = (counts[node.code] || 0) + 1; seen.add(node.code); }
                });
                if (!coded) historicalOnly += 1;
            });
            return { counts, historicalOnly };
        }
        // Feuille « Filtres » : Catégorie › Sous-catégorie › Compétence. C'est le même état que les pastilles de famille et le panneau Affiner
        // (filters.family / job / specialty) : un appui filtre tout de suite, la liste derrière la feuille se met à jour, rien n'est à « appliquer ».
        // Annonces et Lyanneurs partagent ce parcours ; seules les lignes comparées changent (V2.rowMatches).
        let sheetTradeQuery = '';
        const sheetCheck = '<svg class="sheet-row-check" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M5 12.5l4.2 4.2L19 7"/></svg>';
        function sheetRow(attrs, label, active, count, extra = '') {
            return `<button type="button" role="radio" aria-checked="${active ? 'true' : 'false'}" class="sheet-row${active ? ' is-selected' : ''}${!active && count === 0 ? ' is-empty' : ''}" ${attrs}${extra}>`
                + `<span class="sheet-row-label">${escape(label)}</span>${count ? `<span class="sheet-row-count">${count}</span>` : ''}${sheetCheck}</button>`;
        }
        function renderSheetTaxo() {
            const host = $('explorerSheetTaxoBody');
            if (!host || !V2()) return;
            const family = V2().familyMeta(filters.family) || (filters.family === 'autres' ? { code: 'autres', short: 'Autres besoins' } : null);
            const scope = familyScope();
            const job = scope && filters.job ? scope.groups.flatMap(g => g.trades).find(t => t.code === filters.job) : null;
            const specialty = job && filters.specialty ? job.specialties.find(sp => sp.code === filters.specialty) : null;
            const scrollKey = '.sheet-trades';
            const previousScroll = host.querySelector(scrollKey)?.scrollTop || 0;
            const focusedKey = host.contains(document.activeElement) ? document.activeElement.getAttribute('data-sheet-key') : null;
            const { counts } = scope ? tradeCounts() : { counts: {} };
            const parts = [];
            // Fil d'Ariane : où l'on est, comment remonter d'un niveau, comment tout effacer.
            if (family || filters.service) {
                const crumbs = [];
                if (family) crumbs.push(`<li><button type="button" class="sheet-crumb" data-sheet-crumb="family" data-sheet-key="crumb-family">${escape(family.short)}</button></li>`);
                if (job) crumbs.push(`<li><button type="button" class="sheet-crumb" data-sheet-crumb="job" data-sheet-key="crumb-job">${escape(job.label)}</button></li>`);
                if (specialty) crumbs.push(`<li><span class="sheet-crumb is-current" aria-current="true">${escape(specialty.label)}</span></li>`);
                const legacy = !family && filters.service ? leaves.find(t => t.id === filters.service) : null;
                if (legacy) crumbs.push(`<li><span class="sheet-crumb is-current" aria-current="true">${escape(legacy.subcategory)}</span></li>`);
                parts.push(`<div class="sheet-trail"><p class="sheet-trail-label">Votre choix</p><ol class="sheet-crumbs">${crumbs.join('')}</ol>`
                    + `<button type="button" class="sheet-clear" data-sheet-action="clear" data-sheet-key="clear">Effacer</button></div>`);
            }
            // Niveau 1 : catégories.
            parts.push(`<section class="sheet-level" aria-labelledby="sheetLevel1"><h3 class="sheet-level-title" id="sheetLevel1"><span class="sheet-level-num" aria-hidden="true">1</span>Catégorie</h3>`
                + `<div class="sheet-families" role="radiogroup" aria-labelledby="sheetLevel1">`
                + `<button type="button" role="radio" aria-checked="${filters.family ? 'false' : 'true'}" class="sheet-family${filters.family ? '' : ' is-selected'}" data-sheet-family="" data-sheet-key="family-all"><span class="sheet-family-label">Toutes</span>${sheetCheck}</button>`
                + V2().FAMILIES.map(f => `<button type="button" role="radio" aria-checked="${filters.family === f.code ? 'true' : 'false'}" class="sheet-family${filters.family === f.code ? ' is-selected' : ''}" data-sheet-family="${escape(f.code)}" data-sheet-key="family-${escape(f.code)}">${V2().iconSvg(f.icon, 'sheet-family-icon')}<span class="sheet-family-label">${escape(f.short)}</span>${sheetCheck}</button>`).join('')
                + `</div></section>`);
            // Niveau 2 : sous-catégories (métiers) de la catégorie choisie.
            if (scope) {
                const trades = scope.groups.reduce((n, g) => n + g.trades.length, 0);
                const totalCount = Object.keys(counts).length ? scope.groups.reduce((n, g) => n + g.trades.reduce((m, t) => m + (counts[t.code] || 0), 0), 0) : 0;
                const limited = filters.groups && groupsLabel() ? `<p class="sheet-note">Limité à « ${escape(groupsLabel())} ». <button type="button" class="sheet-link" data-sheet-action="all-groups" data-sheet-key="all-groups">Afficher la catégorie entière</button></p>` : '';
                parts.push(`<section class="sheet-level" aria-labelledby="sheetLevel2"><h3 class="sheet-level-title" id="sheetLevel2"><span class="sheet-level-num" aria-hidden="true">2</span>Sous-catégorie <small>facultatif</small></h3>${limited}`
                    + (trades > 8 ? `<label class="sr-only" for="sheetTradeSearch">Chercher une sous-catégorie</label><input id="sheetTradeSearch" class="sheet-search" type="search" placeholder="Chercher une sous-catégorie" autocomplete="off" value="${escape(sheetTradeQuery)}">` : '')
                    + `<div class="sheet-trades" role="radiogroup" aria-labelledby="sheetLevel2">`
                    + sheetRow('data-sheet-job="" data-sheet-key="job-all"', `Toutes les sous-catégories`, !filters.job, totalCount || 0, ' data-keep="1"')
                    + scope.groups.filter(g => g.trades.length).map(group => `<div class="sheet-group">${group.label ? `<h4 class="sheet-group-title">${escape(group.label)}</h4>` : ''}`
                        + group.trades.map(t => sheetRow(`data-sheet-job="${escape(t.code)}" data-sheet-key="job-${escape(t.code)}" data-label="${escape(V2().fold(t.label))}"`, t.label, filters.job === t.code, counts[t.code] || 0)).join('') + `</div>`).join('')
                    + `<p class="sheet-empty-search" hidden>Aucune sous-catégorie ne correspond.</p></div></section>`);
            } else if (family && filters.family === 'autres') {
                parts.push('<p class="sheet-note">« Autres besoins » regroupe les demandes qui ne rentrent dans aucune catégorie.</p>');
            }
            // Niveau 3 : compétences (spécialités) du métier choisi, si le référentiel en propose.
            if (job && job.specialties.length) {
                parts.push(`<section class="sheet-level" aria-labelledby="sheetLevel3"><h3 class="sheet-level-title" id="sheetLevel3"><span class="sheet-level-num" aria-hidden="true">3</span>Compétence <small>facultatif</small></h3>`
                    + `<div class="sheet-trades sheet-specialties" role="radiogroup" aria-labelledby="sheetLevel3">`
                    + sheetRow('data-sheet-specialty="" data-sheet-key="spec-all"', `Toutes les compétences`, !filters.specialty, 0)
                    + job.specialties.map(sp => sheetRow(`data-sheet-specialty="${escape(sp.code)}" data-sheet-key="spec-${escape(sp.code)}"`, sp.label, filters.specialty === sp.code, counts[sp.code] || 0)).join('')
                    + `</div></section>`);
            }
            if (filters.service && family) {
                const leaf = leaves.find(t => t.id === filters.service);
                if (leaf) parts.push(`<p class="sheet-note">Service précis conservé : <strong>${escape(leaf.subcategory)}</strong>. <button type="button" class="sheet-link" data-sheet-action="clear-service" data-sheet-key="clear-service">Retirer</button></p>`);
            }
            host.innerHTML = parts.join('');
            const list = host.querySelector(scrollKey);
            if (list) list.scrollTop = previousScroll;
            applySheetTradeFilter();
            if (focusedKey) host.querySelector(`[data-sheet-key="${focusedKey}"]`)?.focus({ preventScroll: true });
        }
        function applySheetTradeFilter() {
            const host = $('explorerSheetTaxoBody');
            const list = host?.querySelector('.sheet-trades:not(.sheet-specialties)');
            if (!list) return;
            const wanted = V2().fold(sheetTradeQuery);
            let shown = 0;
            list.querySelectorAll('.sheet-group').forEach(group => {
                let any = false;
                group.querySelectorAll('.sheet-row').forEach(row => {
                    const hit = !wanted || (row.dataset.label || '').includes(wanted) || row.classList.contains('is-selected');
                    row.hidden = !hit;
                    if (hit) { any = true; shown += 1; }
                });
                group.hidden = !any;
            });
            const empty = list.querySelector('.sheet-empty-search');
            if (empty) empty.hidden = Boolean(shown) || !wanted;
        }
        function syncSheetApply() {
            const btn = document.querySelector('#explorerFilterForm button[value="apply"]');
            if (!btn) return;
            const n = lastResultCount;
            const noun = mode === 'annonces' ? 'annonce' : 'Lyanneur';
            btn.textContent = n === null ? 'Afficher les résultats' : n === 0 ? 'Aucun résultat : voir la liste' : `Voir ${n} ${noun}${n > 1 ? 's' : ''}`;
        }
        // Un choix de la feuille met à jour les mêmes filtres que les pastilles ; le sélecteur natif caché ne doit pas ressusciter un ancien service.
        function sheetSet(next) {
            Object.assign(filters, next);
            if ('family' in next) { filters.category = ''; filters.service = ''; $('explorerService').value = ''; }
            mapFamilyFilter = filters.family ? [filters.family] : null;
            render({ quiet: true });
        }
        function onSheetTaxoClick(event) {
            const button = event.target.closest('button');
            if (!button || !button.closest('#explorerSheetTaxoBody')) return false;
            const d = button.dataset;
            if (d.sheetFamily !== undefined) {
                if (d.sheetFamily === filters.family && !filters.groups) return true;
                sheetTradeQuery = '';
                sheetSet({ family: d.sheetFamily, groups: '', job: '', specialty: '' });
            } else if (d.sheetJob !== undefined) {
                sheetSet({ job: d.sheetJob, specialty: '' });
            } else if (d.sheetSpecialty !== undefined) {
                sheetSet({ specialty: d.sheetSpecialty });
            } else if (d.sheetCrumb === 'family') {
                sheetSet({ job: '', specialty: '' });
            } else if (d.sheetCrumb === 'job') {
                sheetSet({ specialty: '' });
            } else if (d.sheetAction === 'clear') {
                sheetTradeQuery = '';
                clearTaxonomy(); filters.service = ''; filters.category = ''; $('explorerService').value = '';
                sheetSet({});
            } else if (d.sheetAction === 'all-groups') {
                sheetSet({ groups: '', job: '', specialty: '' });
            } else if (d.sheetAction === 'clear-service') {
                filters.service = ''; $('explorerService').value = '';
                sheetSet({});
            } else return false;
            return true;
        }
        // Panneau « Affiner » : feuille basse sur mobile, popover ancré à la barre sur ordinateur. Les résultats restent derrière ; un appui sur un métier
        // ou une spécialité est l'action explicite qui change le filtre (rien n'est choisi automatiquement).
        function renderRefine() {
            const host = $('explorerRefine');
            if (!host || !refineOpen) return;
            const scope = familyScope();
            if (!scope) { closeRefine({ restoreFocus: false }); return; }
            const body = $('explorerRefineBody');
            const scrollTop = body.scrollTop;
            const focusedKey = body.contains(document.activeElement)
                ? (document.activeElement.dataset.job !== undefined ? `[data-job="${document.activeElement.dataset.job}"]` : document.activeElement.dataset.specialty !== undefined ? `[data-specialty="${document.activeElement.dataset.specialty}"]` : '') : '';
            const { counts, historicalOnly } = tradeCounts();
            const chip = (attrs, label, active, count) => `<button type="button" class="explorer-job-chip${active ? ' is-active' : ''}${!active && !count ? ' is-empty' : ''}" ${attrs} aria-pressed="${active ? 'true' : 'false'}"><span>${escape(label)}</span>${count ? `<span class="explorer-job-count">${count}</span>` : ''}</button>`;
            $('explorerRefineTitle').textContent = `Affiner · ${taxoName()}`;
            body.innerHTML = scope.groups.map(group => {
                if (!group.trades.length) return '';
                const selected = group.trades.find(t => t.code === filters.job);
                const specialties = selected && selected.specialties.length
                    ? `<div class="explorer-job-specialties" role="group" aria-label="Spécialités : ${escape(selected.label)}">${selected.specialties.map(sp => chip(`data-specialty="${escape(sp.code)}"`, sp.label, filters.specialty === sp.code, counts[sp.code] || 0)).join('')}</div>` : '';
                return `<section class="explorer-job-group">${group.label ? `<h3 class="explorer-job-group-title">${escape(group.label)}</h3>` : ''}<div class="explorer-job-chips">${group.trades.map(t => chip(`data-job="${escape(t.code)}"`, t.label, filters.job === t.code, counts[t.code] || 0)).join('')}</div>${specialties}</section>`;
            }).join('') || '<p class="explorer-job-empty">Aucun métier de cette famille n\'est encore proposé ici.</p>';
            if (historicalOnly) body.insertAdjacentHTML('beforeend', `<p class="explorer-job-empty">Les pastilles comptent les Lyanneurs par métier. ${historicalOnly} ${historicalOnly > 1 ? 'Lyanneurs ont' : 'Lyanneur a'} un libellé historique de cette famille, sans métier du référentiel. Le nombre affiché au-dessus reste celui des personnes.</p>`);
            body.scrollTop = scrollTop;
            if (focusedKey) body.querySelector(focusedKey)?.focus({ preventScroll: true });
            syncRefineFooter();
        }
        function syncRefineFooter() {
            const btn = $('explorerRefineDone');
            if (!btn) return;
            const n = lastResultCount;
            const noun = mode === 'annonces' ? 'annonce' : 'Lyanneur';
            btn.textContent = n === null ? 'Voir les résultats' : n === 0 ? 'Aucun résultat pour l\'instant' : `Voir ${n} ${noun}${n > 1 ? 's' : ''}`;
        }
        const refineSheetMode = () => Boolean(window.matchMedia?.('(max-width: 899.98px)').matches);
        function openRefine(trigger) {
            const host = $('explorerRefine');
            if (!host || !familyScope()) return;
            refineOpen = true;
            refineTrigger = trigger || $('explorerRefineBtn');
            host.classList.remove('is-expanded');
            host.style.transform = '';
            host.hidden = false;
            host.setAttribute('aria-modal', refineSheetMode() ? 'true' : 'false');
            $('explorerRefineBackdrop').hidden = !refineSheetMode();
            $('explorerRefineBtn').setAttribute('aria-expanded', 'true');
            renderRefine();
            void host.offsetWidth;
            host.classList.add('is-open');
            host.querySelector('[data-action="refine-close"]')?.focus({ preventScroll: true });
        }
        function closeRefine({ restoreFocus = true } = {}) {
            const host = $('explorerRefine');
            if (!host || !refineOpen) return;
            refineOpen = false;
            host.classList.remove('is-open', 'is-expanded');
            host.style.transform = '';
            $('explorerRefineBackdrop').hidden = true;
            $('explorerRefineBtn')?.setAttribute('aria-expanded', 'false');
            const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
            if (calm) host.hidden = true; else setTimeout(() => { if (!refineOpen) host.hidden = true; }, 260);
            if (restoreFocus) (refineTrigger && !refineTrigger.hidden ? refineTrigger : document.querySelector('#explorerCategoryPills button'))?.focus?.({ preventScroll: true });
        }
        function clearTaxonomy() { filters.family = ''; filters.groups = ''; filters.job = ''; filters.specialty = ''; }
        // Choisir une famille l'active et filtre tout de suite les résultats ; aucun panneau ne s'ouvre. Rappuyer sur la famille active la désactive.
        function chooseFamily(code) {
            const same = filters.family === code && !filters.groups;
            clearTaxonomy();
            if (!same) { filters.family = code; filters.category = ''; filters.service = ''; }
            mapFamilyFilter = filters.family ? [filters.family] : null;
            render({ quiet: true });
        }
        function chooseJob(code) {
            filters.job = filters.job === code ? '' : code;
            filters.specialty = '';
            render({ quiet: true });
        }
        function chooseSpecialty(code) {
            filters.specialty = filters.specialty === code ? '' : code;
            render({ quiet: true });
        }
        const cleanTerritory = value => window.LyanAI.normalizeText(String(value || '').replace(/\s*\(\d+\)/g, ''));
        function annonceInTerritory(record) {
            const wanted = cleanTerritory(filters.territory);
            const geo = inferGeography(record.location, record.territory || record.territory_label || filters.territory || '');
            if (geo.territory) return cleanTerritory(geo.territory) === wanted;
            const stored = cleanTerritory(record.territory || record.territory_label || '');
            if (stored) return stored === wanted || stored.includes(wanted) || wanted.includes(stored);
            return cleanTerritory(record.location).includes(wanted);
        }
        function render(options = {}) {
            syncControls();
            syncUrl();
            applyMapViewLayout();
            // Non-enumerable: read by the Lyanneurs ordering only, never written to the URL or the stored filters.
            Object.defineProperty(filters, 'viewerTerritory', { value: viewerTerritory, enumerable: false, writable: true, configurable: true });
            const localMatch = filters.query && v2Index ? V2().matchQuery(v2Index, filters.query) : null;
            const queryMatch = localMatch && localMatch.level === 'text' ? (serverQueryMatch(filters.query) || localMatch) : localMatch;
            const discoverFilters = queryMatch && queryMatch.level !== 'none' ? { ...filters, query: '' } : filters;
            // La copie ne reprend pas les propriétés non énumérables : sans ceci, l'ordre des Lyanneurs par territoire du visiteur
            // serait perdu dès qu'une recherche correspond à la taxonomie.
            if (discoverFilters !== filters) Object.defineProperty(discoverFilters, 'viewerTerritory', { value: viewerTerritory, enumerable: false, writable: true, configurable: true });
            let results = repo.discover(records, leaves, discoverFilters, mode);
            if (taxonomyActive()) results = results.filter(record => recordMatchesTaxonomy(record));
            if (queryMatch && queryMatch.level !== 'none') {
                const textMatch = queryMatch !== localMatch ? localMatch : null;
                results = results.filter(record => V2().rowMatchesQuery(recordRows(record), queryMatch, v2Ctx())
                    || (textMatch && V2().rowMatchesQuery(recordRows(record), textMatch, v2Ctx()))
                    || (mode === 'lyanneurs' && localMatch.level === 'text'
                        && V2().containsPhrase(name(record), filters.query)));
            }
            if (mode === 'annonces' && filters.territory) results = results.filter(annonceInTerritory);
            if (mode === 'annonces' && filters.commune) {
                const wantedCommune = cleanTerritory(filters.commune);
                results = results.filter(record => {
                    const geo = inferGeography(record.location, filters.territory || record.territory || record.territory_label || '');
                    if (geo.commune) {
                        return cleanTerritory(geo.commune) === wantedCommune
                            && (!filters.territory || !geo.territory || cleanTerritory(geo.territory) === cleanTerritory(filters.territory));
                    }
                    return cleanTerritory(record.location).includes(wantedCommune);
                });
            }
            const stamped = mode === 'annonces' ? results.map(row => {
                const family = v2Index ? V2().familyOf(row, v2Ctx()) : '';
                return family ? Object.assign({}, row, { _v2Family: family }) : row;
            }) : results;
            if (mode === 'annonces' && mapFamiliesActive()) results = rowsForMapFamilies(stamped);
            if (mode === 'annonces' && mapPinStyle) results = rowsForMapPin(mapFamiliesActive() ? results : stamped);
            const mapScoped = mode === 'annonces' ? ((mapFamiliesActive() || mapPinStyle) ? results : stamped) : results;
            const countLabel = mode === 'annonces'
                ? (mapScoped.length <= 1 ? 'annonce' : 'annonces')
                : (results.length <= 1 ? 'Lyanneur' : 'Lyanneurs');
            const displayCount = mode === 'annonces' && mapAvailable() ? mapScoped.length : results.length;
            lastResultCount = displayCount;
            syncRefineFooter();
            renderTaxoBar();
            renderSheetTaxo();
            syncSheetApply();
            const place = V2()?.placeLabel ? V2().placeLabel(filters, mode) : (mode === 'annonces' ? filters.area : [filters.commune, filters.territory].filter(Boolean).join(' · '));
            $('explorerSummary').textContent = `${displayCount} ${countLabel} · ${place || 'Tous les lieux'}`;
            $('explorerRanking').textContent = queryMatch && queryMatch.question
                ? queryMatch.question
                : (mode === 'annonces' ? 'Annonces les plus récentes en premier.' : 'Services correspondant à votre recherche, puis noms par ordre alphabétique.');
            const container = $('explorerResults');
            window.LYANN_SKELETON?.clear(container);
            if (mapAvailable()) {
                // Same filtered, already-authorised results as the list: the map never widens them.
                setSurface(true);
                container.replaceChildren();
                ensureNeedsMap().update({
                    rows: mapScoped,
                    leaves,
                    index: v2Index,
                    area: filters.area,
                    territory: filters.territory,
                    reframe: options.reframe === true,
                    mapFamilyFilter: mapFamilyFilter || undefined,
                    mapPinStyle: mapPinStyle || '',
                    categorySheetOpen: mapCategorySheetOpen
                });
                if (revealMap && !document.body.classList.contains('explorer-annonces-map-view')) {
                    revealMap = false;
                    const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
                    requestAnimationFrame(() => $('explorerMap')?.scrollIntoView({
                        block: 'start',
                        behavior: calm ? 'auto' : 'smooth'
                    }));
                } else if (revealMap) {
                    revealMap = false;
                }
                return;
            }
            setSurface(false);
            container.dataset.state = results.length ? 'SUCCESS' : 'EMPTY';
            const paintKey = mode + ':' + results.map((record) => record && record.id).join(',');
            if (options.quiet && container.dataset.resultsMode === mode && results.length && container.dataset.paintKey === paintKey && container.querySelector('.explorer-card')) {
                container.setAttribute('aria-busy', 'false');
                paintedEpoch = window.__lyannNavEpoch || 0;
                return;
            }
            container.dataset.paintKey = paintKey;
            container.dataset.resultsMode = mode;
            paintedEpoch = window.__lyannNavEpoch || 0;
            if (!results.length) {
                const zoneRemove = filters.commune ? 'commune' : (filters.territory ? 'territory' : (filters.area ? 'area' : ''));
                container.innerHTML = `<div class="explorer-state"><h2>${mode === 'annonces' ? "Pas encore d'annonce correspondant à votre recherche." : 'Aucun Lyanneur trouvé pour cette recherche.'}</h2><p>Essayez un autre service ou élargissez votre zone.</p><button class="btn btn-outline" data-action="reset">Modifier les filtres</button>${zoneRemove ? `<button class="btn btn-outline" data-remove="${zoneRemove}">Élargir la zone</button>` : ''}${mode === 'annonces' ? '<button class="btn btn-primary explorer-publish"><i class="ph ph-plus" aria-hidden="true"></i> Poster un besoin</button>' : ''}</div>`;
            } else {
                const cards = results.map(record => (mode === 'annonces' ? requestCard(record) : profileCard(record)));
                container.innerHTML = cards.join('');
            }
            window.syncFavoriteButtonStates?.();
        }
        function rowCacheId(nextMode) {
            const identity = window.LYANN_AUTH_STATE?.getSnapshot?.().userId || 'anonymous';
            return `${identity}:${nextMode === 'annonces' ? 'requests' : 'profiles'}`;
        }
        function cachedRows(nextMode) {
            const value = window.LYANN_DATA_CACHE?.get('explorer', rowCacheId(nextMode));
            return Array.isArray(value) ? value : null;
        }
        function visibleResultsMode(box) {
            if (!box) return '';
            const html = String(box.innerHTML || '');
            const fromMarkup = html.includes('explorer-annonce-compact') ? 'annonces'
                : html.includes('explorer-profile-card') ? 'lyanneurs' : '';
            return box.dataset.resultsMode || fromMarkup;
        }
        // Cards of the other destination are removed in the same turn as the
        // chrome. A skeleton may follow; the foreign markup must not wait for it.
        function dropForeignResults(requestedMode) {
            const box = $('explorerResults');
            const shown = visibleResultsMode(box);
            if (!box || !shown || shown === requestedMode) return false;
            window.LYANN_SKELETON?.clear(box);
            box.innerHTML = '';
            box.dataset.paintKey = '';
            box.dataset.resultsMode = '';
            box.dataset.state = 'LOADING';
            box.setAttribute('aria-busy', 'true');
            return true;
        }
        function resultsPaintAllowed(epoch, requestedMode, generation) {
            if (mode !== requestedMode) return false;
            if (generation !== resultsGeneration) return false;
            const now = window.__lyannNavEpoch || 0;
            if (now !== epoch) {
                const dest = window.__lyannDestination;
                if (dest && dest !== requestedMode) return false;
            }
            return true;
        }
        function showRemembered(nextMode) {
            const shown = catalogReady ? (cachedRows(nextMode) || remembered[nextMode]) : null;
            if (!shown) return false;
            records = shown;
            $('explorerResults').setAttribute('aria-busy', 'false');
            render({ quiet: false });
            return true;
        }
        function switchExplorerMode(nextMode) {
            if (nextMode !== 'annonces' && nextMode !== 'lyanneurs') return;
            const epochNow = window.__lyannNavEpoch || 0;
            if (nextMode === mode) {
                const box = $('explorerResults');
                if (box && box.dataset.resultsMode === mode && paintedEpoch === epochNow) return;
                if (showRemembered(mode)) return;
                if (box && visibleResultsMode(box) && visibleResultsMode(box) !== mode) dropForeignResults(mode);
                return;
            }
            // The request already in flight keeps its cache, but it is no longer allowed to paint.
            resultsGeneration += 1;
            const carried = { territory: filters.territory, commune: filters.commune, area: filters.area };
            if (mode === 'annonces') {
                destroyNeedsMap();
                view = 'list';
                applyMapViewLayout();
            }
            mode = nextMode;
            let saved = null;
            try { saved = JSON.parse(sessionStorage.getItem('lyann-explorer-filters:' + mode) || 'null'); } catch (_) {}
            filters = V2().filtersAcrossModes(carried, saved);
            mapFamilyFilter = filters.family ? [filters.family] : null;
            closeRefine({ restoreFocus: false });
            if (typeof window.closeLyannHamburgerDrawer === 'function') window.closeLyannHamburgerDrawer();
            const fresh = cachedRows(mode);
            if (showRemembered(mode)) {
                if (!fresh) search(false, true);
                return;
            }
            dropForeignResults(mode);
            syncControls();
            search();
        }
        function warmOtherMode() {
            const other = mode === 'annonces' ? 'lyanneurs' : 'annonces';
            if (cachedRows(other)) return;
            const load = other === 'annonces' ? repo.loadRequests() : repo.load();
            Promise.resolve(load).catch(() => {});
        }
        async function search(force = false, quiet = false) {
            const cached = !force && catalogReady ? cachedRows(mode) : null;
            if (cached) {
                revision += 1;
                remembered[mode] = cached;
                records = cached;
                $('explorerResults').setAttribute('aria-busy', 'false');
                render({ quiet: true });
                return;
            }
            const requestedMode = mode;
            const epoch = window.__lyannNavEpoch || 0;
            const generation = ++resultsGeneration;
            const token = ++revision;
            const modeToken = ++modeTokens[requestedMode];
            const loadRows = requestedMode === 'annonces' ? () => repo.loadRequests({force}) : () => repo.load({force});
            const areaChanged = filters.area !== lastSearchArea;
            if (!quiet) lastSearchArea = filters.area;
            const resultsBox = $('explorerResults');
            const dropped = dropForeignResults(requestedMode);
            if (dropped) quiet = false;
            const sameModeCards = !dropped && resultsBox
                && resultsBox.dataset.resultsMode === requestedMode
                && resultsBox.querySelector('.explorer-card');
            if (!quiet && sameModeCards) quiet = true;
            syncControls();
            $('explorerResults').setAttribute('aria-busy', 'true');
            if (!quiet && mapAvailable()) {
                setSurface(true);
                ensureNeedsMap().setLoading();
                $('explorerSummary').textContent = '';
            } else if (!quiet) {
                setSurface(false);
                $('explorerResults').dataset.state = 'LOADING';
                window.LYANN_SKELETON?.show($('explorerResults'), mode === 'annonces' ? 'annonce' : 'profile', 4);
                $('explorerSummary').textContent = '';
                $('explorerRanking').textContent = mode === 'annonces' ? 'Annonces les plus récentes en premier.' : 'Services correspondant à votre recherche, puis noms par ordre alphabétique.';
            }
            try {
                await window.LYANN_AUTH_STATE?.ready?.();
                const [data, taxonomy, index] = await Promise.all([loadRows(), repo.taxonomy(force), V2().load(window.LYANN_API_CLIENT?.supabase, force)]);
                if (modeToken !== modeTokens[requestedMode]) return;
                remembered[requestedMode] = data;
                catalogReady = true;
                leaves = taxonomy; v2Index = index;
                if (!resultsPaintAllowed(epoch, requestedMode, generation)) return;
                records = data;
                if (mode === 'annonces') $('explorerUrgency').innerHTML = '<option value="">Tous les délais</option>' + [...new Set(data.map(r => format()?.dateMode(r)).filter(Boolean))].map(u => `<option value="${escape(u)}">${escape(dateModeLabel(u))}</option>`).join('');
                render({ quiet, reframe: !quiet && areaChanged });
                if (!quiet) warmOtherMode();
            } catch (error) {
                if (modeToken !== modeTokens[requestedMode]) return;
                if (quiet && Array.isArray(remembered[requestedMode])) {
                    if (resultsPaintAllowed(epoch, requestedMode, generation)) {
                        records = remembered[requestedMode];
                        render({ quiet: true });
                    }
                    console.warn('[Explorer] Background refresh failed', error);
                    return;
                }
                if (!resultsPaintAllowed(epoch, requestedMode, generation)) return;
                // A failed load is reported by the list surface, with its retry button.
                destroyNeedsMap();
                setSurface(false);
                window.LYANN_SKELETON?.clear($('explorerResults'));
                $('explorerResults').dataset.state = 'ERROR';
                $('explorerResults').dataset.resultsMode = mode;
                $('explorerResults').innerHTML = '<div class="explorer-state" role="alert"><h2>Impossible de charger les résultats.</h2><p>La recherche est momentanément indisponible. Réessayez dans un instant.</p><button class="btn btn-primary" data-action="retry">Réessayer</button></div>';
                $('explorerSummary').textContent = 'Recherche indisponible';
                console.warn('[Explorer] Discovery failed', error);
            } finally {
                if (token === revision) $('explorerResults').setAttribute('aria-busy', 'false');
            }
        }
        window.lyannRefreshExplorerResults = function () { return search(true, true); };
        function reset() {
            filters = {query:'',category:'',service:'',area:'',territory:'',commune:'',urgency:'',budget:'',family:'',groups:'',job:'',specialty:''};
            closeRefine({ restoreFocus: false });
            mapFamilyFilter = null;
            mapPinStyle = '';
            closeMapCategorySheet();
            search();
        }
        root.addEventListener('click', event => {
            const profileCard = event.target.closest('.explorer-profile-card');
            if (profileCard && !event.target.closest('button, a, input, select, textarea')) {
                const memberId = profileCard.dataset.memberId;
                if (memberId) window.openPublicMemberProfile?.(memberId);
                return;
            }
            const annonceCard = event.target.closest('.explorer-annonce-compact');
            if (annonceCard && !event.target.closest('button, a, input, select, textarea')) {
                const opened = records.find(r => r.id === annonceCard.dataset.requestId);
                if (opened) window.openLyannDetailModal(opened.id, opened);
                return;
            }
            const button = event.target.closest('button');
            if (!button) return;
            if (onSheetTaxoClick(event)) return;
            if (button.classList.contains('lyann-family')) { chooseFamily(button.dataset.family); return; }
            if (button.dataset.job !== undefined) { chooseJob(button.dataset.job); return; }
            if (button.dataset.specialty !== undefined) { chooseSpecialty(button.dataset.specialty); return; }
            if (button.dataset.action === 'taxo-refine') { refineOpen ? closeRefine() : openRefine(button); return; }
            if (button.dataset.action === 'refine-close') { closeRefine(); return; }
            if (button.dataset.action === 'refine-expand') {
                const expanded = $('explorerRefine').classList.toggle('is-expanded');
                button.setAttribute('aria-pressed', expanded ? 'true' : 'false');
                button.setAttribute('aria-label', expanded ? 'Réduire le panneau' : 'Agrandir le panneau');
                return;
            }
            if (button.dataset.action === 'taxo-reset') {
                closeRefine({ restoreFocus: false });
                clearTaxonomy();
                render({ quiet: true });
                document.querySelector('#explorerCategoryPills button')?.focus({ preventScroll: true });
                return;
            }
            if (button.dataset.view && button.closest('#explorerViewToggle')) { setView(button.dataset.view); return; }
            if (button.dataset.mode) {
                switchExplorerMode(button.dataset.mode);
                return;
            }
            if (button.dataset.remove) {
                filters[button.dataset.remove] = '';
                if (button.dataset.remove === 'territory') filters.commune = '';
                if (button.dataset.remove === 'category') filters.service = '';
                if (['groups', 'family'].includes(button.dataset.remove)) clearTaxonomy();
                if (button.dataset.remove === 'job') filters.specialty = '';
                if (['groups', 'family', 'job', 'specialty'].includes(button.dataset.remove)) { render({ quiet: true }); return; }
                search(); return;
            }
            if (button.classList.contains('explorer-publish')) { window.openLyannWizard(filters.query); return; }
            const row = records.find(r => r.id === button.dataset.id);
            switch (button.dataset.action) {
                case 'retry': search(true); break;
                case 'reset': reset(); break;
                case 'refine':
                    syncControls();
                    $('explorerFilters').showModal();
                    $('explorerSearchInput')?.focus();
                    break;
                case 'detail': if (row) window.openLyannDetailModal(row.id, row); break;
                case 'profile':
                    if (button.dataset.id) window.openPublicMemberProfile?.(button.dataset.id);
                    else window.LYANN_ROUTER.requireAuthForInteraction('requestAuthor', {requestId: button.closest('[data-request-id]')?.dataset.requestId});
                    break;
                // origin: 'explorer' sends the back arrow to the list the member
                // came from instead of the inbox.
                case 'contact': if (row) window.LYANN_ROUTER.go('messages', {contactId:row.id, name:row.name, direct:true, origin:'explorer'}); break;
                case 'help':
                    if (row && row.status === 'OPEN' && (!currentUserId() || row.requester_id !== currentUserId())) {
                        window.LYANN_ROUTER.go('messages', { contactId: row.requester_id, requestId: row.id, origin: 'explorer',
                            name: name(row.profiles), initialNeed: {requestId:row.id, requesterId:row.requester_id, helperId:currentUserId(), title:row.title} });
                    }
                    break;
            }
        });
        $('explorerSearchInput').addEventListener('input', () => { filters.query = $('explorerSearchInput').value; });
        $('explorerSearchForm').addEventListener('submit', event => {
            event.preventDefault();
            filters.query = $('explorerSearchInput').value.trim();
            $('explorerFilters')?.close();
            search();
        });
        $('explorerCategory').addEventListener('change', () => { filters.category = $('explorerCategory').value; filters.family = ''; filters.service = ''; search(); });
        // Panneau Affiner : fermeture (Échap, fond, clic extérieur sur ordinateur), piège de focus en feuille, glissé vers le bas pour fermer / vers le haut pour agrandir.
        $('explorerRefineBackdrop')?.addEventListener('click', () => closeRefine());
        // Retour système Android : referme d'abord le panneau Affiner, puis revient de la Carte à la Liste.
        // Renvoie true quand le retour a été consommé ici ; sinon la navigation reprend la main.
        window.lyannExplorerBack = () => {
            if (refineOpen) { closeRefine(); return true; }
            if (mode === 'annonces' && view === 'map') { setView('list'); return true; }
            return false;
        };
        document.addEventListener('keydown', event => {
            if (!refineOpen) return;
            const host = $('explorerRefine');
            if (event.key === 'Escape') { event.preventDefault(); closeRefine(); return; }
            if (event.key !== 'Tab' || !refineSheetMode()) return;
            const items = [...host.querySelectorAll('button:not([hidden]):not([disabled])')].filter(el => el.offsetParent !== null);
            if (!items.length) return;
            const first = items[0];
            const last = items[items.length - 1];
            if (event.shiftKey && (document.activeElement === first || document.activeElement === host)) { event.preventDefault(); last.focus(); }
            else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
        });
        document.addEventListener('click', event => {
            if (!refineOpen || refineSheetMode()) return;
            // composedPath : le chemin est figé à l'envoi, même si un rendu a retiré la cible du DOM entre-temps.
            if (event.composedPath().some(node => node.id === 'explorerRefine' || node.id === 'explorerTaxoBar')) return;
            closeRefine({ restoreFocus: false });
        });
        (() => {
            const host = $('explorerRefine');
            let drag = null;
            if (!host) return;
            host.addEventListener('pointerdown', event => {
                if (!refineSheetMode() || event.target.closest('button') || !event.target.closest('.explorer-refine-grab, .explorer-refine-head')) return;
                drag = { y: event.clientY, t: Date.now(), dy: 0 };
                host.setPointerCapture?.(event.pointerId);
                host.style.transition = 'none';
            });
            host.addEventListener('pointermove', event => {
                if (!drag) return;
                drag.dy = event.clientY - drag.y;
                if (drag.dy > 0) host.style.transform = `translateY(${drag.dy}px)`;
            });
            const end = () => {
                if (!drag) return;
                const { dy, t } = drag;
                drag = null;
                host.style.transition = '';
                const speed = dy / Math.max(1, Date.now() - t);
                if (dy > 90 || (dy > 30 && speed > 0.6)) closeRefine();
                else if (dy < -50) {
                    host.style.transform = '';
                    host.classList.add('is-expanded');
                    host.querySelector('[data-action="refine-expand"]')?.setAttribute('aria-pressed', 'true');
                } else host.style.transform = '';
            };
            host.addEventListener('pointerup', end);
            host.addEventListener('pointercancel', end);
        })();
        const openFilters = () => { syncControls(); renderSheetTaxo(); syncSheetApply(); $('explorerFilters').showModal(); };
        $('explorerFiltersButton').addEventListener('click', openFilters);
        $('explorerFiltersIcon')?.addEventListener('click', openFilters);
        $('explorerFiltersClose').addEventListener('click', () => $('explorerFilters').close());
        const readFilterSheet = () => {
            filters.service = $('explorerService').value.trim();
            filters.territory = $('explorerTerritory').value.trim();
            filters.commune = $('explorerCommune').value.trim();
            filters.urgency = '';
            filters.budget = '';
            filters.area = '';
        };
        // Read the sheet on click, before the dialog closes and can restore the
        // values from when it opened. Otherwise the applied territory is stale.
        document.querySelector('#explorerFilterForm button[value="apply"]')?.addEventListener('click', readFilterSheet, true);
        $('explorerFilterForm').addEventListener('submit', event => {
            event.preventDefault();
            if (event.submitter?.value === 'apply') {
                readFilterSheet();
                search();
            }
            $('explorerFilters').close();
        });
        $('explorerFilters').addEventListener('click', event => { if (event.target === $('explorerFilters')) $('explorerFilters').close(); });
        $('explorerReset').addEventListener('click', () => { $('explorerFilters').close(); reset(); });
        $('explorerTerritoryQuick')?.addEventListener('change', () => {
            filters.territory = $('explorerTerritoryQuick').value;
            filters.commune = '';
            render({ quiet: true, reframe: true });
        });
        $('explorerMapCategoryGrid')?.addEventListener('click', onMapCategoryGridClick);
        $('explorerMapCategoryClose')?.addEventListener('click', closeMapCategorySheet);
        $('explorerMapCategorySheet')?.addEventListener('click', (event) => {
            if (event.target === $('explorerMapCategorySheet')) closeMapCategorySheet();
        });
        $('explorerMapCategorySheet')?.addEventListener('close', () => {
            mapCategorySheetOpen = false;
            document.body.classList.remove('explorer-map-category-sheet-open');
            render({ quiet: true });
        });
        $('explorerFilterForm').addEventListener('input', event => {
            if (event.target.id === 'sheetTradeSearch') { sheetTradeQuery = event.target.value; applySheetTradeFilter(); return; }
            const search = event.target.closest('.explorer-drawer-search');
            if (!search) return;
            const wanted = V2().fold(search.value);
            search.closest('.explorer-drawer-panel').querySelectorAll('.explorer-drawer-option').forEach(option => {
                option.hidden = Boolean(wanted) && !V2().fold(option.textContent).includes(wanted) && !option.classList.contains('is-selected');
            });
        });
        $('explorerFilterForm').addEventListener('click', event => {
            const trigger = event.target.closest('.explorer-drawer-btn');
            const option = event.target.closest('.explorer-drawer-option');
            if (trigger) {
                const panel = trigger.nextElementSibling;
                const willOpen = panel.hidden;
                document.querySelectorAll('#explorerFilterForm .explorer-drawer-panel').forEach(panelNode => {
                    panelNode.hidden = true;
                    panelNode.previousElementSibling?.setAttribute('aria-expanded', 'false');
                });
                panel.hidden = !willOpen;
                trigger.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
                return;
            }
            if (!option) return;
            event.preventDefault();
            const drawer = option.closest('.explorer-drawer');
            const select = $(drawer.dataset.drawer);
            select.value = option.dataset.value;
            select.dispatchEvent(new Event('change'));
            if (drawer.dataset.drawer === 'explorerTerritory' || drawer.dataset.drawer === 'explorerCommune') paintDrawer('explorerTerritory', false);
            if (drawer.dataset.drawer === 'explorerTerritory' || drawer.dataset.drawer === 'explorerCommune') paintDrawer('explorerCommune', false);
            else paintDrawer(drawer.dataset.drawer, false);
            if (drawer.dataset.drawer === 'explorerTerritory' || drawer.dataset.drawer === 'explorerCommune') {
                // Le lieu s'applique tout de suite, comme la catégorie : le bouton du bas ne fait que montrer la liste.
                filters.territory = $('explorerTerritory').value.trim();
                filters.commune = $('explorerCommune').value.trim();
                render({ quiet: true, reframe: true });
            }
        });
        $('explorerSavedArea').addEventListener('click', () => {
            if (!savedArea) return;
            const geo = inferGeography(savedArea);
            filters.territory = geo.territory || '';
            filters.commune = geo.commune || '';
            filters.area = geo.territory || geo.commune ? '' : savedArea;
            $('explorerFilters')?.close();
            search();
        });
        window.addEventListener('lyann_request_created', () => {
            if (mode !== 'annonces') resultsGeneration += 1;
            mode = 'annonces';
            dropForeignResults('annonces');
            search(true);
        });
        document.addEventListener('click', event => {
            const link = event.target.closest && event.target.closest('#tab-annonces, #tab-lyanneurs, [data-explorer-nav="annonces"], [data-explorer-nav="lyanneurs"]');
            if (!link || !document.getElementById('explorer')) return;
            const nextMode = link.id === 'tab-annonces' || link.getAttribute('data-explorer-nav') === 'annonces' ? 'annonces' : 'lyanneurs';
            if (nextMode === mode) {
                event.preventDefault();
                return;
            }
            event.preventDefault();
            switchExplorerMode(nextMode);
        }, true);
        function resumeExplorer() {
            if (catalogReady && Array.isArray(remembered[mode])) {
                if (!cachedRows(mode)) search(false, true);
                else applyMapViewLayout();
                return;
            }
            search(true);
        }
        let resumeQueued = false;
        function queueResume() {
            if (resumeQueued) return;
            resumeQueued = true;
            queueMicrotask(() => { resumeQueued = false; resumeExplorer(); });
        }
        window.addEventListener('pageshow', event => { if (event.persisted) queueResume(); });
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') queueResume();
        });
        // Leaving the page releases the Carte lock. Coming back reapplies it from the current mode.
        window.addEventListener('pagehide', () => {
            document.body.classList.remove('explorer-annonces-map-view', 'explorer-map-category-sheet-open');
        });
        async function refreshSavedArea(id) {
            savedArea = '';
            viewerTerritory = '';
            $('explorerSavedArea').hidden = true;
            if (!id) return;
            try {
                const { data, error } = await window.LYANN_API_CLIENT.getProfile(id);
                if (id !== currentUserId()) return;
                if (!error) {
                    savedArea = data?.city || data?.territory || '';
                    viewerTerritory = data?.territory || '';
                    // The commune already collected by the profile gives a distance
                    // reference without ever prompting for device location.
                    window.LYANN_GEO?.setViewerLocation(data?.city, data?.territory);
                }
                $('explorerSavedArea').hidden = !savedArea;
            } catch (_) { /* Optional saved location must not block public discovery. */ }
        }
        (async () => {
            if (!params.has('territory') && !params.has('commune') && filters.area) Object.assign(filters, inferGeography(filters.area));
            syncControls();
            const bootMode = mode;
            const bootEpoch = window.__lyannNavEpoch || 0;
            const firstSearch = search();
            await window.LYANN_AUTH_STATE?.ready?.();
            let identity = currentUserId() || null;
            window.LYANN_AUTH_STATE?.subscribe(state => {
                if (state.status !== 'ready' || state.userId === identity) return;
                identity = state.userId;
                refreshSavedArea(identity);
                search(true);
            }, {immediate:false});
            await refreshSavedArea(identity);
            await firstSearch;
            if (catalogReady && mode === bootMode && (window.__lyannNavEpoch || 0) === bootEpoch) {
                const box = $('explorerResults');
                if (!box || !box.dataset.resultsMode || box.dataset.resultsMode === mode) render({ quiet: true });
            }
            if (params.get('openLyann')) {
                const request = records.find(r => r.id === params.get('openLyann'));
                if (mode === 'annonces' && request) window.openLyannDetailModal(request.id, request);
            }
        })();
        if (window.LYANN_PULL_TO_REFRESH) {
            window.LYANN_PULL_TO_REFRESH.attach(document, () => {
                const box = $('explorerResults');
                if (box && box.getAttribute('aria-busy') === 'true') return;
                return search(true, true);
            });
        }
        window.LYANN_EXPLORER = { refresh: () => search(true), switchMode: switchExplorerMode };
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
