/* LYANN — Édition des compétences V2 (phase 3.2D).
 * Recherche progressive, précision des compétences historiques, écriture par les RPC déjà en place.
 * Inerte hors Staging. Ne change ni les forfaits ni les quotas : le refus vient du serveur. */
(function (root, factory) {
    'use strict';
    const api = factory(root);
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root) root.LYANN_PROFILE_SKILLS_V2 = api;
})(typeof window !== 'undefined' ? window : globalThis, function (root) {
    'use strict';

    const STAGING = 'tdktfbtqceldlaeqjtow';
    const NEW_PRODUCTION = 'bmbmdnytctdxktwjmmqn';
    const schemaV2 = (lock) => lock === STAGING || lock === NEW_PRODUCTION;
    const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    function planAdd(nodes, code, entitlements) {
        const list = Array.isArray(nodes) ? nodes.filter(Boolean) : [];
        if (!/^[a-z0-9_]{2,80}$/.test(String(code || ''))) return { ok: false, message: 'Ce métier ne peut pas être ajouté.' };
        if (list.includes(code)) return { ok: false, duplicate: true, message: 'Cette compétence est déjà sur votre profil.' };
        const limit = entitlements && entitlements.limits ? entitlements.limits.categories : null;
        const used = entitlements && entitlements.usage ? Number(entitlements.usage.categories) : null;
        if (entitlements && entitlements.enforced === true && limit != null && used != null && used >= Number(limit)) return { ok: false, quota: true, message: 'Votre formule ne permet pas d’ajouter une compétence de plus.' };
        return { ok: true, nodes: [...list, code] };
    }

    const fold = (value) => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

    async function resolveUserId(client) {
        if (root.LYANN_AUTH_STATE && typeof root.LYANN_AUTH_STATE.ready === 'function') {
            try { await root.LYANN_AUTH_STATE.ready(); } catch (_) {}
        }
        const snapshot = root.LYANN_AUTH_STATE && root.LYANN_AUTH_STATE.getSnapshot && root.LYANN_AUTH_STATE.getSnapshot();
        if (snapshot && snapshot.userId) return String(snapshot.userId);
        if (client && typeof client.getCurrentUser === 'function') {
            try {
                const user = await client.getCurrentUser();
                if (user && user.id) return String(user.id);
            } catch (_) {}
        }
        return '';
    }

    async function mount() {
        if (!root || !schemaV2(root.LYANN_SUPABASE_LOCK)) return { mounted: false, reason: 'lock' };
        const slot = root.document && root.document.getElementById('cpSkillsTagsContainer');
        if (!slot || !root.LYANN_MARKETPLACE_TAXONOMY || !root.LYANN_TAXONOMY_UX) return { mounted: false, reason: 'missing' };
        const client = root.LYANN_API_CLIENT || root.apiClient;
        const userId = await resolveUserId(client);
        if (!userId || !client || !client.supabase) return { mounted: false, reason: userId ? 'client' : 'anonymous' };
        let host = root.document.getElementById('lyannSkillEditor');
        if (!host) {
            host = root.document.createElement('div');
            host.id = 'lyannSkillEditor';
            slot.insertAdjacentElement('beforebegin', host);
        }
        if (host.dataset.bound === userId) return { mounted: true, controlsSave: true };
        host.dataset.bound = userId;
        slot.hidden = true;
        const custom = root.document.getElementById('cpCustomSkill');
        if (custom) custom.closest('div').hidden = true;
        host.innerHTML = '<div id="lyannSkillList"></div><p id="lyannSkillHint" class="lyann-skill-hint" hidden></p><button type="button" id="lyannSkillAdd" class="lyann-skill-add">Ajouter une compétence</button><div id="lyannSkillDrawer" class="lyann-skill-drawer" hidden><div class="lyann-skill-drawer-head"><button type="button" data-skill-back>Retour</button><p id="lyannSkillTrail"></p></div><div id="lyannSkillSteps"></div><div id="lyannSkillOther" hidden><label for="lyannSkillOtherInput">Autre compétence</label><input id="lyannSkillOtherInput" type="text" maxlength="80" autocomplete="off" placeholder="Écrivez la compétence"><button type="button" id="lyannSkillOtherSave">Ajouter</button></div></div><div id="lyannSkillStatus" role="status"></div>';
        const drawer = host.querySelector('#lyannSkillDrawer');
        const steps = host.querySelector('#lyannSkillSteps');
        const other = host.querySelector('#lyannSkillOther');
        const status = host.querySelector('#lyannSkillStatus');
        const list = host.querySelector('#lyannSkillList');
        const hint = host.querySelector('#lyannSkillHint');
        const addBtn = host.querySelector('#lyannSkillAdd');
        const trailLabel = host.querySelector('#lyannSkillTrail');
        let trail = [];
        let services = [];
        let index = null;
        let entitlements = null;
        const say = (text) => { status.textContent = text || ''; };

        async function reload() {
            const { data, error } = await client.supabase.from('services').select('id,title,category,description,taxonomy_node_code,taxonomy_node_source,base_price,indicative_price,price_type,pricing_model').eq('owner_id', userId);
            if (error) { say('Les compétences n’ont pas pu être relues.'); return; }
            services = data || [];
            try { entitlements = (await client.supabase.rpc('lyann_my_entitlements')).data; } catch (_) { entitlements = null; }
            draw();
            root.LYANN_EXPLORER && root.LYANN_EXPLORER.refresh && root.LYANN_EXPLORER.refresh();
        }
        // describeSkill lit { label, parent: { label } } ; le référentiel chargé garde les colonnes brutes.
        const nodeView = {
            get(code) {
                const node = index && index.byCode.get(code);
                if (!node) return null;
                const parent = node.kind === 'specialty' && index.byCode.get(node.parent_code);
                return { label: node.label_fr, parent: parent ? { label: parent.label_fr } : null };
            }
        };
        function describedFor(service) {
            return root.LYANN_TAXONOMY_UX.describeSkill(service, { features: { taxonomySkills: true }, ctx: { nodes: index ? nodeView : null }, candidates: candidatesFor(service) });
        }
        function draw() {
            const rows = services.map((service) => ({ service, described: describedFor(service) }));
            const pending = rows.some((row) => row.described.needsPrecision);
            hint.hidden = !pending;
            hint.textContent = pending ? 'Associez chaque compétence « À préciser » à un métier. Le nom d’origine reste visible.' : '';
            list.innerHTML = rows.map(({ service, described }) => {
                const note = described.needsPrecision ? '<span class="lyann-skill-flag">À préciser</span>' : '';
                return `<article class="lyann-skill-row"><div class="lyann-skill-copy"><strong>${esc(described.label || service.title || 'Compétence')}</strong>${note}</div><button type="button" class="lyann-skill-remove" data-remove="${esc(service.id)}">Retirer</button>${precision(service, described)}</article>`;
            }).join('') || '<p class="lyann-skill-empty">Aucune compétence pour l’instant.</p>';
        }
        function candidatesFor(service) {
            if (!index || service.taxonomy_node_code) return [];
            const match = root.LYANN_MARKETPLACE_TAXONOMY.matchQuery(index, service.title || '');
            return (match.codes || []).slice(0, 4).map((code) => {
                const node = index.byCode.get(code);
                return node && { code, label: node.label_fr, selectable: node.selectable !== false, active: true };
            }).filter(Boolean);
        }
        function precision(service, described) {
            if (!described.needsPrecision) return '';
            const buttons = (described.candidates || []).map((c) => `<button type="button" class="lyann-skill-chip" data-resolve="${esc(service.id)}" data-node="${esc(c.code)}">${esc(c.label)}</button>`).join('');
            const choice = buttons || '<button type="button" class="lyann-skill-chip" data-open-picker="1">Choisir un métier</button>';
            return `<div class="lyann-skill-matches">${choice}</div>`;
        }
        function setPicker(open) {
            host.classList.toggle('is-picking', open);
            drawer.hidden = !open;
            list.hidden = open;
            addBtn.hidden = open;
            if (!open) host.querySelector('#lyannSkillOtherInput').value = '';
            if (open) hint.hidden = true;
            else hint.hidden = !services.some((service) => describedFor(service).needsPrecision);
        }
        async function add(code, replacing) {
            const nodes = services.map((s) => s.taxonomy_node_code).filter((c) => c && !(replacing || []).includes(c));
            const plan = planAdd(nodes, code, entitlements);
            if (!plan.ok) { say(plan.message); return false; }
            say('Enregistrement…');
            const { error } = await client.supabase.rpc('lyann_sync_profile_skills_v2', { p_user: userId, p_nodes: plan.nodes });
            if (error) { say(/QUOTA|catégorie/i.test(error.message || '') ? 'Votre formule ne permet pas d’ajouter une compétence de plus.' : 'La compétence n’a pas été ajoutée. Réessayez.'); return false; }
            say('Compétence ajoutée.');
            await reload();
            return true;
        }
        function paintSteps() {
            other.hidden = true;
            steps.hidden = false;
            const tax = root.LYANN_MARKETPLACE_TAXONOMY;
            trailLabel.textContent = trail.map((step) => step.label).filter(Boolean).join(' · ');
            const button = (attrs, label, extra) => `<button type="button" class="lyann-skill-choice${extra || ''}" ${attrs}>${esc(label)}</button>`;
            if (!trail.length) {
                const families = tax && tax.FAMILIES ? tax.FAMILIES : [];
                steps.innerHTML = families.map((family) => button(`data-family="${esc(family.code)}"`, family.short)).join('')
                    + button('data-other="1"', 'Autre', ' is-quiet');
                say('Choisissez une catégorie.');
                return;
            }
            const family = index && index.families[trail[0].code];
            if (trail.length === 1) {
                const groups = family && family.groups.length ? family.groups : [];
                steps.innerHTML = groups.map((group) => button(`data-group="${esc(group.code)}"`, group.label || group.code)).join('')
                    + button('data-other="1"', 'Autre', ' is-quiet');
                say(groups.length ? 'Choisissez une sous-catégorie.' : 'Aucune sous-catégorie : précisez la compétence.');
                if (!groups.length) { other.hidden = false; }
                return;
            }
            const group = family && family.groups.find((item) => item.code === trail[1].code);
            const trades = group ? group.trades : [];
            steps.innerHTML = trades.map((trade) => button(`data-add="${esc(trade.code)}"`, trade.label)).join('')
                + button('data-other="1"', 'Autre', ' is-quiet');
            say('Choisissez une compétence.');
        }
        addBtn.addEventListener('click', () => {
            trail = [];
            setPicker(true);
            paintSteps();
        });
        host.addEventListener('click', async (event) => {
            if (event.target.closest('[data-open-picker]')) {
                trail = [];
                setPicker(true);
                paintSteps();
                return;
            }
            if (event.target.closest('[data-skill-back]')) {
                if (steps.hidden) { paintSteps(); return; }
                if (!trail.length) { setPicker(false); say(''); return; }
                trail.pop();
                paintSteps();
                return;
            }
            const familyBtn = event.target.closest('[data-family]');
            if (familyBtn) {
                const meta = root.LYANN_MARKETPLACE_TAXONOMY.FAMILIES.find((item) => item.code === familyBtn.dataset.family);
                trail = [{ code: familyBtn.dataset.family, label: meta ? meta.short : familyBtn.dataset.family }];
                paintSteps();
                return;
            }
            const groupBtn = event.target.closest('[data-group]');
            if (groupBtn) {
                trail = trail.slice(0, 1).concat([{ code: groupBtn.dataset.group, label: groupBtn.textContent.trim() }]);
                paintSteps();
                return;
            }
            const otherBtn = event.target.closest('[data-other]');
            if (otherBtn) {
                // Le champ prend la place de la liste : sous les catégories, le clavier le masquerait.
                steps.hidden = true;
                other.hidden = false;
                trailLabel.textContent = trail.map((step) => step.label).concat('Autre').join(' · ');
                const input = host.querySelector('#lyannSkillOtherInput');
                input.focus();
                const center = () => input.scrollIntoView({ block: 'center', behavior: 'smooth' });
                center();
                // Le clavier réduit la fenêtre après le focus : le champ est recentré une fois la place connue.
                const viewport = root.visualViewport || root;
                const onResize = () => { viewport.removeEventListener('resize', onResize); center(); };
                viewport.addEventListener('resize', onResize);
                setTimeout(() => viewport.removeEventListener('resize', onResize), 1500);
                say('Écrivez la compétence qui n’est pas dans la liste.');
                return;
            }
            const addBtn = event.target.closest('[data-add]');
            if (addBtn) {
                const node = index && index.byCode.get(addBtn.dataset.add);
                const trade = node && node.kind === 'trade' && [...index.byCode.values()].filter((item) => item.parent_code === node.code);
                if (trade && trade.length && !addBtn.dataset.confirm) {
                    steps.innerHTML = `<button type="button" class="lyann-skill-choice" data-add="${esc(node.code)}" data-confirm="1">Tout le métier</button>`
                        + trade.map((item) => `<button type="button" class="lyann-skill-choice" data-add="${esc(item.code)}" data-confirm="1">${esc(item.label_fr)}</button>`).join('');
                    say('Choisissez une spécialité, ou tout le métier.');
                    return;
                }
                if (await add(addBtn.dataset.add)) setPicker(false);
                return;
            }
            const keepFree = event.target.closest('[data-keep-free]');
            if (event.target.closest('#lyannSkillOtherSave') || keepFree) {
                const input = host.querySelector('#lyannSkillOtherInput');
                const text = (keepFree ? keepFree.dataset.keepFree : input.value).replace(/\s+/g, ' ').trim();
                if (text.length < 2) { say('Écrivez la compétence.'); return; }
                if (services.some((s) => fold(s.title).trim() === fold(text))) { say('Cette compétence est déjà sur votre profil.'); return; }
                if (!keepFree) {
                    say('Recherche du métier…');
                    let plan = { kind: 'free' };
                    try {
                        plan = await root.LYANN_MARKETPLACE_TAXONOMY.resolveFreeText(text, async (query) => {
                            const found = root.LyanAI && await root.LyanAI.searchTaxonomyNodes(query);
                            if (!found) throw new Error('taxonomy search unavailable');
                            return found.hits;
                        });
                    } catch (_) { plan = { kind: 'free' }; }
                    if (plan.kind === 'add') {
                        const hit = plan.hit;
                        const codes = services.map((s) => s.taxonomy_node_code).filter(Boolean);
                        if (hit.kind === 'specialty' && codes.includes(hit.trade_code)) {
                            const trade = index && index.byCode.get(hit.trade_code);
                            say(`Déjà couvert par « ${trade ? trade.label_fr : hit.trade_code} ».`);
                            return;
                        }
                        const narrower = hit.kind === 'trade' && index ? codes.filter((c) => { const node = index.byCode.get(c); return node && node.parent_code === hit.node_code; }) : [];
                        if (await add(hit.node_code, narrower)) { setPicker(false); say(`Ajoutée : ${hit.label_fr}.`); }
                        return;
                    }
                    if (plan.kind === 'confirm') {
                        other.hidden = true;
                        steps.hidden = false;
                        trailLabel.textContent = `« ${text} »`;
                        steps.innerHTML = plan.candidates.map((hit) => `<button type="button" class="lyann-skill-choice" data-add="${esc(hit.node_code)}" data-confirm="1">${esc(hit.label_fr)}</button>`).join('')
                            + `<button type="button" class="lyann-skill-choice is-quiet" data-keep-free="${esc(text)}">Garder « ${esc(text)} »</button>`;
                        say('Est-ce l’un de ces métiers ?');
                        return;
                    }
                }
                const family = trail[0] ? trail[0].label : 'Autre';
                say('Enregistrement…');
                try {
                    await client.addUserService(userId, text, 'Sur devis', 'Sur devis', family);
                    input.value = '';
                    setPicker(false);
                    say('Compétence ajoutée.');
                    await reload();
                } catch (_) { say('La compétence n’a pas été ajoutée. Réessayez.'); }
                return;
            }
            const resolveBtn = event.target.closest('[data-resolve]');
            if (resolveBtn) {
                const service = services.find((s) => s.id === resolveBtn.dataset.resolve);
                const call = root.LYANN_TAXONOMY_UX.resolveSkillArgs(service, resolveBtn.dataset.node);
                if (!call) { say('Ce choix n’est pas disponible.'); return; }
                const { error } = await client.supabase.rpc(call.rpc, call.args);
                say(error ? 'La précision n’a pas été enregistrée.' : 'Compétence précisée.');
                if (!error) await reload();
                return;
            }
            const removeBtn = event.target.closest('[data-remove]');
            if (!removeBtn) return;
            const service = services.find((s) => s.id === removeBtn.dataset.remove);
            if (!service) return;
            const priced = service.base_price != null || service.indicative_price != null || service.price_type || service.pricing_model;
            if (priced) { say('Cette compétence a un tarif : elle reste sur le profil.'); return; }
            if (service.taxonomy_node_code) {
                const nodes = services.map((s) => s.taxonomy_node_code).filter((code) => code && code !== service.taxonomy_node_code);
                const { error } = await client.supabase.rpc('lyann_sync_profile_skills_v2', { p_user: userId, p_nodes: nodes });
                say(error ? 'Le retrait a échoué.' : 'Compétence retirée.');
                if (!error) await reload();
                return;
            }
            const { error } = await client.supabase.from('services').delete().eq('id', service.id).eq('owner_id', userId);
            say(error ? 'Le retrait a échoué.' : 'Compétence retirée.');
            if (!error) await reload();
        });
        if (typeof root.document.addEventListener === 'function') {
            root.document.addEventListener('lyann-skills-changed', () => { if (host.isConnected) reload(); });
        }
        const loading = 'Chargement des compétences…';
        say(loading);
        root.LYANN_MARKETPLACE_TAXONOMY.load(client.supabase).then((loaded) => {
            index = loaded;
            if (!loaded) say('Le référentiel des métiers est indisponible.');
            return reload();
        }).then(() => {
            if (status.textContent === loading) say('');
        }).catch(() => say('Les compétences n’ont pas pu être chargées.'));
        return { mounted: true, controlsSave: true };
    }

    async function remove(serviceId) {
        if (!root || !schemaV2(root.LYANN_SUPABASE_LOCK) || !serviceId) return { ok: false };
        const client = root.LYANN_API_CLIENT || root.apiClient;
        const userId = await resolveUserId(client);
        if (!userId || !client || !client.supabase) return { ok: false };
        const { data, error } = await client.supabase.from('services').select('id,taxonomy_node_code,base_price,indicative_price,price_type,pricing_model').eq('id', serviceId).eq('owner_id', userId).maybeSingle();
        if (error || !data) return { ok: false };
        const priced = data.base_price != null || data.indicative_price != null || data.price_type || data.pricing_model;
        if (priced) return { ok: false, message: 'Cette compétence a un tarif : elle reste sur le profil.' };
        if (data.taxonomy_node_code) {
            const { data: rows } = await client.supabase.from('services').select('taxonomy_node_code').eq('owner_id', userId);
            const nodes = (rows || []).map((row) => row.taxonomy_node_code).filter((code) => code && code !== data.taxonomy_node_code);
            const result = await client.supabase.rpc('lyann_sync_profile_skills_v2', { p_user: userId, p_nodes: nodes });
            if (result.error) return { ok: false };
        } else {
            const result = await client.supabase.from('services').delete().eq('id', serviceId).eq('owner_id', userId);
            if (result.error) return { ok: false };
        }
        root.document.dispatchEvent(new Event('lyann-skills-changed'));
        return { ok: true };
    }

    const api = { mount, planAdd, remove, STAGING };
    Object.defineProperty(api, 'controlsSave', { get() { return root && schemaV2(root.LYANN_SUPABASE_LOCK) && root.document && !!root.document.getElementById('lyannSkillEditor'); } });
    return api;
});
