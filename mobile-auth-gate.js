/*
 * LYANN mobile authentication gate (Phase 3.0A).
 *
 * Inside the Capacitor app (iOS and Android) a visitor sees only the welcome slides. Découvrir, Résultats and
 * every other page return to bienvenue.html until a session exists. bienvenue.html is the entry of a visitor:
 * index.html opens it when no session is stored, and a session that ends (logout, expiry) returns to it.
 * The gate is a small state machine with three exclusive states:
 *
 *   CHECKING_SESSION  the session is being resolved. The page stays hidden. Without a stored token the wait ends
 *                     on the welcome slides.
 *   GUEST             no session. Only the welcome slides are shown. Every other page returns to bienvenue.html.
 *                     A deep link is remembered for after sign-in.
 *   AUTHENTICATED     a real session. Member pages are visible, the welcome page forwards to Découvrir.
 *
 * Source of truth: LYANN_AUTH_STATE, itself fed by supabase.auth.getSession() / onAuthStateChange. The legacy
 * localStorage flag lyan_user_logged_in is never read here.
 *
 * A temporary failure (network down, token endpoint unreachable) leaves the machine in CHECKING_SESSION with a retry
 * panel. It is never interpreted as a logout, and a "no session" answer is double-checked against the stored token.
 *
 * The script is injected in <head> by the mobile build only (shared-html-build.injectMobileAuthGate). It is a no-op on
 * the website: the public marketing site and its SEO pages are not restricted.
 */
(function (root) {
  'use strict';

  var WELCOME_PAGE = 'bienvenue.html';
  var APP_HOME = 'discover.html';
  var TARGET_KEY = 'lyann_post_auth_target';
  var LOOP_KEY = 'lyann_gate_hops';
  var STATES = { CHECKING: 'CHECKING_SESSION', GUEST: 'GUEST', AUTHENTICATED: 'AUTHENTICATED' };

  // Pages that never go through the gate: authentication callbacks, legal texts needed during sign-up,
  // and the back-office, which owns its own authentication and is not part of the member app.
  var OPEN_PAGES = {
    'auth-callback': 1, 'auth/callback': 1, 'confirm-signup': 1, 'legal': 1, 'confidentialite': 1,
    'admin': 1, 'admin-login': 1, 'business-admin': 1,
    // index.html is only a redirect to discover.html.
    'index': 1
  };
  // No page of the native app is readable without a session. The website build does not load this script.
  var PUBLIC_PAGES = {};
  var AUTH_ACTIONS = { email_confirmed: 1, open_login: 1, resend_confirmation: 1, reset_password: 1 };

  function pageKey(pathname) {
    var path = String(pathname || '').split('?')[0].split('#')[0];
    path = path.replace(/^\/+/, '').replace(/\.html$/i, '').toLowerCase();
    var parts = path.split('/');
    if (parts.length > 1 && parts[0] === 'auth') return 'auth/' + parts[1];
    return parts[parts.length - 1] || 'index';
  }

  // 'open' | 'guest-entry' | 'public' | 'member'
  function classifyPath(pathname) {
    var key = pageKey(pathname);
    if (OPEN_PAGES[key]) return 'open';
    if (key === 'bienvenue') return 'guest-entry';
    if (PUBLIC_PAGES[key]) return 'public';
    return 'member';
  }

  function isSafeTarget(target) {
    if (typeof target !== 'string' || target.length > 600) return false;
    if (!/^[a-z0-9_-]+\.html(?:[?#][^\s]*)?$/i.test(target)) return false;
    var klass = classifyPath(target.split(/[?#]/)[0]);
    return klass === 'member' || klass === 'public';
  }

  // Only the authentication actions travel from a protected page to the welcome page.
  function authPassthrough(search, hash) {
    var out = '';
    try {
      var params = new URLSearchParams(search || '');
      var action = params.get('action');
      if (action && AUTH_ACTIONS[action]) out = '?action=' + encodeURIComponent(action);
    } catch (_) {}
    var h = String(hash || '');
    if (/(^#|&)(access_token|error|error_description|type)=/.test(h)) out += h;
    return out;
  }

  function stateFromAuth(snapshot) {
    if (!snapshot) return STATES.CHECKING;
    if (snapshot.status === 'ready') return snapshot.authenticated ? STATES.AUTHENTICATED : STATES.GUEST;
    return STATES.CHECKING; // 'resolving' and 'error'
  }

  var api = {
    STATES: STATES,
    classifyPath: classifyPath,
    isSafeTarget: isSafeTarget,
    authPassthrough: authPassthrough,
    stateFromAuth: stateFromAuth
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window === 'undefined' || root !== window) return;
  if (window.LYANN_MOBILE_AUTH) return;

  var native = false;
  try {
    var cap = window.Capacitor;
    native = !!(cap && typeof cap.isNativePlatform === 'function' && cap.isNativePlatform()) || location.protocol === 'capacitor:';
  } catch (_) {}

  var kind = classifyPath(location.pathname);
  // A session was stored when this page opened. If the answer turns out to be "no session", it expired or was revoked.
  var hadTokenAtStart = false;
  try {
    for (var t = 0; t < localStorage.length; t++) {
      if (/^sb-.*-auth-token$/.test(localStorage.key(t) || '')) { hadTokenAtStart = true; break; }
    }
  } catch (_) {}
  var gated = native && kind !== 'open';
  var state = STATES.CHECKING;
  var listeners = [];
  var degraded = false;

  window.LYANN_MOBILE_AUTH = Object.assign({
    native: native,
    kind: kind,
    gated: gated,
    getState: function () { return gated ? state : null; },
    isDegraded: function () { return degraded; },
    subscribe: function (fn) { if (typeof fn === 'function') listeners.push(fn); },
    retry: function () { retrySession('manual'); }
  }, api);

  if (!gated) return;

  var doc = document;
  var html = doc.documentElement;

  // ---- Loader and hidden page -------------------------------------------------------------------------------
  var style = doc.createElement('style');
  style.id = 'lyannGateStyle';
  style.textContent =
    'html.lyann-gate-checking,html.lyann-gate-checking body{background:#F7F5F0!important}' +
    'html.lyann-gate-checking body>*:not(.lyann-boot-splash):not(#lyannGatePanel):not(#lyannAdultGate):not(#lyannCguGate):not(#lyannLegalStatusGate){visibility:hidden!important}' +
    'html.lyann-gate-checking:not(.lyann-gate-offline)::after{content:"";position:fixed;left:50%;top:50%;width:30px;height:30px;' +
    'margin:-15px 0 0 -15px;border:3px solid rgba(74,124,89,.22);border-top-color:#4A7C59;border-radius:50%;' +
    'animation:lyannGateSpin .8s linear infinite;z-index:2147482000}' +
    '@keyframes lyannGateSpin{to{transform:rotate(360deg)}}' +
    '#lyannGatePanel{position:fixed;inset:0;z-index:2147482500;display:flex;flex-direction:column;align-items:center;justify-content:center;' +
    'gap:14px;padding:32px;text-align:center;background:#F7F5F0;color:#243329;font-family:Outfit,system-ui,sans-serif}' +
    '#lyannGatePanel h1{margin:0;font-size:1.25rem;font-weight:800}' +
    '#lyannGatePanel p{margin:0;max-width:300px;line-height:1.45;color:#4A5A50}' +
    '#lyannGatePanel button{margin-top:6px;min-height:48px;padding:0 28px;border:0;border-radius:14px;background:#4A7C59;color:#fff;font:700 1rem Outfit,system-ui,sans-serif}';
  // Au-dessus de la barre d'onglets (2147483040), sous les alertes (2147483600). Hauteur fixée à la création : le clavier
  // qui se ferme agrandit la WebView sans déplacer ni le fond ni le logo.
  style.textContent +=
    '#lyannLoginCurtain{position:fixed;inset:0 0 auto 0;z-index:2147483050;opacity:0;pointer-events:auto;touch-action:none;' +
    'background:linear-gradient(165deg,#EEF4EC 0%,#F6F5EE 55%,#F6F1E2 100%);transition:opacity .16s ease}' +
    '#lyannLoginCurtain.is-on{opacity:1}' +
    '#lyannLoginCurtain.is-leaving{opacity:0;transition-duration:.3s}' +
    '#lyannLoginCurtain .lyann-curtain-mark{position:absolute;left:0;right:0;display:flex;flex-direction:column;align-items:center;gap:14px;' +
    'visibility:hidden;opacity:0;transition:opacity .24s ease,visibility 0s .24s}' +
    '#lyannLoginCurtain.is-welcome .lyann-curtain-mark{visibility:visible;opacity:1;transition:opacity .24s ease}' +
    '#lyannLoginCurtain img{display:block;width:112px;height:112px}' +
    '#lyannLoginCurtain p{margin:0;font:800 1.2rem/1.3 Outfit,system-ui,sans-serif;color:#2F5D3F}' +
    '@media (prefers-reduced-motion: reduce){#lyannLoginCurtain .lyann-curtain-mark,#lyannLoginCurtain.is-welcome .lyann-curtain-mark{transition:none}}';

  (doc.head || html).appendChild(style);
  html.classList.add('lyann-gate-checking');
  // "Sign in with Apple" is native to iOS only: no Apple button on Android (it could only fail).
  try {
    if (window.Capacitor && typeof window.Capacitor.getPlatform === 'function' && window.Capacitor.getPlatform() === 'android') {
      html.classList.add('lyann-native-android');
      style.textContent += 'html.lyann-native-android .btn-apple-auth{display:none!important}';
    }
  } catch (_) {}

  // ---- Transition après connexion ---------------------------------------------------------------------------
  // Un seul flux, de l'envoi du formulaire à la page d'arrivée, transmis d'une page à l'autre par sessionStorage :
  //   MASK     envoi du formulaire (script.js) : écran plein uni sur la page ; le clavier se ferme dessous.
  //            Échec : fondu de sortie, la page de connexion réapparaît intacte avec son erreur.
  //   HANDOFF  connexion réussie sur Bienvenue : le masque reste jusqu'au changement de page.
  //   WELCOME  page d'arrivée, dès son premier rendu : logo et « Bienvenue sur LYANN », au moins MIN_WELCOME_MS et
  //            tant que la page n'est pas prête (chargée, polices, aucun bloc visible encore en chargement).
  //   DONE     un seul fondu vers la page. Mémorisé : un rechargement ou une seconde navigation ne le rejoue pas.
  var TRANSITION_KEY = 'lyann_login_transition';
  var MIN_WELCOME_MS = 2000;
  var FADE_MS = 300;
  var MASK_FADE_MS = 160;
  var MAX_WELCOME_MS = 10000;
  var HANDOFF_TTL_MS = 20000;
  var phase = 'idle';
  var curtain = null;
  var shownAt = 0;
  var ticker = null;
  var stillLogo = false;
  try { stillLogo = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (_) {}
  // Android : le démarrage de la page d'arrivée peut suspendre l'affichage de la WebView (jusqu'à 2 s mesurées) et le
  // logo animé ne commence qu'à sa première image affichée. La durée minimale y est comptée en images affichées,
  // chaque intervalle plafonné à 100 ms. iOS reste au temps écoulé.
  var paintedClock = html.classList.contains('lyann-native-android');
  var paintedMs = 0;

  function readTransition() {
    try { var saved = JSON.parse(sessionStorage.getItem(TRANSITION_KEY) || 'null'); return saved && typeof saved === 'object' ? saved : null; } catch (_) { return null; }
  }
  function saveTransition(value) {
    try { sessionStorage.setItem(TRANSITION_KEY, JSON.stringify(value)); } catch (_) {}
  }

  function curtainHeight() {
    var height = window.innerHeight || 0;
    // iOS : la WebView couvre tout l'écran une fois le clavier fermé ; screen.height ne varie pas avec lui.
    try { if (window.Capacitor.getPlatform() === 'ios') height = Math.max(height, window.screen.height || 0); } catch (_) {}
    return height;
  }

  function ensureCurtain() {
    if (curtain) return curtain;
    var height = curtainHeight();
    curtain = doc.createElement('div');
    curtain.id = 'lyannLoginCurtain';
    curtain.setAttribute('role', 'status');
    curtain.style.minHeight = height + 'px';
    curtain.style.bottom = '0';
    curtain.innerHTML = '<div class="lyann-curtain-mark" style="top:' + Math.round(height / 2 - 80) + 'px">' +
      '<img src="' + (stillLogo ? 'logo-app-256.png' : 'lyann-welcome-logo.webp') + '" alt="" width="112" height="112">' +
      '<p>Bienvenue sur LYANN</p></div>';
    html.appendChild(curtain);
    return curtain;
  }

  function removeCurtain() {
    if (ticker) { clearInterval(ticker); ticker = null; }
    if (curtain && curtain.parentNode) curtain.parentNode.removeChild(curtain);
    curtain = null;
  }

  function fadeOut(nextPhase) {
    phase = nextPhase;
    if (ticker) { clearInterval(ticker); ticker = null; }
    var leaving = curtain;
    if (!leaving) return Promise.resolve();
    leaving.classList.add('is-leaving');
    return new Promise(function (resolve) {
      setTimeout(function () { if (curtain === leaving) removeCurtain(); resolve(); }, FADE_MS + 20);
    });
  }

  // Logo décodé et police chargée avant l'apparition : aucun changement de police ni image vide à l'écran.
  function markReady() {
    var img = curtain && curtain.querySelector('img');
    var decoded = img && img.decode ? img.decode().catch(function () {}) : null;
    var font = new Promise(function (resolve) {
      var load = function () {
        if (doc.fonts && doc.fonts.load) doc.fonts.load('800 19px Outfit').then(resolve, resolve);
        else resolve();
      };
      if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', load);
      else load();
    });
    return Promise.race([Promise.all([decoded, font]), new Promise(function (r) { setTimeout(r, 700); })]);
  }

  function busyInView() {
    var busy = doc.querySelectorAll('[aria-busy="true"]');
    for (var i = 0; i < busy.length; i++) {
      var box = busy[i].getBoundingClientRect();
      if (box.width && box.height && box.bottom > 0 && box.top < (window.innerHeight || 0)) return true;
    }
    return false;
  }

  function pageReady() {
    return state === STATES.AUTHENTICATED && !html.classList.contains('lyann-gate-checking') && doc.readyState === 'complete' &&
      (!doc.fonts || doc.fonts.status === 'loaded') && !busyInView();
  }

  function tick() {
    if (phase !== 'welcome') return;
    // Les CGU ou la majorité à accepter passent devant l'accueil, sans attendre.
    if (doc.body && doc.body.classList.contains('lyann-cgu-blocking')) { abortTransition(); return; }
    var shown = Date.now() - shownAt;
    if (shown < MIN_WELCOME_MS) return;
    if (paintedClock && paintedMs < MIN_WELCOME_MS && shown < MAX_WELCOME_MS) return;
    if (!pageReady() && shown < MAX_WELCOME_MS) return;
    var saved = readTransition() || {};
    saved.phase = 'done';
    saved.doneAt = Date.now();
    saveTransition(saved);
    fadeOut('done');
  }

  function countPainted(el, start) {
    paintedMs = start;
    var last = 0;
    var frame = function (now) {
      if (phase !== 'welcome' || curtain !== el) return;
      if (last) paintedMs += Math.min(now - last, 100);
      last = now;
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }

  // Écran de bienvenue sur la page courante, puis attente de la page prête.
  function welcome(saved) {
    phase = 'welcome';
    var el = ensureCurtain();
    el.classList.add('is-on');
    var resume = saved && saved.shownAt && Date.now() - saved.shownAt < MAX_WELCOME_MS;
    var show = function () {
      if (phase !== 'welcome' || curtain !== el) return;
      el.classList.add('is-welcome');
      shownAt = resume ? saved.shownAt : Date.now();
      var record = readTransition() || { at: Date.now() };
      record.phase = 'welcome';
      record.shownAt = shownAt;
      saveTransition(record);
      if (paintedClock) countPainted(el, Date.now() - shownAt);
      if (!ticker) ticker = setInterval(tick, 100);
    };
    if (resume) show();
    else markReady().then(show);
  }

  function blurField() {
    var active = doc.activeElement;
    if (active && active !== doc.body && typeof active.blur === 'function') active.blur();
  }

  var transitionApi = {
    // Envoi du formulaire de connexion, champs remplis.
    begin: function () {
      if (phase !== 'idle') return;
      phase = 'mask';
      var el = ensureCurtain();
      el.getBoundingClientRect();
      el.classList.add('is-on');
      setTimeout(function () { if (phase === 'mask' || phase === 'handoff') blurField(); }, MASK_FADE_MS);
    },
    // Échec de connexion : résolu une fois la page de connexion revenue.
    fail: function () {
      if (phase !== 'mask') return Promise.resolve();
      return fadeOut('idle');
    },
    // Session obtenue. Sur Bienvenue, le changement de page (toApp) prend le relais ; ailleurs, l'accueil s'affiche ici.
    succeed: function () {
      if (phase !== 'mask') return;
      if (kind !== 'guest-entry') { welcome(null); return; }
      setTimeout(function () { if (phase === 'mask') welcome(null); }, 3000);
    }
  };
  window.LYANN_LOGIN_TRANSITION = transitionApi;

  function handoff() {
    if (phase === 'idle') transitionApi.begin();
    phase = 'handoff';
    saveTransition({ phase: 'welcome', at: Date.now() });
  }

  function abortTransition() {
    if (phase === 'idle' || phase === 'done') return;
    if (phase === 'welcome' || phase === 'handoff') {
      var saved = readTransition() || {};
      saved.phase = 'done';
      saveTransition(saved);
    }
    fadeOut('idle');
  }

  // Le fondu natif entre documents (@view-transition) mélangerait la page de connexion et l'accueil.
  window.addEventListener('pageswap', function (event) { if (curtain && event.viewTransition) event.viewTransition.skipTransition(); });
  window.addEventListener('pagereveal', function (event) { if (curtain && event.viewTransition) event.viewTransition.skipTransition(); });

  var arriving = readTransition();
  if (kind === 'member' && arriving && arriving.phase === 'welcome' && Date.now() - Number(arriving.at || 0) < HANDOFF_TTL_MS) {
    welcome(arriving);
  }

  function reveal() {
    html.classList.remove('lyann-gate-checking', 'lyann-gate-offline');
    removePanel();
  }

  function removePanel() {
    var panel = doc.getElementById('lyannGatePanel');
    if (panel && panel.parentNode) panel.parentNode.removeChild(panel);
  }

  function showPanel() {
    abortTransition();
    html.classList.add('lyann-gate-offline');
    if (doc.getElementById('lyannGatePanel') || !doc.body) return;
    var panel = doc.createElement('div');
    panel.id = 'lyannGatePanel';
    panel.setAttribute('role', 'alert');
    panel.innerHTML = '<h1>Connexion impossible</h1>' +
      '<p>LYANN ne parvient pas à joindre le serveur. Ta session est conservée : vérifie ta connexion puis réessaie.</p>' +
      '<button type="button" id="lyannGateRetry">Réessayer</button>';
    doc.body.appendChild(panel);
    panel.querySelector('#lyannGateRetry').addEventListener('click', function () { retrySession('manual'); });
  }

  // ---- Navigation -------------------------------------------------------------------------------------------
  function loopGuard() {
    try {
      var now = Date.now();
      var hops = JSON.parse(sessionStorage.getItem(LOOP_KEY) || '[]').filter(function (t) { return now - t < 4000; });
      hops.push(now);
      sessionStorage.setItem(LOOP_KEY, JSON.stringify(hops));
      return hops.length <= 4;
    } catch (_) { return true; }
  }

  // The state is re-evaluated on several signals (event, DOMContentLoaded, load): one navigation per decision.
  var navigating = false;
  var wasAuthenticated = false;
  function startNavigation() {
    if (navigating) return false;
    navigating = true;
    setTimeout(function () { navigating = false; }, 3000);
    return true;
  }

  function toWelcome() {
    abortTransition();
    html.classList.add('lyann-gate-checking');
    if (!startNavigation()) return;
    if (wasAuthenticated) { try { sessionStorage.removeItem(TARGET_KEY); } catch (_) {} }
    if (!loopGuard()) { degraded = true; showPanel(); return; }
    // A deep link met without a session is remembered for after sign-in. A logout or an expiry is not: the next
    // sign-in opens Découvrir.
    if (kind === 'member' && !wasAuthenticated) {
      try {
        var here = location.pathname.split('/').pop() + location.search + location.hash;
        if (isSafeTarget(here) && pageKey(location.pathname) !== 'discover') sessionStorage.setItem(TARGET_KEY, here);
      } catch (_) {}
    }
    location.replace(WELCOME_PAGE + authPassthrough(location.search, location.hash));
  }

  function toApp() {
    if (!startNavigation()) return;
    if (!loopGuard()) { degraded = true; showPanel(); return; }
    var target = APP_HOME;
    // Formulaire envoyé, ou aucune session à l'ouverture de Bienvenue et une maintenant (Apple, Google) : connexion réussie.
    if (kind === 'guest-entry' && (phase !== 'idle' || !hadTokenAtStart)) handoff();
    try {
      var stored = sessionStorage.getItem(TARGET_KEY);
      sessionStorage.removeItem(TARGET_KEY);
      if (isSafeTarget(stored)) target = stored;
    } catch (_) {}
    location.replace(target);
  }

  function recoveryPending() {
    if (window.__lyannRecoveryPending) return true;
    if (doc.getElementById('lyannPasswordRecoveryOverlay')) return true;
    return /(^|[?&])action=reset_password/.test(location.search) || /type=recovery/.test(location.hash);
  }

  // ---- State machine ----------------------------------------------------------------------------------------
  function hasStoredToken() {
    try {
      for (var i = 0; i < localStorage.length; i++) {
        if (/^sb-.*-auth-token$/.test(localStorage.key(i) || '')) return true;
      }
    } catch (_) {}
    return false;
  }

  function setState(next) {
    if (state === next) return;
    var previous = state;
    state = next;
    html.setAttribute('data-lyann-mobile-auth', next);
    listeners.forEach(function (fn) { try { fn(next, previous); } catch (_) {} });
    try { window.dispatchEvent(new CustomEvent('lyann:mobile-auth-state', { detail: { state: next, previous: previous } })); } catch (_) {}
  }

  function applyState() {
    if (state === STATES.AUTHENTICATED) {
      wasAuthenticated = true;
      degraded = false;
      clearRetry();
      if (kind === 'guest-entry') {
        if (recoveryPending()) { abortTransition(); reveal(); return; }
        toApp();
        return;
      }
      reveal();
    } else if (state === STATES.GUEST) {
      degraded = false;
      clearRetry();
      // Not signed in: the only surface is the welcome slides. Every other page returns there.
      if (kind === 'guest-entry') reveal();
      else toWelcome();
    }
  }

  function evaluate(snapshot) {
    if (snapshot && snapshot.status === 'error') {
      // Without a stored token there is no session to lose: the failure cannot be hiding a member (typical when the
      // Supabase SDK could not be downloaded offline). With a stored token the answer is unknown: keep checking.
      if (!hasStoredToken()) { setState(STATES.GUEST); applyState(); return; }
      onSessionError();
      return;
    }
    var next = stateFromAuth(snapshot);
    // "No session" while a stored token is still there means the answer cannot be trusted yet (a refresh that could
    // not complete). Keep checking instead of treating it as a logout.
    if (next === STATES.GUEST && hasStoredToken() && navigator.onLine === false) { onSessionError(); return; }
    setState(next);
    applyState();
  }

  var retryTimer = null;
  var retryCount = 0;
  var RETRY_DELAYS = [700, 2000, 5000, 10000];

  function clearRetry() { if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; } retryCount = 0; }

  function onSessionError() {
    setState(STATES.CHECKING);
    degraded = true;
    if (retryTimer) return;
    if (retryCount >= 2) showPanel();
    var delay = RETRY_DELAYS[Math.min(retryCount, RETRY_DELAYS.length - 1)];
    retryTimer = setTimeout(function () { retryTimer = null; retryCount += 1; retrySession('auto'); }, delay);
  }

  function retrySession(reason) {
    if (!window.supabase) {
      // The Supabase SDK itself did not load (offline cold start). Only a reload can fetch it again, and only on an
      // explicit signal (the member taps Réessayer, or the network comes back): never in a loop.
      degraded = true;
      showPanel();
      if (reason === 'manual' || reason === 'online') { try { location.reload(); } catch (_) {} }
      return;
    }
    if (window.LYANN_SESSION && typeof window.LYANN_SESSION.initialize === 'function') {
      window.LYANN_SESSION.initialize().catch(function () { /* the status event drives the next step */ });
    }
    if (reason === 'manual' && !retryTimer) { retryCount = 0; }
  }

  function poll() {
    var auth = window.LYANN_AUTH_STATE;
    if (auth && typeof auth.getSnapshot === 'function') evaluate(auth.getSnapshot());
  }

  window.addEventListener('lyann:auth-state', function (event) { evaluate(event.detail); });
  window.addEventListener('online', function () { if (state === STATES.CHECKING) retrySession('online'); });
  window.addEventListener('lyann:recovery-closed', function () { if (state === STATES.AUTHENTICATED) applyState(); });
  window.addEventListener('pageshow', function (event) { if (event.persisted) poll(); });
  doc.addEventListener('DOMContentLoaded', poll);
  window.addEventListener('load', poll);

  // Watchdog: a refresh that hangs on a bad network (Supabase retries for up to ~30 s) or auth scripts that never
  // started. After 8 s the member gets the retry panel; the page stays closed and the session untouched.
  setTimeout(function () {
    if (state !== STATES.CHECKING) return;
    if (!hasStoredToken()) { setState(STATES.GUEST); applyState(); return; }
    degraded = true;
    showPanel();
    var auth = window.LYANN_AUTH_STATE;
    if (!auth) onSessionError();
  }, 8000);
})(typeof window !== 'undefined' ? window : this);
