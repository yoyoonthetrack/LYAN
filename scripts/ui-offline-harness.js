'use strict';
/*
 * Banc visuel HORS LIGNE : sert l'arbre de travail et répond à Supabase par des données SYNTHÉTIQUES, dans un vrai navigateur (WebKit/Chromium).
 *
 *  · Aucun trafic vers un projet hébergé : toute requête vers *.supabase.co est interceptée et servie par les jeux de données locaux ;
 *    une requête vers l'ancienne Production ou vers Staging fait échouer la capture (gardes ci-dessous).
 *  · La clé « anonyme » injectée est un jeton factice sans valeur ; aucune clé réelle n'est lue ni écrite.
 *  · Les polices et ressources tierces sont refusées : le rendu utilise les polices du système (métriques proches, jamais identiques).
 *
 * API : const h = await startHarness(); const s = await h.open({ width, height, native, member, path }); … await h.close();
 */
const fs = require('fs');
const http = require('http');
const path = require('path');
const { webkit, chromium, devices } = require('playwright');

const ROOT = path.join(__dirname, '..');
const REBUILD_REF = 'bmbmdnytctdxktwjmmqn';
const FORBIDDEN_REFS = ['gzispjfoywklpqatjyop', 'tdktfbtqceldlaeqjtow'];
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.gif': 'image/gif', '.mp4': 'video/mp4' };
const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
// Jeton factice (non signé) : le client le lit pour savoir qui est connecté, aucun serveur ne l'accepte.
const fakeJwt = (claims) => `${b64({ alg: 'none', typ: 'JWT' })}.${b64(claims)}.ui-offline`;

// Émulation des zones sûres iPhone (encoche, barre d'accueil) : le navigateur de bureau ne fournit pas env(safe-area-inset-*),
// les valeurs sont donc substituées dans les feuilles de style, pages et scripts servis (ex. { top: 59, bottom: 34 } pour un iPhone récent).
function withSafeArea(text, safeArea) {
    if (!safeArea) return text;
    const side = { top: safeArea.top || 0, bottom: safeArea.bottom || 0, left: safeArea.left || 0, right: safeArea.right || 0 };
    return text.replace(/env\(\s*safe-area-inset-(top|bottom|left|right)\s*(?:,\s*[^()]*)?\)/g, (_m, name) => `${side[name]}px`);
}

// Bundle mobile (Capacitor) : mêmes transformations que build_mobile.js pour le HTML (assets partagés + garde d'authentification),
// appliquées à la volée : aucun fichier www/, ios/ ou android/ n'est écrit.
let mobileBuild = null;
function toMobileHtml(text) {
    if (!mobileBuild) mobileBuild = require('../shared-html-build');
    return mobileBuild.injectMobileAuthGate(mobileBuild.buildHtml(text));
}

function serve(fixtures, safeArea, mobile, live) {
    return new Promise((resolve) => {
        const server = http.createServer((req, res) => {
            const url = new URL(req.url, 'http://x');
            // Mode pile locale : /v1/* est relayé vers le vrai api/server.js local (127.0.0.1 uniquement).
            if (live && live.apiUrl && url.pathname.startsWith('/v1/')) {
                const target = new URL(live.apiUrl);
                const upstream = http.request({ host: target.hostname, port: target.port, method: req.method, path: req.url, headers: { ...req.headers, host: target.host } }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
                upstream.on('error', () => { res.writeHead(502); res.end('{}'); });
                return req.pipe(upstream);
            }
            if (url.pathname === '/v1/explorer/requests') {
                res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
                return res.end(JSON.stringify({ requests: fixtures.publicRequests || [], nextOffset: null }));
            }
            if (url.pathname.startsWith('/v1/')) { res.writeHead(404, { 'Content-Type': 'application/json' }); return res.end('{}'); }
            let file = path.join(ROOT, decodeURIComponent(url.pathname === '/' ? '/discover.html' : url.pathname));
            if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
            if (!fs.existsSync(file) && fs.existsSync(`${file}.html`)) file = `${file}.html`;
            if (!fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); return res.end(); }
            const ext = path.extname(file).toLowerCase();
            res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' });
            if (mobile && ext === '.html') {
                const html = toMobileHtml(fs.readFileSync(file, 'utf8'));
                return res.end(safeArea ? withSafeArea(html, safeArea) : html);
            }
            if (safeArea && ['.css', '.html', '.js'].includes(ext)) return res.end(withSafeArea(fs.readFileSync(file, 'utf8'), safeArea));
            fs.createReadStream(file).pipe(res);
        });
        server.listen(0, '127.0.0.1', () => resolve(server));
    });
}

function restResponse(route, fixtures, log) {
    const req = route.request();
    const url = new URL(req.url());
    const table = url.pathname.replace(/^\/rest\/v1\//, '');
    if (table.startsWith('rpc/')) {
        const name = table.slice(4);
        const value = fixtures.rpc && Object.prototype.hasOwnProperty.call(fixtures.rpc, name) ? fixtures.rpc[name] : null;
        log.push(`rpc ${name}`);
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(typeof value === 'function' ? value(req) : value) });
    }
    let rows = fixtures.tables && fixtures.tables[table] ? fixtures.tables[table] : [];
    if (typeof rows === 'function') rows = rows(url, req);
    // Filtres PostgREST usuels : eq. / in.() sur une colonne, assez pour que les écrans demandent « leurs » lignes.
    for (const [key, value] of url.searchParams) {
        if (['select', 'order', 'limit', 'offset'].includes(key)) continue;
        const eq = /^eq\.(.*)$/.exec(value);
        const inn = /^in\.\((.*)\)$/.exec(value);
        if (eq) rows = rows.filter((row) => String(row[key]) === eq[1].replace(/^"|"$/g, ''));
        else if (inn) { const set = inn[1].split(',').map((v) => v.replace(/^"|"$/g, '')); rows = rows.filter((row) => set.includes(String(row[key]))); }
    }
    log.push(`rest ${req.method()} ${table} → ${rows.length}`);
    const single = /vnd\.pgrst\.object/.test(req.headers().accept || '');
    if (req.method() !== 'GET' && req.method() !== 'HEAD') return route.fulfill({ status: 201, contentType: 'application/json', body: '[]' });
    if (single) {
        return rows.length ? route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(rows[0]) }) : route.fulfill({ status: 406, contentType: 'application/json', body: JSON.stringify({ code: 'PGRST116', message: 'no rows' }) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'content-range': `0-${Math.max(rows.length - 1, 0)}/${rows.length}` }, body: JSON.stringify(rows) });
}

// live : { stackUrl, anonKey, apiUrl } = pile QA locale (scripts/qa/lib/local-stack.js). Les requêtes que le navigateur croit adresser au projet
// verrouillé sont servies par la pile locale ; rien ne sort de la machine.
async function startHarness({ engine = 'webkit', fixtures = require('./ui-offline-fixtures'), safeArea = null, mobile = false, live = null } = {}) {
    if (live) for (const value of Object.values(live)) if (!/^https?:\/\/127\.0\.0\.1(:\d+)?$/.test(String(value)) && !/^eyJ/.test(String(value))) throw new Error('mode pile locale : 127.0.0.1 uniquement');
    const server = await serve(fixtures, safeArea, mobile, live);
    const origin = `http://127.0.0.1:${server.address().port}`;
    const browser = await (engine === 'chromium' ? chromium : webkit).launch().catch(error => {
        server.close();
        throw error;
    });
    const forbidden = [];
    const external = [];
    const log = [];

    async function open({ width = 390, height = 844, native = false, member = false, path: pagePath = 'discover.html', colorScheme = 'light', waitFor = null, settle = 1500, fakeNow = null, platform = 'ios', localStorageInit = null, liveSession = null, initScript = null } = {}) {
        const mobile = width < 700;
        const device = mobile && engine === 'webkit' ? { userAgent: devices['iPhone 13'].userAgent } : {};
        const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, hasTouch: mobile, isMobile: mobile && engine === 'chromium', colorScheme, ...device });
        // member === 'expired' : jeton déjà périmé (le client tente un rafraîchissement, que le scénario peut refuser).
        const expiresAt = member === 'expired' ? 1700000000 : 4102444800;
        const session = member ? {
            access_token: fakeJwt({ sub: fixtures.users.me.id, role: 'authenticated', aud: 'authenticated', exp: expiresAt, email: fixtures.users.me.email, ref: REBUILD_REF }),
            refresh_token: 'ui-offline', token_type: 'bearer', expires_in: 3600, expires_at: expiresAt, user: { id: fixtures.users.me.id, email: fixtures.users.me.email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {} }
        } : null;
        if (fakeNow) {
            // Date figée (ex. après la fin d'une campagne saisonnière) : seul Date change, les minuteries restent réelles.
            await context.addInitScript((iso) => {
                const RealDate = Date; const fixed = new RealDate(iso).getTime();
                class FakeDate extends RealDate { constructor(...a) { if (a.length) super(...a); else super(fixed); } static now() { return fixed; } }
                window.Date = FakeDate;
            }, fakeNow);
        }
        await context.addInitScript(({ ref, native: isNative, session: sess, platform: plat, storage, liveAnon }) => {
            try { sessionStorage.setItem('lyann_boot_splash_seen', '1'); } catch (_) {}
            window.LYANN_SUPABASE_URL = `https://${ref}.supabase.co`;
            window.LYANN_SUPABASE_ANON_KEY = liveAnon || 'ui-offline-anon-placeholder';
            window.LYANN_SUPABASE_LOCK = ref;
            window.LYANN_BACKEND_ORIGIN = '';
            // Le jeton de départ n'est semé qu'UNE fois par contexte : une déconnexion ou une expiration doit rester effective après navigation.
            let seeded = false;
            try { seeded = localStorage.getItem('__qa_seeded') === '1'; localStorage.setItem('__qa_seeded', '1'); } catch (_) {}
            if (sess && !seeded) { try { localStorage.setItem(`sb-${ref}-auth-token`, JSON.stringify(sess)); } catch (_) {} }
            if (storage && !seeded) { try { for (const [k, v] of Object.entries(storage)) localStorage.setItem(k, v); } catch (_) {} }
            // Retours de lien profond (OAuth, confirmation) : les écouteurs « appUrlOpen » sont conservés pour que le banc les déclenche.
            window.__appUrlHandlers = [];
            if (isNative) window.Capacitor = { isNativePlatform: () => true, getPlatform: () => plat, Plugins: { App: { addListener: (name, fn) => { if (name === 'appUrlOpen') window.__appUrlHandlers.push(fn); return Promise.resolve({ remove() {} }); } } } };
        }, { ref: REBUILD_REF, native, session: liveSession || session, platform, storage: localStorageInit, liveAnon: live ? live.anonKey : null });
        if (initScript) await context.addInitScript(initScript);
        await context.route('**/*', (route) => {
            const url = route.request().url();
            if (url.startsWith(origin) || url.startsWith('data:') || url.startsWith('blob:')) return route.continue();
            if (FORBIDDEN_REFS.some((ref) => url.includes(ref))) { forbidden.push(url); return route.abort(); }
            let host = '';
            try { host = new URL(url).hostname; } catch (_) { return route.abort(); }
            if (live && host === `${REBUILD_REF}.supabase.co`) {
                const u = new URL(url);
                return route.fetch({ url: live.stackUrl + u.pathname + u.search }).then((response) => route.fulfill({ response }), () => route.abort());
            }
            if (host === `${REBUILD_REF}.supabase.co`) {
                const pathname = new URL(url).pathname;
                if (pathname.startsWith('/rest/v1/')) return restResponse(route, fixtures, log);
                if (fixtures.authHandler && pathname.startsWith('/auth/v1/') && fixtures.authHandler(route, pathname, route.request(), { origin, fixtures })) return;
                if (pathname.startsWith('/auth/v1/user')) return route.fulfill({ status: session ? 200 : 401, contentType: 'application/json', body: JSON.stringify(session ? session.user : { message: 'no session' }) });
                if (pathname.startsWith('/auth/v1/')) return route.fulfill({ status: session ? 200 : 400, contentType: 'application/json', body: JSON.stringify(session || { error: 'no session' }) });
                if (pathname.startsWith('/storage/')) return route.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
                return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
            }
            // Bibliothèque cliente : servie depuis node_modules (même version que le dépôt), jamais depuis le réseau.
            if (host === 'cdn.jsdelivr.net' && /@supabase\/supabase-js/.test(url)) {
                return route.fulfill({ status: 200, contentType: 'text/javascript; charset=utf-8', body: fs.readFileSync(path.join(ROOT, 'node_modules/@supabase/supabase-js/dist/umd/supabase.js')) });
            }
            external.push(host);
            return route.abort();
        });
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', (e) => errors.push(String(e.message).slice(0, 200)));
        await page.goto(`${origin}/${pagePath}`, { waitUntil: 'domcontentloaded' });
        if (waitFor) await page.waitForFunction(waitFor, null, { timeout: 15000 }).catch(() => errors.push('waitFor expiré'));
        await page.waitForTimeout(settle);
        return { page, context, errors, close: () => context.close() };
    }

    return {
        origin, open, log, forbidden, external,
        close: async () => {
            try { await browser.close(); } finally {
                server.close();
                server.closeAllConnections?.();
            }
        },
        assertIsolated() { if (forbidden.length) throw new Error(`Requête vers un projet interdit : ${forbidden.length}`); }
    };
}

module.exports = { startHarness, REBUILD_REF, fakeJwt };
