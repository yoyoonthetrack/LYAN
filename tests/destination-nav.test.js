const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const router = fs.readFileSync(path.join(root, 'app-router.js'), 'utf8');
const messaging = fs.readFileSync(path.join(root, 'messaging-ui.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'style.css'), 'utf8');
const cards = fs.readFileSync(path.join(root, 'explorer-annonces-ux.css'), 'utf8');

test('one pending navigation is replaced, and Messages parks the page behind it', () => {
    assert.match(router, /function claimDestination\(name\)/);
    assert.match(router, /if \(pendingNavTimer\) clearTimeout\(pendingNavTimer\)/);
    assert.match(router, /if \(\(window\.__lyannNavEpoch \|\| 0\) !== epoch\) return/);
    assert.match(router, /dest === lastHardNavTarget && now - lastHardNavAt < 450/);
    assert.match(router, /lyann-destination-messages/);
    assert.match(messaging, /if \(epoch !== window\.__lyannNavEpoch\) return false/);
    assert.match(css, /html\.lyann-destination-messages #discover/);
    assert.match(css, /lyann-inbox-nav-offset/);
    assert.match(css, /html\.lyann-destination-messages body\.chat-list-open:not\(\.chat-conversation-open\) \.navbar/);
    assert.match(css, /html\.lyann-destination-messages body\.chat-list-open:not\(\.chat-conversation-open\) \.mobile-bottom-nav/);
    assert.match(cards, /height: 100%/);
    assert.match(cards, /margin-top: auto/);
    assert.match(cards, /grid-template-areas: "author fav" "labels labels"/);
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

test('thirty rapid tab changes leave only the last destination', async () => {
    const assigns = [];
    const htmlClass = classList();
    const bodyClass = classList();
    const document = {
        readyState: 'complete',
        documentElement: { classList: htmlClass },
        head: { appendChild() {} },
        body: { classList: bodyClass, style: {}, appendChild() {} },
        addEventListener() {},
        getElementById() { return null; },
        querySelector() { return null; },
        querySelectorAll() { return []; },
        createElement() {
            return { id: '', className: '', style: {}, setAttribute() {}, appendChild() {} };
        }
    };
    const location = {
        pathname: '/discover.html',
        search: '',
        hash: '',
        href: 'http://127.0.0.1/discover.html',
        assign(url) { assigns.push(url); }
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
        addEventListener() {},
        requestIdleCallback() {},
        dispatchEvent() {},
        CustomEvent: function CustomEvent() {},
        console,
        sessionStorage: { getItem() { return null; }, setItem() {}, removeItem() {} }
    };
    const sandbox = vm.createContext(context);
    sandbox.window = sandbox;
    sandbox.dispatchEvent = function dispatchEvent() {};
    vm.runInContext(router, sandbox);

    const sequence = [];
    for (let i = 0; i < 30; i += 1) {
        sequence.push(['discover', 'lyanneurs', 'annonces', 'messages', 'profile'][i % 5]);
    }
    sequence[29] = 'annonces';
    for (const name of sequence) {
        sandbox.LYANN_ROUTER.go(name);
    }
    await new Promise((resolve) => setTimeout(resolve, 220));
    assert.deepEqual(assigns, ['results.html?mode=annonces']);
    assert.equal(htmlClass.contains('lyann-destination-messages'), false);
    assert.equal(sandbox.__lyannDestination, 'annonces');
});
