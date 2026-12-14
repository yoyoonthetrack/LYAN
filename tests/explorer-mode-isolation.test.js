const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const rootDir = path.join(__dirname, '..');
const source = fs.readFileSync(path.join(rootDir, 'explorer-ui.js'), 'utf8');

const ANNONCE_TITLE = 'Réparation Ordinateur UNIQUE';
const PROFILE_NAME = 'David B.';

function classList() {
    const names = new Set();
    return {
        add: (...items) => items.forEach((item) => names.add(item)),
        remove: (...items) => items.forEach((item) => names.delete(item)),
        toggle: (item, on) => { if (on) names.add(item); else names.delete(item); },
        contains: (item) => names.has(item)
    };
}

function element(id) {
    const node = {
        id,
        hidden: false,
        disabled: false,
        value: '',
        placeholder: '',
        textContent: '',
        className: '',
        dataset: {},
        style: {},
        classList: classList(),
        options: [{ value: '', textContent: '' }],
        childElementCount: 0,
        scrollWidth: 0,
        clientWidth: 0,
        scrollLeft: 0,
        offsetLeft: 0,
        offsetWidth: 0,
        listeners: {},
        attrs: {},
        children: [],
        open: false,
        _html: '',
        setAttribute(name, value) { this.attrs[name] = String(value); },
        getAttribute(name) { return Object.prototype.hasOwnProperty.call(this.attrs, name) ? this.attrs[name] : null; },
        removeAttribute(name) { delete this.attrs[name]; },
        addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
        removeEventListener() {},
        dispatch(type, event = {}) { (this.listeners[type] || []).forEach((fn) => fn(event)); },
        querySelector(sel) {
            if (sel === '.explorer-card') return this._html.includes('explorer-card') ? { classList: classList() } : null;
            if (sel === 'span') return this.span || null;
            return null;
        },
        querySelectorAll() { return []; },
        appendChild(child) { this.children.push(child); return child; },
        contains() { return false; },
        focus() {},
        showModal() { this.open = true; },
        close() { this.open = false; }
    };
    Object.defineProperty(node, 'innerHTML', {
        get() { return this._html; },
        set(value) { this._html = String(value); }
    });
    return node;
}

function boot() {
    const annonceQueue = [];
    const profileQueue = [];
    const nodes = {};
    const elementFor = (id) => nodes[id] || (nodes[id] = element(id));
    const explorer = elementFor('explorer');
    const results = elementFor('explorerResults');
    const title = elementFor('explorerTitle');
    const search = elementFor('explorerSearchInput');
    const label = element('search-label');
    explorer.querySelector = (sel) => {
        if (sel === 'label[for="explorerSearchInput"]') return label;
        if (sel === '.explorer-card') return explorer._html.includes('explorer-card') ? {} : null;
        return null;
    };
    const tabAnnonces = elementFor('tab-annonces');
    const tabLyanneurs = elementFor('tab-lyanneurs');
    const body = element('body');
    const html = element('html');
    const listeners = {};
    const location = {
        pathname: '/results.html',
        search: '?mode=annonces',
        hash: '',
        href: 'http://127.0.0.1/results.html?mode=annonces'
    };
    const store = new Map();
    const document = {
        readyState: 'complete',
        documentElement: html,
        body,
        activeElement: null,
        head: element('head'),
        addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
        removeEventListener() {},
        getElementById(id) {
            if (id === 'explorerFab') return nodes[id] || null;
            return elementFor(id);
        },
        querySelector() { return null; },
        querySelectorAll(sel) {
            if (sel === '.mobile-bottom-nav .nav-tab') return [tabAnnonces, tabLyanneurs];
            return [];
        },
        createElement() {
            const node = element('');
            node.span = { textContent: '' };
            Object.defineProperty(node, 'id', {
                configurable: true,
                get() { return this._id || ''; },
                set(value) {
                    this._id = value;
                    if (value) nodes[value] = node;
                }
            });
            return node;
        }
    };
    const context = {
        document,
        location,
        history: {
            replaceState(_state, _title, url) {
                const query = String(url).split('?')[1] || '';
                location.search = query ? `?${query}` : '';
            },
            back() {}
        },
        sessionStorage: {
            getItem: (key) => (store.has(key) ? store.get(key) : null),
            setItem: (key, value) => store.set(key, String(value)),
            removeItem: (key) => store.delete(key)
        },
        URL,
        URLSearchParams,
        setTimeout,
        clearTimeout,
        queueMicrotask,
        requestAnimationFrame: (fn) => fn(),
        Map,
        Set,
        Promise,
        console,
        addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
        removeEventListener() {},
        dispatchEvent() {},
        CustomEvent: function CustomEvent() {},
        matchMedia: () => ({ matches: false }),
        scrollY: 0,
        escapeHtmlAttr: (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch])),
        formatPublicName: (profile) => {
            const first = profile.first_name || 'Lyanneur';
            const initial = String(profile.last_name || '').match(/[A-Za-zÀ-ÿ]/);
            return initial ? `${first} ${initial[0].toUpperCase()}.` : first;
        },
        getLyannAvatarUrl: () => '',
        LyanAI: { normalizeText: (value) => String(value || '').toLowerCase() },
        LYANN_TERRITORY_DATASET: {},
        LYANN_ANNONCE_FORMAT: {
            priceLabel: () => 'Les Lyanneurs me proposent leurs prix',
            dateLabel: () => 'Date flexible',
            relativeAge: () => 'il y a 18 h',
            dateMode: () => '',
            categoryLine: (row) => row.category || '',
            ratingLabel: () => '',
            verifiedLabel: () => ''
        },
        LYANN_AUTH_STATE: {
            ready: () => Promise.resolve(),
            getSnapshot: () => ({ userId: '', status: 'ready' }),
            subscribe() {},
            isAuthenticated: () => false
        },
        LYANN_API_CLIENT: { supabase: {}, getCurrentUserId: () => '' },
        LYANN_MARKETPLACE_TAXONOMY: {
            FAMILIES: [],
            TILES: [],
            normalizeFamilyParam: () => '',
            filtersAcrossModes: (current, saved) => ({
                query: '', category: '', service: '', area: '', territory: '', commune: '',
                urgency: '', budget: '', family: '', groups: '', job: '', specialty: '',
                ...(saved || {}),
                territory: current.territory || '',
                commune: current.commune || '',
                area: current.area || ''
            }),
            placeLabel: () => 'Tous les territoires',
            matchQuery: () => null,
            familyMeta: () => null,
            iconSvg: () => '',
            fold: (value) => String(value || '').toLowerCase(),
            familyOf: () => '',
            load: () => Promise.resolve(null)
        },
        LYANN_EXPLORER_REPOSITORY: {
            discover: (records) => records || [],
            taxonomy: () => Promise.resolve([]),
            loadRequests: () => new Promise((resolve) => annonceQueue.push(resolve)),
            load: () => new Promise((resolve) => profileQueue.push(resolve))
        }
    };
    const sandbox = vm.createContext(context);
    sandbox.window = sandbox;
    vm.runInContext(source, sandbox, { filename: 'explorer-ui.js' });
    return {
        sandbox,
        explorer,
        results,
        title,
        search,
        tabAnnonces,
        tabLyanneurs,
        annonceQueue,
        profileQueue,
        releaseAnnonces() {
            const release = annonceQueue.shift();
            release?.([{
                id: 'annonce-reparation',
                title: ANNONCE_TITLE,
                description: 'Réparer un ordinateur',
                status: 'OPEN',
                category: 'Dépannage Informatique',
                location: 'Basse-Terre',
                requester_id: 'ludivine',
                profiles: { first_name: 'Ludivine', last_name: 'C' }
            }]);
        },
        releaseProfiles() {
            const release = profileQueue.shift();
            release?.([{
                id: 'profile-david',
                first_name: 'David',
                last_name: 'Baptiste',
                city: 'Baie-Mahault',
                territory: 'Guadeloupe',
                skills: ['Dépannage']
            }]);
        }
    };
}

async function tick() {
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
}

async function drain(queue, release) {
    await tick();
    assert.ok(queue.length, 'une requête doit être en cours');
    while (queue.length) release();
    await tick();
}

function assertMode(app, mode, content) {
    assert.equal(app.explorer.dataset.mode, mode);
    assert.equal(app.results.dataset.resultsMode, mode);
    assert.equal(app.title.textContent, mode === 'annonces' ? 'Annonces' : 'Lyanneurs');
    assert.equal(app.search.placeholder, mode === 'annonces'
        ? 'Rechercher une annonce, un besoin…'
        : 'Rechercher un talent, un service…');
    const selected = mode === 'annonces' ? app.tabAnnonces : app.tabLyanneurs;
    const other = mode === 'annonces' ? app.tabLyanneurs : app.tabAnnonces;
    assert.equal(selected.getAttribute('aria-selected'), 'true');
    assert.equal(other.getAttribute('aria-selected'), 'false');
    const fab = app.sandbox.document.getElementById('explorerFab');
    assert.equal(fab.querySelector('span').textContent, mode === 'annonces' ? 'Poster un besoin' : 'Proposer mes talents');
    if (mode === 'annonces') {
        assert.match(app.results.innerHTML, new RegExp(ANNONCE_TITLE));
        assert.match(app.results.innerHTML, /explorer-annonce-compact/);
        assert.match(app.results.innerHTML, /Prix sur proposition/);
        assert.doesNotMatch(app.results.innerHTML, /explorer-profile-card/);
        assert.doesNotMatch(app.results.innerHTML, new RegExp(PROFILE_NAME));
    } else {
        assert.match(app.results.innerHTML, new RegExp(PROFILE_NAME));
        assert.match(app.results.innerHTML, /explorer-profile-card/);
        assert.doesNotMatch(app.results.innerHTML, /explorer-annonce-compact/);
        assert.doesNotMatch(app.results.innerHTML, new RegExp(ANNONCE_TITLE));
        assert.doesNotMatch(app.results.innerHTML, /Prix sur proposition/);
    }
    if (content) assert.match(app.results.innerHTML, content);
}

test('a late annonces response cannot paint over Lyanneurs, and the reverse', async () => {
    const app = boot();
    await drain(app.annonceQueue, () => app.releaseAnnonces());
    assertMode(app, 'annonces');

    app.sandbox.lyannRefreshExplorerResults();
    app.sandbox.__lyannNavEpoch = 2;
    app.sandbox.__lyannDestination = 'lyanneurs';
    app.sandbox.LYANN_EXPLORER.switchMode('lyanneurs');
    assert.equal(app.explorer.dataset.mode, 'lyanneurs');
    assert.equal(app.title.textContent, 'Lyanneurs');
    assert.equal(app.search.placeholder, 'Rechercher un talent, un service…');
    assert.doesNotMatch(app.results.innerHTML, /explorer-annonce-compact/);
    assert.doesNotMatch(app.results.innerHTML, new RegExp(ANNONCE_TITLE));

    await tick();
    app.releaseAnnonces();
    await tick();
    assert.doesNotMatch(app.results.innerHTML, new RegExp(ANNONCE_TITLE));
    assert.equal(app.explorer.dataset.mode, 'lyanneurs');

    await drain(app.profileQueue, () => app.releaseProfiles());
    assertMode(app, 'lyanneurs');

    app.sandbox.lyannRefreshExplorerResults();
    app.sandbox.__lyannNavEpoch = 3;
    app.sandbox.__lyannDestination = 'annonces';
    app.sandbox.LYANN_EXPLORER.switchMode('annonces');
    assert.equal(app.explorer.dataset.mode, 'annonces');
    assert.match(app.results.innerHTML, new RegExp(ANNONCE_TITLE));
    assert.doesNotMatch(app.results.innerHTML, /explorer-profile-card/);

    await tick();
    app.releaseProfiles();
    await tick();
    assertMode(app, 'annonces');
});

test('thirty rapid alternations keep only the last destination contents', async () => {
    const app = boot();
    await drain(app.annonceQueue, () => app.releaseAnnonces());
    app.sandbox.LYANN_EXPLORER.switchMode('lyanneurs');
    await drain(app.profileQueue, () => app.releaseProfiles());
    assertMode(app, 'lyanneurs');

    let next = 'annonces';
    for (let i = 0; i < 30; i += 1) {
        app.sandbox.__lyannNavEpoch = (app.sandbox.__lyannNavEpoch || 0) + 1;
        app.sandbox.__lyannDestination = next;
        app.sandbox.LYANN_EXPLORER.switchMode(next);
        assert.equal(app.explorer.dataset.mode, next);
        assert.equal(app.results.dataset.resultsMode, next);
        if (next === 'annonces') assert.doesNotMatch(app.results.innerHTML, /explorer-profile-card/);
        else assert.doesNotMatch(app.results.innerHTML, /explorer-annonce-compact/);
        next = next === 'annonces' ? 'lyanneurs' : 'annonces';
    }
    while (app.annonceQueue.length) app.releaseAnnonces();
    while (app.profileQueue.length) app.releaseProfiles();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await Promise.resolve();
    assertMode(app, 'lyanneurs');
});

test('switching during a search or a filter ignores the obsolete response', async () => {
    const app = boot();
    await drain(app.annonceQueue, () => app.releaseAnnonces());

    const category = app.sandbox.document.getElementById('explorerCategory');
    category.value = 'Jardin';
    category.dispatch('change');
    app.sandbox.__lyannNavEpoch = 4;
    app.sandbox.__lyannDestination = 'lyanneurs';
    app.sandbox.LYANN_EXPLORER.switchMode('lyanneurs');
    assert.doesNotMatch(app.results.innerHTML, new RegExp(ANNONCE_TITLE));
    await tick();
    app.releaseAnnonces();
    await tick();
    assert.equal(app.explorer.dataset.mode, 'lyanneurs');
    assert.doesNotMatch(app.results.innerHTML, /explorer-annonce-compact/);

    await drain(app.profileQueue, () => app.releaseProfiles());
    assertMode(app, 'lyanneurs');

    app.search.value = 'ordinateur';
    app.sandbox.document.getElementById('explorerSearchForm').dispatch('submit', { preventDefault() {} });
    app.sandbox.__lyannNavEpoch = 5;
    app.sandbox.__lyannDestination = 'annonces';
    app.sandbox.LYANN_EXPLORER.switchMode('annonces');
    await tick();
    app.releaseProfiles();
    await tick();
    assertMode(app, 'annonces');
});

test('returning from Messages or Profil shows that destination only', async () => {
    const app = boot();
    await drain(app.annonceQueue, () => app.releaseAnnonces());
    app.sandbox.LYANN_EXPLORER.switchMode('lyanneurs');
    await drain(app.profileQueue, () => app.releaseProfiles());
    assertMode(app, 'lyanneurs');

    app.sandbox.__lyannNavEpoch = 2;
    app.sandbox.__lyannDestination = 'annonces';
    app.sandbox.LYANN_EXPLORER.switchMode('annonces');
    app.sandbox.lyannRefreshExplorerResults();
    app.sandbox.__lyannNavEpoch = 3;
    app.sandbox.__lyannDestination = 'messages';
    app.sandbox.LYANN_EXPLORER.switchMode('lyanneurs');
    assertMode(app, 'lyanneurs');
    await tick();
    app.releaseAnnonces();
    await tick();
    assertMode(app, 'lyanneurs');

    app.sandbox.__lyannNavEpoch = 4;
    app.sandbox.__lyannDestination = 'profile';
    app.sandbox.LYANN_EXPLORER.switchMode('annonces');
    assertMode(app, 'annonces');
    app.sandbox.lyannRefreshExplorerResults();
    app.sandbox.__lyannNavEpoch = 5;
    app.sandbox.__lyannDestination = 'lyanneurs';
    app.sandbox.LYANN_EXPLORER.switchMode('lyanneurs');
    await tick();
    app.releaseAnnonces();
    await tick();
    assertMode(app, 'lyanneurs');
});
