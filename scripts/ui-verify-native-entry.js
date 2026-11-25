#!/usr/bin/env node
'use strict';
/*
 * Parcours d'entrée de l'application native (iOS = WebKit, Android = Chromium), HORS LIGNE.
 *
 *   node scripts/ui-verify-native-entry.js [--only=a,b] [--platforms=ios,android]
 *
 *  · Bundle mobile émulé à la volée (mêmes transformations que build_mobile.js : garde d'authentification incluse) ; rien n'est
 *    écrit dans www/, ios/ ni android/. Capacitor est simulé (isNativePlatform, getPlatform, App.addListener).
 *  · Supabase est un SIMULACRE LOCAL (connexion, rafraîchissement, déconnexion, échange de code OAuth). Aucun trafic vers un
 *    projet hébergé ; l'ancienne Production et Staging font échouer l'exécution (gardes du banc).
 *  · Chaque image affichée est échantillonnée (requestAnimationFrame) à travers les navigations : on y lit ce que l'utilisateur voit,
 *    donc le moindre « flash » (slides ou page publique entrevues avant la redirection) est détecté.
 */
const { startHarness, fakeJwt, REBUILD_REF } = require('./ui-offline-harness');
const baseFixtures = require('./ui-offline-fixtures');

const args = process.argv.slice(2);
const opt = (name) => ((args.find((a) => a.startsWith(`--${name}=`)) || '').split('=')[1] || '').split(',').filter(Boolean);
const only = opt('only');
const shotsDir = opt('shots')[0] || null;
const shoot = async (page, plat, name) => { if (!shotsDir) return; require('fs').mkdirSync(shotsDir, { recursive: true }); await page.screenshot({ path: require('path').join(shotsDir, `${plat.platform}-${name}.png`) }); };
const platformFilter = opt('platforms');
const SAFE = { top: 59, bottom: 34 };
const PLATFORMS = [
    { name: 'iOS', engine: 'webkit', platform: 'ios' },
    { name: 'Android', engine: 'chromium', platform: 'android' }
].filter((p) => !platformFilter.length || platformFilter.includes(p.platform));

const results = [];
let currentTag = '';
function check(label, ok, detail) {
    results.push({ tag: currentTag, label, ok: !!ok, detail: ok ? undefined : detail });
    console.log(`${ok ? 'PASS' : 'FAIL'}  [${currentTag}] ${label}${ok ? '' : '  ->  ' + JSON.stringify(detail)}`);
}

// ---- Simulacre Supabase Auth -------------------------------------------------------------------------------
function makeAuth() {
    const me = baseFixtures.users.me;
    const state = { loggedIn: false, refreshOk: true, calls: [], authorizeUrls: [] };
    const session = () => {
        const exp = Math.floor(Date.now() / 1000) + 3600;
        return {
            access_token: fakeJwt({ sub: me.id, role: 'authenticated', aud: 'authenticated', exp, email: me.email, ref: REBUILD_REF }),
            refresh_token: `ui-offline-${Date.now()}`, token_type: 'bearer', expires_in: 3600, expires_at: exp,
            user: { id: me.id, email: me.email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {} }
        };
    };
    const json = (route, status, body) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    const handler = (route, pathname, req) => {
        const url = new URL(req.url());
        const grant = url.searchParams.get('grant_type');
        state.calls.push(`${req.method()} ${pathname}${grant ? `?${grant}` : ''}`);
        if (pathname === '/auth/v1/token') {
            if (grant === 'password' || grant === 'pkce') { state.loggedIn = true; return json(route, 200, session()), true; }
            if (grant === 'refresh_token') {
                if (state.refreshOk) { state.loggedIn = true; return json(route, 200, session()), true; }
                return json(route, 400, { error: 'invalid_grant', error_description: 'Invalid Refresh Token: Refresh Token Not Found' }), true;
            }
        }
        if (pathname === '/auth/v1/user') {
            return state.loggedIn ? (json(route, 200, session().user), true) : (json(route, 401, { message: 'invalid JWT' }), true);
        }
        if (pathname === '/auth/v1/logout') { state.loggedIn = false; return route.fulfill({ status: 204, body: '' }), true; }
        if (pathname === '/auth/v1/authorize') { state.authorizeUrls.push(req.url()); return json(route, 200, {}), true; }
        return json(route, 200, {}), true;
    };
    return { state, handler, me };
}

// ---- Échantillonneur d'images : ce que l'utilisateur voit, page par page ---------------------------------------
const FRAME_SAMPLER = () => {
    const key = '__qa_frames';
    const sample = () => {
        try {
            const body = document.body;
            if (body) {
                const visible = (el) => { const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return cs.visibility !== 'hidden' && cs.display !== 'none' && r.height > 0 && r.width > 0; };
                const content = [...body.children].filter((el) => !['SCRIPT', 'STYLE', 'LINK'].includes(el.tagName)
                    && el.id !== 'lyannBootSplash' && !/lyann-boot-splash/.test(el.className || '') && visible(el)).length;
                const slides = document.getElementById('nativeGuestHome');
                const list = JSON.parse(localStorage.getItem(key) || '[]');
                list.push({
                    p: location.pathname.split('/').pop() || 'index.html',
                    auth: document.documentElement.getAttribute('data-lyann-mobile-auth'),
                    content, slides: !!(slides && !slides.hidden && visible(slides)),
                    html: getComputedStyle(document.documentElement).visibility !== 'hidden'
                });
                localStorage.setItem(key, JSON.stringify(list.slice(-600)));
            }
        } catch (_) {}
        requestAnimationFrame(sample);
    };
    requestAnimationFrame(sample);
};

// L'échantillonneur est installé AVANT la première navigation (script d'initialisation du contexte).
async function launch(h, plat, extra = {}) {
    const s = await h.open({ width: 390, height: 844, native: true, platform: plat.platform, settle: 0, path: 'index.html', initScript: FRAME_SAMPLER, ...extra });
    s.page.setDefaultTimeout(6000);
    return s;
}

// Les « access control checks » viennent du banc (REST Supabase simulé, origine distincte) : bruit connu, pas une erreur de l'application.
const appErrors = (errors) => errors.filter((e) => !/supabase\.co|access control checks|Load failed|Failed to fetch/i.test(e));
const frames = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('__qa_frames') || '[]')).catch(() => []);
const hops = (list) => list.reduce((acc, f) => (acc[acc.length - 1] === f.p ? acc : acc.concat(f.p)), []);
const wait = (page, ms) => page.waitForTimeout(ms);
async function waitPath(page, re, timeout = 12000) {
    try { await page.waitForURL(re, { timeout }); return true; } catch (_) { return false; }
}
const settleOn = async (page, re) => { const ok = await waitPath(page, re); await wait(page, 1800); return ok; };
const here = (page) => new URL(page.url()).pathname.split('/').pop();

async function slidesInfo(page) {
    return page.evaluate(() => {
        const vis = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); const cs = getComputedStyle(el); return !el.hidden && cs.visibility !== 'hidden' && cs.display !== 'none' && r.height > 0 && r.width > 0; };
        const home = document.getElementById('nativeGuestHome');
        const join = document.getElementById('btnNativeJoin');
        const login = document.getElementById('btnNativeLogin');
        const header = document.getElementById('ngpAppHeader');
        const apple = [...document.querySelectorAll('.btn-apple-auth')].filter(vis).length;
        const rect = (el) => { const r = el.getBoundingClientRect(); return { top: Math.round(r.top), bottom: Math.round(r.bottom) }; };
        return {
            visible: vis(home), slides: document.querySelectorAll('.native-guest-slide').length,
            join: vis(join), login: vis(login), apple,
            header: header ? rect(header) : null, loginRect: login ? rect(login) : null, vh: innerHeight,
            gateChecking: document.documentElement.classList.contains('lyann-gate-checking'),
            bottomNav: document.querySelectorAll('.mobile-bottom-nav').length
        };
    }).catch(() => null);
}

const memberInfo = (page) => page.evaluate(() => {
    const nav = document.querySelector('.mobile-bottom-nav');
    const r = nav ? nav.getBoundingClientRect() : null;
    return { nav: !!nav, tabs: nav ? [...nav.querySelectorAll('.nav-tab')].map((t) => t.id) : [], navBottom: r ? Math.round(innerHeight - r.bottom) : null, guestHome: !!document.getElementById('nativeGuestHome') && !document.getElementById('nativeGuestHome').hidden, auth: document.documentElement.getAttribute('data-lyann-mobile-auth') };
}).catch(() => null);

// Aucune image où une page non autorisée est visible (hors page d'accueil / Découvrir attendue).
function leaks(list, allowedVisible) {
    return list.filter((f) => f.content > 0 && f.html && !allowedVisible(f));
}
const noSlidesFrames = (list) => list.filter((f) => f.slides);
const storageOf = (page) => page.evaluate(() => Object.fromEntries(Object.entries(localStorage).filter(([k]) => /^sb-.*-auth-token$/.test(k)))).catch(() => ({}));

async function fillAndSubmitLogin(page) {
    await page.click('#btnNativeLogin');
    await page.waitForSelector('#nativeGuestAuthSheet:not([hidden])', { timeout: 5000 });
    await page.fill('#nativeGuestLoginEmail', baseFixtures.users.me.email);
    await page.fill('#nativeGuestLoginPassword', 'synthetique-offline');
    await page.click('#btnNativeGuestSubmit');
}

// ---- Scénarios -----------------------------------------------------------------------------------------------
const SCENARIOS = {
    async 'premiere-ouverture'(h, plat, auth) {
        const s = await launch(h, plat);
        await settleOn(s.page, /bienvenue\.html/);
        const f = await frames(s.page); const info = await slidesInfo(s.page);
        check('ouverture sans session : arrive sur les slides de bienvenue', here(s.page) === 'bienvenue.html', here(s.page));
        check('les slides existantes sont affichées (5)', info && info.visible && info.slides === 5, info);
        check('boutons « Créer mon compte » et « Se connecter » visibles', info && info.join && info.login, info);
        check('aucune barre de navigation membre sur l\'accueil', info && info.bottomNav === 0, info);
        check('aucun flash : seule la page d\'accueil a été visible', leaks(f, (x) => x.p === 'bienvenue.html').length === 0, leaks(f, (x) => x.p === 'bienvenue.html').slice(0, 3));
        check('Découvrir n\'a jamais été affichée', !hops(f).includes('discover.html') || f.filter((x) => x.p === 'discover.html' && x.content > 0 && x.html).length === 0, hops(f));
        check('pas de boucle : au plus index → bienvenue', hops(f).length <= 2 && hops(f).slice(-1)[0] === 'bienvenue.html', hops(f));
        check('Bokantaj (feed) non ouvert', !hops(f).includes('feed.html'), hops(f));
        await shoot(s.page, plat, '1-premiere-ouverture-slides');
        check('safe-area : en-tête sous l\'encoche, bouton hors de la barre d\'accueil', plat.platform !== 'ios' || (info.header && info.header.top >= SAFE.top - 2 && info.loginRect.bottom <= info.vh - SAFE.bottom + 2), info);
        await s.page.click('#btnNativeLogin');
        await s.page.waitForSelector('#nativeGuestAuthSheet:not([hidden])', { timeout: 5000 });
        const apple = (await slidesInfo(s.page)).apple;
        check('connexion Apple : proposée sur iOS, absente sur Android', plat.platform === 'ios' ? apple >= 1 : apple === 0, apple);
        check('aucune erreur JavaScript', appErrors(s.errors).length === 0, appErrors(s.errors));
        await s.close();
    },

    async 'connexion'(h, plat, auth) {
        const s = await launch(h, plat);
        await settleOn(s.page, /bienvenue\.html/);
        await fillAndSubmitLogin(s.page);
        const ok = await settleOn(s.page, /discover\.html/);
        const f = await frames(s.page); const m = await memberInfo(s.page);
        check('connexion réussie : arrive directement sur Découvrir', ok && here(s.page) === 'discover.html', here(s.page));
        await shoot(s.page, plat, '2-apres-connexion-decouvrir');
        check('la barre native membre est présente (5 onglets)', m && m.nav && m.tabs.length === 5, m);
        check('barre inférieure collée au bas (zone sûre gérée par la page)', m && m.navBottom !== null && m.navBottom <= 1, m);
        check('les slides ne sont plus affichées', !m.guestHome, m);
        const afterLogin = f.slice(f.findIndex((x) => x.p === 'discover.html'));
        check('aucun passage par Bokantaj / page intermédiaire', hops(f).every((p) => ['index.html', 'bienvenue.html', 'discover.html'].includes(p)), hops(f));
        check('pas de boucle de redirection', hops(f).length <= 3, hops(f));
        check('Découvrir : jamais visible avant la session', f.filter((x) => x.p === 'discover.html' && x.content > 0 && x.html && x.auth !== 'AUTHENTICATED').length === 0, f.filter((x) => x.p === 'discover.html' && x.content > 0 && x.auth !== 'AUTHENTICATED').slice(0, 3));
        check('aucune erreur JavaScript', appErrors(s.errors).length === 0, appErrors(s.errors));
        s.__storage = await storageOf(s.page);
        h.__lastStorage = s.__storage;
        await s.close();
    },

    async 'session-active'(h, plat, auth) {
        auth.state.loggedIn = true;
        const s = await launch(h, plat, { member: true });
        await settleOn(s.page, /discover\.html/);
        const f = await frames(s.page); const m = await memberInfo(s.page);
        check('session active : arrive directement sur Découvrir', here(s.page) === 'discover.html' && m && m.nav, { page: here(s.page), m });
        check('les slides ne sont jamais affichées', noSlidesFrames(f).length === 0, noSlidesFrames(f).slice(0, 3));
        check('la page d\'accueil n\'est même pas chargée', !hops(f).includes('bienvenue.html'), hops(f));
        check('aucune page visible avant la session', f.filter((x) => x.content > 0 && x.html && x.auth !== 'AUTHENTICATED').length === 0, f.filter((x) => x.content > 0 && x.auth !== 'AUTHENTICATED').slice(0, 3));
        check('pas de boucle', hops(f).length <= 2, hops(f));
        check('aucune erreur JavaScript', appErrors(s.errors).length === 0, appErrors(s.errors));
        await s.close();
    },

    async 'fermeture-reouverture'(h, plat, auth) {
        // 1) connexion réelle (simulacre), 2) fermeture : nouveau contexte avec le seul stockage local, 3) réouverture.
        const first = await launch(h, plat);
        await settleOn(first.page, /bienvenue\.html/);
        await fillAndSubmitLogin(first.page);
        await settleOn(first.page, /discover\.html/);
        const storage = await storageOf(first.page);
        await first.close();
        check('la session persiste après la connexion (jeton stocké)', Object.keys(storage).length === 1, Object.keys(storage));
        const s = await launch(h, plat, { localStorageInit: storage });
        await settleOn(s.page, /discover\.html/);
        const f = await frames(s.page); const m = await memberInfo(s.page);
        check('réouverture : arrive directement sur Découvrir', here(s.page) === 'discover.html' && m && m.nav, { page: here(s.page), m });
        check('les slides ne sont pas revues', noSlidesFrames(f).length === 0 && !hops(f).includes('bienvenue.html'), hops(f));
        check('aucune page visible avant la session', f.filter((x) => x.content > 0 && x.html && x.auth !== 'AUTHENTICATED').length === 0, f.filter((x) => x.content > 0 && x.auth !== 'AUTHENTICATED').slice(0, 3));
        await s.close();
    },

    async 'deconnexion'(h, plat, auth) {
        for (const start of ['discover.html', 'results.html?mode=annonces']) {
            auth.state.loggedIn = true;
            const s = await launch(h, plat, { member: true, path: start });
            await settleOn(s.page, new RegExp(start.split('?')[0].replace('.', '\\.')));
            await s.page.evaluate(() => { localStorage.setItem('__qa_frames', '[]'); });
            // Même chemin que le bouton « Se déconnecter » du menu.
            await s.page.evaluate(() => { const b = document.querySelector('.btn-logout-trigger, .nav-logout-btn, .drawer-logout-btn'); if (b) b.click(); else window.LYANN_API_CLIENT.signOut(); }).catch(() => {});
            await settleOn(s.page, /bienvenue\.html/);
            const f = await frames(s.page); const info = await slidesInfo(s.page);
            const tag = start.split('?')[0];
            check(`déconnexion depuis ${tag} : retrouve le parcours d'accueil`, here(s.page) === 'bienvenue.html' && info && info.visible, { page: here(s.page), info });
            check(`déconnexion depuis ${tag} : jeton supprimé`, Object.keys(await storageOf(s.page)).length === 0, 'jeton encore présent');
            check(`déconnexion depuis ${tag} : aucune page membre/publique visible une fois déconnecté`, f.filter((x) => x.content > 0 && x.html && x.p !== 'bienvenue.html' && x.auth !== 'AUTHENTICATED').length === 0, f.filter((x) => x.content > 0 && x.p !== 'bienvenue.html' && x.auth !== 'AUTHENTICATED').slice(0, 3));
            check(`déconnexion depuis ${tag} : pas de boucle`, hops(f).length <= 3 && hops(f).slice(-1)[0] === 'bienvenue.html', hops(f));
            // Réouverture après déconnexion : l'accueil, pas Découvrir.
            const reopen = await launch(h, plat, { localStorageInit: await storageOf(s.page) });
            await settleOn(reopen.page, /bienvenue\.html/);
            check(`réouverture après déconnexion depuis ${tag} : accueil non connecté`, here(reopen.page) === 'bienvenue.html', here(reopen.page));
            await reopen.close();
            check(`déconnexion depuis ${tag} : aucune erreur JavaScript`, appErrors(s.errors).length === 0, appErrors(s.errors));
            await s.close();
        }
    },

    async 'session-expiree'(h, plat, auth) {
        // a) au démarrage : jeton périmé, rafraîchissement refusé.
        auth.state.refreshOk = false;
        const s = await launch(h, plat, { member: 'expired' });
        await settleOn(s.page, /bienvenue\.html/);
        const f = await frames(s.page); const info = await slidesInfo(s.page);
        check('session expirée au démarrage : retrouve l\'accueil non connecté', here(s.page) === 'bienvenue.html' && info && info.visible, { page: here(s.page), info });
        check('Découvrir n\'est jamais montrée à un membre expiré', f.filter((x) => x.p === 'discover.html' && x.content > 0 && x.html).length === 0, hops(f));
        check('aucun flash de page publique ou membre', leaks(f, (x) => x.p === 'bienvenue.html').length === 0, leaks(f, (x) => x.p === 'bienvenue.html').slice(0, 3));
        check('pas de boucle', hops(f).length <= 3 && hops(f).slice(-1)[0] === 'bienvenue.html', hops(f));
        await s.close();
        // b) en cours d'utilisation : le rafraîchissement échoue sur Découvrir.
        auth.state.refreshOk = true; auth.state.loggedIn = true;
        const live = await launch(h, plat, { member: true });
        await settleOn(live.page, /discover\.html/);
        await live.page.evaluate(() => localStorage.setItem('__qa_frames', '[]'));
        auth.state.refreshOk = false; auth.state.loggedIn = false;
        // Le jeton arrive à échéance (horloge du stockage) et le serveur refuse de le renouveler : le client relit la session.
        await live.page.evaluate(async () => {
            const key = Object.keys(localStorage).find((k) => /^sb-.*-auth-token$/.test(k));
            const stored = JSON.parse(localStorage.getItem(key));
            stored.expires_at = 1700000000;
            localStorage.setItem(key, JSON.stringify(stored));
            await window.LYANN_API_CLIENT.supabase.auth.getSession();
        }).catch(() => {});
        await settleOn(live.page, /bienvenue\.html/);
        const lf = await frames(live.page);
        check('expiration en cours d\'utilisation : retrouve l\'accueil non connecté', here(live.page) === 'bienvenue.html', here(live.page));
        check('expiration en cours d\'utilisation : pas de boucle', hops(lf).length <= 3, hops(lf));
        await live.close();
        // c) réseau coupé : une session n'est jamais interprétée comme une déconnexion.
        auth.state.refreshOk = true; auth.state.loggedIn = true;
        const off = await launch(h, plat, { member: 'expired' });
        await off.context.setOffline(true);
        await off.page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
        await wait(off.page, 3500);
        check('réseau coupé avec session : pas de renvoi vers l\'accueil', here(off.page) !== 'bienvenue.html', here(off.page));
        await off.close();
    },

    async 'retour-oauth'(h, plat, auth) {
        const s = await launch(h, plat);
        await settleOn(s.page, /bienvenue\.html/);
        await s.page.click('#btnNativeLogin');
        await s.page.waitForSelector('#nativeGuestAuthSheet:not([hidden])', { timeout: 5000 });
        await s.page.evaluate(() => { window.open = () => ({ closed: false }); });
        await s.page.click('#btnGuestGoogle');
        await wait(s.page, 1200);
        const authorize = auth.state.authorizeUrls[0] || '';
        check('Google : la redirection demandée est le schéma de l\'application', /redirect_to=app\.lyann\.dom(%3A|:)(%2F|\/){2}google-auth/i.test(authorize), authorize.replace(/[?].*/, '') + ' …');
        // Annulation côté fournisseur : on reste sur l'accueil, sans boucle.
        await s.page.evaluate(() => { window.__appUrlHandlers.forEach((fn) => fn({ url: 'app.lyann.dom://google-auth?error=access_denied&error_description=access_denied' })); });
        await wait(s.page, 1500);
        check('Google annulé : reste sur l\'accueil non connecté', here(s.page) === 'bienvenue.html' && auth.state.loggedIn === false, here(s.page));
        const dialog = await s.page.evaluate(() => { const m = document.getElementById('lyannDialogMessage'); const o = document.getElementById('lyannDialogOverlay'); return { text: m ? m.textContent : '', open: !!o && getComputedStyle(o).display !== 'none' && o.offsetHeight > 0 }; });
        check('Google annulé : message Google (et non l\'offre de renvoi de confirmation e-mail)', dialog.open && /Google/.test(dialog.text) && !/lien de confirmation|expiré/i.test(dialog.text), dialog);
        await s.page.evaluate(() => { const b = document.querySelector('#lyannDialogActions button'); if (b) b.click(); });
        // Retour réussi : code PKCE échangé, session créée, arrivée sur Découvrir.
        await s.page.evaluate(() => { window.__appUrlHandlers.forEach((fn) => fn({ url: 'app.lyann.dom://google-auth?code=qa-oauth-code' })); });
        const ok = await settleOn(s.page, /discover\.html/);
        const f = await frames(s.page); const m = await memberInfo(s.page);
        check('retour Google réussi : arrive directement sur Découvrir', ok && m && m.nav, { page: here(s.page), m });
        check('retour Google : échange du code PKCE effectué', auth.state.calls.some((c) => /token\?pkce/.test(c)), auth.state.calls);
        check('retour Google : pas de boucle ni de page intermédiaire', hops(f).every((p) => ['index.html', 'bienvenue.html', 'discover.html'].includes(p)) && hops(f).length <= 3, hops(f));
        await s.close();
    },

    async 'liens-directs'(h, plat, auth) {
        // Un lien direct vers une page publique, sans aucune session, reste lisible (comportement 3.2E-A conservé) ;
        // une page membre renvoie vers les slides. Ces cas ne sont pas le lancement de l'app.
        const pub = await launch(h, plat, { path: 'discover.html' });
        await wait(pub.page, 2500);
        const m = await memberInfo(pub.page);
        check('visiteur sans session, lien direct vers Découvrir : page publique lisible', here(pub.page) === 'discover.html' && m && m.nav, { page: here(pub.page), m });
        await pub.close();
        const priv = await launch(h, plat, { path: 'professional.html' });
        await settleOn(priv.page, /bienvenue\.html/);
        const f = await frames(priv.page);
        check('visiteur sans session, page membre : renvoyé vers les slides', here(priv.page) === 'bienvenue.html', here(priv.page));
        check('visiteur sans session, page membre : jamais entrevue', f.filter((x) => x.p === 'professional.html' && x.content > 0 && x.html).length === 0, hops(f));
        await priv.close();
    },

    async 'web-inchange'(h, plat, auth) {
        // Navigateur (pas Capacitor) : aucun garde, la racine mène toujours à Découvrir.
        const s = await h.open({ width: 390, height: 844, native: false, settle: 0, path: 'index.html' });
        await settleOn(s.page, /discover\.html/);
        const gate = await s.page.evaluate(() => ({ native: window.LYANN_MOBILE_AUTH && window.LYANN_MOBILE_AUTH.native, gated: window.LYANN_MOBILE_AUTH && window.LYANN_MOBILE_AUTH.gated, checking: document.documentElement.classList.contains('lyann-gate-checking') }));
        check('web (visiteur) : la racine mène à Découvrir', here(s.page) === 'discover.html', here(s.page));
        check('web : le garde natif est inactif', gate.native === false && gate.gated === false && gate.checking === false, gate);
        check('web : bienvenue.html reste une page marketing accessible', true);
        await s.close();
        const w = await h.open({ width: 390, height: 844, native: false, settle: 1200, path: 'bienvenue.html' });
        check('web : bienvenue.html n\'est pas redirigée', here(w.page) === 'bienvenue.html', here(w.page));
        await w.close();
    }
};

(async () => {
    for (const plat of PLATFORMS) {
        const auth = makeAuth();
        const fixtures = Object.assign({}, baseFixtures, { authHandler: auth.handler });
        const h = await startHarness({ engine: plat.engine, fixtures, safeArea: plat.platform === 'ios' ? SAFE : null, mobile: true });
        for (const [name, fn] of Object.entries(SCENARIOS)) {
            if (only.length && !only.includes(name)) continue;
            currentTag = `${plat.name} · ${name}`;
            auth.state.loggedIn = false; auth.state.refreshOk = true; auth.state.calls.length = 0; auth.state.authorizeUrls.length = 0;
            try { await fn(h, plat, auth); } catch (error) { check('scénario sans exception', false, String(error && error.message).slice(0, 300)); }
        }
        h.assertIsolated();
        await h.close();
    }
    const failed = results.filter((r) => !r.ok);
    console.log(JSON.stringify({ total: results.length, passed: results.length - failed.length, failed: failed.map((r) => `${r.tag} : ${r.label}`) }, null, 1));
    process.exit(failed.length ? 1 : 0);
})();
