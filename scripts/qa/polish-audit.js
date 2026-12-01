#!/usr/bin/env node
'use strict';

/*
 * Audit visuel et de performance sur le banc de finition (scripts/qa/polish-stack.js doit tourner).
 *
 *   node scripts/qa/polish-audit.js --label before [--only discover,annonces] [--viewports mobile,desktop] [--engines chromium,webkit] [--film]
 *
 * Pour chaque écran × viewport : capture, CLS (avec les éléments déplacés), FCP/LCP, tâches longues, poids transféré, requêtes,
 * débordement horizontal, zones tactiles trop petites, erreurs JavaScript. Toute requête qui quitte 127.0.0.1 est bloquée et comptée.
 * Sortie : artifacts/premium-polish/<label>/ (captures + metrics.json).
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { chromium, webkit, devices } = require('playwright');

const ROOT = path.join(__dirname, '..', '..');
const INFO = JSON.parse(fs.readFileSync(path.join(os.tmpdir(), 'lyann-polish-stack.json'), 'utf8'));
const argv = process.argv.slice(2);
const opt = (name, def) => { const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : def; };
const LABEL = opt('label', 'run');
const ONLY = opt('only', '') ? opt('only').split(',') : null;
const ENGINES = opt('engines', 'chromium').split(',');
const FILM = argv.includes('--film');
const OUT = path.join(ROOT, 'artifacts', 'premium-polish', LABEL);

const VIEWPORTS = {
    small: { width: 320, height: 640, mobile: true },
    mobile: { width: 390, height: 844, mobile: true },
    tablet: { width: 820, height: 1180, mobile: false },
    desktop: { width: 1440, height: 900, mobile: false }
};
const VP_NAMES = opt('viewports', 'small,mobile,tablet,desktop').split(',');

const go = (route, payload) => async (page) => {
    await page.waitForFunction(() => window.LYANN_ROUTER && typeof window.LYANN_ROUTER.go === 'function', null, { timeout: 15000 });
    await page.evaluate(([r, p]) => window.LYANN_ROUTER.go(r, p || {}), [route, payload]);
};
const click = (selector) => async (page) => { await page.locator(selector).first().click({ timeout: 8000 }); };

const SCREENS = [
    { id: 'bienvenue', path: 'bienvenue.html', film: true },
    { id: 'discover-visitor', path: 'discover.html', film: true },
    { id: 'lyanneurs-visitor', path: 'results.html?mode=lyanneurs', film: true },
    { id: 'annonces-visitor', path: 'results.html?mode=annonces', film: true },
    { id: 'bokantaj-visitor', path: 'feed.html' },
    { id: 'login-modal', path: 'discover.html', action: go('account') },
    { id: 'how-it-works', path: 'how-it-works.html' },
    { id: 'pricing', path: 'pricing.html' },
    { id: 'about', path: 'about.html' },
    { id: 'legal', path: 'legal.html' },
    { id: 'confidentialite', path: 'confidentialite.html' },
    { id: 'professional', path: 'professional.html' },
    { id: 'discover-member', path: 'discover.html', as: 'requester', film: true },
    { id: 'lyanneurs-member', path: 'results.html?mode=lyanneurs', as: 'requester' },
    { id: 'annonces-member', path: 'results.html?mode=annonces', as: 'provider' },
    { id: 'messages-list', path: 'discover.html', as: 'requester', action: go('messages') },
    { id: 'conversation', path: 'discover.html', as: 'requester', action: async (page) => { await go('messages', { contactId: INFO.ids.provider, name: 'Cédric Bonnaire' })(page); } },
    { id: 'conversation-provider', path: 'discover.html', as: 'provider', action: async (page) => { await go('messages', { contactId: INFO.ids.requester, name: 'Anaïs Rivière' })(page); } },
    { id: 'publish-wizard', path: 'discover.html', as: 'requester', action: go('publish') },
    { id: 'account', path: 'discover.html', as: 'requester', action: go('account') },
    { id: 'activity', path: 'discover.html', as: 'requester', action: go('activity') },
    { id: 'finances-requester', path: 'discover.html', as: 'requester', action: go('finances') },
    { id: 'finances-provider', path: 'discover.html', as: 'provider', action: go('finances') },
    { id: 'settings', path: 'discover.html', as: 'requester', action: go('settings') },
    { id: 'profile', path: 'discover.html', as: 'requester', action: go('profile') },
    { id: 'member-profile', path: 'discover.html', as: 'requester', action: go('member', { memberId: INFO.ids.provider }) },
    { id: 'notifications', path: 'discover.html', as: 'provider', action: async (page) => { const native = await page.locator('#btnHeaderNotif').isVisible().catch(() => false); if (native) return click('#btnHeaderNotif')(page); await page.waitForFunction(() => typeof window.openNotificationsModal === 'function', null, { timeout: 15000 }); await page.evaluate(() => window.openNotificationsModal()); } },
    { id: 'bokantaj-member', path: 'feed.html', as: 'requester' }
];

async function sessionFor(email) {
    const r = await fetch(`${INFO.stackUrl}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { 'content-type': 'application/json', apikey: INFO.anonKey }, body: JSON.stringify({ email, password: INFO.password }) });
    if (!r.ok) throw new Error(`session ${email} : ${r.status}`);
    return r.json();
}

// Observateurs posés avant tout script de la page.
function perfInit() {
    window.__polish = { shifts: [], lcp: 0, lcpEl: '', longTasks: 0, longTaskMs: 0 };
    const describe = (n) => {
        if (!n || n.nodeType !== 1) return n && n.nodeType === 3 ? `#text(${String(n.textContent).trim().slice(0, 24)})` : '';
        const id = n.id ? `#${n.id}` : '';
        const cls = typeof n.className === 'string' && n.className.trim() ? `.${n.className.trim().split(/\s+/).slice(0, 3).join('.')}` : '';
        return `${n.tagName.toLowerCase()}${id}${cls}`;
    };
    try {
        new PerformanceObserver((list) => {
            for (const e of list.getEntries()) {
                if (e.hadRecentInput) continue;
                window.__polish.shifts.push({ t: Math.round(e.startTime), v: Number(e.value.toFixed(4)), src: (e.sources || []).slice(0, 4).map((s) => ({ el: describe(s.node), from: s.previousRect ? [Math.round(s.previousRect.y), Math.round(s.previousRect.height)] : null, to: s.currentRect ? [Math.round(s.currentRect.y), Math.round(s.currentRect.height)] : null })) });
            }
        }).observe({ type: 'layout-shift', buffered: true });
        new PerformanceObserver((list) => { const e = list.getEntries().pop(); if (e) { window.__polish.lcp = Math.round(e.startTime); window.__polish.lcpEl = describe(e.element); } }).observe({ type: 'largest-contentful-paint', buffered: true });
        new PerformanceObserver((list) => { for (const e of list.getEntries()) { window.__polish.longTasks += 1; window.__polish.longTaskMs += Math.round(e.duration - 50); } }).observe({ type: 'longtask', buffered: true });
    } catch (_) { /* moteur sans ces API (WebKit) */ }
}

function collect(mobile) {
    const vw = document.documentElement.clientWidth;
    const visible = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && Number(cs.opacity) > 0.05 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < vw; };
    const label = (el) => (el.getAttribute('aria-label') || el.textContent || el.id || el.className || el.tagName).toString().replace(/\s+/g, ' ').trim().slice(0, 40);
    const clipsX = (el) => { for (let n = el.parentElement; n && n !== document.body; n = n.parentElement) { const o = getComputedStyle(n).overflowX; if (o !== 'visible') return true; } return false; };
    const overflow = [];
    document.querySelectorAll('body *').forEach((el) => {
        if (overflow.length > 12) return;
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) return;
        if ((r.right > vw + 1 || r.left < -1) && !clipsX(el)) {
            const cs = getComputedStyle(el);
            if (cs.position === 'fixed' || cs.visibility === 'hidden' || cs.display === 'none') return;
            overflow.push({ el: `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''}${typeof el.className === 'string' && el.className ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : ''}`, left: Math.round(r.left), right: Math.round(r.right) });
        }
    });
    const small = [];
    if (mobile) {
        document.querySelectorAll('a[href], button, [role="button"], input:not([type="hidden"]), select, textarea, [onclick]').forEach((el) => {
            if (!visible(el)) return;
            const r = el.getBoundingClientRect();
            if (r.width < 24 || r.height < 24) small.push({ el: label(el), w: Math.round(r.width), h: Math.round(r.height) });
        });
    }
    const res = performance.getEntriesByType('resource');
    const nav = performance.getEntriesByType('navigation')[0] || {};
    const fcp = (performance.getEntriesByName('first-contentful-paint')[0] || {}).startTime || 0;
    const sum = (list, k) => list.reduce((a, e) => a + (e[k] || 0), 0);
    const kind = (e) => (/\.js(\?|$)/.test(e.name) ? 'js' : /\.css(\?|$)/.test(e.name) ? 'css' : /\.(png|jpe?g|webp|gif|svg|avif)(\?|$)/.test(e.name) ? 'img' : /\.(woff2?|ttf)(\?|$)/.test(e.name) ? 'font' : /\/(rest|auth)\/v1|\/v1\//.test(e.name) ? 'api' : 'other');
    const by = {};
    res.forEach((e) => { const k = kind(e); by[k] = by[k] || { n: 0, kb: 0 }; by[k].n += 1; by[k].kb += (e.transferSize || e.encodedBodySize || 0) / 1024; });
    Object.values(by).forEach((v) => { v.kb = Math.round(v.kb); });
    const apiCalls = res.filter((e) => kind(e) === 'api').map((e) => e.name.replace(/^https?:\/\/[^/]+/, '').split('?')[0]);
    const dupes = Object.entries(apiCalls.reduce((a, k) => { a[k] = (a[k] || 0) + 1; return a; }, {})).filter(([, n]) => n > 1).map(([k, n]) => `${n}× ${k}`);
    const p = window.__polish || { shifts: [] };
    return {
        fcp: Math.round(fcp), lcp: p.lcp, lcpEl: p.lcpEl, dcl: Math.round(nav.domContentLoadedEventEnd || 0), load: Math.round(nav.loadEventEnd || 0),
        cls: Number(p.shifts.reduce((a, s) => a + s.v, 0).toFixed(4)), shifts: p.shifts.filter((s) => s.v >= 0.005).slice(0, 10),
        longTasks: p.longTasks, longTaskMs: p.longTaskMs,
        requests: res.length + 1, transferKb: Math.round((sum(res, 'transferSize') + (nav.transferSize || 0)) / 1024), byType: by, duplicateApi: dupes.slice(0, 10),
        docScrollWidth: document.documentElement.scrollWidth, viewportWidth: vw, horizontalOverflow: document.documentElement.scrollWidth > vw + 1, overflow,
        smallTargets: small.slice(0, 20), smallTargetCount: small.length,
        jsHeapMb: performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : null
    };
}

async function run() {
    fs.mkdirSync(OUT, { recursive: true });
    const sessions = { requester: await sessionFor(INFO.accounts.requester), provider: await sessionFor(INFO.accounts.provider) };
    const results = [];
    const blocked = new Set();
    for (const engineName of ENGINES) {
        const engine = engineName === 'webkit' ? webkit : chromium;
        const browser = await engine.launch();
        for (const vpName of VP_NAMES) {
            const vp = VIEWPORTS[vpName];
            for (const native of (vp.mobile && engineName === 'webkit' ? [false, true] : [false])) {
                const dir = path.join(OUT, `${engineName}-${vpName}${native ? '-native' : ''}`);
                fs.mkdirSync(dir, { recursive: true });
                for (const screen of SCREENS) {
                    if (ONLY && !ONLY.includes(screen.id)) continue;
                    const ua = vp.mobile && engineName === 'webkit' ? { userAgent: devices['iPhone 13'].userAgent } : {};
                    const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: 2, hasTouch: vp.mobile, isMobile: vp.mobile && engineName === 'chromium', locale: 'fr-FR', timezoneId: 'America/Guadeloupe', ...ua });
                    const sess = screen.as ? sessions[screen.as] : null;
                    await context.addInitScript(({ sess: s }) => {
                        try { sessionStorage.setItem('lyann_boot_splash_seen', String(Date.now())); } catch (_) {}
                        try {
                            if (localStorage.getItem('__polish_seeded') !== '1') {
                                localStorage.setItem('__polish_seeded', '1');
                                localStorage.setItem('lyann_onboarding_seen', '1');
                                if (s) localStorage.setItem('sb-127-auth-token', JSON.stringify(s));
                            }
                        } catch (_) {}
                    }, { sess });
                    await context.addInitScript(perfInit);
                    await context.route('**/*', (route) => {
                        const url = route.request().url();
                        if (/^(https?:\/\/127\.0\.0\.1[:/]|data:|blob:)/.test(url)) return route.continue();
                        blocked.add(new URL(url).host);
                        return route.abort();
                    });
                    const page = await context.newPage();
                    const errors = [];
                    page.on('pageerror', (e) => errors.push(`pageerror: ${String(e.message).slice(0, 160)}`));
                    page.on('console', (m) => { if (m.type() === 'error' && !/realtime\/v1\/websocket|Failed to load resource/.test(m.text())) errors.push(`console: ${m.text().slice(0, 160)}`); });
                    page.on('response', (r) => { if (r.status() >= 400) errors.push(`http ${r.status()} ${r.request().method()} ${r.url().replace(/^https?:\/\/[^/]+/, '').slice(0, 140)}`); });
                    // Chromium signale les HEAD (comptages PostgREST) comme interrompus alors que fetch reçoit bien un 200.
                    page.on('requestfailed', (r) => { if (/^https?:\/\/127\.0\.0\.1/.test(r.url()) && !(r.method() === 'HEAD' && /ERR_ABORTED/.test(r.failure()?.errorText || ''))) errors.push(`failed ${r.url().replace(/^https?:\/\/[^/]+/, '').slice(0, 140)} ${r.failure() ? r.failure().errorText : ''}`); });
                    if (engineName === 'chromium' && vp.mobile) {
                        const cdp = await context.newCDPSession(page);
                        await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
                    }
                    const url = `${INFO.origin}/${native ? 'native/' : ''}${screen.path}`;
                    const film = [];
                    const started = Date.now();
                    try {
                        if (FILM && screen.film && !screen.action) {
                            await page.goto(url, { waitUntil: 'commit' });
                            for (const at of [250, 600, 1200, 2500]) {
                                const wait = at - (Date.now() - started);
                                if (wait > 0) await page.waitForTimeout(wait);
                                const shot = path.join(dir, `${screen.id}.film-${at}.png`);
                                await page.screenshot({ path: shot }).catch(() => {});
                                film.push(path.relative(OUT, shot));
                            }
                        } else {
                            await page.goto(url, { waitUntil: 'domcontentloaded' });
                        }
                        await page.waitForLoadState('load', { timeout: 20000 }).catch(() => {});
                        await page.waitForTimeout(1500);
                        if (screen.action) { await screen.action(page); await page.waitForTimeout(2200); }
                    } catch (e) {
                        errors.push(`audit: ${String(e.message).split('\n')[0].slice(0, 200)}`);
                    }
                    const metrics = await page.evaluate(collect, vp.mobile).catch((e) => ({ error: String(e.message).slice(0, 200) }));
                    const shot = path.join(dir, `${screen.id}.png`);
                    await page.screenshot({ path: shot, fullPage: false }).catch(() => {});
                    results.push({ screen: screen.id, engine: engineName, viewport: vpName, native, ms: Date.now() - started, errors: [...new Set(errors)].slice(0, 12), shot: path.relative(OUT, shot), film, ...metrics });
                    process.stdout.write(`${engineName}/${vpName}${native ? '/native' : ''} ${screen.id}: CLS ${metrics.cls} LCP ${metrics.lcp} errs ${errors.length}${metrics.horizontalOverflow ? ' OVERFLOW' : ''}\n`);
                    await context.close();
                }
            }
        }
        await browser.close();
    }
    fs.writeFileSync(path.join(OUT, 'metrics.json'), JSON.stringify({ label: LABEL, at: new Date().toISOString(), blockedExternalHosts: [...blocked], results }, null, 2));
    console.log(`\n${results.length} mesures → ${path.relative(ROOT, OUT)}/metrics.json ; hôtes externes bloqués : ${[...blocked].join(', ') || 'aucun'}`);
}

run().catch((e) => { console.error(e); process.exit(1); });
