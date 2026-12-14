const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const router = fs.readFileSync(path.join(root, 'app-router.js'), 'utf8');
const messaging = fs.readFileSync(path.join(root, 'messaging-ui.js'), 'utf8');
const surfaces = fs.readFileSync(path.join(root, 'surface-manager.js'), 'utf8');

test('search Enter closes the native keyboard once and leaves message composers alone', () => {
    assert.match(router, /function releaseSearchFocus\(input\)/);
    assert.match(router, /keyboard\.hide/);
    assert.match(router, /lyannSearchAt/);
    assert.match(router, /#chatInputForm/);
    assert.match(router, /input\.tagName !== 'INPUT'/);
    assert.match(messaging, /input\.id !== 'chatSearchInput'/);
    assert.doesNotMatch(router, /chatInputField/);
    const results = fs.readFileSync(path.join(root, 'results.html'), 'utf8');
    assert.match(results, /id="explorerSearchInput"[^>]*enterkeyhint="search"/);
    assert.match(results, /id="chatSearchInput"[^>]*enterkeyhint="search"/);
    assert.match(results, /id="chatInputField"/);
});

test('a main tab starts its own scroller at the top, and a fiche return does not', () => {
    assert.match(router, /payload\.fromTab/);
    assert.match(router, /MAIN_TABS/);
    assert.match(router, /pinDestinationToTop\(name\)/);
    assert.match(router, /chatContactsList/);
    assert.match(router, /publicMemberProfileModal/);
    assert.match(router, /explorer-annonces-map-view/);
    assert.match(messaging, /options\.scrollTop/);
    assert.match(messaging, /openList\(\{ restore: true \}\)/);
    assert.match(surfaces, /__lyannTabScrollReset/);
    assert.match(router, /scrollTop: !!payload\.fromTab/);
    assert.doesNotMatch(router, /routeFromLocation[\s\S]{0,400}fromTab/);
});

function classList() {
    const names = new Set();
    return {
        add: (...items) => items.forEach((item) => names.add(item)),
        remove: (...items) => items.forEach((item) => names.delete(item)),
        toggle: (item, on) => { if (on) names.add(item); else names.delete(item); },
        contains: (item) => names.has(item)
    };
}

test('tapping the current Annonces tab scrolls that page to the top', async () => {
    const scrolled = [];
    const scrollingElement = { scrollTop: 480, scrollTo(x, y) { this.scrollTop = y; scrolled.push(y); } };
    const explorer = {
        id: 'explorer',
        scrollTop: 220,
        style: {},
        classList: classList(),
        setAttribute() {},
        removeAttribute() {},
        scrollTo(x, y) { this.scrollTop = y; }
    };
    const listeners = {};
    const document = {
        readyState: 'complete',
        documentElement: { classList: classList(), style: {}, scrollTop: 480, scrollTo() {} },
        scrollingElement,
        head: { appendChild() {} },
        body: { classList: classList(), style: {}, scrollTop: 0, scrollTo() {}, appendChild() {} },
        addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
        getElementById(id) { return id === 'explorer' ? explorer : null; },
        querySelector(sel) { return sel === 'main' ? explorer : null; },
        querySelectorAll() { return []; },
        createElement() { return { id: '', className: '', style: {}, setAttribute() {}, appendChild() {}, classList: classList() }; }
    };
    const tab = {
        id: 'tab-annonces',
        closest(sel) { return sel.includes('tab-annonces') ? tab : null; },
        getAttribute() { return null; }
    };
    const location = {
        pathname: '/results.html',
        search: '?mode=annonces',
        hash: '',
        href: 'http://127.0.0.1/results.html?mode=annonces',
        assign() {}
    };
    const context = {
        window: {},
        document,
        location,
        history: { replaceState() {}, back() {} },
        URL,
        URLSearchParams,
        setTimeout,
        clearTimeout,
        requestAnimationFrame(fn) { fn(); },
        addEventListener() {},
        requestIdleCallback() {},
        dispatchEvent() {},
        CustomEvent: function CustomEvent() {},
        console,
        sessionStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
        Date
    };
    const sandbox = vm.createContext(context);
    sandbox.window = sandbox;
    vm.runInContext(router, sandbox, { filename: 'app-router.js' });
    sandbox.LYANN_EXPLORER = { switchMode() {} };
    listeners.click.forEach((fn) => fn({
        target: tab,
        preventDefault() {},
        stopPropagation() {},
        stopImmediatePropagation() {}
    }));
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(scrollingElement.scrollTop, 0);
    assert.equal(explorer.scrollTop, 0);
    assert.ok(scrolled.includes(0));
});
