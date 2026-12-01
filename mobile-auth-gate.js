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
    'html.lyann-gate-checking body>*:not(.lyann-boot-splash):not(#lyannGatePanel){visibility:hidden!important}' +
    'html.lyann-gate-checking:not(.lyann-gate-offline)::after{content:"";position:fixed;left:50%;top:50%;width:30px;height:30px;' +
    'margin:-15px 0 0 -15px;border:3px solid rgba(74,124,89,.22);border-top-color:#4A7C59;border-radius:50%;' +
    'animation:lyannGateSpin .8s linear infinite;z-index:2147482000}' +
    '@keyframes lyannGateSpin{to{transform:rotate(360deg)}}' +
    '#lyannGatePanel{position:fixed;inset:0;z-index:2147482500;display:flex;flex-direction:column;align-items:center;justify-content:center;' +
    'gap:14px;padding:32px;text-align:center;background:#F7F5F0;color:#243329;font-family:Outfit,system-ui,sans-serif}' +
    '#lyannGatePanel h1{margin:0;font-size:1.25rem;font-weight:800}' +
    '#lyannGatePanel p{margin:0;max-width:300px;line-height:1.45;color:#4A5A50}' +
    '#lyannGatePanel button{margin-top:6px;min-height:48px;padding:0 28px;border:0;border-radius:14px;background:#4A7C59;color:#fff;font:700 1rem Outfit,system-ui,sans-serif}';
  // Accueil après connexion (script.js) : la page d'arrivée le prolonge jusqu'à être affichée et chargée, sans délai ajouté.
  // Mêmes positions que l'écran de la page de connexion ; logo fixe ici pour ne pas relancer l'animation.
  var welcome = false;
  try {
    var welcomeSince = Number(sessionStorage.getItem('lyann_welcome_pending') || 0);
    sessionStorage.removeItem('lyann_welcome_pending');
    welcome = kind === 'member' && welcomeSince > 0 && Date.now() - welcomeSince < 15000;
  } catch (_) {}
  if (welcome) {
    style.textContent +=
      // Sélecteurs doublés : passent devant le voile de changement de page (html.lyann-page-entering::before, style.css).
      'html.lyann-welcome-next.lyann-welcome-next::before{content:"";position:fixed;inset:0;z-index:2147483050;opacity:1;animation:none;pointer-events:auto;' +
      '-webkit-backdrop-filter:none;backdrop-filter:none;' +
      'background:url(logo-app-256.png) center calc(50% - 22px)/112px 112px no-repeat,linear-gradient(165deg,#EEF4EC 0%,#F6F5EE 55%,#F6F1E2 100%);transition:opacity .22s ease}' +
      'html.lyann-welcome-next.lyann-welcome-next::after{content:"Bienvenue sur LYANN";position:fixed;left:0;right:0;top:calc(50% + 48px);width:auto;height:auto;' +
      'margin:0;border:0;border-radius:0;animation:none;z-index:2147483051;text-align:center;font:800 1.2rem/1.3 Outfit,system-ui,sans-serif;color:#2F5D3F;transition:opacity .22s ease}' +
      'html.lyann-welcome-next.lyann-welcome-leaving::before,html.lyann-welcome-next.lyann-welcome-leaving::after{opacity:0}' +
      'html.lyann-welcome-next.lyann-welcome-next:has(body.lyann-cgu-blocking)::before,html.lyann-welcome-next.lyann-welcome-next:has(body.lyann-cgu-blocking)::after{display:none}' +
      '@media (prefers-reduced-motion: reduce){html.lyann-welcome-next.lyann-welcome-next::before,html.lyann-welcome-next.lyann-welcome-next::after{transition:none}}';
    html.classList.add('lyann-welcome-next');
  }
  var welcomeRevealed = false;
  function endWelcome(immediate) {
    if (!html.classList.contains('lyann-welcome-next')) return;
    if (immediate) { html.classList.remove('lyann-welcome-next', 'lyann-welcome-leaving'); return; }
    html.classList.add('lyann-welcome-leaving');
    setTimeout(function () { html.classList.remove('lyann-welcome-next', 'lyann-welcome-leaving'); }, 240);
  }
  function maybeEndWelcome() { if (welcomeRevealed && doc.readyState === 'complete') endWelcome(false); }
  if (welcome) {
    window.addEventListener('load', maybeEndWelcome);
    setTimeout(function () { endWelcome(false); }, 6000);
  }

  (doc.head || html).appendChild(style);
  html.classList.add('lyann-gate-checking');
  // "Sign in with Apple" is native to iOS only: no Apple button on Android (it could only fail).
  try {
    if (window.Capacitor && typeof window.Capacitor.getPlatform === 'function' && window.Capacitor.getPlatform() === 'android') {
      html.classList.add('lyann-native-android');
      style.textContent += 'html.lyann-native-android .btn-apple-auth{display:none!important}';
    }
  } catch (_) {}

  function reveal() {
    html.classList.remove('lyann-gate-checking', 'lyann-gate-offline');
    removePanel();
    welcomeRevealed = true;
    maybeEndWelcome();
  }

  function removePanel() {
    var panel = doc.getElementById('lyannGatePanel');
    if (panel && panel.parentNode) panel.parentNode.removeChild(panel);
  }

  function showPanel() {
    endWelcome(true);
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
    endWelcome(true);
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
    try {
      // Aucune session à l'ouverture de Bienvenue, une session maintenant : c'est une connexion réussie.
      if (kind === 'guest-entry' && !hadTokenAtStart) sessionStorage.setItem('lyann_welcome_pending', String(Date.now()));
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
        if (recoveryPending()) { reveal(); return; }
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
