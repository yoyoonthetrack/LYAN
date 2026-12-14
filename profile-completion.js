/**
 * LYANN - Interactive Profile Completion Wizard & Persistence Logic
 * Dynamic 3-level Territorial Hierarchy (Territoire -> Île / Zone -> Commune)
 * Strict Real Supabase DB Persistence & Multi-Platform Validation
 */

(function() {
    // Canonical Territorial Dataset for DOM & Métropole
    const LYANN_TERRITORY_DATASET = {
        "Guadeloupe (971)": {
            "Grande-Terre": [
                "Les Abymes", "Anse-Bertrand", "Le Gosier", "Le Moule", "Morne-à-l'Eau",
                "Petit-Canal", "Pointe-à-Pitre", "Port-Louis", "Saint-François", "Sainte-Anne"
            ],
            "Basse-Terre": [
                "Baie-Mahault", "Baillif", "Basse-Terre", "Bouillante", "Capesterre-Belle-Eau",
                "Deshaies", "Gourbeyre", "Goyave", "Lamentin", "Petit-Bourg",
                "Pointe-Noire", "Saint-Claude", "Sainte-Rose", "Trois-Rivières", "Vieux-Fort", "Vieux-Habitants"
            ],
            "Marie-Galante": [
                "Capesterre-de-Marie-Galante", "Grand-Bourg", "Saint-Louis"
            ],
            "Les Saintes": [
                "Terre-de-Haut", "Terre-de-Bas"
            ],
            "La Désirade": [
                "La Désirade"
            ]
        },
        "Martinique (972)": {
            "Centre-Martinique": ["Fort-de-France", "Le Lamentin", "Schoelcher", "Saint-Joseph", "Ducos"],
            "Nord-Caraïbe": ["Le Carbet", "Case-Pilote", "Bellefontaine", "Saint-Pierre", "Le Prêcheur", "Le Morne-Rouge", "Le Morne-Vert", "Fonds-Saint-Denis"],
            "Nord-Atlantique": ["Sainte-Marie", "La Trinité", "Le Robert", "Gros-Morne", "Ajoupa-Bouillon", "Basse-Pointe", "Macouba", "Grand'Rivière", "Le Lorrain", "Le Marigot"],
            "Sud-Martinique": ["Les Trois-Îlets", "Le Diamant", "Sainte-Luce", "Le Marin", "Sainte-Anne", "Les Anses-d'Arlet", "Rivière-Salée", "Rivière-Pilote", "Le François", "Le Vauclin", "Saint-Esprit"]
        },
        "Guyane (973)": {
            "Littoral / Centre": ["Cayenne", "Matoury", "Rémire-Montjoly", "Kourou", "Macouria", "Montsinéry-Tonnegrande", "Iracoubo", "Sinnamary"],
            "Est / Oyapock": ["Saint-Georges", "Ouanary", "Roura", "Régina", "Camopi"],
            "Ouest / Maroni": ["Saint-Laurent-du-Maroni", "Mana", "Awala-Yalimapo", "Apatou", "Grand-Santi", "Papaichton", "Maripasoula"],
            "Intérieur": ["Saül", "Saint-Élie"]
        },
        "La Réunion (974)": {
            "Nord": ["Saint-Denis", "Sainte-Marie", "Sainte-Suzanne"],
            "Ouest": ["Saint-Paul", "Le Port", "La Possession", "Trois-Bassins", "Saint-Leu", "Les Avirons", "L'Étang-Salé"],
            "Sud": ["Saint-Pierre", "Le Tampon", "Saint-Joseph", "Saint-Philippe", "Petite-Île", "Entre-Deux", "Cilaos", "Saint-Louis"],
            "Est": ["Saint-Benoît", "Bras-Panon", "Saint-André", "Salazie", "Plaine-des-Palmistes", "Sainte-Rose"]
        },
        "Saint-Martin (978)": {
            "Partie française": ["Marigot", "Grand-Case", "Orient Bay", "Quartier-d'Orléans", "Saint-Jean"],
            "Partie néerlandaise": ["Philipsburg", "Simpson Bay", "Cole Bay"]
        }
    };

    window.LYANN_TERRITORY_DATASET = LYANN_TERRITORY_DATASET;

    function territoryKeyFromHint(hint) {
        const text = String(hint || '');
        const coded = text.match(/\b(97\d)\b/);
        const folded = text.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        const code = coded ? coded[1]
            : (folded.includes('saint-martin') || folded.includes('saint martin') || folded.includes('sint maarten')) ? '978'
            : folded.includes('guadeloupe') ? '971'
            : folded.includes('martinique') ? '972'
            : folded.includes('guyane') ? '973'
            : folded.includes('reunion') ? '974'
            : '';
        if (!code) return '';
        return Object.keys(LYANN_TERRITORY_DATASET).find((key) => key.includes('(' + code + ')')) || '';
    }
    window.lyannTerritoryKeyFromHint = territoryKeyFromHint;

    function findTerritoryAndIslandForCommune(communeStr, territoryHint) {
        if (!communeStr) return null;
        const preferred = territoryKeyFromHint(territoryHint);
        const names = Object.keys(LYANN_TERRITORY_DATASET);

        const fold = (value) => String(value || '')
            .replace(/\s*\([^)]*\)\s*/g, ' ')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, ' ')
            .trim();
        const bare = (value) => fold(value).replace(/^(le|la|les|l|du|de|des) /, '');
        const wanted = fold(communeStr);
        const wantedBare = bare(communeStr);
        const hits = [];

        for (const terrName of names) {
            const islands = LYANN_TERRITORY_DATASET[terrName];
            for (const [islandName, communes] of Object.entries(islands)) {
                for (const c of communes) {
                    if (fold(c) === wanted || bare(c) === wantedBare) {
                        hits.push({ territory: terrName, island: islandName, commune: c });
                    }
                }
            }
        }
        if (preferred) return hits.find((hit) => hit.territory === preferred) || null;
        const territories = new Set(hits.map((hit) => hit.territory));
        return territories.size === 1 ? hits[0] : null;
    }
    window.findTerritoryAndIslandForCommune = findTerritoryAndIslandForCommune;

    function initProfileCompletion() {
        if (['tdktfbtqceldlaeqjtow','bmbmdnytctdxktwjmmqn'].includes(window.LYANN_SUPABASE_LOCK) && !document.querySelector('script[data-lyann-skills-v2]')) {
            // L'éditeur V2 a besoin du référentiel et de son vocabulaire, absents des pages hors Explorer.
            const chain = [
                !window.LYANN_MARKETPLACE_TAXONOMY && 'marketplace-taxonomy.js?v=20261201a',
                !window.LYANN_TAXONOMY_UX && 'taxonomy-ux.js?v=20261111a',
                'profile-skills-v2.js?v=20261201b'
            ].filter(Boolean);
            const loadNext = () => {
                const src = chain.shift();
                const loader = document.createElement('script');
                loader.src = src;
                if (!chain.length) loader.dataset.lyannSkillsV2 = '1';
                loader.onload = chain.length ? loadNext : () => window.LYANN_PROFILE_SKILLS_V2 && window.LYANN_PROFILE_SKILLS_V2.mount();
                document.head.appendChild(loader);
            };
            loadNext();
        }
        const modal = document.getElementById('modalCompleteProfile');
        if (!modal) return;

        const closeBtn = document.getElementById('closeCompleteProfileBtn');
        const prevBtn = document.getElementById('cpPrevBtn');
        const nextBtn = document.getElementById('cpNextBtn');
        const progressBarFill = document.getElementById('cpProgressBarFill');
        const stepIndicator = document.getElementById('cpStepIndicator');

        let currentStep = 0; // 0, 1, 2, 3
        const stepTitles = [
            'Étape 1 sur 4 : Photo & Identité',
            'Étape 2 sur 4 : Localisation & Quartier',
            'Étape 3 sur 4 : Mes Compétences & Services',
            'Étape 4 sur 4 : Contact & Présentation'
        ];

        const selectedSkills = new Set();
        let currentAvatar = (typeof window.resolveLyannAvatarSrc === 'function') ? window.resolveLyannAvatarSrc() : '/default-avatar.svg';
        let selectedAvatarFile = null;

        // Dynamic 3-level Territorial Select Setup
        const terrSelect = document.getElementById('cpTerritorySelect');
        let islandSelect = document.getElementById('cpIslandSelect');
        let citySelect = document.getElementById('cpCitySelect');
        let cityInput = document.getElementById('cpCityInput');

        // Ensure Island and City Select containers exist dynamically if missing in DOM
        let islandContainer = document.getElementById('cpIslandContainer');
        if (terrSelect && !islandSelect) {
            islandContainer = document.createElement('div');
            islandContainer.id = 'cpIslandContainer';
            islandContainer.style.marginBottom = '14px';
            islandContainer.innerHTML = `
                <label style="font-size: 0.8rem; font-weight: 700; color: #374151; display: block; margin-bottom: 4px;">Île / Zone *</label>
                <select id="cpIslandSelect" class="modal-input" style="width: 100%;"></select>
            `;
            terrSelect.parentElement.insertAdjacentElement('afterend', islandContainer);
            islandSelect = document.getElementById('cpIslandSelect');
        }

        if (cityInput && !citySelect) {
            citySelect = document.createElement('select');
            citySelect.id = 'cpCitySelect';
            citySelect.className = 'modal-input';
            citySelect.style.flex = '1';
            citySelect.style.boxSizing = 'border-box';
            cityInput.parentElement.insertBefore(citySelect, cityInput);
        }

        function populateIslands(territoryKey, preselectedIsland) {
            if (!islandSelect) return;
            islandSelect.innerHTML = '';
            const islands = LYANN_TERRITORY_DATASET[territoryKey] || {};
            const islandKeys = Object.keys(islands);

            islandKeys.forEach(isKey => {
                const opt = document.createElement('option');
                opt.value = isKey;
                opt.textContent = isKey;
                if (preselectedIsland && isKey.toLowerCase() === preselectedIsland.toLowerCase()) {
                    opt.selected = true;
                }
                islandSelect.appendChild(opt);
            });

            if (!islandSelect.value && islandKeys.length > 0) {
                islandSelect.value = islandKeys[0];
            }
        }

        function populateCities(territoryKey, islandKey, preselectedCity) {
            if (!citySelect) return;
            citySelect.innerHTML = '';
            const islands = LYANN_TERRITORY_DATASET[territoryKey] || {};
            const communes = islands[islandKey] || (Object.values(islands)[0] || []);

            communes.forEach(c => {
                const opt = document.createElement('option');
                opt.value = c;
                opt.textContent = c;
                if (preselectedCity && c.toLowerCase() === preselectedCity.toLowerCase()) {
                    opt.selected = true;
                }
                citySelect.appendChild(opt);
            });

            // If preselected city is not in standard list, add it as custom option
            if (preselectedCity && !communes.some(c => c.toLowerCase() === preselectedCity.toLowerCase())) {
                const customOpt = document.createElement('option');
                customOpt.value = preselectedCity;
                customOpt.textContent = preselectedCity;
                customOpt.selected = true;
                citySelect.appendChild(customOpt);
            }

            const chosenCity = citySelect.value || (communes[0] || '');
            if (cityInput) cityInput.value = chosenCity;
        }

        let preservedRetiredTerritory = '';
        let storedIdentityAndPlace = false;

        function setupLocationCascading(initialTerritory, initialIsland, initialCity) {
            const terr = initialTerritory || (terrSelect ? terrSelect.value : '');
            if (terrSelect) terrSelect.value = terr;

            populateIslands(terr, initialIsland);
            const isld = islandSelect ? islandSelect.value : 'Grande-Terre';
            populateCities(terr, isld, initialCity);
        }

        if (terrSelect) {
            terrSelect.addEventListener('change', () => {
                const terr = terrSelect.value;
                populateIslands(terr);
                const isld = islandSelect ? islandSelect.value : '';
                populateCities(terr, isld);
            });
        }

        if (islandSelect) {
            islandSelect.addEventListener('change', () => {
                const terr = terrSelect ? terrSelect.value : '';
                const isld = islandSelect.value;
                populateCities(terr, isld);
            });
        }

        if (citySelect) {
            citySelect.addEventListener('change', () => {
                if (cityInput) cityInput.value = citySelect.value;
            });
        }

        // Load existing profile directly from Supabase DB (Canonical source of truth)
        async function loadExistingProfile() {
            try {
                let userSession = null;
                if (window.apiClient && typeof window.apiClient.getSession === 'function') {
                    try {
                        const res = await window.apiClient.getSession();
                        userSession = res?.data?.session?.user;
                    } catch (e) {}
                }

                let dbProfile = null;
                if (userSession?.id && window.apiClient && typeof window.apiClient.getProfile === 'function') {
                    try {
                        const profRes = await window.apiClient.getProfile(userSession.id);
                        if (profRes?.data) dbProfile = profRes.data;
                    } catch (e) {}
                }

                const rawLocal = localStorage.getItem('lyan_user_profile');
                let localProf = null;
                if (rawLocal) { try { localProf = JSON.parse(rawLocal); } catch (e) {} }

                const fn = dbProfile?.first_name || localProf?.firstName || localProf?.first_name || userSession?.user_metadata?.first_name || '';
                const ln = dbProfile?.last_name || localProf?.lastName || localProf?.last_name || userSession?.user_metadata?.last_name || '';
                const headline = dbProfile?.bio || localProf?.headline || localProf?.bio || '';
                const territory = dbProfile?.territory || localProf?.territory || '';
                const rawCity = dbProfile?.city || localProf?.city || '';
                storedIdentityAndPlace = !!String(fn).trim() && !!String(territory).trim() && !!String(rawCity).trim();
                preservedRetiredTerritory = /mayotte|m[eé]tropolitaine/i.test(territory) ? territory : '';
                if (terrSelect && preservedRetiredTerritory && ![...terrSelect.options].some((option) => option.value === preservedRetiredTerritory)) {
                    const kept = document.createElement('option');
                    kept.value = preservedRetiredTerritory;
                    kept.textContent = preservedRetiredTerritory;
                    kept.disabled = true;
                    terrSelect.appendChild(kept);
                }
                const phone = dbProfile?.phone || localProf?.phone || '';
                const bio = dbProfile?.bio || localProf?.bio || '';
                const rawAvatar = dbProfile?.avatar_url || localProf?.avatar || userSession?.user_metadata?.avatar_url || null;

                currentAvatar = (typeof window.resolveLyannAvatarSrc === 'function') ? window.resolveLyannAvatarSrc(rawAvatar) : (rawAvatar || '/default-avatar.svg');

                const fnEl = document.getElementById('cpFirstName');
                if (fnEl && fn) fnEl.value = fn;

                const lnEl = document.getElementById('cpLastName');
                if (lnEl && ln) lnEl.value = ln;

                const hlEl = document.getElementById('cpHeadline');
                if (hlEl) {
                    const block = hlEl.closest('div');
                    if (block) block.remove();
                }

                const phEl = document.getElementById('cpPhone');
                if (phEl && phone) phEl.value = phone;

                const biEl = document.getElementById('cpBio');
                if (biEl && bio) biEl.value = bio;

                const prev = document.getElementById('cpAvatarPreview');
                if (prev) prev.src = currentAvatar;

                // Infer Territorial Hierarchy for Commune
                const locMatch = findTerritoryAndIslandForCommune(rawCity, territory);
                if (locMatch) {
                    setupLocationCascading(locMatch.territory, locMatch.island, locMatch.commune);
                } else {
                    setupLocationCascading(territoryKeyFromHint(territory) || territory, null, rawCity);
                }

                // Fetch canonical skills from public.services table in Supabase
                if (userSession?.id && window.apiClient && typeof window.apiClient.getUserSkills === 'function') {
                    try {
                        const fetchedSkills = await window.apiClient.getUserSkills(userSession.id);
                        if (Array.isArray(fetchedSkills)) {
                            selectedSkills.clear();
                            fetchedSkills.forEach(s => selectedSkills.add(s));
                            updateSkillTagsUI();
                        }
                    } catch (e) {
                        console.warn('[PROFILE_COMPLETION] getUserSkills load error:', e);
                    }
                    if (window.LYANN_PROFILE_SKILLS_V2 && typeof window.LYANN_PROFILE_SKILLS_V2.mount === 'function') window.LYANN_PROFILE_SKILLS_V2.mount();
                } else if (localProf?.skills && Array.isArray(localProf.skills)) {
                    selectedSkills.clear();
                    localProf.skills.forEach(s => selectedSkills.add(s));
                    updateSkillTagsUI();
                }
            } catch(e) {
                console.warn('[PROFILE_COMPLETION] loadExistingProfile error:', e);
            }
        }

        // Skill tag clicks & UI update
        const skillTags = document.querySelectorAll('.cp-skill-tag');
        skillTags.forEach(btn => {
            btn.addEventListener('click', () => {
                const skill = btn.getAttribute('data-skill');
                if (!skill) return;
                
                // Find if already present (case-insensitive check)
                let existingMatch = null;
                for (const s of selectedSkills) {
                    if (s.trim().toLowerCase() === skill.trim().toLowerCase()) {
                        existingMatch = s;
                        break;
                    }
                }

                if (existingMatch) {
                    selectedSkills.delete(existingMatch);
                } else {
                    selectedSkills.add(skill);
                }
                updateSkillTagsUI();
            });
        });

        function updateSkillTagsUI() {
            const staticBtns = document.querySelectorAll('.cp-skill-tag[data-skill]');
            const matchedSkills = new Set();

            staticBtns.forEach(btn => {
                const skillAttr = btn.getAttribute('data-skill') || '';
                let isSelected = false;
                for (const s of selectedSkills) {
                    if (s.trim().toLowerCase() === skillAttr.trim().toLowerCase()) {
                        isSelected = true;
                        matchedSkills.add(s);
                        break;
                    }
                }
                if (isSelected) {
                    btn.classList.add('active');
                } else {
                    btn.classList.remove('active');
                }
            });

            // Dynamically render custom skills pills (skills not matching static buttons)
            let customContainer = document.getElementById('cpCustomSkillsPills');
            if (!customContainer) {
                customContainer = document.createElement('div');
                customContainer.id = 'cpCustomSkillsPills';
                customContainer.style.cssText = 'display: flex; flex-wrap: wrap; gap: 8px; margin-top: 10px; margin-bottom: 14px;';
                const customInput = document.getElementById('cpCustomSkill');
                if (customInput && customInput.parentElement) {
                    customInput.parentElement.insertBefore(customContainer, customInput);
                }
            }

            const unmatchedCustom = Array.from(selectedSkills).filter(s => !matchedSkills.has(s));
            if (customContainer) {
                customContainer.innerHTML = unmatchedCustom.map(cs => `
                    <span class="cp-custom-skill-pill" data-custom-skill="${window.escapeHtmlAttr ? window.escapeHtmlAttr(cs) : cs}" style="background: #4A7C59; color: white; border-radius: 20px; padding: 6px 14px; font-size: 0.82rem; display: inline-flex; align-items: center; gap: 6px; font-weight: 600;">
                        <i class="ph ph-check" style="font-size: 0.8rem;"></i> ${window.escapeHtmlAttr ? window.escapeHtmlAttr(cs) : cs}
                        <i class="ph ph-x remove-custom-skill" style="cursor: pointer; font-size: 0.85rem; margin-left: 4px;" data-custom-skill="${window.escapeHtmlAttr ? window.escapeHtmlAttr(cs) : cs}"></i>
                    </span>
                `).join('');

                customContainer.querySelectorAll('.remove-custom-skill').forEach(icon => {
                    icon.addEventListener('click', (e) => {
                        e.stopPropagation();
                        const cs = icon.getAttribute('data-custom-skill');
                        if (cs) {
                            selectedSkills.delete(cs);
                            updateSkillTagsUI();
                        }
                    });
                });
            }
        }

        // File upload avatar preview
        const avatarInput = document.getElementById('cpAvatarUploadInput');
        if (avatarInput) {
            avatarInput.addEventListener('change', (e) => {
                const file = e.target.files[0];
                if (file) {
                    if (!file.type.match(/^image\/(jpeg|jpg|png|webp)$/i)) {
                        if (window.NotificationService) {
                            window.NotificationService.showToast('warning', 'Veuillez choisir une image au format JPEG, PNG ou WebP.');
                        } else if (window.lyannAlert) {
                            window.lyannAlert('Veuillez choisir une image au format JPEG, PNG ou WebP.');
                        }
                        return;
                    }
                    selectedAvatarFile = file;
                    const reader = new FileReader();
                    reader.onload = (evt) => {
                        currentAvatar = evt.target.result;
                        const prev = document.getElementById('cpAvatarPreview');
                        if (prev) prev.src = currentAvatar;
                    };
                    reader.readAsDataURL(file);
                }
            });
        }

        // GPS button handler with canonical territorial mapping
        const gpsBtn = document.getElementById('cpGpsBtn');
        if (gpsBtn) {
            gpsBtn.addEventListener('click', async () => {
                gpsBtn.innerHTML = '<i class="ph ph-spinner-gap spin-animation"></i> GPS...';
                const applyGpsCity = (communeName, territoryHint) => {
                    const match = findTerritoryAndIslandForCommune(communeName, territoryHint);
                    if (!match) {
                        gpsBtn.innerHTML = '<i class="ph ph-crosshair"></i> GPS';
                        if (window.lyannAlert) window.lyannAlert('La commune n’a pas pu être reconnue. Choisis ton territoire et ta commune.');
                        return;
                    }
                    setupLocationCascading(match.territory, match.island, match.commune);
                    gpsBtn.innerHTML = '<i class="ph ph-check"></i> Détecté';
                    setTimeout(() => { gpsBtn.innerHTML = '<i class="ph ph-crosshair"></i> GPS'; }, 2000);
                };
                const nearestCommune = (latitude, longitude) => {
                    const geo = window.LYANN_COMMUNE_GEO;
                    const distance = window.LYANN_GEO && window.LYANN_GEO.distanceKm;
                    if (!geo || typeof distance !== 'function') return null;
                    let bestKey = '';
                    let bestKm = Infinity;
                    Object.keys(geo).forEach((key) => {
                        const km = distance([latitude, longitude], geo[key]);
                        if (km < bestKm) {
                            bestKm = km;
                            bestKey = key;
                        }
                    });
                    if (!bestKey || bestKm > 250) return null;
                    const code = bestKey.slice(0, 3);
                    const territory = Object.keys(LYANN_TERRITORY_DATASET).find((name) => name.includes('(' + code + ')'));
                    if (!territory) return null;
                    const wanted = bestKey.slice(4);
                    const fold = (value) => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
                    for (const communes of Object.values(LYANN_TERRITORY_DATASET[territory])) {
                        for (const commune of communes) {
                            if (fold(commune) === wanted) return { commune, territory };
                        }
                    }
                    return null;
                };

                if (navigator.geolocation) {
                    navigator.geolocation.getCurrentPosition((position) => {
                        const found = nearestCommune(position.coords.latitude, position.coords.longitude);
                        if (!found) {
                            gpsBtn.innerHTML = '<i class="ph ph-crosshair"></i> GPS';
                            if (window.lyannAlert) window.lyannAlert('La commune n’a pas pu être reconnue. Choisis ton territoire et ta commune.');
                            return;
                        }
                        applyGpsCity(found.commune, found.territory);
                    }, () => {
                        gpsBtn.innerHTML = '<i class="ph ph-crosshair"></i> GPS';
                        if (window.lyannAlert) window.lyannAlert('La position n’est pas disponible. Choisis ton territoire et ta commune.');
                    }, { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 });
                } else {
                    gpsBtn.innerHTML = '<i class="ph ph-crosshair"></i> GPS';
                }
            });
        }

        function setupRadiusSliderUI() {
            const selectEl = document.getElementById('cpRadiusSelect');
            if (!selectEl) return;

            let container = document.getElementById('cpRadiusSliderContainer');
            if (!container) {
                container = document.createElement('div');
                container.id = 'cpRadiusSliderContainer';
                container.className = 'cp-radius-slider-container';
                container.style.cssText = 'background: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 14px; padding: 14px 16px; margin-top: 10px; box-sizing: border-box;';

                container.innerHTML = `
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px; flex-wrap: wrap; gap: 6px;">
                        <label style="font-size: 0.85rem; font-weight: 700; color: #1F3827; margin: 0;">Curseur de déplacement :</label>
                        <span id="cpRadiusBadgeDisplay" style="font-size: 0.82rem; font-weight: 800; color: #4A7C59; background: #E8F1EA; border: 1px solid #C9D9CE; padding: 4px 12px; border-radius: 20px;">📍 Se déplace jusqu'à 20 km</span>
                    </div>
                    <input type="range" id="cpRadiusRangeInput" min="1" max="5" step="1" value="3" style="width: 100%; accent-color: #4A7C59; cursor: pointer; margin: 8px 0 4px;">
                    <div style="display: flex; justify-content: space-between; font-size: 0.74rem; color: #64748B; font-weight: 600;">
                        <span>5 km</span>
                        <span>10 km</span>
                        <span>20 km</span>
                        <span>40 km</span>
                        <span>Toute l'île</span>
                    </div>
                `;

                if (selectEl.parentElement) {
                    selectEl.parentElement.appendChild(container);
                    selectEl.style.display = 'none';
                }
            }

            const rangeInput = document.getElementById('cpRadiusRangeInput');
            const badgeDisplay = document.getElementById('cpRadiusBadgeDisplay');
            if (!rangeInput || !badgeDisplay) return;

            const mapStepToSelect = {
                1: { selectVal: '5 km', badgeText: "📍 Se déplace jusqu'à 5 km" },
                2: { selectVal: '10 km', badgeText: "📍 Se déplace jusqu'à 10 km" },
                3: { selectVal: '20 km', badgeText: "📍 Se déplace jusqu'à 20 km" },
                4: { selectVal: '40 km', badgeText: "📍 Se déplace jusqu'à 40 km" },
                5: { selectVal: "Toute l'île", badgeText: "📍 Se déplace dans toute l'île" }
            };

            const mapSelectToStep = (val) => {
                const s = String(val || '').toLowerCase();
                if (s.includes('toute') || s.includes('50') || s.includes('territoire')) return 5;
                if (s.includes('40')) return 4;
                if (s.includes('20') || s.includes('15') || s.includes('25')) return 3;
                if (s.includes('10')) return 2;
                return 1;
            };

            const syncFromSelect = () => {
                const step = mapSelectToStep(selectEl.value);
                rangeInput.value = step;
                badgeDisplay.textContent = mapStepToSelect[step].badgeText;
            };

            syncFromSelect();

            rangeInput.oninput = (e) => {
                const step = parseInt(e.target.value, 10) || 3;
                const mapped = mapStepToSelect[step];
                selectEl.value = mapped.selectVal;
                badgeDisplay.textContent = mapped.badgeText;
            };
        }

        function setupAiBioHelperUI() {
            const bioEl = document.getElementById('cpBio');
            if (!bioEl) return;
            document.getElementById('cpAiBioHelperContainer')?.remove();
            bioEl.placeholder = 'Installé à Saint-François, je propose mes compétences en bricolage et petits travaux. Disponible pour vos projets dans les environs.';
            return;
        }

        // Wizard step UI navigation
        function updateWizardUI() {
            setupRadiusSliderUI();
            setupAiBioHelperUI();

            const steps = [
                document.getElementById('cpStep1'),
                document.getElementById('cpStep2'),
                document.getElementById('cpStep3'),
                document.getElementById('cpStep4')
            ];

            steps.forEach((step, idx) => {
                if (step) {
                    if (idx === currentStep) {
                        step.style.display = 'block';
                        step.classList.add('active');
                    } else {
                        step.style.display = 'none';
                        step.classList.remove('active');
                    }
                }
            });

            const progressTrack = progressBarFill && progressBarFill.parentElement;
            const wizardTitle = modal && modal.querySelector('.modal-complete-profile-header h3');
            const skillsHeading = document.querySelector('#cpStep3 > h4');
            if (wizardTitle && !wizardTitle.dataset.fullTitle) wizardTitle.dataset.fullTitle = wizardTitle.textContent;
            if (skillsHeading && !skillsHeading.dataset.fullTitle) skillsHeading.dataset.fullTitle = skillsHeading.textContent;
            const skillsOnly = skillsDirect && currentStep === 2;
            if (modal) modal.classList.toggle('is-skills-only', skillsOnly);
            if (skillsOnly) {
                if (wizardTitle) wizardTitle.textContent = 'Mes compétences et services';
                if (stepIndicator) stepIndicator.textContent = 'Ajoutez ou retirez vos compétences';
                if (progressTrack) progressTrack.style.display = 'none';
                if (skillsHeading) skillsHeading.textContent = 'Mes compétences et services';
                if (prevBtn) {
                    prevBtn.style.display = 'none';
                    prevBtn.style.visibility = 'hidden';
                }
                if (nextBtn) {
                    nextBtn.style.flex = '1';
                    nextBtn.innerHTML = '<i class="ph ph-floppy-disk"></i> Enregistrer mes compétences';
                    nextBtn.classList.remove('btn-accent');
                    nextBtn.classList.add('btn-primary');
                }
                return;
            }
            if (wizardTitle) wizardTitle.textContent = wizardTitle.dataset.fullTitle || wizardTitle.textContent;
            if (skillsHeading && skillsHeading.dataset.fullTitle) skillsHeading.textContent = skillsHeading.dataset.fullTitle;
            if (progressTrack) progressTrack.style.display = '';
            if (stepIndicator) stepIndicator.textContent = stepTitles[currentStep];
            if (progressBarFill) progressBarFill.style.width = ((currentStep + 1) * 25) + '%';

            if (prevBtn) {
                prevBtn.style.display = '';
                prevBtn.style.visibility = currentStep === 0 ? 'hidden' : 'visible';
            }

            if (nextBtn) {
                nextBtn.style.flex = '';
                if (currentStep === 3) {
                    nextBtn.innerHTML = '<i class="ph-fill ph-check-circle"></i> Enregistrer & Terminer';
                    nextBtn.classList.remove('btn-primary');
                    nextBtn.classList.add('btn-accent');
                } else {
                    nextBtn.innerHTML = 'Continuer <i class="ph ph-arrow-right"></i>';
                    nextBtn.classList.remove('btn-accent');
                    nextBtn.classList.add('btn-primary');
                }
            }
        }

        // Auto scroll active field into view on focus
        const formInputs = modal.querySelectorAll('input, select, textarea');
        formInputs.forEach(input => {
            input.addEventListener('focus', () => {
                setTimeout(() => {
                    input.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }, 150);
            });
        });

        // Mêmes exigences que les étapes 1 et 2 et que l'enregistrement final, sur les données déjà enregistrées :
        // une commune présélectionnée par défaut dans la liste ne compte pas.
        function identityAndPlaceComplete() {
            const territory = terrSelect?.value || '';
            const city = (citySelect?.value || cityInput?.value || '').trim();
            return storedIdentityAndPlace && !!city && (!!LYANN_TERRITORY_DATASET[territory] || (!!preservedRetiredTerritory && territory === preservedRetiredTerritory));
        }

        let skillsDirect = false;
        // Open wizard function. 'skills' : compétences directement, les informations déjà enregistrées restent en place.
        window.openCompleteProfileModal = async function(step) {
            storedIdentityAndPlace = false;
            skillsDirect = step === 'skills';
            await loadExistingProfile();
            const asked = skillsDirect ? 2 : Number(step);
            currentStep = Number.isInteger(asked) && asked >= 0 && asked <= 3 ? asked : 0;
            updateWizardUI();
            if (modal) {
                modal.style.display = 'flex';
                modal.classList.add('active');
                document.body.style.overflow = 'hidden';
                const bodyContainer = modal.querySelector('.modal-complete-profile-body') || modal.querySelector('.modal-card');
                if (bodyContainer) bodyContainer.scrollTop = 0;
            }
        };

        if (closeBtn) {
            closeBtn.addEventListener('click', () => {
                if (modal) {
                    modal.classList.remove('active', 'is-skills-only');
                    modal.style.display = 'none';
                    document.body.style.overflow = '';
                }
            });
        }

        if (prevBtn) {
            prevBtn.addEventListener('click', () => {
                if (skillsDirect && currentStep <= 2) {
                    if (modal) {
                        modal.classList.remove('active', 'is-skills-only');
                        modal.style.display = 'none';
                        document.body.style.overflow = '';
                    }
                    return;
                }
                if (currentStep > 0) {
                    currentStep--;
                    updateWizardUI();
                }
            });
        }

        if (nextBtn) {
            nextBtn.addEventListener('click', () => {
                // Per-step validation
                if (currentStep === 0) {
                    const fn = document.getElementById('cpFirstName');
                    if (!fn || !fn.value.trim()) {
                        if (window.lyannAlert) window.lyannAlert('Veuillez indiquer votre prénom.');
                        else alert('Veuillez indiquer votre prénom.');
                        if (fn) fn.focus();
                        return;
                    }
                } else if (currentStep === 1) {
                    const cityVal = citySelect?.value || cityInput?.value || '';
                    if (!cityVal.trim()) {
                        if (window.lyannAlert) window.lyannAlert('Veuillez indiquer votre commune.');
                        else alert('Veuillez indiquer votre commune.');
                        return;
                    }
                }

                if (skillsDirect && currentStep === 2) {
                    saveSkillsOnly();
                    return;
                }
                if (currentStep < 3) {
                    currentStep++;
                    updateWizardUI();
                } else {
                    saveCompletedProfile();
                }
            });
        }

        async function refreshVisibleProfile() {
            window.LYANN_DATA_CACHE?.invalidate?.('profile-bundle');
            window.LYANN_EXPLORER_REPOSITORY?.invalidate?.();
            const onProfile = document.body.classList.contains('lyann-profile-page');
            if (onProfile && typeof window.openPublicProfileModal === 'function') {
                const modal = document.getElementById('publicMemberProfileModal');
                const card = modal && (modal.querySelector('.modal-card') || modal.querySelector('.profile-modal-body'));
                window.__lyannProfileKeepScroll = card && card.scrollTop ? card.scrollTop : (modal ? modal.scrollTop : 0);
                try { await window.openPublicProfileModal(); } catch (_) {}
                return;
            }
            if (window.LYANN_EXPLORER && typeof window.LYANN_EXPLORER.refresh === 'function') window.LYANN_EXPLORER.refresh();
            else if (typeof window.lyannRefreshExplorerResults === 'function') window.lyannRefreshExplorerResults();
        }

        function closeSkillsEditor() {
            if (!modal) return;
            modal.classList.remove('active', 'is-skills-only');
            modal.style.display = 'none';
            document.body.style.overflow = '';
            const onProfile = document.body.classList.contains('lyann-profile-page');
            const onLyanneurs = document.getElementById('explorer')?.dataset.mode === 'lyanneurs';
            if (!onProfile && !onLyanneurs && window.LYANN_ROUTER && typeof window.LYANN_ROUTER.go === 'function') {
                window.LYANN_ROUTER.go('lyanneurs');
            }
        }

        // Enregistrement autonome : compétences seulement, sans la validation du profil complet.
        async function saveSkillsOnly() {
            if (!nextBtn) return;
            const originalBtnHtml = nextBtn.innerHTML;
            nextBtn.disabled = true;
            nextBtn.innerHTML = '<i class="ph ph-spinner-gap spin-animation"></i> Enregistrement…';
            try {
                let userId = null;
                if (window.apiClient && typeof window.apiClient.getSession === 'function') {
                    try {
                        const res = await window.apiClient.getSession();
                        userId = res?.data?.session?.user?.id || null;
                    } catch (_) {}
                }
                if (!userId) {
                    alert('Session non trouvée. Veuillez vous reconnecter.');
                    return;
                }
                const v2 = window.LYANN_PROFILE_SKILLS_V2 && window.LYANN_PROFILE_SKILLS_V2.controlsSave;
                if (v2) {
                    const { error } = await window.apiClient.supabase.from('services').select('id').eq('owner_id', userId);
                    if (error) {
                        const errText = 'Les compétences n’ont pas pu être confirmées. Réessayez.';
                        if (window.lyannAlert) window.lyannAlert(errText);
                        else alert(errText);
                        return;
                    }
                } else if (window.apiClient && typeof window.apiClient.syncUserSkills === 'function') {
                    const customSkill = document.getElementById('cpCustomSkill')?.value.trim();
                    if (customSkill) selectedSkills.add(customSkill);
                    const { error: skillsError } = await window.apiClient.syncUserSkills(userId, Array.from(selectedSkills));
                    if (skillsError) {
                        const errText = 'Les compétences n’ont pas pu être enregistrées. Réessayez.';
                        if (window.lyannAlert) window.lyannAlert(errText);
                        else alert(errText);
                        return;
                    }
                } else {
                    alert('L’enregistrement des compétences est indisponible.');
                    return;
                }
                const city = (citySelect?.value || cityInput?.value || '').trim();
                const message = city
                    ? 'Compétences enregistrées'
                    : 'Compétences enregistrées. Indiquez votre commune dans votre profil pour apparaître dans l’annuaire.';
                if (window.NotificationService) window.NotificationService.showToast('success', message);
                else if (window.lyannAlert) window.lyannAlert(message);
                closeSkillsEditor();
                await refreshVisibleProfile();
            } catch (err) {
                alert('Erreur imprévue lors de la sauvegarde : ' + (err.message || String(err)));
            } finally {
                nextBtn.disabled = false;
                nextBtn.innerHTML = originalBtnHtml;
            }
        }

        // STRICT ASYNC REAL SUPABASE DB SAVE HANDLER
        async function saveCompletedProfile() {
            if (!nextBtn) return;
            const originalBtnHtml = nextBtn.innerHTML;
            nextBtn.disabled = true;
            nextBtn.innerHTML = '<i class="ph ph-spinner-gap spin-animation"></i> Enregistrement du profil…';

            try {
                const cap = (value, fallback) => {
                    const raw = String(value || '').trim();
                    if (window.capitalizeLyannName) return window.capitalizeLyannName(raw) || fallback || '';
                    if (!raw) return fallback || '';
                    return raw.charAt(0).toUpperCase() + raw.slice(1).toLowerCase();
                };
                const fn = cap(document.getElementById('cpFirstName')?.value, 'Membre');
                const ln = cap(document.getElementById('cpLastName')?.value, '');
                const headline = document.getElementById('cpHeadline')?.value.trim() || '';
                const territory = terrSelect?.value || '';
                const city = citySelect?.value || cityInput?.value.trim() || '';
                if (!LYANN_TERRITORY_DATASET[territory] && territory !== preservedRetiredTerritory) {
                    const errText = 'Choisissez Guadeloupe, la Martinique, la Guyane, La Réunion ou Saint-Martin.';
                    if (window.lyannAlert) window.lyannAlert(errText);
                    else alert(errText);
                    nextBtn.disabled = false;
                    nextBtn.innerHTML = originalBtnHtml;
                    return;
                }
                if (!city) {
                    const errText = 'Indiquez votre commune.';
                    if (window.lyannAlert) window.lyannAlert(errText);
                    else alert(errText);
                    nextBtn.disabled = false;
                    nextBtn.innerHTML = originalBtnHtml;
                    return;
                }
                const radius = document.getElementById('cpRadiusSelect')?.value || '5 km';
                const customSkill = document.getElementById('cpCustomSkill')?.value.trim();
                const phone = document.getElementById('cpPhone')?.value.trim() || '';
                const bioInput = document.getElementById('cpBio')?.value.trim() || '';

                const bio = bioInput || headline || 'Membre LYANN';

                if (customSkill) selectedSkills.add(customSkill);
                const skillsArr = Array.from(selectedSkills);

                let userSession = null;
                if (window.apiClient && typeof window.apiClient.getSession === 'function') {
                    try {
                        const res = await window.apiClient.getSession();
                        userSession = res?.data?.session?.user;
                    } catch(e) {}
                }

                const userId = userSession?.id;
                if (!userId) {
                    alert('Session non trouvée. Veuillez vous reconnecter.');
                    nextBtn.disabled = false;
                    nextBtn.innerHTML = originalBtnHtml;
                    return;
                }

                console.warn('[LYANN] native-build profile-save', window.LYANN_NATIVE_BUILD_ID || window.LYANN_ASSET_VERSION || 'unversioned');
                console.log(`[ProfileSave] userId=${userId} step=final payloadFields=first_name,last_name,bio,territory,city,phone,intervention_radius_km,avatar_url avatarChanged=${!!selectedAvatarFile} saveStarted=true`);

                let avatarUploadStatus = 'SKIPPED';
                let avatarNeedsHuman = false;
                let avatarMessage = '';
                if (selectedAvatarFile && window.apiClient && typeof window.apiClient.uploadAvatar === 'function') {
                    let photo = selectedAvatarFile;
                    if (window.LYANN_BOKANTAJ_MEDIA && typeof window.LYANN_BOKANTAJ_MEDIA.preparePhoto === 'function') {
                        try { photo = await window.LYANN_BOKANTAJ_MEDIA.preparePhoto(selectedAvatarFile); } catch (_) { photo = selectedAvatarFile; }
                    }
                    const { data: upData, error: upError } = await window.apiClient.uploadAvatar(userId, photo);
                    if (upError) {
                        avatarUploadStatus = 'ERROR';
                        console.error(`[ProfileSaveResult] profilesUpdate=SKIPPED skillsUpdate=SKIPPED avatarUpload=ERROR errorCode=${upError.code || 'UPLOAD_ERR'} errorMessage=${upError.message || 'Avatar upload failed'}`);
                        if (window.lyannAlert) window.lyannAlert(`Échec du téléversement de l'avatar: ${upError.message}`);
                        else alert(`Échec du téléversement de l'avatar: ${upError.message}`);
                        nextBtn.disabled = false;
                        nextBtn.innerHTML = originalBtnHtml;
                        return; // DO NOT CLOSE MODAL ON MUTATION FAILURE
                    } else if (upData?.avatar_url) {
                        avatarUploadStatus = 'SUCCESS';
                        currentAvatar = upData.avatar_url;
                        avatarNeedsHuman = !!upData.needs_human;
                        avatarMessage = upData.message || '';
                    }
                }

                // Call Supabase DB profile update
                const { data: dbData, error: dbError } = await window.apiClient.updateProfile(userId, {
                    first_name: fn,
                    last_name: ln,
                    territory: territory,
                    city: city,
                    phone: phone,
                    bio: bio,
                    avatar_url: currentAvatar,
                    intervention_radius: radius
                });

                if (dbError) {
                    console.error(`[ProfileSaveResult] profilesUpdate=ERROR skillsUpdate=ERROR avatarUpload=${avatarUploadStatus} errorCode=${dbError.code || 'DB_UPDATE_ERR'} errorMessage=${dbError.message || 'Supabase update failed'}`);
                    const errText = `Échec de sauvegarde Supabase (${dbError.code || 'ERR'}): ${dbError.message || 'Erreur inconnue'}`;
                    if (window.lyannAlert) window.lyannAlert(errText);
                    else alert(errText);
                    nextBtn.disabled = false;
                    nextBtn.innerHTML = originalBtnHtml;
                    return; // DO NOT CLOSE MODAL ON MUTATION FAILURE
                }

                // Call Supabase DB skills sync (public.services). L'éditeur V2 enregistre déjà chaque changement.
                let skillsUpdateStatus = 'SUCCESS';
                if (window.LYANN_PROFILE_SKILLS_V2 && window.LYANN_PROFILE_SKILLS_V2.controlsSave) {
                    skillsUpdateStatus = 'V2';
                } else if (window.apiClient && typeof window.apiClient.syncUserSkills === 'function') {
                    const { data: skillsRes, error: skillsError } = await window.apiClient.syncUserSkills(userId, skillsArr);
                    if (skillsError) {
                        skillsUpdateStatus = 'ERROR';
                        console.error(`[ProfileSaveResult] profilesUpdate=SUCCESS skillsUpdate=ERROR avatarUpload=${avatarUploadStatus} errorCode=${skillsError.code || 'SKILLS_ERR'} errorMessage=${skillsError.message || 'Skills sync failed'}`);
                        const errText = "Les compétences n’ont pas pu être enregistrées. Réessayez.";
                        if (window.lyannAlert) window.lyannAlert(errText);
                        else alert(errText);
                        nextBtn.disabled = false;
                        nextBtn.innerHTML = originalBtnHtml;
                        return; // DO NOT CLOSE MODAL ON SKILLS MUTATION FAILURE
                    }
                }

                console.log(`[ProfileSaveResult] profilesUpdate=SUCCESS skillsUpdate=${skillsUpdateStatus} avatarUpload=${avatarUploadStatus}`);

                // Real DB SUCCESS Confirmation Achieved
                const updatedProfile = dbData || {
                    id: userId,
                    first_name: fn,
                    last_name: ln,
                    territory: territory,
                    city: city,
                    phone: phone,
                    bio: bio,
                    avatar_url: currentAvatar,
                    intervention_radius_km: radius
                };

                // Update LocalStorage ONLY after confirmed DB success as a cache
                const clientCache = {
                    firstName: fn,
                    lastName: ln,
                    headline: bio,
                    territory: territory,
                    city: city,
                    radius: radius,
                    avatar: currentAvatar,
                    skills: skillsArr,
                    phone: phone,
                    bio: bio,
                    updatedAt: new Date().toISOString()
                };
                localStorage.setItem('lyan_user_profile', JSON.stringify(clientCache));

                // Close wizard ONLY after DB success
                if (modal) {
                    modal.classList.remove('active');
                    modal.style.display = 'none';
                    document.body.style.overflow = '';
                }

                // Show mandatory success toast
                const profilePending = dbData && (dbData.bio_moderation_status === 'pending' || dbData.avatar_moderation_status === 'pending');
                const profileMessage = avatarNeedsHuman
                    ? (avatarMessage || 'Cette photo doit être regardée par l’équipe avant d’être publiée.')
                    : (dbData && dbData.avatar_moderation_status === 'pending'
                    ? 'Votre photo est en cours de vérification.'
                    : (profilePending ? 'Votre publication est en cours de vérification.' : 'Profil mis à jour'));
                if (window.NotificationService) {
                    window.NotificationService.showToast('success', profileMessage);
                } else if (window.lyannAlert) {
                    window.lyannAlert(profileMessage);
                }
                await refreshVisibleProfile();

                // Re-fetch profile from Supabase to verify DB state & update all UI components
                if (window.apiClient && typeof window.apiClient.getProfile === 'function') {
                    try {
                        const freshRes = await window.apiClient.getProfile(userId);
                        if (freshRes?.data) {
                            updateAccountModalProfileWidgets(freshRes.data);
                            window.dispatchEvent(new CustomEvent('lyann_profile_updated', { detail: freshRes.data }));
                        }
                    } catch(e) {
                        updateAccountModalProfileWidgets(clientCache);
                        window.dispatchEvent(new CustomEvent('lyann_profile_updated', { detail: clientCache }));
                    }
                } else {
                    updateAccountModalProfileWidgets(clientCache);
                    window.dispatchEvent(new CustomEvent('lyann_profile_updated', { detail: clientCache }));
                }

                if (typeof window.updateHeaderAuthState === 'function') {
                    window.updateHeaderAuthState();
                }

            } catch (err) {
                console.error('[ProfileSaveResult] profilesUpdate=ERROR skillsUpdate=ERROR avatarUpload=ERROR errorCode=EXCEPTION errorMessage=' + (err.message || String(err)));
                alert('Erreur imprévue lors de la sauvegarde : ' + (err.message || String(err)));
            } finally {
                nextBtn.disabled = false;
                nextBtn.innerHTML = originalBtnHtml;
            }
        }

        // Helper to update all visible UI elements displaying profile data
        function updateAccountModalProfileWidgets(prof) {
            if (!prof) return;
            const canonicalName = window.formatPublicName ? window.formatPublicName(prof, null, 'Lyanneur') : (prof.first_name || prof.firstName || 'Lyanneur');
            const nameEls = document.querySelectorAll('#profileUserName, #overviewFirstName, .user-name-display, #accountUserName, #drawerUserName');
            nameEls.forEach(el => {
                if (el) el.textContent = canonicalName;
            });

            const locEls = document.querySelectorAll('#profileLocationText');
            const formattedLoc = window.formatProfileLocation ? window.formatProfileLocation(prof.city, prof.territory) : (prof.city || 'Guadeloupe');
            locEls.forEach(el => {
                if (el) el.innerHTML = `<i class="ph ph-map-pin"></i> ${formattedLoc}`;
            });

            const avatarEls = document.querySelectorAll('#profileAvatarImg, .nav-profile-avatar, .drawer-avatar');
            avatarEls.forEach(img => {
                if (img && (prof.avatar_url || prof.avatar)) {
                    img.src = (typeof window.resolveLyannAvatarSrc === 'function') ? window.resolveLyannAvatarSrc(prof.avatar_url || prof.avatar) : (prof.avatar_url || prof.avatar);
                }
            });
        }

        window.updateAccountModalProfileWidgets = updateAccountModalProfileWidgets;

        try {
            const raw = localStorage.getItem('lyan_user_profile');
            if (raw) updateAccountModalProfileWidgets(JSON.parse(raw));
        } catch(e) {}

        try {
            if (sessionStorage.getItem('lyann_open_profile_completion') === '1' && typeof window.openCompleteProfileModal === 'function') {
                sessionStorage.removeItem('lyann_open_profile_completion');
                window.openCompleteProfileModal();
            }
        } catch (_) {}
    }

    if (document.readyState === 'interactive' || document.readyState === 'complete') {
        initProfileCompletion();
    } else {
        document.addEventListener('DOMContentLoaded', initProfileCompletion);
    }
})();
