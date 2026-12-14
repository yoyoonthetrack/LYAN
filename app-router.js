// LYANN canonical application router.
// One public navigation owner for Web and Capacitor; presentation remains responsive.
(function () {
  'use strict';

  if (window.LYANN_ROUTER && window.LYANN_ROUTER.__canonical) return;

  const routes = new Map();
  let captureNavigationInstalled = false;

  function sameDocumentPath(target) {
    try {
      const url = new URL(target, window.location.href);
      return url.pathname === window.location.pathname;
    } catch (_) {
      return false;
    }
  }

  let lastHardNavAt = 0;
  let lastHardNavTarget = '';
  let pendingNavTimer = 0;

  // One primary destination at a time. A newer tab replaces the pending
  // navigation; it does not wait behind it, and it does not let it complete.
  function claimDestination(name) {
    window.__lyannNavEpoch = (window.__lyannNavEpoch || 0) + 1;
    window.__lyannDestination = name || '';
    if (pendingNavTimer) {
      clearTimeout(pendingNavTimer);
      pendingNavTimer = 0;
    }
    const veil = document.getElementById('lyann-page-veil');
    if (veil) veil.classList.remove('is-on', 'is-enter');
    document.documentElement.classList.remove('lyann-page-leave');
    const coversPage = name === 'messages' || name === 'profile';
    document.documentElement.classList.toggle('lyann-destination-messages', name === 'messages');
    document.documentElement.classList.toggle('lyann-destination-profile', name === 'profile');
    parkHostPage(coversPage);
    // Support opens its own thread and must not abort that open.
    if (name !== 'messages' && name !== 'support') window.__lyannOpenToken = (window.__lyannOpenToken || 0) + 1;
    if (name !== 'messages' && name !== 'support') forgetMessagesQuery();
    return window.__lyannNavEpoch;
  }

  function releaseRejectedDestination(name, epoch) {
    if ((window.__lyannNavEpoch || 0) !== epoch) return;
    if (name !== 'messages' && name !== 'profile' && name !== 'support') return;
    document.documentElement.classList.remove('lyann-destination-messages', 'lyann-destination-profile');
    parkHostPage(false);
  }

  function parkHostPage(parked) {
    ['discover', 'explorer'].forEach((id) => {
      const node = document.getElementById(id);
      if (!node) return;
      if (parked) {
        node.setAttribute('inert', '');
        node.setAttribute('aria-hidden', 'true');
      } else {
        node.removeAttribute('inert');
        node.removeAttribute('aria-hidden');
      }
    });
  }

  function forgetMessagesQuery() {
    try {
      const params = new URLSearchParams(window.location.search);
      const action = params.get('action');
      if (action !== 'messages' && action !== 'openchat') return;
      ['action', 'contact', 'name', 'chat', 'member'].forEach((key) => params.delete(key));
      const next = window.location.pathname + (params.toString() ? `?${params}` : '') + (window.location.hash || '');
      history.replaceState(null, '', next);
    } catch (_) { /* keep the current address */ }
  }

  function normalizeNavTarget(target) {
    try {
      const url = new URL(target, window.location.href);
      return url.pathname + url.search + (url.hash || '');
    } catch (_) {
      return String(target || '');
    }
  }

  function releasePageScrollLock() {
    document.documentElement.classList.remove('lyann-scroll-lock');
    document.body.classList.remove(
      'lyann-scroll-lock',
      'modal-open',
      'drawer-open',
      'sheet-open',
      'lyann-surface-open',
      'lyann-messaging-open'
    );
    document.body.style.position = '';
    document.body.style.top = '';
    document.body.style.left = '';
    document.body.style.right = '';
    document.body.style.width = '';
    document.body.style.overflow = '';
  }

  // Full-screen Carte (Annonces) locks the document. It must never outlive the page, whatever
  // the way out: tab, back swipe or a restored page. Kept apart from releasePageScrollLock(),
  // which also runs on pageshow and would otherwise cancel a Carte that is legitimately open.
  function syncShellTab(tabId) {
    if (!tabId) return;
    document.querySelectorAll('.mobile-bottom-nav .nav-tab').forEach((tab) => {
      const selected = tab.id === tabId;
      tab.classList.toggle('active', selected);
      tab.setAttribute('aria-selected', selected ? 'true' : 'false');
      if (selected) tab.setAttribute('aria-current', 'page');
      else tab.removeAttribute('aria-current');
    });
  }

  function pageShellTabId() {
    const path = window.location.pathname || '';
    if (/(?:^|\/)results(?:\.html)?\/?$/i.test(path)) {
      return new URLSearchParams(window.location.search).get('mode') === 'annonces' ? 'tab-annonces' : 'tab-lyanneurs';
    }
    return 'tab-discover';
  }

  function releaseMapMode() {
    document.body.classList.remove('explorer-annonces-map-view', 'explorer-map-category-sheet-open');
  }

  function ensurePageVeil() {
    let veil = document.getElementById('lyann-page-veil');
    if (veil) return veil;
    veil = document.createElement('div');
    veil.id = 'lyann-page-veil';
    veil.setAttribute('aria-hidden', 'true');
    (document.body || document.documentElement).appendChild(veil);
    return veil;
  }

  function hardNavigate(target) {
    if (!target) return false;
    const dest = normalizeNavTarget(target);
    const here = window.location.pathname + window.location.search + (window.location.hash || '');
    if (dest === here) return true;
    const now = Date.now();
    // Only dedupe identical destinations; rapid tab switches must not be swallowed.
    if (dest === lastHardNavTarget && now - lastHardNavAt < 450) return false;
    lastHardNavAt = now;
    lastHardNavTarget = dest;
    const epoch = window.__lyannNavEpoch || 0;
    try { sessionStorage.setItem('lyann_resume_hold', '1'); } catch (_) {}
    releasePageScrollLock();
    releaseMapMode();
    document.querySelectorAll('video').forEach((video) => {
      try { video.pause(); } catch (_) {}
    });
    const goNow = () => {
      pendingNavTimer = 0;
      if ((window.__lyannNavEpoch || 0) !== epoch) return;
      window.location.assign(target);
    };
    const native = window.Capacitor?.isNativePlatform?.() === true
      || document.documentElement?.classList?.contains('is-native-app');
    try {
      // Overlay fade — do not touch body opacity/transform (breaks fixed chat).
      const veil = ensurePageVeil();
      veil.classList.add('is-on');
    } catch (_) {}
    if (pendingNavTimer) clearTimeout(pendingNavTimer);
    pendingNavTimer = window.setTimeout(goNow, native ? 0 : 140);
    return true;
  }

  window.addEventListener('pageshow', () => {
    const overlayOpen = document.querySelector(
      '.modal-overlay.active, #mobileHamburgerDrawerOverlay.active, .hamburger-drawer-overlay.active'
    );
    if (!overlayOpen) releasePageScrollLock();
  });

  function closeDrawer() {
    if (typeof window.closeLyannHamburgerDrawer === 'function') {
      window.closeLyannHamburgerDrawer();
    }
  }

  // Menu sits at z-index ~2e9; chat shell also hides Mon Compte while open.
  // Always clear both before opening account / publish / help surfaces.
  function dismissMessagingChrome() {
    try {
      if (typeof window.LYANN_MESSAGING?.close === 'function') {
        window.LYANN_MESSAGING.close();
      }
    } catch (_) { /* ignore */ }
    document.documentElement.classList.remove('lyann-destination-messages');
    parkHostPage(document.documentElement.classList.contains('lyann-destination-profile'));
    document.body?.classList?.remove(
      'lyann-messaging-open',
      'in-chat-active',
      'chat-list-open',
      'chat-conversation-open',
      'lyann-messaging-child-open',
      'lyann-messaging-transition'
    );
    const chat = document.getElementById('chatModal');
    if (chat) {
      chat.classList.remove('active', 'lyann-surface-active');
      chat.style.setProperty('display', 'none', 'important');
      chat.setAttribute('aria-hidden', 'true');
    }
  }

  function prepareForegroundSurface() {
    closeDrawer();
    dismissMessagingChrome();
  }

  // Profile and account sheets sit above the tab bar. A tab tap has to retire
  // them, otherwise the destination opens underneath and the next tab misses.
  function closeTabSheets() {
    for (const id of ['publicMemberProfileModal', 'userAccountModal', 'quickProfileModal', 'profileDashboardModal', 'lyannDetailModal']) {
      const modal = document.getElementById(id);
      if (!modal) continue;
      modal.classList.remove('active', 'lyann-surface-active', 'is-profile-page');
      modal.setAttribute('aria-hidden', 'true');
    }
    document.body.classList.remove('lyann-profile-page');
    document.documentElement.classList.remove('lyann-destination-profile');
    if (!document.documentElement.classList.contains('lyann-destination-messages')) parkHostPage(false);
    releasePageScrollLock();
  }

  function openLoginPrompt() {
    closeDrawer();
    if (typeof window.openLoginModal === 'function') {
      window.openLoginModal();
      return true;
    }
    if (typeof window.openLogin === 'function') {
      window.openLogin();
      return true;
    }
    const trigger = document.querySelector?.('.open-login-trigger, a[href="#login"], .open-login-modal');
    if (trigger && typeof trigger.click === 'function') {
      trigger.click();
      return true;
    }
    const modal = document.getElementById?.('loginModal');
    if (modal) {
      modal.classList.add('active');
      if (document.body) document.body.style.overflow = 'hidden';
      return true;
    }
    return hardNavigate('discover.html#login');
  }

  // Product policy: reading is public; mutations and personal surfaces require a session.
  const interactionPolicy = Object.freeze({
    home: 'public', explorer: 'public', bokantaj: 'public', requestDetail: 'context',
    publicProfile: 'context', search: 'public', filters: 'public', pricing: 'public', help: 'public', about: 'public', legal: 'public',
    favorite: 'context', messages: 'continue', support: 'continue', requestHelp: 'context', requestAuthor: 'context', publish: 'continue',
    comment: 'context', reaction: 'context', communityPublish: 'context', proposal: 'context',
    missionAction: 'context', profile: 'continue', account: 'continue', activity: 'continue',
    favorites: 'continue', finances: 'continue', settings: 'continue', payment: 'continue'
  });
  // Phase 3.2C-2 : lire les cartes, chercher et filtrer restent publics ; ouvrir une fiche (Lyanneur, annonce) ou agir demande un compte.
  // Ces actions ouvrent l'invitation « Envie d'en savoir plus ? » (visitor-gate.js) au lieu de la fenêtre de connexion seule.
  const VISITOR_GATE_ACTIONS = new Set(['requestDetail', 'publicProfile', 'favorite', 'requestHelp', 'requestAuthor']);
  const INTENT_KEY = 'lyann_interaction_intent';
  let pendingIntent = null;
  let resuming = false;
  const intentFields = ['contactId', 'requestId', 'memberId', 'id', 'name', 'query', 'category', 'entityId', 'entityType', 'controlId', 'quoteId', 'missionId', 'milestoneId', 'actionId'];
  function knownLoggedOut() {
    return !window.LYANN_AUTH_STATE?.isAuthenticated?.();
  }
  function readIntent() {
    let intent = pendingIntent;
    try { intent ||= JSON.parse(sessionStorage.getItem(INTENT_KEY) || 'null'); } catch (_) {}
    if (!intent || !Object.hasOwn(interactionPolicy, intent.action) || interactionPolicy[intent.action] === 'public'
        || !Number.isFinite(intent.createdAt) || Date.now() - intent.createdAt > 15 * 60 * 1000) return null;
    try {
      const url = new URL(intent.destination, window.location.href);
      if (url.origin !== window.location.origin || !/^\/(?:index|feed|results|discover|bienvenue|pricing|payment-portal|how-it-works|about|confirm-signup)?(?:\.html)?$/.test(url.pathname)) return null;
    } catch (_) { return null; }
    return intent;
  }
  function clearIntent() {
    pendingIntent = null;
    try { sessionStorage.removeItem(INTENT_KEY); sessionStorage.removeItem('pending_lyann_help'); } catch (_) {}
  }
  function requireAuthForInteraction(action, context = {}) {
    if (!Object.hasOwn(interactionPolicy, action)) throw new Error('Unknown interaction policy: ' + action);
    if (interactionPolicy[action] === 'public') return true;
    const auth = window.LYANN_AUTH_STATE;
    if (auth && !['ready', 'error'].includes(auth.getSnapshot?.().status)) {
      return auth.ready().then(() => requireAuthForInteraction(action, context));
    }
    if (auth?.getSnapshot?.().status === 'error') {
      window.showToast?.('La vérification de connexion est indisponible. Réessayez.', 'warning');
      return false;
    }
    if (!knownLoggedOut()) return true;
    if (action === 'publish') {
      const draft = document.getElementById('wizardDescInput')?.value?.trim() || '';
      if (draft.length >= 10) window._lyannPublishResumeStep = 6;
    }
    const payload = {};
    for (const key of intentFields) if (typeof context[key] === 'string') payload[key] = context[key].slice(0, 1000);
    pendingIntent = { action, payload, destination: window.location.pathname + window.location.search + (window.location.hash || ''), createdAt: Date.now() };
    try { sessionStorage.setItem(INTENT_KEY, JSON.stringify(pendingIntent)); } catch (_) {}
    // Dismiss public overlays which otherwise cover the canonical login modal.
    if (window.LYANN_SURFACES?.isOpen?.('lyann-detail')) window.LYANN_SURFACES.close('lyann-detail', { reason: 'authentication' });
    for (const id of ['lyannDetailModal', 'publicMemberProfileModal']) {
      const el = document.getElementById(id);
      if (el) { el.classList.remove('active'); el.style.display = 'none'; }
    }
    const gated = VISITOR_GATE_ACTIONS.has(action) || (action === 'messages' && (payload.contactId || payload.requestId));
    if (gated && typeof window.LYANN_VISITOR_GATE?.open === 'function') window.LYANN_VISITOR_GATE.open(action, payload);
    else openLoginPrompt();
    window.dispatchEvent(new CustomEvent('lyann:interaction-auth-required', { detail: { action } }));
    return false;
  }
  async function resumeAuthIntent() {
    if (resuming || knownLoggedOut()) return false;
    const intent = readIntent();
    if (!intent) return false;
    resuming = true;
    try {
      if (window.location.pathname + window.location.search + (window.location.hash || '') !== intent.destination) {
        hardNavigate(intent.destination);
        return true;
      }
      clearIntent(); // consume before dispatch; token refresh or duplicate events cannot replay it
      window.closeLoginModal?.();
      const p = intent.payload || {};
      if (interactionPolicy[intent.action] === 'continue') {
        await go(intent.action, p);
      } else if (intent.action === 'requestDetail' && (p.requestId || p.id)) {
        // La fiche demandée avant la connexion s'ouvre d'elle-même ; aucune action (aide, favori, message) n'est rejouée.
        await window.openLyannDetailModal?.(p.requestId || p.id);
      } else if (intent.action === 'publicProfile' && (p.memberId || p.id)) {
        await window.openPublicMemberProfile?.(p.memberId || p.id);
      } else if (['requestHelp', 'requestAuthor'].includes(intent.action) && p.requestId) {
        // Restore the real Request. The user confirms help or opens the author again;
        // no invitation, proposal or mission is created by signing in.
        await window.openLyannDetailModal?.(p.requestId);
      } else if (intent.action === 'favorite') {
        if (p.entityType === 'REQUEST') await window.openLyannDetailModal?.(p.entityId);
        else if (p.entityType === 'PROFILE') await window.openPublicMemberProfile?.(p.entityId);
        if (p.entityType === 'BOKANTAJ_POST') await window.loadBokantajFeedFromSupabase?.({ force: true });
        const scope = (p.entityType === 'REQUEST' ? document.getElementById('lyannDetailModal')
          : p.entityType === 'PROFILE' ? document.getElementById('publicMemberProfileModal') : document) || document;
        const button = [...scope.querySelectorAll('.lyann-favorite-btn, .btn-fav-toggle')]
          .find(el => (el.dataset.favoriteId || el.dataset.favId) === p.entityId && el.getClientRects().length);
        button?.scrollIntoView({ block: 'center' });
        button?.focus(); // explicit second tap; never blindly toggle persisted state
      } else if (intent.action === 'communityPublish') {
        document.getElementById('flashContentInput')?.focus();
      } else if (intent.action === 'comment' || intent.action === 'reaction') {
        await window.loadBokantajFeedFromSupabase?.({ force: true });
        const control = [...document.querySelectorAll(intent.action === 'comment' ? '.btn-comments-toggle' : '.btn-like-flash')]
          .find(el => el.dataset.targetId === p.entityId);
        control?.scrollIntoView({ block: 'center' });
        if (intent.action === 'comment') control?.click();
        else control?.focus();
      } else if (intent.action === 'missionAction' && p.missionId) {
        await window.openMissionDetailsModal?.(p.missionId);
      } else if (p.contactId) {
        await go('messages', { contactId: p.contactId, requestId: p.requestId });
      } else if (p.controlId) {
        document.getElementById(p.controlId)?.focus();
      }
      window.dispatchEvent(new CustomEvent('lyann:interaction-resumed', { detail: { action: intent.action, ...p } }));
      return true;
    } finally { resuming = false; }
  }

  function openAccountSection(section = 'account') {
    prepareForegroundSurface();

    if (knownLoggedOut()) return openLoginPrompt();

    if (typeof window.openAccountModalSubView === 'function') {
      const result = window.openAccountModalSubView(section);
      if (result && typeof result.then === 'function') {
        result.then(() => {
          const modal = document.getElementById?.('userAccountModal');
          if (!modal?.classList?.contains('active') && knownLoggedOut()) openLoginPrompt();
        }).catch((error) => {
          console.error('[ROUTER] account route failed', section, error);
          openLoginPrompt();
        });
      }
      return true;
    }
    if (typeof window.openUserAccountModal === 'function') {
      window.openUserAccountModal();
      return true;
    }
    const modal = document.getElementById?.('userAccountModal');
    if (modal && window.LYANN_SURFACES) {
      window.LYANN_SURFACES.register('account', { element: modal, mode: 'major', hideBottomNav: true, lockBody: true });
      window.LYANN_SURFACES.open('account');
      return true;
    }
    return openLoginPrompt();
  }

  function register(name, handler) {
    if (!name || typeof handler !== 'function') throw new Error('LYANN route requires name and handler');
    routes.set(name, handler);
    return api;
  }

  async function go(name, payload = {}) {
    const handler = routes.get(name);
    if (!handler) {
      console.warn('[ROUTER] unknown route', name);
      return false;
    }
    // Capture-phase routing stops drawer click handlers — always close here.
    closeDrawer();
    // A profile open awaits the session before showing the sheet. A tab chosen
    // during that wait must win, otherwise the sheet covers the destination.
    if (name !== 'profile') window.__lyannProfileEpoch = (window.__lyannProfileEpoch || 0) + 1;
    if (['home', 'discover', 'bienvenue', 'lyanneurs', 'annonces', 'explorer', 'bokantaj', 'messages', 'profile', 'support', 'account', 'activity', 'favorites', 'finances', 'settings', 'publish', 'help', 'about', 'pricing', 'legal', 'payment'].includes(name)) {
      claimDestination(name);
    }
    // Leaving Messages for another screen must close it now. A later page load
    // must not treat that departure as a request to reopen the last thread.
    if (name === 'messages' || name === 'support') {
      try { sessionStorage.removeItem('lyann_resume_hold'); } catch (_) {}
      closeTabSheets();
      if (name === 'messages') syncShellTab('tab-messages');
    } else if (['home', 'discover', 'bienvenue', 'lyanneurs', 'annonces', 'explorer', 'bokantaj', 'account', 'activity', 'favorites', 'finances', 'settings', 'profile', 'publish', 'help', 'about', 'pricing', 'legal', 'payment'].includes(name)) {
      try { sessionStorage.setItem('lyann_resume_hold', '1'); } catch (_) {}
      dismissMessagingChrome();
      if (name !== 'profile') closeTabSheets();
    }
    const epoch = window.__lyannNavEpoch || 0;
    if (payload.fromTab) armTabScrollReset(name);
    try {
      const action = name === 'messages' && payload.requestId ? 'requestHelp' : name;
      if (interactionPolicy[action] && interactionPolicy[action] !== 'public') {
        const allowed = requireAuthForInteraction(action, payload);
        if (allowed !== true && !await allowed) {
          releaseRejectedDestination(name, epoch);
          return false;
        }
      }
      if ((window.__lyannNavEpoch || 0) !== epoch) return false;
      const result = await handler(payload);
      if ((window.__lyannNavEpoch || 0) !== epoch) return result;
      if (payload.fromTab) pinDestinationToTop(name);
      if (result === false) releaseRejectedDestination(name, epoch);
      return result;
    } catch (error) {
      console.error('[ROUTER] route failed', name, error);
      releaseRejectedDestination(name, epoch);
      return false;
    }
  }

  const protectedControls = Object.freeze([
    ['.lyann-favorite-btn, .btn-fav-toggle, #chatToggleFavoriteBtn, #chatDropAddFavorite, #shareFavoriteBtn, .btn-favorite, [data-action="favorite"]', 'favorite'],
    ['.btn-like-flash', 'reaction'],
    ['.btn-comments-toggle, .btn-reply-comment, .btn-send-comment', 'comment'],
    ['#flashContentInput, #flashPhotoInput, #flashVideoInput, #createFlashForm button[type="submit"]', 'communityPublish'],
    ['#wizardBtnSubmit', 'publish'],
    ['#missionDetailsModal [onclick*="handle"], #btnStartMission, #chatDropBlockUser, #chatDropReportUser', 'missionAction'],
    ['#chatModal [onclick*="toggleMessageReaction"]', 'reaction'],
    ['#chatModal [onclick*="handle"], #chatModal [data-chat-action], #chatActionChoicesOverlay button, .chat-card-inline-actions button, #btnCtxPropose, #btnCtxDate, #bsActionDate, #btnChooseDate, #btnProposeDate, .btn-propose-date', 'proposal']
  ]);
  const protectedForms = Object.freeze([
    ['#createFlashForm', 'communityPublish'],
    ['#chatInputForm, #contactMemberForm', 'messages'],
    ['#directPriceForm, #milestoneDevisForm, #proposeDateForm', 'proposal'],
    ['#checkoutPaymentForm, #submitProofForm, #bookingForm, #leaveReviewForm', 'missionAction'],
    ['#publicProfileForm, #accountSecurityFormHub, #reportForm, #completeProfileForm', 'account']
  ]);
  // Define the public API before registering routes. register() returns this object,
  // so creating it later would trigger a temporal-dead-zone crash during bootstrap.
  const api = {
    __canonical: true,
    register,
    go,
    has: (name) => routes.has(name),
    sameDocumentPath,
    syncShellTab,
    restorePageTab: () => syncShellTab(pageShellTabId()),
    routes: () => [...routes.keys()],
    interactionPolicy, requireAuthForInteraction, resumeAuthIntent,
    hasAuthIntent: () => Boolean(readIntent()), cancelAuthIntent: clearIntent, protectedControls, protectedForms
  };

  register('home', () => hardNavigate('discover.html'));
  register('bienvenue', () => hardNavigate('bienvenue.html'));
  function openExplorer(mode, payload = {}) {
    const resolved = mode || payload.mode || 'lyanneurs';
    const tabId = resolved === 'annonces' ? 'tab-annonces' : 'tab-lyanneurs';
    const onResults = /(?:^|\/)results(?:\.html)?\/?$/i.test(window.location.pathname || '');
    if (onResults && typeof window.LYANN_EXPLORER?.switchMode === 'function') {
      try { sessionStorage.setItem('lyann_resume_hold', '1'); } catch (_) {}
      window.LYANN_EXPLORER.switchMode(resolved);
      syncShellTab(tabId);
      return true;
    }
    const params = new URLSearchParams();
    if (mode) params.set('mode', mode);
    else if (payload.mode) params.set('mode', payload.mode);
    if (payload.query) params.set('query', payload.query);
    if (payload.category) params.set('category', payload.category);
    const suffix = params.toString();
    if (onResults) {
      try { sessionStorage.setItem('lyann_resume_hold', '1'); } catch (_) {}
      syncShellTab(tabId);
    }
    return hardNavigate(`results.html${suffix ? `?${suffix}` : ''}`);
  }
  register('discover', () => hardNavigate('discover.html'));
  register('explorer', (payload = {}) => openExplorer(payload.mode || '', payload));
  register('lyanneurs', (payload = {}) => openExplorer('lyanneurs', payload));
  register('annonces', (payload = {}) => openExplorer('annonces', payload));
  function onBokantajFeed() {
    const path = window.location.pathname || '';
    return /(?:^|\/)feed(?:\.html)?\/?$/i.test(path);
  }

  function notificationPostId(value) {
    const text = String(value || '').trim();
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(text) ? text : '';
  }

  async function revealBokantajWhenReady(postId) {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const reveal = window.LYANN_BOKANTAJ_FEED && window.LYANN_BOKANTAJ_FEED.revealPost;
      if (typeof reveal === 'function') return reveal(postId);
      await new Promise((resolve) => window.setTimeout(resolve, 150));
    }
    return { ok: false, reason: 'unavailable' };
  }

  register('bokantaj', async (payload = {}) => {
    if (!(window.LYANN_FLAGS && window.LYANN_FLAGS.bokantajEnabled())) {
      return /(?:^|\/)discover(?:\.html)?$/i.test(window.location.pathname || '') ? true : hardNavigate('discover.html');
    }
    const postId = notificationPostId(payload.postId || payload.id);
    if (onBokantajFeed() && postId) {
      const revealed = await revealBokantajWhenReady(postId);
      return Boolean(revealed && revealed.ok);
    }
    const target = postId ? `feed.html?post=${encodeURIComponent(postId)}` : 'feed.html';
    return hardNavigate(target);
  });
  register('messages', (payload = {}) => {
    if (knownLoggedOut()) return openLoginPrompt();
    const contactId = payload.contactId || payload.id || payload.memberId;
    const messaging = window.LYANN_MESSAGING;
      if (messaging) {
      if (contactId) return messaging.openConversation({ ...payload, contactId });
      return messaging.openList({ scrollTop: !!payload.fromTab });
    }
    const params = new URLSearchParams({ action: 'messages' });
    if (contactId) params.set('contact', contactId);
    if (payload.name) params.set('name', payload.name);
    return hardNavigate(`discover.html?${params.toString()}`);
  });
  register('publish', (payload = {}) => {
    prepareForegroundSurface();
    if (typeof window.openLyannWizard === 'function') return window.openLyannWizard(payload.query);
    if (typeof window.openNeedWizard === 'function') return window.openNeedWizard();
    return hardNavigate('discover.html?action=publish');
  });
  register('mission', (payload = {}) => {
    const requestId = payload.requestId || payload.id;
    if (requestId && typeof window.openLyannDetailModal === 'function') {
      window.openLyannDetailModal(requestId, payload.initialData || null);
      return true;
    }
    return false;
  });
  register('profile', () => {
    prepareForegroundSurface();
    if (knownLoggedOut()) return openLoginPrompt();
    if (typeof window.openPublicProfileModal === 'function') {
      syncShellTab('tab-profile');
      window.openPublicProfileModal();
      return true;
    }
    return openAccountSection('account');
  });
  register('account', () => openAccountSection('account'));
  register('activity', () => openAccountSection('activity'));
  register('favorites', () => openAccountSection('favorites'));
  register('finances', () => openAccountSection('finances'));
  register('settings', () => openAccountSection('settings'));
  register('pricing', () => hardNavigate('pricing.html'));
  register('payment', () => hardNavigate('payment-portal.html'));
  register('help', () => {
    prepareForegroundSurface();
    return hardNavigate('how-it-works.html');
  });
  register('legal', () => {
    prepareForegroundSurface();
    return hardNavigate('legal.html');
  });
  register('support', async (payload = {}) => {
    if (knownLoggedOut()) return openLoginPrompt();
    const client = window.LYANN_API_CLIENT || window.apiClient;
    const epoch = window.__lyannNavEpoch;
    const entityType = payload.entityType || payload.entity_type || (payload.quoteId ? 'quote' : 'request');
    const entityId = payload.entityId || payload.entity_id || (entityType === 'quote' ? payload.quoteId : entityType === 'request' ? payload.requestId : null);
    const supportLink = entityId && ['quote','request','mission','milestone','payment','dispute'].includes(entityType)
      ? {entityType, entityId} : null;
    let supportId = window.LYANN_SUPPORT_USER_ID || null;
    let conversationId = null;
    try {
      const opened = await client?.openSupportConversation?.();
      supportId = opened?.data?.supportUserId || opened?.supportUserId || await client?.getSupportUserId?.() || supportId;
      conversationId = opened?.data?.id || null;
    } catch (_) {
      supportId = await client?.getSupportUserId?.() || supportId;
    }
    if (epoch !== window.__lyannNavEpoch) return false;
    if (!supportId) {
      if (typeof window.showLyanToast === 'function') {
        window.showLyanToast('L’aide LYANN n’est pas encore disponible. Réessayez après la mise à jour serveur.', 'ℹ️');
      }
      return false;
    }
    if (conversationId && supportLink && client?.authorizedBackendJson) {
      supportLink.opening = client.authorizedBackendJson('/v1/me/support/touch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          conversation_id: conversationId,
          entity_type: supportLink.entityType,
          entity_id: supportLink.entityId
        })
      }).catch(() => {});
    }
    const messaging = window.LYANN_MESSAGING;
    if (messaging) {
      return messaging.openConversation({ contactId: supportId, name: 'Support LYANN', conversationId, supportLink });
    }
    const params = new URLSearchParams({ action: 'messages', contact: supportId, name: 'Support LYANN' });
    return hardNavigate(`discover.html?${params.toString()}`);
  });
  register('about', () => hardNavigate('about.html'));
  register('member', (payload = {}) => {
    const memberId = payload.memberId || payload.id || payload.entityId;
    if (memberId && typeof window.openPublicMemberProfile === 'function') {
      window.openPublicMemberProfile(memberId);
      return true;
    }
    return false;
  });

  const selectorRouteMap = [
    ['#tab-discover', 'discover'],
    ['#tab-lyanneurs', 'lyanneurs'],
    ['#tab-annonces', 'annonces'],
    ['#tab-explorer', 'explorer'],
    ['#tab-profile', 'profile'],
    ['#tab-messages, [data-lyann-messages], .open-chat-trigger', 'messages'],
    ['#btnHeaderSupport, [data-lyann-support]', 'support'],
    ['.nav-msg-btn:not(#btnHeaderNotif):not(#btnHeaderSupport), .btn-open-chat-direct, .btn-contact-member, .btn-help-lyann, a[href*="action=messages"], a[href*="action=openchat"]', 'messages'],
    ['[data-lyann-publish], .open-request-help-trigger, .btn-trigger-wizard-shortcut, .explorer-publish, #btnLaunchNeedWizard', 'publish'],
    ['.open-account-modal-trigger, .nav-profile-btn', 'account'],
    ['#btnDashboardAvatar', 'profile']
  ];

  const SEARCH_FIELDS = '#discoverQuery, #explorerSearchInput, #chatSearchInput, #dbSearchInput, #myMissionsSearch, #chatMissionPickerSearch, .lyann-share-search, .explorer-drawer-search, #sheetTradeSearch';

  function isSearchInput(input) {
    if (!input || input.tagName !== 'INPUT') return false;
    if (input.closest('#chatInputForm, #directPriceForm, #milestoneDevisForm, #proposeDateForm, #checkoutPaymentForm, #bookingForm, #leaveReviewForm, #createFlashForm, #completeProfileForm')) return false;
    return input.matches(SEARCH_FIELDS) || input.type === 'search' || input.getAttribute('enterkeyhint') === 'search' || !!input.closest('form[role="search"]');
  }

  function isSearchForm(form) {
    if (!form || form.tagName !== 'FORM') return false;
    if (form.closest('#chatInputForm') || form.id === 'chatInputForm') return false;
    return form.id === 'discoverSearchForm' || form.id === 'explorerSearchForm' || form.getAttribute('role') === 'search';
  }

  function nativeShell() {
    return window.Capacitor?.isNativePlatform?.() === true
      || document.body?.classList?.contains('is-native-app')
      || document.body?.classList?.contains('is-android-app')
      || document.documentElement?.classList?.contains('is-native-shell');
  }

  // Blur before any network wait. The searched text stays in the field.
  function releaseSearchFocus(input) {
    if (!input || !nativeShell()) return;
    try { input.blur(); } catch (_) {}
    document.body?.classList?.remove('keyboard-open');
    const keyboard = window.Capacitor?.Plugins?.Keyboard;
    if (keyboard && typeof keyboard.hide === 'function') keyboard.hide().catch(() => {});
  }

  function markSearchField(input) {
    if (!isSearchInput(input)) return;
    if (input.getAttribute('enterkeyhint') !== 'search') input.setAttribute('enterkeyhint', 'search');
    if (input.type === 'text' || input.type === '') input.type = 'search';
    if (!input.getAttribute('autocomplete')) input.setAttribute('autocomplete', 'off');
  }

  function armSearchFields(root) {
    const scope = root && root.querySelectorAll ? root : document;
    scope.querySelectorAll(SEARCH_FIELDS + ', form[role="search"] input, input[type="search"]').forEach(markSearchField);
  }

  function queueSearchSubmit(input) {
    const form = input.form;
    if (!form || !isSearchForm(form)) return;
    if (form.dataset.lyannSearchQueued === '1') return;
    form.dataset.lyannSearchQueued = '1';
    window.setTimeout(() => { delete form.dataset.lyannSearchQueued; }, 450);
    if (typeof form.requestSubmit === 'function') form.requestSubmit();
    else form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  }

  function installSearchKeyboard() {
    armSearchFields();
    document.addEventListener('focusin', (event) => { markSearchField(event.target); }, true);
    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.repeat) return;
      const input = event.target;
      if (!isSearchInput(input)) return;
      event.preventDefault();
      releaseSearchFocus(input);
      queueSearchSubmit(input);
    }, true);
    document.addEventListener('search', (event) => {
      const input = event.target;
      if (!isSearchInput(input)) return;
      releaseSearchFocus(input);
      queueSearchSubmit(input);
    }, true);
    document.addEventListener('submit', (event) => {
      const form = event.target;
      if (!isSearchForm(form)) return;
      const now = Date.now();
      const last = Number(form.dataset.lyannSearchAt || 0);
      if (now - last < 450) {
        event.preventDefault();
        event.stopImmediatePropagation();
        return;
      }
      form.dataset.lyannSearchAt = String(now);
      releaseSearchFocus(form.querySelector('input'));
    }, true);
  }

  const MAIN_TABS = new Set(['tab-discover', 'tab-lyanneurs', 'tab-annonces', 'tab-messages', 'tab-profile']);

  function pinDestinationToTop(name) {
    const rootStyle = document.documentElement?.style;
    const previous = rootStyle ? rootStyle.scrollBehavior : '';
    if (rootStyle) rootStyle.scrollBehavior = 'auto';
    const nodes = [];
    if (name === 'messages') {
      const list = document.getElementById('chatContactsList');
      if (list) nodes.push(list);
      document.querySelectorAll('#chatModal .chat-contacts-list').forEach((node) => nodes.push(node));
    } else if (name === 'profile') {
      document.querySelectorAll('#publicMemberProfileModal.is-profile-page, #publicMemberProfileModal .profile-modal-body, #publicMemberProfileModal .modal-card, #publicMemberProfileModal .modal-card-dashboard').forEach((node) => nodes.push(node));
    } else if (name === 'discover' || name === 'lyanneurs' || name === 'annonces' || name === 'explorer') {
      if (name === 'annonces' && document.body?.classList?.contains('explorer-annonces-map-view')) {
        if (rootStyle) rootStyle.scrollBehavior = previous;
        return;
      }
      nodes.push(document.scrollingElement, document.documentElement, document.body, document.getElementById('discover'), document.getElementById('explorer'), document.querySelector('main'));
    }
    nodes.forEach((node) => {
      if (!node) return;
      node.scrollTop = 0;
      if (typeof node.scrollTo === 'function') node.scrollTo(0, 0);
    });
    if (rootStyle) rootStyle.scrollBehavior = previous;
  }

  // A tab press owns the top of its destination. A later scroll-lock release
  // must not put the previous page position back under that tab.
  function armTabScrollReset(name) {
    window.__lyannTabScrollReset = { name, once: true, until: Date.now() + 160 };
    if (name === 'messages' && window.LYANN_MESSAGING?.resetInboxScroll) window.LYANN_MESSAGING.resetInboxScroll();
    if (name === 'profile') window.__lyannProfileKeepScroll = null;
    pinDestinationToTop(name);
    window.requestAnimationFrame(() => pinDestinationToTop(name));
    window.setTimeout(() => {
      const armed = window.__lyannTabScrollReset;
      if (armed && armed.once && Date.now() >= armed.until) armed.once = false;
    }, 160);
  }

  function extractPayload(element) {
    if (!element || typeof element.getAttribute !== 'function') return {};
    const requesterId = element.getAttribute('data-requester-id')
      || element.getAttribute('data-contact-id')
      || element.getAttribute('data-member-id')
      || element.getAttribute('data-user-id')
      || element.getAttribute('data-author-id')
      || undefined;
    const requestId = element.getAttribute('data-request-id')
      || element.getAttribute('data-id')
      || undefined;
    const contactId = requesterId || (element?.classList?.contains?.('btn-help-lyann') ? undefined : requestId);
    const name = element.getAttribute('data-contact-name')
      || element.getAttribute('data-requester-name')
      || element.getAttribute('data-member-name')
      || element.getAttribute('data-author-name')
      || undefined;
    const avatar = element.getAttribute('data-contact-avatar')
      || element.getAttribute('data-requester-avatar')
      || element.getAttribute('data-member-avatar')
      || element.getAttribute('data-author-avatar')
      || undefined;
    const title = element.getAttribute('data-title')
      || element.getAttribute('data-post-title')
      || undefined;
    const query = element.getAttribute('data-query') || document.getElementById('explorerSearchInput')?.value || undefined;
    const category = element.getAttribute('data-category') || undefined;

    const payload = { id: contactId || requestId, requestId, contactId, name, avatar, title, query, category };
    const entityType = element.getAttribute('data-entity-type');
    const entityId = element.getAttribute('data-entity-id');
    if (entityType) payload.entityType = entityType;
    if (entityId) payload.entityId = entityId;
    if (element.getAttribute('data-direct') === 'true' && contactId && !element.getAttribute('data-request-id')) {
      payload.direct = true;
      payload.requestId = undefined;
      payload.initialNeed = { direct: true };
    }
    if (element?.classList?.contains?.('btn-help-lyann') && requestId) {
      payload.initialNeed = { requestId, requesterId: contactId, title };
    }
    return payload;
  }

  function gateControl(event) {
    const entries = event.type === 'submit' ? protectedForms : protectedControls;
    for (const [selector, action] of entries) {
      const control = event.target?.closest?.(selector);
      if (!control) continue;
      if (!knownLoggedOut()) return;
      event.preventDefault(); event.stopImmediatePropagation();
      const context = { entityId: control.dataset.favoriteId || control.dataset.favId || control.dataset.targetId || (action === 'favorite' ? window.LYANN_ACTIVE_CHAT_CONTACT?.id : undefined),
        entityType: control.dataset.favoriteType || control.dataset.favType || control.dataset.targetType || (action === 'favorite' ? 'PROFILE' : undefined),
        controlId: control.id, contactId: window.LYANN_ACTIVE_CHAT_CONTACT?.id,
        requestId: window.LYANN_ACTIVE_CHAT_CONTACT?.requestId };
      Promise.resolve(requireAuthForInteraction(action, context)).then(allowed => {
        // Auth was still resolving when tapped. Only replay after a real session
        // resolves, never as an automatic consequence of subsequent sign-in.
        if (allowed) {
          if (event.type === 'submit') control.requestSubmit(); else control.click();
        }
      });
      return true;
    }
    return false;
  }

  function installCaptureNavigation() {
    if (captureNavigationInstalled) return;
    captureNavigationInstalled = true;
    document.addEventListener('touchend', gateControl, { capture: true, passive: false });
    document.addEventListener('submit', gateControl, true);

    document.addEventListener('click', (event) => {
      if (event.target?.closest?.('#closeLoginModalBtn, #closeOnboardingBtn')) clearIntent();
      if (gateControl(event)) return;
      const target = event.target;
      if (!target || typeof target.closest !== 'function') return;

      const explicit = target.closest('[data-lyann-route]');
      if (explicit) {
        const route = explicit.getAttribute('data-lyann-route');
        if (!route) return;
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation?.();
        const payload = extractPayload(explicit);
        go(route, payload);
        return;
      }

      for (const [selector, route] of selectorRouteMap) {
        const trigger = target.closest(selector);
        if (!trigger) continue;
        event.preventDefault();
        event.stopPropagation();
        event.stopImmediatePropagation?.();
        const payload = extractPayload(trigger);
        if (trigger.id && MAIN_TABS.has(trigger.id)) payload.fromTab = true;
        go(route, payload);
        return;
      }
    }, true);
  }

  function routeFromLocation() {
    const params = new URLSearchParams(window.location.search);
    const action = params.get('action');
    const postId = params.get('post');
    if (!action && postId) {
      go('bokantaj', { postId, scopeSource: 'notification' });
      return;
    }
    if (action === 'messages' || action === 'openchat') {
      const contactId = params.get('contact') || params.get('member') || params.get('chat');
      go('messages', { contactId, name: params.get('name') || undefined });
    } else if (action === 'member') {
      const memberId = params.get('id') || params.get('profile') || params.get('user');
      if (memberId) go('member', { memberId });
    } else if (action === 'publish') {
      go('publish');
    } else if (['account', 'activity', 'favorites', 'finances', 'settings', 'profile', 'support'].includes(action)) {
      go(action);
    }
  }

  window.addEventListener('lyann:auth-state', event => {
    if (!event.detail?.authenticated) return;
    setTimeout(() => {
      if (!document.querySelector('#loginForm button[type=submit]')?.disabled) resumeAuthIntent().catch(console.error);
    }, 0);
  });
  window.LYANN_ROUTER = api;
  window.navigateLyann = (route, payload) => api.go(route, payload);

  // Install public click ownership immediately. Waiting for DOMContentLoaded here
  // leaves a race window in Capacitor where dynamically-rendered controls can be tapped
  // before the router owns navigation.
  installSearchKeyboard();
  installCaptureNavigation();

  const prefetchMainPages = () => {
    const native = window.Capacitor?.isNativePlatform?.() === true
      || document.body.classList.contains('is-native-app');
    if (native) return;
    const here = (window.location.pathname.split('/').pop() || 'discover.html').toLowerCase();
    ['discover.html', 'bienvenue.html', 'feed.html', 'results.html', 'how-it-works.html'].forEach((page) => {
      if (page === here || (here === '' && page === 'discover.html')) return;
      const link = document.createElement('link');
      link.rel = 'prefetch';
      link.as = 'document';
      link.href = page;
      document.head.appendChild(link);
    });
  };
  if ('requestIdleCallback' in window) window.requestIdleCallback(prefetchMainPages, { timeout: 2500 });
  else window.setTimeout(prefetchMainPages, 1200);

  async function bootLocationRoute() {
    await window.LYANN_AUTH_STATE?.ready?.();
    await new Promise(resolve => setTimeout(resolve, 0)); // all feature DOM-ready callbacks must be installed
    if (readIntent() && !knownLoggedOut()) resumeAuthIntent();
    else routeFromLocation();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bootLocationRoute, { once: true });
  else bootLocationRoute();
})();
