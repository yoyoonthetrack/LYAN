const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const path = require('path');
const { chromium, webkit } = require('@playwright/test');

const root = path.join(__dirname, '..');
const router = fs.readFileSync(path.join(root, 'app-router.js'), 'utf8');
const resumeSource = fs.readFileSync(path.join(root, 'script.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'style.css'), 'utf8');

test('the tab bar is in the page before the heavy scripts and resume does not wait for the profile', () => {
    for (const file of ['discover.html', 'results.html']) {
        const html = fs.readFileSync(path.join(root, file), 'utf8');
        const nav = html.indexOf('class="mobile-bottom-nav"');
        const heavy = html.indexOf('payment-script.js');
        assert.ok(nav > 0 && heavy > nav, file);
        assert.match(html, /lyann_resume_hold/);
        assert.match(html, /id="tab-annonces"/);
        assert.match(html, /id="tab-profile"/);
    }
    const session = resumeSource.slice(
        resumeSource.indexOf("if (event === 'INITIAL_SESSION')"),
        resumeSource.indexOf("} else if (event === 'SIGNED_IN'")
    );
    assert.match(session, /Promise\.all\(\[headerTask, resumeTask\]\)/);
    assert.ok(session.indexOf('resumeSavedConversation') < session.indexOf('Promise.all'));
    assert.match(router, /__lyannProfileEpoch/);
    assert.match(resumeSource, /epoch !== window\.__lyannProfileEpoch/);
});

test('leaving Messages for Annonces closes the screen and holds resume', () => {
    const leave = router.slice(router.indexOf('function go('), router.indexOf('const protectedControls'));
    assert.match(leave, /lyann_resume_hold/);
    assert.match(leave, /dismissMessagingChrome\(\)/);
    assert.match(leave, /'annonces'/);
    const openExplorer = router.slice(router.indexOf('function openExplorer'), router.indexOf("register('discover'"));
    assert.match(openExplorer, /syncShellTab\(tabId\)/);
    assert.match(openExplorer, /switchMode\(resolved\)/);
    const resumeFn = resumeSource.slice(
        resumeSource.indexOf('async function resumeSavedConversation'),
        resumeSource.indexOf('// Subscribe to Supabase Auth Changes')
    );
    assert.match(resumeFn, /lyann_resume_hold/);
    assert.match(resumeFn, /leftForNavigation/);
});

test('interface chrome cannot be selected and editable or contractual text can', () => {
    const block = css.slice(css.indexOf('Long-press selects text only'), css.indexOf('/* The live dossier stays'));
    assert.match(block, /\.nav-tab,[\s\S]*-webkit-user-select:\s*none;/);
    assert.match(block, /\.explorer-card,/);
    assert.match(block, /label:not\(:has\(input, textarea, select/);
    assert.match(block, /#chatInputField,[\s\S]*-webkit-user-select:\s*text;/);
    assert.match(block, /\.chat-msg-bubble,/);
    assert.match(block, /\.chat-active-dossier,/);
    assert.match(block, /-webkit-touch-callout:\s*default;/);
    assert.doesNotMatch(block, /pointer-events:\s*none/);
    assert.doesNotMatch(block, /#chatModal\s*\{[^}]*user-select:\s*none/);
});

function fixture(kind) {
    const messages = kind === 'messages' || kind === 'lyanneurs-messages' || kind === 'annonces-messages';
    const mode = kind.startsWith('annonces') ? 'annonces' : (kind.startsWith('lyanneurs') ? 'lyanneurs' : '');
    return `<!doctype html><html><head><link rel="stylesheet" href="/style.css"></head>
<body class="${messages ? 'lyann-messaging-open chat-list-open' : ''}">
<nav class="mobile-bottom-nav" role="tablist">
  <a class="nav-tab" id="tab-discover" href="/discover.html"><span>Découvrir</span></a>
  <a class="nav-tab ${mode === 'lyanneurs' ? 'active' : ''}" id="tab-lyanneurs" href="/results.html?mode=lyanneurs"><span>Lyanneurs</span></a>
  <a class="nav-tab ${mode === 'annonces' ? 'active' : ''}" id="tab-annonces" href="/results.html?mode=annonces"><span>Annonces</span></a>
  <button type="button" class="nav-tab ${messages ? 'active' : ''}" id="tab-messages" aria-selected="${messages ? 'true' : 'false'}">Messages</button>
</nav>
<article class="explorer-card"><h2 class="explorer-title">Besoin de test</h2><p>Texte de carte</p></article>
<label>Titre du filtre</label>
<label>Note <input id="wrappedField" value="copie"></label>
<div id="chatModal" class="${messages ? 'active' : ''}">
  <div class="chat-msg-bubble"><p class="chat-msg-text">Message à copier 43,49 €</p></div>
  <textarea id="chatInputField">brouillon à coller</textarea>
  <section class="chat-active-dossier"><p>Prestation 42,00 €</p><button type="button" id="payButton">Payer</button></section>
</div>
<div id="explorer"></div>
<script src="/app-router.js"></script>
<script>
  // Latence de l'application, mesurée DANS la page (horloge de la page), pas autour des appels du banc d'essai : sous charge,
  // les allers-retours Playwright et le lancement du navigateur ajoutent des secondes qui ne disent rien du routeur.
  for (const type of ['pointerdown', 'mousedown', 'touchstart', 'pointerup', 'mouseup', 'touchend', 'click']) {
    document.addEventListener(type, () => {
      if (window.__clickAt !== undefined) return;
      window.__clickAt = performance.now();
      try { sessionStorage.setItem('lyann_test_click_epoch', String(performance.timeOrigin + performance.now())); } catch (_) {}
    }, true);
  }
  window.LYANN_EXPLORER = { switchMode(next) { window.__switchedAt = performance.now(); document.body.dataset.switched = next; } };
  document.body.dataset.navStart = String(performance.timeOrigin);
  document.body.dataset.resume = sessionStorage.getItem('lyann_resume_hold') === '1' ? 'held' : 'free';
</script>
</body></html>`;
}

function startServer() {
    const server = http.createServer((req, res) => {
        const url = new URL(req.url, 'http://127.0.0.1');
        if (url.pathname === '/style.css') {
            res.writeHead(200, { 'content-type': 'text/css' });
            res.end(fs.readFileSync(path.join(root, 'style.css')));
            return;
        }
        if (url.pathname === '/app-router.js') {
            res.writeHead(200, { 'content-type': 'text/javascript' });
            res.end(fs.readFileSync(path.join(root, 'app-router.js')));
            return;
        }
        const kind = url.pathname.endsWith('discover.html')
            ? 'discover'
            : (url.searchParams.get('mode') === 'annonces' ? 'annonces' : 'lyanneurs');
        const opened = url.searchParams.get('messages') === '1';
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(fixture(opened ? `${kind}-messages` : kind));
    });
    return new Promise((resolve) => {
        server.listen(0, '127.0.0.1', () => resolve(server));
    });
}

async function selectionReport(page) {
    return page.evaluate(() => {
        const read = (selector) => getComputedStyle(document.querySelector(selector)).webkitUserSelect
            || getComputedStyle(document.querySelector(selector)).userSelect;
        const field = document.querySelector('#chatInputField');
        field.focus();
        field.setSelectionRange(0, 9);
        const wrapped = document.querySelector('#wrappedField');
        wrapped.focus();
        wrapped.setSelectionRange(0, 5);
        return {
            nav: read('#tab-annonces'),
            card: read('.explorer-card'),
            label: read('label'),
            field: read('#chatInputField'),
            fieldRange: field.value.slice(field.selectionStart, field.selectionEnd),
            wrapped: read('#wrappedField'),
            wrappedRange: wrapped.value.slice(wrapped.selectionStart, wrapped.selectionEnd),
            message: read('.chat-msg-text'),
            dossier: read('.chat-active-dossier p'),
            pay: read('#payButton'),
            disabled: field.disabled,
            readOnly: field.readOnly
        };
    });
}

test('WebKit and Chromium keep the Annonces tab on the Annonces screen', async () => {
    const server = await startServer();
    const origin = `http://127.0.0.1:${server.address().port}`;
    const failures = [];
    try {
        for (const engine of [webkit, chromium]) {
            const name = engine === webkit ? 'webkit' : 'chromium';
            const browser = await engine.launch();
            try {
                const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } });
                await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
                await page.goto(`${origin}/results.html?mode=lyanneurs&messages=1`, { waitUntil: 'domcontentloaded' });
                await page.locator('#tab-annonces').click();
                await page.waitForFunction(() => document.body.dataset.switched === 'annonces');
                const elapsed = await page.evaluate(() => window.__switchedAt - window.__clickAt);
                const state = await page.evaluate(() => ({
                    switched: document.body.dataset.switched,
                    url: location.pathname + location.search,
                    annonces: document.querySelector('#tab-annonces').classList.contains('active'),
                    messages: document.querySelector('#tab-messages').classList.contains('active'),
                    annoncesCurrent: document.querySelector('#tab-annonces').getAttribute('aria-current'),
                    messagesCurrent: document.querySelector('#tab-messages').getAttribute('aria-current'),
                    chat: document.querySelector('#chatModal').classList.contains('active'),
                    open: document.body.classList.contains('lyann-messaging-open'),
                    hold: sessionStorage.getItem('lyann_resume_hold')
                }));
                assert.equal(state.switched, 'annonces', name);
                assert.match(state.url, /mode=lyanneurs/, name);
                assert.equal(state.annonces, true, name);
                assert.equal(state.messages, false, name);
                assert.equal(state.annoncesCurrent, 'page', name);
                assert.equal(state.messagesCurrent, null, name);
                assert.equal(state.chat, false, name);
                assert.equal(state.open, false, name);
                assert.equal(state.hold, '1', name);
                assert.ok(Number.isFinite(elapsed) && elapsed >= 0 && elapsed < 800, `${name} took ${elapsed}ms`);

                await page.goto(`${origin}/results.html?mode=annonces&messages=1`, { waitUntil: 'domcontentloaded' });
                await page.locator('#tab-annonces').click();
                await page.waitForFunction(() => document.body.dataset.switched === 'annonces' && !document.body.classList.contains('lyann-messaging-open'));
                const again = await page.evaluate(() => ({
                    annonces: document.querySelector('#tab-annonces').classList.contains('active'),
                    messages: document.querySelector('#tab-messages').classList.contains('active'),
                    open: document.body.classList.contains('lyann-messaging-open')
                }));
                assert.equal(again.annonces, true, name);
                assert.equal(again.messages, false, name);
                assert.equal(again.open, false, name);

                await page.goto(`${origin}/discover.html?messages=1`, { waitUntil: 'domcontentloaded' });
                await page.locator('#tab-annonces').click();
                await page.waitForURL(/results\.html\?mode=annonces$/);
                await page.waitForFunction(() => document.body.dataset.navStart);
                const landed = await page.evaluate(() => ({
                    // Délai entre le clic et le début de la navigation vers la page cible : c'est ce que le routeur contrôle.
                    cross: Number(document.body.dataset.navStart) - Number(sessionStorage.getItem('lyann_test_click_epoch')),
                    resume: document.body.dataset.resume,
                    open: document.body.classList.contains('lyann-messaging-open'),
                    annonces: document.querySelector('#tab-annonces').classList.contains('active'),
                    messages: document.querySelector('#tab-messages').classList.contains('active')
                }));
                assert.equal(landed.resume, 'held', name);
                assert.equal(landed.open, false, name);
                assert.equal(landed.annonces, true, name);
                assert.equal(landed.messages, false, name);
                assert.ok(Number.isFinite(landed.cross) && landed.cross >= 0 && landed.cross < 1500, `${name} cross navigation ${landed.cross}ms`);

                const selection = await selectionReport(page);
                for (const key of ['nav', 'card', 'label', 'pay']) assert.equal(selection[key], 'none', `${name} ${key}`);
                for (const key of ['field', 'wrapped', 'message', 'dossier']) assert.equal(selection[key], 'text', `${name} ${key}`);
                assert.equal(selection.fieldRange, 'brouillon', name);
                assert.equal(selection.wrappedRange, 'copie', name);
                assert.equal(selection.disabled, false, name);
                assert.equal(selection.readOnly, false, name);
            } catch (error) {
                failures.push(`${name}: ${error.message}`);
            } finally {
                await browser.close();
            }
        }
    } finally {
        await new Promise((resolve) => server.close(resolve));
    }
    assert.deepEqual(failures, []);
});
