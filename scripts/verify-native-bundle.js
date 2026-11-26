#!/usr/bin/env node
'use strict';
/*
 * Contrôle d'isolation du paquet natif (www/, identique à ios/…/public et android/…/assets/public), HORS LIGNE.
 *
 *   node scripts/verify-native-bundle.js [--expect-sha=<sha>] [--expect-backend=http://<IP privée>:<port>]
 *   --expect-backend : build QA uniquement (backend de test local). Seule une adresse privée du réseau local en http est acceptée ;
 *   sans l'option, le backend natif doit rester vide.
 *
 *  1. Statique : verrou Supabase unique (bmbmdnytctdxktwjmmqn), aucune clé secrète, seule clé « anon » du projet Rebuild injectée
 *     dans les pages, backend natif vide, tampon de build cohérent.
 *  2. Dynamique : le paquet est servi dans un vrai navigateur (WebKit = iOS, Chromium = Android) avec Capacitor simulé ; chaque
 *     requête sortante est interceptée (rien n'atteint un projet hébergé). On vérifie que SEUL le projet Rebuild est contacté,
 *     que ni l'ancienne Production ni Staging n'est joint, au lancement sans session comme avec une session.
 */
const fs = require('fs');
const http = require('http');
const path = require('path');
const { webkit, chromium, devices } = require('playwright');

const WWW = path.join(__dirname, '..', 'www');
const REBUILD = 'bmbmdnytctdxktwjmmqn';
const FORBIDDEN = ['gzispjfoywklpqatjyop', 'tdktfbtqceldlaeqjtow'];
const expectBackend = ((process.argv.find((a) => a.startsWith('--expect-backend=')) || '').split('=').slice(1).join('=') || '').trim();
if (expectBackend && !/^http:\/\/(127\.0\.0\.1|192\.168\.\d{1,3}\.\d{1,3}|10\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3}):\d{2,5}$/.test(expectBackend)) {
    console.error('--expect-backend refusé : seule une adresse http du réseau local est admise');
    process.exit(2);
}
const expectSha = ((process.argv.find((a) => a.startsWith('--expect-sha=')) || '').split('=')[1] || '').trim();
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.gif': 'image/gif', '.mp4': 'video/mp4' };
const results = [];
const check = (label, ok, detail) => { results.push({ label, ok: !!ok, detail: ok ? undefined : detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${ok ? '' : '  ->  ' + JSON.stringify(detail)}`); };
const b64 = (v) => Buffer.from(JSON.stringify(v)).toString('base64url');

function walk(dir, out = []) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const f = path.join(dir, e.name);
        if (e.isDirectory()) walk(f, out); else out.push(f);
    }
    return out;
}

function staticChecks() {
    const files = walk(WWW).filter((f) => /\.(html|js|json|css)$/.test(f));
    const stamp = JSON.parse(fs.readFileSync(path.join(WWW, 'lyann-native-build.json'), 'utf8'));
    const secretRe = /sk_live_[A-Za-z0-9]{8,}|sk_test_[A-Za-z0-9]{8,}|rk_live_[A-Za-z0-9]{8,}|whsec_[A-Za-z0-9]{8,}|-----BEGIN [A-Z ]*PRIVATE KEY-----/;
    const jwtRe = /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g;
    const secretHits = []; const roles = new Map(); const pagesWithKey = new Set(); const injected = new Set();
    for (const f of files) {
        const t = fs.readFileSync(f, 'utf8');
        if (secretRe.test(t)) secretHits.push(path.relative(WWW, f));
        for (const m of t.matchAll(jwtRe)) {
            try {
                const p = JSON.parse(Buffer.from(m[0].split('.')[1], 'base64url').toString('utf8'));
                if (p.role === 'service_role') secretHits.push(`${path.relative(WWW, f)} (service_role)`);
                roles.set(`${p.role}/${p.ref}`, (roles.get(`${p.role}/${p.ref}`) || 0) + 1);
            } catch (_) {}
        }
        if (f.endsWith('.html')) {
            const m = t.match(/window\.LYANN_SUPABASE_URL=("[^"]*");window\.LYANN_SUPABASE_ANON_KEY=("[^"]*");window\.LYANN_SUPABASE_LOCK=("[^"]*");window\.LYANN_BACKEND_ORIGIN=("[^"]*")/);
            if (m) injected.add(JSON.stringify([JSON.parse(m[1]), JSON.parse(m[3]), JSON.parse(m[4])]));
            if (m) { const p = JSON.parse(Buffer.from(JSON.parse(m[2]).split('.')[1], 'base64url').toString('utf8')); pagesWithKey.add(`${p.role}/${p.ref}`); }
        }
    }
    check('aucun secret embarqué (sk_*, whsec_*, clé privée, JWT service_role)', secretHits.length === 0, secretHits);
    check('pages : une seule configuration injectée, verrou Rebuild, backend natif vide', injected.size === 1 && [...injected][0] === JSON.stringify([`https://${REBUILD}.supabase.co`, REBUILD, expectBackend]), [...injected]);
    check('pages : seule la clé « anon » du projet Rebuild est injectée', pagesWithKey.size === 1 && pagesWithKey.has(`anon/${REBUILD}`), [...pagesWithKey]);
    const foreign = [...roles.keys()].filter((k) => k !== `anon/${REBUILD}`);
    check('clés présentes dans le code hors Rebuild : uniquement le défaut public « anon » inactif du code partagé', foreign.every((k) => /^anon\/gzispjfoywklpqatjyop$/.test(k)), foreign);
    check('tampon : backend natif vide, SHA présent', stamp.backend === expectBackend && /^[0-9a-f]{40}$/.test(stamp.sha), stamp);
    if (expectSha) check(`tampon : SHA embarqué = ${expectSha.slice(0, 7)}`, stamp.sha.startsWith(expectSha), stamp.sha);
    // Ressources chargées par chemin relatif : leur absence ne casse pas le démarrage mais dégrade la carte, la police ou le son.
    const RELATIVE_RESOURCES = ['vendor/maplibre/maplibre-gl.js', 'vendor/leaflet/leaflet.js', 'assets/maps/lyann-liberty.json', 'vendor/fonts/lyann-fonts.css', 'vendor/supabase/supabase.js', 'commune-geo.js'];
    const missingResources = RELATIVE_RESOURCES.filter((rel) => !fs.existsSync(path.join(WWW, rel)) || fs.statSync(path.join(WWW, rel)).size === 0);
    check('ressources chargées par chemin relatif présentes (carte, polices, supabase-js, communes)', missingResources.length === 0, missingResources);
    // Le carillon est embarqué par défaut (droits confirmés) ; LYANN_BUNDLE_NOTIFICATION_SOUND=0 demande une construction silencieuse.
    const soundWanted = process.env.LYANN_BUNDLE_NOTIFICATION_SOUND !== '0';
    const soundFile = path.join(WWW, 'sounds', 'lyann-notif.mp3');
    const soundShipped = fs.existsSync(soundFile) && fs.statSync(soundFile).size > 1000;
    check(`carillon : ${soundShipped ? 'embarqué' : 'non embarqué (construction silencieuse demandée)'}`, soundShipped === soundWanted, { soundShipped, soundWanted });
    for (const dir of ['ios/App/App/public', 'android/app/src/main/assets/public']) {
        const root = path.join(__dirname, '..', dir);
        if (!fs.existsSync(root)) { check(`${dir} présent`, false, 'absent'); continue; }
        const s = JSON.parse(fs.readFileSync(path.join(root, 'lyann-native-build.json'), 'utf8'));
        check(`${dir} : même tampon que www/ (id, SHA, empreinte)`, s.id === stamp.id && s.sha === stamp.sha && s.bundle === stamp.bundle, { id: s.id, sha: String(s.sha).slice(0, 7) });
    }
    return stamp;
}

function serve() {
    return new Promise((resolve) => {
        const server = http.createServer((req, res) => {
            const url = new URL(req.url, 'http://x');
            let file = path.join(WWW, decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
            if (!file.startsWith(WWW) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); return res.end(); }
            res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
            fs.createReadStream(file).pipe(res);
        });
        server.listen(0, '127.0.0.1', () => resolve(server));
    });
}

async function runtimeChecks(stamp) {
    const server = await serve();
    const origin = `http://127.0.0.1:${server.address().port}`;
    const jwt = (claims) => `${b64({ alg: 'none', typ: 'JWT' })}.${b64(claims)}.x`;
    for (const plat of [{ name: 'iOS', engine: webkit, platform: 'ios' }, { name: 'Android', engine: chromium, platform: 'android' }]) {
        const browser = await plat.engine.launch();
        for (const withSession of [false, true]) {
            const hosts = new Set();
            const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, ...(plat.engine === webkit ? { userAgent: devices['iPhone 13'].userAgent } : {}) });
            await context.addInitScript(({ native, session, ref }) => {
                try { sessionStorage.setItem('lyann_boot_splash_seen', '1'); } catch (_) {}
                window.Capacitor = { isNativePlatform: () => true, getPlatform: () => native, Plugins: { App: { addListener: () => Promise.resolve({ remove() {} }) } } };
                if (session) localStorage.setItem(`sb-${ref}-auth-token`, JSON.stringify(session));
            }, { native: plat.platform, ref: REBUILD, session: withSession ? { access_token: jwt({ sub: '11111111-1111-4111-8111-111111111111', role: 'authenticated', aud: 'authenticated', exp: 4102444800, ref: REBUILD }), refresh_token: 'x', token_type: 'bearer', expires_in: 3600, expires_at: 4102444800, user: { id: '11111111-1111-4111-8111-111111111111', aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {} } } : null });
            await context.route('**/*', (route) => {
                const url = route.request().url();
                if (url.startsWith(origin) || url.startsWith('data:') || url.startsWith('blob:')) return route.continue();
                let host = '';
                try { host = new URL(url).hostname; } catch (_) { return route.abort(); }
                hosts.add(host);
                if (host.endsWith('.supabase.co')) {
                    const p = new URL(url).pathname;
                    if (p.startsWith('/rest/v1/')) return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'content-range': '*/0' }, body: '[]' });
                    if (p.startsWith('/auth/v1/user')) return route.fulfill({ status: withSession ? 200 : 401, contentType: 'application/json', body: withSession ? JSON.stringify({ id: '11111111-1111-4111-8111-111111111111', aud: 'authenticated', role: 'authenticated' }) : '{}' });
                    return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
                }
                return route.abort();
            });
            const page = await context.newPage();
            await page.goto(`${origin}/index.html`, { waitUntil: 'domcontentloaded' });
            await page.waitForTimeout(4500);
            const final = new URL(page.url()).pathname.split('/').pop();
            const info = await page.evaluate(() => ({ url: window.LYANN_SUPABASE_URL, lock: window.LYANN_SUPABASE_LOCK, backend: window.LYANN_BACKEND_ORIGIN, build: window.LYANN_NATIVE_BUILD || null, client: window.LYANN_API_CLIENT && window.LYANN_API_CLIENT.supabase && window.LYANN_API_CLIENT.supabase.supabaseUrl })).catch(() => ({}));
            const tag = `${plat.name} · ${withSession ? 'avec session' : 'sans session'}`;
            const supa = [...hosts].filter((h) => h.endsWith('.supabase.co'));
            check(`${tag} : écran de lancement = ${withSession ? 'discover.html' : 'bienvenue.html'}`, final === (withSession ? 'discover.html' : 'bienvenue.html'), final);
            check(`${tag} : le client Supabase pointe sur le projet Rebuild`, info.url === `https://${REBUILD}.supabase.co` && info.lock === REBUILD && (!info.client || info.client.includes(REBUILD)), info);
            check(`${tag} : seul le projet Rebuild est contacté (ni ancienne Production, ni Staging)`, supa.every((h) => h === `${REBUILD}.supabase.co`) && !FORBIDDEN.some((r) => [...hosts].some((h) => h.includes(r))), [...hosts]);
            check(`${tag} : backend natif désactivé`, info.backend === expectBackend, info.backend);
            if (info.build && !withSession) check(`${tag} : SHA affiché par la page = SHA du tampon`, info.build.sha === stamp.sha, info.build);
            await context.close();
        }
        await browser.close();
    }
    server.close();
}

(async () => {
    const stamp = staticChecks();
    await runtimeChecks(stamp);
    const failed = results.filter((r) => !r.ok);
    console.log(JSON.stringify({ total: results.length, passed: results.length - failed.length, failed: failed.map((r) => r.label) }, null, 1));
    process.exit(failed.length ? 1 : 0);
})();
