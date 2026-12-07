/* LYANN — Carte des besoins V1.
 *
 * Affiche les annonces publiques déjà chargées par l'explorateur, regroupées par
 * commune. Un repère représente une commune (son centre officiel, issu de
 * commune-geo.js), jamais l'adresse d'un membre : aucune coordonnée n'est lue sur
 * l'annonce, aucune adresse n'est géocodée, aucune position n'est demandée.
 * Une annonce dont la commune est inconnue ou ambiguë n'a pas de repère et reste
 * consultable dans la liste.
 *
 * Leaflet / MapLibre sont chargés à la demande, une seule fois par page.
 */
(function () {
    'use strict';

    const root = typeof window !== 'undefined' ? window : globalThis;
    const MAX_PINS = 120;
    const TERRITORY_BOUNDS = Object.freeze({
        guadeloupe: { south: 15.83, north: 16.52, west: -61.82, east: -61.00 },
        martinique: { south: 14.38, north: 14.90, west: -61.24, east: -60.81 },
        guyane: { south: 2.10, north: 5.78, west: -54.60, east: -51.60 },
        reunion: { south: -21.40, north: -20.87, west: 55.20, east: 55.84 },
        'saint-martin': { south: 18.00, north: 18.13, west: -63.16, east: -62.97 }
    });
    const VENDOR = Object.freeze({
        leafletCss: 'vendor/leaflet/leaflet.css?v=1.9.4',
        maplibreCss: 'vendor/maplibre/maplibre-gl.css?v=5.6.1',
        leaflet: 'vendor/leaflet/leaflet.js?v=1.9.4',
        maplibre: 'vendor/maplibre/maplibre-gl.js?v=5.6.1',
        bridge: 'vendor/maplibre/leaflet-maplibre-gl.js?v=0.1.4'
    });
    // Même version de style que Bokantaj : le fichier est déjà en cache.
    const STYLE_PATH = 'assets/maps/lyann-liberty.json?v=20261115-pastel-v4';
    const GLYPHS_PATH = 'assets/maps/glyphs/';

    /* ---------- Données (pures, testables sans navigateur) ---------- */

    // Mêmes règles que la liste publique (API /v1/explorer/requests et Découvrir).
    function eligibleRequest(row) {
        if (!row || !row.id) return false;
        if (row.visibility && row.visibility !== 'PUBLIC') return false;
        if (row.status && row.status !== 'OPEN') return false;
        if (row.safety_status && row.safety_status !== 'SAFE') return false;
        if (row.target_user_id) return false;
        if (row.classification_status && !['CLASSIFIED', 'UNCLASSIFIED'].includes(row.classification_status)) return false;
        if (row.public_moderation_status != null && row.public_moderation_status !== 'approved') return false;
        return true;
    }

    // Seule source de position : le centre de commune du jeu de données officiel,
    // trouvé par correspondance exacte du nom. Une adresse libre ne correspond à
    // aucune commune et n'est donc jamais placée ; un nom présent dans plusieurs
    // territoires sans code reste ambigu et n'est pas placé non plus.
    function communeOf(row, geo) {
        const text = String(row?.location || '').trim();
        if (!text || !geo || typeof geo.coordinatesFor !== 'function') return null;
        const hint = row?.territory || row?.territory_label || '';
        const coords = geo.coordinatesFor(text, hint);
        if (!Array.isArray(coords) || !Number.isFinite(coords[0]) || !Number.isFinite(coords[1])) return null;
        const parsed = typeof geo.parseLocation === 'function' ? geo.parseLocation(text, hint) : null;
        const label = text.replace(/\s*\([^)]*\)\s*/g, '').trim();
        if (!label) return null;
        return { key: `${coords[0]},${coords[1]}`, code: parsed?.code || null, label, lat: coords[0], lng: coords[1] };
    }

    function groupByCommune(rows, geo, maxPins = MAX_PINS) {
        const seen = new Set();
        const byKey = new Map();
        let total = 0;
        for (const row of Array.isArray(rows) ? rows : []) {
            if (!eligibleRequest(row) || seen.has(row.id)) continue;
            seen.add(row.id);
            total += 1;
            const commune = communeOf(row, geo);
            if (!commune) continue;
            if (!byKey.has(commune.key)) byKey.set(commune.key, { ...commune, items: [] });
            byKey.get(commune.key).items.push(row);
        }
        const all = [...byKey.values()].sort((a, b) => b.items.length - a.items.length || a.label.localeCompare(b.label, 'fr'));
        const groups = all.slice(0, maxPins);
        const mapped = groups.reduce((sum, group) => sum + group.items.length, 0);
        return { groups, total, mapped, unmapped: total - mapped };
    }

    // Territoire d'un point : boîtes des territoires d'outre-mer, sinon Hexagone, sinon « autre ».
    function territoryOfPoint(lat, lng) {
        for (const [key, box] of Object.entries(TERRITORY_BOUNDS)) {
            if (lat >= box.south && lat <= box.north && lng >= box.west && lng <= box.east) return key;
        }
        if (lat >= 41 && lat <= 51.5 && lng >= -5.5 && lng <= 10) return 'hexagone';
        return 'autre';
    }

    // Communes du territoire qui compte le plus d'annonces (les annonces, pas les communes, font le poids).
    function dominantTerritoryGroups(groups) {
        const weight = new Map();
        const list = Array.isArray(groups) ? groups : [];
        list.forEach((group) => {
            const key = territoryOfPoint(group.lat, group.lng);
            weight.set(key, (weight.get(key) || 0) + group.items.length);
        });
        const dominant = [...weight.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
        return list.filter((group) => territoryOfPoint(group.lat, group.lng) === dominant);
    }

    function escapeHtml(value) {
        return String(value ?? '').replace(/[&<>"']/g, (c) => ({
            '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
        })[c]);
    }

    function countLabel(count) {
        return `${count} annonce${count > 1 ? 's' : ''}`;
    }

    function resolveTerritoryKey(area) {
        const text = String(area || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
        if (text.includes('saint-martin') || text.includes('saint martin') || text.includes('sint maarten') || text.includes('(978)')) return 'saint-martin';
        if (text.includes('martinique') || text.includes('(972)')) return 'martinique';
        if (text.includes('guyane') || text.includes('(973)')) return 'guyane';
        if (text.includes('reunion') || text.includes('(974)')) return 'reunion';
        if (text.includes('guadeloupe') || text.includes('(971)')) return 'guadeloupe';
        return '';
    }

    function categoryText(row, format, leaves, index) {
        const tax = root.LYANN_MARKETPLACE_TAXONOMY;
        const fromNode = tax && typeof tax.categoryLabel === 'function' ? tax.categoryLabel(row, { index: index || root.LYANN_TAXONOMY_INDEX, leaves }) : '';
        const line = format.categoryLine && format.categoryLine(row, leaves);
        const readable = line && !/^g[ée]n[ée]ral$/i.test(String(line).trim()) ? String(line).trim() : '';
        if (fromNode || readable) return fromNode || readable;
        const raw = String(row.category || '').trim();
        if (raw && !/^g[ée]n[ée]ral$/i.test(raw)) return raw;
        const id = row._v2Family || (familiesApiSafe(row, leaves));
        const meta = root.LYANN_MAP_CATEGORY_FAMILIES && id ? root.LYANN_MAP_CATEGORY_FAMILIES.familyMeta(id) : null;
        return meta && meta.label ? meta.label : '';
    }

    function familiesApiSafe(row, leaves) {
        const api = root.LYANN_MAP_CATEGORY_FAMILIES;
        return api && typeof api.familyForRow === 'function' ? api.familyForRow(row, leaves) : '';
    }

    // Une fiche par annonce : catégorie, titre, commune, prix, action.
    function renderPanel(group, deps = {}) {
        const format = deps.format || {};
        const leaves = deps.leaves || [];
        const items = group.items.map((row) => {
            const category = categoryText(row, format, leaves, deps.index);
            const title = (format.shortTitle && format.shortTitle(row.title)) || row.title || 'Annonce';
            const price = (format.priceLabel && format.priceLabel(row)) || 'Les Lyanneurs me proposent leurs prix';
            return `<li class="needs-map-item">
                ${category ? `<p class="needs-map-cat">${escapeHtml(category)}</p>` : ''}
                <h4 class="needs-map-item-title">${escapeHtml(title)}</h4>
                <p class="needs-map-meta"><span>${escapeHtml(group.label)}</span><span class="needs-map-price">${escapeHtml(price)}</span></p>
                <button type="button" class="btn btn-primary needs-map-open" data-needs-map-open="${escapeHtml(row.id)}">Voir l'annonce →</button>
            </li>`;
        }).join('');
        return `<div class="needs-map-panel-handle" aria-hidden="true"></div><header class="needs-map-panel-head">
                <div><h3 class="needs-map-panel-title">${escapeHtml(group.label)}</h3><p class="needs-map-panel-count">${countLabel(group.items.length)}</p></div>
                <button type="button" class="needs-map-close" data-needs-map-close aria-label="Fermer la liste de ${escapeHtml(group.label)}">×</button>
            </header>
            <ul class="needs-map-list">${items}</ul>`;
    }

    /* ---------- Chargement à la demande de Leaflet / MapLibre ---------- */

    let librariesPromise = null;

    function loadStyle(href) {
        const name = href.split('?')[0];
        if ([...document.querySelectorAll('link[rel="stylesheet"]')].some((l) => (l.getAttribute('href') || '').split('?')[0] === name)) return;
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = href;
        document.head.appendChild(link);
    }

    function loadScript(src, isReady) {
        if (isReady()) return Promise.resolve();
        const name = src.split('?')[0];
        const existing = [...document.querySelectorAll('script[src]')].find((s) => (s.getAttribute('src') || '').split('?')[0] === name);
        return new Promise((resolve, reject) => {
            const script = existing || document.createElement('script');
            const done = () => (isReady() ? resolve() : reject(new Error('Bibliothèque de carte indisponible')));
            script.addEventListener('load', done, { once: true });
            script.addEventListener('error', () => reject(new Error('Bibliothèque de carte indisponible')), { once: true });
            if (!existing) {
                script.src = src;
                script.async = false;
                document.head.appendChild(script);
            }
        });
    }

    function ensureMapLibraries() {
        if (root.L && root.L.maplibreGL) return Promise.resolve();
        if (!librariesPromise) {
            loadStyle(VENDOR.leafletCss);
            loadStyle(VENDOR.maplibreCss);
            librariesPromise = loadScript(VENDOR.leaflet, () => Boolean(root.L && root.L.map))
                .then(() => loadScript(VENDOR.maplibre, () => Boolean(root.maplibregl)))
                .then(() => loadScript(VENDOR.bridge, () => Boolean(root.L && root.L.maplibreGL)))
                .catch((error) => { librariesPromise = null; throw error; });
        }
        return librariesPromise;
    }

    /* ---------- Vue ---------- */

    function reduceMotion() {
        return Boolean(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches);
    }

    function addBasemap(map, canvas, notice) {
        let layer = null;
        let timer = null;
        let failed = false;
        const setNotice = (text, retry) => {
            notice.hidden = false;
            notice.replaceChildren(document.createTextNode(text));
            if (retry) {
                const button = document.createElement('button');
                button.type = 'button';
                button.textContent = 'Réessayer';
                button.addEventListener('click', load);
                notice.append(' ', button);
            }
        };
        const basemapPainted = (gl) => {
            try {
                return Boolean(gl && gl.isStyleLoaded() && gl.getStyle());
            } catch (_) {
                return false;
            }
        };
        const markReady = (gl) => {
            if (!basemapPainted(gl)) return false;
            clearTimeout(timer);
            failed = false;
            notice.hidden = true;
            canvas.dataset.basemap = 'ready';
            return true;
        };
        const fail = () => {
            // A missing glyph or one tile still leaves the basemap on screen.
            if (layer && markReady(layer.getMaplibreMap())) return;
            failed = true;
            clearTimeout(timer);
            canvas.dataset.basemap = 'error';
            setNotice('Fond de carte indisponible.', true);
        };
        function load() {
            clearTimeout(timer);
            failed = false;
            canvas.dataset.basemap = 'loading';
            setNotice('La carte arrive…');
            if (layer) { map.removeLayer(layer); layer = null; }
            const configured = root.LYANN_MAP_STYLE_URL;
            const custom = typeof configured === 'string' && /^https:\/\//.test(configured);
            const stylePromise = custom ? Promise.resolve(configured)
                : fetch(new URL(STYLE_PATH, document.baseURI).href, { credentials: 'same-origin' })
                    .then((response) => {
                        if (!response.ok) throw new Error('style');
                        return response.json();
                    })
                    .then((style) => {
                        if (!style || !Array.isArray(style.layers) || !style.sources?.openmaptiles) throw new Error('style');
                        style.glyphs = new URL(GLYPHS_PATH, document.baseURI).href + '{fontstack}/{range}.pbf';
                        return style;
                    });
            stylePromise.then((style) => {
                if (failed || !map._mapPane) return;
                layer = root.L.maplibreGL({ style, interactive: false, attributionControl: false }).addTo(map);
                const gl = layer.getMaplibreMap();
                const settle = () => { markReady(gl); };
                gl.on('error', settle);
                gl.on('idle', settle);
            }).catch(fail);
            timer = setTimeout(fail, 15000);
        }
        map.on('unload', () => clearTimeout(timer));
        load();
    }

    function mount(host, options = {}) {
        const geo = options.geo || root.LYANN_GEO;
        const format = () => root.LYANN_ANNONCE_FORMAT || {};
        let destroyed = false;
        let token = 0;
        let map = null;
        let markerLayer = null;
        let observer = null;
        let rowsById = new Map();
        let groupsByKey = new Map();
        let leaves = [];
        let taxonomyIndex = null;
        let selectedKey = null;
        let paintedSignature = '';
        let framedSignature = '';
        let userMovedMap = false;
        let framingNow = false;
        let lastTerritoryKey = '';
        const markers = new Map();

        host.innerHTML = `<div class="needs-map" data-state="loading">
            <p class="needs-map-summary" role="status" aria-live="polite" hidden></p>
            <div class="needs-map-stage" hidden>
                <div class="needs-map-canvas" role="region" aria-label="Carte des besoins par commune"></div>
                <button type="button" class="needs-map-categories-btn" data-needs-map-categories aria-haspopup="dialog" aria-controls="explorerMapCategorySheet">
                    <i class="ph ph-sliders-horizontal" aria-hidden="true"></i><span>Catégories</span>
                    <span class="needs-map-categories-badge" hidden aria-hidden="true"></span>
                </button>
                <section class="needs-map-panel" hidden tabindex="-1" aria-live="polite"></section>
            </div>
            <div class="needs-map-state" role="status"></div>
        </div>`;
        const shell = host.firstElementChild;
        const summary = shell.querySelector('.needs-map-summary');
        const stage = shell.querySelector('.needs-map-stage');
        const canvas = shell.querySelector('.needs-map-canvas');
        const panel = shell.querySelector('.needs-map-panel');
        const stateBox = shell.querySelector('.needs-map-state');
        const notice = document.createElement('div');
        notice.className = 'needs-map-basemap-notice';
        notice.setAttribute('role', 'status');

        function showState(kind, html) {
            shell.dataset.state = kind;
            stateBox.hidden = false;
            stateBox.innerHTML = html;
            stage.hidden = true;
            summary.hidden = true;
            closePanel(false);
        }

        function showMap() {
            shell.dataset.state = 'ready';
            stateBox.hidden = true;
            stateBox.replaceChildren();
            stage.hidden = false;
        }

        const listButton = '<button type="button" class="btn btn-outline" data-needs-map-list>Voir la liste</button>';

        function setLoading() {
            token += 1;
            showState('loading', '<p class="needs-map-state-title">Chargement de la carte…</p><p>Les besoins publics arrivent.</p>');
        }

        function closePanel(restoreFocus = true) {
            const previous = selectedKey;
            selectedKey = null;
            panel.hidden = true;
            panel.replaceChildren();
            if (previous && markers.has(previous)) {
                const element = markers.get(previous).getElement?.();
                element?.classList.remove('is-selected');
                if (restoreFocus) element?.focus?.({ preventScroll: true });
            }
        }

        function openGroup(group, shouldCenter = true) {
            if (selectedKey && markers.has(selectedKey)) markers.get(selectedKey).getElement?.()?.classList.remove('is-selected');
            selectedKey = group.key;
            markers.get(group.key)?.getElement?.()?.classList.add('is-selected');
            panel.innerHTML = renderPanel(group, { format: format(), leaves, index: taxonomyIndex });
            panel.hidden = false;
            panel.scrollTop = 0;
            if (map && shouldCenter) {
                const bottomSheet = root.matchMedia && root.matchMedia('(max-width: 799px)').matches;
                const target = root.L.latLng(group.lat, group.lng);
                const zoom = map.getZoom();
                let center = target;
                if (bottomSheet) {
                    // Le panneau occupe le bas de la carte : le repère reste visible au-dessus.
                    const point = map.project(target, zoom);
                    point.y += Math.round(map.getSize().y * 0.22);
                    center = map.unproject(point, zoom);
                }
                map.setView(center, zoom, { animate: !reduceMotion() });
            }
            panel.focus({ preventScroll: true });
        }

        const familiesApi = () => root.LYANN_MAP_CATEGORY_FAMILIES;

        function groupVisualFamily(items) {
            const api = familiesApi();
            if (!api) return 'mixed';
            const counts = new Map();
            items.forEach((row) => {
                const id = api.familyForRow(row, leaves);
                counts.set(id, (counts.get(id) || 0) + 1);
            });
            if (counts.size !== 1) return 'mixed';
            return [...counts.keys()][0];
        }

        function pinFaceHtml(group) {
            const pins = root.LYANN_MAP_PIN_STYLES;
            const count = group.items.length;
            if (pins && typeof pins.faceHtml === 'function') {
                return pins.faceHtml(pins.styleIdForItems(group.items, leaves), count);
            }
            const visual = groupVisualFamily(group.items) || 'mixed';
            return `<span class="needs-map-pin-face is-pin-${visual}${count > 1 ? ' has-count' : ''}" aria-hidden="true">${count > 1 ? `<span class="needs-map-pin-count">${count}</span>` : ''}</span>`;
        }

        function ensureMap() {
            if (map) return;
            const L = root.L;
            map = L.map(canvas, {
                zoomControl: false, scrollWheelZoom: false, minZoom: 3, maxZoom: 16,
                touchZoom: true, bounceAtZoomLimits: false, worldCopyJump: false,
                zoomAnimation: !reduceMotion(), fadeAnimation: !reduceMotion(), markerZoomAnimation: !reduceMotion()
            }).setView([16.25, -61.55], 10);
            L.control.zoom({ position: 'topleft', zoomInTitle: 'Zoomer', zoomOutTitle: 'Dézoomer' }).addTo(map);
            map.attributionControl.setPrefix(false);
            map.attributionControl.addAttribution('<a href="https://openfreemap.org/" target="_blank" rel="noopener noreferrer">OpenFreeMap</a> · <a href="https://openmaptiles.org/" target="_blank" rel="noopener noreferrer">© OpenMapTiles</a> · <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap</a>');
            canvas.append(notice);
            L.DomEvent.disableClickPropagation(notice);
            L.DomEvent.disableScrollPropagation(notice);
            addBasemap(map, canvas, notice);
            markerLayer = L.layerGroup().addTo(map);
            map.on('click', () => { if (selectedKey) closePanel(false); });
            map.on('dragend', () => { userMovedMap = true; });
            map.on('zoomend', () => { if (!framingNow) userMovedMap = true; });
            if (typeof root.ResizeObserver === 'function') {
                observer = new root.ResizeObserver(() => { if (map && !stage.hidden) map.invalidateSize({ animate: false }); });
                observer.observe(stage);
            }
        }

        function frame(groups, territoryKey) {
            const L = root.L;
            const boundsDef = territoryKey && TERRITORY_BOUNDS[territoryKey];
            if (boundsDef) {
                const bounds = L.latLngBounds([[boundsDef.south, boundsDef.west], [boundsDef.north, boundsDef.east]]);
                framingNow = true;
                map.fitBounds(bounds, { maxZoom: 11, animate: false, paddingTopLeft: [16, 16], paddingBottomRight: [16, 16] });
                framingNow = false;
                return;
            }
            // Cadre le territoire le plus représenté : mélanger l'Hexagone et l'outre-mer
            // ne doit pas dézoomer sur le monde entier. Toutes les communes d'un même
            // territoire restent dans le cadre (une commune sans code n'est pas un territoire à elle seule).
            const subset = dominantTerritoryGroups(groups);
            const bounds = L.latLngBounds(subset.map((group) => [group.lat, group.lng]));
            if (!bounds.isValid()) return;
            // Marges : épingles (≈ 44 px de haut) au-dessus du point, bouton « Catégories » en bas à gauche.
            // Un quart de niveau de zoom pour le cadrage seulement : les communes remplissent la carte au lieu de flotter au centre.
            const snap = map.options.zoomSnap;
            map.options.zoomSnap = 0.25;
            framingNow = true;
            map.fitBounds(bounds.pad(0.1), { maxZoom: 12, animate: false, paddingTopLeft: [28, 56], paddingBottomRight: [28, 64] });
            framingNow = false;
            map.options.zoomSnap = snap;
        }

        function paint(groups) {
            const L = root.L;
            markerLayer.clearLayers();
            markers.clear();
            groups.forEach((group) => {
                const count = group.items.length;
                const name = `${group.label} : ${countLabel(count)}`;
                const icon = L.divIcon({
                    className: 'needs-map-pin',
                    html: pinFaceHtml(group),
                    iconSize: [48, 48], iconAnchor: [24, 46]
                });
                const marker = L.marker([group.lat, group.lng], { icon, title: name, alt: name, keyboard: true, riseOnHover: true });
                marker.addTo(markerLayer);
                // The visible badge is only a count: the accessible name carries the commune.
                marker.getElement()?.setAttribute('role', 'button');
                marker.getElement()?.setAttribute('aria-label', name);
                marker.getElement()?.addEventListener('keydown', (event) => {
                    if (event.key !== 'Enter' && event.key !== ' ') return;
                    event.preventDefault();
                    event.stopPropagation();
                    marker.fire('click');
                });
                marker.on('click', (event) => {
                    if (event.originalEvent) L.DomEvent.stopPropagation(event.originalEvent);
                    openGroup(groupsByKey.get(group.key) || group);
                });
                markers.set(group.key, marker);
            });
        }

        function update(data = {}) {
            const current = ++token;
            leaves = data.leaves || [];
            taxonomyIndex = data.index || root.LYANN_TAXONOMY_INDEX || null;
            let rows = Array.isArray(data.rows) ? data.rows : [];
            const api = familiesApi();
            if (api && Array.isArray(data.mapFamilyFilter) && data.mapFamilyFilter.length > 0
                && data.mapFamilyFilter.length < api.FAMILIES.length) {
                rows = api.filterRowsByFamilies(rows, data.mapFamilyFilter, leaves);
            }
            const pinStyle = data.mapPinStyle || '';
            if (pinStyle && root.LYANN_MAP_PIN_STYLES) rows = root.LYANN_MAP_PIN_STYLES.filterRows(rows, pinStyle, leaves);
            let result = groupByCommune(rows, geo);
            const selectedTerritory = resolveTerritoryKey(data.territory || data.area || '');
            if (selectedTerritory) {
                const groups = result.groups.filter((group) => territoryOfPoint(group.lat, group.lng) === selectedTerritory);
                const mapped = groups.reduce((sum, group) => sum + group.items.length, 0);
                result = { ...result, groups, mapped, unmapped: Math.max(0, result.total - mapped) };
            }
            const categoriesBtn = shell.querySelector('[data-needs-map-categories]');
            const badge = shell.querySelector('.needs-map-categories-badge');
            if (categoriesBtn) {
                categoriesBtn.classList.toggle('has-active-filters', Boolean(pinStyle));
                categoriesBtn.setAttribute('aria-expanded', data.categorySheetOpen ? 'true' : 'false');
            }
            if (badge) {
                badge.hidden = true;
                badge.textContent = '';
            }

            if (!result.total && rows.length === 0 && Array.isArray(data.rows) && data.rows.length > 0) {
                showState('empty-filter', `<p class="needs-map-state-title">Aucune annonce dans cette catégorie pour le moment.</p>
                    <p>Essayez d'autres catégories ou réinitialisez les filtres.</p>
                    <div class="needs-map-actions"><button type="button" class="btn btn-primary" data-needs-map-clear-categories>Réinitialiser les filtres</button>${listButton}</div>`);
                return;
            }
            rowsById = new Map();
            groupsByKey = new Map();
            result.groups.forEach((group) => {
                groupsByKey.set(group.key, group);
                group.items.forEach((row) => rowsById.set(String(row.id), row));
            });

            if (!result.total) {
                showState('empty', `<p class="needs-map-state-title">Aucune annonce pour ces filtres.</p>
                    <p>Modifiez la recherche ou consultez toute la liste.</p>
                    <div class="needs-map-actions"><button type="button" class="btn btn-outline" data-needs-map-reset>Modifier les filtres</button>${listButton}</div>`);
                return;
            }
            if (!result.mapped) {
                const signedIn = Boolean(root.LYANN_AUTH_STATE?.getSnapshot?.().userId);
                showState('unmapped', `<p class="needs-map-state-title">${result.total > 1 ? `${result.total} annonces sont disponibles, sans commune précise.` : 'Une annonce est disponible, sans commune précise.'}</p>
                    <p>${signedIn ? 'Elles restent consultables dans la liste.' : 'Connectez-vous pour voir les besoins commune par commune. Ils restent consultables dans la liste.'}</p>
                    <div class="needs-map-actions">${signedIn ? '' : '<button type="button" class="btn btn-primary" data-needs-map-login>Se connecter</button>'}${listButton}</div>`);
                return;
            }

            const territoryKey = selectedTerritory;
            if (data.reframe === true) {
                if (territoryKey && territoryKey !== lastTerritoryKey) {
                    userMovedMap = false;
                    lastTerritoryKey = territoryKey;
                } else if (!territoryKey) {
                    userMovedMap = false;
                }
            }
            const signature = result.groups.map((group) => `${group.key}:${group.items.map((row) => row.id).join(',')}`).join('|');
            // Une ligne courte : le détail des annonces sans commune reste dans la liste.
            const note = result.unmapped ? ` · +${result.unmapped} dans la liste` : '';
            ensureMapLibraries().then(() => {
                if (destroyed || current !== token) return;
                showMap();
                summary.textContent = `${countLabel(result.mapped)} sur la carte${note}`;
                summary.hidden = false;
                ensureMap();
                map.invalidateSize({ animate: false });
                if (signature !== paintedSignature) {
                    paintedSignature = signature;
                    paint(result.groups);
                }
                const framing = territoryKey || result.groups.map((group) => group.key).sort().join('|');
                if (!userMovedMap && (data.reframe === true || framing !== framedSignature)) {
                    framedSignature = framing;
                    frame(result.groups, territoryKey);
                }
                // Une commune sélectionnée qui disparaît des filtres referme le panneau ;
                // sinon la liste de la commune se met à jour.
                if (selectedKey) {
                    const group = groupsByKey.get(selectedKey);
                    if (group) {
                        markers.get(selectedKey)?.getElement?.()?.classList.add('is-selected');
                        panel.innerHTML = renderPanel(group, { format: format(), leaves, index: taxonomyIndex });
                    } else closePanel(false);
                }
            }).catch(() => {
                if (destroyed || current !== token) return;
                showState('error', `<p class="needs-map-state-title">La carte n'a pas pu s'ouvrir.</p>
                    <p>Vérifiez votre connexion. Les annonces restent disponibles dans la liste.</p>
                    <div class="needs-map-actions"><button type="button" class="btn btn-primary" data-needs-map-retry>Réessayer</button>${listButton}</div>`);
            });
        }

        let lastData = null;
        const originalUpdate = update;
        const trackedUpdate = (data) => { lastData = data; return originalUpdate(data); };

        function onClick(event) {
            const button = event.target.closest('button');
            if (!button || !shell.contains(button)) return;
            if (button.hasAttribute('data-needs-map-open')) {
                const row = rowsById.get(button.getAttribute('data-needs-map-open'));
                if (!row) return;
                if (typeof options.onOpen === 'function') options.onOpen(row);
                else root.location.href = `results.html?mode=annonces&openLyann=${encodeURIComponent(row.id)}`;
            } else if (button.hasAttribute('data-needs-map-close')) {
                closePanel(true);
            } else if (button.hasAttribute('data-needs-map-list')) {
                options.onShowList?.();
            } else if (button.hasAttribute('data-needs-map-reset')) {
                options.onReset?.();
            } else if (button.hasAttribute('data-needs-map-retry')) {
                if (lastData) trackedUpdate(lastData);
            } else if (button.hasAttribute('data-needs-map-login')) {
                document.querySelector('.open-login-trigger')?.click();
            } else if (button.hasAttribute('data-needs-map-categories')) {
                options.onCategoriesOpen?.();
            } else if (button.hasAttribute('data-needs-map-clear-categories')) {
                options.onClearCategoryFilter?.();
            }
        }
        function onKeydown(event) {
            if (event.key === 'Escape' && selectedKey) {
                event.stopPropagation();
                closePanel(true);
            }
        }
        shell.addEventListener('click', onClick);
        shell.addEventListener('keydown', onKeydown);

        function destroy() {
            destroyed = true;
            token += 1;
            shell.removeEventListener('click', onClick);
            shell.removeEventListener('keydown', onKeydown);
            observer?.disconnect();
            observer = null;
            markers.clear();
            if (map) { map.remove(); map = null; }
            markerLayer = null;
            host.replaceChildren();
        }

        setLoading();
        return { setLoading, update: trackedUpdate, destroy, closePanel: () => closePanel(false) };
    }

    const api = Object.freeze({
        eligibleRequest, communeOf, groupByCommune, renderPanel, resolveTerritoryKey,
        ensureMapLibraries, mount, MAX_PINS, TERRITORY_BOUNDS, territoryOfPoint, dominantTerritoryGroups
    });
    root.LYANN_NEEDS_MAP = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
