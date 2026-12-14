console.log("⚡ [BOOT 01] script.js loaded");
if (typeof window.__lyannBoot === 'function') window.__lyannBoot('scripts');
function lyannLegalPageName(path) {
    const name = String(path || '').split('/').pop().split('?')[0].split('#')[0].toLowerCase();
    return name === 'legal.html' || name === 'confidentialite.html';
}
window.lyannRememberLegalOrigin = function () {
    if (lyannLegalPageName(window.location.pathname)) return;
    try {
        sessionStorage.setItem('lyann_legal_origin', window.location.pathname + window.location.search + window.location.hash);
    } catch (_) {}
};
window.lyannLegalOrigin = function () {
    try {
        const stored = sessionStorage.getItem('lyann_legal_origin') || '';
        if (stored && !lyannLegalPageName(stored)) return stored;
    } catch (_) {}
    return 'results.html?mode=annonces';
};
window.lyannExitLegalPages = function () {
    const target = window.lyannLegalOrigin();
    try { sessionStorage.removeItem('lyann_legal_origin'); } catch (_) {}
    window.location.assign(target);
};
window.lyannStepBackFromLegal = function () {
    const page = (window.location.pathname.split('/').pop() || '').toLowerCase();
    if (page === 'legal.html' && window.location.hash) {
        history.replaceState(null, '', window.location.pathname + window.location.search);
        window.dispatchEvent(new HashChangeEvent('hashchange'));
        return;
    }
    if (page === 'confidentialite.html') {
        window.location.assign('legal.html');
        return;
    }
    window.lyannExitLegalPages();
};
document.addEventListener('click', (event) => {
    const node = event.target && event.target.closest ? event.target.closest('a[href], [onclick]') : null;
    if (!node || node.hasAttribute('data-legal-back')) return;
    const raw = `${node.getAttribute('href') || ''} ${node.getAttribute('onclick') || ''}`;
    if (!/legal\.html|confidentialite\.html/.test(raw)) return;
    window.lyannRememberLegalOrigin();
}, true);
document.addEventListener('click', (event) => {
    const back = event.target.closest('[data-legal-back]');
    if (!back) return;
    event.preventDefault();
    event.stopPropagation();
    if (back.hasAttribute('data-legal-exit')) {
        window.lyannExitLegalPages();
        return;
    }
    const page = (window.location.pathname.split('/').pop() || '').toLowerCase();
    if (page === 'confidentialite.html') {
        window.location.assign('legal.html');
        return;
    }
    if (page === 'legal.html' && window.location.hash) {
        history.replaceState(null, '', window.location.pathname + window.location.search);
        window.dispatchEvent(new HashChangeEvent('hashchange'));
        return;
    }
    window.lyannExitLegalPages();
}, true);
function isLegacyHomePath(path) {
    const value = String(path || '');
    return value === '/' || value === '' || /(?:^|\/)index(?:\.html)?$/.test(value);
}
(function installLyannPageTransitions() {
    if (window.__lyannPageTransitions) return;
    window.__lyannPageTransitions = true;
    document.querySelectorAll('.nav-search-icon-link, .nav-msg-btn').forEach((el) => {
        if (!el.getAttribute('aria-label') && el.getAttribute('title')) {
            el.setAttribute('aria-label', el.getAttribute('title'));
        }
    });
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // pageswap exists only where the browser cross-fades full document changes itself.
    // Same-document view transitions (older iOS) must keep this short leave fade.
    const nativeDocumentChange = 'onpageswap' in window;
    if (reduce || nativeDocumentChange) return;
    document.addEventListener('click', (event) => {
        if (event.defaultPrevented || event.button !== 0) return;
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        const link = event.target && event.target.closest ? event.target.closest('a[href]') : null;
        if (!link || link.hasAttribute('download') || link.hasAttribute('data-legal-back')) return;
        const target = link.getAttribute('target');
        if (target && target !== '_self') return;
        let url;
        try { url = new URL(link.href, window.location.href); } catch (e) { return; }
        if (url.origin !== window.location.origin) return;
        if (url.pathname === window.location.pathname && url.search === window.location.search) return;
        event.preventDefault();
        document.documentElement.classList.add('lyann-page-leave');
        window.setTimeout(() => { window.location.href = url.href; }, 160);
    }, true);
})();
// The server closes the professional space outside Staging, before any authentication: 403 « Staging » when closed,
// 401 when open. Its links stay hidden (style.css) until the server has said it is open.
(function initProSpaceAvailability() {
    const root = document.documentElement;
    const origin = typeof getLyannBackendOrigin === 'function' ? getLyannBackendOrigin() : (window.LYANN_BACKEND_ORIGIN || '');
    const cacheKey = 'lyann_pro_space:' + origin;
    const apply = (value) => {
        root.dataset.proSpace = value;
        window.LYANN_PRO_SPACE_AVAILABLE = value === 'available';
    };
    window.LYANN_PRO_SPACE_AVAILABLE = false;
    let cached = null;
    try { cached = sessionStorage.getItem(cacheKey); } catch (_) {}
    if (cached === 'available' || cached === 'unavailable') return apply(cached);
    fetch(origin + '/v1/business/me', { credentials: 'omit', cache: 'no-store' })
        .then(async (res) => {
            if (res.status === 401) return 'available';
            if (res.status !== 403) return null;
            const body = await res.json().catch(() => ({}));
            return /Staging/.test(String(body.error || '')) ? 'unavailable' : null;
        })
        .then((value) => {
            if (!value) return;
            apply(value);
            try { sessionStorage.setItem(cacheKey, value); } catch (_) {}
        })
        .catch(() => {});
})();
console.log("[AUTH_REAL] app boot");
window.__LYANN_AUTH_REAL__ = window.__LYANN_AUTH_REAL__ || {
    hasSession: false,
    userId: null,
    lastAuthEvent: 'APP_BOOT',
    loginScreenMounted: false,
    appHomeMounted: false
};

// Runtime tracing retired after architecture stabilization.
function logLyannTrace() {}

const LYANN_EN_MONTHS_FR = {
    january: 'janvier', february: 'février', march: 'mars', april: 'avril', may: 'mai', june: 'juin',
    july: 'juillet', august: 'août', september: 'septembre', october: 'octobre', november: 'novembre', december: 'décembre'
};
function formatMemberSinceFr(value) {
    return String(value || '').replace(/[A-Za-z]+/g, (word) => LYANN_EN_MONTHS_FR[word.toLowerCase()] || word);
}
window.formatMemberSinceFr = formatMemberSinceFr;

// The window opened last stays in front of the one it was opened from.
(function installLyannWindowStack() {
    let z = 120000;
    function shown(el) {
        if (!el) return false;
        if (el.classList.contains('active')) return true;
        const display = el.style.display;
        return display === 'flex' || display === 'block';
    }
    function raise(el) {
        if (!el || !el.classList || !el.classList.contains('modal-overlay')) return;
        if (!shown(el)) return;
        z += 2;
        el.style.setProperty('z-index', String(z), 'important');
    }
    window.lyannRaiseWindow = raise;
    const observer = new MutationObserver((mutations) => {
        mutations.forEach((mutation) => {
            if (mutation.type === 'childList') {
                mutation.addedNodes.forEach((node) => {
                    if (!node || node.nodeType !== 1) return;
                    if (node.classList?.contains('modal-overlay')) watch(node);
                    node.querySelectorAll?.('.modal-overlay').forEach(watch);
                });
                return;
            }
            const el = mutation.target;
            if (!el?.classList?.contains('modal-overlay')) return;
            if (shown(el)) {
                if (el.dataset.lyannWindowOpen !== '1') {
                    el.dataset.lyannWindowOpen = '1';
                    raise(el);
                }
            } else {
                delete el.dataset.lyannWindowOpen;
            }
        });
    });
    function watch(el) {
        if (!el || el.dataset.lyannWindowWatch === '1') return;
        el.dataset.lyannWindowWatch = '1';
        observer.observe(el, { attributes: true, attributeFilter: ['class', 'style'] });
        if (shown(el)) {
            el.dataset.lyannWindowOpen = '1';
            raise(el);
        }
    }
    function boot() {
        document.querySelectorAll('.modal-overlay').forEach(watch);
        observer.observe(document.body, { childList: true });
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
    else boot();
})();

// === CAPACITOR MOBILE DETECTOR & DYNAMIC BRIDGE INJECTION ===
(function() {
    const isCapacitorOrigin = window.location.origin.includes('capacitor://') ||
                              window.location.origin.includes('http://localhost') ||
                              window.location.href.startsWith('file://');
    function bootNativeShell() {
        if (window.__lyannNativeBooted) return;
        window.__lyannNativeBooted = true;
        if (typeof initializeNativeFeatures === 'function') initializeNativeFeatures();
        if (typeof injectMobileInterface === 'function') injectMobileInterface();
        if (typeof window.ensureDeterministicAppHeader === 'function') window.ensureDeterministicAppHeader();
    }
    if (!isCapacitorOrigin) return;
    if (window.Capacitor) {
        bootNativeShell();
        return;
    }
    const script = document.createElement('script');
    script.src = 'capacitor.js';
    script.onload = bootNativeShell;
    document.head.appendChild(script);
})();

let lyannActiveOverlayCount = 0;

window.lockBodyScroll = function() {
    lyannActiveOverlayCount++;
    document.body.classList.add('modal-open');
    document.body.style.overflow = 'hidden';
};

window.unlockBodyScroll = function() {
    lyannActiveOverlayCount = Math.max(0, lyannActiveOverlayCount - 1);
    const activeModals = document.querySelectorAll('.modal-overlay.active, .mobile-menu-overlay.active, #mobileHamburgerDrawerOverlay.active, .mobile-bottom-sheet.active');
    if (activeModals.length === 0 || lyannActiveOverlayCount === 0) {
        lyannActiveOverlayCount = 0;
        document.body.classList.remove('modal-open');
        document.body.style.overflow = '';
    }
};

function isNativePlatform() {
    if (typeof window === 'undefined') return false;
    let result = false;
    if (window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform()) {
        result = true;
    } else if (window.Capacitor && typeof window.Capacitor.getPlatform === 'function') {
        const p = window.Capacitor.getPlatform();
        if (p === 'ios' || p === 'android') result = true;
    } else if (window.location && window.location.origin && (
        window.location.origin.includes('capacitor://') || 
        window.location.href.startsWith('capacitor://') ||
        (window.location.origin.includes('http://localhost') && window.navigator && window.navigator.userAgent && window.navigator.userAgent.includes('Capacitor'))
    )) {
        result = true;
    } else if (window.webkit && window.webkit.messageHandlers && (window.webkit.messageHandlers.bridge || window.webkit.messageHandlers.capacitor)) {
        result = true;
    }
    logLyannTrace("isNativePlatform", { result: result, href: window.location.href, capacitorPresent: !!window.Capacitor });
    return result;
}
window.isNativePlatform = isNativePlatform;

function bindHeroStoryMedia() {
    const video = document.querySelector('.hero-story-video');
    if (!video) return;
    const figure = video.closest('.hero-story');
    const still = figure && figure.querySelector('.hero-story-still');
    const native = typeof isNativePlatform === 'function' && isNativePlatform();
    const src = native
        ? (video.getAttribute('data-src-native') || 'lyann-home-story-square.mp4')
        : (video.getAttribute('data-src-web') || 'lyann-home-story.mp4');
    const poster = native
        ? (video.getAttribute('data-poster-native') || 'lyann-home-story-square.jpg')
        : (video.getAttribute('data-poster-web') || 'lyann-home-story.jpg');
    if (figure) figure.classList.toggle('hero-story--square', native);
    if (poster && video.getAttribute('poster') !== poster) video.setAttribute('poster', poster);
    if (still) {
        const stillSrc = native
            ? (still.getAttribute('data-src-native') || poster)
            : (still.getAttribute('data-src-web') || poster);
        if (still.getAttribute('src') !== stillSrc) still.setAttribute('src', stillSrc);
        if (native) {
            still.width = 720;
            still.height = 720;
        }
    }
    let source = video.querySelector('source');
    const current = source && source.getAttribute('src');
    if (current === src) {
        playHeroStoryVideo(video);
        return;
    }
    if (!source) {
        source = document.createElement('source');
        source.type = 'video/mp4';
        video.appendChild(source);
    }
    source.setAttribute('src', src);
    video.load();
    playHeroStoryVideo(video);
}
function playHeroStoryVideo(video) {
    video = video || document.querySelector('.hero-story-video');
    if (!video) return;
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    video.muted = true;
    video.defaultMuted = true;
    video.playsInline = true;
    video.autoplay = true;
    video.loop = true;
    video.controls = false;
    video.setAttribute('muted', '');
    video.setAttribute('playsinline', '');
    video.setAttribute('webkit-playsinline', '');
    video.setAttribute('preload', 'auto');
    video.removeAttribute('controls');
    const tryPlay = () => {
        if (!video.paused && !video.ended) return;
        const pending = video.play();
        if (pending && typeof pending.catch === 'function') pending.catch(() => {});
    };
    tryPlay();
    if (video.dataset.playRetry === '1') return;
    video.dataset.playRetry = '1';
    video.addEventListener('loadeddata', tryPlay);
    video.addEventListener('canplay', tryPlay);
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') tryPlay();
    });
    let tries = 0;
    const timer = setInterval(() => {
        tries += 1;
        tryPlay();
        if (tries >= 12 || (!video.paused && video.readyState >= 2)) clearInterval(timer);
    }, 300);
}
window.playHeroStoryVideo = playHeroStoryVideo;
window.bindHeroStoryMedia = bindHeroStoryMedia;
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindHeroStoryMedia);
} else {
    bindHeroStoryMedia();
}

    window.isExplicitDemoMode = function() {
        if (typeof window === 'undefined' || !window.location) return false;
        const host = window.location.hostname;
        
        // HARD PRODUCTION LOCK: Never allow demo mode on production domains
        if (host === 'lyann.app' || host === 'www.lyann.app' || host === 'admin.lyann.app' || host.endsWith('.lyann.app')) {
            return false;
        }
        
        // Require explicit demo mode flag
        if (typeof window.LYANN_DEMO_MODE !== 'undefined' && window.LYANN_DEMO_MODE === true) return true;
        if (window.location.search && window.location.search.includes('demo=true')) return true;
        return false;
    };

    // Production source of truth: members come from Supabase repositories.
    // Static personas were removed to prevent stale/fake profiles from becoming a competing data source.
    // Production source of truth: members come from Supabase repositories.
    // Static personas were removed to prevent stale/fake profiles from becoming a competing data source.
    // Production source of truth: members come from Supabase repositories.
    // Static personas were removed to prevent stale/fake profiles from becoming a competing data source.
    const LYANN_MEMBERS = [];
    window.LYANN_MEMBERS = LYANN_MEMBERS;

function syncDrawerNavigation(overlay) {
    if (!overlay) return;
    const path = (window.location.pathname || '').split('/').pop() || 'index.html';
    const mode = new URLSearchParams(window.location.search).get('mode') || '';
    const onResults = path === 'results.html' || path === 'results';
    const current = onResults
        ? (mode === 'annonces' ? 'annonces' : 'lyanneurs')
        : ((path === 'discover.html' || path === 'discover') ? 'discover' : '');
    overlay.querySelectorAll('[data-drawer-nav]').forEach((link) => {
        const on = link.getAttribute('data-drawer-nav') === current;
        link.classList.toggle('active', on);
        if (on) link.setAttribute('aria-current', 'page');
        else link.removeAttribute('aria-current');
    });
}

window.LYANN_ASSIST_PHONE = '+33756866976';
window.LYANN_ASSIST_PHONE_DISPLAY = '07 56 86 69 76';

window.lyannAssistMarkup = function () {
    const tel = window.LYANN_ASSIST_PHONE;
    const shown = window.LYANN_ASSIST_PHONE_DISPLAY;
    return '<aside class="lyann-assist">'
        + '<div class="lyann-assist-copy"><span class="lyann-assist-mark" aria-hidden="true"><i class="ph ph-headset"></i></span>'
        + '<div><strong>Besoin d\'aide ?</strong><p>Notre équipe est à votre écoute.</p>'
        + '<p class="lyann-assist-number">' + shown + '</p></div></div>'
        + '<a class="lyann-assist-call" href="tel:' + tel + '"><i class="ph ph-phone" aria-hidden="true"></i> Appeler LYANN</a>'
        + '<a class="lyann-assist-write" href="mailto:contact@lyann.app">Nous écrire</a>'
        + '<button type="button" class="lyann-assist-copy-btn" data-lyann-assist-copy>Copier le numéro</button>'
        + '</aside>';
};

window.mountLyannAssist = function () {
    document.querySelectorAll('[data-lyann-assist]').forEach((host) => {
        if (host.dataset.mounted === '1') return;
        host.dataset.mounted = '1';
        host.innerHTML = window.lyannAssistMarkup();
    });
};
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => window.mountLyannAssist());
else window.mountLyannAssist();

document.addEventListener('click', (event) => {
    const copy = event.target.closest('[data-lyann-assist-copy]');
    if (!copy) return;
    const number = window.LYANN_ASSIST_PHONE_DISPLAY || '';
    const done = () => { copy.textContent = 'Numéro copié'; };
    if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(number).then(done).catch(done);
    } else {
        done();
    }
});

function ensureMobileHamburgerDrawer() {
    let overlay = document.getElementById('mobileHamburgerDrawerOverlay');
    if (!overlay) {
        overlay = document.createElement('div');
        overlay.className = 'hamburger-drawer-overlay';
        overlay.id = 'mobileHamburgerDrawerOverlay';
        overlay.innerHTML = `
            <div class="hamburger-drawer-card" id="mobileHamburgerDrawer">
                
                <div class="drawer-profile-header logged-out-only drawer-guest-header">
                    <span class="drawer-guest-title">Menu</span>
                    <button class="drawer-close-btn" type="button" aria-label="Fermer le menu"><i class="ph ph-x"></i></button>
                </div>
                <div class="drawer-profile-header logged-in-only">
                    <a href="#" class="drawer-profile-link" data-lyann-route="profile">
                        <img src="data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%20100%20100%22%20width%3D%22100%22%20height%3D%22100%22%3E%3Ccircle%20cx%3D%2250%22%20cy%3D%2250%22%20r%3D%2250%22%20fill%3D%22%23FAF7F2%22%2F%3E%3Ccircle%20cx%3D%2250%22%20cy%3D%2250%22%20r%3D%2248%22%20fill%3D%22%23EBF2ED%22%20stroke%3D%22rgba(74%2C124%2C89%2C0.25)%22%20stroke-width%3D%222%22%2F%3E%3Ccircle%20cx%3D%2250%22%20cy%3D%2238%22%20r%3D%2216%22%20fill%3D%22%234A7C59%22%2F%3E%3Cpath%20d%3D%22M%2022%2084%20C%2022%2066%2C%2034%2058%2C%2050%2058%20C%2066%2058%2C%2078%2066%2C%2078%2084%20Z%22%20fill%3D%22%234A7C59%22%2F%3E%3C%2Fsvg%3E" alt="Profil Utilisateur" class="drawer-avatar" id="drawerUserAvatar" onerror="window.handleAvatarError(this)">
                        <div class="drawer-user-info">
                            <span class="drawer-user-name" id="drawerUserName">Mon Compte</span>
                            <span class="drawer-user-badge" id="drawerUserBadge"></span>
                            <span class="drawer-view-profile">Voir mon profil <i class="ph ph-arrow-right"></i></span>
                        </div>
                    </a>
                    <button class="drawer-close-btn" id="closeMobileDrawerBtn" aria-label="Fermer le menu"><i class="ph ph-x"></i></button>
                </div>

                <div class="drawer-body">

                    <nav class="drawer-primary-nav" aria-label="Navigation principale">
                        <a href="discover.html" class="drawer-direct-link" data-lyann-route="discover" data-drawer-nav="discover">
                            <span class="drawer-accordion-label">
                                <i class="ph ph-house" aria-hidden="true"></i>
                                <span>Découvrir</span>
                            </span>
                            <i class="ph ph-caret-right drawer-chevron" aria-hidden="true"></i>
                        </a>
                        <a href="results.html?mode=lyanneurs" class="drawer-direct-link" data-lyann-route="lyanneurs" data-drawer-nav="lyanneurs">
                            <span class="drawer-accordion-label">
                                <i class="ph ph-users-three" aria-hidden="true"></i>
                                <span>Lyanneurs</span>
                            </span>
                            <i class="ph ph-caret-right drawer-chevron" aria-hidden="true"></i>
                        </a>
                        <a href="results.html?mode=annonces" class="drawer-direct-link" data-lyann-route="annonces" data-drawer-nav="annonces">
                            <span class="drawer-accordion-label">
                                <i class="ph ph-list" aria-hidden="true"></i>
                                <span>Annonces</span>
                            </span>
                            <i class="ph ph-caret-right drawer-chevron" aria-hidden="true"></i>
                        </a>
                        <a href="#" class="drawer-direct-link" data-lyann-route="messages" data-drawer-nav="messages">
                            <span class="drawer-accordion-label">
                                <i class="ph ph-chat-circle-dots" aria-hidden="true"></i>
                                <span>Messages</span>
                            </span>
                            <i class="ph ph-caret-right drawer-chevron" aria-hidden="true"></i>
                        </a>
                        <a href="#" class="drawer-direct-link" data-lyann-route="profile" data-drawer-nav="profil">
                            <span class="drawer-accordion-label">
                                <i class="ph ph-user-circle" aria-hidden="true"></i>
                                <span>Profil</span>
                            </span>
                            <i class="ph ph-caret-right drawer-chevron" aria-hidden="true"></i>
                        </a>
                    </nav>

                    <div class="drawer-menu-group drawer-publish-group">
                        <a href="#" class="drawer-direct-link drawer-publish-link" data-lyann-route="publish">
                            <span class="drawer-accordion-label">
                                <i class="ph ph-plus-circle"></i>
                                <span>Publier un besoin</span>
                            </span>
                            <i class="ph ph-caret-right drawer-chevron"></i>
                        </a>
                    </div>

                    <p class="drawer-section-label">Mon espace</p>
                    <div class="drawer-menu-group logged-in-only">
                        <a href="#" class="drawer-direct-link" data-lyann-route="account" aria-label="Ouvrir Mon compte">
                            <span class="drawer-accordion-label">
                                <i class="ph ph-user-circle"></i>
                                <span>Mon compte</span>
                            </span>
                            <i class="ph ph-caret-right drawer-chevron"></i>
                        </a>
                    </div>
                    <div class="drawer-menu-group logged-in-only">
                        <a href="#" class="drawer-direct-link" data-lyann-route="activity" aria-label="Ouvrir Mon activité">
                            <span class="drawer-accordion-label">
                                <i class="ph ph-clock-counter-clockwise"></i>
                                <span>Mon activité</span>
                            </span>
                            <i class="ph ph-caret-right drawer-chevron"></i>
                        </a>
                    </div>
                    <div class="drawer-menu-group logged-in-only">
                        <a href="#" class="drawer-direct-link" data-lyann-route="finances" aria-label="Ouvrir Mes finances">
                            <span class="drawer-accordion-label">
                                <i class="ph ph-wallet"></i>
                                <span>Mes finances</span>
                            </span>
                            <i class="ph ph-caret-right drawer-chevron"></i>
                        </a>
                    </div>
                    <div class="drawer-menu-group logged-in-only">
                        <a href="#" class="drawer-direct-link" data-lyann-route="favorites">
                            <span class="drawer-accordion-label">
                                <i class="ph ph-bookmark-simple"></i>
                                <span>Mes favoris</span>
                            </span>
                            <i class="ph ph-caret-right drawer-chevron"></i>
                        </a>
                    </div>
                    <div class="drawer-menu-group logged-in-only">
                        <a href="#" class="drawer-direct-link" data-lyann-route="settings">
                            <span class="drawer-accordion-label">
                                <i class="ph ph-gear"></i>
                                <span>Mes paramètres</span>
                            </span>
                            <i class="ph ph-caret-right drawer-chevron"></i>
                        </a>
                    </div>

                    <p class="drawer-section-label">Informations et assistance</p>
                    <div class="drawer-menu-group">
                        <a href="#" class="drawer-direct-link" data-lyann-route="help">
                            <span class="drawer-accordion-label">
                                <i class="ph ph-book-open"></i>
                                <span>Comment ça marche ?</span>
                            </span>
                            <i class="ph ph-caret-right drawer-chevron"></i>
                        </a>
                    </div>
                    <div class="drawer-menu-group">
                        <a href="#" class="drawer-direct-link" data-lyann-route="support">
                            <span class="drawer-accordion-label">
                                <i class="ph ph-headset"></i>
                                <span>Besoin d'aide ?</span>
                            </span>
                            <i class="ph ph-caret-right drawer-chevron"></i>
                        </a>
                    </div>
                    <div class="drawer-menu-group">
                        <a href="legal.html" class="drawer-direct-link" data-lyann-route="legal">
                            <span class="drawer-accordion-label">
                                <i class="ph ph-scales"></i>
                                <span>Conditions et confidentialité</span>
                            </span>
                            <i class="ph ph-caret-right drawer-chevron"></i>
                        </a>
                    </div>
                    <div class="drawer-menu-group">
                        <a href="pricing.html" class="drawer-direct-link" data-lyann-route="pricing">
                            <span class="drawer-accordion-label">
                                <i class="ph ph-tag"></i>
                                <span>Tarifs</span>
                            </span>
                            <i class="ph ph-caret-right drawer-chevron"></i>
                        </a>
                    </div>
                    <div class="drawer-menu-group">
                        <a href="#" class="drawer-direct-link" data-lyann-route="about">
                            <span class="drawer-accordion-label">
                                <i class="ph ph-info"></i>
                                <span>À propos de LYANN</span>
                            </span>
                            <i class="ph ph-caret-right drawer-chevron"></i>
                        </a>
                    </div>

                </div>

                <!-- PIED DE PAGE DRAWER -->
                <div class="drawer-footer logged-in-only">
                    <button class="drawer-logout-btn btn-logout-trigger" id="drawerLogoutBtn">
                        <i class="ph ph-sign-out"></i>
                        <span>Se déconnecter</span>
                    </button>
                </div>
                <div class="drawer-footer logged-out-only" style="display: flex; flex-direction: column; gap: 8px;">
                    <button class="btn btn-primary open-login-trigger" style="width: 100%; justify-content: center;">
                        <i class="ph ph-sign-in"></i> Se connecter
                    </button>
                    <button class="btn btn-outline open-signup-trigger" style="width: 100%; justify-content: center;">
                        S'inscrire
                    </button>
                </div>

            </div>
        `;
        document.body.appendChild(overlay);
    }
    initDrawerEvents(overlay);
    syncDrawerNavigation(overlay);
}

window.openLyannHamburgerDrawer = function() {
    if (typeof window.closeLoginModal === 'function') {
        window.closeLoginModal();
    }
    // Remove static legacy mobileMenu overlay if present to prevent dual-drawer conflicts
    const legacyMenu = document.getElementById('mobileMenu');
    if (legacyMenu && legacyMenu.parentNode) {
        legacyMenu.remove();
    }

    if (typeof ensureMobileHamburgerDrawer === 'function') {
        ensureMobileHamburgerDrawer();
    }

    const overlay = document.getElementById('mobileHamburgerDrawerOverlay');
    if (typeof window.syncDrawerAuthState === 'function') {
        const logged = document.body.classList.contains('user-is-logged-in')
            || window.LYANN_AUTH_STATE?.isAuthenticated?.() === true;
        window.syncDrawerAuthState(logged, logged ? (window.LYANN_CURRENT_USER_PROFILE || null) : null);
    }
    if (overlay) {
        // Always re-parent to <body> so messaging (z 9000) cannot cover the drawer.
        if (overlay.parentElement !== document.body) document.body.appendChild(overlay);
        else document.body.appendChild(overlay);
        overlay.style.setProperty('z-index', '2147483000', 'important');
        const card = overlay.querySelector('.hamburger-drawer-card') || document.getElementById('mobileHamburgerDrawer');
        if (card) card.style.setProperty('z-index', '2147483001', 'important');
        overlay.classList.add('active');
        document.body.classList.add('drawer-open');
        document.body.style.overflow = 'hidden';
    }
};

window.closeLyannHamburgerDrawer = function() {
    document.querySelectorAll('.mobile-menu-overlay, #mobileHamburgerDrawerOverlay, .hamburger-drawer-overlay').forEach(menu => {
        menu.classList.remove('active');
    });
    document.body.classList.remove('drawer-open', 'modal-open', 'sheet-open');
    document.body.style.overflow = '';
    document.body.style.touchAction = '';
};

// Master Hamburger Drawer & Global Header Click Delegator
document.addEventListener('click', (e) => {
    // 1. Open Drawer Button
    const openBtn = e.target.closest('.mobile-menu-btn, #openMobileDrawerBtn, .open-drawer-trigger, .hamburger-menu-btn, #btnHeaderHamburger');
    if (openBtn) {
        console.log("⚡ [BOOT 08] hamburger listener attached/triggered");
        e.preventDefault();
        e.stopPropagation();
        window.openLyannHamburgerDrawer();
        return;
    }

    // 2. Close Drawer Button or Backdrop
    const closeBtn = e.target.closest('.mobile-menu-close, #closeMobileDrawerBtn, .drawer-close-btn');
    const overlayBackdrop = (e.target.classList.contains('mobile-menu-overlay') || e.target.classList.contains('hamburger-drawer-overlay') || e.target.id === 'mobileHamburgerDrawerOverlay') ? e.target : null;
    if (closeBtn || overlayBackdrop) {
        e.preventDefault();
        e.stopPropagation();
        window.closeLyannHamburgerDrawer();
        return;
    }

    // 3. Global Login Triggers (Navbar, Drawer, Footer, Body)
    const loginTrigger = e.target.closest('.open-login-trigger, a[href="#login"], .open-login-modal');
    if (loginTrigger) {
        console.log("⚡ [BOOT 09] login listener attached/triggered");
        e.preventDefault();
        e.stopPropagation();
        window.closeLyannHamburgerDrawer();
        if (typeof window.openLoginModal === 'function') {
            window.openLoginModal();
        } else if (typeof window.openLogin === 'function') {
            window.openLogin();
        } else {
            const lm = document.getElementById('loginModal');
            if (lm) {
                lm.classList.add('active');
                document.body.style.overflow = 'hidden';
            }
        }
        return;
    }

    // 4. Global Signup Triggers
    const signupTrigger = e.target.closest('.open-signup-trigger');
    if (signupTrigger) {
        e.preventDefault();
        e.stopPropagation();
        window.closeLyannHamburgerDrawer();
        if (typeof window.openOnboarding === 'function') {
            window.openOnboarding();
        } else if (typeof window.setAuthModalMode === 'function') {
            window.setAuthModalMode('signup');
        } else {
            const signupModal = document.getElementById('onboardingModal') || document.getElementById('loginModal');
            const loginModalEl = document.getElementById('loginModal');
            if (loginModalEl) loginModalEl.classList.remove('active');
            if (signupModal) {
                signupModal.classList.add('active');
                document.body.style.overflow = 'hidden';
            }
        }
        return;
    }

    // 5. Link or Button click inside Mobile Hamburger Drawer
    const drawerLink = e.target.closest('.mobile-menu-overlay a, #mobileHamburgerDrawerOverlay a, .mobile-nav-list a, .mobile-menu-docked-footer button, .drawer-logout-btn, .btn-logout-trigger');
    if (drawerLink) {
        const href = drawerLink.getAttribute('href');

        // Always close the drawer overlay immediately on link/button click
        window.closeLyannHamburgerDrawer();

        if (drawerLink.classList.contains('btn-logout-trigger') || drawerLink.classList.contains('drawer-logout-btn')) {
            return;
        }

        // Handle specific modal triggers
        if (drawerLink.classList.contains('open-account-modal-trigger')) {
            e.preventDefault();
            if (typeof window.openAccountModalSubView === 'function') {
                window.openAccountModalSubView('account');
            } else {
                window.location.href = 'index.html?action=account';
            }
            return;
        }

        if (drawerLink.classList.contains('open-chat-trigger')) {
            e.preventDefault();
            window.LYANN_ROUTER?.go?.('messages');
            return;
        }

        // Handle real page navigation links
        if (href && href !== '#' && !href.startsWith('javascript:')) {
            e.preventDefault();
            window.location.href = href;
            return;
        }
    }
});

function initDrawerEvents(overlay) {
    const closeBtn = overlay.querySelector('#closeMobileDrawerBtn') || overlay.querySelector('.drawer-close-btn') || overlay.querySelector('.mobile-menu-close');
    const logoutBtn = overlay.querySelector('#drawerLogoutBtn');

    if (closeBtn) {
        const handleClose = (e) => {
            e.preventDefault();
            e.stopPropagation();
            window.closeLyannHamburgerDrawer();
        };
        closeBtn.addEventListener('click', handleClose);
        closeBtn.addEventListener('touchstart', handleClose, { passive: false });
    }

    if (logoutBtn) {
        logoutBtn.addEventListener('click', async (e) => {
            e.preventDefault();
            window.closeLyannHamburgerDrawer();
            
            try {
                if (typeof safeStorage !== 'undefined') {
                    safeStorage.removeItem('lyan_user_logged_in');
                    safeStorage.removeItem('lyan_user_id');
                    safeStorage.removeItem('lyan_user_profile');
                }
                localStorage.removeItem('lyan_user_logged_in');
                localStorage.removeItem('lyan_user_id');
                localStorage.removeItem('lyan_user_profile');
                sessionStorage.clear();
            } catch (err) {}

            if (window.LYANN_API_CLIENT && window.LYANN_API_CLIENT.supabase) {
                try {
                    await window.LYANN_API_CLIENT.signOut();
                } catch (err) {}
            }

            document.body.classList.remove('user-is-logged-in');
            if (typeof updateHeaderAuthState === 'function') {
                await updateHeaderAuthState();
            }

            if (window.NotificationService) {
                window.NotificationService.showToast('info', 'Vous avez été déconnecté.');
            } else if (typeof showLyanToast === 'function') {
                showLyanToast('info', 'Déconnexion réussie');
            }
        });
    }

    overlay.addEventListener('click', (e) => {
        if (e.target === overlay) {
            window.closeLyannHamburgerDrawer();
        }
    });

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && overlay.classList.contains('active')) {
            window.closeLyannHamburgerDrawer();
        }
    });

    overlay.querySelectorAll('.drawer-accordion-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            const targetId = btn.getAttribute('data-target');
            const targetSubmenu = overlay.querySelector(`#${targetId}`);
            const isOpen = targetSubmenu && targetSubmenu.classList.contains('open');

            overlay.querySelectorAll('.drawer-submenu').forEach(sub => sub.classList.remove('open'));
            overlay.querySelectorAll('.drawer-accordion-btn').forEach(b => b.classList.remove('active'));

            if (!isOpen && targetSubmenu) {
                targetSubmenu.classList.add('open');
                btn.classList.add('active');
            }
        });
    });

    overlay.querySelectorAll('.drawer-sub-link, .drawer-direct-link, .drawer-profile-link').forEach(link => {
        link.addEventListener('click', () => {
            window.closeLyannHamburgerDrawer();
            const targetTab = link.getAttribute('data-tab');
            if (targetTab && typeof window.switchUserAccountTab === 'function') {
                window.switchUserAccountTab(targetTab);
            }
        });
    });

    if (logoutBtn) {
        logoutBtn.addEventListener('click', (e) => {
            e.preventDefault();
            window.closeLyannHamburgerDrawer();
            if (typeof safeStorage !== 'undefined') safeStorage.removeItem('lyan_user_logged_in');
            else localStorage.removeItem('lyan_user_logged_in');
            if (window.lyannAlert) window.lyannAlert('Vous avez été déconnecté de LYANN.');
            setTimeout(() => { window.location.href = 'index.html'; }, 500);
        });
    }
}

function safeDomReady(fn) {
    if (document.readyState === 'interactive' || document.readyState === 'complete') {
        fn();
    } else {
        document.addEventListener('DOMContentLoaded', fn);
    }
}

safeDomReady(() => {
    window.lyannCommunesForTerritory = function(value) {
        const labels = {
            guadeloupe: 'Guadeloupe (971)',
            martinique: 'Martinique (972)',
            guyane: 'Guyane (973)',
            reunion: 'La Réunion (974)',
            'saint-martin': 'Saint-Martin (978)'
        };
        const dataset = window.LYANN_TERRITORY_DATASET || {};
        const key = labels[value];
        if (key && dataset[key]) {
            return [...new Set(Object.values(dataset[key]).flat())].sort((a, b) => a.localeCompare(b, 'fr'));
        }
        return [];
    };
    if (window.__LYANN_RUNTIME_DIAG__) window.__LYANN_RUNTIME_DIAG__.domContentLoadedReached = true;
    logLyannTrace("DOMContentLoaded_reached");
    console.log("⚡ [BOOT 02] DOM ready");
    // Initialize official DOM communes autocomplete engine
    initLyannCommunesAutocomplete();

    // === SEARCH EXAMPLE SUGGESTIONS & FILTERS ENGINE ===
    (function initHashtagFiltersEngine() {
        const hashtagTags = document.querySelectorAll('.suggestion-tags .tag, .hashtag-tag, .example-search-tag');
        hashtagTags.forEach(tag => {
            tag.addEventListener('click', (e) => {
                e.preventDefault();
                const query = tag.getAttribute('data-query') || tag.getAttribute('data-hashtag') || tag.textContent.trim();
                
                if (query.includes('Je ne sais pas') || tag.classList.contains('help-wizard-trigger') || tag.getAttribute('data-action') === 'help-wizard') {
                    if (typeof window.openLyannWizard === 'function') {
                        window.openLyannWizard();
                    } else {
                        const wizardModal = document.getElementById('modal-request-help');
                        if (wizardModal) wizardModal.classList.add('active');
                    }
                    return;
                }

                // Fill search input & trigger search
                const searchInput = document.getElementById('searchInput') || document.getElementById('feedSearchInput') || document.getElementById('globalAdminSearch');
                if (searchInput) {
                    searchInput.value = query.replace(/^#/, '');
                    searchInput.dispatchEvent(new Event('input', { bubbles: true }));
                }

                // Highlight active tag
                hashtagTags.forEach(t => t.classList.remove('active'));
                tag.classList.add('active');

                // Execute search if performSearch exists
                if (typeof performSearch === 'function') {
                    performSearch(true);
                }

                // Smooth scroll to results
                const resultsSection = document.getElementById('results') || document.getElementById('searchResultsContainer') || document.querySelector('.results-main-section');
                if (resultsSection) {
                    resultsSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }
            });
        });
    })();

    // === GLOBAL KEYBOARD AVOIDANCE & INPUT FOCUS ENGINE ===
    (function initKeyboardAvoidanceEngine() {
        let isKeyboardOpen = false;

        const publishVisualViewport = () => {
            if (!window.visualViewport) return;
            document.documentElement.style.setProperty('--lyann-vv-height', window.visualViewport.height + 'px');
            document.documentElement.style.setProperty('--lyann-vv-offset', window.visualViewport.offsetTop + 'px');
        };

        function keepBokantajPublishVisible() {
            const form = document.getElementById('createFlashForm');
            const button = form && form.querySelector('.btn-publish-flash');
            if (!form || form.hidden || !button) return;
            const viewportGap = window.visualViewport
                ? Math.max(0, window.innerHeight - window.visualViewport.height - window.visualViewport.offsetTop)
                : 0;
            const reserve = Math.max(viewportGap, document.body.classList.contains('keyboard-open') ? 360 : 88);
            const limit = window.innerHeight - reserve - 12;
            const rect = button.getBoundingClientRect();
            if (rect.bottom > limit) window.scrollBy(0, rect.bottom - limit);
        }
        window.keepBokantajPublishVisible = keepBokantajPublishVisible;

        // Touching anywhere outside a field closes the keyboard. Without this,
        // a screen filled by the keyboard can leave no way back.
        document.addEventListener('pointerdown', (event) => {
            const active = document.activeElement;
            if (!active || !/^(INPUT|TEXTAREA)$/.test(active.tagName)) return;
            const target = event.target;
            if (!target || !target.closest) return;
            if (target === active) return;
            if (target.closest('input, textarea, select, label, button, a, [contenteditable="true"]')) return;
            active.blur();
        }, true);

        document.addEventListener('focusin', (e) => {
            const tag = e.target.tagName;
            if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
                isKeyboardOpen = true;
                document.body.classList.add('keyboard-open');
                publishVisualViewport();
                setTimeout(publishVisualViewport, 300);
                const inbox = document.getElementById('chatModal');
                const inThread = document.body.classList.contains('chat-conversation-open');
                if (inbox && document.body.classList.contains('chat-list-open') && !inThread) {
                    inbox.style.setProperty('bottom', '0px', 'important');
                    inbox.style.setProperty('height', 'auto', 'important');
                }
                if (inThread) return;

                const filterSheet = e.target.closest && e.target.closest('#explorerFilters');
                if (filterSheet) {
                    setTimeout(() => {
                        const scroller = e.target.closest('.explorer-sheet-body');
                        if (!scroller) return;
                        const field = e.target.closest('label') || e.target;
                        const fieldRect = field.getBoundingClientRect();
                        const scrollerRect = scroller.getBoundingClientRect();
                        if (fieldRect.top < scrollerRect.top + 8) {
                            scroller.scrollTop -= scrollerRect.top + 8 - fieldRect.top;
                        } else if (fieldRect.bottom > scrollerRect.bottom - 8) {
                            scroller.scrollTop += fieldRect.bottom - (scrollerRect.bottom - 8);
                        }
                    }, 150);
                    return;
                }

                // Keep the Bokantaj publish button above the keyboard. Centering the
                // textarea pushes that button under the keyboard on iPhone.
                setTimeout(() => {
                    if (e.target && e.target.closest && e.target.closest('#createFlashForm')) {
                        keepBokantajPublishVisible();
                        return;
                    }
                    if (e.target && typeof e.target.scrollIntoView === 'function') {
                        e.target.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    }
                }, 150);
                setTimeout(() => {
                    if (e.target && e.target.closest && e.target.closest('#createFlashForm')) keepBokantajPublishVisible();
                }, 450);
            }
        }, true);

        document.addEventListener('focusout', (e) => {
            const tag = e.target.tagName;
            if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
                setTimeout(() => {
                    const activeTag = document.activeElement ? document.activeElement.tagName : '';
                    if (activeTag !== 'INPUT' && activeTag !== 'TEXTAREA' && activeTag !== 'SELECT') {
                        isKeyboardOpen = false;
                        document.body.classList.remove('keyboard-open');
                        document.getElementById('chatModal')?.style.removeProperty('bottom');
                        document.getElementById('chatModal')?.style.removeProperty('height');
                    }
                }, 150);
            }
        }, true);

        // VisualViewport API support for iOS Safari & Android WebViews
        if (window.visualViewport) {
            let originalHeight = window.visualViewport.height;
            const pinThreadToViewport = () => {
                const viewport = window.visualViewport;
                const keyboard = window.innerHeight - viewport.height - viewport.offsetTop > 80;
                document.documentElement.style.setProperty('--lyann-vv-height', viewport.height + 'px');
                document.documentElement.style.setProperty('--lyann-vv-offset', viewport.offsetTop + 'px');
                if (keyboard) {
                    document.body.classList.add('keyboard-open');
                    keepBokantajPublishVisible();
                    const thread = document.getElementById('chatMessagesContainer');
                    if (thread && document.body.classList.contains('chat-conversation-open')) {
                        const nearBottom = thread.scrollHeight - thread.scrollTop - thread.clientHeight < 180;
                        if (nearBottom) thread.scrollTop = thread.scrollHeight;
                    }
                } else if (!isKeyboardOpen) {
                    document.body.classList.remove('keyboard-open');
                    document.getElementById('chatModal')?.style.removeProperty('bottom');
                    document.getElementById('chatModal')?.style.removeProperty('height');
                }
            };
            window.visualViewport.addEventListener('resize', pinThreadToViewport);
            window.visualViewport.addEventListener('scroll', pinThreadToViewport);
            window.visualViewport.addEventListener('resize', () => {
                const currentHeight = window.visualViewport.height;
                if (currentHeight < originalHeight * 0.8) {
                    document.body.classList.add('keyboard-open');
                    const inbox = document.getElementById('chatModal');
                    if (inbox && document.body.classList.contains('chat-list-open') && !document.body.classList.contains('chat-conversation-open')) {
                        inbox.style.setProperty('bottom', '0px', 'important');
                        inbox.style.setProperty('height', 'auto', 'important');
                    }
                } else if (currentHeight >= originalHeight * 0.95 && !isKeyboardOpen) {
                    document.body.classList.remove('keyboard-open');
                    document.getElementById('chatModal')?.style.removeProperty('bottom');
                    document.getElementById('chatModal')?.style.removeProperty('height');
                }
            });
        }
    })();

    // Injecter le menu Hamburger Mobile latéral
    ensureMobileHamburgerDrawer();

    // Injecter l'interface native mobile Capacitor
    if (typeof injectMobileInterface === 'function') {
        injectMobileInterface();
    }

    let activeContactName = 'Prestataire LYANN';
    let activeContactAvatar = window.getLyannDefaultAvatar ? window.getLyannDefaultAvatar() : '';

    // === SCROLL REVEAL ANIMATION (IntersectionObserver) ===
    const revealElements = document.querySelectorAll('.reveal');
    if (revealElements.length > 0) {
        const revealObserver = new IntersectionObserver((entries) => {
            entries.forEach(entry => {
                if (entry.isIntersecting) {
                    entry.target.classList.add('visible');
                    revealObserver.unobserve(entry.target);
                }
            });
        }, { threshold: 0.15, rootMargin: '0px 0px -40px 0px' });

        revealElements.forEach(el => revealObserver.observe(el));
    }

    // === ONBOARDING TRIGGERS ===
    document.querySelectorAll('.open-signup-trigger').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            if (typeof window.openOnboarding === 'function') {
                window.openOnboarding();
            }
        });
    });

    // === GPS GEOLOCATION INTERACTION ===
    const btnBookingGPS = document.getElementById('btnBookingGPS');
    if (btnBookingGPS) {
        btnBookingGPS.addEventListener('click', async (e) => {
            e.preventDefault();
            btnBookingGPS.className = 'ph ph-spinner-gap spin-animation';
            
            const coords = await getNativeCoordinates();
            if (coords) {
                const cityName = await getCityNameFromCoords(coords.latitude, coords.longitude);
                if (cityName) {
                    const input = document.getElementById('bookingLocation');
                    if (input) input.value = cityName;
                    window.lyannAlert(`📍 Localisation réussie : ${cityName}`);
                } else {
                    window.lyannAlert('❌ Impossible de convertir les coordonnées GPS en commune.');
                }
            } else {
                if (navigator.geolocation) {
                    navigator.geolocation.getCurrentPosition(
                        async (position) => {
                            const cityName = await getCityNameFromCoords(position.coords.latitude, position.coords.longitude);
                            if (cityName) {
                                const input = document.getElementById('bookingLocation');
                                if (input) input.value = cityName;
                                window.lyannAlert(`📍 Localisation réussie (Web) : ${cityName}`);
                            } else {
                                window.lyannAlert('❌ Impossible de convertir les coordonnées GPS en commune.');
                            }
                        },
                        (err) => {
                            window.lyannAlert('❌ Accès GPS refusé ou indisponible.');
                        }
                    );
                } else {
                    window.lyannAlert('❌ La géolocalisation n\'est pas supportée par votre appareil.');
                }
            }
            
            btnBookingGPS.className = 'ph ph-map-pin';
        });
    }
    // Safe storage wrapper to prevent crashes under file:// when localStorage is disabled or blocked
    const safeStorage = {
        _cache: {},
        getItem(key) {
            try { return localStorage.getItem(key) || this._cache[key] || null; } catch (e) { return this._cache[key] || null; }
        },
        setItem(key, value) {
            try { localStorage.setItem(key, value); } catch (e) {}
            this._cache[key] = value;
        }
    };

    // --- Profile Tabs Switcher ---
    const profileTabBtns = document.querySelectorAll('.profile-tab-btn');
    const profileTabContents = document.querySelectorAll('.profile-tab-content');

    profileTabBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            const targetTab = btn.getAttribute('data-tab');
            const targetEl = document.getElementById(targetTab);
            if (targetEl) {
                targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }
        });
    });

    const profileModalBody = document.querySelector('#profileDashboardModal .modal-body');
    if (profileModalBody) {
        const profileObserver = new IntersectionObserver((entries) => {
            let activeId = null;
            let maxRatio = 0;
            entries.forEach(entry => {
                if (entry.isIntersecting && entry.intersectionRatio > maxRatio) {
                    maxRatio = entry.intersectionRatio;
                    activeId = entry.target.id;
                }
            });
            if (activeId) {
                const btn = document.querySelector(`.profile-tab-btn[data-tab="${activeId}"]`);
                if (btn && !btn.classList.contains('active')) {
                    profileTabBtns.forEach(b => b.classList.remove('active'));
                    btn.classList.add('active');
                    btn.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
                }
            }
        }, { root: profileModalBody, threshold: [0.1, 0.3, 0.6, 0.9] });
        
        profileTabContents.forEach(c => profileObserver.observe(c));
    }

    const logoutBtn = document.getElementById('logoutBtn');
    const searchResultsModal = document.getElementById('searchResultsModal');

    if (logoutBtn) {
        logoutBtn.addEventListener('click', () => {
            safeStorage.setItem('lyan_user_logged_in', 'false');
            updateHeaderAuthState();
            closeProfileDashboard();
            window.lyannAlert('Vous êtes déconnecté.');
        });
    }

    // ==========================================================================
    // LOGIQUE DE PROFIL PUBLIC RÉSEAU SOCIAL & GALERIE DE RÉALISATIONS
    // ==========================================================================
    const DEFAULT_REALIZATIONS = [
        {
            title: "Rénovation Chauffe-Eau Solaire",
            city: "Baie-Mahault",
            img: "https://images.unsplash.com/photo-1584622650111-993a426fbf0a?auto=format&fit=crop&w=600&q=80",
            desc: "Installation complète d'un système solaire avec tuyauterie cuivre et raccordement sanitaire."
        },
        {
            title: "Aménagement Douche à l'Italienne",
            city: "Le Gosier",
            img: "https://images.unsplash.com/photo-1584622650111-993a426fbf0a?auto=format&fit=crop&w=600&q=80",
            desc: "Pose de sanitaire encastré, carrelage anti-dérapant et étanchéité de douche."
        },
        {
            title: "Ravalement & Peinture Façade Villa",
            city: "Les Abymes",
            img: "https://images.unsplash.com/photo-1560518883-ce09059eeffa?auto=format&fit=crop&w=600&q=80",
            desc: "Traitement anti-moisissure et peinture hydrofuge haute durabilité."
        }
    ];

    const publicMemberProfileModal = document.getElementById('publicMemberProfileModal');
    const closePublicProfileModalBtn = document.getElementById('closePublicProfileModalBtn');
    const recommendMemberBtn = document.getElementById('recommendMemberBtn');
    const recommendCountBadge = document.getElementById('recommendCountBadge');
    const publicContactBtn = document.getElementById('publicContactBtn');
    const shareProfileBtn = document.getElementById('shareProfileBtn');
    const publicRealizationsGrid = document.getElementById('publicRealizationsGrid');

    const addRealizationModal = document.getElementById('addRealizationModal');
    const openAddRealizationBtn = document.getElementById('openAddRealizationBtn');
    const closeAddRealizationModalBtn = document.getElementById('closeAddRealizationModalBtn');
    const addRealizationForm = document.getElementById('addRealizationForm');
    const realizationFileInput = document.getElementById('realizationFileInput');
    const triggerFileInputBtn = document.getElementById('triggerFileInputBtn');
    const realizationImageUrl = document.getElementById('realizationImageUrl');
    const realizationImagePreview = document.getElementById('realizationImagePreview');

    let currentVisitingMember = null;
    let memberRecommendations = {};

    let profileKeepScroll = null;

    function resetProfileModalScroll(targetMemberId, ep) {
        const modal = document.getElementById('publicMemberProfileModal');
        const card = document.querySelector('#publicMemberProfileModal .modal-card') || 
                     document.querySelector('#publicMemberProfileModal .modal-card-dashboard');
        const modalBody = document.querySelector('#publicMemberProfileModal .profile-modal-body');

        const containers = [modalBody, card, modal, document.documentElement, document.body].filter(Boolean);
        if (typeof profileKeepScroll === 'number') {
            containers.forEach((el) => { if (el) el.scrollTop = profileKeepScroll; });
            return;
        }

        let scrollOwner = '#publicMemberProfileModal .profile-modal-body';
        let scrollTopBeforeReset = 0;

        containers.forEach(el => {
            if (el && el.scrollTop > 0) {
                scrollTopBeforeReset = Math.max(scrollTopBeforeReset, el.scrollTop);
                if (el === modalBody) scrollOwner = '#publicMemberProfileModal .profile-modal-body';
                else if (el === card) scrollOwner = '#publicMemberProfileModal .modal-card';
                else if (el === modal) scrollOwner = '#publicMemberProfileModal';
                else if (el === document.documentElement || el === document.body) scrollOwner = 'window';
            }
            if (el) {
                el.scrollTop = 0;
            }
        });

        const scrollTopAfterReset = containers.reduce((max, el) => Math.max(max, (el ? el.scrollTop : 0)), 0);

        console.log('[PROFILE_MODAL_SCROLL]', {
            entryPoint: ep || 'openPublicMemberProfile',
            memberId: targetMemberId || 'unknown',
            scrollOwner: scrollOwner,
            scrollTopBeforeReset: scrollTopBeforeReset,
            scrollTopAfterReset: scrollTopAfterReset
        });
    }
    window.resetProfileModalScroll = resetProfileModalScroll;

    async function openPublicMemberProfile(memberId, entryPoint, epoch) {
        profileKeepScroll = typeof window.__lyannProfileKeepScroll === 'number' ? window.__lyannProfileKeepScroll : null;
        window.__lyannProfileKeepScroll = null;
        // 3.2C-2 : la fiche détaillée d'un membre demande un compte. Un visiteur voit l'invitation, la fiche n'est ni chargée ni rendue.
        if (window.LYANN_ROUTER?.requireAuthForInteraction) {
            const allowed = await window.LYANN_ROUTER.requireAuthForInteraction('publicProfile', { memberId: String(memberId || '') });
            if (allowed !== true) { profileKeepScroll = null; return; }
        }
        if (epoch != null && epoch !== window.__lyannProfileEpoch) { profileKeepScroll = null; return; }
        const client = window.LYANN_API_CLIENT || window.apiClient;
        console.log('[PROFILE_ID_TRACE] openPublicMemberProfile memberId =', memberId);

        if (!window.LYANN_PROFILE_REPOSITORY) {
            throw new Error('LYANN_PROFILE_REPOSITORY is not available');
        }

        // PROFILE INTERACTION: open shell before data round-trip.
        const profileLoadingHost = publicMemberProfileModal
            ? (publicMemberProfileModal.querySelector('.modal-card') || publicMemberProfileModal)
            : null;
        let profileLoadingOverlay = null;

        const profileAsPage = entryPoint === 'openPublicProfileModal';
        document.body.classList.toggle('lyann-profile-page', profileAsPage);
        document.documentElement.classList.toggle('lyann-destination-profile', profileAsPage);
        ['discover', 'explorer'].forEach((id) => {
            const node = document.getElementById(id);
            if (!node || document.documentElement.classList.contains('lyann-destination-messages')) return;
            if (profileAsPage) {
                node.setAttribute('inert', '');
                node.setAttribute('aria-hidden', 'true');
            } else {
                node.removeAttribute('inert');
                node.removeAttribute('aria-hidden');
            }
        });
        if (publicMemberProfileModal) publicMemberProfileModal.classList.toggle('is-profile-page', profileAsPage);
        if (publicMemberProfileModal) {
            if (searchResultsModal) searchResultsModal.classList.remove('active');
            publicMemberProfileModal.classList.add('active');
            publicMemberProfileModal.setAttribute('aria-busy', 'true');
            document.body.style.overflow = 'hidden';

            if (profileLoadingHost) {
                if (window.getComputedStyle && window.getComputedStyle(profileLoadingHost).position === 'static') {
                    profileLoadingHost.style.position = 'relative';
                }
                profileLoadingOverlay = profileLoadingHost.querySelector('.lyann-profile-loading-overlay');
                if (!profileLoadingOverlay) {
                    profileLoadingOverlay = document.createElement('div');
                    profileLoadingOverlay.className = 'lyann-profile-loading-overlay';
                    profileLoadingOverlay.setAttribute('role', 'status');
                    profileLoadingOverlay.setAttribute('aria-live', 'polite');
                    profileLoadingOverlay.innerHTML = '<div style="display:flex; flex-direction:column; align-items:center; justify-content:center; gap:12px; min-height:220px; padding:32px;"><i class="ph ph-circle-notch spin" style="font-size:1.7rem; color:#4A7C59;"></i><span style="font-size:0.9rem; font-weight:700; color:#475569;">Chargement du profil…</span></div>';
                    profileLoadingOverlay.style.cssText = 'position:absolute;inset:0;z-index:60;background:#fff;border-radius:inherit;display:flex;align-items:center;justify-content:center;';
                    profileLoadingHost.appendChild(profileLoadingOverlay);
                }
            }
        }

        let profileBundle;
        try {
            profileBundle = await window.LYANN_PROFILE_REPOSITORY.load(memberId);
        } catch (error) {
            if (profileLoadingOverlay) profileLoadingOverlay.remove();
            if (publicMemberProfileModal) publicMemberProfileModal.setAttribute('aria-busy', 'false');
            throw error;
        }

        if (epoch != null && epoch !== window.__lyannProfileEpoch) {
            if (profileLoadingOverlay) profileLoadingOverlay.remove();
            if (publicMemberProfileModal) {
                publicMemberProfileModal.classList.remove('active', 'lyann-surface-active');
                publicMemberProfileModal.setAttribute('aria-hidden', 'true');
                publicMemberProfileModal.setAttribute('aria-busy', 'false');
            }
            return;
        }
        if (profileLoadingOverlay) profileLoadingOverlay.remove();
        if (publicMemberProfileModal) publicMemberProfileModal.setAttribute('aria-busy', 'false');
        memberId = profileBundle.memberId;
        const activeUserId = profileBundle.activeUserId;
        const isSelf = profileBundle.isSelf;
        const profileData = profileBundle.profileData;
        const portfolioItems = profileBundle.portfolioItems;
        const userServices = profileBundle.userServices;
        const reviewsList = profileBundle.reviewsList;
        const dbProfileFound = profileBundle.dbProfileFound;

        console.log('[PROFILE_RECOVERY] authUserId:', activeUserId);
        console.log('[PROFILE_RECOVERY] targetProfileId:', memberId);
        console.log('[PROFILE_RECOVERY] loader:', 'openPublicMemberProfile');
        console.log('[PROFILE_RECOVERY] tableOrView:', 'public.profiles');
        console.log('[PROFILE_RECOVERY] queryColumn:', 'id');
        console.log('[PROFILE_RECOVERY] returnedProfileId:', profileData.id);
        console.log('[PROFILE_RECOVERY] returnedName:', profileData.display_name);
        console.log('[PROFILE_RECOVERY] profileFound:', dbProfileFound);
        console.log('[PROFILE_RECOVERY] renderedName:', profileData.display_name);

        // Populate DOM elements in publicMemberProfileModal
        renderStep9ProfileModalDOM(profileData, isSelf, portfolioItems, userServices, reviewsList);
        if (typeof window.syncFavoriteButtonStates === 'function') {
            window.syncFavoriteButtonStates();
        }
        if (isSelf && typeof window.lyannWatchPortfolioItems === 'function') {
            window.lyannWatchPortfolioItems();
        }

        // Reset scroll position immediately post-render
        resetProfileModalScroll(memberId, entryPoint || 'openPublicMemberProfile');

        // Open modal
        if (searchResultsModal) searchResultsModal.classList.remove('active');
        if (publicMemberProfileModal) {
            publicMemberProfileModal.classList.add('active');
            document.body.style.overflow = 'hidden';
            resetProfileModalScroll(memberId, entryPoint || 'openPublicMemberProfile');

            if (typeof requestAnimationFrame === 'function') {
                requestAnimationFrame(() => {
                    requestAnimationFrame(() => {
                        resetProfileModalScroll(memberId, entryPoint || 'openPublicMemberProfile');
                        profileKeepScroll = null;
                    });
                });
            } else {
                profileKeepScroll = null;
            }
        } else {
            openQuickProfileModal(memberId);
        }
    }

    window.openPublicMemberProfile = openPublicMemberProfile;
    window.openPublicProfileModal = async function(targetId, entryPoint) {
        const epoch = (window.__lyannProfileEpoch = (window.__lyannProfileEpoch || 0) + 1);
        const client = window.LYANN_API_CLIENT || window.apiClient;
        let finalId = targetId;
        let sessionUserId = null;
        if (client && client.getSession) {
            try {
                const sessionRes = await client.getSession();
                sessionUserId = sessionRes?.data?.session?.user?.id || null;
            } catch (e) {}
        } else if (typeof window.getActiveSupabaseSession === 'function') {
            try {
                const sessionRes = await window.getActiveSupabaseSession();
                sessionUserId = sessionRes?.user?.id || null;
            } catch (e) {}
        }

        console.log('[PROFILE_ID_TRACE] session.user.id =', sessionUserId);
        console.log('[PROFILE_ID_TRACE] requested memberId =', targetId);

        if (!finalId) {
            finalId = sessionUserId;
        }

        if (epoch !== window.__lyannProfileEpoch) return;
        if (!finalId) {
            console.warn('[PROFILE V2] openPublicProfileModal: No targetId or active Supabase session.');
            if (typeof window.openLoginModal === 'function') {
                window.openLoginModal();
            }
            return;
        }

        return await openPublicMemberProfile(finalId, entryPoint || 'openPublicProfileModal', epoch);
    };
    window.openProfileV2Modal = window.openPublicProfileModal;

    window.capitalizeLyannName = function(str) {
        if (!str || typeof str !== 'string') return '';
        const trimmed = str.trim();
        if (!trimmed) return '';
        return trimmed.split(/(\s+|-)/).map(part => {
            if (!part || /^(\s+|-)$/.test(part)) return part;
            return part.charAt(0).toUpperCase() + part.slice(1).toLowerCase();
        }).join('');
    };

    window.formatPublicName = function(profileOrFirstName, lastName, fallback) {
        let fn = '';
        let ln = '';
        let dn = '';

        if (profileOrFirstName && typeof profileOrFirstName === 'object') {
            fn = (profileOrFirstName.first_name || '').trim();
            ln = (profileOrFirstName.last_name || profileOrFirstName.last_name_initial || '').trim();
            dn = (profileOrFirstName.display_name || profileOrFirstName.name || profileOrFirstName.full_name || '').trim();
            const supportName = `${fn} ${ln}`.trim().toLowerCase();
            if (profileOrFirstName.email === 'aide@lyann.app' || supportName === 'aide lyann' || supportName === 'support lyann') {
                return 'Support LYANN';
            }
            if (fn.toUpperCase() === 'LYANN' && ln) return `LYANN ${ln}`;
        } else {
            fn = (profileOrFirstName || '').trim();
            ln = (lastName || '').trim();
            dn = (fallback || '').trim();
        }

        const cleanFn = window.capitalizeLyannName(fn);
        const initialFrom = (value) => {
            const raw = String(value || '').trim();
            const letter = raw.match(/[A-Za-zÀ-ÿ]/);
            return letter ? letter[0].toUpperCase() : '';
        };
        const cleanLnInit = initialFrom(ln);

        if (cleanFn && cleanLnInit) {
            return `${cleanFn} ${cleanLnInit}.`;
        }
        if (cleanFn) {
            return cleanFn;
        }
        if (dn && dn !== 'Lyanneur' && dn !== 'Membre LYANN') {
            const dotted = dn.match(/^([^.\s]+)\s*\.\s*([A-Za-zÀ-ÿ])/);
            if (dotted) {
                const firstP = window.capitalizeLyannName(dotted[1]);
                const lastP = dotted[2].toUpperCase();
                if (firstP && lastP) return `${firstP} ${lastP}.`;
            }
            if (dn.includes(' ')) {
                const parts = dn.trim().split(/\s+/);
                if (parts.length > 1) {
                    const firstP = window.capitalizeLyannName(parts[0]);
                    const lastP = initialFrom(parts[parts.length - 1]);
                    if (firstP && lastP) return `${firstP} ${lastP}.`;
                    if (firstP) return firstP;
                }
            }
            return window.capitalizeLyannName(dn);
        }
        return fallback || 'Lyanneur';
    };

    window.formatProfileLocation = function(city, territory) {
        let terrName = (territory || 'Guadeloupe').trim();
        if (terrName.toLowerCase().includes('guadeloupe')) {
            terrName = 'Guadeloupe';
        }

        let cleanCity = city ? city.trim() : '';
        if (!cleanCity || cleanCity.toLowerCase() === 'guadeloupe' || cleanCity.toLowerCase() === terrName.toLowerCase()) {
            return terrName;
        }

        cleanCity = window.capitalizeLyannName(cleanCity);
        return `${cleanCity} · ${terrName}`;
    };

    function renderStep9ProfileModalDOM(pData, isSelf, portfolioItems, userServices, reviewsList) {
        const modalCard = document.querySelector('#publicMemberProfileModal .modal-card') || document.querySelector('#publicMemberProfileModal');
        if (!modalCard) return;

        const metrics = pData.metrics || {};
        const realReviewsCount = (reviewsList && Array.isArray(reviewsList)) ? reviewsList.length : 0;
        const storedCount = Number(metrics.reviews_count);
        const reviewsCount = Number.isFinite(storedCount) && storedCount > 0 ? storedCount : realReviewsCount;
        const storedAverage = Number(metrics.average_rating);
        const avgRating = (reviewsCount > 0 && Number.isFinite(storedAverage) && storedAverage > 0)
            ? storedAverage.toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })
            : null;
        const completedMissions = metrics.completed_missions || 0;

        // Build Name Prénom N. using canonical formatter
        const formattedName = window.formatPublicName(pData, null, 'Lyanneur');
        currentVisitingMember = {
            id: pData.id,
            user_id: pData.id,
            name: formattedName,
            role: pData.primary_activity || pData.headline || pData.role || 'Lyanneur',
            avatar: pData.avatar_url || pData.avatar || ''
        };
        window.currentVisitingMember = currentVisitingMember;
        const safeDisplayName = window.escapeHtmlAttr(formattedName);
        const avatarSrc = window.escapeHtmlAttr(window.resolveLyannAvatarSrc(pData.avatar_url || pData.avatar));

        // Build Real Badges Only
        let badgesHTML = '';
        if (!['tdktfbtqceldlaeqjtow','bmbmdnytctdxktwjmmqn'].includes(window.LYANN_SUPABASE_LOCK) && pData.is_verified) badgesHTML += '<span class="lyann-badge lyann-badge-verified"><i class="ph-fill ph-seal-check"></i> Profil vérifié</span> ';
        if (!['tdktfbtqceldlaeqjtow','bmbmdnytctdxktwjmmqn'].includes(window.LYANN_SUPABASE_LOCK) && pData.is_pro_verified) badgesHTML += '<span class="lyann-badge lyann-badge-pro"><i class="ph ph-briefcase"></i> PRO</span>';

        if (['tdktfbtqceldlaeqjtow','bmbmdnytctdxktwjmmqn'].includes(window.LYANN_SUPABASE_LOCK)) {
            const label = window.LYANN_PLANS?.badgeLabel(pData);
            if (label) badgesHTML = '<span class="lyann-badge lyann-badge-pro">' + window.escapeHtmlAttr(label) + '</span>';
        }

        // Build Real Trust Metrics
        let trustItems = [];
        if (avgRating) trustItems.push(`<button type="button" class="lyann-trust-item lyann-trust-stars" onclick="document.getElementById('profileAvis')?.scrollIntoView({behavior:'smooth', block:'start'})" style="background:none;border:none;padding:0;cursor:pointer;font:inherit;color:inherit;"><i class="ph-fill ph-star" style="color:#F59E0B;"></i> ${avgRating} (${reviewsCount})</button>`);
        if (completedMissions > 0) trustItems.push(`<span class="lyann-trust-item"><i class="ph ph-hand-heart" style="color:#4A7C59;"></i> ${completedMissions} ${completedMissions > 1 ? 'missions' : 'mission'}</span>`);
        if (pData.member_since) trustItems.push(`<span class="lyann-trust-item"><i class="ph ph-calendar-blank"></i> Membre depuis ${window.escapeHtmlAttr(formatMemberSinceFr(pData.member_since))}</span>`);
        if (metrics.response_rate_percent !== null && metrics.response_rate_percent !== undefined) trustItems.push(`<span class="lyann-trust-item"><i class="ph ph-lightning"></i> ${metrics.response_rate_percent}% de réponse</span>`);

        let trustLineHTML = '';
        if (trustItems.length > 0) {
            trustLineHTML = `<div class="lyann-trust-line-compact">${trustItems.join('<span class="lyann-trust-dot">•</span>')}</div>`;
        } else {
            trustLineHTML = `<div class="lyann-trust-line-compact"><span class="lyann-badge lyann-badge-verified" style="background:#F3EFE6; color:#3F5C49;"><i class="ph ph-sparkle"></i> Nouveau membre sur LYANN</span></div>`;
        }

        // Build CTA Group
        let ctaHTML = '';
        const shareProfileBtnHtml = `<button type="button" class="btn btn-outline btn-sm btn-share-profile" id="shareProfileBtn" aria-label="Partager mon profil"><i class="ph ph-share-network" aria-hidden="true"></i> Partager mon profil</button>`;
        if (isSelf) {
            ctaHTML = `
                <div class="lyann-profile-cta-group">
                    <button type="button" class="btn btn-primary btn-sm" onclick="if(typeof window.openCompleteProfileModal==='function') window.openCompleteProfileModal();"><i class="ph ph-pencil-simple" aria-hidden="true"></i> Modifier mon profil</button>
                    ${shareProfileBtnHtml}
                </div>
            `;
        } else {
            const chatContactId = pData.id || '';
            const chatContactName = safeDisplayName.replace(/'/g, "\\'");
            const chatAvatarSrc = avatarSrc.replace(/'/g, "\\'");
            ctaHTML = `
                <div class="lyann-profile-cta-group" style="display: flex; align-items: center; gap: 8px;">
                    <button type="button" class="btn btn-primary btn-sm" data-lyann-route="messages" data-direct="true" data-contact-id="${chatContactId}" data-contact-name="${chatContactName}" aria-label="Contacter"><i class="ph ph-chat-circle" aria-hidden="true"></i> Contacter</button>
                    <button type="button" class="lyann-favorite-btn btn-fav-toggle" data-favorite-type="PROFILE" data-favorite-id="${pData.id}" data-fav-type="PROFILE" data-fav-id="${pData.id}" data-surface="profile-modal" aria-label="Ajouter aux favoris" title="Ajouter aux favoris" style="background: none; border: 1px solid #CBD5E1; border-radius: 50%; padding: 8px; width: 44px; height: 44px; min-width: 44px; min-height: 44px; display: inline-flex; align-items: center; justify-content: center; font-size: 1.25rem; color: #64748B; cursor: pointer; position: relative; z-index: 20; pointer-events: auto; touch-action: manipulation; -webkit-tap-highlight-color: transparent; flex-shrink: 0;">
                        <i class="ph ph-bookmark-simple"></i>
                    </button>
                    <button type="button" class="btn btn-outline btn-sm btn-share-profile" id="shareProfileBtn" aria-label="Partager le profil"><i class="ph ph-share-network" aria-hidden="true"></i> Partager le profil</button>
                </div>
            `;
        }

        // Build Own Profile Completion Prompts (Self View Only)
        let completionCardHTML = '';
        if (isSelf) {
            let missingPrompts = [];
            if (!pData.bio || pData.bio.trim().length === 0) missingPrompts.push('<button type="button" class="lyann-completion-chip" onclick="if(typeof window.openCompleteProfileModal===\'function\') window.openCompleteProfileModal();"><i class="ph ph-plus" aria-hidden="true"></i> Présentation</button>');
            if (!userServices || userServices.length === 0) missingPrompts.push('<button type="button" class="lyann-completion-chip" onclick="if(typeof window.openCompleteProfileModal===\'function\') window.openCompleteProfileModal(\'skills\');"><i class="ph ph-plus" aria-hidden="true"></i> Compétences</button>');
            if (!portfolioItems || portfolioItems.length === 0) missingPrompts.push('<button type="button" class="lyann-completion-chip" onclick="window.lyannOpenAddPortfolioModal()"><i class="ph ph-plus" aria-hidden="true"></i> Réalisation</button>');

            if (missingPrompts.length > 0) {
                completionCardHTML = `
                    <div class="lyann-completion-card">
                        <p class="lyann-completion-header">Quelques détails aident vos voisins à vous reconnaître</p>
                        <div class="lyann-completion-items">
                            ${missingPrompts.join('')}
                        </div>
                    </div>
                `;
            }
        }

        // Build Skills ("Je peux aider pour")
        let servicesHTML = '';
        const skillRows = (userServices && userServices.length > 0)
            ? userServices.map(s => (typeof s === 'string' ? { title: s, id: '' } : { title: s.title || s.name || '', id: s.id || '' }))
            : (Array.isArray(pData.skills) ? pData.skills.map(s => ({ title: s, id: '' })) : []);
        const skillRemove = (row) => (isSelf && row.id) ? `<button type="button" class="lyann-profile-action" data-remove-skill="${window.escapeHtmlAttr(row.id)}" aria-label="Retirer ${window.escapeHtmlAttr(row.title)}">Retirer</button>` : '';
        if (skillRows.length > 0) {
            servicesHTML = `
                <div class="lyann-profile-section">
                    <div class="lyann-section-header">
                        <h4 class="lyann-section-title"><i class="ph ph-hand-waving" aria-hidden="true"></i> Je peux aider pour</h4>
                        ${isSelf ? '<button type="button" class="lyann-profile-action" id="btnAddSkill">Ajouter une compétence</button>' : ''}
                    </div>
                    <ul class="lyann-skills-flex">
                        ${skillRows.map(row => `<li class="lyann-service-tag"><i class="ph ph-check" aria-hidden="true"></i> ${window.escapeHtmlAttr(row.title)} ${skillRemove(row)}</li>`).join('')}
                    </ul>
                </div>
            `;
        } else if (isSelf) {
            servicesHTML = `
                <div class="lyann-profile-section">
                    <div class="lyann-section-header">
                        <h4 class="lyann-section-title"><i class="ph ph-hand-waving" aria-hidden="true"></i> Je peux aider pour</h4>
                        <button type="button" class="lyann-profile-action" id="btnAddSkill">Ajouter une compétence</button>
                    </div>
                    <div class="lyann-zero-data" onclick="if(typeof window.openCompleteProfileModal==='function') window.openCompleteProfileModal('skills');" style="cursor:pointer; background: #FAF7F2; border: 1px dashed #E4DDD2; border-radius: 14px; padding: 16px; text-align: center;">
                        <span class="lyann-zero-data-title" style="font-size: 0.88rem; color: #475569; font-weight: 600;"><i class="ph ph-plus-circle"></i> Ajoutez les compétences pour lesquelles vous pouvez aider</span>
                    </div>
                </div>
            `;
        }

        // Build Intervention Zone
        const formattedLocation = window.formatProfileLocation(pData.city, pData.territory);
        const radiusText = pData.intervention_radius_km ? ` + autour de ${pData.intervention_radius_km} km` : '';
        const requestsHTML = `<div class="lyann-profile-section"><div class="lyann-section-header"><h4 class="lyann-section-title"><i class="ph ph-megaphone" aria-hidden="true"></i> Annonces en cours</h4></div><div id="lyannProfileAnnonces" data-mode="annonces" data-user-id="${window.escapeHtmlAttr(pData.id || '')}" data-self="${isSelf ? '1' : '0'}" data-avatar="${window.escapeHtmlAttr(pData.avatar_url || pData.avatar || '')}"></div></div>`;
        const relocationHTML = `
            <div class="lyann-profile-section">
                <div class="lyann-section-header">
                    <h4 class="lyann-section-title"><i class="ph ph-navigation-arrow"></i> Zone</h4>
                </div>
                <div class="lyann-relocation-card" ${isSelf ? 'role="button" tabindex="0" data-edit-zone="1"' : ''} style="display: flex; align-items: center; gap: 10px; background: #FAF7F2; border: 1px solid #E4DDD2; border-radius: 14px; padding: 12px 16px;${isSelf ? 'cursor:pointer;' : ''}">
                    <div class="lyann-relocation-icon" style="color: #4A7C59; font-size: 1.2rem;"><i class="ph ph-map-pin"></i></div>
                    <div class="lyann-relocation-text" style="font-size: 0.88rem; color: #1E293B;">
                        <strong>${window.escapeHtmlAttr(formattedLocation)}</strong><span style="color: #64748B;">${radiusText}</span>
                    </div>
                </div>
            </div>
        `;

        // Build Portfolio ("Réalisations")
        let portfolioHTML = '';
        if (portfolioItems && portfolioItems.length > 0) {
            portfolioHTML = `
                <div class="lyann-profile-section">
                    <div class="lyann-section-header">
                        <h4 class="lyann-section-title"><i class="ph ph-images" aria-hidden="true"></i> Réalisations</h4>
                        ${isSelf ? '<button type="button" class="lyann-profile-action" onclick="window.lyannOpenAddPortfolioModal()"><i class="ph ph-plus" aria-hidden="true"></i> Ajouter</button>' : ''}
                    </div>
                    <div class="lyann-portfolio-grid" style="display: grid; grid-template-columns: repeat(auto-fill, minmax(128px, 1fr)); gap: 10px;">
                        ${portfolioItems.map(item => `
                            <div class="lyann-portfolio-card"${isSelf && /-hold\//.test(String(item.image_url || '')) ? ` data-portfolio-item="${window.escapeHtmlAttr(item.id)}" data-portfolio-src="${window.escapeHtmlAttr(item.image_url)}"` : ''} onclick="window.lyannOpenLightbox('${item.image_url.replace(/'/g, "\\'")}', '${(item.title || '').replace(/'/g, "\\'")}', '${(item.caption || '').replace(/'/g, "\\'")}')" style="cursor: pointer; border-radius: 12px; overflow: hidden; position: relative; border: 1px solid #E2E8F0;">
                                <img src="${item.image_url}" alt="${window.escapeHtmlAttr(item.title || 'Réalisation')}" class="lyann-portfolio-img" style="width: 100%; aspect-ratio: 4/3; object-fit: cover; display: block;">
                                ${item.title ? `<div style="font-size: 0.76rem; font-weight: 600; padding: 4px 8px; color: #1E293B; background: #FFF; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">${window.escapeHtmlAttr(item.title)}</div>` : ''}
                                ${isSelf && /-hold\//.test(String(item.image_url || '')) ? '<div class="lyann-portfolio-status" data-portfolio-status role="status" aria-live="polite" style="position:absolute; left:6px; bottom:30px; right:36px; font-size:0.72rem; font-weight:700; line-height:1.25; padding:4px 8px; border-radius:8px; background:#FFF8E1; color:#5B4300; border:1px solid #E8C766;">Vérification en cours…</div>' : ''}
                                ${isSelf ? `<button type="button" style="position:absolute; top:6px; right:6px; background:rgba(201,81,64,0.9); color:white; border:none; border-radius:50%; width:24px; height:24px; font-size:0.7rem; cursor:pointer; display:flex; align-items:center; justify-content:center;" onclick="event.stopPropagation(); window.lyannDeletePortfolioItem('${item.id}');"><i class="ph ph-trash"></i></button>` : ''}
                            </div>
                        `).join('')}
                    </div>
                </div>
            `;
        } else if (isSelf) {
            portfolioHTML = `
                <div class="lyann-profile-section">
                    <div class="lyann-section-header">
                        <h4 class="lyann-section-title"><i class="ph ph-images" aria-hidden="true"></i> Réalisations</h4>
                        <button type="button" class="lyann-profile-action" onclick="window.lyannOpenAddPortfolioModal()"><i class="ph ph-plus" aria-hidden="true"></i> Ajouter</button>
                    </div>
                    <div class="lyann-zero-data" onclick="window.lyannOpenAddPortfolioModal()" style="cursor:pointer; background: #F8FAFC; border: 1px dashed #CBD5E1; border-radius: 14px; padding: 16px; text-align: center;">
                        <span class="lyann-zero-data-title" style="font-size: 0.88rem; color: #475569; font-weight: 600;"><i class="ph ph-image"></i> Ajoute des réalisations pour montrer ce que tu sais faire</span>
                    </div>
                </div>
            `;
        }

        // Build Reviews ("Recommandations")
        let reviewsHTML = `
            <div class="lyann-profile-section" id="profileAvis">
                <div class="lyann-section-header" style="margin-bottom: 10px;">
                    <h4 class="lyann-section-title"><i class="ph ph-star"></i> Avis et recommandations (${reviewsCount})</h4>
                </div>
        `;
        if (reviewsList && reviewsList.length > 0) {
            reviewsHTML += reviewsList.map(r => `
                <div style="background:#FAF7F2; border:1px solid #E4DDD2; border-radius:14px; padding:12px 16px; margin-bottom:10px;">
                    <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:6px;">
                        <div style="display:flex; align-items:center; gap:8px;">
                            <div style="width:32px; height:32px; border-radius:50%; background:#E6EFE9; color:#2D6A4F; font-weight:800; display:flex; align-items:center; justify-content:center; font-size:0.8rem;">${window.escapeHtmlAttr(r.name ? r.name.charAt(0) : 'M')}</div>
                            <div>
                                <strong style="font-size:0.88rem; color:#1E293B; display:block;">${window.escapeHtmlAttr(r.name)}</strong>
                                <span style="font-size:0.75rem; color:#64748B;"><i class="ph ph-map-pin"></i> ${window.escapeHtmlAttr(r.city || 'Guadeloupe')} • ${window.escapeHtmlAttr(r.date || '')}</span>
                            </div>
                        </div>
                        <div style="color:#F59E0B; font-weight:700; font-size:0.85rem; display:flex; align-items:center; gap:3px;">
                            <i class="ph-fill ph-star"></i> ${window.escapeHtmlAttr(r.rating || '5.0')}
                        </div>
                    </div>
                    <p style="font-size:0.86rem; color:#475569; margin:0; line-height:1.4;">${window.escapeHtmlAttr(r.comment)}</p>
                </div>
            `).join('');
        } else {
            reviewsHTML += `
                <div class="lyann-zero-data" style="background: #F8FAFC; border: 1px dashed #CBD5E1; border-radius: 14px; padding: 16px; text-align: center;">
                    <span class="lyann-zero-data-title" style="font-size: 0.88rem; color: #64748B;"><i class="ph ph-chat-circle-dots"></i> Pas encore de retour</span>
                </div>
            `;
        }
        reviewsHTML += `</div>`;

        // Inject Full Layout into Modal with canonical .profile-modal-body scroller
        modalCard.innerHTML = `
            <div class="lyann-profile-topbar"><button type="button" class="modal-close-btn" id="closePublicProfileModalBtn" aria-label="Fermer le profil" onclick="if(document.getElementById('publicMemberProfileModal')) document.getElementById('publicMemberProfileModal').classList.remove('active'); document.body.style.overflow='auto'; if(window.LYANN_ROUTER&&window.LYANN_ROUTER.restorePageTab) window.LYANN_ROUTER.restorePageTab(); if(typeof window.resetProfileModalScroll==='function') window.resetProfileModalScroll();"><i class="ph ph-x" aria-hidden="true"></i></button></div>

            <div class="profile-modal-body">
                <div class="lyann-profile-hero" style="margin-bottom: 16px;">
                    <div class="lyann-profile-hero-content">
                        <div class="lyann-profile-avatar-wrapper">
                            <img src="${avatarSrc}" onerror="window.handleAvatarError(this)" alt="${safeDisplayName}" class="lyann-profile-avatar-img">
                            ${isSelf ? '<button type="button" class="lyann-avatar-edit-btn" onclick="window.lyannOpenAvatarModal()" aria-label="Changer la photo de profil"><i class="ph ph-camera" aria-hidden="true"></i></button>' : ''}
                        </div>
                        <div class="lyann-profile-hero-details">
                            <div class="lyann-profile-name-row">
                                <h3 class="lyann-profile-display-name">${safeDisplayName}</h3>
                                ${badgesHTML}
                            </div>
                            <div class="lyann-profile-location">
                                <i class="ph ph-map-pin"></i> ${window.escapeHtmlAttr(formattedLocation)}
                            </div>
                            ${pData.legal_status === 'individual' || pData.legal_status === 'professional' ? `<p class="lyann-declared-status">${window.escapeHtmlAttr(window.lyannDeclaredStatusLabel ? window.lyannDeclaredStatusLabel(pData.legal_status) : '')}. Déclaré par le membre. Ce n’est pas une vérification LYANN.</p>` : ''}
                            ${(pData.primary_activity || pData.headline) ? `<p class="lyann-profile-activity">${window.escapeHtmlAttr(pData.primary_activity || pData.headline)}</p>` : ''}
                            ${trustLineHTML}
                            ${pData.bio ? `<p class="lyann-profile-bio" style="font-size:0.9rem; color:#3F4A42; margin:8px 0; line-height:1.45;">${window.escapeHtmlAttr(pData.bio)}</p>` : (isSelf ? '<p class="lyann-profile-bio" style="font-size:0.9rem; color:#6B7280; margin:8px 0;">Une courte présentation rassure les voisins.</p>' : '')}
                            ${ctaHTML}
                        </div>
                    </div>
                </div>

                ${completionCardHTML}
                ${servicesHTML}
                ${requestsHTML}
                ${relocationHTML}
                ${portfolioHTML}
                ${reviewsHTML}
                ${isSelf ? '<div class="lyann-profile-account"><button type="button" class="btn btn-outline btn-sm btn-logout-trigger lyann-profile-logout">Se déconnecter</button></div>' : ''}
            </div>
        `;
        if (pData && pData.id && typeof window.lyannFillProfileAnnonces === 'function') {
            window.lyannFillProfileAnnonces(pData.id, isSelf);
        }
    }

    async function renderPublicReviews(member) {
        const reviewsContainer = document.getElementById('publicMemberReviewsList');
        if (!reviewsContainer) return;

        let reviews = [];

        // Try querying Supabase public.reviews if real user
        if (window.apiClient && window.apiClient.supabase && member && member.id && String(member.id).includes('-')) {
            try {
                const { data: dbReviews } = await window.apiClient.supabase
                    .from('reviews')
                    .select('*, author:profiles!author_id(first_name, last_name, avatar_url, city)')
                    .eq('target_id', member.id)
                    .order('created_at', { ascending: false });

                if (dbReviews && dbReviews.length > 0) {
                    reviews = dbReviews.map(r => ({
                        name: window.formatPublicName(r.author, null, 'Membre'),
                        city: r.author?.city || 'Guadeloupe',
                        date: new Date(r.created_at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }),
                        rating: Number(r.rating).toFixed(1),
                        comment: r.comment || 'Coup de main réalisé avec succès.'
                    }));
                }
            } catch (e) {
                console.warn('Real reviews query error:', e);
            }
        }

        if (reviews.length === 0) {
            reviewsContainer.innerHTML = `
                <div style="text-align:center; padding:32px 16px; background:#F8FAFC; border:1px dashed #CBD5E1; border-radius:16px;">
                    <i class="ph ph-chat-circle-dots" style="font-size:2rem; color:#94A3B8; margin-bottom:8px; display:block;"></i>
                    <strong style="color:#475569; display:block; font-size:0.95rem;">Pas encore de retour</strong>
                    <span style="color:#64748B; font-size:0.85rem;">Ce membre n'a pas encore reçu d'avis post-mission.</span>
                </div>
            `;
            return;
        }

        reviewsContainer.innerHTML = reviews.map(r => `
            <div class="review-card-item" style="background:#FFFFFF; border:1px solid #E6EFE9; border-radius:16px; padding:16px 20px; margin-bottom:12px; box-shadow:0 2px 8px rgba(0,0,0,0.03);">
                <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
                    <div style="display:flex; align-items:center; gap:10px;">
                        <div style="width:36px; height:36px; border-radius:50%; background:#E6EFE9; color:#2D6A4F; font-weight:800; display:flex; align-items:center; justify-content:center; font-size:0.85rem;">
                            ${r.name.charAt(0)}
                        </div>
                        <div>
                            <strong style="font-size:0.92rem; color:#1E3A2B; display:block;">${r.name}</strong>
                            <span style="font-size:0.78rem; color:#6B8577;"><i class="ph ph-map-pin"></i> ${r.city} • ${r.date}</span>
                        </div>
                    </div>
                    <div style="color:#F59E0B; font-weight:700; font-size:0.88rem; display:flex; align-items:center; gap:4px;">
                        <i class="ph-fill ph-star"></i> ${r.rating}
                    </div>
                </div>
                <p style="font-size:0.88rem; color:#334E40; margin:0; line-height:1.4;">${r.comment}</p>
            </div>
        `).join('');
    }

    function renderPublicRealizations(member) {
        if (!publicRealizationsGrid) return;

        const realizations = member.realizations && member.realizations.length > 0
            ? member.realizations
            : DEFAULT_REALIZATIONS;

        publicRealizationsGrid.innerHTML = realizations.map((item, idx) => `
            <div class="realization-card" data-project-idx="${idx}" onclick="window.LYANN_openProjectDetail(${idx})">
                <div class="realization-img-wrapper">
                    <img src="${item.coverImg || item.img}" alt="${item.title}" class="realization-img">
                    <span class="realization-tag-city">📍 ${item.city}</span>
                    ${(item.photos && item.photos.length > 1) ? '<span class="realization-photo-count" style="position:absolute;top:8px;right:8px;background:rgba(0,0,0,0.6);color:white;padding:2px 8px;border-radius:10px;font-size:0.7rem;font-weight:700;"><i class="ph ph-images"></i> ' + item.photos.length + '</span>' : ''}
                </div>
                <div class="realization-info">
                    <h5 class="realization-title">${item.title}</h5>
                    ${item.category ? '<span class="realization-category-pill">' + item.category + '</span>' : ''}
                    ${item.date ? '<span class="realization-date">' + item.date + '</span>' : ''}
                    <p class="realization-desc">${item.desc}</p>
                </div>
            </div>
        `).join('');

        // Store realizations for project detail modal
        window._currentProfileRealizations = realizations;
    }

    // ===== PROJECT DETAIL MODAL (Lightbox Multi-Photos) =====
    window.LYANN_openProjectDetail = function(idx) {
        const realizations = window._currentProfileRealizations || DEFAULT_REALIZATIONS;
        const project = realizations[idx];
        if (!project) return;

        const photos = project.photos || [project.coverImg || project.img];
        let currentPhotoIdx = 0;

        // Create or get overlay
        let overlay = document.getElementById('projectDetailOverlay');
        if (!overlay) {
            overlay = document.createElement('div');
            overlay.className = 'project-detail-overlay';
            overlay.id = 'projectDetailOverlay';
            document.body.appendChild(overlay);
        }

        const dotsHTML = photos.map((_, i) => `<button class="carousel-dot${i === 0 ? ' active' : ''}" data-dot="${i}"></button>`).join('');

        overlay.innerHTML = `
            <div class="project-detail-card">
                <button class="project-detail-close" id="closeProjectDetail"><i class="ph ph-x"></i></button>
                <div class="project-carousel" id="projectCarousel">
                    ${photos.map((p, i) => `<img src="${p}" alt="${project.title} - Photo ${i+1}" class="${i === 0 ? 'active' : ''}" data-photo-idx="${i}">`).join('')}
                    ${photos.length > 1 ? `
                        <button class="carousel-btn prev" id="carouselPrev"><i class="ph ph-caret-left"></i></button>
                        <button class="carousel-btn next" id="carouselNext"><i class="ph ph-caret-right"></i></button>
                        <div class="carousel-dots">${dotsHTML}</div>
                    ` : ''}
                    <span class="project-carousel-counter" id="carouselCounter">1 / ${photos.length}</span>
                    <button class="btn-fullscreen-photo" id="btnFullscreenPhoto"><i class="ph ph-arrows-out"></i> Plein écran</button>
                </div>
                <div class="project-detail-body">
                    <h3>${project.title}</h3>
                    <div class="project-detail-meta">
                        ${project.city ? '<span><i class="ph ph-map-pin"></i> ' + project.city + '</span>' : ''}
                        ${project.category ? '<span><i class="ph ph-tag"></i> ' + project.category + '</span>' : ''}
                        ${project.date ? '<span><i class="ph ph-calendar"></i> ' + project.date + '</span>' : ''}
                    </div>
                    <p class="project-detail-desc">${project.desc}</p>
                </div>
            </div>
        `;

        overlay.classList.add('active');
        document.body.style.overflow = 'hidden';

        function showPhoto(idx) {
            currentPhotoIdx = idx;
            overlay.querySelectorAll('.project-carousel img').forEach((img, i) => {
                img.classList.toggle('active', i === idx);
            });
            overlay.querySelectorAll('.carousel-dot').forEach((dot, i) => {
                dot.classList.toggle('active', i === idx);
            });
            const counter = overlay.querySelector('#carouselCounter');
            if (counter) counter.textContent = (idx + 1) + ' / ' + photos.length;
        }

        // Navigation
        const prevBtn = overlay.querySelector('#carouselPrev');
        const nextBtn = overlay.querySelector('#carouselNext');
        if (prevBtn) prevBtn.onclick = () => showPhoto((currentPhotoIdx - 1 + photos.length) % photos.length);
        if (nextBtn) nextBtn.onclick = () => showPhoto((currentPhotoIdx + 1) % photos.length);

        // Dots
        overlay.querySelectorAll('.carousel-dot').forEach(dot => {
            dot.onclick = () => showPhoto(parseInt(dot.dataset.dot));
        });

        // Swipe mobile
        let touchStartX = 0;
        const carousel = overlay.querySelector('#projectCarousel');
        if (carousel) {
            carousel.addEventListener('touchstart', (e) => { touchStartX = e.touches[0].clientX; }, { passive: true });
            carousel.addEventListener('touchend', (e) => {
                const diff = touchStartX - e.changedTouches[0].clientX;
                if (Math.abs(diff) > 50) {
                    if (diff > 0) showPhoto((currentPhotoIdx + 1) % photos.length);
                    else showPhoto((currentPhotoIdx - 1 + photos.length) % photos.length);
                }
            });
        }

        // Fullscreen
        const fsBtn = overlay.querySelector('#btnFullscreenPhoto');
        if (fsBtn) {
            fsBtn.onclick = () => {
                let fsOverlay = document.getElementById('fullscreenPhotoOverlay');
                if (!fsOverlay) {
                    fsOverlay = document.createElement('div');
                    fsOverlay.className = 'fullscreen-photo-overlay';
                    fsOverlay.id = 'fullscreenPhotoOverlay';
                    document.body.appendChild(fsOverlay);
                }
                fsOverlay.innerHTML = '<img src="' + photos[currentPhotoIdx] + '" alt="Plein écran">';
                fsOverlay.classList.add('active');
                fsOverlay.onclick = () => fsOverlay.classList.remove('active');
            };
        }

        // Close
        overlay.querySelector('#closeProjectDetail').onclick = () => {
            overlay.classList.remove('active');
            document.body.style.overflow = '';
        };
        overlay.addEventListener('click', (e) => {
            if (e.target === overlay) {
                overlay.classList.remove('active');
                document.body.style.overflow = '';
            }
        });
    };

    function renderMyDashboardRealizations() {
        const myRealizationsGrid = document.getElementById('myRealizationsGrid');
        if (!myRealizationsGrid) return;

        myRealizationsGrid.innerHTML = DEFAULT_REALIZATIONS.map((item, idx) => `
            <div class="realization-card" onclick="window.LYANN_openProjectDetail(${idx})">
                <div class="realization-img-wrapper">
                    <img src="${item.coverImg || item.img}" alt="${item.title}" class="realization-img">
                    <span class="realization-tag-city">📍 ${item.city}</span>
                    ${(item.photos && item.photos.length > 1) ? '<span class="realization-photo-count" style="position:absolute;top:8px;right:8px;background:rgba(0,0,0,0.6);color:white;padding:2px 8px;border-radius:10px;font-size:0.7rem;font-weight:700;"><i class="ph ph-images"></i> ' + item.photos.length + '</span>' : ''}
                </div>
                <div class="realization-info">
                    <h5 class="realization-title">${item.title}</h5>
                    ${item.category ? '<span class="realization-category-pill">' + item.category + '</span>' : ''}
                    <p class="realization-desc">${item.desc}</p>
                </div>
            </div>
        `).join('');

        window._currentProfileRealizations = DEFAULT_REALIZATIONS;
    }

    // Attach profile click events to search results and talents cards
    document.addEventListener('click', (e) => {
        const viewProfileBtn = e.target.closest('.view-member-profile-btn');
        if (viewProfileBtn) {
            const memberId = viewProfileBtn.getAttribute('data-member-id');
            openPublicMemberProfile(memberId);
        }

        const talentCard = e.target.closest('.talent-card');
        if (talentCard && !e.target.closest('a') && !e.target.closest('button')) {
            const memberId = talentCard.getAttribute('data-member-id') || 1;
            openPublicMemberProfile(memberId);
        }
    });

    if (closePublicProfileModalBtn) {
        closePublicProfileModalBtn.addEventListener('click', () => {
            if (publicMemberProfileModal) {
                publicMemberProfileModal.classList.remove('active');
                document.body.style.overflow = '';
            }
        });
    }

    // Recommend button — 1 recommandation unique par utilisateur (toggle)
    if (recommendMemberBtn) {
        recommendMemberBtn.addEventListener('click', () => {
            if (!currentVisitingMember) return;
            
            // Empêcher de se recommander soi-même (userId simulé = 0)
            const simulatedUserId = 0;
            if (currentVisitingMember.id === simulatedUserId) return;

            const myRecos = JSON.parse(safeStorage.getItem('lyann_my_recommendations') || '[]');
            let currentCount = parseInt(recommendCountBadge.textContent, 10) || 0;

            if (myRecos.includes(currentVisitingMember.id)) {
                // Déjà recommandé → retirer
                myRecos.splice(myRecos.indexOf(currentVisitingMember.id), 1);
                currentCount = Math.max(0, currentCount - 1);
                memberRecommendations[currentVisitingMember.id] = currentCount;
                recommendCountBadge.textContent = currentCount;
                recommendMemberBtn.classList.remove('liked');
            } else {
                // Nouvelle recommandation
                myRecos.push(currentVisitingMember.id);
                currentCount++;
                memberRecommendations[currentVisitingMember.id] = currentCount;
                recommendCountBadge.textContent = currentCount;
                recommendMemberBtn.classList.add('liked');
            }
            safeStorage.setItem('lyann_my_recommendations', JSON.stringify(myRecos));
        });
    }

    // Direct contact from public profile -> Open Live Chat Direct
    if (publicContactBtn) {
        publicContactBtn.addEventListener('click', () => {
            if (currentVisitingMember) {
                if (publicMemberProfileModal) publicMemberProfileModal.classList.remove('active');
                window.LYANN_ROUTER?.go?.('messages', {
                    contactId: currentVisitingMember.id || currentVisitingMember.user_id,
                    name: currentVisitingMember.name
                });
            }
        });
    }

    // Share profile — owned by window.shareProfile (OS sheet + chat LYANN).

    // Public tabs switcher
    const publicTabBtns = document.querySelectorAll('.public-tab-btn');
    const publicTabContents = document.querySelectorAll('.public-tab-content');

    publicTabBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            const targetTab = btn.getAttribute('data-public-tab');
            publicTabBtns.forEach(b => b.classList.remove('active'));
            publicTabContents.forEach(c => c.classList.remove('active'));
            btn.classList.add('active');
            const targetEl = document.getElementById(targetTab);
            if (targetEl) targetEl.classList.add('active');
        });
    });

    // Add Realization Handlers
    if (openAddRealizationBtn) {
        openAddRealizationBtn.addEventListener('click', () => {
            if (addRealizationModal) {
                addRealizationModal.classList.add('active');
            }
        });
    }

    if (closeAddRealizationModalBtn) {
        closeAddRealizationModalBtn.addEventListener('click', () => {
            if (addRealizationModal) {
                addRealizationModal.classList.remove('active');
            }
        });
    }

    if (triggerFileInputBtn && realizationFileInput) {
        triggerFileInputBtn.addEventListener('click', async (e) => {
            if (isNativePlatform()) {
                e.preventDefault();
                const photo = await getPhotoNative();
                if (photo) {
                    const imgPreview = realizationImagePreview.querySelector('img');
                    if (imgPreview) imgPreview.src = photo;
                    realizationImagePreview.style.display = 'block';
                }
            } else {
                realizationFileInput.click();
            }
        });
    }

    if (realizationFileInput) {
        realizationFileInput.addEventListener('change', (e) => {
            const file = e.target.files[0];
            if (file) {
                const reader = new FileReader();
                reader.onload = (event) => {
                    const imgPreview = realizationImagePreview.querySelector('img');
                    if (imgPreview) imgPreview.src = event.target.result;
                    realizationImagePreview.style.display = 'block';
                };
                reader.readAsDataURL(file);
            }
        });
    }

    if (realizationImageUrl) {
        realizationImageUrl.addEventListener('input', () => {
            const url = realizationImageUrl.value.trim();
            if (url) {
                const imgPreview = realizationImagePreview.querySelector('img');
                if (imgPreview) imgPreview.src = url;
                realizationImagePreview.style.display = 'block';
            }
        });
    }

    if (addRealizationForm) {
        addRealizationForm.addEventListener('submit', (e) => {
            e.preventDefault();
            const title = document.getElementById('realizationTitle')?.value || 'Nouvelle Réalisation';
            const city = document.getElementById('realizationCity')?.value || 'Baie-Mahault';
            const desc = document.getElementById('realizationDesc')?.value || 'Projet réalisé avec soin.';
            const imgPreview = realizationImagePreview.querySelector('img');
            const imgSrc = imgPreview?.src || 'https://images.unsplash.com/photo-1584622650111-993a426fbf0a?auto=format&fit=crop&w=600&q=80';

            DEFAULT_REALIZATIONS.unshift({ title, city, img: imgSrc, desc });
            renderMyDashboardRealizations();

            if (addRealizationModal) addRealizationModal.classList.remove('active');
            window.lyannAlert('🎉 Votre réalisation a été publiée avec succès sur votre profil LYANN !');
            addRealizationForm.reset();
            realizationImagePreview.style.display = 'none';
        });
    }

    // ==========================================================================
    // DESTINATION ET INTERACTIONS DE TOUS LES BOUTONS DU SITE
    // ==========================================================================

    // 1. Clic sur les tuiles de catégories -> Redirige vers la page dédiée Recherche results.html
    document.querySelectorAll('.category-card-trigger').forEach(card => {
        card.addEventListener('click', (e) => {
            e.preventDefault();
            const cat = card.getAttribute('data-category');
            if (cat) {
                window.location.href = `results.html?category=${encodeURIComponent(cat)}`;
            }
        });
    });

    // 2. Cartes talents de l'accueil : profils réels les mieux notés, fiche publique au clic.
    const talentsGrid = document.querySelector('.talents-grid');
    if (talentsGrid) {
        talentsGrid.addEventListener('click', (e) => {
            const card = e.target.closest('.talent-card-trigger');
            if (!card) return;
            e.preventDefault();
            const memberId = card.getAttribute('data-member-id');
            if (memberId && window.isUUID && window.isUUID(memberId)) {
                openPublicMemberProfile(memberId);
            } else {
                const query = card.getAttribute('data-explorer-query') || '';
                if (window.LYANN_ROUTER) window.LYANN_ROUTER.go('explorer', { query });
                else window.location.href = `results.html?query=${encodeURIComponent(query)}`;
            }
        });
        hydrateHomeTalents(talentsGrid).catch((err) => console.warn('[HOME] talents hydration skipped', err));
    }

    async function hydrateHomeTalents(grid) {
        const client = window.LYANN_API_CLIENT && window.LYANN_API_CLIENT.supabase;
        if (!client) return;
        const { data, error } = await client
            .from('public_profiles')
            .select('id,first_name,last_name,city,bio,avatar_url,average_rating,reviews_count')
            .not('avatar_url', 'is', null)
            .limit(100);
        if (error || !data) return;
        const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
        const catalog = window.LYANN_MAISON_CATALOG || [];
        const ranked = data.map((p) => {
            const seed = catalog.find((m) => norm(m.first_name) === norm(p.first_name) && norm(m.last_name).charAt(0) === norm(p.last_name).charAt(0)) || null;
            const rating = Number(p.average_rating) || Number(seed && seed.rating) || 0;
            const reviews = Number(p.reviews_count) || Number(seed && seed.reviews_count) || 0;
            const bio = String((seed && seed.bio) || p.bio || '').replace(/^«\s*|\s*»$/g, '').trim();
            return { p, seed, rating, reviews, bio };
        }).filter((x) => x.rating >= 4.5 && x.reviews > 0 && x.bio)
          .sort((a, b) => (b.rating - a.rating) || (b.reviews - a.reviews))
          .slice(0, 3);
        if (ranked.length < 3) return;
        const esc = window.escapeHtmlAttr;
        grid.innerHTML = ranked.map(({ p, seed, rating: score, reviews, bio }) => {
            const lastInitial = p.last_name ? ` ${String(p.last_name).charAt(0).toUpperCase()}.` : '';
            const name = `${p.first_name || 'Lyanneur'}${lastInitial}`;
            const rating = score.toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
            const shortBio = bio.length > 140 ? `${bio.slice(0, 137)}…` : bio;
            const role = [((seed && seed.skills) || []).slice(0, 2).join(' & '), p.city].filter(Boolean).join(' · ');
            const reviewsLabel = reviews;
            return `
                <div class="talent-card talent-card-trigger" data-member-id="${esc(p.id)}" role="button" tabindex="0" aria-label="Voir le profil de ${esc(name)}" style="cursor: pointer;">
                    <div class="talent-photo"><img src="${esc(p.avatar_url)}" alt="${esc(name)}" loading="lazy" width="120" height="120"></div>
                    <h3>${esc(name)}</h3>
                    <span class="talent-role">${esc(role)}</span>
                    <div class="talent-stars" aria-label="Note ${esc(rating)} sur 5"><i class="ph-fill ph-star" style="color:#F59E0B;"></i> ${esc(rating)} · ${esc(reviewsLabel)} avis</div>
                    <blockquote>« ${esc(shortBio)} »</blockquote>
                </div>`;
        }).join('');
    }

    // 3. Gestionnaire FAQ Accordéon
    document.querySelectorAll('.faq-question').forEach(btn => {
        btn.addEventListener('click', () => {
            const item = btn.closest('.faq-item');
            if (item) {
                item.classList.toggle('active');
            }
        });
    });

    // 4. Modales Légales (Confidentialité, Conditions, Contact)
    const privacyModal = document.getElementById('privacyModal');
    const termsModal = document.getElementById('termsModal');
    const contactModal = document.getElementById('contactModal');

    document.querySelectorAll('.open-privacy-trigger').forEach(el => {
        el.addEventListener('click', (e) => {
            e.preventDefault();
            if (privacyModal) privacyModal.classList.add('active');
        });
    });

    document.querySelectorAll('.open-terms-trigger').forEach(el => {
        el.addEventListener('click', (e) => {
            e.preventDefault();
            if (termsModal) termsModal.classList.add('active');
        });
    });

    document.querySelectorAll('.open-contact-trigger').forEach(el => {
        el.addEventListener('click', (e) => {
            e.preventDefault();
            if (contactModal) contactModal.classList.add('active');
        });
    });

    document.getElementById('closePrivacyModalBtn')?.addEventListener('click', () => {
        if (privacyModal) privacyModal.classList.remove('active');
    });

    document.getElementById('closeTermsModalBtn')?.addEventListener('click', () => {
        if (termsModal) termsModal.classList.remove('active');
    });

    document.getElementById('closeContactModalBtn')?.addEventListener('click', () => {
        if (contactModal) contactModal.classList.remove('active');
    });

    function ensureCookiePrefsModal() {
        if (document.getElementById('cookiePrefsModal')) return document.getElementById('cookiePrefsModal');
        const overlay = document.createElement('div');
        overlay.className = 'modal-overlay cookie-prefs-modal';
        overlay.id = 'cookiePrefsModal';
        overlay.innerHTML = `
            <div class="modal-card" style="max-width: 480px;">
                <button class="modal-close-btn" type="button" id="closeCookiePrefsBtn" aria-label="Fermer"><i class="ph ph-x"></i></button>
                <div class="modal-header">
                    <span style="font-weight:800;color:#4A7C59;"><i class="ph ph-cookie"></i> Cookies & traceurs</span>
                    <h3 class="step-title" style="font-size:1.3rem;margin-top:6px;">Gérer mes cookies</h3>
                </div>
                <div class="modal-body">
                    <div class="cookie-pref-row">
                        <div><strong>Nécessaires</strong><p style="margin:4px 0 0;color:var(--text-muted);font-size:0.85rem;">Authentification, sécurité et fonctionnement de LYANN.</p></div>
                        <span style="font-weight:800;color:var(--primary-dark);">Toujours actifs</span>
                    </div>
                    <div class="cookie-pref-row">
                        <div><strong>Mesure d’audience</strong><p style="margin:4px 0 0;color:var(--text-muted);font-size:0.85rem;">Statistiques anonymisées, uniquement avec votre accord.</p></div>
                        <input type="checkbox" id="cookiePrefAudience" style="accent-color: var(--primary); width:18px;height:18px;">
                    </div>
                    <p style="margin-top:12px;font-size:0.85rem;"><a href="legal.html#cookies">Consulter la politique relative aux cookies</a></p>
                    <div style="display:flex;gap:8px;margin-top:16px;flex-wrap:wrap;">
                        <button type="button" class="btn btn-outline" id="cookiePrefRefuse">Tout refuser</button>
                        <button type="button" class="btn btn-outline" id="cookiePrefAccept">Tout accepter</button>
                        <button type="button" class="btn btn-primary" id="cookiePrefSave">Enregistrer</button>
                    </div>
                </div>
            </div>
        `;
        document.body.appendChild(overlay);
        const load = () => {
            try {
                const saved = JSON.parse(localStorage.getItem('lyann_cookie_prefs') || '{}');
                overlay.querySelector('#cookiePrefAudience').checked = saved.audience === true;
            } catch (err) {}
        };
        const persist = (audience) => {
            localStorage.setItem('lyann_cookie_prefs', JSON.stringify({ necessary: true, audience: !!audience, updatedAt: new Date().toISOString() }));
            overlay.classList.remove('active');
        };
        overlay.querySelector('#closeCookiePrefsBtn').addEventListener('click', () => overlay.classList.remove('active'));
        overlay.querySelector('#cookiePrefRefuse').addEventListener('click', () => persist(false));
        overlay.querySelector('#cookiePrefAccept').addEventListener('click', () => persist(true));
        overlay.querySelector('#cookiePrefSave').addEventListener('click', () => persist(overlay.querySelector('#cookiePrefAudience').checked));
        overlay.addEventListener('click', (ev) => { if (ev.target === overlay) overlay.classList.remove('active'); });
        load();
        return overlay;
    }
    window.openLyannCookiePrefs = function () {
        const modal = ensureCookiePrefsModal();
        modal.classList.add('active');
    };
    document.addEventListener('click', (ev) => {
        if (ev.target.closest('.open-cookie-prefs-trigger')) {
            ev.preventDefault();
            window.openLyannCookiePrefs();
        }
    });

    // Formulaire de contact
    document.getElementById('contactForm')?.addEventListener('submit', (e) => {
        e.preventDefault();
        if (contactModal) contactModal.classList.remove('active');
        window.lyannAlert('📩 Votre message a été transmis avec succès à l\'équipe LYANN ! Nous vous répondrons sous 24h.');
        e.target.reset();
    });

    // Bouton "Ouvrir les Paramètres Détaillés" dans l'ancien dashboard
    document.getElementById('btnOpenFullSettings')?.addEventListener('click', () => {
        // Ferme l'ancien profileDashboardModal s'il est ouvert
        const oldModal = document.getElementById('profileDashboardModal');
        if (oldModal) oldModal.classList.remove('active');
        // Ouvre le nouveau userAccountModal sur l'onglet Réglages
        if (typeof openAccountTab === 'function') {
            openAccountTab('tab-acc-settings-sec');
        }
    });



    // --- GESTION DE LA MODALE TOUTES LES CATÉGORIES & PROPOSITION D'ACTIVITÉ ---
    const allCategoriesModal = document.getElementById('allCategoriesModal');
    const openAllCategoriesBtn = document.getElementById('openAllCategoriesBtn');
    const closeAllCategoriesModalBtn = document.getElementById('closeAllCategoriesModalBtn');
    const mobileCategorySelect = document.getElementById('mobileCategorySelect');
    const proposeActivityForm = document.getElementById('proposeActivityForm');
    const proposeSuccessMsg = document.getElementById('proposeSuccessMsg');

    if (openAllCategoriesBtn) {
        openAllCategoriesBtn.addEventListener('click', (e) => {
            e.preventDefault();
            if (allCategoriesModal) allCategoriesModal.classList.add('active');
        });
    }

    if (closeAllCategoriesModalBtn) {
        closeAllCategoriesModalBtn.addEventListener('click', () => {
            if (allCategoriesModal) allCategoriesModal.classList.remove('active');
        });
    }

    // Sélection via le menu déroulant mobile
    if (mobileCategorySelect) {
        mobileCategorySelect.addEventListener('change', (e) => {
            const val = e.target.value;
            if (!val) return;

            if (val === 'open-modal-all') {
                if (allCategoriesModal) allCategoriesModal.classList.add('active');
                mobileCategorySelect.value = '';
            } else {
                window.location.href = `results.html?category=${encodeURIComponent(val)}`;
                mobileCategorySelect.value = '';
            }
        });
    }

    // Soumission du formulaire de proposition d'activité
    if (proposeActivityForm) {
        proposeActivityForm.addEventListener('submit', (e) => {
            e.preventDefault();
            const activityInput = document.getElementById('proposeActivityName');
            if (activityInput && activityInput.value.trim()) {
                if (proposeSuccessMsg) {
                    proposeSuccessMsg.style.display = 'flex';
                }
                proposeActivityForm.reset();
                setTimeout(() => {
                    if (proposeSuccessMsg) proposeSuccessMsg.style.display = 'none';
                    if (allCategoriesModal) allCategoriesModal.classList.remove('active');
                }, 3500);
            }
        });
    }

    // ==========================================================================
    // GESTION CANONIQUE DES CARTES TARIFAIRES & ABONNEMENTS (4 FORMULES LYANN)
    // ==========================================================================
    window.openSubscriptionDetailModal = function(planCode) {
        window.LYANN_BUSINESS.openPlan(String(planCode || 'FREE').toUpperCase());
    };

    window.closeSubscriptionDetailModal = function(options) {
        const modal = document.getElementById('modalSubscriptionDetail');
        const requireCgv = options && options.requireCgv;
        const cgv = modal && modal.querySelector('#subAcceptCgv');
        if (requireCgv && cgv && !cgv.checked) {
            if (window.lyannAlert) window.lyannAlert('Pour continuer, acceptez les Conditions générales de vente et les informations précontractuelles.');
            else alert('Pour continuer, acceptez les Conditions générales de vente et les informations précontractuelles.');
            return;
        }
        if (modal) {
            modal.style.display = 'none';
            modal.classList.remove('active');
            document.body.style.overflow = '';
        }
    };

    // Canonical Shared Event Delegation for Pricing Cards and CTAs (Web + Mobile)
    function handlePricingAction(e) {
        const cta = e.target.closest('[data-plan-cta], .btn-plan-lyanneur, .btn-plan-plus, .btn-plan-ultime, .btn-plan-pro');
        const card = e.target.closest('.pricing-card');

        if (!cta && !card) return;

        let rawPlan = null;
        if (cta) {
            rawPlan = cta.getAttribute('data-plan-cta') || cta.getAttribute('data-plan');
        }
        if (!rawPlan && card) {
            rawPlan = card.getAttribute('data-plan');
        }

        let planCode = String(rawPlan || '').toUpperCase();
        if (!planCode || planCode === 'NULL' || planCode === 'UNDEFINED') {
            const targetEl = cta || card;
            if (targetEl.classList.contains('plan-plus') || targetEl.classList.contains('btn-plan-plus')) planCode = 'PLUS';
            else if (targetEl.classList.contains('plan-ultime') || targetEl.classList.contains('btn-plan-ultime')) planCode = 'ULTIME';
            else if (targetEl.classList.contains('plan-pro') || targetEl.classList.contains('btn-plan-pro')) planCode = 'PRO';
            else if (targetEl.classList.contains('plan-lyanneur') || targetEl.classList.contains('btn-plan-lyanneur')) planCode = 'FREE';
        }

        if (!planCode) return;

        e.preventDefault();
        if (cta) e.stopPropagation();

        if (planCode === 'FREE' && !document.body.classList.contains('user-is-logged-in')) {
            const signup = document.querySelector('.open-signup-trigger');
            if (signup) signup.click();
            return;
        }

        const billingInput = document.getElementById('billingToggleInput');
        const period = (billingInput && billingInput.checked) ? 'YEARLY' : 'MONTHLY';
        console.log(`[REAL_WEB_PRICING_CLICK] target=${e.target.tagName} plan=${planCode} period=${period}`);
        window.openSubscriptionDetailModal(planCode, period);
    }

    document.addEventListener('click', handlePricingAction, false);

    document.addEventListener('keydown', function(e) {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        const target = e.target.closest('[data-plan-cta], .pricing-card[data-plan], .btn-plan-lyanneur, .btn-plan-plus, .btn-plan-ultime, .btn-plan-pro');
        if (!target) return;
        e.preventDefault();
        const cta = e.target.closest('[data-plan-cta], .btn-plan-lyanneur, .btn-plan-plus, .btn-plan-ultime, .btn-plan-pro');
        const card = e.target.closest('.pricing-card');
        const element = cta || card;
        let planCode = String(element.getAttribute('data-plan-cta') || element.getAttribute('data-plan') || '').toUpperCase();
        if (!planCode) {
            if (element.classList.contains('plan-plus') || element.classList.contains('btn-plan-plus')) planCode = 'PLUS';
            else if (element.classList.contains('plan-ultime') || element.classList.contains('btn-plan-ultime')) planCode = 'ULTIME';
            else if (element.classList.contains('plan-pro') || element.classList.contains('btn-plan-pro')) planCode = 'PRO';
            else planCode = 'FREE';
        }
        const billingInput = document.getElementById('billingToggleInput');
        const period = (billingInput && billingInput.checked) ? 'YEARLY' : 'MONTHLY';
        console.log(`[PricingKeyboard] plan=${planCode} period=${period} key=${e.key}`);
        window.openSubscriptionDetailModal(planCode, period);
    }, false);

    function initPricingPageLogic() {
        window.__LYANN_PRICING_INIT = true;
        const billingToggleInput = document.getElementById('billingToggleInput');
        const monthlyBillingLabel = document.getElementById('monthlyBillingLabel');
        const yearlyBillingLabel = document.getElementById('yearlyBillingLabel');
        const cards = document.querySelectorAll('.pricing-card[data-plan]');
        const closeBtn = document.getElementById('closeSubDetailBtn');
        const closeBtnBottom = document.getElementById('btnSubDetailClose');
        const modal = document.getElementById('modalSubscriptionDetail');

        if (closeBtn) closeBtn.addEventListener('click', () => window.closeSubscriptionDetailModal());
        if (closeBtnBottom) closeBtnBottom.addEventListener('click', () => window.closeSubscriptionDetailModal({ requireCgv: true }));
        if (modal) {
            modal.addEventListener('click', (e) => {
                if (e.target === modal) window.closeSubscriptionDetailModal();
            });
        }

        if (!cards || cards.length === 0) return;

        function getSelectedBillingPeriod() {
            return (billingToggleInput && billingToggleInput.checked) ? 'YEARLY' : 'MONTHLY';
        }

        function updatePricingDisplay() {
            const isYearly = getSelectedBillingPeriod() === 'YEARLY';

            if (monthlyBillingLabel) monthlyBillingLabel.classList.toggle('active', !isYearly);
            if (yearlyBillingLabel) yearlyBillingLabel.classList.toggle('active', isYearly);

            cards.forEach(card => {
                const planCode = card.getAttribute('data-plan');
                const priceValEl = card.querySelector('.price-val');
                const pricePeriodEl = card.querySelector('.price-period');

                if (!priceValEl || !pricePeriodEl) return;

                if (planCode === 'FREE') {
                    priceValEl.textContent = 'Gratuit';
                    pricePeriodEl.textContent = '/ 0 € pour toujours';
                } else if (planCode === 'PLUS') {
                    priceValEl.textContent = '7,90 €';
                    pricePeriodEl.textContent = isYearly ? '/ an' : '/ mois';
                } else if (planCode === 'ULTIME') {
                    priceValEl.textContent = '19,90 €';
                    pricePeriodEl.textContent = isYearly ? '/ an' : '/ mois';
                } else if (planCode === 'PRO') {
                    priceValEl.textContent = 'Sur demande';
                    pricePeriodEl.textContent = isYearly ? '/ an' : '/ mois';
                }
            });
        }

        if (billingToggleInput) {
            billingToggleInput.addEventListener('change', updatePricingDisplay);
        }
        updatePricingDisplay();

        const freeCta = document.querySelector('[data-plan-cta="FREE"]');
        if (freeCta) {
            const loggedIn = document.body.classList.contains('user-is-logged-in');
            freeCta.textContent = loggedIn ? 'Offre actuelle' : 'Commencer gratuitement';
        }
        const showPaidBtn = document.getElementById('btnShowPaidPlans');
        if (showPaidBtn) {
            showPaidBtn.addEventListener('click', (event) => {
                event.preventDefault();
                event.stopPropagation();
                document.body.classList.add('show-paid-plans');
            });
        }
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initPricingPageLogic);
    } else {
        initPricingPageLogic();
    }

    // ==========================================================================
    // MOTEUR EN DIRECT DU BOKANTAJ (POSTER UN LYANN & ÉCHOS DU QUARTIER)
    // ==========================================================================
    // ==========================================================================
    // MOTEUR EN DIRECT DU BOKANTAJ (POSTER UN LYANN & ÉCHOS DU QUARTIER)
    // ==========================================================================
    const INITIAL_FLASH_POSTS = [];

    let currentFlashPosts = [];
    let activeFeedTypeFilter = 'all';
    let activeFeedTerritoryFilter = 'all';
    let bokantajSortMode = 'recent';
    let bokantajHasMore = false;
    let bokantajCursor = null;
    let bokantajLoadGen = 0;
    let bokantajPaging = false;
    let bokantajLocationAsked = false;
    const bokantajFilters = { types: [], zone: 'all', radiusKm: 5, commune: '', period: 'all' };
    const BOKANTAJ_TERRITORIES = ['all', 'guadeloupe', 'martinique', 'guyane', 'reunion', 'saint-martin'];
    const BOKANTAJ_TERRITORY_STORAGE = 'lyann_bokantaj_territory';
    let bokantajTerritory = 'all';
    let bokantajTerritoryReady = null;

    function storedBokantajTerritory() {
        try {
            const value = sessionStorage.getItem(BOKANTAJ_TERRITORY_STORAGE);
            return BOKANTAJ_TERRITORIES.includes(value) ? value : '';
        } catch (_) {
            return '';
        }
    }

    function rememberBokantajTerritory(key) {
        try {
            if (BOKANTAJ_TERRITORIES.includes(key)) sessionStorage.setItem(BOKANTAJ_TERRITORY_STORAGE, key);
        } catch (_) {}
    }

    function clearBokantajTerritoryChoice() {
        try { sessionStorage.removeItem(BOKANTAJ_TERRITORY_STORAGE); } catch (_) {}
    }

    async function resolveBokantajTerritory() {
        const chosen = storedBokantajTerritory();
        if (chosen) return chosen;
        let profile = window.LYANN_CURRENT_USER_PROFILE;
        if (!profile?.territory) {
            try {
                const session = typeof getActiveSupabaseSession === 'function' ? await getActiveSupabaseSession() : null;
                if (session?.user?.id && window.LYANN_API_CLIENT?.getProfile) {
                    const result = await Promise.race([
                        window.LYANN_API_CLIENT.getProfile(session.user.id),
                        new Promise((resolve) => setTimeout(() => resolve(null), 2500))
                    ]);
                    if (result?.data) {
                        profile = result.data;
                        window.LYANN_CURRENT_USER_PROFILE = profile;
                    }
                }
            } catch (_) {}
        }
        const key = window.LYANN_BOKANTAJ_QUERY?.territoryKeyFromLabel?.(profile?.territory);
        return key || 'all';
    }

    function bokantajTerritoryPromise() {
        if (!bokantajTerritoryReady) {
            bokantajTerritoryReady = resolveBokantajTerritory().then((key) => {
                const chosen = storedBokantajTerritory();
                bokantajTerritory = chosen || key || 'all';
                const feedSelect = document.getElementById('bokantajTerritoryFilter');
                if (feedSelect) feedSelect.value = bokantajTerritory;
                if (bokantajTerritory !== 'all') window.LYANN_BOKANTAJ_MAP?.setTerritory?.(bokantajTerritory);
                return bokantajTerritory;
            });
        }
        return bokantajTerritoryReady;
    }

    window.LYANN_BOKANTAJ_PLACE = {
        ready() { return bokantajTerritoryPromise(); },
        current() { return bokantajTerritory; },
        choose(key, source) {
            if (!BOKANTAJ_TERRITORIES.includes(key)) return;
            const changed = key !== bokantajTerritory;
            bokantajTerritory = key;
            if (source === 'feed' || source === 'map') rememberBokantajTerritory(key);
            if (source === 'logout') clearBokantajTerritoryChoice();
            const feedSelect = document.getElementById('bokantajTerritoryFilter');
            if (feedSelect && feedSelect.value !== key) feedSelect.value = key;
            if (source === 'logout') window.LYANN_BOKANTAJ_MAP?.setTerritory?.('guadeloupe');
            else if (source !== 'map' && key !== 'all') window.LYANN_BOKANTAJ_MAP?.setTerritory?.(key);
            if (changed && typeof window.loadBokantajFeedFromSupabase === 'function') {
                window.loadBokantajFeedFromSupabase({ force: true });
            }
        }
    };
    let attachedPhotos = [];
    let attachedPhotoFiles = [];
    let attachedVideo = null;
    let attachedVideoFile = null;
    let videoAttachFailed = false;
    let videoPicked = false;
    let videoPreparePromise = null;
    const VIDEO_PREPARE_WAIT_MS = 160000;
    let attachedPosterBlob = null;
    let pendingTrimFile = null;
    let bokantajFeedState = 'LOADING'; // 'LOADING' | 'ERROR' | 'EMPTY' | 'READY'

    const flashFeedContainer = document.getElementById('flashFeedContainer');
    const createFlashForm = document.getElementById('createFlashForm');
    const flashContentInput = document.getElementById('flashContentInput');
    const flashCharCount = document.getElementById('flashCharCount');
    const feedTerritoryFilterSelect = document.getElementById('feedTerritoryFilterSelect');
    const feedPills = document.querySelectorAll('.feed-pill');

    const flashPhotoInput = document.getElementById('flashPhotoInput');
    const flashVideoInput = document.getElementById('flashVideoInput');
    const flashMediaPreviewContainer = document.getElementById('flashMediaPreviewContainer');
    const mediaUploadBadge = document.getElementById('mediaUploadBadge');

    window.renderTalentsSidebar = async function() {
        const container = document.getElementById('topTalentsSidebarContainer');
        if (!container) return;
        container.dataset.state = 'LOADING';
        try {
            const profiles = await window.LYANN_EXPLORER_REPOSITORY.load();
            const talents = profiles.filter(p => p.services.length)
                .sort((a,b) => a.name.localeCompare(b.name, 'fr')).slice(0,3);
            container.dataset.state = talents.length ? 'SUCCESS' : 'EMPTY';
            const escape = window.escapeHtmlAttr;
            container.innerHTML = talents.length ? talents.map(p => `
                <button type="button" class="top-talent-item view-member-profile-btn" data-member-id="${escape(p.id)}" style="width:100%;min-height:44px;border:0;background:none;text-align:left;cursor:pointer;">
                    <div class="talent-avatar-sm"><img src="${escape(p.avatar)}" alt="" onerror="window.handleAvatarError(this)"></div>
                    <div class="talent-mini-info">
                        <strong>${escape(p.name)}</strong>
                        <span>${escape([p.services[0].title,p.city || p.territory].filter(Boolean).join(' • '))}</span>
                    </div>
                </button>`).join('') : '<p>Aucun service publié pour le moment.</p>';
        } catch (error) {
            container.dataset.state = 'ERROR';
            container.innerHTML = '<p>Les Lyanneurs sont momentanément indisponibles.</p>';
            console.warn('[BOKANTAJ] Talents discovery failed', error);
        }
    };

    let bokantajFeedLoading = false;
    function keepOwnPendingPosts(next, previous) {
        let pendingIds = [];
        try { pendingIds = JSON.parse(sessionStorage.getItem('lyann_pending_posts') || '[]'); } catch (err) { pendingIds = []; }
        if (!Array.isArray(pendingIds) || !pendingIds.length) return next;
        const have = new Set(next.map((post) => post && post.id));
        const extras = (previous || []).filter((post) => post && pendingIds.includes(post.id) && !have.has(post.id));
        return extras.length ? extras.concat(next) : next;
    }

    function flashFeedSignature(posts) {
        return (Array.isArray(posts) ? posts : []).map((post) => {
            if (!post || !post.id) return '';
            return `${post.id}:${post.moderation_status || post.public_moderation_status || ''}`;
        }).join('|');
    }

    window.loadBokantajFeedFromSupabase = async function(options = {}) {
        const gen = ++bokantajLoadGen;
        bokantajFeedLoading = true;
        const quiet = options.background === true && bokantajFeedState === 'READY' && currentFlashPosts.length > 0;
        const previousPublicIds = currentFlashPosts.map((post) => post && post.id).filter(Boolean);
        const previousSignature = flashFeedSignature(currentFlashPosts);
        const previousPosts = currentFlashPosts.slice();
        console.log("[BOKANTAJ] init start");
        const isExplicitDemoMode = typeof window !== 'undefined' && (
            window.LYANN_FORCE_DEMO_DATA === true ||
            (window.location && window.location.search && (
                window.location.search.includes('demo=true') ||
                window.location.search.includes('dev_fixtures=true')
            ))
        );

        try {
            if (!quiet) {
                bokantajFeedState = 'LOADING';
                renderFlashFeed();
            }
            if (!window.LYANN_BOKANTAJ_REPOSITORY) {
                return;
            }

            const client = window.LYANN_API_CLIENT || window.apiClient;
            if (client?.advanceRequestLifecycle) client.advanceRequestLifecycle();
            await bokantajTerritoryPromise();
            if (gen !== bokantajLoadGen) return;
            const profile = window.LYANN_CURRENT_USER_PROFILE;
            if (profile && window.LYANN_GEO && typeof window.LYANN_GEO.setViewerLocation === 'function') {
                window.LYANN_GEO.setViewerLocation(profile.city, profile.territory);
            }
            const data = await window.LYANN_BOKANTAJ_REPOSITORY.load({
                force: options.force === true,
                territory: bokantajTerritory
            });
            if (gen !== bokantajLoadGen) return;
            currentFlashPosts = keepOwnPendingPosts(Array.isArray(data) ? data : [], previousPosts);
            // Pagination metadata must not throw away a feed that already loaded.
            try {
                bokantajHasMore = window.LYANN_BOKANTAJ_REPOSITORY.hasMore() === true;
                const cursor = typeof window.LYANN_BOKANTAJ_REPOSITORY.cursor === 'function'
                    ? window.LYANN_BOKANTAJ_REPOSITORY.cursor()
                    : null;
                bokantajCursor = cursor
                    || (currentFlashPosts.length ? currentFlashPosts[currentFlashPosts.length - 1].created_at : null);
            } catch (cursorErr) {
                console.warn('[BOKANTAJ] pagination cursor unavailable', cursorErr);
                bokantajHasMore = false;
                bokantajCursor = currentFlashPosts.length ? currentFlashPosts[currentFlashPosts.length - 1].created_at : null;
            }
            bokantajFeedState = currentFlashPosts.length === 0 ? 'EMPTY' : 'READY';
        } catch (err) {
            console.error("[BOKANTAJ] Error during load:", err);
            if (isExplicitDemoMode) {
                currentFlashPosts = [...INITIAL_FLASH_POSTS];
                bokantajFeedState = currentFlashPosts.length === 0 ? 'EMPTY' : 'READY';
            } else {
                currentFlashPosts = [];
                bokantajFeedState = 'ERROR';
            }
        } finally {
            if (gen === bokantajLoadGen) {
                const nextPublicIds = currentFlashPosts.map((post) => post && post.id).filter(Boolean);
                const samePublicSet = quiet
                    && previousPublicIds.length === nextPublicIds.length
                    && previousPublicIds.every((id, index) => id === nextPublicIds[index])
                    && previousSignature === flashFeedSignature(currentFlashPosts);
                if (!samePublicSet) {
                    const openIds = [...document.querySelectorAll('.comments-drawer')]
                        .filter((drawer) => drawer.style.display && drawer.style.display !== 'none')
                        .map((drawer) => drawer.id.replace('comments-drawer-', ''));
                    renderFlashFeed();
                    openIds.forEach((id) => {
                        const drawer = document.getElementById(`comments-drawer-${id}`);
                        if (drawer) drawer.style.display = 'block';
                    });
                    if (openIds.length) paintOpenCommentDrawers(openIds);
                    window.renderTalentsSidebar(isExplicitDemoMode);
                }
            }
            bokantajFeedLoading = false;
        }
    };

    // Initial feed trigger
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => {
            window.loadBokantajFeedFromSupabase();
        });
    } else {
        window.loadBokantajFeedFromSupabase();
    }

    if (flashFeedContainer && window.LYANN_PULL_TO_REFRESH) {
        window.LYANN_PULL_TO_REFRESH.attach(document, () => window.loadBokantajFeedFromSupabase({ force: true, background: true }));
    }

    function refreshPublicBokantajQuietly() {
        if (document.hidden) return;
        if (!document.getElementById('flashFeedContainer')) return;
        if (typeof window.loadBokantajFeedFromSupabase !== 'function') return;
        window.loadBokantajFeedFromSupabase({ force: true, background: true });
        paintOpenCommentDrawers();
    }

    // A re-render rebuilds every drawer on its loading placeholder, so the comments
    // have to be fetched again or an open drawer stays empty until the next tap.
    function paintOpenCommentDrawers(ids) {
        const drawers = Array.isArray(ids)
            ? ids.map((id) => document.getElementById(`comments-drawer-${id}`)).filter(Boolean)
            : [...document.querySelectorAll('.comments-drawer[style*="display: block"], .comments-drawer:not([style*="display: none"])')];
        drawers.forEach((drawer) => {
            const targetId = drawer.id && drawer.id.replace('comments-drawer-', '');
            if (targetId && window.LYANN_API_CLIENT && typeof window.LYANN_API_CLIENT.getComments === 'function') {
                window.LYANN_API_CLIENT.getComments(targetId, 'POST').then((rows) => {
                    const list = document.getElementById(`comments-list-${targetId}`);
                    if (!list || !Array.isArray(rows)) return;
                    // A comment hidden while the drawer is open must disappear from the visible DOM,
                    // not merely from its counter. Only repaint if the visible set changed.
                    const approved = rows.filter((row) => row.awaiting_review || !row.public_moderation_status || row.public_moderation_status === 'approved');
                    const visibleIds = [...list.querySelectorAll('.comment-item-row[data-comment-id]')]
                        .map((node) => node.dataset.commentId);
                    const approvedIds = approved.map((row) => String(row.id));
                    const changed = visibleIds.length !== approvedIds.length
                        || approvedIds.some((id, index) => id !== visibleIds[index]);
                    if (changed && typeof window.renderBokantajCommentRow === 'function') {
                        list.innerHTML = approved.length
                            ? approved.map((row) => window.renderBokantajCommentRow(row, targetId)).join('')
                            : '<div class="bokantaj-comments-empty">Aucun commentaire pour le moment.</div>';
                    }
                    const label = document.querySelector(`.btn-comments-toggle[data-target-id="${targetId}"] .comments-count-label`);
                    if (label) label.textContent = approved.length ? `Commenter (${approved.length})` : 'Commenter';
                }).catch(() => {});
            }
        });
    }
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') refreshPublicBokantajQuietly();
    });
    window.setInterval(refreshPublicBokantajQuietly, 8000);
    window.refreshPublicBokantajQuietly = refreshPublicBokantajQuietly;

    if (flashPhotoInput) {
        flashPhotoInput.addEventListener('change', (e) => {
            const files = Array.from(e.target.files);
            if (files.length > 4) {
                if (window.NotificationService) window.NotificationService.showToast('warning', '4 photos maximum par publication.');
                else if (window.lyannAlert) window.lyannAlert('4 photos maximum par publication.');
            }
            const kept = files.slice(0, 4);
            attachedPhotos.forEach(url => URL.revokeObjectURL(url));
            attachedPhotoFiles = kept;
            attachedPhotos = kept.map(file => URL.createObjectURL(file));
            updateMediaPreview();
        });
    }

    if (flashVideoInput) {
        flashVideoInput.addEventListener('change', async (e) => {
            const file = e.target.files && e.target.files[0];
            e.target.value = '';
            if (typeof window.openBokantajComposer === 'function') window.openBokantajComposer({ focus: false });
            if (!file) return;
            if (!window.LYANN_BOKANTAJ_VIDEO) {
                showVideoAttachError('La préparation vidéo n’est pas disponible. Réessayez.');
                return;
            }
            const sourceLimit = window.LYANN_BOKANTAJ_VIDEO.MAX_SOURCE_BYTES || 512 * 1024 * 1024;
            if (file.size > sourceLimit) {
                videoAttachFailed = true;
                showVideoAttachError('Cette vidéo est trop volumineuse. Choisissez un extrait de 60 secondes.');
                return;
            }
            showVideoAttachProgress(file);
            videoPicked = true;
            videoAttachFailed = false;
            primeTrimAudio();
            dismissComposerKeyboard();
            showTrimLoadingShell();
            const prepare = (async () => {
                const meta = await window.LYANN_BOKANTAJ_VIDEO.readMeta(file);
                trimSourceFile = file;
                trimSourceDuration = Number(meta.duration) || 0;
                if (Number.isFinite(meta.duration) && meta.duration > window.LYANN_BOKANTAJ_VIDEO.MAX_SECONDS) {
                    pendingTrimFile = file;
                    openTrim(meta.duration);
                    return;
                }
                await acceptPreparedVideo(file, 0, meta.duration);
            })();
            videoPreparePromise = prepare;
            try {
                await prepare;
            } catch (err) {
                videoAttachFailed = true;
                videoPicked = false;
                attachedVideoFile = null;
                attachedPosterBlob = null;
                if (attachedVideo) URL.revokeObjectURL(attachedVideo);
                attachedVideo = null;
                releaseTrimChrome();
                showVideoAttachError(err.message || 'Cette vidéo n’a pas pu être ajoutée.');
            } finally {
                if (videoPreparePromise === prepare) videoPreparePromise = null;
            }
        });
    }

    let trimPreviewUrl = null;
    let trimFramesToken = 0;
    let trimSourceFile = null;
    let trimSourceDuration = 0;
    let trimChosenStart = 0;

    function clockMinute(seconds) {
        const whole = Math.max(0, Math.round(Number(seconds) || 0));
        const minutes = Math.floor(whole / 60);
        const rest = whole % 60;
        if (!minutes) return rest + ' s';
        return minutes + ' min ' + String(rest).padStart(2, '0');
    }

    function trimBounds() {
        const panel = document.getElementById('bokantajTrim');
        return {
            total: Number(panel?.dataset.duration) || 60,
            from: Number(document.getElementById('bokantajTrimStart')?.value) || 0,
            to: Number(document.getElementById('bokantajTrimEnd')?.value) || 60
        };
    }

    function sizeTrimTrack() {
        const scroller = document.getElementById('bokantajTrimScroller');
        const track = document.getElementById('bokantajTrimTrack');
        if (!scroller || !track) return;
        track.style.width = scroller.clientWidth + 'px';
    }

    function placeTrimPlayhead(seconds) {
        const track = document.getElementById('bokantajTrimTrack');
        const playhead = document.getElementById('bokantajTrimPlayhead');
        if (!track || !playhead) return;
        const total = trimBounds().total || 1;
        const x = (Math.max(0, Number(seconds) || 0) / total) * (track.offsetWidth || 1);
        playhead.style.left = x + 'px';
    }

    function layoutTrimSelection() {
        const track = document.getElementById('bokantajTrimTrack');
        const selection = document.getElementById('bokantajTrimSelection');
        const before = document.querySelector('.bokantaj-trim-shade.is-before');
        const after = document.querySelector('.bokantaj-trim-shade.is-after');
        if (!track || !selection) return;
        const { total, from, to } = trimBounds();
        const width = track.offsetWidth || 1;
        const left = (from / total) * width;
        const right = (to / total) * width;
        const box = Math.max(1, right - left);
        selection.style.left = left + 'px';
        selection.style.width = box + 'px';
        if (before) before.style.width = left + 'px';
        if (after) after.style.left = (left + box) + 'px';
        const video = document.getElementById('bokantajTrimPreview');
        const at = video && Number.isFinite(video.currentTime) ? video.currentTime : from;
        placeTrimPlayhead(at);
    }

    function paintTrimWindow() {
        const start = document.getElementById('bokantajTrimStart');
        const end = document.getElementById('bokantajTrimEnd');
        const label = document.getElementById('bokantajTrimWindow');
        if (!start || !end || !label || !window.LYANN_BOKANTAJ_VIDEO) return;
        const { total, from, to } = trimBounds();
        const windowClip = window.LYANN_BOKANTAJ_VIDEO.clipWindow(total, from, to);
        if (!windowClip.ok) {
            label.textContent = 'Choisissez le passage à garder.';
            return;
        }
        start.value = String(windowClip.start);
        end.value = String(windowClip.end);
        if (windowClip.seconds >= 59.5) {
            label.textContent = windowClip.start < 0.5
                ? '1 minute, depuis le début'
                : '1 minute, à partir de ' + clockMinute(windowClip.start);
        } else if (windowClip.start < 0.5) label.textContent = clockMinute(windowClip.seconds);
        else label.textContent = clockMinute(windowClip.start) + ' → ' + clockMinute(windowClip.end);
    }

    function setTrimRange(from, to) {
        const start = document.getElementById('bokantajTrimStart');
        const end = document.getElementById('bokantajTrimEnd');
        if (!start || !end) return;
        start.value = String(from);
        end.value = String(to);
        paintTrimWindow();
        layoutTrimSelection();
    }

    function seekTrimPreview(seconds) {
        const video = document.getElementById('bokantajTrimPreview');
        if (!video || video.readyState < 1) return;
        video.muted = false;
        video.volume = 1;
        try { video.currentTime = Math.max(0, seconds); } catch (_) {}
        if (video.paused) video.play().catch(() => {});
    }

    function bindTrimHandles() {
        const selection = document.getElementById('bokantajTrimSelection');
        const track = document.getElementById('bokantajTrimTrack');
        if (!selection || !track || selection.dataset.bound) return;
        selection.dataset.bound = '1';
        let drag = null;
        selection.addEventListener('pointerdown', (event) => {
            const handle = event.target.closest('.bokantaj-trim-handle');
            const { from, to } = trimBounds();
            drag = {
                edge: handle ? (handle.classList.contains('is-end') ? 'end' : 'start') : 'move',
                originX: event.clientX,
                from,
                to,
                pointer: event.pointerId
            };
            selection.setPointerCapture(event.pointerId);
            event.preventDefault();
        });
        selection.addEventListener('pointermove', (event) => {
            if (!drag || event.pointerId !== drag.pointer) return;
            const total = trimBounds().total;
            const dt = ((event.clientX - drag.originX) / (track.offsetWidth || 1)) * total;
            if (drag.edge === 'start') {
                const next = Math.max(0, Math.min(drag.from + dt, drag.to - 0.4));
                setTrimRange(Math.max(next, drag.to - 60), drag.to);
                seekTrimPreview(Math.max(next, drag.to - 60));
            } else if (drag.edge === 'end') {
                const next = Math.min(total, Math.max(drag.to + dt, drag.from + 0.4));
                setTrimRange(drag.from, Math.min(next, drag.from + 60));
                seekTrimPreview(Math.min(next, drag.from + 60));
            } else {
                const span = Math.min(60, drag.to - drag.from);
                const next = Math.max(0, Math.min(drag.from + dt, total - span));
                setTrimRange(next, next + span);
                seekTrimPreview(next);
            }
        });
        const release = (event) => {
            if (!drag || (event && event.pointerId !== drag.pointer)) return;
            drag = null;
            seekTrimPreview(trimBounds().from);
        };
        selection.addEventListener('pointerup', release);
        selection.addEventListener('pointercancel', release);
    }

    function waitForSeek(video, time) {
        return new Promise((resolve) => {
            let settled = false;
            const done = () => {
                if (settled) return;
                settled = true;
                video.removeEventListener('seeked', done);
                resolve();
            };
            video.addEventListener('seeked', done);
            try { video.currentTime = time; } catch (_) { done(); }
            setTimeout(done, 450);
        });
    }

    async function fillFilmstrip(video, duration) {
        const token = ++trimFramesToken;
        const frames = document.getElementById('bokantajTrimFrames');
        const track = document.getElementById('bokantajTrimTrack');
        if (!frames || !track || !video) return;
        if (video.readyState < 1) {
            await new Promise((resolve) => {
                video.addEventListener('loadeddata', resolve, { once: true });
                setTimeout(resolve, 1500);
            });
        }
        if (token !== trimFramesToken || video.readyState < 1) return;
        const count = Math.max(8, Math.min(16, Math.round(duration / 4)));
        frames.replaceChildren();
        const canvas = document.createElement('canvas');
        canvas.width = 48;
        canvas.height = 84;
        const context = canvas.getContext('2d');
        if (!context) return;
        for (let index = 0; index < count; index += 1) {
            if (token !== trimFramesToken) return;
            const at = Math.min(Math.max(duration - 0.05, 0), (duration * (index + 0.5)) / count);
            await waitForSeek(video, at);
            if (token !== trimFramesToken || video.readyState < 2) return;
            try {
                context.drawImage(video, 0, 0, canvas.width, canvas.height);
                const image = document.createElement('img');
                image.alt = '';
                image.src = canvas.toDataURL('image/jpeg', 0.62);
                frames.append(image);
            } catch (_) {
                return;
            }
        }
    }

    function playTrimLoop() {
        const video = document.getElementById('bokantajTrimPreview');
        const end = document.getElementById('bokantajTrimEnd');
        const start = document.getElementById('bokantajTrimStart');
        if (!video || !end || !start) return;
        video.muted = true;
        video.volume = 1;
        video.ontimeupdate = () => {
            const stop = Number(end.value);
            if (!video.paused && Number.isFinite(stop) && video.currentTime >= stop - 0.08) {
                try { video.currentTime = Number(start.value) || 0; } catch (_) {}
            }
            placeTrimPlayhead(video.currentTime);
        };
        video.play().then(() => {
            video.muted = false;
            video.volume = 1;
        }).catch(() => {});
    }

    function releaseTrimChrome() {
        const panel = document.getElementById('bokantajTrim');
        const video = document.getElementById('bokantajTrimPreview');
        const capture = document.getElementById('bokantajTrimCapture');
        trimFramesToken += 1;
        if (video) { video.pause(); video.removeAttribute('src'); video.load(); }
        if (capture) { capture.removeAttribute('src'); capture.load(); }
        if (trimPreviewUrl) { URL.revokeObjectURL(trimPreviewUrl); trimPreviewUrl = null; }
        if (panel) panel.hidden = true;
        document.body.classList.remove('bokantaj-trim-open');
        hideTrimLoading();
    }

    function setTrimLoading(progress) {
        const node = document.getElementById('bokantajTrimLoading');
        const ring = node && node.querySelector('.value');
        if (!node) return;
        node.hidden = false;
        const known = Number.isFinite(progress);
        node.classList.toggle('is-spin', !known);
        if (ring && known) {
            ring.style.strokeDashoffset = String(125.6 * (1 - Math.max(0, Math.min(1, progress))));
        }
    }

    function hideTrimLoading() {
        const node = document.getElementById('bokantajTrimLoading');
        if (!node) return;
        node.hidden = true;
        node.classList.remove('is-spin');
        node.style.pointerEvents = '';
        const text = node.querySelector('p');
        if (text) text.textContent = 'Vidéo en cours de chargement';
        const button = document.getElementById('bokantajTrimApply');
        if (button) {
            button.disabled = false;
            button.removeAttribute('aria-busy');
        }
    }

    function dismissComposerKeyboard() {
        const dropFocus = () => {
            const field = document.getElementById('flashContentInput');
            if (field) field.blur();
            const active = document.activeElement;
            if (active && active !== document.body && typeof active.blur === 'function') active.blur();
            document.body.classList.remove('keyboard-open');
        };
        dropFocus();
        const keyboard = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.Keyboard;
        if (keyboard && typeof keyboard.hide === 'function') keyboard.hide().catch(() => {});
        requestAnimationFrame(dropFocus);
        setTimeout(dropFocus, 280);
    }

    function fitTrimToScreen() {
        const panel = document.getElementById('bokantajTrim');
        if (!panel || panel.hidden) return;
        panel.style.top = '0px';
        panel.style.height = window.innerHeight + 'px';
    }

    function primeTrimAudio() {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        try {
            if (!window.__lyannTrimAudio || window.__lyannTrimAudio.state === 'closed') {
                window.__lyannTrimAudio = new AudioCtx();
            }
            window.__lyannTrimAudio.resume();
        } catch (_) {}
    }

    function releaseTrimDecoders() {
        trimFramesToken += 1;
        ['bokantajTrimPreview', 'bokantajTrimCapture'].forEach((id) => {
            const video = document.getElementById(id);
            if (!video) return;
            video.pause();
            video.removeAttribute('src');
            try { video.load(); } catch (_) {}
        });
    }

    function showTrimApplyState(message) {
        const node = document.getElementById('bokantajTrimLoading');
        const text = node && node.querySelector('p');
        const button = document.getElementById('bokantajTrimApply');
        if (!node) return;
        if (text) text.textContent = message;
        node.hidden = false;
        node.classList.add('is-spin');
        node.style.pointerEvents = 'auto';
        if (button) {
            button.disabled = true;
            button.setAttribute('aria-busy', 'true');
        }
    }

    function showTrimApplyError(message) {
        const node = document.getElementById('bokantajTrimLoading');
        const text = node && node.querySelector('p');
        const button = document.getElementById('bokantajTrimApply');
        const preview = document.getElementById('bokantajTrimPreview');
        if (node) {
            node.hidden = false;
            node.classList.remove('is-spin');
            node.style.pointerEvents = 'none';
        }
        if (text) text.textContent = message;
        if (button) {
            button.disabled = false;
            button.removeAttribute('aria-busy');
        }
        if (preview && trimPreviewUrl) {
            preview.src = trimPreviewUrl;
            preview.play().catch(() => {});
        }
    }

    function showTrimLoadingShell() {
        const panel = document.getElementById('bokantajTrim');
        if (!panel) return;
        dismissComposerKeyboard();
        document.body.classList.add('bokantaj-trim-open');
        panel.hidden = false;
        fitTrimToScreen();
        if (window.visualViewport && !panel.dataset.fitBound) {
            panel.dataset.fitBound = '1';
            window.visualViewport.addEventListener('resize', fitTrimToScreen);
        }
        setTrimLoading();
    }

    function openTrim(duration, startAt) {
        const panel = document.getElementById('bokantajTrim');
        const start = document.getElementById('bokantajTrimStart');
        const end = document.getElementById('bokantajTrimEnd');
        const video = document.getElementById('bokantajTrimPreview');
        const capture = document.getElementById('bokantajTrimCapture');
        if (!panel || !start || !end) return;
        const total = Number(duration) || 60;
        const span = Math.min(60, total);
        const from = Math.max(0, Math.min(Number(startAt) || 0, Math.max(0, total - span)));
        panel.dataset.duration = String(total);
        start.value = String(from);
        end.value = String(from + span);
        if (trimPreviewUrl) URL.revokeObjectURL(trimPreviewUrl);
        trimPreviewUrl = pendingTrimFile ? URL.createObjectURL(pendingTrimFile) : '';
        dismissComposerKeyboard();
        document.body.classList.add('bokantaj-trim-open');
        panel.hidden = false;
        fitTrimToScreen();
        bindTrimHandles();
        paintTrimWindow();
        requestAnimationFrame(() => {
            sizeTrimTrack();
            layoutTrimSelection();
            if (!video || !trimPreviewUrl) {
                hideTrimLoading();
                return;
            }
            video.muted = true;
            video.volume = 1;
            video.preload = 'auto';
            video.playsInline = true;
            if (!video.dataset.soundBound) {
                video.dataset.soundBound = '1';
                video.addEventListener('click', () => {
                    video.muted = false;
                    video.volume = 1;
                    if (video.paused) video.play().catch(() => {});
                    else video.pause();
                });
            }
            const stamp = String(Date.now());
            panel.dataset.loadStamp = stamp;
            let revealed = false;
            const reveal = () => {
                if (panel.dataset.loadStamp !== stamp) return;
                hideTrimLoading();
                if (revealed) return;
                revealed = true;
                try { video.currentTime = from; } catch (_) {}
                playTrimLoop();
                if (capture && capture.getAttribute('src') !== trimPreviewUrl) capture.src = trimPreviewUrl;
                fillFilmstrip(capture, total);
            };
            video.addEventListener('loadedmetadata', reveal, { once: true });
            video.addEventListener('loadeddata', reveal, { once: true });
            video.addEventListener('canplay', reveal, { once: true });
            video.onerror = () => {
                if (panel.dataset.loadStamp !== stamp) return;
                revealed = true;
                hideTrimLoading();
                const label = document.getElementById('bokantajTrimWindow');
                if (label) label.textContent = 'La vidéo s’affiche mal. Vous pouvez quand même valider le passage.';
            };
            setTrimLoading(0.2);
            video.src = trimPreviewUrl;
            window.setTimeout(reveal, 2500);
        });
    }

    function reopenTrimEditor() {
        if (!trimSourceFile || !window.LYANN_BOKANTAJ_VIDEO) return;
        pendingTrimFile = trimSourceFile;
        const open = (duration) => openTrim(duration, trimChosenStart);
        if (trimSourceDuration > 0) {
            open(trimSourceDuration);
            return;
        }
        window.LYANN_BOKANTAJ_VIDEO.readMeta(trimSourceFile).then((meta) => {
            trimSourceDuration = Number(meta && meta.duration) || 0;
            open(trimSourceDuration || 60);
        }).catch(() => open(60));
    }

    document.getElementById('bokantajTrimCancel')?.addEventListener('click', () => {
        releaseTrimChrome();
        if (attachedVideoFile) return;
        pendingTrimFile = null;
        videoPicked = false;
        videoAttachFailed = false;
        if (flashMediaPreviewContainer) flashMediaPreviewContainer.innerHTML = '';
    });
    document.getElementById('bokantajTrimGallery')?.addEventListener('click', () => {
        dismissComposerKeyboard();
        flashVideoInput?.click();
    });
    document.getElementById('btnComposerVideoQuick')?.addEventListener('pointerdown', () => {
        dismissComposerKeyboard();
    });
    let trimApplyBusy = false;
    async function applyTrimSelection() {
        if (trimApplyBusy) return;
        const file = pendingTrimFile || trimSourceFile;
        if (!file || !window.LYANN_BOKANTAJ_VIDEO) {
            showTrimApplyError('La vidéo n’est pas prête. Choisissez-la à nouveau.');
            return;
        }
        primeTrimAudio();
        showTrimApplyState('Préparation de la vidéo…');
        trimApplyBusy = true;
        try {
            const start = Number(document.getElementById('bokantajTrimStart')?.value || 0);
            const end = Number(document.getElementById('bokantajTrimEnd')?.value || 60);
            await acceptPreparedVideo(file, start, end);
        } finally {
            trimApplyBusy = false;
        }
    }
    document.getElementById('bokantajTrimApply')?.addEventListener('click', (event) => {
        event.preventDefault();
        event.stopPropagation();
        applyTrimSelection();
    });

    async function acceptPreparedVideo(file, start, end) {
        const button = document.getElementById('bokantajTrimApply');
        if (button) button.disabled = true;
        showTrimApplyState('Préparation de la vidéo…');
        releaseTrimDecoders();
        try {
            const prepared = await window.LYANN_BOKANTAJ_VIDEO.prepareClip(file, start, end);
            if (attachedVideo) URL.revokeObjectURL(attachedVideo);
            videoAttachFailed = false;
            attachedVideoFile = prepared.file;
            attachedPosterBlob = prepared.poster;
            attachedVideo = URL.createObjectURL(prepared.poster || prepared.file);
            trimSourceFile = file;
            trimChosenStart = Number(start) || 0;
            attachedPhotos.forEach(url => URL.revokeObjectURL(url));
            attachedPhotos = [];
            attachedPhotoFiles = [];
            pendingTrimFile = null;
            releaseTrimChrome();
            updateMediaPreview();
        } catch (err) {
            videoAttachFailed = true;
            const message = err.message || 'Cette vidéo n’a pas pu être ajoutée.';
            showTrimApplyError(message);
            showVideoAttachError(message);
        } finally {
            if (button && !document.body.classList.contains('bokantaj-trim-open')) button.disabled = false;
        }
    }

    // A publication that never reached the server must say so where the draft
    // still is; a toast alone reads like the card silently vanished.
    function showPublishFailure(message) {
        if (!createFlashForm) return;
        let notice = createFlashForm.querySelector('.bokantaj-publish-failure');
        if (!notice) {
            notice = document.createElement('p');
            notice.className = 'bokantaj-publish-failure';
            notice.setAttribute('role', 'alert');
            const anchor = createFlashForm.querySelector('.composer-actions-bar') || createFlashForm.lastElementChild;
            if (anchor) createFlashForm.insertBefore(notice, anchor);
            else createFlashForm.append(notice);
        }
        notice.textContent = `${message} Votre texte est conservé ici : rien n’a été publié.`;
    }

    function clearPublishFailure() {
        createFlashForm?.querySelector('.bokantaj-publish-failure')?.remove();
    }

    function showVideoAttachProgress(file) {
        if (!flashMediaPreviewContainer) return;
        const heavy = file && window.LYANN_BOKANTAJ_VIDEO
            && file.size > (window.LYANN_BOKANTAJ_VIDEO.MAX_BYTES || 0);
        flashMediaPreviewContainer.innerHTML = heavy
            ? '<p class="bokantaj-video-attach-status">Conversion de la vidéo… Gardez cet écran ouvert, cela dure le temps de la vidéo.</p>'
            : '<p class="bokantaj-video-attach-status">Préparation de la vidéo…</p>';
    }

    function showVideoAttachError(message) {
        if (flashMediaPreviewContainer) {
            flashMediaPreviewContainer.innerHTML = `<p class="bokantaj-video-attach-status is-error">${window.escapeHtmlAttr ? window.escapeHtmlAttr(message) : message}</p>`;
        }
        if (window.NotificationService) window.NotificationService.showToast('warning', message);
        else if (window.lyannAlert) window.lyannAlert(message);
    }

    function updateMediaPreview() {
        if (!flashMediaPreviewContainer) return;
        flashMediaPreviewContainer.innerHTML = '';

        if (attachedPhotos.length > 0) {
            if (mediaUploadBadge) {
                mediaUploadBadge.style.display = 'inline';
                mediaUploadBadge.textContent = `📷 ${attachedPhotos.length} photo(s) jointe(s)`;
            }
            attachedPhotos.forEach(src => {
                const img = document.createElement('img');
                img.src = src;
                img.alt = 'Aperçu de la photo';
                img.className = 'flash-media-preview-thumb';
                flashMediaPreviewContainer.appendChild(img);
            });
        } else if (attachedVideo || attachedVideoFile) {
            if (mediaUploadBadge) {
                mediaUploadBadge.style.display = 'inline';
                mediaUploadBadge.textContent = 'Vidéo jointe';
            }
            const reopen = document.createElement('button');
            reopen.type = 'button';
            reopen.className = 'bokantaj-video-reopen';
            reopen.setAttribute('aria-label', 'Modifier la vidéo');
            if (attachedPosterBlob && attachedVideo) {
                const img = document.createElement('img');
                img.src = attachedVideo;
                img.alt = '';
                img.className = 'flash-media-preview-thumb';
                reopen.appendChild(img);
            } else {
                const video = document.createElement('video');
                video.className = 'flash-media-preview-thumb';
                video.muted = true;
                video.playsInline = true;
                video.controls = false;
                video.setAttribute('playsinline', '');
                video.src = attachedVideo || URL.createObjectURL(attachedVideoFile);
                reopen.appendChild(video);
            }
            const note = document.createElement('p');
            note.className = 'bokantaj-video-attach-status';
            note.textContent = 'Vidéo jointe. Touchez pour modifier.';
            reopen.appendChild(note);
            reopen.addEventListener('click', () => reopenTrimEditor());
            flashMediaPreviewContainer.appendChild(reopen);
        } else {
            if (mediaUploadBadge) mediaUploadBadge.style.display = 'none';
        }
    }

    if (flashContentInput && flashCharCount) {
        flashContentInput.addEventListener('input', () => {
            flashCharCount.textContent = flashContentInput.value.length;
        });
    }

    function lyannPublicationNotice(input) {
        const status = input && input.status;
        const hasImage = Boolean(input && input.hasImage);
        const hasVideo = Boolean(input && input.hasVideo);
        if (status === 'rejected') return { tone: 'warning', message: 'Ce contenu ne peut pas être publié.' };
        if (status === 'pending') {
            if (hasImage && !hasVideo) return { tone: 'success', message: 'Votre photo est enregistrée. Elle sera visible par tous après validation.' };
            return { tone: 'success', message: 'Publication enregistrée. Mise en ligne après validation de sécurité.' };
        }
        if (status === 'approved' && input.edited) {
            return { tone: 'success', message: 'Votre modification est en cours de vérification. La version déjà publiée reste visible.' };
        }
        if (status === 'approved') return { tone: 'success', message: 'Votre publication est maintenant visible.' };
        return null;
    }
    window.lyannPublicationNotice = lyannPublicationNotice;

    function showPublicationNotice(input, fallback) {
        const notice = lyannPublicationNotice(input);
        const message = notice ? notice.message : fallback;
        const tone = notice ? notice.tone : 'success';
        if (message && window.NotificationService) window.NotificationService.showToast(tone, message);
    }
    window.showPublicationNotice = showPublicationNotice;

    function formatOwnCreatedPost(row) {
        const author = row.profiles || window.LYANN_CURRENT_USER_PROFILE || {};
        const media = Array.isArray(row.media_urls) ? row.media_urls : [];
        const type = row.type || 'info';
        return {
            id: row.id,
            item_type: 'POST',
            author_id: row.author_id,
            author_name: window.formatPublicName ? window.formatPublicName(author, null, 'Vous') : 'Vous',
            author_avatar: window.getLyannAvatarUrl ? window.getLyannAvatarUrl(author.avatar_url) : (author.avatar_url || ''),
            author_city: author.city || row.city || '',
            badge: ({ trafic: '🚗 Trafic', bon_plan: '✨ Bon plan', restaurant: '🍴 Resto', avis: '⭐ Avis', evenement: '🎉 Sortie', info: '💬 Info' })[type] || 'Info Bokantaj',
            badgeIcon: 'ph-newspaper',
            type,
            city: row.city || '',
            territory: row.territory || author.territory || '',
            location: row.city || row.territory || '',
            place_lat: row.place_lat,
            place_lng: row.place_lng,
            place_label: row.place_label || null,
            created_at: row.created_at || new Date().toISOString(),
            content: row.content || '',
            title: row.headline || '',
            images: media.filter((url) => typeof url === 'string' && /^https?:\/\//i.test(url) && !/\.(mp4|mov|webm|m4v)(\?|$)/i.test(url)).map((url) => window.LYANN_BOKANTAJ_RESOLVE_MEDIA_URL?.(url) || url),
            videos: media.filter((url) => typeof url === 'string' && /^https?:\/\//i.test(url) && /\.(mp4|mov|webm|m4v)(\?|$)/i.test(url)).map((url) => window.LYANN_BOKANTAJ_RESOLVE_MEDIA_URL?.(url) || url),
            moderation_status: row.public_moderation_status || 'pending',
            likes: 0,
            comments_count: 0,
            repliesCount: 0,
            user_has_liked: false
        };
    }
    window.formatOwnCreatedPost = formatOwnCreatedPost;

    const PENDING_FEED_POLL_MS = 5000;
    const PENDING_FEED_POLL_MAX = 24;
    let pendingFeedPollTimer = null;
    let pendingFeedPollLeft = 0;

    function pendingPostsStillWaiting() {
        try {
            const ids = JSON.parse(sessionStorage.getItem('lyann_pending_posts') || '[]');
            return Array.isArray(ids) && ids.length > 0;
        } catch (err) {
            return false;
        }
    }

    function stopPendingFeedPoll() {
        if (pendingFeedPollTimer) {
            clearInterval(pendingFeedPollTimer);
            pendingFeedPollTimer = null;
        }
        pendingFeedPollLeft = 0;
    }

    function startPendingFeedPoll() {
        stopPendingFeedPoll();
        if (!pendingPostsStillWaiting()) return;
        pendingFeedPollLeft = PENDING_FEED_POLL_MAX;
        pendingFeedPollTimer = window.setInterval(() => {
            if (pendingFeedPollLeft <= 0 || !pendingPostsStillWaiting()) {
                stopPendingFeedPoll();
                return;
            }
            pendingFeedPollLeft -= 1;
            if (typeof window.loadBokantajFeedFromSupabase === 'function') {
                window.loadBokantajFeedFromSupabase({ force: true, background: true });
            }
        }, PENDING_FEED_POLL_MS);
    }

    function rememberPendingPublication(id, status) {
        if (!id || status !== 'pending' || !window.sessionStorage) return;
        try {
            const current = JSON.parse(sessionStorage.getItem('lyann_pending_posts') || '[]');
            const next = Array.isArray(current) ? current.filter((item) => item !== id) : [];
            next.push(id);
            sessionStorage.setItem('lyann_pending_posts', JSON.stringify(next.slice(-20)));
        } catch (err) {}
    }

    async function bokantajMediaToken() {
        try {
            const session = await window.LYANN_API_CLIENT.supabase.auth.getSession();
            return session && session.data && session.data.session && session.data.session.access_token || '';
        } catch (err) {
            return '';
        }
    }

    const bokantajMediaCache = new Map();
    let bokantajPlaybackAbort = null;

    // Only the clip that is about to play may download. Starting another
    // cancels the previous file so a fast scroll cannot pull the whole feed.
    function replacePlaybackFetch() {
        if (bokantajPlaybackAbort) bokantajPlaybackAbort.abort();
        bokantajPlaybackAbort = new AbortController();
        return bokantajPlaybackAbort.signal;
    }

    function typedBokantajMediaBlob(blob, url, headerType) {
        const header = String(headerType || blob && blob.type || '').toLowerCase();
        if (header.startsWith('image/') || header.startsWith('video/')) {
            return header === String(blob.type || '').toLowerCase() ? blob : new Blob([blob], { type: header.split(';')[0] });
        }
        const ext = String(url || '').split(/[?#]/)[0].split('.').pop().toLowerCase();
        const guessed = ({
            mp4: 'video/mp4',
            m4v: 'video/mp4',
            mov: 'video/quicktime',
            webm: 'video/webm',
            jpg: 'image/jpeg',
            jpeg: 'image/jpeg',
            png: 'image/png',
            webp: 'image/webp'
        })[ext];
        if (guessed) return new Blob([blob], { type: guessed });
        return null;
    }

    async function loadBokantajMedia(url, mode) {
        const source = String(url || '');
        if (!source || source.startsWith('blob:') || source.startsWith('data:')) return source;
        if (!source.includes('/v1/media/')) return source;
        const cacheKey = mode === 'playback' ? source + '\0playback' : source;
        const cached = bokantajMediaCache.get(cacheKey);
        if (cached) return cached;
        const request = (async () => {
            const token = await bokantajMediaToken();
            const playbackSignal = mode === 'playback' ? replacePlaybackFetch() : undefined;
            const response = await fetch(source, {
                headers: token ? { Authorization: 'Bearer ' + token } : {},
                cache: 'no-store',
                signal: playbackSignal
            });
            if (!response.ok) throw new Error('media');
            const bytes = await response.arrayBuffer();
            const headerType = response.headers.get('content-type');
            if (String(headerType || '').toLowerCase().startsWith('video/') || /\.(mp4|mov|m4v)(?:[?#]|$)/i.test(source)) {
                const turn = window.LYANN_BOKANTAJ_VIDEO_POLICY && window.LYANN_BOKANTAJ_VIDEO_POLICY.mp4Rotation;
                bokantajMediaRotation.set(source, turn ? turn(bytes) : 0);
            }
            const playback = mode === 'playback' && window.LYANN_BOKANTAJ_VIDEO_POLICY && window.LYANN_BOKANTAJ_VIDEO_POLICY.playbackMime;
            const mime = playback ? playback(bytes, headerType) : '';
            const blob = mime
                ? new Blob([bytes], { type: mime })
                : new Blob([bytes], { type: String(headerType || '').split(';')[0] });
            const typed = mime ? blob : typedBokantajMediaBlob(blob, source, headerType);
            if (!typed) throw new Error('media');
            return URL.createObjectURL(typed);
        })();
        bokantajMediaCache.set(cacheKey, request);
        try {
            return await request;
        } catch (err) {
            bokantajMediaCache.delete(cacheKey);
            throw err;
        }
    }

    // A post keeps the shape of what was shot: portrait stays portrait, wide
    // stays wide, always at the card width.
    function applyMediaRatio(node, width, height) {
        if (!node || !(width > 0) || !(height > 0)) return;
        const holder = node.closest('.bokantaj-photos-1 .bokantaj-photo')
            || node.closest('.bokantaj-video-poster')
            || node;
        const ratioText = `${Math.round(width)} / ${Math.round(height)}`;
        // WKWebView drops aspect-ratio when the slash only exists inside a
        // custom property, and the card then falls back to the video's
        // default wide frame. The property has to be set directly.
        holder.style.aspectRatio = ratioText;
        holder.style.setProperty('--media-ratio', ratioText);
        holder.classList.add('has-media-ratio');
    }

    function watchPhotoRatio(node) {
        if (!node || node.dataset.ratioBound === '1') return;
        node.dataset.ratioBound = '1';
        const paint = () => {
            if (node.closest('.bokantaj-video-poster')) return;
            applyMediaRatio(node, node.naturalWidth, node.naturalHeight);
        };
        if (node.complete && node.naturalWidth) paint();
        node.addEventListener('load', paint);
    }

    // One window fills before the next starts, in the order of the feed, so a
    // member scrolling never waits on the post they just reached. The 15th post
    // of the window is the signal to fetch the following twenty.
    const FEED_MEDIA_BATCH = 20;
    const FEED_MEDIA_TRIGGER = 15;
    let feedMediaPreload = null;

    function feedMediaOnScreen(node) {
        const rect = node.getBoundingClientRect();
        if (!(rect.height > 0)) return false;
        const visible = Math.min(rect.bottom, window.innerHeight) - Math.max(rect.top, 0);
        return visible >= Math.min(rect.height, window.innerHeight) * 0.6;
    }

    async function preloadFeedCard(card) {
        const images = card.querySelectorAll('img[data-hold-src]');
        for (const node of images) {
            const source = node.dataset.holdSrc;
            if (!source || node.dataset.mediaReady === '1') continue;
            try {
                node.src = await loadBokantajMedia(source);
                node.dataset.mediaReady = '1';
                watchPhotoRatio(node);
                node.closest('.bokantaj-photo')?.classList.remove('is-broken');
            } catch (err) {
                node.closest('.bokantaj-photo')?.classList.add('is-broken');
                node.removeAttribute('src');
            }
        }
        // Posters stay posters. The player requests the clip, with Range,
        // only after the member taps. A full download here would start every
        // video in the window before anyone asked to watch it.
    }

    function hydrateHoldMedia(root) {
        if (!root) return;
        // Bound before any download, so a clip can play the moment its card
        // has been fetched rather than after the rest of the feed.
        observeFeedVideos(root);
        if (feedMediaPreload) feedMediaPreload.stop();
        // Taken in the same turn as the render, before the browser starts the
        // requests: otherwise every photo of the feed downloads at once, fails
        // without its token, and the address is gone by the time its turn comes.
        root.querySelectorAll('img[src*="/v1/media/bokantaj-media"], img[src*="/v1/media/avatars-hold/"], .bokantaj-video-poster img[src*="/v1/media/"]').forEach((node) => {
            if (node.dataset.holdSrc || node.dataset.mediaReady === '1') return;
            node.dataset.holdSrc = node.getAttribute('src');
            node.removeAttribute('src');
        });
        const cards = [...root.querySelectorAll(':scope > .flash-card')];
        let released = Math.min(FEED_MEDIA_BATCH, cards.length);
        let cursor = 0;
        let pumping = false;
        let stopped = false;
        const runway = FEED_MEDIA_BATCH - FEED_MEDIA_TRIGGER;
        const observer = new IntersectionObserver((entries) => {
            if (stopped) return;
            entries.forEach((entry) => {
                if (!entry.isIntersecting) return;
                const visible = entry.intersectionRect.height;
                const tall = visible >= window.innerHeight * 0.45;
                if (entry.intersectionRatio < 0.4 && !tall) return;
                const index = cards.indexOf(entry.target);
                if (index < 0) return;
                let grew = false;
                while (index >= released - runway - 1 && released < cards.length) {
                    released = Math.min(cards.length, released + FEED_MEDIA_BATCH);
                    grew = true;
                }
                if (grew) pump();
            });
        }, { threshold: [0, 0.4, 0.6] });
        cards.forEach((card) => observer.observe(card));

        async function pump() {
            if (pumping || stopped) return;
            pumping = true;
            try {
                while (!stopped && cursor < released) {
                    const card = cards[cursor];
                    cursor += 1;
                    if (card && card.isConnected) await preloadFeedCard(card);
                }
            } finally {
                pumping = false;
                if (!stopped && cursor < released) pump();
            }
        }

        feedMediaPreload = {
            stop() {
                stopped = true;
                observer.disconnect();
            }
        };
        root.querySelectorAll('.bokantaj-photos-1 img, .bokantaj-video-poster img').forEach(watchPhotoRatio);
        pump();
    }

    // Muted autoplay is the only form iOS allows without a tap, so the feed
    // starts videos silently and keeps the sound under an explicit control.
    let bokantajFeedMuted = true;

    // The vendored Phosphor subset ships no speaker glyph, so the button stayed
    // empty; the icon is drawn inline instead of depending on the font.
    function soundIcon(muted) {
        const waves = muted
            ? '<path d="m16.8 9.6 4.4 4.8m0-4.8-4.4 4.8"/>'
            : '<path d="M16.4 9a4.6 4.6 0 0 1 0 6"/><path d="M19 6.4a8.2 8.2 0 0 1 0 11.2"/>';
        return `<svg viewBox="0 0 24 24" width="21" height="21" aria-hidden="true" fill="none"
            stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
            <path fill="currentColor" stroke="none" d="M4.6 9h2.7L12 5.1v13.8L7.3 15H4.6a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1Z"/>
            ${waves}
        </svg>`;
    }

    function setBokantajFeedSound(muted) {
        bokantajFeedMuted = muted;
        document.querySelectorAll('video.bokantaj-video[data-feed-video="1"]').forEach((video) => {
            video.muted = muted;
            const toggle = video.parentElement?.querySelector('.bokantaj-video-sound');
            if (toggle) {
                toggle.setAttribute('aria-pressed', muted ? 'false' : 'true');
                toggle.setAttribute('aria-label', muted ? 'Activer le son' : 'Couper le son');
                toggle.innerHTML = soundIcon(muted);
            }
        });
    }

    const bokantajMediaRotation = new Map();

    async function fetchVideoRotation(url) {
        if (!url || !url.includes('/v1/media/')) return null;
        const policy = window.LYANN_BOKANTAJ_VIDEO_POLICY;
        const turn = policy && policy.mp4Rotation;
        if (!turn) return null;
        // Range together with Authorization is a preflight. The deployed media
        // route does not list Range in Access-Control-Allow-Headers, so that
        // preflight fails and a 90° iPhone clip is treated as landscape.
        // The public range is enough for an approved post. The token is only
        // a fallback, and it is sent alone of the two when the open range
        // did not return a movie atom.
        const read = async (range, authenticated) => {
            try {
                const headers = { Range: range };
                if (authenticated) {
                    const token = await bokantajMediaToken();
                    if (token) headers.Authorization = 'Bearer ' + token;
                }
                const response = await fetch(url, { headers, cache: 'no-store' });
                if (!response.ok && response.status !== 206) return null;
                return response.arrayBuffer();
            } catch (_) {
                return null;
            }
        };
        const probe = async (range) => (await read(range, false)) || (await read(range, true));
        const head = await probe('bytes=0-65535');
        if (head && policy.mp4HasTkhd && policy.mp4HasTkhd(head)) return turn(head);
        const tail = await probe('bytes=-262143');
        if (tail && policy.mp4RotationScan) {
            const scanned = policy.mp4RotationScan(tail);
            if (scanned !== null && scanned !== undefined) return scanned;
        }
        return null;
    }

    async function ensureVideoPosterOriented(button) {
        if (!button || button.dataset.orienting === '1') return;
        button.dataset.orienting = '1';
        const videoSrc = button.getAttribute('data-video-src');
        if (!videoSrc) return;
        let rotation = bokantajMediaRotation.has(videoSrc) ? bokantajMediaRotation.get(videoSrc) : undefined;
        if (rotation === undefined && videoSrc.includes('/v1/media/')) {
            rotation = await fetchVideoRotation(videoSrc);
            bokantajMediaRotation.set(videoSrc, rotation);
        }
        const isSwapped = rotation === 90 || rotation === 270;
        const coded = /^(\d+)x(\d+)$/.exec(button.getAttribute('data-coded-ratio') || '');
        const codedW = coded ? Number(coded[1]) : 0;
        const codedH = coded ? Number(coded[2]) : 0;
        // A missing matrix is not a landscape clip. The raw poster is the coded
        // frame and would paint the picture on its side. Playback uses the
        // display size instead.
        if (rotation === null) {
            button.dataset.oriented = '1';
            button.dataset.ratioDeferred = '1';
            scheduleFeedAutoplay();
            return;
        }
        if (isSwapped && codedW > codedH) {
            applyMediaRatio(button, codedH, codedW);
            button.dataset.turn = String(rotation);
        } else if (videoSrc.includes('/v1/media/') && codedW > codedH && rotation !== 0) {
            // The stored JPEG is the coded landscape frame. A confirmed 90°
            // matrix is handled above. Anything else waits for the player,
            // which reports the upright size, so the sideways still never shows.
            button.dataset.oriented = '1';
            button.dataset.ratioDeferred = '1';
            scheduleFeedAutoplay();
            return;
        } else if (!isSwapped && rotation === 0 && codedW > 0 && codedH > 0) {
            applyMediaRatio(button, codedW, codedH);
        } else if (rotation === undefined && codedW > 0 && codedH > 0) {
            // A local or already-shaped file has no display matrix to wait for.
            applyMediaRatio(button, codedW, codedH);
        } else if (isSwapped) {
            const currentRatio = button.style.getPropertyValue('--media-ratio');
            if (currentRatio) {
                const parts = currentRatio.split('/').map((s) => parseFloat(s.trim()));
                if (parts.length === 2 && parts[0] > parts[1]) {
                    button.style.setProperty('--media-ratio', `${parts[1]} / ${parts[0]}`);
                    button.classList.add('has-media-ratio');
                }
            }
        }
        const finish = () => {
            button.dataset.oriented = '1';
            scheduleFeedAutoplay();
        };
        const img = button.querySelector('img');
        if (img) {
            const turnImg = async () => {
                if (img.dataset.turned === '1') return;
                img.dataset.turned = '1';
                if (isSwapped && ((img.naturalWidth > img.naturalHeight) || (codedW > codedH))) {
                    applyMediaRatio(button, codedH || img.naturalHeight, codedW || img.naturalWidth);
                    // The poster <img> is cross-origin, so painting it taints the
                    // canvas and the sideways JPEG would stay on screen. The
                    // bytes are fetched instead, then drawn from a bitmap.
                    const blob = await uprightPosterBlob(img.currentSrc || img.src, rotation);
                    if (blob) {
                        img.src = URL.createObjectURL(blob);
                        await imageReady(img);
                        img.dataset.upright = '1';
                    }
                }
                if (!isSwapped || img.dataset.upright === '1') img.classList.add('is-oriented');
            };
            if (isSwapped) {
                const run = () => turnImg().then(finish);
                if (img.complete && (img.naturalWidth || codedW > codedH)) run();
                else {
                    img.addEventListener('load', run, { once: true });
                    img.addEventListener('error', finish, { once: true });
                }
                return;
            }
            if (img.complete && img.naturalWidth) turnImg();
            else img.addEventListener('load', turnImg);
        }
        finish();
    }

    function imageReady(img) {
        if (!img) return Promise.resolve();
        if (img.complete && img.naturalWidth) return Promise.resolve();
        return new Promise((resolve) => {
            const done = () => {
                img.removeEventListener('load', done);
                img.removeEventListener('error', done);
                resolve();
            };
            img.addEventListener('load', done);
            img.addEventListener('error', done);
        });
    }

    async function uprightPosterBlob(url, rotation) {
        try {
            const response = await fetch(String(url || '').split('#')[0], { cache: 'no-store' });
            if (!response.ok) return null;
            const bitmap = await createImageBitmap(await response.blob());
            const canvas = paintUpright(bitmap, rotation);
            if (typeof bitmap.close === 'function') bitmap.close();
            return canvasJpeg(canvas);
        } catch (_) {
            return null;
        }
    }

    function paintUpright(image, rotation) {
        const width = image.naturalWidth || image.width;
        const height = image.naturalHeight || image.height;
        const canvas = document.createElement('canvas');
        const swap = rotation === 90 || rotation === 270;
        canvas.width = swap ? height : width;
        canvas.height = swap ? width : height;
        const context = canvas.getContext('2d');
        context.translate(canvas.width / 2, canvas.height / 2);
        context.rotate((rotation * Math.PI) / 180);
        context.drawImage(image, -width / 2, -height / 2);
        return canvas;
    }

    function canvasJpeg(canvas) {
        return new Promise((resolve) => {
            try { canvas.toBlob((blob) => resolve(blob || null), 'image/jpeg', 0.86); }
            catch (err) { resolve(null); }
        });
    }

    // The stored poster is the coded frame. A 90° matrix means that frame is
    // landscape while the clip plays portrait, which is the sideways flash.
    function playbackFrame(video, posterW, posterH, fileRotation) {
        const vw = video.videoWidth || 0;
        const vh = video.videoHeight || 0;
        const swapped = fileRotation === 90 || fileRotation === 270;
        if (!(vw > 0) || !(vh > 0)) {
            if (swapped && posterW > posterH) return { width: posterH, height: posterW, turn: fileRotation };
            return { width: posterW, height: posterH, turn: 0 };
        }
        if (posterW > 0 && posterH > 0 && (posterW > posterH) !== (vw > vh)) {
            return { width: vw, height: vh, turn: fileRotation || 90 };
        }
        if (swapped && posterW > posterH && vw > vh) return { width: vh, height: vw, turn: fileRotation };
        return { width: vw, height: vh, turn: 0 };
    }

    function videoShapeReady(video) {
        return new Promise((resolve) => {
            if (video.readyState >= 1) {
                applyMediaRatio(video, video.videoWidth, video.videoHeight);
                resolve();
                return;
            }
            const done = () => {
                video.removeEventListener('loadedmetadata', done);
                window.clearTimeout(timer);
                applyMediaRatio(video, video.videoWidth, video.videoHeight);
                resolve();
            };
            // A WebView that never reports the size must not hide the video.
            const timer = window.setTimeout(done, 4000);
            video.addEventListener('loadedmetadata', done);
        });
    }

    function openBokantajVideo(button) {
        if (!button || button.dataset.loading === '1') return null;
        const source = button.getAttribute('data-video-src');
        if (!source) return null;
        button.dataset.loading = '1';
        button.classList.add('is-loading');
        button.setAttribute('aria-busy', 'true');
        const video = document.createElement('video');
        video.className = 'bokantaj-video is-settling';
        video.controls = false;
        video.playsInline = true;
        video.setAttribute('playsinline', '');
        video.setAttribute('webkit-playsinline', '');
        // metadata lets the player ask for a range. The whole file is not
        // fetched before play().
        video.preload = 'metadata';
        video.dataset.feedVideo = '1';
        video.dataset.videoSrc = source;
        video.loop = true;
        video.muted = bokantajFeedMuted;
        if (bokantajFeedMuted) video.setAttribute('muted', '');
        const ratio = button.style.getPropertyValue('--media-ratio');
        if (ratio) {
            video.style.aspectRatio = ratio;
            video.style.setProperty('--media-ratio', ratio);
            video.classList.add('has-media-ratio');
            // Stay hidden until a frame is actually playing. Removing this
            // early paints the empty player over the upright poster.
        }
        const poster = button.querySelector('img');
        const shell = document.createElement('div');
        shell.className = 'bokantaj-video-shell';
        const overlay = document.createElement('div');
        overlay.className = 'bokantaj-video-controls';
        const sound = document.createElement('button');
        sound.type = 'button';
        sound.className = 'bokantaj-video-sound';
        const toggle = document.createElement('button');
        toggle.type = 'button';
        toggle.className = 'bokantaj-video-toggle';
        toggle.setAttribute('aria-label', 'Lecture');
        toggle.innerHTML = '<i class="ph ph-play" aria-hidden="true"></i>';
        const expand = document.createElement('button');
        expand.type = 'button';
        expand.className = 'bokantaj-video-expand';
        expand.setAttribute('aria-label', 'Ouvrir le lecteur');
        expand.innerHTML = '<i class="ph ph-arrows-out" aria-hidden="true"></i>';
        const state = document.createElement('span');
        state.className = 'sr-only';
        state.setAttribute('role', 'status');
        overlay.append(toggle, sound, expand, state);
        button.replaceWith(shell);
        if (poster) shell.appendChild(poster);
        if (ratio) {
            shell.style.aspectRatio = ratio;
            shell.style.setProperty('--media-ratio', ratio);
            shell.classList.add('has-media-ratio');
        }
        if (button.dataset.turn) {
            shell.dataset.turn = button.dataset.turn;
            const parts = String(ratio || '').split('/').map((part) => parseFloat(part));
            if ((button.dataset.turn === '90' || button.dataset.turn === '270') && parts.length === 2 && parts[0] > 0 && parts[1] > 0) {
                shell.style.setProperty('--coded-ratio', String(parts[1] / parts[0]));
                shell.classList.toggle('is-turn-90', button.dataset.turn === '90');
                shell.classList.toggle('is-turn-270', button.dataset.turn === '270');
            }
        }
        shell.append(video, overlay);
        document.querySelectorAll('video.bokantaj-video[data-feed-video="1"]').forEach((other) => {
            if (other !== video && !other.paused) other.pause();
        });
        setBokantajFeedSound(bokantajFeedMuted);
        video.dataset.autoplayBound = '1';
        // The feed observer must not pause this clip before its first frame,
        // or iOS leaves a blank player and never fires `playing`.
        video.dataset.holdPause = '1';
        feedVideoObserver?.observe(video);
        const reveal = () => {
            video.classList.remove('is-settling');
            if (poster && poster.parentElement) poster.remove();
        };
        const showFailure = () => {
            delete video.dataset.holdPause;
            video.classList.add('is-settling');
            if (poster && !shell.contains(poster)) shell.insertBefore(poster, video);
            poster?.classList.add('is-oriented');
            state.textContent = 'La vidéo n’a pas pu être chargée.';
            if (!shell.querySelector('.bokantaj-video-error')) {
                const note = document.createElement('span');
                note.className = 'bokantaj-video-error';
                note.textContent = 'La vidéo n’a pas pu être chargée.';
                shell.appendChild(note);
            }
        };
        const markPlaying = () => {
            reveal();
            delete video.dataset.holdPause;
            toggle.setAttribute('aria-label', 'Pause');
            toggle.innerHTML = '<i class="ph ph-pause" aria-hidden="true"></i>';
            state.textContent = 'Lecture en cours';
        };
        video.addEventListener('playing', markPlaying);
        video.addEventListener('pause', () => {
            if (video.dataset.holdPause === '1') return;
            toggle.setAttribute('aria-label', 'Lecture');
            toggle.innerHTML = '<i class="ph ph-play" aria-hidden="true"></i>';
            state.textContent = 'Lecture en pause';
        });
        video.addEventListener('error', showFailure, { once: true });
        const playClip = () => {
            const started = video.play();
            if (started && typeof started.catch === 'function') {
                started.catch((err) => {
                    if (err && (err.name === 'AbortError' || err.name === 'NotAllowedError')) return;
                    showFailure();
                });
            }
        };
        const ios = window.Capacitor && typeof window.Capacitor.getPlatform === 'function' && window.Capacitor.getPlatform() === 'ios';
        // A visible clip on iOS still plays from the remote URL, in ranges.
        // The full local copy stays behind an explicit tap: autoplay must not
        // download a whole MOV for every card that scrolls by.
        const explicit = button.dataset.explicit === '1';
        if (ios && explicit) {
            // The tap is the download. WKWebView leaves a white frame when the
            // media response is Cache-Control: no-store, so iOS plays a local
            // blob. Web and Android keep a direct URL and Range requests.
            state.textContent = 'Ouverture de la vidéo…';
            loadBokantajMedia(source, 'playback').then((local) => {
                video.classList.remove('is-settling');
                video.src = local;
                playClip();
            }).catch(() => showFailure());
        } else {
            video.src = source;
            playClip();
        }
        video.addEventListener('loadedmetadata', () => {
            video.loop = !(Number(video.duration) > 60);
            const dw = video.videoWidth;
            const dh = video.videoHeight;
            if (!(dw > 0) || !(dh > 0)) return;
            const turn = Number(shell.dataset.turn || 0);
            const reserved = shell.style.getPropertyValue('--media-ratio');
            if (!reserved) {
                const swapped = turn === 90 || turn === 270;
                applyMediaRatio(shell, swapped ? dh : dw, swapped ? dw : dh);
            }
            // The file matrix says the picture is upright the other way. The
            // decoder still reports the coded frame, so the element turns to
            // match the box that was reserved. A player that already reports
            // the display size is left alone.
            const parts = (shell.style.getPropertyValue('--media-ratio') || '').split('/').map((part) => parseFloat(part));
            const displayPortrait = parts.length === 2 && parts[1] > parts[0];
            const codedPortrait = dh > dw;
            const needsTurn = (turn === 90 || turn === 270) && displayPortrait !== codedPortrait;
            shell.classList.toggle('is-turn-90', needsTurn && turn === 90);
            shell.classList.toggle('is-turn-270', needsTurn && turn === 270);
        });
        return video;
    }

    // iOS only opens its own player, with the timeline, through this call; the
    // standard Fullscreen API is ignored for inline video on iPhone.
    function openFullPlayer(video) {
        if (!video) return;
        const shell = video.closest('.bokantaj-video-shell');
        const expand = shell?.querySelector('.bokantaj-video-expand');
        // The system player covers the page and its close control is not
        // reachable from the feed. The same button stages the clip, then
        // brings the feed back.
        if (shell?.classList.contains('is-stage')) {
            shell.classList.remove('is-stage');
            if (expand) expand.setAttribute('aria-label', 'Ouvrir le lecteur');
            if (typeof video.webkitExitFullscreen === 'function') {
                try { video.webkitExitFullscreen(); } catch (err) { /* already inline */ }
            }
            return;
        }
        if (shell) shell.classList.add('is-stage');
        if (expand) expand.setAttribute('aria-label', 'Fermer le lecteur');
        video.controls = true;
        setBokantajFeedSound(false);
    }

    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') {
            document.querySelectorAll('video.bokantaj-video').forEach((video) => {
                const shell = video.closest('.bokantaj-video-shell');
                shell?.classList.remove('is-stage');
                const expand = shell?.querySelector('.bokantaj-video-expand');
                if (expand) expand.setAttribute('aria-label', 'Ouvrir le lecteur');
                if (typeof video.webkitExitFullscreen === 'function') {
                    try { video.webkitExitFullscreen(); } catch (err) { /* already inline */ }
                }
                if (!video.paused) video.pause();
                const src = video.getAttribute('src') || '';
                if (src.startsWith('blob:')) {
                    const remote = video.dataset.videoSrc || '';
                    if (remote) bokantajMediaCache.delete(remote + '\0playback');
                    URL.revokeObjectURL(src);
                    video.removeAttribute('src');
                    try { video.load(); } catch (err) { /* element already gone */ }
                }
            });
            return;
        }
        scheduleFeedAutoplay();
    });

    document.addEventListener('click', async (event) => {
        const toggle = event.target.closest && event.target.closest('.bokantaj-video-toggle');
        if (toggle) {
            event.preventDefault();
            event.stopPropagation();
            const clip = toggle.closest('.bokantaj-video-shell')?.querySelector('video');
            if (!clip) return;
            if (clip.paused) clip.play().catch(() => {});
            else clip.pause();
            return;
        }
        const sound = event.target.closest && event.target.closest('.bokantaj-video-sound');
        if (sound) {
            event.preventDefault();
            event.stopPropagation();
            setBokantajFeedSound(!bokantajFeedMuted);
            return;
        }
        const expand = event.target.closest && event.target.closest('.bokantaj-video-expand');
        if (expand) {
            event.preventDefault();
            event.stopPropagation();
            openFullPlayer(expand.closest('.bokantaj-video-shell')?.querySelector('video'));
            return;
        }
        const playing = event.target.closest && event.target.closest('video.bokantaj-video[data-feed-video="1"]');
        if (playing) {
            // The first tap hands the video over to the native controls, which
            // is the only way to scrub; after that they own every gesture.
            if (!playing.controls) {
                playing.controls = true;
                playing.closest('.bokantaj-video-shell')?.classList.add('has-controls');
            }
            return;
        }
        const button = event.target.closest && event.target.closest('.bokantaj-video-poster');
        if (button) {
            event.preventDefault();
            button.dataset.explicit = '1';
            openBokantajVideo(button);
        }
    });

    let feedVideoObserver = null;
    let feedAutoplayFrame = 0;

    function feedAutoplayAllowed() {
        if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
        const connection = navigator.connection || navigator.webkitConnection || navigator.mozConnection;
        if (connection && connection.saveData) return false;
        return true;
    }

    function feedVisibleShare(node) {
        const rect = node.getBoundingClientRect();
        if (!(rect.height > 8)) return 0;
        const visible = Math.min(rect.bottom, window.innerHeight) - Math.max(rect.top, 0);
        return Math.max(0, visible / Math.min(rect.height, window.innerHeight));
    }

    function scheduleFeedAutoplay() {
        if (feedAutoplayFrame) return;
        feedAutoplayFrame = window.requestAnimationFrame(() => {
            feedAutoplayFrame = 0;
            playMostVisibleFeedVideo();
        });
    }

    function playMostVisibleFeedVideo() {
        const nodes = [...document.querySelectorAll('.bokantaj-video-poster[data-video-src], video.bokantaj-video[data-feed-video="1"]')];
        let best = null;
        let bestShare = 0.6;
        nodes.forEach((node) => {
            const box = node.closest('.bokantaj-video-shell') || node;
            const share = feedVisibleShare(box);
            if (share > bestShare) {
                best = node;
                bestShare = share;
            }
        });
        document.querySelectorAll('video.bokantaj-video[data-feed-video="1"]').forEach((video) => {
            if (video === best) return;
            if (video.dataset.holdPause === '1') return;
            if (!video.paused) video.pause();
        });
        if (!best || !feedAutoplayAllowed()) return;
        if (best.matches('video')) {
            if (!best.getAttribute('src') && best.dataset.videoSrc) {
                attachFeedSource(best);
                return;
            }
            if (best.paused && best.getAttribute('src')) best.play().catch(() => {});
            return;
        }
        const coded = best.getAttribute('data-coded-ratio');
        if (coded && best.dataset.oriented !== '1') return;
        // The matrix is still unknown. Opening now would lock the coded
        // landscape frame, which is the sideways Hello card.
        if (best.dataset.ratioDeferred === '1' && !best.classList.contains('has-media-ratio')) return;
        openBokantajVideo(best);
    }

    function attachFeedSource(video) {
        const source = video.dataset.videoSrc;
        if (!source || video.dataset.loading === '1') return;
        video.dataset.loading = '1';
        const ios = window.Capacitor && typeof window.Capacitor.getPlatform === 'function' && window.Capacitor.getPlatform() === 'ios';
        const playClip = () => {
            delete video.dataset.loading;
            const started = video.play();
            if (started && typeof started.catch === 'function') started.catch(() => {});
        };
        if (ios) {
            loadBokantajMedia(source, 'playback').then((local) => {
                video.src = local;
                playClip();
            }).catch(() => { delete video.dataset.loading; });
            return;
        }
        video.src = source;
        playClip();
    }

    function feedVideoVisibility() {
        scheduleFeedAutoplay();
    }

    function observeFeedVideos(root) {
        if (!root || typeof IntersectionObserver === 'undefined') return;
        if (!feedVideoObserver) {
            feedVideoObserver = new IntersectionObserver((entries) => {
                entries.forEach(feedVideoVisibility);
            }, { threshold: [0, 0.6] });
        }
        root.querySelectorAll('.bokantaj-video-poster[data-video-src], video.bokantaj-video[data-feed-video="1"]').forEach((node) => {
            if (node.dataset.autoplayBound === '1') return;
            node.dataset.autoplayBound = '1';
            if (node.matches('.bokantaj-video-poster')) ensureVideoPosterOriented(node);
            feedVideoObserver.observe(node);
        });
        scheduleFeedAutoplay();
    }

    function bokantajPhotoGrid(images) {
        const urls = (Array.isArray(images) ? images : []).filter(Boolean).slice(0, 4);
        if (!urls.length) return '';
        const encoded = encodeURIComponent(JSON.stringify(urls));
        const cells = urls.map((url, index) => `
            <button type="button" class="bokantaj-photo" data-photo-index="${index}" aria-label="Agrandir la photo ${index + 1}">
                <img src="${window.escapeHtmlAttr(url)}" alt="" onerror="this.closest('.bokantaj-photo')?.classList.add('is-broken'); this.removeAttribute('src');">
            </button>
        `).join('');
        return `<div class="bokantaj-photos bokantaj-photos-${urls.length}" data-photos="${encoded}">${cells}</div>`;
    }

    function closeBokantajCarousel() {
        const overlay = document.getElementById('bokantajCarousel');
        if (!overlay) return;
        overlay._loadId = (overlay._loadId || 0) + 1;
        overlay.hidden = true;
        setBokantajCarouselWait(overlay, 'ready');
        document.body.classList.remove('bokantaj-carousel-open');
    }

    function ensureBokantajCarouselWait(overlay) {
        if (!overlay || overlay.querySelector('[data-carousel-wait]')) return;
        const wait = document.createElement('div');
        wait.className = 'bokantaj-carousel-wait';
        wait.setAttribute('data-carousel-wait', '');
        wait.hidden = true;
        wait.innerHTML = '<i class="ph ph-spinner lyann-btn-spin" data-carousel-wait-spin aria-hidden="true"></i><span data-carousel-wait-label>Chargement de la photo…</span>';
        overlay.appendChild(wait);
    }

    function setBokantajCarouselWait(overlay, state) {
        ensureBokantajCarouselWait(overlay);
        const wait = overlay.querySelector('[data-carousel-wait]');
        const spin = overlay.querySelector('[data-carousel-wait-spin]');
        const label = overlay.querySelector('[data-carousel-wait-label]');
        overlay.classList.toggle('is-loading', state === 'loading');
        overlay.setAttribute('aria-busy', state === 'loading' ? 'true' : 'false');
        if (!wait) return;
        if (state === 'ready') {
            wait.hidden = true;
            return;
        }
        wait.hidden = false;
        if (spin) spin.hidden = state !== 'loading';
        if (label) label.textContent = state === 'error' ? 'Photo indisponible' : 'Chargement de la photo…';
    }

    function showBokantajCarouselPhoto() {
        const overlay = document.getElementById('bokantajCarousel');
        if (!overlay) return;
        const list = overlay._photos || [];
        const img = overlay.querySelector('.bokantaj-carousel-img');
        const count = overlay.querySelector('.bokantaj-carousel-count');
        const nav = overlay.querySelectorAll('.bokantaj-carousel-nav');
        if (!list.length || !img) return;
        overlay._index = (overlay._index + list.length) % list.length;
        overlay._loadId = (overlay._loadId || 0) + 1;
        const loadId = overlay._loadId;
        const current = list[overlay._index];
        const paint = (src) => {
            if (overlay._loadId !== loadId) return;
            img.src = src;
            img.alt = 'Photo du Bokantaj';
            setBokantajCarouselWait(overlay, 'ready');
        };
        if (String(current).includes('/v1/media/')) {
            img.removeAttribute('src');
            setBokantajCarouselWait(overlay, 'loading');
            loadBokantajMedia(current).then(paint).catch(() => {
                if (overlay._loadId !== loadId) return;
                img.removeAttribute('src');
                img.alt = 'Photo indisponible';
                setBokantajCarouselWait(overlay, 'error');
            });
        } else {
            paint(current);
        }
        if (count) count.textContent = list.length > 1 ? `${overlay._index + 1} / ${list.length}` : '';
        nav.forEach((button) => { button.hidden = list.length < 2; });
    }

    function openBokantajCarousel(urls, startIndex) {
        const photos = (urls || []).filter(Boolean);
        if (!photos.length) return;
        let overlay = document.getElementById('bokantajCarousel');
        if (!overlay) {
            overlay = document.createElement('div');
            overlay.id = 'bokantajCarousel';
            overlay.className = 'bokantaj-carousel';
            overlay.innerHTML = `
                <div class="bokantaj-carousel-bar">
                    <span class="bokantaj-carousel-count"></span>
                    <button type="button" class="bokantaj-carousel-close" data-carousel-close>Fermer</button>
                </div>
                <button type="button" class="bokantaj-carousel-nav bokantaj-carousel-prev" data-carousel-prev aria-label="Photo précédente">‹</button>
                <img class="bokantaj-carousel-img" alt="Photo du Bokantaj">
                <div class="bokantaj-carousel-wait" data-carousel-wait hidden>
                    <i class="ph ph-spinner lyann-btn-spin" data-carousel-wait-spin aria-hidden="true"></i>
                    <span data-carousel-wait-label>Chargement de la photo…</span>
                </div>
                <button type="button" class="bokantaj-carousel-nav bokantaj-carousel-next" data-carousel-next aria-label="Photo suivante">›</button>
            `;
            overlay.hidden = true;
            document.body.appendChild(overlay);
            let touchX = 0;
            let touchY = 0;
            overlay.addEventListener('touchstart', (event) => {
                const point = event.changedTouches && event.changedTouches[0];
                if (!point) return;
                touchX = point.clientX;
                touchY = point.clientY;
            }, { passive: true });
            overlay.addEventListener('touchend', (event) => {
                const point = event.changedTouches && event.changedTouches[0];
                if (!point) return;
                const dx = point.clientX - touchX;
                const dy = point.clientY - touchY;
                if (dy > 72 && Math.abs(dy) > Math.abs(dx)) {
                    closeBokantajCarousel();
                    return;
                }
                if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(dy)) return;
                overlay._index += dx < 0 ? 1 : -1;
                showBokantajCarouselPhoto();
            }, { passive: true });
            overlay.addEventListener('click', (event) => {
                if (event.target === overlay || event.target.closest('[data-carousel-close]')) {
                    closeBokantajCarousel();
                    return;
                }
                if (event.target.closest('[data-carousel-prev]')) overlay._index -= 1;
                else if (event.target.closest('[data-carousel-next]')) overlay._index += 1;
                else if (!event.target.closest('button')) {
                    closeBokantajCarousel();
                    return;
                } else return;
                showBokantajCarouselPhoto();
            });
            document.addEventListener('keydown', (event) => {
                if (!overlay || overlay.hidden) return;
                if (event.key === 'Escape') closeBokantajCarousel();
                if (event.key === 'ArrowLeft') { overlay._index -= 1; showBokantajCarouselPhoto(); }
                if (event.key === 'ArrowRight') { overlay._index += 1; showBokantajCarouselPhoto(); }
            });
        }
        overlay._photos = photos;
        overlay._index = Math.max(0, Math.min(startIndex || 0, photos.length - 1));
        document.body.classList.add('bokantaj-carousel-open');
        overlay.hidden = false;
        showBokantajCarouselPhoto();
    }
    window.LYANN_BOKANTAJ_PHOTOS = { open: openBokantajCarousel, close: closeBokantajCarousel };

    window.renderBokantajCommentRow = function(comment, targetId) {
        const author = comment.profiles;
        const name = author ? window.formatPublicName(author, null, 'Lyanneur') : 'Lyanneur';
        const avatar = window.getLyannAvatarUrl(author?.avatar_url) || window.getLyannDefaultAvatar();
        const date = new Date(comment.created_at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
        const isChild = !!comment.parent_comment_id;
        const me = window.LYANN_AUTH_STATE?.getSnapshot?.()?.userId || window.CURRENT_USER_ID || '';
        const mine = me && String(comment.author_id) === String(me);
        const owner = mine ? `
            <span class="comment-owner-actions">
                <button type="button" class="btn-edit-own-comment" data-comment-id="${comment.id}" data-target-id="${targetId}">Modifier</button>
                <button type="button" class="btn-delete-own-comment" data-comment-id="${comment.id}" data-target-id="${targetId}">Supprimer</button>
            </span>` : '';
        // Only the author receives their own comment while it is being checked.
        const review = comment.awaiting_review
            ? '<span class="comment-review-chip"><i class="ph ph-clock"></i> En cours de vérification</span>'
            : '';
        return `
            <div class="comment-item-row" data-comment-id="${comment.id}" style="display: flex; gap: 10px; font-size: 0.86rem; background: #FFF; padding: 8px 12px; border-radius: 12px; border: 1px solid #E2E8F0; ${isChild ? 'margin-left: 20px; border-left: 3px solid var(--primary);' : ''}">
                <img src="${avatar}" style="width: 28px; height: 28px; border-radius: 50%; object-fit: cover;" alt="">
                <div style="flex: 1;">
                    <div style="display: flex; justify-content: space-between; align-items: center; gap: 8px;">
                        <strong style="color: #1E2822;">${escapeSearchHtml(name)}</strong>
                        <span style="font-size: 0.75rem; color: #94A3B8;">${date}</span>
                    </div>
                    <div class="comment-body" style="color: #334155; margin-top: 2px;">${escapeSearchHtml(comment.content)}</div>
                    <div style="margin-top: 6px; display: flex; align-items: center; gap: 12px; flex-wrap: wrap;">
                        <button type="button" class="btn-reply-comment" data-comment-id="${comment.id}" data-target-id="${targetId}" data-author-name="${escapeSearchHtml(name)}" style="background: none; border: none; padding: 0; color: #4A7C59; font-size: 0.86rem; font-weight: 700; cursor: pointer; display: inline-flex; align-items: center; gap: 4px; min-height: 36px;">
                            <i class="ph ph-arrow-u-up-left"></i> Répondre
                        </button>
                        ${owner}
                        ${review}
                    </div>
                </div>
            </div>`;
    };

    window.editMyComment = async function(commentId, currentText, targetId) {
        if (!commentId) return;
        const client = window.LYANN_API_CLIENT || window.apiClient;
        if (!client?.updateComment) return;
        const next = window.lyannPrompt
            ? await window.lyannPrompt('Modifier le commentaire', 'info', currentText || '')
            : window.prompt('Modifier le commentaire', currentText || '');
        if (next == null) return;
        try {
            await client.updateComment(commentId, next);
            if (window.NotificationService) window.NotificationService.showToast('success', 'Commentaire mis à jour.');
            const toggle = document.querySelector(`.btn-comments-toggle[data-target-id="${targetId}"]`);
            const listEl = document.getElementById(`comments-list-${targetId}`);
            if (listEl && client.getComments) {
                const comments = await client.getComments(targetId, toggle?.dataset.targetType || 'POST');
                listEl.innerHTML = comments.map((row) => window.renderBokantajCommentRow(row, targetId)).join('');
            }
        } catch (err) {
            if (window.lyannAlert) window.lyannAlert(err.message || 'La modification n’a pas abouti.');
        }
    };

    window.deleteMyComment = async function(commentId, targetId) {
        if (!commentId) return;
        const confirmed = window.lyannConfirm
            ? await window.lyannConfirm('Vous êtes sûr de vouloir supprimer votre commentaire ?')
            : window.confirm('Vous êtes sûr de vouloir supprimer votre commentaire ?');
        if (!confirmed) return;
        const client = window.LYANN_API_CLIENT || window.apiClient;
        if (!client?.deleteComment) return;
        try {
            const ok = await client.deleteComment(commentId);
            if (!ok) throw new Error('La suppression n’a pas abouti.');
            if (window.NotificationService) window.NotificationService.showToast('success', 'Commentaire supprimé.');
            const row = document.querySelector(`.btn-delete-own-comment[data-comment-id="${commentId}"]`)?.closest('.comment-item-row');
            if (row) row.remove();
        } catch (err) {
            if (window.lyannAlert) window.lyannAlert(err.message || 'La suppression n’a pas abouti.');
        }
    };

    window.editMyPost = async function(postId) {
        if (!postId) return;
        const client = window.LYANN_API_CLIENT || window.apiClient;
        if (!client?.updatePost) return;
        const current = (currentFlashPosts || []).find(post => post.id === postId);
        const content = window.lyannPrompt
            ? await window.lyannPrompt('Texte de la publication', 'info', current?.content || '')
            : window.prompt('Texte de la publication', current?.content || '');
        if (content == null) return;
        try {
            const updated = await client.updatePost(postId, { content: String(content).trim() });
            const submitted = String(content).trim();
            const edited = !updated || updated.content !== submitted || updated.public_moderation_status === 'approved';
            showPublicationNotice({
                status: updated && updated.public_moderation_status,
                edited: edited && updated && updated.public_moderation_status === 'approved'
            }, 'Publication mise à jour.');
            if (typeof window.loadBokantajFeedFromSupabase === 'function') window.loadBokantajFeedFromSupabase({ force: true });
        } catch (err) {
            if (window.lyannAlert) window.lyannAlert(err.message || 'La modification n’a pas abouti.');
        }
    };

    window.deleteMyPost = async function(postId) {
        if (!postId) return;
        const confirmed = window.lyannConfirm
            ? await window.lyannConfirm('Vous êtes sûr de vouloir supprimer votre publication ?')
            : window.confirm('Vous êtes sûr de vouloir supprimer votre publication ?');
        if (!confirmed) return;
        const client = window.LYANN_API_CLIENT || window.apiClient;
        if (!client?.deletePost) return;
        try {
            await client.deletePost(postId);
            if (window.NotificationService) window.NotificationService.showToast('success', 'Publication supprimée.');
            if (typeof window.loadBokantajFeedFromSupabase === 'function') window.loadBokantajFeedFromSupabase({ force: true });
        } catch (err) {
            if (window.lyannAlert) window.lyannAlert(err.message || 'La suppression n’a pas abouti.');
        }
    };

    window.openAnnouncementEditor = async function(requestId) {
        if (!requestId) return;
        const client = window.LYANN_API_CLIENT || window.apiClient;
        if (!client?.getRequest || typeof window.openLyannWizard !== 'function') return;
        let current = null;
        try {
            current = await client.getRequest(requestId);
        } catch (err) {
            if (window.lyannAlert) window.lyannAlert(err.message || 'Annonce introuvable.');
            return;
        }
        if (!current) return;
        if (typeof window.closeLyannDetailSurface === 'function') window.closeLyannDetailSurface('edit');
        if (typeof window.closeUserAccountModal === 'function') window.closeUserAccountModal();
        window._lyannEditingRequestId = requestId;
        await window.openLyannWizard({ editingRequestId: requestId });
        const titleInput = document.getElementById('wizardTitleInput');
        const descInput = document.getElementById('wizardDescInput');
        const titleBlock = document.getElementById('wizardTitleBlock');
        if (titleBlock) titleBlock.hidden = false;
        if (titleInput) titleInput.value = current.title || '';
        if (descInput) descInput.value = current.description || '';
        const dateType = document.getElementById('wizardDateType');
        if (dateType && current.date_mode) dateType.value = current.date_mode;
        if (typeof window.updateWizardDateState === 'function') window.updateWizardDateState();
        if (current.date_mode === 'EXACT' && current.scheduled_at) {
            const when = new Date(current.scheduled_at);
            if (!Number.isNaN(when.getTime())) {
                const day = document.getElementById('wizardDateInput');
                const time = document.getElementById('wizardTimeInput');
                if (day) day.value = when.toISOString().slice(0, 10);
                if (time) time.value = when.toISOString().slice(11, 16);
            }
        }
        const storedMode = String(current.price_mode || '').toUpperCase();
        const storedBudget = current.budget == null || current.budget === '' ? null : Number(current.budget);
        const storedMax = current.budget_max == null || current.budget_max === '' ? null : Number(current.budget_max);
        window.wizardPreservedPrice = storedMode === 'RANGE' || (!storedMode && storedBudget != null && storedMax != null)
            ? { price_mode: 'RANGE', budget: storedBudget, budget_max: storedMax }
            : (storedMode === 'FIXED' || (!storedMode && storedBudget != null)
                ? { price_mode: 'FIXED', budget: storedBudget, budget_max: null }
                : { price_mode: 'QUOTE', budget: null, budget_max: null });
        const citySelect = document.getElementById('wizardCitySelect');
        const cityName = String(current.location || '').split('(')[0].trim();
        if (citySelect && cityName) {
            const option = Array.from(citySelect.options).find((item) => item.value === cityName || item.textContent.trim() === cityName);
            if (option) citySelect.value = option.value;
        }
        const submit = document.getElementById('wizardBtnSubmit');
        if (submit) submit.innerHTML = 'ENREGISTRER';
    };
    window.editMyAnnouncement = window.openAnnouncementEditor;

    function bokantajOrigin(filters) {
        const geo = window.LYANN_GEO;
        const active = filters || bokantajFilters;
        if (!geo || typeof geo.referencePoint !== 'function') return null;
        const point = geo.referencePoint();
        if (point) return point;
        if (active.zone === 'commune' && active.commune && typeof geo.coordinatesFor === 'function') {
            return geo.coordinatesFor(active.commune, '');
        }
        return null;
    }

    function bokantajFiltersAreActive() {
        return bokantajFilters.types.length > 0
            || bokantajFilters.period !== 'all'
            || bokantajFilters.zone === 'nearby'
            || (bokantajFilters.zone === 'commune' && !!bokantajFilters.commune);
    }

    function annotateBokantajDistance(post, filters, sortMode) {
        const geo = window.LYANN_GEO;
        const active = filters || bokantajFilters;
        const mode = sortMode || bokantajSortMode;
        const origin = bokantajOrigin(active);
        const showDistance = mode === 'nearby' || active.zone === 'nearby';
        if (!showDistance || !geo || !origin || typeof geo.coordinatesFor !== 'function' || typeof geo.distanceKm !== 'function') {
            post._distanceKm = null;
            return post;
        }
        const target = geo.coordinatesFor(post.location || post.city || '', post.territory || post.territoryKey || '');
        const km = target ? geo.distanceKm(origin, target) : null;
        post._distanceKm = Number.isFinite(km) ? km : null;
        return post;
    }

    function bokantajPassesSafety(post) {
        const activeUserId = window.CURRENT_USER_ID || window.LYANN_CURRENT_USER?.id;
        const safetyEngine = window.LyannSafetyEngine || null;
        if (activeUserId && safetyEngine && typeof safetyEngine.isUserBlocked === 'function') {
            const authorId = post.author_id || post.memberId;
            if (authorId && safetyEngine.isUserBlocked(activeUserId, authorId)) return false;
        }
        return true;
    }

    function bokantajVisiblePosts(filters, sortMode) {
        const query = window.LYANN_BOKANTAJ_QUERY;
        const active = filters || bokantajFilters;
        const mode = sortMode || bokantajSortMode;
        const now = new Date();
        const list = currentFlashPosts.filter((post) => {
            if (!post || !bokantajPassesSafety(post)) return false;
            const repo = window.LYANN_BOKANTAJ_REPOSITORY;
            const viewerId = window.LYANN_AUTH_STATE?.getSnapshot?.()?.userId || window.CURRENT_USER_ID || window.LYANN_CURRENT_USER?.id;
            if (repo && typeof repo.isPubliclyVisible === 'function' && !repo.isPubliclyVisible(post, viewerId)) return false;
            if (query && !query.postMatchesTypes(post, active.types)) return false;
            if (query && !query.postWithinPeriod(post, active.period, now)) return false;
            if (query && !query.postMatchesTerritory(post, bokantajTerritory)) return false;
            if (active.zone === 'commune' && active.commune && query && !query.communeMatches(post, active.commune)) return false;
            annotateBokantajDistance(post, active, mode);
            if (active.zone === 'nearby') {
                if (!Number.isFinite(post._distanceKm)) return false;
                if (post._distanceKm > Number(active.radiusKm || 0)) return false;
            }
            return true;
        });
        return query ? query.sortPosts(list, mode) : list;
    }

    async function revealBokantajPost(postId) {
        const id = String(postId || '');
        if (!/^[A-Za-z0-9-]{1,80}$/.test(id)) return { ok: false, reason: 'missing' };
        bokantajFilters.types = [];
        bokantajFilters.zone = 'all';
        bokantajFilters.period = 'all';
        bokantajFilters.commune = '';
        bokantajSortMode = 'recent';
        activeFeedTypeFilter = 'all';
        activeFeedTerritoryFilter = 'all';
        if (typeof paintBokantajFilterDraft === 'function') paintBokantajFilterDraft();
        let post = (currentFlashPosts || []).find((item) => item && String(item.id) === id);
        if (!post && window.LYANN_API_CLIENT && typeof window.LYANN_API_CLIENT.getApprovedBokantajPost === 'function') {
            let fetched = null;
            try { fetched = await window.LYANN_API_CLIENT.getApprovedBokantajPost(id); } catch (_) { fetched = null; }
            if (fetched && fetched.public_moderation_status === 'approved') {
                const card = formatOwnCreatedPost(fetched);
                card.author_name = fetched.author_name || card.author_name;
                card.moderation_status = 'approved';
                currentFlashPosts = [card, ...currentFlashPosts.filter((item) => item && item.id !== card.id)];
                bokantajFeedState = 'READY';
                post = card;
            }
        }
        let guard = 0;
        while (!post && bokantajHasMore && bokantajCursor && guard < 6 && window.LYANN_BOKANTAJ_REPOSITORY) {
            guard += 1;
            const page = await window.LYANN_BOKANTAJ_REPOSITORY.load({ before: bokantajCursor, territory: bokantajTerritory });
            const items = Array.isArray(page) ? page : [];
            const seen = new Set(currentFlashPosts.map((item) => item && item.id));
            items.forEach((item) => {
                if (item && !seen.has(item.id)) currentFlashPosts.push(item);
            });
            const revealCursor = window.LYANN_BOKANTAJ_REPOSITORY.cursor() || (items.length ? items[items.length - 1].created_at : null);
            bokantajHasMore = window.LYANN_BOKANTAJ_REPOSITORY.hasMore() && !!revealCursor && revealCursor !== bokantajCursor;
            if (revealCursor) bokantajCursor = revealCursor;
            post = currentFlashPosts.find((item) => item && String(item.id) === id);
        }
        const visible = post && window.LYANN_BOKANTAJ_REPOSITORY
            && typeof window.LYANN_BOKANTAJ_REPOSITORY.isPubliclyVisible === 'function'
            ? window.LYANN_BOKANTAJ_REPOSITORY.isPubliclyVisible(post)
            : !!post;
        const feed = document.getElementById('flashFeedContainer');
        if (!post || !visible) {
            renderFlashFeed();
            if (feed) {
                const note = document.createElement('p');
                note.className = 'bokantaj-reveal-miss';
                note.setAttribute('role', 'status');
                note.textContent = 'Cette publication n’est plus disponible.';
                feed.prepend(note);
            }
            return { ok: false, reason: 'unavailable' };
        }
        renderFlashFeed();
        const card = document.getElementById(post.id);
        if (!card) return { ok: false, reason: 'unavailable' };
        card.scrollIntoView({ behavior: 'smooth', block: 'center' });
        card.classList.add('is-map-focus');
        window.setTimeout(() => card.classList.remove('is-map-focus'), 3200);
        return { ok: true };
    }
    window.LYANN_BOKANTAJ_FEED = Object.freeze({ revealPost: revealBokantajPost });

    function syncBokantajChrome() {
        document.querySelectorAll('.bokantaj-sort-tab').forEach((btn) => {
            const on = btn.dataset.sort === bokantajSortMode;
            btn.classList.toggle('is-selected', on);
            btn.setAttribute('aria-selected', on ? 'true' : 'false');
        });
        const dot = document.getElementById('activeFilterBadge');
        if (dot) dot.hidden = !bokantajFiltersAreActive();
        const hint = document.getElementById('bokantajNearbyHint');
        if (hint) hint.hidden = !(bokantajSortMode === 'nearby' && bokantajOrigin());
        const applyBtn = document.getElementById('btnApplyBokantajSheetFilters');
        if (applyBtn && document.getElementById('bokantajFilterSheetModal')?.classList.contains('active')) {
            const draft = readBokantajFilterDraft();
            const complete = (bokantajFeedState === 'READY' || bokantajFeedState === 'EMPTY') && !bokantajHasMore;
            const count = complete ? bokantajVisiblePosts(draft, bokantajSortMode).length : null;
            const plural = count === 0 || count > 1;
            applyBtn.textContent = count == null
                ? 'Afficher les publications'
                : `Afficher ${count} publication${plural ? 's' : ''}`;
        }
    }

    function bokantajLocationGateHtml() {
        const denied = bokantajLocationAsked
            ? '<p>La localisation n’est pas disponible. Choisissez une zone pour voir les publications proches.</p>'
            : '<p>Pour classer les publications les plus proches, activez la localisation ou choisissez une zone.</p>';
        return `
            <div class="bokantaj-location-gate">
                ${denied}
                <div class="bokantaj-location-actions">
                    <button type="button" class="btn btn-primary" id="bokantajEnableLocation">Activer la localisation</button>
                    <button type="button" class="btn btn-outline" id="bokantajManualZone">Choisir une zone</button>
                </div>
            </div>
        `;
    }

    async function hydrateBokantajReference() {
        const geo = window.LYANN_GEO;
        if (!geo) return false;
        if (typeof geo.referencePoint === 'function' && geo.referencePoint()) return true;
        let profile = window.LYANN_CURRENT_USER_PROFILE;
        if (!profile?.city && window.LYANN_API_CLIENT?.getCurrentUser && window.LYANN_API_CLIENT.getUserProfile) {
            try {
                const user = await window.LYANN_API_CLIENT.getCurrentUser();
                if (user?.id) profile = await window.LYANN_API_CLIENT.getUserProfile(user.id);
            } catch (_) { profile = null; }
        }
        if (profile?.city && typeof geo.setViewerLocation === 'function') {
            return geo.setViewerLocation(profile.city, profile.territory);
        }
        return Boolean(geo.referencePoint && geo.referencePoint());
    }

    function renderFlashFeed() {
        syncBokantajChrome();
        const feedContainer = document.getElementById('flashFeedContainer');
        if (!feedContainer) {
            console.warn("[BOKANTAJ] feed container NOT found (#flashFeedContainer)");
            return;
        }
        console.log("[BOKANTAJ] feed container found (#flashFeedContainer)");

        if (bokantajFeedState === 'LOADING') {
            window.LYANN_SKELETON?.show(feedContainer, 'bokantaj', 3);
            return;
        }
        window.LYANN_SKELETON?.clear(feedContainer);
        feedContainer.removeAttribute('data-feed-pending');

        if (bokantajFeedState === 'ERROR') {
            feedContainer.innerHTML = `
                <div class="text-center" style="padding: 45px 20px; background: #FFF; border-radius: var(--radius-xl); border: 1.5px dashed #FCA5A5;">
                    <i class="ph ph-warning-circle" style="font-size: 2.5rem; color: #DC2626; margin-bottom: 12px;"></i>
                    <h4 style="font-weight: 800; font-size: 1.1rem; margin-bottom: 6px; color: #1E293B;">Impossible de charger le Bokantaj pour le moment.</h4>
                    <p style="color: var(--text-muted); font-size: 0.9rem; margin-bottom: 18px;">Vérifiez votre connexion, puis réessayez.</p>
                    <button class="btn btn-primary" onclick="window.loadBokantajFeedFromSupabase()" style="font-weight: 700; gap: 6px;">
                        <i class="ph ph-arrows-clockwise"></i> Réessayer
                    </button>
                </div>
            `;
            return;
        }

        const needsOrigin = bokantajSortMode === 'nearby' || bokantajFilters.zone === 'nearby';
        if (needsOrigin && !bokantajOrigin()) {
            syncBokantajChrome();
            feedContainer.innerHTML = bokantajLocationGateHtml();
            return;
        }

        if (bokantajFeedState === 'EMPTY') {
            feedContainer.innerHTML = `
                <div class="text-center" style="padding: 50px 20px; background: #FFF; border-radius: var(--radius-xl); border: 1.5px dashed var(--border);">
                    <i class="ph ph-chats-teardrop" style="font-size: 2.5rem; color: var(--primary-light); margin-bottom: 12px;"></i>
                    <h4 style="font-weight: 800; font-size: 1.1rem; margin-bottom: 6px; color: #1E293B;">Le Bokantaj est encore calme…</h4>
                    <p style="color: var(--text-muted); font-size: 0.9rem; margin-bottom: 18px;">Soyez parmi les premiers à partager quelque chose.</p>
                    <button type="button" class="btn btn-primary" id="btnEmptyBokantajShare" style="font-weight: 700;">Écrire un Lyann</button>
                </div>
            `;
            return;
        }

        try {
            syncBokantajChrome();
            let filtered = bokantajVisiblePosts();

                if (filtered.length === 0) {
                const nearbyMiss = bokantajSortMode === 'nearby' && currentFlashPosts.length > 0 && !bokantajFiltersAreActive();
                const localEmpty = bokantajFilters.zone === 'nearby' || (bokantajFilters.zone === 'commune' && bokantajFilters.commune);
                if (localEmpty && !nearbyMiss) {
                    feedContainer.innerHTML = `
                        <div class="text-center" style="padding: 50px 20px; background: #FFF; border-radius: var(--radius-xl); border: 1.5px dashed var(--border);">
                            <i class="ph ph-chats-teardrop" style="font-size: 2.5rem; color: var(--primary-light); margin-bottom: 12px;"></i>
                            <h4 style="font-weight: 800; font-size: 1.1rem; margin-bottom: 6px; color: #1E293B;">Le Bokantaj est encore calme par ici.</h4>
                            <p style="color: var(--text-muted); font-size: 0.9rem; margin-bottom: 18px;">Soyez parmi les premiers à partager quelque chose dans votre commune.</p>
                            <button type="button" class="btn btn-primary" id="btnEmptyBokantajShare" style="font-weight: 700;">Écrire un Lyann</button>
                        </div>
                    `;
                    return;
                }
                feedContainer.innerHTML = `
                    <div class="text-center" style="padding: 40px 20px; background: #FFF; border-radius: var(--radius-xl); border: 1.5px dashed var(--border);">
                        <i class="ph ph-funnel" style="font-size: 2.2rem; color: var(--text-muted); margin-bottom: 10px;"></i>
                        <h4 style="font-weight: 800; font-size: 1.05rem; margin-bottom: 4px; color: #1E293B;">${nearbyMiss ? 'Aucune publication n’a de lieu précis.' : 'Aucun contenu pour ces filtres'}</h4>
                        <p style="color: var(--text-muted); font-size: 0.88rem;">Essayez un autre type, une autre zone ou une autre période.</p>
                        ${bokantajHasMore ? '<button type="button" class="btn btn-outline" id="bokantajLoadMore" style="margin-top:12px;">Charger des publications plus anciennes</button>' : ''}
                    </div>
                `;
                console.log("[BOKANTAJ] render complete (0 filtered items)");
                return;
            }

            const safeMembers = window.LYANN_MEMBERS || [];
            function safeMentions(text) {
                if (!text) return '';
                return window.escapeHtmlAttr(String(text)).replace(/@([A-Za-z0-9_À-ÿ-]+)/g, (match, username) => {
                    const cleanName = username.replace(/_/g, ' ');
                    const matched = safeMembers.find(m => m && m.name && m.name.toLowerCase().includes(cleanName.toLowerCase()));
                    const memberId = matched ? matched.id : 1;
                    return `<a href="#" class="user-mention-tag trigger-quick-profile" data-member-id="${memberId}">${match}</a>`;
                });
            }

            const authSnapshot = window.LYANN_AUTH_STATE?.getSnapshot?.();
            const currentAuthUserId = authSnapshot?.userId || window.CURRENT_USER_ID || window.LYANN_CURRENT_USER?.id;

            // Fault Isolation: Individual item render with try/catch
            feedContainer.innerHTML = filtered.map((post, postIdx) => {
                try {
                    console.debug('[BOKANTAJ ITEM]', {
                        index: postIdx,
                        id: post?.id,
                        item_type: post?.item_type
                    });

                    const isLyann = post.item_type === 'LYANN' || post.type === 'lyann';
                    const targetType = isLyann ? 'LYANN' : 'POST';
                    const targetId = post.request_id || post.id || '';
                    const authorId = post.requester_id || post.user_id || post.author_id || post.memberId || post.created_by || '';
                    const isOwnLyann = isLyann && currentAuthUserId && (authorId === currentAuthUserId);
                    const isOwnPost = !isLyann && currentAuthUserId && (authorId === currentAuthUserId);
                    
                    let mediaHTML = '';
                    const photoList = (post.images && post.images.length) ? post.images : (post.image ? [post.image] : []);
                    const stills = photoList.filter((url) => !window.LYANN_BOKANTAJ_VIDEO?.isPosterUrl?.(url));
                    if (stills.length) mediaHTML = bokantajPhotoGrid(stills);
                    const videoList = Array.isArray(post.videos) ? post.videos.filter(Boolean) : [];
                    if (videoList.length && window.LYANN_BOKANTAJ_VIDEO) {
                        mediaHTML += videoList.map((url) => window.LYANN_BOKANTAJ_VIDEO.playbackMarkup(url, window.LYANN_BOKANTAJ_VIDEO.posterFor(url, photoList.concat(videoList)))).join('');
                    }

                    let actionBtnHTML = '';
                    if (isLyann) {
                        if (isOwnLyann) {
                            actionBtnHTML = `<button class="flash-action-btn btn-open-lyann-detail" data-request-id="${targetId}" style="background: rgba(74, 124, 89, 0.12); color: #2D5A39; font-weight: 800; border-radius: 20px; min-height: 40px;"><i class="ph ph-sliders"></i> <span>Voir / Gérer</span></button>`;
                        } else {
                            actionBtnHTML = `
                                <button class="flash-action-btn btn-open-lyann-detail" data-request-id="${targetId}" style="background: #F1F5F9; color: #334155; font-weight: 700; border-radius: 20px; min-height: 40px;"><i class="ph ph-eye"></i> <span>Voir le Lyann</span></button>
                                <button class="flash-action-btn btn-help-lyann" data-request-id="${targetId}" data-requester-id="${authorId}" data-requester-name="${window.escapeHtmlAttr(post.author_name || post.authorName || '')}" data-requester-avatar="${window.escapeHtmlAttr(window.resolveLyannAvatarSrc(post.author_avatar || post.authorAvatar))}" data-title="${window.escapeHtmlAttr(post.title || post.content || '')}" style="background: var(--primary); color: #FFF; font-weight: 800; border-radius: 20px; min-height: 40px;"><span>Lyanner</span></button>
                            `;
                        }
                    } else {
                        actionBtnHTML = '';
                    }

                    const userHasLiked = !!post.user_has_liked;
                    const displayLikes = post.likes || 0;
                    
                    // Clean category badge
                    let cleanCat = (post.category || 'Demande').trim();
                    if (cleanCat.includes(' - ')) cleanCat = cleanCat.split(' - ')[0].trim();
                    if (cleanCat.includes(' — ')) cleanCat = cleanCat.split(' — ')[0].trim();
                    if (cleanCat.includes(' > ')) cleanCat = cleanCat.split(' > ')[0].trim();

                    const badgeLabel = isLyann ? `LYANN · ${cleanCat}` : (post.badge || 'PUBLICATION');
                    const badgeHasEmoji = /^[^\p{L}\p{N}\s]/u.test(badgeLabel);
                    const badgeIcon = !isLyann && !badgeHasEmoji && /^ph-[a-z-]+$/.test(post.badgeIcon || '') ? `<i class="ph ${post.badgeIcon}" aria-hidden="true"></i> ` : '';
                    const badgeText = badgeIcon + window.escapeHtmlAttr(badgeLabel);
                    
                    let authorDisplayName = post.author_name || post.authorName;
                    if ((!authorDisplayName || authorDisplayName === 'Lyanneur' || isUUID(authorDisplayName)) && authorId && isUUID(authorId) && window.LYANN_PROFILES_CACHE && window.LYANN_PROFILES_CACHE[authorId]) {
                        authorDisplayName = window.LYANN_PROFILES_CACHE[authorId].displayName;
                    }
                    if (!authorDisplayName || isUUID(authorDisplayName)) authorDisplayName = 'Lyanneur';
                    const authorDisplayNameHtml = window.escapeHtmlAttr(authorDisplayName);

                    const placeLabel = post.place_label || post.author_city || post.location || '';
                    const locationText = placeLabel ? window.escapeHtmlAttr(placeLabel) : '';
                    const mappedPoint = !isLyann && post.place_label && post.place_lat != null && post.place_lng != null
                        && Number.isFinite(Number(post.place_lat)) && Number.isFinite(Number(post.place_lng));
                    const mapShortcut = mappedPoint
                        ? '<button type="button" class="bokantaj-post-map-link" data-bokantaj-map-post="' + window.escapeHtmlAttr(targetId)
                            + '" data-map-lat="' + Number(post.place_lat) + '" data-map-lng="' + Number(post.place_lng)
                            + '"><i class="ph ph-map-pin" aria-hidden="true"></i> 📍 Localisation · ' + window.escapeHtmlAttr(post.place_label)
                            + '</button>'
                        : '';
                    const distanceLabel = Number.isFinite(post._distanceKm) && window.LYANN_BOKANTAJ_QUERY
                        ? window.LYANN_BOKANTAJ_QUERY.formatDistanceKm(post._distanceKm, window.LYANN_GEO?.hasPreciseLocation?.())
                        : '';
                    const timeAgoText = post.created_at ? new Date(post.created_at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }) : (post.timeAgo || 'Récemment');
                    
                    const rawTitle = (post.title || '').trim();
                    const rawContent = (post.content || '').trim();
                    const isTitleTaxonomy = isLyann && (rawTitle.includes(' - ') || rawTitle.includes(' — ') || rawTitle === post.category || (rawTitle.length > 45 && rawTitle.includes('&')));
                    
                    let cardHeadline = '';
                    let cardBody = '';

                    if (isLyann) {
                        if (rawTitle && !isTitleTaxonomy && rawTitle !== rawContent) {
                            cardHeadline = rawTitle;
                            cardBody = rawContent;
                        } else {
                            cardHeadline = rawContent || rawTitle || 'Besoin d\'aide';
                            cardBody = (rawTitle && !isTitleTaxonomy && rawTitle !== cardHeadline) ? rawTitle : '';
                        }
                    } else {
                        cardHeadline = rawTitle;
                        cardBody = rawContent;
                    }

                    const cardTitleHTML = cardHeadline ? `<div class="lyann-card-title" style="font-family: 'Outfit', sans-serif; font-weight: 650; font-size: 1.15rem; color: #17231C; line-height: 1.3; letter-spacing: -0.015em; margin-bottom: 4px; word-break: break-word;">${window.escapeHtmlAttr(cardHeadline)}</div>` : '';
                    const cardBodyHTML = cardBody ? `<div class="lyann-card-description" style="font-family: 'Outfit', sans-serif; font-weight: 450; font-size: 1.05rem; color: #334155; line-height: 1.5; word-break: break-word; margin-top: 2px;">${safeMentions(cardBody)}</div>` : '';
                    const sourceDate = post.source_published_at ? new Date(post.source_published_at) : null;
                    const sourceDateText = sourceDate && !Number.isNaN(sourceDate.getTime()) ? sourceDate.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
                    const sourceHTML = post.source_url ? `<p class="lyann-post-source" style="margin:8px 0 0; font-size:0.75rem; color:#64748B;">Source · <a href="${window.escapeHtmlAttr(post.source_url)}" target="_blank" rel="noopener noreferrer">${window.escapeHtmlAttr(post.source_name || 'Publication originale')}</a>${sourceDateText ? ` · ${window.escapeHtmlAttr(sourceDateText)}` : ''}</p>` : '';
                    const budgetHTML = (isLyann && post.budget) ? ` · Budget : ${window.escapeHtmlAttr(post.budget)} €` : '';

                    let hasBodyContent = cardHeadline || cardBody || mediaHTML;
                    let bodyBlockHTML = hasBodyContent || sourceHTML ? `<div class="flash-card-body" style="margin-top: 6px; margin-bottom: 8px; width: 100%; box-sizing: border-box;">${cardTitleHTML}${cardBodyHTML}${mediaHTML}${sourceHTML}</div>` : '';

                    let ctaRowHTML = '';

                    if (isLyann) {
                        const viewLabel = isOwnLyann ? 'Gérer' : 'Voir';
                        const viewIcon = isOwnLyann ? 'ph-sliders' : 'ph-eye';
                        
                        const secondaryCtaHTML = `<button class="flash-action-btn btn-open-lyann-detail lyann-cta-secondary" data-request-id="${targetId}"><i class="ph ${viewIcon}"></i> <span>${viewLabel}</span></button>`;
                        
                        if (!isOwnLyann) {
                            const primaryCtaHTML = `<button class="flash-action-btn btn-help-lyann lyann-cta-primary" data-request-id="${targetId}" data-requester-id="${authorId}" data-requester-name="${window.escapeHtmlAttr(authorDisplayName)}" data-requester-avatar="${window.escapeHtmlAttr(window.resolveLyannAvatarSrc(post.author_avatar || post.authorAvatar))}" data-title="${window.escapeHtmlAttr(post.title || post.content || '')}"><span>Lyanner</span></button>`;
                            
                            ctaRowHTML = `
                                <div class="lyann-cta-row" style="display: grid; grid-template-columns: 1fr 1fr; gap: 10px; width: 100%; box-sizing: border-box; margin-top: 8px;">
                                    ${secondaryCtaHTML}
                                    ${primaryCtaHTML}
                                </div>
                            `;
                        } else {
                            ctaRowHTML = `
                                <div class="lyann-own-toolbar">
                                    <button type="button" class="is-edit btn-open-lyann-detail" data-request-id="${targetId}"><i class="ph ph-eye"></i> Voir</button>
                                    <button type="button" class="is-edit btn-edit-own-lyann" data-request-id="${targetId}"><i class="ph ph-pencil-simple"></i> Modifier</button>
                                    <button type="button" class="is-delete btn-delete-own-lyann" data-request-id="${targetId}"><i class="ph ph-trash"></i> Supprimer</button>
                                </div>
                            `;
                        }
                    }

                    const reportMenuHTML = (!isOwnPost && !isOwnLyann && targetId) ? `
                                    <details class="lyann-post-menu">
                                        <summary aria-label="Plus d'actions"><i class="ph-bold ph-dots-three"></i></summary>
                                        <div class="lyann-post-menu-panel">
                                            <button type="button" class="btn-report-feed-item" data-target-id="${targetId}" data-target-type="${targetType}">Signaler</button>
                                        </div>
                                    </details>` : '';
                    const ownPostToolbar = isOwnPost ? `<div class="lyann-own-toolbar"><button type="button" class="is-edit btn-edit-own-post" data-post-id="${targetId}"><i class="ph ph-pencil-simple"></i> Modifier</button><button type="button" class="is-delete btn-delete-own-post" data-post-id="${targetId}"><i class="ph ph-trash"></i> Supprimer</button></div>` : '';

                    return `
                        <div class="flash-card ${isLyann ? 'lyann-card' : ''}" id="${post.id || ''}" style="${isLyann ? 'background: #FAF6F0; border-radius: 20px; padding: 12px 14px; margin-bottom: 12px; border: 1px solid rgba(74, 124, 89, 0.28); box-shadow: 0 4px 16px rgba(15, 23, 18, 0.06), 0 1px 3px rgba(0, 0, 0, 0.03); width: 100%; max-width: 100%; box-sizing: border-box; overflow: hidden;' : 'background: #FFFFFF; border-radius: 20px; padding: 12px 14px; margin-bottom: 12px; border: 1px solid rgba(0, 0, 0, 0.12); box-shadow: 0 4px 16px rgba(0, 0, 0, 0.04), 0 1px 3px rgba(0, 0, 0, 0.02); width: 100%; max-width: 100%; box-sizing: border-box; overflow: hidden;'}">
                            <!-- HEADER NORMAL FLOW: IDENTITY (ROW 1) + CATEGORY BADGE (ROW 2) FOR ZERO OVERFLOW -->
                            <div class="flash-card-header" style="display: flex; flex-direction: column; gap: 6px; margin-bottom: 8px; width: 100%; box-sizing: border-box;">
                                <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; box-sizing: border-box;">
                                    <div class="flash-author-block trigger-quick-profile" role="button" tabindex="0" data-member-id="${authorId}" style="cursor: pointer; display: flex; align-items: center; gap: 10px; min-width: 0; flex: 1;">
                                        <img src="${window.escapeHtmlAttr(window.resolveLyannAvatarSrc(post.author_avatar || post.authorAvatar))}" onerror="window.handleAvatarError(this)" alt="${window.escapeHtmlAttr(authorDisplayName)}" class="flash-avatar" style="width: 44px; height: 44px; border-radius: 50%; object-fit: cover; flex-shrink: 0;">
                                        <div class="flash-author-info" style="line-height: 1.25; min-width: 0; flex: 1;">
                                            <strong class="lyann-author-name" style="font-family: 'Outfit', sans-serif; color: #17231C; font-size: 0.92rem; font-weight: 600; display: flex; align-items: center; gap: 4px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${authorDisplayNameHtml}${post.editorial ? '' : ' <i class="ph-fill ph-check-circle" style="color: #4A7C59; font-size: 0.82rem; flex-shrink: 0;"></i>'}</strong>
                                            ${post.editorial ? '<span style="display:block; font-size:0.72rem; font-weight:650; color:#35583F;">Compte éditorial LYANN</span>' : ''}
                                            <span class="lyann-author-meta" style="display: block; font-size: 0.76rem; font-weight: 500; color: #64748B; margin-top: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${locationText ? `<i class="ph ph-map-pin" style="font-size: 0.74rem;"></i> ${locationText} · ` : ''}${distanceLabel ? `${window.escapeHtmlAttr(distanceLabel)} · ` : ''}${timeAgoText}${budgetHTML}</span>
                                        </div>
                                    </div>
                                    ${reportMenuHTML}
                                    <button type="button" class="lyann-favorite-btn btn-fav-toggle" data-favorite-type="${isLyann ? 'REQUEST' : 'BOKANTAJ_POST'}" data-favorite-id="${targetId}" data-fav-type="${isLyann ? 'REQUEST' : 'BOKANTAJ_POST'}" data-fav-id="${targetId}" data-surface="bokantaj-feed" aria-label="Ajouter aux favoris" title="Ajouter aux favoris" style="background: none; border: none; padding: 10px; min-width: 44px; min-height: 44px; display: inline-flex; align-items: center; justify-content: center; color: #94A3B8; font-size: 1.3rem; cursor: pointer; border-radius: 50%; position: relative; z-index: 20; pointer-events: auto; touch-action: manipulation; -webkit-tap-highlight-color: transparent; flex-shrink: 0;">
                                        <i class="ph ph-bookmark-simple"></i>
                                    </button>
                                </div>
                                <div class="flash-meta-badges" style="display: flex; align-items: center; width: 100%; box-sizing: border-box; margin-top: 2px;">
                                    <span class="flash-badge-default" style="${isLyann ? 'background: rgba(74, 124, 89, 0.12); color: #1F3827; font-weight: 500; padding: 3px 10px; border-radius: 12px; font-size: 0.7rem; text-transform: uppercase; display: inline-block; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; box-sizing: border-box; letter-spacing: 0.02em;' : 'background: #F1F5F9; color: #475569; font-weight: 500; padding: 3px 10px; border-radius: 12px; font-size: 0.7rem; display: inline-block; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; box-sizing: border-box;'}">${badgeText}</span>
                                    ${!isLyann && post.moderation_status === 'pending' ? `<span class="bokantaj-pending-chip" title="Publication enregistrée, vérification avant diffusion aux autres membres">${(post.videos && post.videos.length) ? 'Vidéo en cours de vérification' : 'En cours de chargement'}</span>` : ''}
                                </div>
                            </div>


                            <!-- BODY BLOCK: HERO TITLE & CONTENT (CONDITIONNEL, SANS GAP SI VIDE) -->
                            ${bodyBlockHTML}

                            ${mapShortcut}
                            <!-- FOOTER / ACTIONS ROW: SOCIAL ROW (L1) + METIER CTA ROW (L2) -->
                            <div class="flash-card-footer" style="display: flex; flex-direction: column; gap: 6px; margin-top: 10px; padding-top: 10px; border-top: 1px solid rgba(0,0,0,0.06); width: 100%; box-sizing: border-box;">
                                <!-- L1: SOCIAL ROW (DISCRÈTE, LÉGÈRE, SANS BOUTON VOIR) -->
                                <div style="display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; box-sizing: border-box;">
                                    <div class="flash-actions-bar" style="display: flex; align-items: center; gap: 16px; min-width: 0; width: 100%;">
                                        <button class="flash-action-btn btn-like-flash ${userHasLiked ? 'liked' : ''}" data-target-id="${targetId}" data-target-type="${targetType}" style="background: none; border: none; color: ${userHasLiked ? '#E76F51' : '#64748B'}; font-weight: 500; font-size: 0.75rem; cursor: pointer; padding: 2px 0; display: inline-flex; align-items: center; gap: 4px; flex-shrink: 0;">
                                            <i class="ph-fill ph-heart" style="color: ${userHasLiked ? '#E76F51' : '#94A3B8'}; font-size: 1.05rem;"></i> <span class="like-count">${displayLikes} J'aime</span>
                                        </button>
                                        <button class="flash-action-btn btn-comments-toggle" data-target-id="${targetId}" data-target-type="${targetType}" style="background: none; border: none; color: #64748B; font-weight: 500; font-size: 0.75rem; cursor: pointer; padding: 2px 0; display: inline-flex; align-items: center; gap: 4px; flex-shrink: 0;">
                                            <i class="ph ph-chat-circle" style="font-size: 1.05rem;"></i> <span class="comments-count-label">Commenter ${(post.comments_count || 0) > 0 ? `(${post.comments_count})` : ''}</span>
                                        </button>
                                        <button class="flash-action-btn btn-share-post" data-target-id="${targetId}" data-title="${(post.title || post.content || '').replace(/"/g, '&quot;')}" style="background: none; border: none; color: #64748B; font-weight: 500; font-size: 0.75rem; cursor: pointer; padding: 2px 0; display: inline-flex; align-items: center; gap: 4px; flex-shrink: 0;">
                                            <i class="ph ph-share-network" style="font-size: 1.05rem;"></i> <span>Partager</span>
                                        </button>
                                    </div>
                                </div>

                                ${ownPostToolbar}
                                <!-- L2: METIER CTA ROW (2 EQUAL WIDTH BUTTONS: VOIR + JE PEUX AIDER) -->
                                ${ctaRowHTML}
                            </div>


                            <div class="comments-drawer" id="comments-drawer-${targetId}" style="display: none; padding: 10px 12px; border-top: 1px solid #E2E8F0; background: #F8FAFC; border-bottom-left-radius: 14px; border-bottom-right-radius: 14px; margin-top: 8px; width: 100%; box-sizing: border-box;">
                                <div class="comments-list" id="comments-list-${targetId}" style="margin-bottom: 8px; display: flex; flex-direction: column; gap: 8px;">
                                    <div style="font-size: 0.82rem; color: #64748B; text-align: center;"><i class="ph ph-spinner spin"></i> Chargement des commentaires...</div>
                                </div>
                                <div class="comment-input-row" style="display: flex; gap: 6px;">
                                    <input type="text" class="input-field comment-text-input" id="comment-input-${targetId}" placeholder="Écrire un commentaire..." style="font-size: 0.85rem; padding: 6px 12px; border-radius: 18px; border: 1px solid #CBD5E1; flex: 1;">
                                    <button type="button" class="btn btn-primary btn-send-comment" data-target-id="${targetId}" data-target-type="${targetType}" style="padding: 6px 12px; border-radius: 18px; font-weight: 700; font-size: 0.82rem; min-height: 36px;">
                                        <i class="ph ph-paper-plane-right"></i>
                                    </button>
                                </div>
                            </div>
                        </div>
                    `;
                } catch (itemErr) {
                    console.error(`[BOKANTAJ ITEM RENDER CRASH] Item #${postIdx} (id: ${post?.id}) failed:`, itemErr);
                    console.error(`[BOKANTAJ ITEM STACK]`, itemErr?.stack);
                    return '';
                }
            }).join('');

            if (bokantajHasMore) {
                feedContainer.insertAdjacentHTML('beforeend', '<div class="bokantaj-load-more"><button type="button" class="btn btn-outline" id="bokantajLoadMore">Voir plus de publications</button></div>');
            }

            try {
                const pendingIds = JSON.parse(sessionStorage.getItem('lyann_pending_posts') || '[]');
                if (Array.isArray(pendingIds) && pendingIds.length) {
                    const nowVisible = pendingIds.filter((id) => filtered.some((post) => post.id === id && post.moderation_status === 'approved'));
                    if (nowVisible.length) showPublicationNotice({ status: 'approved' });
                    sessionStorage.setItem('lyann_pending_posts', JSON.stringify(pendingIds.filter((id) => !nowVisible.includes(id))));
                }
            } catch (pendingErr) {}
            hydrateHoldMedia(feedContainer);
            attachFlashFeedListeners();
            if (typeof window.syncFavoriteButtonStates === 'function') {
                window.syncFavoriteButtonStates();
            }
            console.log(`[BOKANTAJ] render complete (${filtered.length} items rendered)`);
        } catch (renderErr) {
            console.error('[BOKANTAJ RENDER FATAL]', renderErr);
            console.error('[BOKANTAJ RENDER STACK]', renderErr?.stack);
            feedContainer.innerHTML = `
                <div class="text-center" style="padding: 40px 20px; background: #FFF; border-radius: var(--radius-xl); border: 1.5px dashed #FCA5A5;">
                    <i class="ph ph-warning-circle" style="font-size: 2.2rem; color: #DC2626; margin-bottom: 10px;"></i>
                    <h4 style="font-weight: 800; font-size: 1.05rem; color: #1E293B; margin-bottom: 4px;">Erreur lors de l'affichage du feed</h4>
                    <p style="color: var(--text-muted); font-size: 0.88rem;">Veuillez rafraîchir la page ou modifier vos filtres.</p>
                </div>
            `;
        }
    }

    function attachFlashFeedListeners() {
        // Real Supabase Likes
        document.querySelectorAll('.btn-like-flash').forEach(btn => {
            if (btn.dataset.listenersBound === 'true') return;
            btn.dataset.listenersBound = 'true';
            btn.setAttribute('aria-pressed', btn.classList.contains('liked') ? 'true' : 'false');

            btn.addEventListener('click', async () => {
                const targetId = btn.dataset.targetId;
                const targetType = btn.dataset.targetType || 'POST';
                if (!targetId || !window.LYANN_API_CLIENT || btn.dataset.likePending === 'true') return;

                const countSpan = btn.querySelector('.like-count');
                const heart = btn.querySelector('.ph-heart');
                const previousLiked = btn.classList.contains('liked');
                const previousCount = Math.max(0, parseInt((countSpan?.textContent || '0').replace(/[^0-9]/g, ''), 10) || 0);
                const nextLiked = !previousLiked;
                const optimisticCount = Math.max(0, previousCount + (nextLiked ? 1 : -1));

                const paintLikeState = (liked, count) => {
                    btn.classList.toggle('liked', liked);
                    btn.setAttribute('aria-pressed', liked ? 'true' : 'false');
                    btn.style.color = liked ? '#E76F51' : '#64748B';
                    btn.style.background = 'none';
                    btn.style.border = 'none';
                    if (heart) heart.style.color = liked ? '#E76F51' : '#94A3B8';
                    if (countSpan) countSpan.textContent = String(Math.max(0, Number(count) || 0)) + " J'aime";
                };

                const matchingPost = currentFlashPosts.find(post => {
                    if (!post) return false;
                    return [post.id, post.post_id, post.request_id].some(id => id && String(id) === String(targetId));
                });

                // OPTIMISTIC UI: paint before network round-trip.
                paintLikeState(nextLiked, optimisticCount);
                if (matchingPost) {
                    matchingPost.user_has_liked = nextLiked;
                    matchingPost.likes = optimisticCount;
                }
                btn.dataset.likePending = 'true';

                try {
                    const res = await window.LYANN_API_CLIENT.toggleLike(targetId, targetType);
                    if (!res || typeof res.liked !== 'boolean') throw new Error('Invalid like response');
                    const serverCount = Number.isFinite(Number(res.likesCount)) ? Number(res.likesCount) : optimisticCount;
                    paintLikeState(res.liked, serverCount);
                    if (matchingPost) {
                        matchingPost.user_has_liked = res.liked;
                        matchingPost.likes = serverCount;
                    }
                    if (window.LYANN_BOKANTAJ_REPOSITORY && typeof window.LYANN_BOKANTAJ_REPOSITORY.invalidate === 'function') {
                        window.LYANN_BOKANTAJ_REPOSITORY.invalidate();
                    }
                } catch (error) {
                    console.warn('[BOKANTAJ] Like sync failed; reverting optimistic state.', error);
                    paintLikeState(previousLiked, previousCount);
                    if (matchingPost) {
                        matchingPost.user_has_liked = previousLiked;
                        matchingPost.likes = previousCount;
                    }
                } finally {
                    delete btn.dataset.likePending;
                }
            });
        });

        // Comments Drawer Toggle & Fetch
        document.querySelectorAll('.btn-comments-toggle').forEach(btn => {
            if (btn.dataset.listenersBound === 'true') return;
            btn.dataset.listenersBound = 'true';
            btn.addEventListener('click', async () => {
                const targetId = btn.dataset.targetId;
                const targetType = btn.dataset.targetType || 'POST';
                const drawer = document.getElementById(`comments-drawer-${targetId}`);
                if (!drawer) return;

                const isHidden = drawer.style.display === 'none';
                drawer.style.display = isHidden ? 'block' : 'none';

                if (isHidden && window.LYANN_API_CLIENT) {
                    const listEl = document.getElementById(`comments-list-${targetId}`);
                    if (!listEl) return;

                    const comments = await window.LYANN_API_CLIENT.getComments(targetId, targetType);
                    function renderCommentItems(cmts) {
                        if (cmts.length === 0) {
                            return `<div style="font-size: 0.84rem; color: #94A3B8; text-align: center; padding: 6px 0;">Aucun commentaire pour le moment. Soyez le premier à répondre !</div>`;
                        }
                        return cmts.map(c => window.renderBokantajCommentRow(c, targetId)).join('');
                    }

                    listEl.innerHTML = renderCommentItems(comments);
                }
            });
        });

        // Comment Level Reply Trigger Delegator
        if (!window.commentReplyDelegatorBound) {
            window.commentReplyDelegatorBound = true;
            document.addEventListener('click', (e) => {
                const editCommentBtn = e.target.closest('.btn-edit-own-comment');
                if (editCommentBtn) {
                    e.preventDefault();
                    const row = editCommentBtn.closest('.comment-item-row');
                    const current = row?.querySelector('.comment-body')?.textContent || '';
                    window.editMyComment?.(editCommentBtn.dataset.commentId, current, editCommentBtn.dataset.targetId);
                    return;
                }
                const deleteCommentBtn = e.target.closest('.btn-delete-own-comment');
                if (deleteCommentBtn) {
                    e.preventDefault();
                    window.deleteMyComment?.(deleteCommentBtn.dataset.commentId, deleteCommentBtn.dataset.targetId);
                    return;
                }
                const replyBtn = e.target.closest('.btn-reply-comment');
                if (replyBtn) {
                    e.preventDefault();
                    const commentId = replyBtn.dataset.commentId;
                    const targetId = replyBtn.dataset.targetId;
                    const authorName = replyBtn.dataset.authorName;
                    const input = document.getElementById(`comment-input-${targetId}`);
                    if (input) {
                        input.dataset.parentCommentId = commentId;
                        if (!input.value.startsWith(`@${authorName}`)) {
                            input.value = `@${authorName} ` + input.value.replace(/^@[^ ]+\s*/, '');
                        }
                        input.focus();
                    }
                }
            });
        }

        // Send Comment Submit
        document.querySelectorAll('.btn-send-comment').forEach(btn => {
            if (btn.dataset.listenersBound === 'true') return;
            btn.dataset.listenersBound = 'true';
            btn.addEventListener('click', async () => {
                const targetId = btn.dataset.targetId;
                const targetType = btn.dataset.targetType || 'POST';
                const input = document.getElementById(`comment-input-${targetId}`);
                const content = input ? input.value.trim() : '';
                const parentCommentId = input ? (input.dataset.parentCommentId || null) : null;

                if (!content || !window.LYANN_API_CLIENT) return;

                btn.disabled = true;
                try {
                    const createdComment = await window.LYANN_API_CLIENT.addComment({ targetId, targetType, content, parentCommentId });
                    showPublicationNotice({ status: createdComment && createdComment.public_moderation_status });
                    input.value = '';
                    if (input.dataset.parentCommentId) delete input.dataset.parentCommentId;

                    // Refresh comments list
                    const listEl = document.getElementById(`comments-list-${targetId}`);
                    const comments = await window.LYANN_API_CLIENT.getComments(targetId, targetType);
                    const toggleBtnLabel = document.querySelector(`.btn-comments-toggle[data-target-id="${targetId}"] .comments-count-label`);
                    if (toggleBtnLabel) {
                        toggleBtnLabel.textContent = comments.length > 0 ? `Commenter (${comments.length})` : 'Commenter';
                    }
                    if (listEl) {
                        listEl.innerHTML = comments.map(c => window.renderBokantajCommentRow(c, targetId)).join('');
                    }
                } catch (err) {
                    if (window.NotificationService) {
                        window.NotificationService.showToast('warning', err.message || "Impossible d'envoyer le commentaire.");
                    }
                } finally {
                    btn.disabled = false;
                }
            });
        });

        // Share Action
        document.querySelectorAll('.btn-share-post').forEach(btn => {
            if (btn.dataset.listenersBound === 'true') return;
            btn.dataset.listenersBound = 'true';
            btn.addEventListener('click', async (event) => {
                event.preventDefault();
                event.stopPropagation();
                const targetId = btn.dataset.targetId;
                const title = btn.dataset.title || 'Bokantaj LYANN';
                const isLyannCard = btn.closest('.flash-card')?.classList.contains('lyann-card');
                const paramName = isLyannCard ? 'request' : 'post';
                const shareUrl = `${window.location.origin}/feed.html?${paramName}=${targetId}`;
                const text = 'Découvrez cette publication sur Bokantaj LYANN';
                const sharePlugin = window.Capacitor?.Plugins?.Share;
                try {
                    if (sharePlugin && typeof sharePlugin.share === 'function') {
                        await sharePlugin.share({ title, text, url: shareUrl, dialogTitle: 'Partager' });
                        return;
                    }
                    if (navigator.share) {
                        await navigator.share({ title, text, url: shareUrl });
                        return;
                    }
                    await navigator.clipboard.writeText(shareUrl);
                    window.lyannToast?.('Lien copié.', 'success');
                } catch (err) {
                    if (err && (err.name === 'AbortError' || /cancel/i.test(String(err.message || '')))) return;
                    window.lyannToast?.('Le partage n’a pas abouti. Réessayez.', 'warning');
                }
            });
        });

        document.querySelectorAll('.btn-open-lyann-detail').forEach(btn => {
            if (btn.dataset.listenersBound === 'true') return;
            btn.dataset.listenersBound = 'true';
            btn.addEventListener('click', () => {
                const reqId = btn.dataset.requestId;
                if (reqId && typeof window.openLyannDetailModal === 'function') {
                    window.openLyannDetailModal(reqId);
                }
            });
        });

        document.querySelectorAll('.btn-report-feed-item').forEach(btn => {
            if (btn.dataset.listenersBound === 'true') return;
            btn.dataset.listenersBound = 'true';
            btn.addEventListener('click', async (event) => {
                event.preventDefault();
                event.stopPropagation();
                btn.closest('details')?.removeAttribute('open');
                const session = window.LYANN_API_CLIENT ? await window.LYANN_API_CLIENT.getCurrentUser() : null;
                if (!session) {
                    if (window.LYANN_ROUTER?.requireAuthForInteraction) window.LYANN_ROUTER.requireAuthForInteraction('reaction', { id: btn.dataset.targetId });
                    else window.lyannToast?.('Connectez-vous pour signaler un contenu.', 'info');
                    return;
                }
                const ok = await window.lyannConfirm('Signaler ce contenu à l’équipe LYANN ? Il sera examiné rapidement.');
                if (!ok) return;
                const sent = await window.LYANN_API_CLIENT.reportContent({ targetId: btn.dataset.targetId, targetType: btn.dataset.targetType });
                window.lyannToast(sent ? 'Merci, le contenu a été signalé.' : 'Le signalement n’a pas pu être envoyé. Réessayez.', sent ? 'success' : 'warning');
            });
        });

        document.querySelectorAll('.btn-edit-own-lyann, .btn-delete-own-lyann, .btn-edit-own-post, .btn-delete-own-post').forEach(btn => {
            if (btn.dataset.listenersBound === 'true') return;
            btn.dataset.listenersBound = 'true';
            btn.addEventListener('click', (event) => {
                event.preventDefault();
                event.stopPropagation();
                btn.closest('details')?.removeAttribute('open');
                if (btn.classList.contains('btn-delete-own-lyann')) window.deleteMyAnnouncement?.(btn.dataset.requestId);
                else if (btn.classList.contains('btn-edit-own-lyann')) window.editMyAnnouncement?.(btn.dataset.requestId);
                else if (btn.classList.contains('btn-delete-own-post')) window.deleteMyPost?.(btn.dataset.postId);
                else window.editMyPost?.(btn.dataset.postId);
            });
        });

        document.querySelectorAll('.btn-open-chat-direct').forEach(btn => {
            if (btn.dataset.listenersBound === 'true') return;
            btn.dataset.listenersBound = 'true';
            btn.addEventListener('click', () => {
                const name = btn.dataset.memberName || 'Lyanneur';
                const avatar = btn.dataset.memberAvatar || '/default-avatar.svg';
                const postType = btn.dataset.postType;
                const postTitle = btn.dataset.postTitle;

                let initialNeed = null;
                if (postType === 'besoin') {
                    initialNeed = { requesterId: name, helperId: getMyId(), title: postTitle || "Besoin d'entraide" };
                } else if (postType === 'dispo') {
                    initialNeed = { requesterId: getMyId(), helperId: name, title: postTitle || "Proposition de service" };
                }
                window.LYANN_ROUTER?.go?.('messages', {
                    contactId: name,
                    name,
                    initialNeed
                });
            });
        });

        const feedRoot = document.getElementById('flashFeedContainer');
        if (feedRoot && feedRoot.dataset.authorProfileBound !== 'true') {
            feedRoot.dataset.authorProfileBound = 'true';
            const openAuthorProfile = (event) => {
                const trigger = event.target.closest('.trigger-quick-profile');
                if (!trigger || !feedRoot.contains(trigger)) return;
                event.preventDefault();
                event.stopPropagation();
                const memberId = trigger.dataset.memberId;
                if (!memberId) return;
                if (typeof window.openPublicMemberProfile === 'function') {
                    window.openPublicMemberProfile(memberId);
                } else if (typeof window.openQuickProfileModal === 'function') {
                    window.openQuickProfileModal(memberId);
                }
            };
            feedRoot.addEventListener('error', (event) => {
                const video = event.target;
                if (!video || video.tagName !== 'VIDEO' || !video.classList.contains('bokantaj-video')) return;
                if (video.dataset.playbackError === '1') return;
                video.dataset.playbackError = '1';
                const note = document.createElement('p');
                note.className = 'bokantaj-video-error';
                note.textContent = 'Cette vidéo ne peut pas être lue sur cet appareil.';
                video.after(note);
            }, true);
            feedRoot.addEventListener('click', (event) => {
                const photo = event.target.closest('.bokantaj-photo');
                if (!photo || !feedRoot.contains(photo)) return;
                event.preventDefault();
                event.stopPropagation();
                const grid = photo.closest('.bokantaj-photos');
                let urls = [];
                try { urls = JSON.parse(decodeURIComponent(grid?.dataset.photos || '')); } catch (err) { urls = []; }
                const index = Number(photo.dataset.photoIndex) || 0;
                const preview = photo.querySelector('img');
                if (preview && /^blob:|^data:/i.test(preview.src) && urls[index]) {
                    urls = urls.slice();
                    urls[index] = preview.src;
                }
                openBokantajCarousel(urls, index);
            });
            feedRoot.addEventListener('click', openAuthorProfile);
            feedRoot.addEventListener('keydown', (event) => {
                if (event.key !== 'Enter' && event.key !== ' ') return;
                const trigger = event.target.closest('.trigger-quick-profile');
                if (!trigger) return;
                event.preventDefault();
                openAuthorProfile(event);
            });
        }
    }

    if (createFlashForm) {
        createFlashForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const text = flashContentInput ? flashContentInput.value.trim() : '';
            const type = document.querySelector('input[name="bokantajPostType"]:checked')?.value
                || document.getElementById('flashTypeSelect')?.value
                || 'info';
            const profile = window.LYANN_CURRENT_USER_PROFILE || {};
            const city = profile.city || null;
            const territoryKey = profile.territory || null;

            if (!text && attachedPhotos.length === 0 && !attachedVideo) {
                window.lyannAlert('Veuillez écrire un message ou ajouter une photo/vidéo à votre Lyann.');
                return;
            }
            if (videoAttachFailed && !attachedVideoFile) {
                window.lyannAlert('La vidéo n’a pas été jointe. Réessayez ou publiez sans vidéo après avoir fermé le compositeur.');
                return;
            }

            clearPublishFailure();
            const submitBtn = createFlashForm.querySelector('button[type="submit"]');
            if (createFlashForm.dataset.publishing === '1') return;
            createFlashForm.dataset.publishing = '1';
            if (submitBtn) {
                submitBtn.disabled = true;
                submitBtn.innerHTML = '<i class="ph ph-spinner spin"></i> Publication...';
            }

            // A local-only preview appears immediately; server moderation still
            // determines when the post becomes visible to other members.
            let uploadingCard = null;
            const feedForPreview = document.getElementById('flashFeedContainer');
            if (feedForPreview?.parentNode) {
                uploadingCard = document.createElement('article');
                uploadingCard.className = 'bokantaj-optimistic-card';
                uploadingCard.setAttribute('role', 'status');
                uploadingCard.style.cssText = 'background:#fffdf7;border:1px solid #deded0;border-radius:18px;margin:12px 0;padding:15px;box-shadow:0 2px 8px #24432a0e;';
                const info = document.createElement('div');
                info.style.cssText = 'font-weight:750;color:#375d44;margin-bottom:8px;';
                info.textContent = '⏳ En cours de chargement…';
                uploadingCard.append(info);
                if (text) {
                    const body = document.createElement('p');
                    body.style.cssText = 'white-space:pre-wrap;overflow-wrap:anywhere;margin:4px 0;color:#35453b;';
                    body.textContent = text;
                    uploadingCard.append(body);
                }
                if (attachedPhotos[0]) {
                    const photo = document.createElement('img');
                    photo.src = attachedPhotos[0];
                    photo.alt = 'Aperçu de votre photo';
                    photo.style.cssText = 'display:block;max-width:160px;max-height:130px;object-fit:cover;border-radius:12px;margin-top:10px;';
                    uploadingCard.append(photo);
                } else if (attachedVideo) {
                    const preview = document.createElement('img');
                    preview.src = attachedVideo;
                    preview.alt = 'Aperçu de votre vidéo';
                    preview.style.cssText = 'display:block;max-width:160px;max-height:130px;object-fit:cover;border-radius:12px;margin-top:10px;';
                    uploadingCard.append(preview);
                }
                feedForPreview.parentNode.insertBefore(uploadingCard, feedForPreview);
                createFlashForm.hidden = true;
            }

            try {
                if (!window.LYANN_API_CLIENT?.createPost) throw new Error('Publication indisponible');
                if (videoPreparePromise) {
                    if (submitBtn) submitBtn.textContent = 'Préparation de la vidéo…';
                    await Promise.race([
                        videoPreparePromise,
                        new Promise((resolve, reject) => window.setTimeout(
                            () => reject(new Error('La vidéo n’est pas prête. Réessayez avec un extrait plus court.')),
                            VIDEO_PREPARE_WAIT_MS
                        ))
                    ]);
                }
                if (videoPicked && !attachedVideoFile) {
                    throw new Error('La vidéo n’est pas encore jointe. Attendez « Vidéo jointe » avant de publier.');
                }
                const publishedWithImage = attachedPhotoFiles.length > 0;
                const publishedWithVideo = Boolean(attachedVideoFile);
                const mediaUrls = [];
                if (attachedPhotoFiles.length) {
                    if (submitBtn) submitBtn.textContent = attachedPhotoFiles.length > 1 ? 'Envoi des photos…' : 'Envoi de la photo…';
                    const uploaded = await Promise.all(attachedPhotoFiles.map((file) => window.LYANN_API_CLIENT.uploadPostPhoto(file)));
                    mediaUrls.push(...uploaded);
                }
                if (submitBtn && attachedVideoFile) submitBtn.textContent = 'Envoi de la vidéo…';
                if (attachedVideoFile) {
                    if (!window.LYANN_API_CLIENT.uploadPostVideo) {
                        throw new Error('L’envoi vidéo n’est pas disponible. Réessayez.');
                    }
                    const uploaded = await window.LYANN_API_CLIENT.uploadPostVideo(attachedVideoFile, attachedPosterBlob);
                    if (uploaded && uploaded.video) {
                        mediaUrls.push(uploaded.video);
                        if (uploaded.poster) mediaUrls.push(uploaded.poster);
                    } else if (typeof uploaded === 'string') mediaUrls.push(uploaded);
                    else throw new Error('La vidéo n’a pas pu être envoyée. Réessayez avant de publier.');
                }
                if (submitBtn) submitBtn.textContent = 'Publication…';
                let createdPost = null;
                if (window.LYANN_API_CLIENT && typeof window.LYANN_API_CLIENT.createPost === 'function') {
                    createdPost = await window.LYANN_API_CLIENT.createPost({
                        content: text,
                        type: type,
                        territory: territoryKey,
                        city: city,
                        media_urls: mediaUrls,
                        place: window.LYANN_BOKANTAJ_MAP?.getComposerPlace?.() || null
                    });
                }
                rememberPendingPublication(createdPost && createdPost.id, createdPost && createdPost.public_moderation_status);
                if (createdPost && createdPost.id) {
                    const ownCard = formatOwnCreatedPost(createdPost);
                    currentFlashPosts = [ownCard, ...currentFlashPosts.filter((post) => post && post.id !== ownCard.id)];
                    bokantajFeedState = 'READY';
                    window.LYANN_BOKANTAJ_REPOSITORY?.invalidate?.();
                    renderFlashFeed();
                }

                attachedPhotos.forEach(url => URL.revokeObjectURL(url));
                attachedPhotos = [];
                attachedPhotoFiles = [];
                if (attachedVideo) URL.revokeObjectURL(attachedVideo);
                attachedVideo = null;
                attachedVideoFile = null;
                attachedPosterBlob = null;
                pendingTrimFile = null;
                trimSourceFile = null;
                trimSourceDuration = 0;
                trimChosenStart = 0;
                videoAttachFailed = false;
                videoPicked = false;
                videoPreparePromise = null;
                if (flashMediaPreviewContainer) flashMediaPreviewContainer.innerHTML = '';
                if (mediaUploadBadge) mediaUploadBadge.style.display = 'none';

                createFlashForm.reset();
                window.LYANN_BOKANTAJ_MAP?.resetComposerPlace?.();
                if (flashCharCount) flashCharCount.textContent = '0';
                showPublicationNotice({
                    status: createdPost && createdPost.public_moderation_status,
                    hasImage: publishedWithImage,
                    hasVideo: publishedWithVideo
                }, '✨ Votre publication a été enregistrée dans Bokantaj !');
                if (typeof window.closeBokantajComposer === 'function') {
                    window.closeBokantajComposer();
                }
                if (typeof window.loadBokantajFeedFromSupabase === 'function') {
                    window.loadBokantajFeedFromSupabase({ force: true, background: true });
                }
                startPendingFeedPoll();
            } catch (err) {
                // A failed upload does not erase the draft or expose it publicly.
                createFlashForm.hidden = false;
                showPublishFailure(err.message || "Veuillez vous connecter pour publier.");
                if (window.NotificationService) {
                    window.NotificationService.showToast('warning', err.message || "Veuillez vous connecter pour publier.");
                }
            } finally {
                uploadingCard?.remove();
                delete createFlashForm.dataset.publishing;
                if (submitBtn) {
                    submitBtn.disabled = false;
                    submitBtn.innerHTML = 'Publier';
                }
            }
        });
    }

    window.openBokantajComposer = function(options) {
        const form = document.getElementById('createFlashForm');
        const opener = document.getElementById('bokantajComposerOpen');
        if (form) form.hidden = false;
        if (opener) opener.setAttribute('aria-expanded', 'true');
        const input = document.getElementById('flashContentInput');
        if (input && !(options && options.focus === false)) input.focus();
    };
    window.closeBokantajComposer = function() {
        const input = document.getElementById('flashContentInput');
        const count = document.getElementById('flashCharCount');
        const preview = document.getElementById('flashMediaPreviewContainer');
        const photo = document.getElementById('flashPhotoInput');
        const video = document.getElementById('flashVideoInput');
        const form = document.getElementById('createFlashForm');
        const opener = document.getElementById('bokantajComposerOpen');
        if (input) input.value = '';
        if (count) count.textContent = '0';
        if (preview) preview.innerHTML = '';
        if (photo) photo.value = '';
        if (video) video.value = '';
        videoAttachFailed = false;
        videoPicked = false;
        videoPreparePromise = null;
        pendingTrimFile = null;
        trimSourceFile = null;
        trimSourceDuration = 0;
        trimChosenStart = 0;
        releaseTrimChrome();
        document.getElementById('createFlashForm')?.querySelector('.bokantaj-publish-failure')?.remove();
        const infoType = document.querySelector('input[name="bokantajPostType"][value="info"]');
        if (infoType) infoType.checked = true;
        window.LYANN_BOKANTAJ_MAP?.resetComposerPlace?.();
        if (form) form.hidden = true;
        if (opener) opener.setAttribute('aria-expanded', 'false');
    };
    const composerOpenBtn = document.getElementById('bokantajComposerOpen');
    if (composerOpenBtn) composerOpenBtn.addEventListener('click', () => window.openBokantajComposer());
    const photoQuick = document.getElementById('btnComposerPhotoQuick');
    if (photoQuick) photoQuick.addEventListener('click', () => {
        // The control is a label for the file input. Opening the composer in
        // this turn keeps that user gesture, which is what Android needs to
        // show the photo picker. A scripted input.click() does not.
        window.openBokantajComposer();
    });
    const videoQuick = document.getElementById('btnComposerVideoQuick');
    if (videoQuick) videoQuick.addEventListener('click', () => {
        window.openBokantajComposer();
    });
    document.addEventListener('click', (event) => {
        const opener = event.target.closest('#btnEmptyBokantajShare');
        if (!opener) return;
        event.preventDefault();
        window.openBokantajComposer();
    });

    // LOGIQUE DU DOSSIER FILTRES BOKANTAJ (SINGLE ROW)
    const feedFilterFolderBtn = document.getElementById('feedFilterFolderBtn');
    const feedFilterDropdownMenu = document.getElementById('feedFilterDropdownMenu');
    const feedFilterFolderWrapper = document.getElementById('feedFilterFolderWrapper');
    const feedActiveFilterBadge = document.getElementById('feedActiveFilterBadge');
    const filterDropdownItems = document.querySelectorAll('.filter-dropdown-item');

    if (feedFilterFolderBtn && feedFilterDropdownMenu) {
        feedFilterFolderBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            feedFilterDropdownMenu.classList.toggle('active');
        });

        document.addEventListener('click', (e) => {
            if (feedFilterFolderWrapper && !feedFilterFolderWrapper.contains(e.target)) {
                feedFilterDropdownMenu.classList.remove('active');
            }
        });
    }

    filterDropdownItems.forEach(item => {
        item.addEventListener('click', () => {
            filterDropdownItems.forEach(i => i.classList.remove('active'));
            item.classList.add('active');
            
            activeFeedTypeFilter = item.dataset.filterType;
            
            const titleEl = item.querySelector('strong');
            if (feedActiveFilterBadge && titleEl) {
                feedActiveFilterBadge.textContent = titleEl.textContent;
            }
            
            if (feedFilterDropdownMenu) {
                feedFilterDropdownMenu.classList.remove('active');
            }

            renderFlashFeed();
        });
    });

    if (feedTerritoryFilterSelect) {
        feedTerritoryFilterSelect.addEventListener('change', (e) => {
            activeFeedTerritoryFilter = e.target.value;
            renderFlashFeed();
        });
    }

    document.getElementById('bokantajTerritoryFilter')?.addEventListener('change', (event) => {
        window.LYANN_BOKANTAJ_PLACE?.choose(event.target.value, 'feed');
    });

    function readBokantajFilterDraft() {
        const types = [...document.querySelectorAll('#bokantajTypeChips .bokantaj-choice.is-selected')]
            .map((btn) => btn.dataset.type)
            .filter((type) => type && type !== 'all');
        const zone = document.querySelector('#bokantajZoneChips .bokantaj-choice.is-selected')?.dataset.zone || 'all';
        const radius = Number(document.querySelector('#bokantajRadiusChips .bokantaj-choice.is-selected')?.dataset.radius || bokantajFilters.radiusKm || 5);
        const period = document.querySelector('#bokantajPeriodChips .bokantaj-choice.is-selected')?.dataset.period || 'all';
        const commune = document.getElementById('bokantajZoneValue')?.value || '';
        return {
            types,
            zone: zone === 'commune' && !commune ? 'all' : zone,
            radiusKm: radius,
            commune,
            period
        };
    }

    function paintBokantajFilterDraft() {
        document.querySelectorAll('#bokantajTypeChips .bokantaj-choice').forEach((btn) => {
            const type = btn.dataset.type;
            const selected = type === 'all' ? bokantajFilters.types.length === 0 : bokantajFilters.types.includes(type);
            btn.classList.toggle('is-selected', selected);
        });
        document.querySelectorAll('#bokantajZoneChips .bokantaj-choice').forEach((btn) => {
            btn.classList.toggle('is-selected', btn.dataset.zone === bokantajFilters.zone);
        });
        document.querySelectorAll('#bokantajRadiusChips .bokantaj-choice').forEach((btn) => {
            btn.classList.toggle('is-selected', Number(btn.dataset.radius) === Number(bokantajFilters.radiusKm));
        });
        document.querySelectorAll('#bokantajPeriodChips .bokantaj-choice').forEach((btn) => {
            btn.classList.toggle('is-selected', btn.dataset.period === bokantajFilters.period);
        });
        const zoneValue = document.getElementById('bokantajZoneValue');
        const zoneLabel = document.getElementById('bokantajZoneLabel');
        if (zoneValue) zoneValue.value = bokantajFilters.commune || '';
        if (zoneLabel) {
            zoneLabel.hidden = !(bokantajFilters.zone === 'commune' && bokantajFilters.commune);
            zoneLabel.textContent = bokantajFilters.commune || '';
        }
        refreshBokantajRadiusRow();
    }

    function refreshBokantajRadiusRow() {
        const zone = document.querySelector('#bokantajZoneChips .bokantaj-choice.is-selected')?.dataset.zone || 'all';
        const radiusRow = document.getElementById('bokantajRadiusChips');
        const note = document.getElementById('bokantajZoneNote');
        const known = Boolean(bokantajOrigin(readBokantajFilterDraft()));
        if (radiusRow) radiusRow.hidden = !(zone === 'nearby' && known);
        if (note) note.hidden = !(zone === 'nearby' && !known);
    }

    function closeBokantajFilterSheet() {
        const filterSheetModal = document.getElementById('bokantajFilterSheetModal');
        if (!filterSheetModal) return;
        filterSheetModal.classList.remove('active');
        filterSheetModal.style.display = 'none';
        filterSheetModal.setAttribute('aria-hidden', 'true');
        document.body.classList.remove('sheet-open');
    }

    function openBokantajFilterSheetNow(event) {
        const filterSheetModal = document.getElementById('bokantajFilterSheetModal');
        if (!filterSheetModal) return;
        if (event) {
            event.preventDefault();
            event.stopPropagation();
        }
        paintBokantajFilterDraft();
        filterSheetModal.style.display = 'flex';
        filterSheetModal.classList.add('active');
        filterSheetModal.setAttribute('aria-hidden', 'false');
        document.body.classList.add('sheet-open');
        syncBokantajChrome();
    }

    // FILTER INTERACTION: pointer-up opens the sheet without waiting for click synthesis
    const btnOpenFilterSheet = document.getElementById('btnOpenBokantajFilterSheet');
    const filterSheetModal = document.getElementById('bokantajFilterSheetModal');
    if (btnOpenFilterSheet && filterSheetModal) {
        let lastFilterPointerOpen = 0;
        btnOpenFilterSheet.addEventListener('pointerup', (e) => {
            lastFilterPointerOpen = Date.now();
            openBokantajFilterSheetNow(e);
        }, { passive: false });
        btnOpenFilterSheet.addEventListener('click', (event) => {
            if (Date.now() - lastFilterPointerOpen < 500) {
                event.preventDefault();
                event.stopPropagation();
                return;
            }
            openBokantajFilterSheetNow(event);
        });
    }
    document.getElementById('closeBokantajFilterSheetBtn')?.addEventListener('click', closeBokantajFilterSheet);
    filterSheetModal?.addEventListener('click', (event) => {
        if (event.target === filterSheetModal) closeBokantajFilterSheet();
    });
    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && filterSheetModal?.classList.contains('active')) closeBokantajFilterSheet();
    });

    document.getElementById('bokantajTypeChips')?.addEventListener('click', (event) => {
        const btn = event.target.closest('.bokantaj-choice');
        if (!btn) return;
        const type = btn.dataset.type;
        const chips = [...document.querySelectorAll('#bokantajTypeChips .bokantaj-choice')];
        if (type === 'all') {
            chips.forEach((chip) => chip.classList.toggle('is-selected', chip.dataset.type === 'all'));
        } else {
            btn.classList.toggle('is-selected');
            const any = chips.some((chip) => chip.dataset.type !== 'all' && chip.classList.contains('is-selected'));
            chips.forEach((chip) => {
                if (chip.dataset.type === 'all') chip.classList.toggle('is-selected', !any);
            });
        }
        syncBokantajChrome();
    });
    document.getElementById('bokantajZoneChips')?.addEventListener('click', (event) => {
        const btn = event.target.closest('.bokantaj-choice');
        if (!btn) return;
        document.querySelectorAll('#bokantajZoneChips .bokantaj-choice').forEach((chip) => {
            chip.classList.toggle('is-selected', chip === btn);
        });
        if (btn.dataset.zone === 'commune') {
            const input = document.getElementById('bokantajZoneValue');
            const label = document.getElementById('bokantajZoneLabel');
            if (input && label && typeof window.openLyannCommuneDrawer === 'function') {
                window.openLyannCommuneDrawer(input, label);
            }
        }
        refreshBokantajRadiusRow();
        syncBokantajChrome();
    });
    document.getElementById('bokantajZoneValue')?.addEventListener('change', () => {
        const label = document.getElementById('bokantajZoneLabel');
        const value = document.getElementById('bokantajZoneValue')?.value || '';
        if (label) {
            label.hidden = !value;
            label.textContent = value;
        }
        refreshBokantajRadiusRow();
        syncBokantajChrome();
    });
    document.getElementById('bokantajRadiusChips')?.addEventListener('click', (event) => {
        const btn = event.target.closest('.bokantaj-choice');
        if (!btn) return;
        document.querySelectorAll('#bokantajRadiusChips .bokantaj-choice').forEach((chip) => {
            chip.classList.toggle('is-selected', chip === btn);
        });
        syncBokantajChrome();
    });
    document.getElementById('bokantajPeriodChips')?.addEventListener('click', (event) => {
        const btn = event.target.closest('.bokantaj-choice');
        if (!btn) return;
        document.querySelectorAll('#bokantajPeriodChips .bokantaj-choice').forEach((chip) => {
            chip.classList.toggle('is-selected', chip === btn);
        });
        syncBokantajChrome();
    });
    document.getElementById('btnApplyBokantajSheetFilters')?.addEventListener('click', () => {
        const draft = readBokantajFilterDraft();
        bokantajFilters.types = draft.types;
        bokantajFilters.zone = draft.zone;
        bokantajFilters.radiusKm = draft.radiusKm;
        bokantajFilters.commune = draft.commune;
        bokantajFilters.period = draft.period;
        activeFeedTypeFilter = draft.types[0] || 'all';
        activeFeedTerritoryFilter = draft.zone === 'all' ? 'all' : draft.zone;
        closeBokantajFilterSheet();
        renderFlashFeed();
    });
    document.getElementById('btnResetBokantajSheetFilters')?.addEventListener('click', () => {
        bokantajFilters.types = [];
        bokantajFilters.zone = 'all';
        bokantajFilters.radiusKm = 5;
        bokantajFilters.commune = '';
        bokantajFilters.period = 'all';
        activeFeedTypeFilter = 'all';
        activeFeedTerritoryFilter = 'all';
        paintBokantajFilterDraft();
        closeBokantajFilterSheet();
        renderFlashFeed();
    });

    document.querySelectorAll('.bokantaj-sort-tab').forEach((btn) => {
        btn.addEventListener('click', async () => {
            const next = btn.dataset.sort === 'nearby' ? 'nearby' : 'recent';
            if (next === bokantajSortMode) return;
            bokantajSortMode = next;
            if (next === 'nearby') await hydrateBokantajReference();
            renderFlashFeed();
        });
    });

    document.addEventListener('click', async (event) => {
        if (event.target.closest('#bokantajLoadMore')) {
            event.preventDefault();
            if (!bokantajHasMore || !bokantajCursor || bokantajPaging) return;
            bokantajPaging = true;
            const gen = bokantajLoadGen;
            const button = document.getElementById('bokantajLoadMore');
            if (button) {
                button.disabled = true;
                button.textContent = 'Chargement…';
            }
            try {
                const page = await window.LYANN_BOKANTAJ_REPOSITORY.load({ before: bokantajCursor, territory: bokantajTerritory });
                if (gen !== bokantajLoadGen) return;
                const items = Array.isArray(page) ? page : [];
                const seen = new Set(currentFlashPosts.map((post) => post && post.id));
                items.forEach((item) => {
                    if (item && !seen.has(item.id)) currentFlashPosts.push(item);
                });
                const nextCursor = window.LYANN_BOKANTAJ_REPOSITORY.cursor() || (items.length ? items[items.length - 1].created_at : null);
                bokantajHasMore = window.LYANN_BOKANTAJ_REPOSITORY.hasMore() && !!nextCursor && nextCursor !== bokantajCursor;
                if (nextCursor) bokantajCursor = nextCursor;
                renderFlashFeed();
            } catch (err) {
                if (window.lyannAlert) window.lyannAlert('Les publications plus anciennes n’ont pas pu être chargées.');
                if (button) {
                    button.disabled = false;
                    button.textContent = 'Voir plus de publications';
                }
            } finally {
                bokantajPaging = false;
            }
            return;
        }
        if (event.target.closest('#bokantajEnableLocation')) {
            event.preventDefault();
            bokantajLocationAsked = true;
            const fix = window.LYANN_GEO && typeof window.LYANN_GEO.requestPreciseLocation === 'function'
                ? await window.LYANN_GEO.requestPreciseLocation()
                : null;
            if (!fix) await hydrateBokantajReference();
            renderFlashFeed();
            return;
        }
        if (event.target.closest('#bokantajManualZone')) {
            event.preventDefault();
            openBokantajFilterSheetNow();
            document.querySelector('#bokantajZoneChips .bokantaj-choice[data-zone="commune"]')?.click();
        }
    });


    // [Old Chat Logic Removed - Now in chat-logic.js]

    // ==========================================================================
    // LOGIQUE DE LA MINI-FENÊTRE PROFIL EXPRESS (#quickProfileModal)
    // ==========================================================================
    const quickProfileModal = document.getElementById('quickProfileModal');
    const closeQuickProfileModalBtn = document.getElementById('closeQuickProfileModalBtn');
    const quickAvatarImg = document.getElementById('quickAvatarImg');
    const quickProfileName = document.getElementById('quickProfileName');
    const quickProfileRole = document.getElementById('quickProfileRole');
    const quickProfileCity = document.getElementById('quickProfileCity');
    const quickProfileBadge = document.getElementById('quickProfileBadge');
    const quickProfileRating = document.getElementById('quickProfileRating');
    const quickProfileBio = document.getElementById('quickProfileBio');
    const quickProfileSkills = document.getElementById('quickProfileSkills');
    const quickStartChatBtn = document.getElementById('quickStartChatBtn');
    const quickStartBookingBtn = document.getElementById('quickStartBookingBtn');

    let currentQuickMember = null;

    function closeQuickProfile() {
        if (quickProfileModal) {
            quickProfileModal.classList.remove('active');
            quickProfileModal.style.display = 'none';
        }
        document.body.style.overflow = 'auto';
    }

    if (closeQuickProfileModalBtn) {
        closeQuickProfileModalBtn.addEventListener('click', closeQuickProfile);
    }
    if (quickProfileModal) {
        quickProfileModal.addEventListener('click', (e) => {
            if (e.target === quickProfileModal) closeQuickProfile();
        });
    }

    window.openQuickProfileModal = async function(memberIdOrContact) {
        const hinted = memberIdOrContact && typeof memberIdOrContact === 'object' ? memberIdOrContact : null;
        const memberId = hinted ? (hinted.id || hinted.user_id || hinted.userId || '') : memberIdOrContact;
        const knownName = (hinted && hinted.name)
            || (typeof currentChatContact !== 'undefined' && currentChatContact && String(currentChatContact.id || '') === String(memberId || '') ? currentChatContact.name : '')
            || '';
        let member = null;

        // Fetch from Supabase API if UUID
        if (window.LYANN_API_CLIENT && typeof window.LYANN_API_CLIENT.getUserProfile === 'function' && memberId && isUUID(memberId)) {
            try {
                member = await window.LYANN_API_CLIENT.getUserProfile(memberId);
            } catch(e) {}
        }

        if (!member && window.LYANN_MEMBERS && Array.isArray(window.LYANN_MEMBERS)) {
            member = window.LYANN_MEMBERS.find(m => String(m.id) === String(memberId) || m.name === memberId) || null;
        }

        if (!member) {
            member = {
                id: memberId,
                name: knownName || 'Membre LYANN',
                avatar_url: hinted && (hinted.avatar_url || hinted.avatar || hinted.avatarUrl) || '',
                city: (hinted && (hinted.city || hinted.location)) || '',
                bio: '',
                badge: '',
                rating: null,
                skills: []
            };
        } else if (knownName && !member.first_name && !member.name && !member.full_name) {
            member.name = knownName;
        }

        currentQuickMember = member;

        const displayName = window.formatPublicName(member, null, member.name || member.full_name || 'Membre LYANN');
        const avatarSrc = window.getLyannAvatarUrl(member.avatar_url || member.avatar);
        const cityText = window.formatProfileLocation(member.commune || member.city || member.locationName, member.territory);
        const declaredStatus = window.lyannDeclaredStatusLabel ? window.lyannDeclaredStatusLabel(member.legal_status) : '';
        const roleText = declaredStatus || member.role || (member.is_pro ? 'Professionnel' : 'Membre LYANN');
        const badgeText = ['tdktfbtqceldlaeqjtow','bmbmdnytctdxktwjmmqn'].includes(window.LYANN_SUPABASE_LOCK) ? (window.LYANN_PLANS?.badgeLabel(member) || '') : member.badge || (member.is_pro_verified ? 'Pro vérifié' : (member.is_verified ? 'Profil vérifié' : ''));
        const rawSkills = Array.isArray(member.skills) && member.skills.length > 0 ? member.skills : (Array.isArray(member.intervention_zone) && member.intervention_zone.length > 0 ? member.intervention_zone : (typeof member.skills === 'string' ? member.skills.split(',') : []));
        const skillsList = rawSkills.filter(Boolean);

        if (quickAvatarImg) quickAvatarImg.src = avatarSrc;
        if (quickProfileName) quickProfileName.textContent = displayName;
        if (quickProfileRole) quickProfileRole.textContent = roleText;
        if (quickProfileCity) quickProfileCity.innerHTML = `<i class="ph ph-map-pin"></i> ${cityText}`;
        if (quickProfileBadge) quickProfileBadge.textContent = badgeText;
        
        if (quickProfileRating) {
            if (member.rating && member.reviewsCount) {
                quickProfileRating.textContent = `⭐ ${member.rating} (${member.reviewsCount} avis)`;
                quickProfileRating.style.display = 'inline';
            } else {
                quickProfileRating.style.display = 'none';
            }
        }
        
        const bioText = member.bio || member.about || member.description || '';
        if (quickProfileBio) {
            quickProfileBio.textContent = bioText;
            quickProfileBio.style.display = bioText ? '' : 'none';
        }
        if (quickProfileBadge) quickProfileBadge.style.display = badgeText ? '' : 'none';
        if (quickProfileRole) quickProfileRole.style.display = roleText ? '' : 'none';

        if (quickProfileSkills) {
            if (skillsList.length > 0) {
                quickProfileSkills.innerHTML = skillsList.map(s => `<span class="quick-skill-pill">${window.escapeHtmlAttr(String(s).trim())}</span>`).join('');
                quickProfileSkills.style.display = 'flex';
            } else {
                quickProfileSkills.style.display = 'none';
            }
        }

        syncQuickProfileSafety(member, displayName);

        if (quickProfileModal) {
            quickProfileModal.classList.add('active');
            quickProfileModal.style.display = 'flex';
        }
        document.body.style.overflow = 'hidden';
    };

    function quickMemberId(member) {
        const id = member && (member.id || member.user_id);
        const ok = typeof window.isUUID === 'function'
            ? window.isUUID(id)
            : /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(id || ''));
        return ok ? id : null;
    }

    function ensureQuickProfileSafety() {
        if (!quickProfileModal || document.getElementById('quickProfileSafety')) return;
        const body = quickProfileModal.querySelector('.quick-profile-body');
        if (!body) return;
        const row = document.createElement('div');
        row.id = 'quickProfileSafety';
        row.style.cssText = 'display:flex; justify-content:center; gap:8px; margin-top:12px;';
        const blockBtn = document.createElement('button');
        blockBtn.type = 'button';
        blockBtn.id = 'quickBlockUserBtn';
        blockBtn.className = 'btn btn-outline';
        blockBtn.style.cssText = 'min-height:44px; color:#991B1B; border-color:#FECACA;';
        blockBtn.textContent = 'Bloquer';
        const reportBtn = document.createElement('button');
        reportBtn.type = 'button';
        reportBtn.id = 'quickReportUserBtn';
        reportBtn.className = 'btn btn-outline';
        reportBtn.style.cssText = 'min-height:44px;';
        reportBtn.textContent = 'Signaler';
        row.append(blockBtn, reportBtn);
        body.appendChild(row);
        blockBtn.addEventListener('click', async () => {
            const member = currentQuickMember;
            const id = quickMemberId(member);
            if (!id || typeof window.blockUser !== 'function') return;
            const name = window.formatPublicName ? window.formatPublicName(member, null, 'ce membre') : 'ce membre';
            const blocked = window.isUserBlocked && window.isUserBlocked(id);
            if (blocked) {
                const ok = window.lyannConfirm ? await window.lyannConfirm(`Débloquer ${name} ? Vous pourrez à nouveau vous écrire.`) : true;
                if (!ok) return;
                const done = await window.unblockUser(id);
                if (done) blockBtn.textContent = 'Bloquer';
                return;
            }
            const ok = window.lyannConfirm
                ? await window.lyannConfirm(`Bloquer ${name} ? Cette personne ne sera pas prévenue. Vous ne pourrez plus vous écrire. Les missions et paiements déjà en cours restent suivis.`)
                : true;
            if (!ok || typeof window.blockUser !== 'function') return;
            const done = await window.blockUser(id, name);
            if (done) blockBtn.textContent = 'Débloquer';
        });
        reportBtn.addEventListener('click', () => {
            const member = currentQuickMember;
            const id = quickMemberId(member);
            const name = window.formatPublicName ? window.formatPublicName(member, null, 'ce membre') : 'ce membre';
            if (typeof window.openReportModal === 'function') window.openReportModal(name, id, { source: 'profile' });
        });
    }

    function syncQuickProfileSafety(member, displayName) {
        ensureQuickProfileSafety();
        const row = document.getElementById('quickProfileSafety');
        const id = quickMemberId(member);
        const myId = window.LYANN_AUTH_STATE?.getSnapshot?.().userId || window.CURRENT_USER_ID || null;
        if (!row) return;
        if (!id || (myId && String(id) === String(myId))) {
            row.style.display = 'none';
            return;
        }
        row.style.display = 'flex';
        const blockBtn = document.getElementById('quickBlockUserBtn');
        if (blockBtn) blockBtn.textContent = window.isUserBlocked && window.isUserBlocked(id) ? 'Débloquer' : 'Bloquer';
        const reportBtn = document.getElementById('quickReportUserBtn');
        if (reportBtn) reportBtn.setAttribute('aria-label', `Signaler ${displayName || 'ce membre'}`);
    }

    if (quickStartChatBtn) {
        quickStartChatBtn.addEventListener('click', async () => {
            closeQuickProfile();
            if (currentQuickMember) {
                const needTitle = await window.lyannPrompt(`De quoi avez-vous besoin avec ${currentQuickMember.name} ?`);
                if (needTitle) {
                    window.LYANN_ROUTER?.go?.('messages', {
                        contactId: currentQuickMember.id || currentQuickMember.user_id || currentQuickMember.name,
                        name: currentQuickMember.name,
                        initialNeed: {
                            requesterId: getMyId(),
                            helperId: currentQuickMember.id || currentQuickMember.user_id || currentQuickMember.name,
                            title: needTitle
                        }
                    });
                } else {
                    window.LYANN_ROUTER?.go?.('messages', {
                        contactId: currentQuickMember.id || currentQuickMember.user_id || currentQuickMember.name,
                        name: currentQuickMember.name
                    });
                }
            }
        });
    }

    if (quickStartBookingBtn) {
        quickStartBookingBtn.addEventListener('click', () => {
            if (quickProfileModal) quickProfileModal.classList.remove('active');
            const bookingModal = document.getElementById('bookingModal');
            const targetNameEl = document.getElementById('bookingTargetMemberName');
            const memberId = currentQuickMember && (currentQuickMember.id || currentQuickMember.user_id);
            if (bookingModal) {
                if (memberId) bookingModal.dataset.targetUserId = memberId;
                else delete bookingModal.dataset.targetUserId;
                if (currentQuickMember && currentQuickMember.name) bookingModal.dataset.targetUserName = currentQuickMember.name;
            }
            if (currentQuickMember) {
                const bookingName = window.formatPublicName
                    ? window.formatPublicName(currentQuickMember, null, currentQuickMember.name || currentQuickMember.full_name || 'ce Lyanneur')
                    : (currentQuickMember.name || currentQuickMember.full_name || 'ce Lyanneur');
                if (bookingModal) bookingModal.dataset.targetUserName = bookingName;
                if (targetNameEl) targetNameEl.textContent = `Proposer une mission à ${bookingName}`;
            }
            if (typeof window.installBookingCommunePicker === 'function') window.installBookingCommunePicker();
            if (bookingModal) bookingModal.classList.add('active');
        });
    }

    // ==========================================================================
    // LOGIQUE DE LA MODALE DE CONNEXION (#loginModal) & CANONICAL AUTH MODAL MODE
    // ==========================================================================
    const loginModal = document.getElementById('loginModal');
    const closeLoginModalBtn = document.getElementById('closeLoginModalBtn');
    const loginTriggers = document.querySelectorAll('a[href="#login"], .open-login-trigger');
    const loginForm = document.getElementById('loginForm');
    // Older public page templates omit the registration link. Complete the
    // existing auth surface once, using its canonical mode-switch handler.
    if (loginForm && !loginModal.querySelector('#switchToSignupBtn')) {
        const signup = document.createElement('button');
        signup.type = 'button';
        signup.id = 'switchToSignupBtn';
        signup.className = 'btn btn-outline';
        signup.textContent = 'Créer un compte';
        signup.style.cssText = 'width:100%;min-height:44px;margin-top:12px';
        loginForm.after(signup);
    }

    function setAuthModalMode(mode) {
        const obModal = document.getElementById('onboardingModal');
        const lgModal = document.getElementById('loginModal');
        const pwResetModal = document.getElementById('passwordResetModal');

        if (mode === 'signup') {
            if (lgModal) {
                lgModal.classList.remove('active');
                lgModal.setAttribute('aria-hidden', 'true');
            }
            if (pwResetModal) {
                pwResetModal.classList.remove('active');
                pwResetModal.setAttribute('aria-hidden', 'true');
            }
            if (typeof window.openOnboarding === 'function') {
                window.openOnboarding();
            } else if (obModal) {
                obModal.classList.add('active');
                obModal.setAttribute('aria-hidden', 'false');
                document.body.style.overflow = 'hidden';
            }
        } else {
            if (obModal) {
                obModal.classList.remove('active');
                obModal.setAttribute('aria-hidden', 'true');
            }
            if (pwResetModal) {
                pwResetModal.classList.remove('active');
                pwResetModal.setAttribute('aria-hidden', 'true');
            }
            if (lgModal) {
                lgModal.classList.add('active');
                lgModal.setAttribute('aria-hidden', 'false');
                document.body.style.overflow = 'hidden';
            }
        }
    }
    window.setAuthModalMode = setAuthModalMode;

    function openLoginModal() {
        if (typeof window.closeLyannHamburgerDrawer === 'function') {
            window.closeLyannHamburgerDrawer();
        }
        setAuthModalMode('login');
    }
    window.openLoginModal = openLoginModal;

    function closeLoginModal({ preserveIntent = false } = {}) {
        if (!preserveIntent) window.LYANN_ROUTER?.cancelAuthIntent?.();
        const obModal = document.getElementById('onboardingModal');
        const lgModal = document.getElementById('loginModal');
        const pwResetModal = document.getElementById('passwordResetModal');
        if (lgModal) {
            lgModal.classList.remove('active');
            lgModal.setAttribute('aria-hidden', 'true');
        }
        if (obModal) {
            obModal.classList.remove('active');
            obModal.setAttribute('aria-hidden', 'true');
        }
        if (pwResetModal) {
            pwResetModal.classList.remove('active');
            pwResetModal.setAttribute('aria-hidden', 'true');
        }
        document.body.style.overflow = '';
    }
    window.closeLoginModal = closeLoginModal;

    if (closeLoginModalBtn) {
        closeLoginModalBtn.addEventListener('click', closeLoginModal);
    }

    if (loginModal) {
        loginModal.addEventListener('click', (e) => {
            if (e.target === loginModal) closeLoginModal();
        });
    }

    document.addEventListener('keydown', (e) => {
        if (e.key !== 'Escape') return;
        const lgModal = document.getElementById('loginModal');
        const obModal = document.getElementById('onboardingModal');
        if (lgModal?.classList.contains('active') || obModal?.classList.contains('active')) {
            e.preventDefault();
            closeLoginModal();
        }
    });

    loginTriggers.forEach(trigger => {
        trigger.addEventListener('click', (e) => {
            e.preventDefault();
            openLoginModal();
        });
    });

    if (loginForm) {
        // Le champ garde le clavier jusqu'à ce que l'écran de transition couvre la page (mobile-auth-gate.js).
        loginForm.querySelector('button[type="submit"]')?.addEventListener('mousedown', (e) => e.preventDefault());
        loginForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const submitBtn = loginForm.querySelector('button[type="submit"]');
            const emailInput = loginForm.querySelector('#loginEmail, input[type="email"], input[type="text"]');
            const passwordInput = loginForm.querySelector('#loginPassword, input[type="password"]');
            
            const email = emailInput?.value?.trim();
            const password = passwordInput?.value;

            if (!email || !password) {
                window.lyannAlert('Veuillez saisir votre adresse email et votre mot de passe.');
                return;
            }

            if (submitBtn) {
                submitBtn.disabled = true;
                submitBtn.innerHTML = '<i class="ph ph-spinner spin"></i> Connexion...';
            }
            const transition = window.LYANN_LOGIN_TRANSITION;
            transition?.begin();

            try {
                if (!window.LYANN_API_CLIENT || !window.LYANN_API_CLIENT.supabase) {
                    throw new Error('Supabase client non disponible.');
                }

                console.log('[AUTH_TRACE] Form login submitted for email:', email.replace(/(?<=.{2}).(?=.*@)/g, '*'));
                const { data, error } = await window.LYANN_API_CLIENT.login(email, password);
                if (error) throw error;

                if (!data || !data.session) {
                    throw new Error('Session invalide. Identifiants incorrects.');
                }

                // Explicit Session Verification Test (Required Contract)
                const { data: sessionCheckData } = await window.LYANN_API_CLIENT.supabase.auth.getSession();
                const activeSession = sessionCheckData?.session;
                const userIdPresent = !!(activeSession && activeSession.user && activeSession.user.id);

                console.log('[AUTH_TRACE] Post-login session verification:', {
                    sessionPresent: !!activeSession,
                    userIdExists: userIdPresent,
                    userId: activeSession?.user?.id || null
                });

                if (!activeSession || !userIdPresent) {
                    throw new Error('Impossible de confirmer la persistance de la session active après authentification.');
                }

                window.CURRENT_USER_ID = activeSession.user.id;
                document.body.classList.add('user-is-logged-in');
                document.querySelectorAll('.app-welcome-screen').forEach(el => el.remove());

                if (typeof safeStorage !== 'undefined') {
                    safeStorage.setItem('lyan_user_logged_in', 'true');
                    safeStorage.setItem('lyan_user_id', activeSession.user.id);
                }
                localStorage.setItem('lyan_user_logged_in', 'true');
                localStorage.setItem('lyan_user_id', activeSession.user.id);

                closeLoginModal({ preserveIntent: true });
                loginForm.reset();

                await updateHeaderAuthState();
                transition?.succeed();

                if (await window.LYANN_ROUTER?.resumeAuthIntent?.()) return;

                if (isLegacyHomePath(window.location.pathname) && !window.LYANN_ROUTER?.hasAuthIntent?.()) {
                    window.location.replace('discover.html' + (window.location.search || '') + (window.location.hash || ''));
                }
            } catch (err) {
                await transition?.fail();
                console.error('[AUTH_TRACE] Login error:', err.message || err);
                const normErr = (window.LYANN_API_CLIENT && window.LYANN_API_CLIENT.normalizeAuthError) 
                    ? window.LYANN_API_CLIENT.normalizeAuthError(err) 
                    : err;
                if (window.lyannAlert) {
                    await window.lyannAlert(normErr.message || 'Adresse email ou mot de passe incorrect.');
                } else {
                    alert(normErr.message || 'Adresse email ou mot de passe incorrect.');
                }
                // Unconfirmed address: offer a new confirmation link (cooldown and hourly cap in the API client).
                if (normErr.code === 'email_not_confirmed' && window.lyannConfirm && window.LYANN_API_CLIENT?.resendSignupConfirmation) {
                    const again = await window.lyannConfirm(`Recevoir un nouveau lien de confirmation à ${email} ?`, 'info', 'Adresse non confirmée');
                    if (again) {
                        const sent = await window.LYANN_API_CLIENT.resendSignupConfirmation(email);
                        window.lyannAlert(sent.error ? sent.error.message : 'Si cette adresse attend une confirmation, un nouveau lien vient d’être envoyé.');
                    }
                }
            } finally {
                if (submitBtn) {
                    submitBtn.disabled = false;
                    submitBtn.innerHTML = 'Se connecter';
                }
            }
        });
    }

    const switchToSignupBtn = document.getElementById('switchToSignupBtn');
    if (switchToSignupBtn) {
        switchToSignupBtn.addEventListener('click', (e) => {
            e.preventDefault();
            closeLoginModal({ preserveIntent: true });
            if (typeof window.openOnboarding === 'function') {
                window.openOnboarding();
            }
        });
    }

    // ==========================================================================
    // LOGIQUE MARKETPLACE END-TO-END (BOOKING, MOT DE PASSE OUBLIÉ, SIGNALEMENT)
    // ==========================================================================
    const passwordResetModal = document.getElementById('passwordResetModal');
    const closePasswordResetModalBtn = document.getElementById('closePasswordResetModalBtn');
    const passwordResetForm = document.getElementById('passwordResetForm');

    if (!window.__lyannForgotPasswordBound) {
        window.__lyannForgotPasswordBound = true;
        document.addEventListener('click', async (e) => {
            const link = e.target.closest && e.target.closest('.forgot-link');
            if (!link || link.id === 'btnWelcomeForgot') return;
            e.preventDefault();
            const loginModal = document.getElementById('loginModal');
            if (loginModal) loginModal.classList.remove('active');
            if (passwordResetModal) {
                passwordResetModal.classList.add('active');
            } else if (window.lyannPrompt) {
                const email = await window.lyannPrompt("Veuillez saisir votre adresse email pour recevoir un lien de réinitialisation :");
                if (email && window.LYANN_API_CLIENT && window.LYANN_API_CLIENT.resetPasswordForEmail) {
                    const { error } = await window.LYANN_API_CLIENT.resetPasswordForEmail(email);
                    if (error) {
                        const normErr = window.LYANN_API_CLIENT.normalizeAuthError
                            ? window.LYANN_API_CLIENT.normalizeAuthError(error)
                            : error;
                        window.lyannAlert(normErr.message || 'Le lien n’a pas pu être envoyé.');
                        return;
                    }
                    window.lyannAlert(`📩 Si l'adresse ${email} correspond à un compte LYANN, un lien sécurisé a été envoyé.`);
                }
            } else {
                window.lyannAlert('La réinitialisation du mot de passe n’est pas disponible sur cet écran.');
            }
        });
    }

    if (closePasswordResetModalBtn) {
        closePasswordResetModalBtn.addEventListener('click', () => {
            if (passwordResetModal) passwordResetModal.classList.remove('active');
        });
    }

    if (passwordResetForm) {
        passwordResetForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const emailInput = passwordResetForm.querySelector('input[type="email"]');
            const email = emailInput?.value?.trim();
            if (!email) {
                window.lyannAlert('Veuillez saisir votre adresse email.');
                return;
            }

            const submitBtn = passwordResetForm.querySelector('button[type="submit"]');
            if (submitBtn) {
                submitBtn.disabled = true;
                submitBtn.innerHTML = '<i class="ph ph-spinner spin"></i> Envoi en cours...';
            }

            try {
                if (window.LYANN_API_CLIENT && window.LYANN_API_CLIENT.resetPasswordForEmail) {
                    const { error } = await window.LYANN_API_CLIENT.resetPasswordForEmail(email);
                    if (error) throw error;
                }
                window.lyannAlert(`📩 Si l'adresse ${email} est inscrite sur LYANN, un lien sécurisé vous a été envoyé.`);
                if (passwordResetModal) passwordResetModal.classList.remove('active');
                passwordResetForm.reset();
            } catch (err) {
                const normErr = (window.LYANN_API_CLIENT && window.LYANN_API_CLIENT.normalizeAuthError)
                    ? window.LYANN_API_CLIENT.normalizeAuthError(err)
                    : err;
                window.lyannAlert(normErr.message || 'Erreur lors de l’envoi de l’email.');
            } finally {
                if (submitBtn) {
                    submitBtn.disabled = false;
                    submitBtn.innerHTML = 'Envoyer le lien de réinitialisation';
                }
            }
        });
    }

    window.installBookingCommunePicker = function installBookingCommunePicker() {
        const input = document.getElementById('bookingLocation');
        if (!input) return;
        if (input.dataset.communeDrawer === '1') {
            const existing = document.getElementById('bookingCommunePicker');
            if (existing && !existing.dataset.bound) {
                existing.dataset.bound = '1';
                existing.addEventListener('click', (event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    openBookingCommuneDrawer(input, existing);
                });
            }
            return;
        }
        input.dataset.communeDrawer = '1';
        input.type = 'hidden';
        input.removeAttribute('required');
        const fieldLabel = document.querySelector('label[for="bookingLocation"]');
        if (fieldLabel) fieldLabel.textContent = 'Commune';
        let button = document.getElementById('bookingCommunePicker');
        if (!button) {
            button = document.createElement('button');
            button.type = 'button';
            button.id = 'bookingCommunePicker';
            button.className = 'modal-input lyann-commune-picker';
            input.after(button);
        }
        button.textContent = input.value || 'Choisir une île, puis une commune';
        if (!button.dataset.bound) {
            button.dataset.bound = '1';
            button.addEventListener('click', (event) => {
                event.preventDefault();
                event.stopPropagation();
                openBookingCommuneDrawer(input, button);
            });
        }
    };
    window.resetBookingCommunePicker = function resetBookingCommunePicker() {
        const input = document.getElementById('bookingLocation');
        const button = document.getElementById('bookingCommunePicker');
        if (input) input.value = '';
        if (button) button.textContent = 'Choisir une île, puis une commune';
    };
    function resolveBookingTerritoryContext() {
        const dataset = window.LYANN_TERRITORY_DATASET || {};
        let profile = window.LYANN_CURRENT_USER_PROFILE || window.LYANN_CURRENT_USER || {};
        try {
            if (!profile.territory && !profile.city) {
                const raw = (typeof safeStorage !== 'undefined' ? safeStorage.getItem('lyan_user_profile') : null)
                    || localStorage.getItem('lyan_user_profile');
                if (raw) profile = Object.assign({}, profile, JSON.parse(raw));
            }
        } catch (_) {}
        const profileTerritory = String(profile.territory || profile.location || '').trim();
        const profileCity = String(profile.city || profile.commune || '').trim();
        let territoryKey = typeof window.lyannTerritoryKeyFromHint === 'function'
            ? window.lyannTerritoryKeyFromHint(profileTerritory)
            : '';
        const matched = typeof window.findTerritoryAndIslandForCommune === 'function'
            ? window.findTerritoryAndIslandForCommune(profileCity, territoryKey || profileTerritory)
            : null;
        if (!territoryKey) territoryKey = matched && matched.territory;
        if (!territoryKey || !dataset[territoryKey]) territoryKey = '';
        const islands = Object.keys(dataset[territoryKey] || {}).map((island) => ({
            island,
            territory: territoryKey,
            communes: [...new Set(dataset[territoryKey][island] || [])]
        }));
        const preferredIsland = matched && matched.island
            || islands.find((entry) => entry.communes.some((c) => c.toLowerCase() === profileCity.toLowerCase()))?.island
            || null;
        return { territoryKey, islands, preferredIsland };
    }
    function openBookingCommuneDrawer(input, button) {
        const context = resolveBookingTerritoryContext();
        let sheet = document.getElementById('lyannCommuneDrawer');
        if (!sheet) {
            sheet = document.createElement('div');
            sheet.id = 'lyannCommuneDrawer';
            sheet.className = 'lyann-commune-drawer';
            sheet.innerHTML = '<div class="lyann-commune-card" role="dialog" aria-modal="true" aria-labelledby="lyannCommuneTitle"><div class="lyann-commune-head"><button type="button" class="lyann-commune-back" hidden aria-label="Retour aux îles"><i class="ph ph-arrow-left"></i></button><h3 id="lyannCommuneTitle">Choisir une île</h3><button type="button" class="lyann-commune-close" aria-label="Fermer"><i class="ph ph-x"></i></button></div><div class="lyann-commune-list"></div></div>';
            sheet.addEventListener('click', (event) => {
                if (event.target === sheet || event.target.closest('.lyann-commune-close')) sheet.hidden = true;
            });
            document.body.appendChild(sheet);
        }
        document.body.appendChild(sheet);
        sheet.style.zIndex = '2147483020';
        const list = sheet.querySelector('.lyann-commune-list');
        const title = sheet.querySelector('#lyannCommuneTitle');
        const back = sheet.querySelector('.lyann-commune-back');
        const islands = context.islands;
        function showIslands() {
            title.textContent = 'Choisir une île';
            back.hidden = true;
            list.innerHTML = '';
            if (!islands.length) {
                const empty = document.createElement('p');
                empty.className = 'lyann-commune-empty';
                empty.textContent = 'Aucune île disponible pour le moment.';
                list.appendChild(empty);
                return;
            }
            islands.forEach((entry) => {
                const row = document.createElement('button');
                row.type = 'button';
                row.className = 'lyann-commune-row' + (entry.island === context.preferredIsland ? ' is-preferred' : '');
                row.innerHTML = '<strong></strong><span></span>';
                row.querySelector('strong').textContent = entry.island;
                row.querySelector('span').textContent = entry.communes.length + ' communes'
                    + (entry.island === context.preferredIsland ? ' · Votre zone' : '');
                row.addEventListener('click', () => showCommunes(entry));
                list.appendChild(row);
            });
        }
        function showCommunes(entry) {
            title.textContent = 'Choisir une commune · ' + entry.island;
            back.hidden = false;
            list.innerHTML = '';
            entry.communes.forEach((commune) => {
                const row = document.createElement('button');
                row.type = 'button';
                row.className = 'lyann-commune-row';
                row.textContent = commune;
                row.addEventListener('click', () => {
                    const shortTerritory = String(entry.territory || '').replace(/\s*\(\d+\)\s*$/, '').trim();
                    const label = commune + ' · ' + entry.island + (shortTerritory ? ' · ' + shortTerritory : '');
                    input.value = label;
                    button.textContent = label;
                    input.dispatchEvent(new Event('change', { bubbles: true }));
                    sheet.hidden = true;
                });
                list.appendChild(row);
            });
        }
        back.onclick = (event) => {
            event.stopPropagation();
            showIslands();
        };
        // Prefill: jump straight to communes of the user's island when known.
        const preferred = islands.find((entry) => entry.island === context.preferredIsland);
        if (preferred) showCommunes(preferred);
        else showIslands();
        sheet.hidden = false;
        sheet.style.display = 'flex';
    }
    window.openLyannCommuneDrawer = openBookingCommuneDrawer;
    if (document.getElementById('bookingLocation')) window.installBookingCommunePicker();

    // Modal Booking (Prise de RDV)
    const bookingModal = document.getElementById('bookingModal');
    const closeBookingModalBtn = document.getElementById('closeBookingModalBtn');
    const bookingForm = document.getElementById('bookingForm');
    const contactMemberBtns = document.querySelectorAll('.contact-member-trigger, .booking-trigger-btn');

    contactMemberBtns.forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            const memberName = btn.dataset.memberName || 'ce Lyanneur';
            const targetNameEl = document.getElementById('bookingTargetMemberName');
            if (bookingModal) {
                if (btn.dataset.memberId) bookingModal.dataset.targetUserId = btn.dataset.memberId;
                bookingModal.dataset.targetUserName = memberName;
            }
            if (targetNameEl) targetNameEl.textContent = `Proposer une mission à ${memberName}`;
            if (typeof window.installBookingCommunePicker === 'function') window.installBookingCommunePicker();
            if (bookingModal) bookingModal.classList.add('active');
        });
    });

    if (closeBookingModalBtn) {
        closeBookingModalBtn.addEventListener('click', () => {
            if (bookingModal) bookingModal.classList.remove('active');
        });
    }

    if (bookingForm) {
        bookingForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const submitBtn = bookingForm.querySelector('button[type="submit"]');
            if (submitBtn && submitBtn.dataset.sending === '1') return;
            const memberId = bookingModal && bookingModal.dataset.targetUserId;
            const memberName = (bookingModal && bookingModal.dataset.targetUserName) || 'cette personne';
            const commune = (document.getElementById('bookingLocation')?.value || '').trim();
            const notes = (document.getElementById('bookingNotes')?.value || '').trim();
            const serviceSelect = document.getElementById('bookingServiceType');
            const service = serviceSelect ? (serviceSelect.options[serviceSelect.selectedIndex]?.text || '').replace(/^[^\p{L}]+/u, '').trim() : 'Mission';
            const dateValue = document.getElementById('bookingDate')?.value || '';
            const slot = document.getElementById('bookingTimeSlot')?.value || '';
            const uuid = (value) => typeof window.isUUID === 'function'
                ? window.isUUID(value)
                : /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value || ''));
            if (!commune) {
                if (window.lyannAlert) window.lyannAlert('Choisissez la commune de la mission.');
                return;
            }
            if (!uuid(memberId)) {
                if (window.lyannAlert) window.lyannAlert('Cette personne ne peut pas recevoir de mission pour le moment.');
                return;
            }
            if (!notes) {
                if (window.lyannAlert) window.lyannAlert('Décrivez la mission.');
                return;
            }
            if (submitBtn) {
                submitBtn.dataset.sending = '1';
                submitBtn.disabled = true;
            }
            try {
                const created = await window.LYANN_API_CLIENT.createRequest({
                    title: service.slice(0, 60) || 'Mission',
                    description: [notes, slot ? `Créneau : ${slot}` : ''].filter(Boolean).join('\n'),
                    category: service || 'Général',
                    location: commune,
                    visibility: 'DIRECT',
                    target_user_id: memberId,
                    date_mode: dateValue ? 'EXACT' : 'FLEXIBLE',
                    scheduled_at: dateValue ? new Date(dateValue + 'T12:00:00').toISOString() : null,
                    price_mode: 'QUOTE',
                    urgency: 'flexible',
                    status: 'OPEN'
                });
                if (created && created.id) {
                    try {
                        await window.LYANN_API_CLIENT.bindConversationRequest(created.id, memberId, 'DIRECT');
                    } catch (bindErr) {
                        console.warn('[MISSION] lien conversation', bindErr);
                    }
                }
                if (bookingModal) bookingModal.classList.remove('active');
                bookingForm.reset();
                if (typeof window.resetBookingCommunePicker === 'function') window.resetBookingCommunePicker();
                if (window.lyannAlert) window.lyannAlert('La mission a été créée.');
                if (created && created.id && window.LYANN_MESSAGING) {
                    await window.LYANN_MESSAGING.openConversation({
                        contactId: memberId,
                        name: memberName,
                        requestId: created.id,
                        initialNeed: { requestId: created.id, requesterId: window.LYANN_AUTH_STATE?.getSnapshot?.().userId || null, title: service }
                    });
                }
            } catch (err) {
                console.error('[MISSION] création', err);
                const message = window.lyannSanitizeUserMessage
                    ? window.lyannSanitizeUserMessage(err && err.message)
                    : 'La mission n’a pas pu être créée. Réessayez.';
                if (window.lyannAlert) window.lyannAlert(message);
            } finally {
                if (submitBtn) {
                    submitBtn.disabled = false;
                    delete submitBtn.dataset.sending;
                }
            }
        });
    }

    // Modal Report (Signalement)
    const reportModal = document.getElementById('reportModal');
    const closeReportModalBtn = document.getElementById('closeReportModalBtn');
    const reportForm = document.getElementById('reportForm');
    const reportTriggers = document.querySelectorAll('.report-trigger-btn');

    reportTriggers.forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            if (reportModal) reportModal.classList.add('active');
        });
    });

    if (closeReportModalBtn) {
        closeReportModalBtn.addEventListener('click', () => {
            if (reportModal) reportModal.classList.remove('active');
        });
    }

    if (reportForm && !document.getElementById('reportEvidence')) {
        const field = document.createElement('div');
        field.className = 'form-group';
        const label = document.createElement('label');
        label.htmlFor = 'reportEvidence';
        label.textContent = 'Captures ou preuves, facultatif';
        const input = document.createElement('input');
        input.id = 'reportEvidence';
        input.type = 'file';
        input.accept = 'image/jpeg,image/png,image/webp,image/heic,image/heif';
        input.multiple = true;
        input.className = 'modal-input';
        const hint = document.createElement('p');
        hint.style.cssText = 'margin:6px 0 0; font-size:0.78rem; color:var(--text-muted);';
        hint.textContent = 'Jusqu’à 4 images. Elles restent privées et ne sont pas montrées à la personne signalée.';
        field.append(label, input, hint);
        const submitButton = reportForm.querySelector('button[type="submit"]');
        if (submitButton) reportForm.insertBefore(field, submitButton);
        else reportForm.appendChild(field);
    }

    if (reportForm) {
        reportForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const submitButton = reportForm.querySelector('button[type="submit"]');
            if (submitButton && submitButton.dataset.sending === '1') return;
            const reasonSelect = document.getElementById('reportReason');
            const detailsInput = document.getElementById('reportDetails');
            const reasonVal = reasonSelect ? reasonSelect.value : 'autre';
            const detailsVal = detailsInput ? detailsInput.value.trim() : '';
            const reasonLabels = {
                'inapproprie': 'Propos inappropriés ou harcèlement',
                'fausse_info': 'Profil inexact ou faux profil',
                'spam': 'Démarchage abusif ou spam',
                'fraude': 'Arnaque ou suspicion de fraude',
                'autre': 'Autre problème'
            };
            const targetId = reportModal ? reportModal.getAttribute('data-target-user-id') : '';
            const targetName = reportModal ? (reportModal.getAttribute('data-target-user') || 'ce membre') : 'ce membre';
            const conversationId = reportModal ? reportModal.getAttribute('data-conversation-id') : '';
            const conversationOk = typeof window.isUUID === 'function'
                ? window.isUUID(conversationId)
                : /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(conversationId || ''));
            const source = reportModal && reportModal.getAttribute('data-report-source') === 'conversation' ? 'conversation' : 'profile';
            const uuidOk = typeof window.isUUID === 'function' ? window.isUUID(targetId) : /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(targetId || ''));
            if (!uuidOk || !window.LYANN_SAFETY_REPOSITORY) {
                if (window.lyannAlert) window.lyannAlert('Choisissez le profil ou la conversation à signaler, puis réessayez.');
                return;
            }
            if (detailsVal.length < 8) {
                if (window.lyannAlert) window.lyannAlert('Décrivez brièvement ce qui s’est passé.');
                return;
            }
            if (submitButton) {
                submitButton.dataset.sending = '1';
                submitButton.disabled = true;
            }
            try {
                const saved = await window.LYANN_SAFETY_REPOSITORY.report(
                    targetId,
                    reasonLabels[reasonVal] || 'Autre problème',
                    detailsVal,
                    { source, conversationId: conversationOk ? conversationId : null }
                );
                const reference = saved && saved.id ? String(saved.id).slice(0, 8) : '';
                const evidenceInput = document.getElementById('reportEvidence');
                const evidenceFiles = evidenceInput && evidenceInput.files ? Array.from(evidenceInput.files).slice(0, 4) : [];
                let evidenceNote = '';
                if (evidenceFiles.length && saved && saved.id && window.LYANN_SAFETY_REPOSITORY.attachReportEvidence) {
                    try {
                        await window.LYANN_SAFETY_REPOSITORY.attachReportEvidence(saved.id, evidenceFiles);
                    } catch (evidenceError) {
                        console.warn('[SAFETY] evidence upload failed', evidenceError);
                        evidenceNote = ' Le signalement est transmis, mais les preuves n’ont pas pu être jointes.';
                    }
                }
                if (window.lyannAlert) {
                    window.lyannAlert((reference
                        ? `Signalement transmis. Référence ${reference}. L’équipe de modération l’examinera. ${targetName} n’est pas prévenu.`
                        : `Signalement transmis. L’équipe de modération l’examinera. ${targetName} n’est pas prévenu.`) + evidenceNote);
                }
                if (reportModal) {
                    reportModal.classList.remove('active');
                    reportModal.style.display = 'none';
                    reportModal.removeAttribute('data-target-user-id');
                    reportModal.removeAttribute('data-conversation-id');
                }
                reportForm.reset();
            } catch (err) {
                const message = err && err.message ? String(err.message) : '';
                const friendly = /déjà en cours|limite de signalements|Signalement invalide/i.test(message)
                    ? message
                    : 'Le signalement n’a pas pu être transmis. Réessayez.';
                if (window.lyannAlert) window.lyannAlert(friendly);
            } finally {
                if (submitButton) {
                    submitButton.dataset.sending = '0';
                    submitButton.disabled = false;
                }
            }
        });
    }

    window.getRequestStatusBadge = function(statusRaw) {
        const status = String(statusRaw || '').toUpperCase().trim();
        if (status === 'OPEN' || status === 'PUBLISHED' || status === 'ACTIVE') {
            return { label: 'Ouverte', class: 'pill-green' };
        }
        if (status === 'PAUSED' || status === 'PAUSE' || status === 'EN_PAUSE') {
            return { label: 'En pause', class: 'pill-red' };
        }
        if (status === 'CLOSED' || status === 'FERMEE' || status === 'FERMÉE') {
            return { label: 'Fermée', class: 'pill-red' };
        }
        if (status === 'IN_PROGRESS' || status === 'EN_COURS' || status === 'PENDING') {
            return { label: 'En cours', class: 'pill-red' };
        }
        if (status === 'COMPLETED' || status === 'TERMINÉ') {
            return { label: 'Terminé', class: 'pill-red' };
        }
        if (status === 'CANCELLED' || status === 'ANNULÉ') {
            return { label: 'Annulé', class: 'pill-red' };
        }
        if (status === 'ASSIGNED') return { label: 'Attribué', class: 'pill-red' };
        return { label: 'Inactif', class: 'pill-red' };
    };

    window.renderMonActiviteSubView = async function(currentUserId, activeTab = 'requests') {
        let myRequests = [];
        let myMissions = [];
        let myOffers = [];
        let myDossiers = [];
        const dossierApi = window.LYANN_MISSION_DOSSIER;

        const client = window.LYANN_API_CLIENT || window.apiClient;
        if (client && client.supabase && currentUserId) {
            try {
                const { data: reqs } = await client.supabase
                    .from('requests')
                    .select('*')
                    .eq('requester_id', currentUserId)
                    .order('created_at', { ascending: false });
                if (reqs) myRequests = reqs;
            } catch(e) {}

            try {
                const { data: miss } = await client.supabase
                    .from('missions')
                    .select('*')
                    .or(`requester_id.eq.${currentUserId},helper_id.eq.${currentUserId}`)
                    .order('created_at', { ascending: false });
                if (miss) myMissions = miss;
            } catch(e) {}

            let myInvitations = [];
            let myDossierQuotes = [];
            let myDossierRequests = [];
            try {
                const { data: invs } = await client.supabase
                    .from('request_invitations')
                    .select('*')
                    .or(`requester_id.eq.${currentUserId},recipient_id.eq.${currentUserId}`)
                    .eq('status', 'ACCEPTED')
                    .order('created_at', { ascending: false });
                if (invs) myInvitations = invs;
            } catch(e) {}
            const invitationIds = myInvitations.map((row) => row.id).filter(Boolean);
            const requestIds = [...new Set(myInvitations.map((row) => row.request_id).filter(Boolean)
                .concat(myMissions.map((row) => row.related_request_id || row.request_id).filter(Boolean)))];
            if (invitationIds.length) {
                try {
                    const { data: quotes } = await client.supabase.from('quotes').select('*').in('request_invitation_id', invitationIds);
                    if (quotes) myDossierQuotes = quotes;
                    const quoteIds = myDossierQuotes.map((row) => row.id).filter(Boolean);
                    if (quoteIds.length) {
                        const { data: steps } = await client.supabase.from('milestones').select('id,quote_id,status,title,amount').in('quote_id', quoteIds);
                        const byQuote = new Map();
                        (steps || []).forEach((step) => {
                            if (!byQuote.has(step.quote_id)) byQuote.set(step.quote_id, []);
                            byQuote.get(step.quote_id).push(step);
                        });
                        myDossierQuotes = myDossierQuotes.map((row) => Object.assign({}, row, { milestones: byQuote.get(row.id) || [] }));
                    }
                } catch(e) {}
            }
            if (requestIds.length) {
                try {
                    const { data: reqRows } = await client.supabase.from('requests').select('id,title,status,requester_id').in('id', requestIds);
                    if (reqRows) myDossierRequests = reqRows;
                } catch(e) {}
            }
            myDossiers = dossierApi && typeof dossierApi.listDossiers === 'function'
                ? dossierApi.listDossiers({
                    viewerId: currentUserId,
                    invitations: myInvitations,
                    missions: myMissions,
                    quotes: myDossierQuotes,
                    requests: myDossierRequests
                })
                : [];
            window.__lyannMyDossiers = myDossiers;

            try {
                const { data: offs } = await client.supabase
                    .from('quotes')
                    .select('*')
                    .eq('provider_id', currentUserId)
                    .order('created_at', { ascending: false });
                if (offs) myOffers = offs;
            } catch(e) {}
        }

        const reqCount = myRequests.length;
        const missCount = myDossiers.length || myMissions.length;
        const offCount = myOffers.length;

        let tabsHTML = `
            <div class="activity-switch-tabs">
                <button type="button" class="activity-tab-chip ${activeTab === 'requests' ? 'active' : ''}" onclick="window.switchActivityTab('requests', '${currentUserId}')">
                    <i class="ph ph-broadcast"></i> Annonces (${reqCount})
                </button>
                <button type="button" class="activity-tab-chip ${activeTab === 'missions' ? 'active' : ''}" onclick="window.switchActivityTab('missions', '${currentUserId}')">
                    <i class="ph ph-hand-heart"></i> ${myDossiers.length ? 'Dossiers' : 'Missions'} (${missCount})
                </button>
                <button type="button" class="activity-tab-chip ${activeTab === 'offers' ? 'active' : ''}" onclick="window.switchActivityTab('offers', '${currentUserId}')">
                    <i class="ph ph-paper-plane-tilt"></i> Propositions (${offCount})
                </button>
            </div>
        `;

        let mainListHTML = '';

        if (activeTab === 'requests') {
            if (myRequests.length > 0) {
                const rowsHTML = myRequests.map(r => {
                    const titleText = (r.title && r.title.trim()) ? r.title.trim() : 'Annonce';
                    const descriptionText = (r.description && r.description.trim() && r.description.trim() !== titleText) ? r.description.trim() : '';
                    const categorySubtitle = window.LYANN_TAXONOMY_UX?.isEnabled('resolver', window.LYANN_FEATURES)
                        ? (window.LYANN_TAXONOMY_UX.categoryLine(r, null, {}) || '')
                        : ((r.category && r.category.trim()) ? r.category.trim() : '');
                    
                    let locShort = (r.location || 'Guadeloupe').split('(')[0].trim();
                    
                    let dateStr = '';
                    if (r.created_at) {
                        try {
                            const d = new Date(r.created_at);
                            dateStr = d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
                        } catch(e) {}
                    }

                    let budgetStr = r.budget ? `${r.budget} €` : '';

                    return `
                        <div class="account-v3-row account-touch-row activity-card-row" onclick="window.closeUserAccountModal(); if (typeof window.openLyannDetailModal === 'function') window.openLyannDetailModal('${r.id}'); else if (typeof window.openHelpDetailModal === 'function') window.openHelpDetailModal('${r.id}');">
                            <div class="row-icon"><i class="ph ph-broadcast"></i></div>
                            <div class="row-content" style="flex:1; min-width:0;">
                                <strong class="row-title" style="display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden; font-size:0.95rem; line-height:1.35; color:#17231C; font-weight:700;">
                                    ${window.escapeHtmlAttr(titleText)}
                                </strong>
                                <span class="row-subtitle" style="font-size:0.82rem; font-weight:400; color:#64748B; margin-top:4px; display:block; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">
                                    ${descriptionText ? window.escapeHtmlAttr(descriptionText) + ' • ' : ''}${window.escapeHtmlAttr(categorySubtitle)}${categorySubtitle ? ' • ' : ''}${window.escapeHtmlAttr(locShort)}${dateStr ? ' · ' + dateStr : ''}${budgetStr ? ' · ' + budgetStr : ''}
                                </span>
                            </div>
                            <div class="row-right-badge" style="display:flex; flex-direction:column; align-items:flex-end; gap:6px; flex-shrink:0; margin-left:12px;">
                                <label class="sr-only" for="annonce-status-${r.id}">Statut de l'annonce</label>
                                <select id="annonce-status-${r.id}" class="annonce-status-select" data-request-id="${r.id}" onchange="event.stopPropagation(); window.setAnnouncementStatus('${r.id}', this.value);" onclick="event.stopPropagation();" style="font-size:0.78rem; font-weight:700; border-radius:12px; border:1px solid #E2E8F0; padding:4px 8px; background:#fff; color:#17231C;">
                                    <option value="OPEN" ${String(r.status || 'OPEN').toUpperCase() === 'OPEN' ? 'selected' : ''}>Ouverte</option>
                                    <option value="IN_PROGRESS" ${String(r.status || '').toUpperCase() === 'IN_PROGRESS' ? 'selected' : ''}>En cours</option>
                                    <option value="PAUSED" ${String(r.status || '').toUpperCase() === 'PAUSED' ? 'selected' : ''}>En pause</option>
                                    <option value="COMPLETED" ${String(r.status || '').toUpperCase() === 'COMPLETED' ? 'selected' : ''}>Terminée</option>
                                    <option value="CLOSED" ${String(r.status || '').toUpperCase() === 'CLOSED' ? 'selected' : ''}>Fermée</option>
                                </select>
                                <button type="button" class="activity-delete-btn" aria-label="Modifier cette annonce" onclick="event.stopPropagation(); window.editMyAnnouncement('${r.id}');">
                                    <i class="ph ph-pencil-simple"></i>
                                </button>
                                <button type="button" class="activity-delete-btn" aria-label="Supprimer cette annonce" onclick="event.stopPropagation(); window.deleteMyAnnouncement('${r.id}');">
                                    <i class="ph ph-trash"></i>
                                </button>
                            </div>
                        </div>
                    `;
                }).join('<div class="account-divider"></div>');

                mainListHTML = `<div class="account-group-box">${rowsHTML}</div>`;
            } else {
                mainListHTML = `
                    <div class="account-v3-empty" style="background:#FFFFFF; border:1px solid #EAE6DF; border-radius:18px; padding:32px 20px; text-align:center;">
                        <i class="ph ph-broadcast" style="font-size:2.2rem; color:#94A3B8; margin-bottom:10px; display:block;"></i>
                        <h5 style="font-size:1rem; font-weight:700; color:#17231C; margin:0 0 6px 0;">Aucune annonce publiée</h5>
                        <p style="font-size:0.86rem; color:#64748B; margin:0 0 16px 0;">Vous n'avez encore publié aucun besoin sur LYANN.</p>
                        <button class="btn btn-primary btn-sm" onclick="window.closeUserAccountModal(); if (window.LYANN_ROUTER) window.LYANN_ROUTER.go('publish'); else if (typeof window.openLyannWizard === 'function') window.openLyannWizard();" style="display:inline-flex; align-items:center; gap:6px;"><i class="ph ph-plus"></i> Publier un besoin</button>
                    </div>
                `;
            }
        } else if (activeTab === 'missions') {
            const source = myDossiers.length ? myDossiers : myMissions.map((m) => ({
                missionId: m.id,
                requestId: m.related_request_id || m.request_id,
                invitationId: m.request_invitation_id || '',
                title: m.title || 'Mission',
                roleLabel: String(m.requester_id) === String(currentUserId) ? 'Vous demandez' : 'Vous êtes Lyanneur',
                statusLabel: String(m.status || ''),
                statusCode: 'in_progress',
                otherId: String(m.requester_id) === String(currentUserId) ? (m.helper_id || '') : (m.requester_id || ''),
                nextAction: 'Ouvrir le dossier'
            }));
            window.__lyannMyDossiers = dossierApi && typeof dossierApi.uniqueDossiers === 'function'
                ? dossierApi.uniqueDossiers(source)
                : source;
            if (window.__lyannMyDossiers.length > 0) {
                const filter = window.__lyannMissionBucket || 'open';
                const query = window.__lyannMissionQuery || '';
                const chips = [
                    ['open', 'Ouvertes'],
                    ['waiting', 'En attente'],
                    ['active', 'En cours'],
                    ['done', 'Terminées']
                ].map(([id, label]) => `<button type="button" class="activity-tab-chip ${filter === id ? 'active' : ''}" data-mission-bucket-filter="${id}" onclick="window.applyMyMissionsBucket('${id}', '${currentUserId}')">${label}</button>`).join('');
                const searchHTML = `<label class="sr-only" for="myMissionsSearch">Rechercher une mission</label><input id="myMissionsSearch" type="search" enterkeyhint="search" class="chat-mission-picker-search" placeholder="Rechercher une mission" value="${window.escapeHtmlAttr(query)}" oninput="window.applyMyMissionsSearch(this.value, '${currentUserId}')" onsearch="window.applyMyMissionsSearch(this.value, '${currentUserId}')" onkeydown="if(event.key==='Enter'){event.preventDefault(); window.applyMyMissionsSearch(this.value, '${currentUserId}');}" style="margin-bottom:10px;">`;
                mainListHTML = `${searchHTML}<div class="fav-filter-tabs" style="display:flex;flex-wrap:wrap;gap:6px;margin:0 0 12px;">${chips}</div><div class="account-group-box" id="myMissionsResults"></div>`;
            } else {
                mainListHTML = `
                    <div class="account-v3-empty" style="background:#FFFFFF; border:1px solid #EAE6DF; border-radius:18px; padding:32px 20px; text-align:center;">
                        <i class="ph ph-hand-heart" style="font-size:2.2rem; color:#94A3B8; margin-bottom:10px; display:block;"></i>
                        <h5 style="font-size:1rem; font-weight:700; color:#17231C; margin:0 0 6px 0;">Aucune mission pour le moment</h5>
                        <p style="font-size:0.86rem; color:#64748B; margin:0;">Vos missions en cours ou terminées apparaîtront ici.</p>
                    </div>
                `;
            }
        } else if (activeTab === 'offers') {
            if (myOffers.length > 0) {
                const rowsHTML = myOffers.map(o => `
                    <div class="account-v3-row account-touch-row">
                        <div class="row-icon"><i class="ph ph-paper-plane-tilt"></i></div>
                        <div class="row-content">
                            <strong class="row-title">Proposition #${o.id.slice(0, 8)}</strong>
                            <span class="row-subtitle">Statut : ${o.status || 'Envoyée'}</span>
                        </div>
                        <i class="ph ph-caret-right row-chevron"></i>
                    </div>
                `).join('<div class="account-divider"></div>');
                mainListHTML = `<div class="account-group-box">${rowsHTML}</div>`;
            } else {
                mainListHTML = `
                    <div class="account-v3-empty" style="background:#FFFFFF; border:1px solid #EAE6DF; border-radius:18px; padding:32px 20px; text-align:center;">
                        <i class="ph ph-paper-plane-tilt" style="font-size:2.2rem; color:#94A3B8; margin-bottom:10px; display:block;"></i>
                        <h5 style="font-size:1rem; font-weight:700; color:#17231C; margin:0 0 6px 0;">Aucune proposition pour le moment</h5>
                        <p style="font-size:0.86rem; color:#64748B; margin:0;">Vos offres et devis envoyés apparaîtront ici.</p>
                    </div>
                `;
            }
        }

        return `
            <div class="account-desktop-sections" id="monActiviteContainer">
                <section class="account-desktop-section">
                    ${tabsHTML}
                    ${mainListHTML}
                </section>
            </div>
        `;
    };

    window.setAnnouncementStatus = async function(requestId, status) {
        const allowed = ['OPEN', 'PAUSED', 'CLOSED', 'IN_PROGRESS', 'COMPLETED'];
        if (!requestId || !allowed.includes(status)) return;
        const client = window.LYANN_API_CLIENT || window.apiClient;
        if (!client?.updateRequest) return;
        if ((status === 'CLOSED' || status === 'COMPLETED') && typeof client.requestHasEngagedMoney === 'function') {
            try {
                const engaged = await client.requestHasEngagedMoney(requestId);
                if (engaged) {
                    const message = 'Cette annonce a un paiement sécurisé. Ouvrez le dossier dans le chat pour annuler et récupérer les fonds.';
                    if (window.NotificationService) window.NotificationService.showToast('warning', message);
                    else if (window.lyannAlert) window.lyannAlert(message);
                    if (typeof window.switchActivityTab === 'function') {
                        const session = window.LYANN_AUTH_STATE?.getSnapshot?.();
                        const userId = session?.userId || window.CURRENT_USER_ID;
                        if (userId) await window.switchActivityTab('requests', userId);
                    }
                    return;
                }
            } catch (_) {}
        }
        try {
            await client.updateRequest(requestId, { status });
            const labels = {
                OPEN: 'Ouverte',
                PAUSED: 'En pause',
                CLOSED: 'Fermée',
                IN_PROGRESS: 'En cours',
                COMPLETED: 'Terminée'
            };
            const label = labels[status] || status;
            if (window.NotificationService) window.NotificationService.showToast('success', `Annonce ${label.toLowerCase()}.`);
            window.LYANN_EXPLORER_REPOSITORY?.invalidate?.();
            if (typeof window.LYANN_EXPLORER?.refresh === 'function') window.LYANN_EXPLORER.refresh();
        } catch (err) {
            if (window.NotificationService) window.NotificationService.showToast('warning', err.message || 'Le statut n’a pas pu être modifié.');
            else if (window.lyannAlert) window.lyannAlert(err.message || 'Le statut n’a pas pu être modifié.');
        }
    };

    window.lyannFillProfileAnnonces = async function(userId) {
        const box = document.getElementById('lyannProfileAnnonces');
        if (!box || !userId) return;
        const client = window.LYANN_API_CLIENT || window.apiClient;
        if (!client || !client.supabase) return;
        const isSelf = box.dataset.self === '1';
        const avatar = box.dataset.avatar && /^https?:\/\//i.test(box.dataset.avatar) ? box.dataset.avatar : 'default-avatar.svg';
        let rows = [];
        try {
            const { data, error } = await client.supabase.from('requests')
                .select('id,title,description,category,taxonomy_id,taxonomy_node_code,status,visibility,target_user_id,created_at,city,location,safety_status,classification_status,public_moderation_status')
                .eq('requester_id', userId)
                .order('created_at', { ascending: false })
                .limit(20);
            if (error) return;
            rows = (data || []).filter((row) => {
                if (!row || !row.id) return false;
                if (row.visibility && row.visibility !== 'PUBLIC') return false;
                if (row.status && String(row.status).toUpperCase() !== 'OPEN') return false;
                if (row.safety_status && row.safety_status !== 'SAFE') return false;
                if (row.target_user_id) return false;
                if (row.classification_status && !['CLASSIFIED', 'UNCLASSIFIED'].includes(row.classification_status)) return false;
                if (row.public_moderation_status != null && row.public_moderation_status !== 'approved') return false;
                return true;
            });
        } catch (_) { return; }
        const esc = window.escapeHtmlAttr || ((value) => String(value ?? ''));
        const tax = window.LYANN_MARKETPLACE_TAXONOMY;
        let index = window.LYANN_TAXONOMY_INDEX || null;
        if (tax && typeof tax.load === 'function' && !index) {
            try { index = await tax.load(client.supabase); } catch (_) { index = null; }
        }
        const families = window.LYANN_MAP_CATEGORY_FAMILIES;
        const categoryOf = (row) => {
            const precise = tax && typeof tax.categoryLabel === 'function' ? tax.categoryLabel(row, { index, leaves: [] }) : '';
            const raw = String(row.category || '').trim();
            if (precise) return precise;
            if (raw && !/^g[ée]n[ée]ral$/i.test(raw)) return raw;
            const id = families && typeof families.familyForRow === 'function' ? families.familyForRow(row, []) : '';
            const meta = families && id ? families.familyMeta(id) : null;
            return meta && meta.label ? meta.label : '';
        };
        if (!rows.length) {
            box.innerHTML = '<p class="lyann-zero-data">Aucune annonce en cours.</p>';
            return;
        }
        box.innerHTML = rows.map((row) => {
            const title = String(row.title || '').replace(/\s+/g, ' ').trim();
            const desc = String(row.description || '').replace(/\s+/g, ' ').trim();
            const place = row.city || row.location || 'Lieu non précisé';
            const category = categoryOf(row);
            return `<article class="explorer-card explorer-annonce explorer-annonce-compact"><div class="explorer-annonce-media"><img class="explorer-annonce-photo" src="${esc(avatar)}" alt="" onerror="this.onerror=null;this.src='default-avatar.svg'"></div><div class="explorer-annonce-main">${category ? `<span class="explorer-annonce-taxonomy" title="${esc(category)}">${esc(category)}</span>` : ''}<h3 class="explorer-annonce-title">${esc(title)}</h3><p class="explorer-annonce-excerpt">${esc(desc)}</p><p class="explorer-annonce-place">${esc(place)}</p></div><div class="explorer-card-actions explorer-annonce-actions"><button type="button" class="btn btn-primary" data-profile-request="${esc(row.id)}">Voir l'annonce</button>${isSelf ? `<button type="button" class="btn btn-outline" data-profile-delete="${esc(row.id)}">Supprimer</button>` : ''}</div></article>`;
        }).join('');
        markClippedProfileCategories(box);
    };

    function markClippedProfileCategories(box) {
        const mark = () => box.querySelectorAll('.explorer-annonce-taxonomy').forEach((pill) => {
            pill.classList.toggle('is-clipped', pill.scrollWidth > pill.clientWidth + 1);
        });
        requestAnimationFrame(mark);
        if (!box.dataset.clipWatch && typeof ResizeObserver === 'function') {
            box.dataset.clipWatch = '1';
            new ResizeObserver(() => requestAnimationFrame(mark)).observe(box);
        }
    }

    window.deleteMyAnnouncement = async function(requestId) {
        if (!requestId) return;
        const confirmed = window.lyannConfirm
            ? await window.lyannConfirm('Vous êtes sûr de vouloir supprimer votre lyann ?')
            : window.confirm('Vous êtes sûr de vouloir supprimer votre lyann ?');
        if (!confirmed) return;
        const client = window.LYANN_API_CLIENT || window.apiClient;
        if (client && typeof client.requestHasEngagedMoney === 'function') {
            try {
                const engaged = await client.requestHasEngagedMoney(requestId);
                if (engaged) {
                    const message = 'Impossible de supprimer une annonce avec un paiement sécurisé. Ouvrez le dossier pour annuler.';
                    if (window.NotificationService) window.NotificationService.showToast('warning', message);
                    else if (window.lyannAlert) window.lyannAlert(message);
                    return;
                }
            } catch (_) {}
        }
        if (!client || typeof client.deleteRequest !== 'function') {
            if (window.NotificationService) window.NotificationService.showToast('warning', "Impossible de supprimer l'annonce pour le moment.");
            return;
        }
        try {
            await client.deleteRequest(requestId);
            if (window.NotificationService) window.NotificationService.showToast('success', 'Annonce supprimée.');
            if (typeof window.closeLyannDetailSurface === 'function') window.closeLyannDetailSurface('deleted');
            const session = window.LYANN_AUTH_STATE?.getSnapshot?.();
            const userId = session?.userId || window.CURRENT_USER_ID;
            if (userId && document.getElementById('monActiviteContainer')) {
                await window.switchActivityTab('requests', userId);
            }
            if (typeof window.loadExplorerResults === 'function') window.loadExplorerResults();
            const profileBox = document.getElementById('lyannProfileAnnonces');
            if (profileBox && profileBox.dataset.userId && typeof window.lyannFillProfileAnnonces === 'function') {
                window.lyannFillProfileAnnonces(profileBox.dataset.userId);
            }
        } catch (err) {
            if (window.NotificationService) window.NotificationService.showToast('warning', err.message || "La suppression n'a pas abouti.");
            else if (window.lyannAlert) window.lyannAlert(err.message || "La suppression n'a pas abouti.");
        }
    };

    window.openMissionFromActivity = async function(missionId, contactId, requestId, invitationId) {
        if (typeof window.closeUserAccountModal === 'function') window.closeUserAccountModal();
        const messaging = window.LYANN_MESSAGING;
        if (messaging && typeof messaging.openConversation === 'function' && contactId) {
            await messaging.openConversation({
                contactId: contactId,
                requestId: requestId || null,
                invitationId: invitationId || null,
                missionId: missionId || null,
                consult: true
            });
            if (typeof window.openMissionDossier === 'function' && requestId) {
                window.openMissionDossier({ requestId, invitationId, missionId });
            }
            return;
        }
        if (window.LYANN_ROUTER && requestId) window.LYANN_ROUTER.go('mission', { requestId });
    };

    window.applyMyMissionsSearch = function(value, userId) {
        window.__lyannMissionQuery = String(value || '');
        window.paintMyMissionsList(userId);
    };

    window.applyMyMissionsBucket = function(bucket, userId) {
        window.__lyannMissionBucket = bucket || 'open';
        window.paintMyMissionsList(userId);
    };

    window.paintMyMissionsList = function(userId) {
        const list = document.getElementById('myMissionsResults');
        if (!list) return 0;
        const dossierApi = window.LYANN_MISSION_DOSSIER;
        const source = (dossierApi && typeof dossierApi.uniqueDossiers === 'function')
            ? dossierApi.uniqueDossiers(window.__lyannMyDossiers || [])
            : (window.__lyannMyDossiers || []);
        window.__lyannMyDossiers = source;
        const query = window.__lyannMissionQuery || '';
        const filter = window.__lyannMissionBucket || 'open';
        const action = window.__lyannMissionAction || '';
        const filtered = (dossierApi && typeof dossierApi.filterDossiers === 'function')
            ? dossierApi.filterDossiers(source, { query, bucket: filter, action: action })
            : source.filter((row) => {
                const hay = [row.title, row.statusLabel, row.roleLabel, row.nextAction].join(' ').toLowerCase();
                if (query && hay.indexOf(String(query).toLowerCase()) === -1) return false;
                return true;
            });
        document.querySelectorAll('[data-mission-bucket-filter]').forEach((chip) => {
            chip.classList.toggle('active', chip.getAttribute('data-mission-bucket-filter') === filter);
        });
        const search = document.getElementById('myMissionsSearch');
        if (search && search.value !== query) search.value = query;
        list.replaceChildren();
        if (action) {
            const labels = {
                quote_reply: 'devis à traiter',
                payment_due: 'paiements à sécuriser',
                client_validation: 'prestations à valider',
                declare_done: 'prestations à déclarer terminées',
                payout_setup: 'comptes de versement à terminer',
                payment_wait: 'paiements en attente'
            };
            const note = document.createElement('div');
            note.setAttribute('data-mission-action-filter', action);
            note.style.cssText = 'padding:12px 14px;margin:0 0 8px;background:#FAF7F2;border:1px solid #E4DDD2;border-radius:14px;';
            const line = document.createElement('p');
            line.style.cssText = 'margin:0 0 8px;font-size:0.88rem;color:#3F5C49;';
            line.textContent = filtered.length + ' mission' + (filtered.length > 1 ? 's' : '') + ' · ' + (labels[action] || 'cette action');
            const clear = document.createElement('button');
            clear.type = 'button';
            clear.className = 'btn btn-outline btn-sm';
            clear.textContent = 'Voir toutes les missions';
            clear.addEventListener('click', () => {
                window.__lyannMissionAction = '';
                window.paintMyMissionsList(userId);
            });
            note.appendChild(line);
            note.appendChild(clear);
            list.appendChild(note);
        }
        if (!filtered.length) {
            const empty = document.createElement('p');
            empty.className = 'finance-muted';
            empty.id = 'myMissionsEmpty';
            empty.setAttribute('data-missions-empty', '1');
            empty.style.padding = '16px';
            empty.textContent = String(query).trim()
                ? 'Aucune mission ne correspond à cette recherche.'
                : 'Aucune mission dans ce filtre.';
            list.appendChild(empty);
            return 0;
        }
        filtered.forEach((row, index) => {
            if (index) {
                const divider = document.createElement('div');
                divider.className = 'account-divider';
                list.appendChild(divider);
            }
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'account-v3-row account-touch-row';
            btn.setAttribute('data-mission-request', row.requestId || '');
            btn.setAttribute('data-mission-invitation', row.invitationId || '');
            btn.setAttribute('data-mission-title', row.title || '');
            btn.setAttribute('data-mission-bucket', (dossierApi && dossierApi.dossierBucket) ? dossierApi.dossierBucket(row) : '');
            btn.style.cssText = 'width:100%;text-align:left;background:transparent;border:0;cursor:pointer;';
            btn.addEventListener('click', () => {
                window.openMissionFromActivity(row.missionId || '', row.otherId || '', row.requestId || '', row.invitationId || '');
            });
            const icon = document.createElement('div');
            icon.className = 'row-icon';
            icon.innerHTML = '<i class="ph ph-folder"></i>';
            const content = document.createElement('div');
            content.className = 'row-content';
            content.style.cssText = 'flex:1; min-width:0;';
            const title = document.createElement('strong');
            title.className = 'row-title';
            title.style.cssText = 'display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;';
            title.textContent = row.title || 'Mission';
            const sub = document.createElement('span');
            sub.className = 'row-subtitle';
            sub.textContent = [row.roleLabel, row.statusLabel, row.nextAction || 'Ouvrir le dossier'].filter(Boolean).join(' · ');
            content.appendChild(title);
            content.appendChild(sub);
            const pill = document.createElement('span');
            pill.className = 'pill ' + (row.statusCode === 'done' ? 'pill-green' : 'pill-red');
            pill.style.flexShrink = '0';
            pill.textContent = row.statusLabel || '';
            btn.appendChild(icon);
            btn.appendChild(content);
            btn.appendChild(pill);
            list.appendChild(btn);
        });
        return filtered.length;
    };

    window.switchActivityTab = async function(tabName, userId) {
        const container = document.getElementById('monActiviteContainer');
        if (!container) return;
        const html = await window.renderMonActiviteSubView(userId, tabName);
        container.outerHTML = html;
        if (tabName === 'missions') window.paintMyMissionsList(userId);
    };

    window.renderBlockedAccounts = async function() {
        const host = document.getElementById('blockedAccountsList');
        if (!host) return;
        host.textContent = 'Chargement…';
        try {
            if (!window.LYANN_SAFETY_REPOSITORY || typeof window.LYANN_SAFETY_REPOSITORY.listBlockedProfiles !== 'function') {
                host.textContent = 'La liste des comptes bloqués est indisponible.';
                return;
            }
            const rows = await window.LYANN_SAFETY_REPOSITORY.listBlockedProfiles();
            host.replaceChildren();
            if (!rows.length) {
                const empty = document.createElement('p');
                empty.style.cssText = 'margin:8px 0 0; font-size:0.85rem; color:var(--text-muted);';
                empty.textContent = 'Aucun compte bloqué.';
                host.appendChild(empty);
                return;
            }
            rows.forEach((profile) => {
                const line = document.createElement('div');
                line.style.cssText = 'display:flex; align-items:center; justify-content:space-between; gap:8px; margin-top:8px;';
                const name = document.createElement('span');
                name.style.cssText = 'font-size:0.9rem; font-weight:700;';
                name.textContent = window.formatPublicName ? window.formatPublicName(profile, null, 'Membre LYANN') : 'Membre LYANN';
                const button = document.createElement('button');
                button.type = 'button';
                button.className = 'btn btn-outline btn-sm';
                button.style.minHeight = '40px';
                button.textContent = 'Débloquer';
                button.addEventListener('click', async () => {
                    const label = name.textContent || 'ce membre';
                    const ok = window.lyannConfirm ? await window.lyannConfirm(`Débloquer ${label} ? Vous pourrez à nouveau vous écrire.`) : true;
                    if (!ok || typeof window.unblockUser !== 'function') return;
                    button.disabled = true;
                    const done = await window.unblockUser(profile.id);
                    if (!done) {
                        button.disabled = false;
                        return;
                    }
                    window.renderBlockedAccounts();
                });
                line.append(name, button);
                host.appendChild(line);
            });
        } catch (err) {
            console.warn('[SAFETY] blocked list failed', err);
            host.textContent = 'Les comptes bloqués n’ont pas pu être chargés.';
        }
    };

    function ensureFinancePolicy() {
        if (window.LYANN_FINANCE_POLICY_UI && typeof window.LYANN_FINANCE_POLICY_UI.ledgerLines === 'function') {
            return Promise.resolve();
        }
        const load = (src) => new Promise((resolve) => {
            const script = document.createElement('script');
            script.src = src;
            script.onload = () => resolve();
            script.onerror = () => resolve();
            document.head.appendChild(script);
        });
        // La politique tarifaire se charge avant l'affichage financier qui s'appuie sur elle.
        return (window.LYANN_FEE_POLICY ? Promise.resolve() : load('fee-policy.js')).then(() => load('finance-policy-ui.js'));
    }

    function eurosFromCents(value) {
        const n = Number(value);
        if (!Number.isFinite(n)) return 'Montant indisponible';
        return (n / 100).toFixed(2).replace('.', ',') + ' €';
    }

    // Les panneaux de la pile Finances apparaissent ensemble (au plus tard après 2,5 s) : la page ne saute pas à chaque réponse.
    window.mountUnifiedFinance = async function () {
        const hosts = document.querySelectorAll('[data-unified-finance], #lyannUnifiedFinanceHub');
        if (!hosts.length) return;
        const stacks = document.querySelectorAll('.lyann-finance-stack[aria-busy]');
        const reveal = () => stacks.forEach((stack) => stack.removeAttribute('aria-busy'));
        const safety = setTimeout(reveal, 2500);
        try {
            await paintFinancePanels(hosts);
        } finally {
            clearTimeout(safety);
            reveal();
        }
    };

    async function paintFinancePanels(hosts) {
        hosts.forEach((host) => { host.textContent = 'Chargement de vos mouvements…'; });
        await ensureFinancePolicy();
        const policy = window.LYANN_FINANCE_POLICY_UI;
        const userId = window.CURRENT_USER_ID || window.LYANN_AUTH_STATE?.getSnapshot?.()?.userId;
        const client = window.LYANN_API_CLIENT && window.LYANN_API_CLIENT.supabase;
        if (!policy || !userId || !client) {
            hosts.forEach((host) => { host.textContent = 'Connectez-vous pour voir vos gains et vos dépenses.'; });
            return;
        }
        const columns = 'id, created_at, requester_id, provider_id, payment_status, transfer_status, stripe_transfer_id, service_amount_cents, customer_fee_cents, customer_total_cents, provider_fee_cents, provider_net_cents';
        const ledgerColumns = columns + ', amount_refunded_cents, customer_fee_refunded_cents, service_refunded_cents, provider_fee_reversed_cents, provider_net_reversed_cents';
        let result = await client.from('payments').select(ledgerColumns).or('requester_id.eq.' + userId + ',provider_id.eq.' + userId).order('created_at', { ascending: false });
        if (result.error) {
            result = await client.from('payments').select(columns).or('requester_id.eq.' + userId + ',provider_id.eq.' + userId).order('created_at', { ascending: false });
        }
        const data = result.data;
        const error = result.error;
        if (error) {
            hosts.forEach((host) => { host.textContent = 'Vos mouvements n’ont pas pu être chargés.'; });
            return;
        }
        const lines = policy.ledgerLines(userId, data || []);
        hosts.forEach((host) => paintUnifiedFinance(host, lines, host.dataset.filter || 'all'));
        const cancellation = new Promise((resolve) => {
            if (window.LYANN_CANCELLATION_SIMULATION) {
                resolve(window.LYANN_CANCELLATION_SIMULATION.paint(client));
                return;
            }
            const script = document.createElement('script');
            script.src = 'cancellation-simulation.js';
            script.onload = () => resolve(window.LYANN_CANCELLATION_SIMULATION ? window.LYANN_CANCELLATION_SIMULATION.paint(client) : null);
            script.onerror = () => resolve(null);
            document.head.appendChild(script);
        });
        await Promise.allSettled([paintFeeDocuments(userId, client), paintDac7Panel(client), cancellation]);
    }

    function financeLineDetail(line) {
        if (line.detail) return line.detail;
        if (line.kind === 'expense') {
            const parts = [];
            if (line.serviceCents != null) parts.push('prestation ' + eurosFromCents(line.serviceCents));
            if (line.customerFeeCents != null) parts.push('frais payés ' + eurosFromCents(line.customerFeeCents));
            return parts.join(' · ') || 'Dépense';
        }
        const parts = [];
        if (line.serviceCents != null) parts.push('brut ' + eurosFromCents(line.serviceCents));
        if (line.providerFeeCents != null) parts.push('commission ' + eurosFromCents(line.providerFeeCents));
        if (line.netCents != null) parts.push('net ' + eurosFromCents(line.netCents));
        return parts.join(' · ') || 'Gain';
    }

    function paintUnifiedFinance(host, lines, filter) {
        const shown = lines.filter((line) => filter === 'all' || (filter === 'gains' ? line.kind === 'gain' : line.kind === 'expense'));
        const gainWaiting = lines.filter((line) => line.kind === 'gain' && line.cents != null && /À recevoir/.test(line.label)).reduce((sum, line) => sum + line.cents, 0);
        const spent = lines.filter((line) => line.kind === 'expense' && line.cents != null && line.label === 'Paiement sécurisé').reduce((sum, line) => sum + line.cents, 0);
        const refunded = lines.reduce((sum, line) => {
            if (line.kind === 'gain') return sum;
            if (line.refundedCents != null) return sum + line.refundedCents;
            if (line.label === 'Remboursé' && line.cents != null) return sum + line.cents;
            return sum;
        }, 0);
        const filters = [
            ['all', 'Tout'],
            ['gains', 'Gains'],
            ['expenses', 'Dépenses']
        ].map(([id, label]) => '<button type="button" data-finance-filter="' + id + '" class="lyann-finance-filter" aria-pressed="' + (filter === id ? 'true' : 'false') + '">' + label + '</button>').join('');
        const rows = shown.length
            ? shown.map((line) => {
                const titled = line.label === 'Remboursé' || line.label === 'Mission clôturée partiellement' || line.label === 'Règlement partiel terminé';
                const title = titled ? line.label : (line.kind === 'gain' ? 'Gain' : 'Dépense');
                return '<article class="lyann-finance-line"><strong>' + title + '</strong> · <span class="lyann-finance-amount">' + eurosFromCents(line.cents) + '</span><p class="lyann-finance-muted">' + financeLineDetail(line) + '</p><p class="lyann-finance-muted">' + line.label + '</p></article>';
            }).join('')
            : '<p class="lyann-finance-muted">' + (lines.length ? (filter === 'gains' ? 'Pas encore de gain.' : 'Pas encore de dépense.') : 'Pas encore de mouvement. Une mission payée ou réalisée apparaîtra ici, sans mélange des gains et des dépenses.') + '</p>';
        const gainCents = lines.filter((line) => line.kind === 'gain' && line.cents != null).reduce((sum, line) => sum + line.cents, 0);
        const expenseCents = lines.filter((line) => line.kind === 'expense' && line.cents != null && line.label !== 'Remboursé').reduce((sum, line) => sum + line.cents, 0);
        document.querySelectorAll('[data-finance-kpis]').forEach((kpi) => {
            kpi.innerHTML = '<article><h3>Mes gains</h3><strong>' + eurosFromCents(gainCents) + '</strong><p>'
                + (gainCents ? 'À recevoir : ' + eurosFromCents(gainWaiting) : 'Aucune mission rémunérée') + '</p></article>'
                + '<article><h3>Mes dépenses</h3><strong>' + eurosFromCents(expenseCents) + '</strong><p>'
                + (refunded ? 'Remboursé : ' + eurosFromCents(refunded) : 'Missions que vous avez financées') + '</p></article>';
        });
        host.innerHTML = '<div class="lyann-finance-filters">' + filters + '</div>'
            + '<p class="lyann-finance-totals">À recevoir : <strong>' + eurosFromCents(gainWaiting) + '</strong>. Dépenses sécurisées : <strong>' + eurosFromCents(spent) + '</strong>. Remboursé : <strong>' + eurosFromCents(refunded) + '</strong>.</p>'
            + rows;
        host.dataset.filter = filter;
        host.querySelectorAll('[data-finance-filter]').forEach((button) => {
            button.addEventListener('click', () => paintUnifiedFinance(host, lines, button.getAttribute('data-finance-filter')));
        });
    }

    function feeDocumentTitle(kind) {
        if (kind === 'customer_fee') return 'Facture des frais LYANN';
        if (kind === 'provider_commission') return 'Facture de commission LYANN';
        if (kind === 'credit_customer_fee') return 'Avoir sur les frais LYANN';
        if (kind === 'credit_provider_commission') return 'Avoir sur la commission LYANN';
        return 'Document LYANN';
    }

    async function paintFeeDocuments(userId, client) {
        const hosts = document.querySelectorAll('[data-fee-documents]');
        if (!hosts.length) return;
        hosts.forEach((host) => { host.textContent = 'Préparation des documents…'; });
        if (!window.LYANN_FEE_DOCUMENT_PDF) {
            await new Promise((resolve) => {
                const script = document.createElement('script');
                script.src = 'fee-document-pdf.js';
                script.onload = () => resolve();
                script.onerror = () => resolve();
                document.head.appendChild(script);
            });
        }
        const synced = await client.rpc('lyann_sync_my_fee_documents');
        if (synced.error) {
            hosts.forEach((host) => { host.textContent = 'Les documents n’ont pas pu être préparés.'; });
            return;
        }
        const listed = await client.from('lyann_fee_documents')
            .select('id,number,kind,amount_cents,fee_policy_version,stripe_mode,accounting_value,vat_rate_ppm,vat_cents,territory,label,issuer,notice')
            .eq('billed_user_id', userId)
            .order('number', { ascending: true });
        if (listed.error) {
            hosts.forEach((host) => { host.textContent = 'Les documents n’ont pas pu être affichés.'; });
            return;
        }
        const rows = listed.data || [];
        hosts.forEach((host) => {
            const intro = '<h4 class="account-section-heading">DOCUMENTS LYANN</h4><p>Frais et commissions des paiements de test. Ces PDF n’ont pas de valeur comptable.</p>';
            const body = rows.length
                ? rows.map((row) => '<article><div><strong>' + feeDocumentTitle(row.kind) + '</strong><p class="lyann-finance-muted">' + window.escapeHtmlAttr(row.number) + ' · ' + eurosFromCents(row.amount_cents) + ' · ' + window.escapeHtmlAttr(row.fee_policy_version) + '</p></div><button type="button" class="btn btn-outline" data-fee-pdf="' + window.escapeHtmlAttr(row.id) + '">Télécharger</button></article>').join('')
                : '<p class="lyann-finance-muted">Aucun document. Une mission payée en test fera apparaître ici la facture des frais ou de la commission.</p>';
            host.innerHTML = intro + body;
            host.querySelectorAll('[data-fee-pdf]').forEach((button) => {
                button.addEventListener('click', () => {
                    const row = rows.find((item) => item.id === button.getAttribute('data-fee-pdf'));
                    if (!row || !window.LYANN_FEE_DOCUMENT_PDF) return;
                    window.LYANN_FEE_DOCUMENT_PDF.downloadFeeDocument(row);
                });
            });
        });
    }

    async function paintDac7Panel(client) {
        const hosts = document.querySelectorAll('[data-dac7-panel]');
        if (!hosts.length || !client) return;
        hosts.forEach((host) => { host.textContent = 'Préparation du relevé…'; });
        if (!window.LYANN_DAC7_STATEMENT_PDF) {
            await new Promise((resolve) => {
                const script = document.createElement('script');
                script.src = 'dac7-statement-pdf.js';
                script.onload = () => resolve();
                script.onerror = () => resolve();
                document.head.appendChild(script);
            });
        }
        const profile = await client.rpc('lyann_read_my_dac7_profile');
        if (profile.error) {
            hosts.forEach((host) => { host.textContent = 'Le relevé fiscal n’a pas pu être préparé.'; });
            return;
        }
        const info = profile.data || {};
        const missing = Array.isArray(info.missing) ? info.missing : [];
        const year = new Date().getFullYear();
        const field = (key, label, type) => missing.includes(key)
            ? '<label>' + label + '<input name="' + key + '" type="' + type + '" autocomplete="off"></label>'
            : '';
        hosts.forEach((host) => {
            const known = [
                info.known_name ? 'Nom déjà connu : ' + info.known_name + '.' : '',
                info.known_siret ? 'SIRET déjà enregistré, rien à ressaisir.' : '',
                info.connect_present ? 'Le compte de versement reste chez Stripe.' : '',
                info.tax_id_present && info.tax_id_last2 ? 'Numéro fiscal enregistré, se terminant par ' + info.tax_id_last2 + '.' : ''
            ].filter(Boolean).map((line) => '<p>' + window.escapeHtmlAttr(line) + '</p>').join('');
            host.innerHTML = '<h4 class="account-section-heading">RELEVÉ FISCAL</h4>'
                + '<p>Ces informations restent privées. Aucune déclaration n’est envoyée à l’administration.</p>'
                + known
                + '<form>'
                + field('birth_date', 'Date de naissance', 'date')
                + field('tax_id', 'Numéro fiscal', 'text')
                + (missing.includes('tax_id') ? field('birth_city', 'Ville de naissance, si tu n’as pas de numéro fiscal', 'text') : '')
                + field('street', 'Adresse', 'text')
                + field('postal_code', 'Code postal', 'text')
                + (missing.includes('legal_identity') ? '<p>Renseigne d’abord tes informations légales dans Mon activité professionnelle.</p>' : '')
                + (missing.length && !missing.includes('legal_identity') || missing.some((item) => item !== 'legal_identity') ? '<button type="submit" class="btn btn-primary">Enregistrer</button>' : '')
                + '</form>'
                + '<button type="button" class="btn btn-outline" data-dac7-pdf>Télécharger mon relevé ' + year + '</button>';
            const form = host.querySelector('form');
            if (form) {
                form.addEventListener('submit', async (event) => {
                    event.preventDefault();
                    const button = form.querySelector('button');
                    if (button) button.disabled = true;
                    const value = (name) => { const input = form.elements[name]; return input ? input.value.trim() : null; };
                    const saved = await client.rpc('lyann_save_my_dac7_profile', {
                        p_birth_date: value('birth_date') || null,
                        p_birth_city: value('birth_city') || null,
                        p_street: value('street') || null,
                        p_postal_code: value('postal_code') || null,
                        p_tax_id: value('tax_id') || null
                    });
                    if (button) button.disabled = false;
                    if (saved.error) {
                        if (window.lyannAlert) window.lyannAlert('Les informations n’ont pas pu être enregistrées.');
                        return;
                    }
                    paintDac7Panel(client);
                });
            }
            const download = host.querySelector('[data-dac7-pdf]');
            if (download) {
                download.addEventListener('click', async () => {
                    download.disabled = true;
                    const statement = await client.rpc('lyann_my_activity_statement', { p_year: year });
                    download.disabled = false;
                    if (statement.error || !window.LYANN_DAC7_STATEMENT_PDF) {
                        if (window.lyannAlert) window.lyannAlert('Le relevé n’a pas pu être préparé.');
                        return;
                    }
                    window.LYANN_DAC7_STATEMENT_PDF.downloadStatement(statement.data);
                });
            }
        });
    }

    document.addEventListener('DOMContentLoaded', () => {
        if (document.querySelector('[data-unified-finance]')) window.mountUnifiedFinance();
    });

    window.openAccountModalSubView = async function(subViewName = 'account') {
        const session = await window.requireAuthSession(`Mon compte (${subViewName})`);
        if (!session || !session.user) return;

        const modal = document.getElementById('userAccountModal');
        if (!modal) return;

        if (typeof window.closeLyannHamburgerDrawer === 'function') window.closeLyannHamburgerDrawer();
        if (modal.parentElement !== document.body) document.body.appendChild(modal);
        modal.style.zIndex = '2147483030';

        let modalCard = modal.querySelector('.modal-card');
        if (!modalCard) modalCard = modal;

        const currentUserId = session.user.id;
        let userProf = window.LYANN_CURRENT_USER || null;

        if ((!userProf || userProf.legal_status === undefined) && currentUserId && window.LYANN_API_CLIENT && typeof window.LYANN_API_CLIENT.getUserProfile === 'function') {
            try {
                const fresh = await window.LYANN_API_CLIENT.getUserProfile(currentUserId, { withLegalStatus: true });
                if (fresh) userProf = { ...(userProf || {}), ...fresh };
            } catch(e) {}
        }

        const displayName = window.formatPublicName(userProf, null, 'Membre LYANN');
        const safeDisplayName = window.escapeHtmlAttr(displayName);
        const userEmail = window.escapeHtmlAttr(userProf?.email || session.user.email || (window.LYANN_CURRENT_USER ? window.LYANN_CURRENT_USER.email : ''));
        const userPhone = window.escapeHtmlAttr(userProf?.phone || '');
        const avatarSrc = window.escapeHtmlAttr(window.resolveLyannAvatarSrc(userProf?.avatar_url));
        const rawTerritory = String(userProf?.territory || '').trim();
        const foldedTerritory = rawTerritory.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
        const territoryLabel = [['guadeloupe', 'Guadeloupe'], ['martinique', 'Martinique'], ['guyane', 'Guyane'], ['reunion', 'La Réunion'], ['mayotte', 'Mayotte'], ['saint-martin', 'Saint-Martin']]
            .find(([key]) => foldedTerritory.includes(key))?.[1] || rawTerritory;
        const userTerritory = window.escapeHtmlAttr(territoryLabel || userProf?.city || 'Guadeloupe (971)');

        let titleText = 'Mon compte';
        let subtitleText = 'Gérez votre profil, votre sécurité et vos préférences.';
        let subViewContent = '';

        if (subViewName === 'activity') {
            titleText = 'Mon activité';
            subtitleText = "Vos demandes d'entraide, prestations et échanges.";
            subViewContent = await window.renderMonActiviteSubView(currentUserId, 'requests');
        } else if (subViewName === 'favorites') {
            titleText = 'Favoris';
            subtitleText = 'Vos Lyanneurs et contenus enregistrés.';
            subViewContent = `
                <div class="account-desktop-sections">
                    <section class="account-desktop-section">
                        <div style="display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px; margin-bottom: 16px;">
                            <h4 class="account-section-heading" style="margin: 0;">
                                MES FAVORIS <span id="favCountBadge" style="font-size:0.85rem; font-weight:600; color:#64748B;">(0)</span>
                            </h4>
                            <div class="fav-filter-tabs" style="display: flex; gap: 6px; font-size: 0.8rem; overflow-x: auto; padding-bottom: 4px;">
                                <button type="button" class="fav-tab-btn active" data-fav-filter="ALL" style="padding: 4px 12px; border-radius: 20px; border: 1px solid #CBD5E1; background: #1E293B; color: #FFF; font-weight: 600; cursor: pointer;">Tout</button>
                                <button type="button" class="fav-tab-btn" data-fav-filter="PROFILE" style="padding: 4px 12px; border-radius: 20px; border: 1px solid #CBD5E1; background: #FFF; color: #475569; font-weight: 600; cursor: pointer;">Lyanneurs</button>
                                <button type="button" class="fav-tab-btn" data-fav-filter="REQUEST" style="padding: 4px 12px; border-radius: 20px; border: 1px solid #CBD5E1; background: #FFF; color: #475569; font-weight: 600; cursor: pointer;">Lyanns</button>
                                <button type="button" class="fav-tab-btn" data-fav-filter="BOKANTAJ_POST" data-bokantaj-entry style="padding: 4px 12px; border-radius: 20px; border: 1px solid #CBD5E1; background: #FFF; color: #475569; font-weight: 600; cursor: pointer;">Publications</button>
                            </div>
                        </div>
                        <div id="favSubViewContainer" class="account-v3-desktop-grid" style="display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 12px;">
                            <div style="grid-column: 1 / -1; text-align: center; padding: 24px; color: #64748B;">Chargement de vos favoris...</div>
                        </div>
                    </section>
                </div>
            `;
            setTimeout(() => {
                if (typeof window.loadAccountFavoritesSubView === 'function') {
                    window.loadAccountFavoritesSubView('ALL');
                }
            }, 50);
        } else if (subViewName === 'finances') {
            titleText = 'Finances';
            subtitleText = 'Configurez votre compte de versement, puis suivez vos gains et vos dépenses.';
            subViewContent = `
                <div class="account-desktop-sections lyann-finance-page">
                    <section class="lyann-payout-hero" id="payoutAccountRow">
                        <div class="lyann-payout-hero-copy">
                            <strong class="row-title" id="payoutAccountTitle">Recevez vos gains</strong>
                            <p id="payoutAccountState">Vérification…</p>
                        </div>
                        <button type="button" class="btn btn-primary" id="payoutAccountAction" hidden>Configurer mon compte de versement</button>
                        <span id="payoutAccountReady" hidden><i class="ph-fill ph-check-circle" aria-hidden="true"></i></span>
                    </section>
                    <div class="lyann-finance-kpis" data-finance-kpis></div>
                    <section class="account-desktop-section">
                        <h4 class="account-section-heading">Historique des missions et transactions</h4>
                        <div class="lyann-finance-stack" aria-busy="true">
                            <div class="lyann-unified-finance" data-unified-finance></div>
                        </div>
                        <div class="account-group-box" style="margin-top:12px;">
                            <button type="button" class="account-touch-row" style="width:100%;text-align:left;background:transparent;border:0;cursor:pointer;" onclick="window.openAccountModalSubView('activity').then(() => window.switchActivityTab('missions', window.CURRENT_USER_ID || window.LYANN_AUTH_STATE?.getSnapshot?.()?.userId));">
                                <div class="row-icon"><i class="ph ph-briefcase"></i></div>
                                <div class="row-content">
                                    <strong class="row-title">Mes missions</strong>
                                    <span class="row-subtitle">Retrouver le paiement, le remboursement et le litige dans la conversation</span>
                                </div>
                                <i class="ph ph-caret-right row-chevron"></i>
                            </button>
                        </div>
                    </section>
                    <section class="account-desktop-section lyann-finance-later">
                        <h4 class="account-section-heading">Versements et documents</h4>
                        <div class="lyann-fee-documents" data-fee-documents></div>
                        <div class="lyann-dac7-panel" data-dac7-panel></div>
                        <div class="lyann-cancellation-simulation" data-cancellation-simulation></div>
                        <p class="lyann-finance-note">Les gains et les dépenses restent séparés. Ils ne forment pas un solde disponible.</p>
                        <div class="account-group-box">
                            <div class="account-touch-row" onclick="window.location.href='pricing.html'">
                                <div class="row-icon"><i class="ph ph-sparkle"></i></div>
                                <div class="row-content">
                                    <strong class="row-title">Abonnement LYANN</strong>
                                    <span class="row-subtitle">Gestion de votre formule</span>
                                </div>
                                <i class="ph ph-caret-right row-chevron"></i>
                            </div>
                        </div>
                    </section>
                    <div data-lyann-assist></div>
                </div>
            `;
        } else if (subViewName === 'help') {
            titleText = 'Aide & LYANN';
            subtitleText = 'Guides, support et informations LYANN.';
            subViewContent = `
                <div class="account-desktop-sections">
                    <section class="account-desktop-section">
                        <h4 class="account-section-heading">CENTRE D'AIDE</h4>
                        <div class="account-group-box">
                            <div class="account-touch-row" onclick="window.location.href='how-it-works.html'">
                                <div class="row-icon"><i class="ph ph-book-open"></i></div>
                                <div class="row-content">
                                    <strong class="row-title">Comment ça marche</strong>
                                    <span class="row-subtitle">Guide d'utilisation et règles de la communauté</span>
                                </div>
                                <i class="ph ph-caret-right row-chevron"></i>
                            </div>
                            <div class="account-divider"></div>
                            <div data-lyann-assist></div>
                            <div class="account-touch-row" data-lyann-route="support" style="cursor:pointer;">
                                <div class="row-icon"><i class="ph ph-headset"></i></div>
                                <div class="row-content">
                                    <strong class="row-title">Support LYANN</strong>
                                    <span class="row-subtitle">Ouvrir un dossier et suivre les réponses de l’équipe</span>
                                </div>
                                <i class="ph ph-caret-right row-chevron"></i>
                            </div>
                            <div class="account-divider"></div>
                            <div class="account-touch-row" onclick="window.location.href='about.html'">
                                <div class="row-icon"><i class="ph ph-info"></i></div>
                                <div class="row-content">
                                    <strong class="row-title">À propos de LYANN</strong>
                                    <span class="row-subtitle">Mission et équipe en Guadeloupe</span>
                                </div>
                                <i class="ph ph-caret-right row-chevron"></i>
                            </div>
                        </div>
                    </section>
                </div>
            `;
        } else if (subViewName === 'aboutLyann') {
            titleText = 'CGU - Mentions légales';
            subtitleText = 'Conditions, données personnelles et mentions légales.';
            subViewContent = `
                <div class="account-desktop-sections">
                    <section class="account-desktop-section">
                        <h4 class="account-section-heading">CONDITIONS & INFORMATIONS LÉGALES</h4>
                        <div class="account-group-box">
                            <div class="account-touch-row" onclick="window.location.href='legal.html'">
                                <div class="row-icon"><i class="ph ph-scales"></i></div>
                                <div class="row-content">
                                    <strong class="row-title">Conditions & informations légales</strong>
                                    <span class="row-subtitle">CGU, CGV, paiements, charte et mentions</span>
                                </div>
                                <i class="ph ph-caret-right row-chevron"></i>
                            </div>
                            <div class="account-divider"></div>
                            <div class="account-touch-row" onclick="window.location.href='confidentialite.html'">
                                <div class="row-icon"><i class="ph ph-shield-check"></i></div>
                                <div class="row-content">
                                    <strong class="row-title">Confidentialité</strong>
                                    <span class="row-subtitle">Données personnelles et droits RGPD</span>
                                </div>
                                <i class="ph ph-caret-right row-chevron"></i>
                            </div>
                            <div class="account-divider"></div>
                            <div class="account-touch-row" onclick="window.location.href='legal.html#cookies'">
                                <div class="row-icon"><i class="ph ph-cookie"></i></div>
                                <div class="row-content">
                                    <strong class="row-title">Cookies</strong>
                                    <span class="row-subtitle">Traceurs et préférences</span>
                                </div>
                                <i class="ph ph-caret-right row-chevron"></i>
                            </div>
                            <div class="account-divider"></div>
                            <div class="account-touch-row" onclick="window.location.href='legal.html#mentions-legales'">
                                <div class="row-icon"><i class="ph ph-buildings"></i></div>
                                <div class="row-content">
                                    <strong class="row-title">Mentions légales</strong>
                                    <span class="row-subtitle">YOYOOTT — éditeur de LYANN</span>
                                </div>
                                <i class="ph ph-caret-right row-chevron"></i>
                            </div>
                        </div>
                    </section>
                </div>
            `;
        } else if (subViewName === 'settings') {
            titleText = 'Réglages';
            subtitleText = 'Notifications, sécurité et confidentialité.';
            subViewContent = `
                <div class="account-desktop-sections">
                    <section class="account-desktop-section">
                        <h4 class="account-section-heading">PARAMÈTRES DU COMPTE</h4>
                        <div class="account-group-box">
                            <div class="account-touch-row" style="align-items:flex-start;">
                                <div class="row-icon"><i class="ph ph-bell"></i></div>
                                <div class="row-content" style="flex:1;">
                                    <strong class="row-title">Notifications</strong>
                                    <span class="row-subtitle">Choisissez ce que LYANN vous signale</span>
                                    <label style="display:flex;align-items:center;gap:8px;font-size:0.85rem;margin-top:10px;">
                                        <input type="checkbox" class="lyann-pref-messages"> Messages reçus
                                    </label>
                                    <label style="display:flex;align-items:center;gap:8px;font-size:0.85rem;margin-top:6px;">
                                        <input type="checkbox" class="lyann-pref-matching"> Besoins qui correspondent à mes compétences
                                    </label>
                                    <label style="display:flex;align-items:center;gap:8px;font-size:0.85rem;margin-top:6px;">
                                        <input type="checkbox" class="lyann-pref-bokantaj"> Nouveaux lyann sur Bokantaj
                                    </label>
                                </div>
                            </div>
                            <div class="account-divider"></div>
                            <div class="account-touch-row" style="align-items:flex-start;">
                                <div class="row-icon"><i class="ph ph-prohibit"></i></div>
                                <div class="row-content" style="flex:1;">
                                    <strong class="row-title">Comptes bloqués</strong>
                                    <span class="row-subtitle">Ces personnes ne sont pas prévenues. Les missions déjà en cours restent suivies.</span>
                                    <div id="blockedAccountsList" style="margin-top:10px;"></div>
                                </div>
                            </div>
                            <div class="account-divider"></div>
                            <div class="account-touch-row" onclick="window.location.href='confidentialite.html'">
                                <div class="row-icon"><i class="ph ph-eye-slash"></i></div>
                                <div class="row-content">
                                    <strong class="row-title">Confidentialité</strong>
                                    <span class="row-subtitle">Visibilité et paramètres de compte</span>
                                </div>
                                <i class="ph ph-caret-right row-chevron"></i>
                            </div>
                            <div class="account-divider"></div>
                            <div class="account-touch-row" id="lyannChangePasswordRow" onclick="if(typeof window.openChangePasswordModal==='function') window.openChangePasswordModal();">
                                <div class="row-icon"><i class="ph ph-lock-key"></i></div>
                                <div class="row-content">
                                    <strong class="row-title">Sécurité</strong>
                                    <span class="row-subtitle">Changer mon mot de passe</span>
                                </div>
                                <i class="ph ph-caret-right row-chevron"></i>
                            </div>
                            <div class="account-divider"></div>
                            <div class="account-touch-row" onclick="window.requestAccountDeletion()">
                                <div class="row-icon"><i class="ph ph-trash"></i></div>
                                <div class="row-content">
                                    <strong class="row-title">Supprimer mon compte</strong>
                                    <span class="row-subtitle">Ferme ton compte et retire tes données personnelles</span>
                                </div>
                            </div>
                            <div class="account-divider"></div>
                            <div class="account-touch-row" onclick="window.openAccountModalSubView('aboutLyann')">
                                <div class="row-icon"><i class="ph ph-info"></i></div>
                                <div class="row-content">
                                    <strong class="row-title">À propos de LYANN</strong>
                                    <span class="row-subtitle">Conditions, confidentialité et mentions légales</span>
                                </div>
                                <i class="ph ph-caret-right row-chevron"></i>
                            </div>
                        </div>
                    </section>
                </div>
            `;
        } else {
            // Default: sub-view 'account'
            titleText = 'Mon compte';
            subtitleText = 'Gérez votre profil, votre sécurité et vos préférences.';

            let verifText = 'Non vérifié';
            let verifClass = 'pill-yellow';
            if (userProf?.is_pro_verified) {
                verifText = 'PRO vérifié';
                verifClass = 'pill-green';
            } else if (userProf?.is_verified) {
                verifText = 'Profil vérifié';
                verifClass = 'pill-green';
            }
            let currentPlanName = '';
            let currentPlanCode = '';
            if (['tdktfbtqceldlaeqjtow','bmbmdnytctdxktwjmmqn'].includes(window.LYANN_SUPABASE_LOCK)) {
                try {
                    const me = await window.LYANN_BUSINESS?.request?.('/v1/business/me');
                    currentPlanName = me?.plan?.name || '';
                    currentPlanCode = me?.plan?.code || '';
                } catch (_) {
                    currentPlanName = '';
                    currentPlanCode = '';
                }
                verifText = userProf?.lyann_badges?.verified ? 'Vérifié' : 'Dossier en cours';
                verifClass = userProf?.lyann_badges?.verified ? 'pill-green' : 'pill-yellow';
            }
            const isVerified = ['tdktfbtqceldlaeqjtow','bmbmdnytctdxktwjmmqn'].includes(window.LYANN_SUPABASE_LOCK)
                ? !!userProf?.lyann_badges?.verified
                : !!(userProf?.is_pro_verified || userProf?.is_verified);
            const showProVerify = ['tdktfbtqceldlaeqjtow','bmbmdnytctdxktwjmmqn'].includes(window.LYANN_SUPABASE_LOCK) ? currentPlanCode === 'PRO' : true;
            const verifRowTitle = ['tdktfbtqceldlaeqjtow','bmbmdnytctdxktwjmmqn'].includes(window.LYANN_SUPABASE_LOCK) ? 'Vérification professionnelle' : (isVerified ? 'Vérification' : 'Vérifier mon identité');
            const planSubtitle = currentPlanName
                ? ('Votre formule : ' + currentPlanName)
                : (['tdktfbtqceldlaeqjtow','bmbmdnytctdxktwjmmqn'].includes(window.LYANN_SUPABASE_LOCK) ? 'Votre formule n’a pas pu être vérifiée' : 'Formule en cours');
            const emailEmpty = !userEmail;

            subViewContent = `
                <div class="account-desktop-sections">
                    <!-- SECTION 1: IDENTITÉ -->
                    <section class="account-desktop-section">
                        <h4 class="account-section-heading">IDENTITÉ</h4>
                        <div class="identity-strip">
                            <div class="identity-avatar-wrap">
                                <img src="${avatarSrc}" onerror="window.handleAvatarError(this)" alt="${safeDisplayName}" class="account-identity-avatar">
                                <button type="button" class="avatar-camera-btn" onclick="window.lyannOpenAvatarModal()" aria-label="Changer de photo" title="Changer de photo"><i class="ph ph-camera"></i></button>
                            </div>
                            <div class="identity-strip-text">
                                <strong class="identity-display-name">${safeDisplayName}</strong>
                                <span class="identity-location"><i class="ph ph-map-pin"></i> ${userTerritory}</span>
                            </div>
                            <button type="button" class="btn btn-outline btn-sm identity-edit-btn" onclick="window.closeUserAccountModal(); if(typeof window.openCompleteProfileModal==='function') window.openCompleteProfileModal();">
                                <i class="ph ph-pencil"></i> Modifier mon profil public
                            </button>
                        </div>
                        <div class="lyann-legal-status-editor">
                            <strong class="row-title">Statut pour proposer une prestation</strong>
                            <p class="row-subtitle">Indépendant des formules Plus et Pro. Ce n’est pas une vérification.</p>
                            <label><input type="radio" name="lyannLegalStatus" value="individual" ${userProf?.legal_status === 'individual' ? 'checked' : ''}> Particulier</label>
                            <label><input type="radio" name="lyannLegalStatus" value="professional" ${userProf?.legal_status === 'professional' ? 'checked' : ''}> Professionnel</label>
                            <button type="button" class="btn btn-primary btn-sm" onclick="if(typeof window.lyannSaveLegalStatusFromAccount==='function') window.lyannSaveLegalStatusFromAccount();">Enregistrer mon statut</button>
                            <p id="lyannLegalStatusNote" class="row-subtitle">${userProf?.legal_status === 'professional' && window.LYANN_PRO_SPACE_AVAILABLE ? 'Les informations légales se renseignent dans Mon activité professionnelle, sans abonnement.' : ''}</p>
                            ${userProf?.legal_status === 'professional' ? '<a href="professional.html">Renseigner mes informations légales</a>' : ''}
                        </div>
                    </section>

                    <!-- SECTION 2: SÉCURITÉ & VÉRIFICATION -->
                    <section class="account-desktop-section">
                        <h4 class="account-section-heading">${showProVerify ? 'SÉCURITÉ & VÉRIFICATION' : 'SÉCURITÉ'}</h4>
                        <div class="account-group-box">
                            <div class="account-touch-row">
                                <div class="row-icon"><i class="ph ph-user-check"></i></div>
                                <div class="row-content">
                                    <strong class="row-title">Statut du compte</strong>
                                    <span class="row-subtitle">Compte actif • Membre LYANN</span>
                                </div>
                            </div>
                            ${showProVerify ? `<div class="account-divider"></div>
                            <div class="account-touch-row" onclick="window.closeUserAccountModal(); if(window.LYANN_PRO_SPACE_AVAILABLE === true) { location.href='professional.html'; } else if(typeof window.openCompleteProfileModal==='function') window.openCompleteProfileModal();">
                                <div class="row-icon"><i class="ph ph-shield-check"></i></div>
                                <div class="row-content">
                                    <strong class="row-title">${verifRowTitle}</strong>
                                    <span class="row-subtitle"><span class="pill-badge ${verifClass}">${verifText}</span></span>
                                </div>
                                <i class="ph ph-caret-right row-chevron"></i>
                            </div>` : ''}
                            <div class="account-divider"></div>
                            <div class="account-touch-row"${emailEmpty ? ' onclick="window.closeUserAccountModal(); if(typeof window.openCompleteProfileModal===\'function\') window.openCompleteProfileModal();"' : ''}>
                                <div class="row-icon"><i class="ph ph-envelope-simple"></i></div>
                                <div class="row-content">
                                    <strong class="row-title">Email</strong>
                                    <span class="row-subtitle">${userEmail || 'Ajoutez votre email'}</span>
                                </div>
                                ${emailEmpty ? '<i class="ph ph-caret-right row-chevron"></i>' : ''}
                            </div>
                            <div class="account-divider"></div>
                            <div class="account-touch-row">
                                <div class="row-icon"><i class="ph ph-phone"></i></div>
                                <div class="row-content">
                                    <strong class="row-title">Téléphone</strong>
                                    <span class="row-subtitle">${userPhone || 'Non renseigné'}</span>
                                </div>
                            </div>
                        </div>
                    </section>

                    <!-- SECTION 3: ABONNEMENT -->
                    <section class="account-desktop-section">
                        <h4 class="account-section-heading">ABONNEMENT</h4>
                        <div class="account-group-box">
                            <div class="account-touch-row" onclick="window.location.href='pricing.html'">
                                <div class="row-icon"><i class="ph ph-sparkle"></i></div>
                                <div class="row-content">
                                    <strong class="row-title">Formule actuelle</strong>
                                    <span class="row-subtitle">${planSubtitle}</span>
                                </div>
                                <i class="ph ph-caret-right row-chevron"></i>
                            </div>
                            <div class="account-divider"></div>
                            <div class="account-touch-row" onclick="window.location.href='pricing.html'">
                                <div class="row-icon"><i class="ph ph-credit-card"></i></div>
                                <div class="row-content">
                                    <strong class="row-title">Voir les formules</strong>
                                    <span class="row-subtitle">Gratuit, Plus et Pro</span>
                                </div>
                                <i class="ph ph-caret-right row-chevron"></i>
                            </div>
                        </div>
                    </section>
                </div>
            `;
        }

        const previousRail = modal.classList.contains('active') ? modalCard.querySelector('.account-desktop-sidebar') : null;
        const railFrom = previousRail ? previousRail.scrollLeft : null;
        const railHeld = Boolean(previousRail && window.LYANN_RAIL && window.LYANN_RAIL.busy(previousRail));
        modalCard.innerHTML = `
            <div class="account-desktop-shell account-shell-container">
                <!-- DESKTOP SIDEBAR (Left Pane) -->
                <aside class="account-desktop-sidebar">
                    <div class="sidebar-user-profile">
                        <div class="sidebar-avatar-wrap">
                            <img src="${avatarSrc}" onerror="window.handleAvatarError(this)" alt="${safeDisplayName}" class="sidebar-user-avatar">
                        </div>
                        <div class="sidebar-user-info">
                            <strong class="sidebar-user-name">${safeDisplayName}</strong>
                            <span class="sidebar-user-location"><i class="ph ph-map-pin"></i> ${userTerritory}</span>
                        </div>
                    </div>

                    <nav class="sidebar-nav-menu">
                        <button type="button" class="sidebar-nav-btn ${subViewName === 'account' ? 'active' : ''}" onclick="window.openAccountModalSubView('account')">
                            <i class="ph ph-user-gear"></i> Mon compte
                        </button>
                        <button type="button" class="sidebar-nav-btn ${subViewName === 'activity' ? 'active' : ''}" onclick="window.openAccountModalSubView('activity')">
                            <i class="ph ph-broadcast"></i> Mon activité
                        </button>
                        <button type="button" class="sidebar-nav-btn ${subViewName === 'favorites' ? 'active' : ''}" onclick="window.openAccountModalSubView('favorites')">
                            <i class="ph ph-bookmark-simple"></i> Favoris
                        </button>
                        <button type="button" class="sidebar-nav-btn ${subViewName === 'finances' ? 'active' : ''}" onclick="window.openAccountModalSubView('finances')">
                            <i class="ph ph-credit-card"></i> Finances
                        </button>
                        <button type="button" class="sidebar-nav-btn ${subViewName === 'aboutLyann' ? 'active' : ''}" onclick="window.openAccountModalSubView('aboutLyann')">
                            <i class="ph ph-scales"></i> CGU - Mentions légales
                        </button>
                        <button type="button" class="sidebar-nav-btn ${subViewName === 'settings' ? 'active' : ''}" onclick="window.openAccountModalSubView('settings')">
                            <i class="ph ph-gear"></i> Réglages
                        </button>
                    </nav>

                    <div class="sidebar-footer">
                        <button type="button" class="sidebar-logout-btn btn-logout-trigger">
                            <i class="ph ph-sign-out"></i> Se déconnecter
                        </button>
                    </div>
                </aside>

                <!-- MAIN CONTENT PANE (Right Pane) -->
                <main class="account-desktop-main">
                    <header class="account-main-header">
                        <button type="button" class="account-v3-back-btn mobile-only-btn" onclick="${subViewName === 'aboutLyann' ? "window.openAccountModalSubView('settings')" : 'window.closeUserAccountModal()'}" aria-label="Retour"><i class="ph ph-arrow-left"></i></button>
                        <div class="account-header-titles">
                            <h3 class="account-main-title">${titleText}</h3>
                            <span class="account-main-subtitle">${subtitleText}</span>
                        </div>
                        <button type="button" class="account-main-close-btn" onclick="window.closeUserAccountModal()" aria-label="Fermer"><i class="ph ph-x"></i></button>
                    </header>
                    <div class="account-main-body">
                        ${subViewContent}
                    </div>
                </main>
            </div>
        `;

        if (window.LYANN_SURFACES) {
            window.LYANN_SURFACES.register('account', {
                element: modal,
                mode: 'major',
                hideBottomNav: true,
                lockBody: true
            });
            window.LYANN_SURFACES.open('account', { section: subViewName });
        } else {
            modal.classList.add('active');
            document.body.style.overflow = 'hidden';
        }
        const activeSection = modalCard.querySelector('.sidebar-nav-btn.active');
        if (activeSection) {
            activeSection.setAttribute('aria-current', 'page');
            const rail = activeSection.closest('.account-desktop-sidebar');
            if (rail && railFrom !== null) rail.scrollLeft = railFrom;
            requestAnimationFrame(() => {
                if (!rail || rail.scrollWidth <= rail.clientWidth || railHeld) return;
                if (window.LYANN_RAIL) {
                    window.LYANN_RAIL.center(rail, activeSection, { instant: railFrom === null });
                    window.LYANN_RAIL.hint(rail, 'account-sections');
                    return;
                }
                const railBox = rail.getBoundingClientRect();
                const box = activeSection.getBoundingClientRect();
                rail.scrollLeft += box.left - railBox.left - (railBox.width - box.width) / 2;
            });
        }
        if (typeof window.paintMyMissionsList === 'function' && document.getElementById('myMissionsResults')) {
            window.paintMyMissionsList(currentUserId);
        }
        if (subViewName === 'finances') {
            if (window.LYANN_PAYOUT_ACCOUNT) window.LYANN_PAYOUT_ACCOUNT.mount();
            if (typeof window.mountUnifiedFinance === 'function') window.mountUnifiedFinance();
        }
        if (typeof window.mountLyannAssist === 'function') window.mountLyannAssist();
        if (subViewName === 'settings' && typeof window.renderBlockedAccounts === 'function') window.renderBlockedAccounts();
        if (typeof mountNotificationPreferenceControls === 'function') mountNotificationPreferenceControls();
        if (typeof bindNotificationPreferenceControls === 'function') bindNotificationPreferenceControls();
    };

    window.openAccountModal = function(subView = 'account') {
        return window.openAccountModalSubView(subView);
    };
    window.openUserAccountModal = window.openAccountModal;

    window.closeUserAccountModal = function() {
        if (window.LYANN_SURFACES?.isOpen?.('account')) {
            window.LYANN_SURFACES.close('account', { reason: 'close' });
        }
        const modal = document.getElementById('userAccountModal');
        if (modal) {
            modal.classList.remove('active', 'lyann-surface-active');
            modal.style.setProperty('display', 'none', 'important');
            modal.setAttribute('aria-hidden', 'true');
        }
        const menuStillOpen = document.getElementById('mobileHamburgerDrawerOverlay')?.classList.contains('active');
        if (!menuStillOpen && !document.body.classList.contains('lyann-messaging-open') && !window.LYANN_SURFACES?.current?.()) {
            document.body.style.overflow = '';
        }
    };

    window.requestAccountDeletion = async function() {
        const confirmed = window.lyannConfirm
            ? await window.lyannConfirm('Supprimer ton compte LYANN ? Tes annonces, messages et profil ne seront plus accessibles. Cette action est définitive.', 'warning')
            : window.confirm('Supprimer ton compte LYANN ? Cette action est définitive.');
        if (!confirmed) return;
        const client = window.LYANN_API_CLIENT || window.apiClient;
        if (!client?.deleteMyAccount) {
            if (window.lyannAlert) window.lyannAlert('La suppression n’est pas disponible pour le moment. Écris à contact@lyann.app.');
            return;
        }
        try {
            await client.deleteMyAccount();
            window.closeUserAccountModal?.();
            if (window.NotificationService) window.NotificationService.showToast('success', 'Votre compte a été supprimé.');
            window.location.assign('index.html');
        } catch (err) {
            if (window.lyannAlert) window.lyannAlert(err.message || 'La suppression n’a pas abouti. Écris à contact@lyann.app.');
        }
    };

    window.openAccountTab = function(tabId) {
        if (!tabId) return window.openAccountModalSubView('account');
        if (tabId.includes('activity') || tabId.includes('demandes') || tabId.includes('prestations') || tabId.includes('missions') || tabId.includes('devis')) {
            return window.openAccountModalSubView('activity');
        }
        if (tabId.includes('finance') || tabId.includes('payment')) {
            return window.openAccountModalSubView('finances');
        }
        if (tabId.includes('setting') || tabId.includes('security')) {
            return window.openAccountModalSubView('settings');
        }
        return window.openAccountModalSubView('account');
    };


    // --- GESTION DYNAMIQUE DES SERVICES DE L'UTILISATEUR ---
    // --- GESTION DYNAMIQUE DES SERVICES DE L'UTILISATEUR (SUPABASE CONNECTED) ---
    async function renderUserServices() {
        const serviceContainers = [];
        
        // 1. Unified account modal container
        const btnHub = document.getElementById('btnAddNewServiceHub');
        if (btnHub) {
            const card = btnHub.closest('.profile-section-card');
            if (card) {
                const listDiv = card.querySelector('div:not(.profile-section-title)');
                if (listDiv) serviceContainers.push(listDiv);
            }
        }
        
        // 2. Legacy dashboard modal container
        const legacyList = document.getElementById('myServicesList');
        if (legacyList) serviceContainers.push(legacyList);
        
        if (serviceContainers.length === 0) return;

        const userId = (typeof getMyId === 'function') ? getMyId() : 'me';
        let servicesList = [];
        try {
            if (window.LYANN_API_CLIENT) {
                if (!userId || !/^[0-9a-f-]{36}$/i.test(userId)) return;
                const result = await window.LYANN_API_CLIENT.getUserServices(userId);
                if (result.error) throw result.error;
                servicesList = (result.data || []).map(s => ({ ...s,
                    price: s.base_price == null ? 'Sur devis' : String(s.base_price),
                    billing: s.price_type === 'HOURLY' ? '/ heure' : s.price_type === 'DAILY' ? '/ jour' : '',
                    details: s.description || '', status: s.is_active ? 'Actif' : 'Inactif' }));
            }
        } catch(e) {
            console.error("Failed to fetch user services:", e);
        }

        serviceContainers.forEach(container => {
            if (servicesList.length === 0) {
                container.innerHTML = `<div class="empty-state-message">Vous ne proposez aucun service pour le moment.</div>`;
            } else {
                container.innerHTML = servicesList.map(service => {
                    const priceText = service.price === "Sur devis" ? "Prix à convenir" : `${parseFloat(service.price).toFixed(2)} €`;
                    const billingText = service.price === "Sur devis" ? "" : ` ${service.billing}`;
                    const detailsText = service.details ? ` • ${service.details}` : "";
                    
                    return `
                        <div style="background: #F8F9FA; padding: 12px 16px; border-radius: var(--radius-md); border: 1px solid var(--border); display: flex; justify-content: space-between; align-items: center; margin-bottom: 8px;">
                            <div>
                                <strong style="font-size: 0.92rem; color: var(--primary-dark);">${service.title}</strong>
                                <div style="font-size: 0.78rem; color: var(--text-muted);">${priceText}${billingText}${detailsText}</div>
                            </div>
                            <span class="pill-badge pill-green">${service.status} ●</span>
                        </div>
                    `;
                }).join('');
            }
        });
    }

    // Modal creation & handling for Add Service
    function ensureAddServiceModal() {
        let modal = document.getElementById('addServiceModal');
        if (!modal) {
            modal = document.createElement('div');
            modal.className = 'modal-overlay';
            modal.id = 'addServiceModal';
            modal.style.zIndex = '9999';
            modal.innerHTML = `
                <div class="modal-card">
                    <button class="modal-close-btn" id="closeAddServiceModalBtn" aria-label="Fermer"><i class="ph ph-x"></i></button>

                    <div class="modal-header">
                        <div class="modal-logo">
                            <i class="ph-fill ph-briefcase" style="font-size: 2rem; color: var(--primary);"></i>
                            <span style="font-weight: 800; font-size: 1.2rem; color: #4A7C59; margin-left: 8px;">Nouveau Service</span>
                        </div>
                        <h3 class="step-title" style="font-size: 1.4rem; margin-top: 10px; margin-bottom: 4px;">Proposez votre talent</h3>
                        <p class="step-desc" style="margin-bottom: 0;">Seul le nom de la compétence est obligatoire. Sans tarif, elle s’affiche « Prix à convenir ».</p>
                    </div>

                    <div class="modal-body">
                        <form id="addServiceForm">
                            <div class="form-group" style="margin-bottom: 14px;">
                                <label for="serviceTitle" style="font-size: 0.85rem; font-weight: 700; display: block; margin-bottom: 6px;">Nom du service / Compétence</label>
                                <div class="input-with-icon" style="position: relative;">
                                    <i class="ph ph-wrench" style="position: absolute; left: 12px; top: 50%; transform: translateY(-50%); color: var(--text-muted);"></i>
                                    <input type="text" id="serviceTitle" class="modal-input" placeholder="Ex: Réparation de clim, Tonte de pelouse..." required style="width: 100%; box-sizing: border-box; padding-left: 38px;">
                                </div>
                            </div>

                            <div class="form-group-row" style="display: flex; gap: 12px; margin-bottom: 14px;">
                                <div class="form-group flex-1" style="margin-bottom: 0; flex: 1;">
                                    <label for="servicePrice" style="font-size: 0.85rem; font-weight: 700; display: block; margin-bottom: 6px;">Tarif (€), facultatif</label>
                                    <div class="input-with-icon" style="position: relative;">
                                        <i class="ph ph-currency-eur" style="position: absolute; left: 12px; top: 50%; transform: translateY(-50%); color: var(--text-muted);"></i>
                                        <input type="text" id="servicePrice" class="modal-input" inputmode="decimal" placeholder="Ex: 50, ou laissez vide" style="width: 100%; box-sizing: border-box; padding-left: 38px;">
                                    </div>
                                </div>
                                <div class="form-group flex-1" style="margin-bottom: 0; flex: 1;">
                                    <label for="serviceBilling" style="font-size: 0.85rem; font-weight: 700; display: block; margin-bottom: 6px;">Facturation, facultatif</label>
                                    <select id="serviceBilling" class="modal-input" style="width: 100%; box-sizing: border-box; padding-left: 16px; border: 1px solid var(--border); border-radius: var(--radius-md); background: white; height: 42px;">
                                        <option value="/ heure">Par heure</option>
                                        <option value="/ unité">Par unité</option>
                                        <option value="/ chantier">Par chantier</option>
                                        <option value="Sur devis">Prix à convenir</option>
                                    </select>
                                </div>
                            </div>

                            <div class="form-group" style="margin-bottom: 14px;">
                                <label for="serviceDesc" style="font-size: 0.85rem; font-weight: 700; display: block; margin-bottom: 6px;">Description / Conditions, facultatif</label>
                                <textarea id="serviceDesc" class="modal-input" style="width: 100%; box-sizing: border-box; padding-left: 16px; padding-top: 10px; height: 80px; resize: none;" placeholder="Détails du service, matériel inclus ou non, conditions..."></textarea>
                            </div>

                            <button type="submit" class="btn btn-primary btn-lg" style="width: 100%; margin-top: 12px; justify-content: center; display: inline-flex; align-items: center;">Enregistrer ce service 🚀</button>
                        </form>
                    </div>
                </div>
            `;
            document.body.appendChild(modal);

            document.getElementById('closeAddServiceModalBtn').addEventListener('click', () => {
                modal.classList.remove('active');
            });

            document.getElementById('addServiceForm').addEventListener('submit', async (e) => {
                e.preventDefault();
                const title = document.getElementById('serviceTitle').value.trim();
                let price = document.getElementById('servicePrice').value.trim();
                let billing = document.getElementById('serviceBilling').value;
                const desc = document.getElementById('serviceDesc').value.trim();

                if (!title) return;

                if (price.toLowerCase() === 'sur devis' || isNaN(parseFloat(price))) {
                    price = 'Sur devis';
                    // A billing unit without an amount says nothing to a visitor.
                    billing = 'Sur devis';
                }

                const userId = (typeof getMyId === 'function') ? getMyId() : 'me';
                try {
                    if (window.LYANN_API_CLIENT) {
                        await window.LYANN_API_CLIENT.addUserService(userId, title, price, billing, desc);
                    }
                } catch (err) {
                    console.error("Failed to save service to DB:", err);
                }

                await renderUserServices();
                modal.classList.remove('active');
                window.lyannAlert('🎉 Votre nouveau service a été ajouté avec succès !');
                e.target.reset();
            });
        }
    }

    // Initial service rendering
    renderUserServices();

    document.addEventListener('click', (e) => {
        const skillAdd = e.target.closest && e.target.closest('#btnAddSkill');
        if (skillAdd) {
            e.preventDefault();
            if (typeof window.openCompleteProfileModal === 'function') window.openCompleteProfileModal('skills');
            return;
        }
        const zone = e.target.closest && e.target.closest('[data-edit-zone]');
        if (zone) {
            e.preventDefault();
            if (typeof window.openCompleteProfileModal === 'function') window.openCompleteProfileModal(1);
        }
        const profileOpen = e.target.closest && e.target.closest('[data-profile-request]');
        if (profileOpen && typeof window.openLyannDetailModal === 'function') {
            e.preventDefault();
            window.openLyannDetailModal(profileOpen.dataset.profileRequest);
            return;
        }
        const profileDelete = e.target.closest && e.target.closest('[data-profile-delete]');
        if (profileDelete && typeof window.deleteMyAnnouncement === 'function') {
            e.preventDefault();
            window.deleteMyAnnouncement(profileDelete.dataset.profileDelete);
            return;
        }
        const skillRemove = e.target.closest && e.target.closest('[data-remove-skill]');
        if (skillRemove && window.LYANN_PROFILE_SKILLS_V2) {
            e.preventDefault();
            window.LYANN_PROFILE_SKILLS_V2.remove(skillRemove.dataset.removeSkill).then((result) => {
                if (result && result.ok) skillRemove.closest('li')?.remove();
                else if (result && result.message && window.lyannAlert) window.lyannAlert(result.message);
            });
        }
    });

    // Wire up "+ Nouveau service" triggers
    document.addEventListener('click', (e) => {
        const target = e.target;
        const isAddBtn = target.id === 'btnAddNewServiceHub' || 
                          target.closest('#btnAddNewServiceHub') || 
                          (target.tagName === 'BUTTON' && target.textContent.includes('Ajouter un service'));
        if (isAddBtn) {
            e.preventDefault();
            ensureAddServiceModal();
            const modal = document.getElementById('addServiceModal');
            if (modal) modal.classList.add('active');
        }
    });

    // Account V3 modal triggers & close handler delegation
    document.addEventListener('click', (e) => {
        const openTrigger = e.target.closest('a[href="#account"], .open-account-modal-trigger');
        if (openTrigger) {
            e.preventDefault();
            if (typeof window.openAccountModalSubView === 'function') {
                window.openAccountModalSubView('account');
            }
        }

        const closeTrigger = e.target.closest('#closeUserAccountModalBtn, .close-account-modal');
        if (closeTrigger) {
            e.preventDefault();
            if (typeof window.closeUserAccountModal === 'function') {
                window.closeUserAccountModal();
            }
        }
    });

    // ==========================================================================
    // LOGIQUE BOUTON FLOTTANT SPEED-DIAL (ACTIONS RAPIDES)
    // ==========================================================================
    const speedDialWrapper = document.getElementById('speedDialWrapper');
    const speedDialTrigger = document.getElementById('speedDialTrigger');

    if (speedDialTrigger && speedDialWrapper) {
        speedDialTrigger.addEventListener('click', (e) => {
            e.stopPropagation();
            speedDialWrapper.classList.toggle('active');
        });

        document.addEventListener('click', (e) => {
            if (!speedDialWrapper.contains(e.target)) {
                speedDialWrapper.classList.remove('active');
            }
        });

        // Helper pour ouvrir un onglet spécifique du modal Mon Profil
        // (La fonction globale window.openAccountTab est utilisée à la place)

        // Raccourci 0 : Ouvrir mon profil & réglages
        const sdActionOpenProfile = document.getElementById('sdActionOpenProfile');
        if (sdActionOpenProfile) {
            sdActionOpenProfile.addEventListener('click', (e) => {
                e.preventDefault();
                speedDialWrapper.classList.remove('active');
                openAccountTab('tab-acc-dashboard');
            });
        }

        // Raccourci 1 : Publier un Bokantaj → Redirige vers la page Bokantaj (feed.html) ou active l'éditeur
        const sdActionBokantaj = document.getElementById('sdActionBokantaj');
        if (sdActionBokantaj) {
            sdActionBokantaj.addEventListener('click', (e) => {
                speedDialWrapper.classList.remove('active');
                if (window.location.pathname.endsWith('feed.html')) {
                    e.preventDefault();
                    const flashInput = document.getElementById('flashContentInput');
                    if (flashInput) {
                        flashInput.scrollIntoView({ behavior: 'smooth' });
                        flashInput.focus();
                    }
                }
            });
        }

        // Raccourci 2 : Créer un service
        const sdActionCreateService = document.getElementById('sdActionCreateService');
        if (sdActionCreateService) {
            sdActionCreateService.addEventListener('click', (e) => {
                e.preventDefault();
                speedDialWrapper.classList.remove('active');
                openAccountTab('tab-acc-profile-services');
            });
        }

        // Raccourci 3 : Besoin d'un coup de main → ouvre le wizard directement
        const sdActionMakeRequest = document.getElementById('sdActionMakeRequest');
        if (sdActionMakeRequest) {
            sdActionMakeRequest.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                if (speedDialWrapper) speedDialWrapper.classList.remove('active');
                if (typeof window.openLyannWizard === 'function') {
                    window.openLyannWizard();
                } else {
                    window.location.href = 'feed.html?openWizard=true';
                }
            });
        }

        // Raccourci 5 : Contacter un lyanneur
        const sdActionContactUser = document.getElementById('sdActionContactUser');
        if (sdActionContactUser) {
            sdActionContactUser.addEventListener('click', (e) => {
                e.preventDefault();
                speedDialWrapper.classList.remove('active');
                const chatModal = document.getElementById('chatModal');
                if (chatModal) {
                    let savedShortcut = null;
                    try {
                        const stored = localStorage.getItem('lyann_last_active_contact');
                        if (stored) savedShortcut = window.LYANN_CONVERSATION_RESUME?.shortcutPayload?.(JSON.parse(stored)) || null;
                    } catch(e) {}
                    if (savedShortcut) window.LYANN_ROUTER?.go?.('messages', savedShortcut);
                    else window.LYANN_ROUTER?.go?.('messages');
                } else {
                    window.LYANN_ROUTER?.go?.('messages');
                }
            });
        }
    }

    // Formulaire Sécurité
    const accountSecurityForm = document.getElementById('accountSecurityForm');
    if (accountSecurityForm) {
        accountSecurityForm.addEventListener('submit', (e) => {
            e.preventDefault();
            window.lyannAlert('🔑 Votre mot de passe a été mis à jour avec succès !');
            accountSecurityForm.reset();
        });
    }

    // Formulaire Réglages
    const accountSettingsForm = document.getElementById('accountSettingsForm');
    if (accountSettingsForm) {
        accountSettingsForm.addEventListener('submit', (e) => {
            e.preventDefault();
            const fn = document.getElementById('accFirstName')?.value || '';
            const ln = document.getElementById('accLastName')?.value || '';
            const nameEl = document.getElementById('accountModalName');
            if (nameEl && (fn || ln)) nameEl.textContent = `${fn} ${ln}`.trim();
            window.lyannAlert('💾 Vos modifications de profil et préférences ont bien été enregistrées !');
        });
    }

    // Télécharger factures & Déconnexion
    const downloadInvoicesBtn = document.getElementById('downloadInvoicesBtn');
    if (downloadInvoicesBtn) {
        downloadInvoicesBtn.addEventListener('click', () => {
            window.lyannAlert('📄 Votre dernier relevé de facturation (PDF) a été généré et téléchargé.');
        });
    }

    
    async function loadAndApplyUserProfile(userId, forcedSession) {
        if (!userId) return null;
        
        let profileData = null;
        let profileSource = 'none';

        if (window.LYANN_API_CLIENT && window.LYANN_API_CLIENT.supabase) {
            try {
                const { data: dbProfile, error } = await window.LYANN_API_CLIENT.getProfile(userId);
                if (dbProfile && !error) {
                    profileData = dbProfile;
                    profileSource = 'supabase';
                }
            } catch (e) {
                console.warn('[LYANN PROFILE DEBUG] Supabase profile fetch failed:', e);
            }
        }

        if (profileData) {
            window.LYANN_CURRENT_USER_PROFILE = profileData;
            const memberTerritory = window.LYANN_BOKANTAJ_QUERY?.territoryKeyFromLabel?.(profileData.territory);
            if (memberTerritory && !storedBokantajTerritory()) {
                window.LYANN_BOKANTAJ_PLACE?.choose(memberTerritory, 'profile');
            }
            const storedProfileObj = {
                id: profileData.id,
                firstName: profileData.first_name || '',
                lastName: profileData.last_name || '',
                email: profileData.email || '',
                avatar_url: profileData.avatar_url || '',
                role: profileData.role || 'USER'
            };
            if (typeof safeStorage !== 'undefined') {
                safeStorage.setItem('lyan_user_profile', JSON.stringify(storedProfileObj));
            }
            localStorage.setItem('lyan_user_profile', JSON.stringify(storedProfileObj));
        } else {
            try {
                const stored = (typeof safeStorage !== 'undefined' ? safeStorage.getItem('lyan_user_profile') : null) || localStorage.getItem('lyan_user_profile');
                if (stored) {
                    const parsed = JSON.parse(stored);
                    if (parsed.id === userId) {
                        profileData = parsed;
                        profileSource = 'localStorage';
                    }
                }
            } catch (e) {}
        }

        let displayName = '';
        if (profileData) {
            displayName = window.formatPublicName ? window.formatPublicName(profileData, null, 'Membre LYANN') : (profileData.first_name || 'Membre LYANN');
            if ((!displayName || displayName === 'Lyanneur') && profileData.email) {
                displayName = profileData.email.split('@')[0];
            }
        }

        if ((!displayName || displayName === 'Membre LYANN') && forcedSession && forcedSession.user) {
            displayName = window.formatPublicName ? window.formatPublicName(forcedSession.user.user_metadata, null, forcedSession.user.email?.split('@')[0] || 'Membre LYANN') : (forcedSession.user.user_metadata?.first_name || 'Membre LYANN');
            profileSource = 'session_metadata';
        }

        if (!displayName) {
            displayName = 'Membre LYANN';
        }

        console.log('[LYANN PROFILE DEBUG]', {
            sessionUserId: userId,
            loadedProfileId: profileData?.id || userId,
            loadedProfileName: displayName,
            profileSource: profileSource
        });

        function getInitialsAvatarSvg(name) {
            const parts = (name || 'Membre').trim().split(' ');
            const first = parts[0] ? parts[0][0].toUpperCase() : 'M';
            const last = parts[1] ? parts[1][0].toUpperCase() : '';
            const initials = (first + last).substring(0, 2);
            const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100" viewBox="0 0 100 100"><rect width="100" height="100" rx="50" fill="#4A7C59"/><text x="50%" y="54%" dominant-baseline="middle" text-anchor="middle" fill="#FFFFFF" font-size="42" font-family="sans-serif" font-weight="bold">${initials}</text></svg>`;
            return 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
        }

        const avatarUrl = (profileData && profileData.avatar_url && !profileData.avatar_url.includes('/default-avatar.svg'))
            ? profileData.avatar_url
            : getInitialsAvatarSvg(displayName);

        const avatarEls = document.querySelectorAll('.nav-profile-avatar, .drawer-profile-avatar, #accountModalAvatar, #drawerProfileAvatar, #composerUserAvatar');
        avatarEls.forEach(img => {
            if (img) {
                img.src = avatarUrl;
                img.alt = displayName;
                img.title = displayName;
            }
        });

        const nameEls = document.querySelectorAll('.user-name-display, #accountUserName, #accountModalName, #drawerUserName, #accountModalTitle, #profileUserName, #quickProfileName, #publicMemberName');
        nameEls.forEach(el => {
            if (el) el.textContent = displayName;
        });

        const fn = (profileData?.first_name || profileData?.firstName || (forcedSession?.user?.user_metadata?.first_name) || displayName.split(' ')[0] || 'Membre').trim();
        const firstNameEls = document.querySelectorAll('#overviewFirstName');
        firstNameEls.forEach(el => {
            if (el) el.textContent = fn;
        });

        const accFnInput = document.getElementById('accFirstName');
        const accLnInput = document.getElementById('accLastName');
        const accEmailInput = document.getElementById('accEmail');
        if (accFnInput && profileData) accFnInput.value = profileData.first_name || profileData.firstName || '';
        if (accLnInput && profileData) accLnInput.value = profileData.last_name || profileData.lastName || '';
        if (accEmailInput && profileData) accEmailInput.value = profileData.email || forcedSession?.user?.email || '';

        // --------------------------------------------------------------------------
        // DYNAMIC USER ACTIVITY METRICS & CLEAN EMPTY STATE (STRICTLY BY SESSION USER ID)
        // --------------------------------------------------------------------------
        const userEmail = profileData?.email || forcedSession?.user?.email || '';

        // Calculate dynamic transactions & wallets for active userId
        let completedMissionsCount = 0;
        let requestedMissionsCount = 0;

        // Local payment wallets are not an authoritative Stripe balance.
        // Mission counts stay empty until a real activity query fills them.

        // Update KPI card elements dynamically
        const kpiRatingVal = document.getElementById('accountKpiRating');
        const kpiRatingLabel = document.getElementById('accountKpiRatingLabel');
        const kpiMissionsVal = document.getElementById('accountKpiMissions');
        const kpiDemandesVal = document.getElementById('accountKpiDemandes');
        const kpiRespTimeVal = document.getElementById('accountKpiResponseTime');
        const kpiRevenueVal = document.getElementById('accountKpiRevenue');
        const kpiExpensesVal = document.getElementById('accountKpiExpenses');
        const kpiAvailBalVal = document.getElementById('accountKpiAvailableBalance');
        const kpiPendBalVal = document.getElementById('accountKpiPendingBalance');

        if (kpiRatingVal) kpiRatingVal.textContent = 'Non noté';
        if (kpiRatingLabel) kpiRatingLabel.textContent = '0 avis';
        if (kpiMissionsVal) kpiMissionsVal.textContent = String(completedMissionsCount);
        if (kpiDemandesVal) kpiDemandesVal.textContent = String(requestedMissionsCount);
        if (kpiRespTimeVal) kpiRespTimeVal.textContent = '—';
        if (kpiRevenueVal) kpiRevenueVal.textContent = '—';
        if (kpiExpensesVal) kpiExpensesVal.textContent = '—';
        if (kpiAvailBalVal) kpiAvailBalVal.textContent = '—';
        if (kpiPendBalVal) kpiPendBalVal.textContent = '—';

        // Render Clean Empty State Containers for logged-in user with no activity
        const servicesContainer = document.getElementById('accountServicesContainer');
        if (servicesContainer) {
            servicesContainer.innerHTML = '<p class="account-empty-state" style="font-size: 0.88rem; color: var(--text-muted); text-align: center; padding: 16px;">Vous n\'avez encore créé aucune offre de service.</p>';
        }

        const requestsContainer = document.getElementById('accountRequestsContainer');
        if (requestsContainer) {
            requestsContainer.innerHTML = '<p class="account-empty-state" style="font-size: 0.88rem; color: var(--text-muted); text-align: center; padding: 16px;">Vous n\'avez publié aucune demande d\'intervention.</p>';
        }

        const missionsContainer = document.getElementById('accountMissionsContainer');
        if (missionsContainer) {
            missionsContainer.innerHTML = '<p class="account-empty-state" style="font-size: 0.88rem; color: var(--text-muted); text-align: center; padding: 16px;">Vous n\'avez encore réalisé aucune mission.</p>';
        }

        const bokantajContainer = document.getElementById('accountBokantajContainer');
        if (bokantajContainer) {
            bokantajContainer.innerHTML = '<p class="account-empty-state" style="font-size: 0.85rem; color: var(--text-muted);">Aucune publication active sur Bokantaj.</p>';
        }

        const reviewsContainer = document.getElementById('accountReviewsContainer');
        if (reviewsContainer) {
            reviewsContainer.innerHTML = '<p class="account-empty-state" style="font-size: 0.88rem; color: var(--text-muted); text-align: center; padding: 16px;">Aucun avis pour le moment.</p>';
        }

        const kycList = document.getElementById('accountKycList');
        if (kycList) {
            const isEmailConf = forcedSession?.user?.email_confirmed_at ? '✅ Email vérifié (' + userEmail + ')' : '⏳ Email en attente de confirmation (' + userEmail + ')';
            const userPhone = profileData?.phone || forcedSession?.user?.phone || '';
            kycList.innerHTML = `
                <li>${isEmailConf}</li>
                <li>📱 Numéro mobile : ${userPhone ? window.escapeHtmlAttr(userPhone) : 'Non renseigné'}</li>
                <li>⏳ Pièce d'identité non transmise</li>
            `;
        }

        return profileData;
    }

    // E.164 prefixes of the four DROM, then metropolitan France.
    window.normalizeToE164 = function(rawPhone) {
        if (!rawPhone || typeof rawPhone !== 'string') return '';
        let cleaned = rawPhone.replace(/\s+/g, '').replace(/[-().]/g, '');
        if (cleaned.startsWith('00')) cleaned = '+' + cleaned.slice(2);
        if (cleaned.startsWith('+')) return cleaned;
        const prefixes = [
            [/^(?:0690|0691|0590)/, '+590'],
            [/^(?:0696|0697|0596)/, '+596'],
            [/^(?:0694|0594)/, '+594'],
            [/^(?:0692|0693|0262)/, '+262'],
            [/^(?:0639|0269)/, '+262'],
            [/^(?:06|07|01|02|03|04|05)/, '+33']
        ];
        for (let i = 0; i < prefixes.length; i++) {
            if (prefixes[i][0].test(cleaned)) return prefixes[i][1] + cleaned.substring(1);
        }
        return cleaned.length >= 9 ? '+' + cleaned : cleaned;
    };

    // Canonical Phone Verification Service (Account Linking via updateUser({ phone }))
    window.LyannPhoneVerificationService = {
        async sendVerificationOtp(rawPhone) {
            const phone = window.normalizeToE164(rawPhone);
            if (!phone || phone.length < 10) {
                return { success: false, error: 'Numéro de téléphone invalide. Exemple : 06 90 12 34 56' };
            }

            if (!window.LYANN_API_CLIENT || !window.LYANN_API_CLIENT.supabase) {
                return { success: false, error: 'Client Supabase indisponible.' };
            }

            try {
                // Update user phone number on existing authenticated account (triggers SMS OTP)
                const { data, error } = await window.LYANN_API_CLIENT.supabase.auth.updateUser({
                    phone: phone
                });

                if (error) {
                    console.warn('[PHONE_VERIFY_SERVICE] updateUser phone error:', error);
                    if (error.code === 'phone_provider_disabled' || error.message.includes('provider') || error.status === 400) {
                        return {
                            success: false,
                            isConfigError: true,
                            error: '⚠️ Fournisseur SMS (Twilio / MessageBird) non configuré dans Supabase Auth (EXTERNAL CONFIG REQUIRED).'
                        };
                    }
                    return { success: false, error: error.message };
                }

                const masked = phone.length > 6 ? `•• •• •• ${phone.slice(-4, -2)} ${phone.slice(-2)}` : phone;
                return { success: true, phone, masked };
            } catch (err) {
                console.error('[PHONE_VERIFY_SERVICE] sendVerificationOtp exception:', err);
                return {
                    success: false,
                    isConfigError: true,
                    error: '⚠️ Fournisseur SMS non configuré dans Supabase.'
                };
            }
        },

        async verifyPhoneToken(phone, token) {
            const normalizedPhone = window.normalizeToE164(phone);
            const cleanToken = (token || '').trim();
            if (!cleanToken || cleanToken.length < 6) {
                return { success: false, error: 'Veuillez saisir le code à 6 chiffres reçu par SMS.' };
            }

            if (!window.LYANN_API_CLIENT || !window.LYANN_API_CLIENT.supabase) {
                return { success: false, error: 'Client Supabase indisponible.' };
            }

            try {
                const { data, error } = await window.LYANN_API_CLIENT.supabase.auth.verifyOtp({
                    phone: normalizedPhone,
                    token: cleanToken,
                    type: 'phone_change'
                });

                if (error) {
                    console.warn('[PHONE_VERIFY_SERVICE] verifyOtp error:', error.message);
                    return { success: false, error: 'Code de vérification incorrect ou expiré. Réessayez.' };
                }

                const user = data?.user || (await window.LYANN_API_CLIENT.supabase.auth.getUser())?.data?.user;
                if (user && user.id) {
                    await window.LYANN_API_CLIENT.supabase
                        .from('profiles')
                        .update({ phone: normalizedPhone, phone_verified: true })
                        .eq('id', user.id);
                }

                return { success: true, user };
            } catch (err) {
                console.error('[PHONE_VERIFY_SERVICE] verifyPhoneToken exception:', err);
                return { success: false, error: err.message };
            }
        }
    };

    // Phone Verification Flow Handler
    window.handlePhoneVerificationSubmit = async function(rawPhoneInput) {
        const raw = (rawPhoneInput || '').trim();
        if (!raw) {
            const msg = 'Veuillez saisir un numéro de téléphone valide.';
            if (window.NotificationService && typeof window.NotificationService.showToast === 'function') {
                window.NotificationService.showToast('warning', msg);
            } else {
                alert(msg);
            }
            return;
        }

        const res = await window.LyannPhoneVerificationService.sendVerificationOtp(raw);

        if (!res.success) {
            if (window.NotificationService && typeof window.NotificationService.showToast === 'function') {
                window.NotificationService.showToast('warning', res.error);
            } else {
                alert(res.error);
            }
            return;
        }

        if (window.NotificationService && typeof window.NotificationService.showToast === 'function') {
            window.NotificationService.showToast('success', `SMS envoyé à ${res.masked}. Saisissez le code à 6 chiffres.`);
        }
    };

    if (!window.__phoneVerifyDelegatorBound__) {
        window.__phoneVerifyDelegatorBound__ = true;
        document.addEventListener('click', function(e) {
            const btn = e.target.closest('.btn-verify-phone, #btnVerifyPhoneAcc');
            if (btn) {
                e.preventDefault();
                const phoneInput = document.getElementById('cpPhone') || document.getElementById('accountPhoneInput');
                const phoneVal = phoneInput ? phoneInput.value : '';
                if (!phoneVal && !phoneInput) {
                    const prompted = prompt('Entrez votre numéro de téléphone (ex: 06 90 12 34 56) :');
                    if (prompted) {
                        window.handlePhoneVerificationSubmit(prompted);
                    }
                } else {
                    window.handlePhoneVerificationSubmit(phoneVal);
                }
            }
        });
    }

    // === FAVORITES UI CONTROLLER & DELEGATOR ===
    window.loadAccountFavoritesSubView = async function(filterType = 'ALL') {
        const container = document.getElementById('favSubViewContainer');
        const badge = document.getElementById('favCountBadge');
        if (!container) return;

        container.innerHTML = '<div style="grid-column: 1 / -1; text-align: center; padding: 24px; color: #64748B;"><i class="ph ph-circle-notch spinner" style="font-size: 1.5rem;"></i> Chargement de vos favoris...</div>';

        let items = [];
        if (window.LyannFavoritesService && typeof window.LyannFavoritesService.getHydratedFavorites === 'function') {
            items = await window.LyannFavoritesService.getHydratedFavorites();
        }

        const totalCount = items.length;
        if (badge) {
            badge.textContent = `(${totalCount})`;
        }

        const filtered = filterType === 'ALL' ? items : items.filter(i => i.entity_type === filterType);

        if (filtered.length === 0) {
            container.innerHTML = `
                <div class="account-v3-empty" style="grid-column: 1 / -1; background:#F8FAFC; border:1.5px dashed #CBD5E1; border-radius:16px; padding:28px 16px; text-align:center;">
                    <i class="ph ph-bookmark-simple" style="font-size:2.2rem; color:#94A3B8; margin-bottom:8px; display:block;"></i>
                    <p style="font-size:0.92rem; color:#475569; margin:0 0 4px 0; font-weight:700;">Aucun favori enregistré dans cette catégorie.</p>
                    <p style="font-size:0.8rem; color:#94A3B8; margin:0;">Enregistrez des Lyanneurs, des besoins ou des publications pour les retrouver ici.</p>
                </div>
            `;
            return;
        }

        container.innerHTML = filtered.map(item => {
            let actionOnClick = '';
            let iconType = 'ph-bookmark-simple';
            let badgeLabel = 'Favori';

            if (item.entity_type === 'PROFILE') {
                actionOnClick = `if (typeof window.closeUserAccountModal === 'function') window.closeUserAccountModal(); if (typeof window.openPublicMemberProfile === 'function') window.openPublicMemberProfile('${item.entity_id}');`;
                badgeLabel = 'Lyanneur';
                iconType = 'ph-user';
            } else if (item.entity_type === 'REQUEST') {
                actionOnClick = `if (typeof window.closeUserAccountModal === 'function') window.closeUserAccountModal(); if (typeof window.openLyannDetailModal === 'function') window.openLyannDetailModal('${item.entity_id}');`;
                badgeLabel = 'Lyann';
                iconType = 'ph-hand-heart';
            } else if (item.entity_type === 'BOKANTAJ_POST') {
                actionOnClick = `if (typeof window.closeUserAccountModal === 'function') window.closeUserAccountModal(); if (typeof window.scrollToPost === 'function') window.scrollToPost('${item.entity_id}');`;
                badgeLabel = 'Publication';
                iconType = 'ph-newspaper';
            }

            const avatarHTML = item.avatar ? `<img src="${window.escapeHtmlAttr(item.avatar)}" onerror="this.src='/default-avatar.svg'" style="width: 44px; height: 44px; border-radius: 50%; object-fit: cover; flex-shrink: 0;">` : `<div style="width: 44px; height: 44px; border-radius: 12px; background: rgba(74, 124, 89, 0.12); color: #4A7C59; display: flex; align-items: center; justify-content: center; font-size: 1.2rem; flex-shrink: 0;"><i class="ph ${iconType}"></i></div>`;

            let extraHTML = '';
            if (item.entity_type === 'REQUEST' && item.statusBadge) {
                extraHTML = `<span class="pill-badge ${item.statusBadge.class || 'badge-open'}" style="font-size:0.72rem; font-weight:700; padding:2px 8px; border-radius:10px; display:inline-block; margin-top:4px;">${item.statusBadge.label || 'Ouvert'}</span>`;
            } else if (item.entity_type === 'BOKANTAJ_POST' && item.mediaUrl) {
                extraHTML = `<img src="${window.escapeHtmlAttr(item.mediaUrl)}" style="width:44px; height:44px; border-radius:8px; object-fit:cover; flex-shrink:0; margin-left:auto;">`;
            }

            return `
                <div class="account-v3-card fav-item-card" data-fav-entity-type="${item.entity_type}" data-fav-entity-id="${item.entity_id}" style="background:#FFF; border:1px solid #E2E8F0; border-radius:16px; padding:14px 16px; display:flex; align-items:center; gap:12px; position:relative; box-shadow: 0 2px 8px rgba(0,0,0,0.03);">
                    ${avatarHTML}
                    <div style="flex:1; min-width:0; cursor:pointer;" onclick="${actionOnClick}">
                        <span style="font-size: 0.72rem; font-weight: 700; color: #4A7C59; text-transform: uppercase; display: block; margin-bottom: 2px;">${badgeLabel}</span>
                        <strong style="font-size:0.94rem; color:#1E293B; display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${window.escapeHtmlAttr(item.title)}</strong>
                        <span style="font-size:0.8rem; color:#64748B; display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${window.escapeHtmlAttr(item.subtitle)}</span>
                        ${extraHTML && item.entity_type === 'REQUEST' ? extraHTML : ''}
                    </div>
                    ${extraHTML && item.entity_type === 'BOKANTAJ_POST' ? extraHTML : ''}
                    <button type="button" class="lyann-favorite-btn btn-fav-toggle is-favorite" data-favorite-type="${item.entity_type}" data-favorite-id="${item.entity_id}" data-fav-type="${item.entity_type}" data-fav-id="${item.entity_id}" data-surface="favorites-view" aria-label="Retirer des favoris" title="Retirer des favoris" style="background:none; border:none; color:#4A7C59; font-size:1.3rem; cursor:pointer; padding:10px; min-width:44px; min-height:44px; display:inline-flex; align-items:center; justify-content:center; position:relative; z-index:20; pointer-events:auto; touch-action:manipulation; -webkit-tap-highlight-color:transparent; flex-shrink:0;">
                        <i class="ph-fill ph-bookmark-simple"></i>
                    </button>
                </div>
            `;
        }).join('');
    };

    window.scrollToPost = function(postId) {
        if (!postId) return;
        const isFeedPage = window.location.pathname.includes('feed.html');
        if (!isFeedPage) {
            window.location.href = `feed.html?post=${postId}`;
            return;
        }
        const targetEl = document.getElementById(postId) || document.querySelector(`[data-target-id="${postId}"]`);
        if (targetEl) {
            targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
            targetEl.style.transition = 'box-shadow 0.4s ease, border-color 0.4s ease';
            const origBorder = targetEl.style.borderColor;
            targetEl.style.borderColor = '#4A7C59';
            targetEl.style.boxShadow = '0 0 0 3px rgba(74, 124, 89, 0.3)';
            setTimeout(() => {
                targetEl.style.borderColor = origBorder;
                targetEl.style.boxShadow = '';
            }, 2500);
        }
    };

    window.syncFavoriteButtonStates = async function() {
        if (!window.LyannFavoritesService || typeof window.LyannFavoritesService.getMyFavorites !== 'function') return;
        const favs = await window.LyannFavoritesService.getMyFavorites();
        const favMap = {};
        if (Array.isArray(favs)) {
            favs.forEach(f => {
                if (f && f.entity_type && f.entity_id) {
                    favMap[`${f.entity_type}:${f.entity_id}`] = true;
                }
            });
        }

        document.querySelectorAll('.lyann-favorite-btn, .btn-fav-toggle').forEach(btn => {
            const type = btn.dataset.favoriteType || btn.dataset.favType;
            const id = btn.dataset.favoriteId || btn.dataset.favId;
            if (!type || !id) return;

            const isFav = !!favMap[`${type}:${id}`];
            if (isFav) {
                btn.classList.add('is-favorite');
                btn.style.color = '#4A7C59';
                btn.innerHTML = '<i class="ph-fill ph-bookmark-simple"></i>';
                btn.setAttribute('aria-label', 'Retirer des favoris');
                btn.setAttribute('title', 'Retirer des favoris');
            } else {
                btn.classList.remove('is-favorite');
                btn.style.color = '#94A3B8';
                btn.innerHTML = '<i class="ph ph-bookmark-simple"></i>';
                btn.setAttribute('aria-label', 'Ajouter aux favoris');
                btn.setAttribute('title', 'Ajouter aux favoris');
            }
        });
    };

    window.addEventListener('lyann_favorites_updated', () => {
        window.syncFavoriteButtonStates();
    });

    if (!window.__favToggleDelegatorBound__) {
        window.__favToggleDelegatorBound__ = true;

        let lastFavoriteTapTime = 0;
        let favGesture = null;
        const FAV_MOVE_PX = 10;

        document.addEventListener('pointerdown', (event) => {
            const btn = event.target.closest('.lyann-favorite-btn, .btn-fav-toggle');
            if (!btn) {
                favGesture = null;
                return;
            }
            favGesture = {
                x: event.clientX,
                y: event.clientY,
                scrollY: window.scrollY,
                moved: false
            };
        }, { capture: true, passive: true });

        document.addEventListener('pointermove', (event) => {
            if (!favGesture || favGesture.moved) return;
            const dx = Math.abs(event.clientX - favGesture.x);
            const dy = Math.abs(event.clientY - favGesture.y);
            if (dx > FAV_MOVE_PX || dy > FAV_MOVE_PX || Math.abs(window.scrollY - favGesture.scrollY) > 2) {
                favGesture.moved = true;
            }
        }, { capture: true, passive: true });

        document.addEventListener('pointercancel', () => {
            if (favGesture) favGesture.moved = true;
        }, { capture: true });

        document.addEventListener('pointerup', () => {
            const snapshot = favGesture;
            setTimeout(() => {
                if (favGesture === snapshot) favGesture = null;
            }, 450);
        }, { capture: true });

        window.addEventListener('scroll', () => {
            if (favGesture) favGesture.moved = true;
        }, { capture: true, passive: true });

        async function handleFavoriteBtnTap(e) {
            const favBtn = e.target.closest('.lyann-favorite-btn, .btn-fav-toggle');
            if (!favBtn) return;

            const keyboardClick = e.type === 'click' && e.detail === 0;
            if (!keyboardClick && favGesture && favGesture.moved) {
                e.preventDefault();
                e.stopPropagation();
                lastFavoriteTapTime = Date.now();
                favGesture = null;
                return;
            }

            // De-duplicate fast touchend -> click events within 350ms
            const now = Date.now();
            if (now - lastFavoriteTapTime < 350) {
                e.preventDefault();
                e.stopPropagation();
                return;
            }
            lastFavoriteTapTime = now;

            e.preventDefault();
            e.stopPropagation();

            const surface = favBtn.dataset.surface || (favBtn.closest('.flash-card') ? 'bokantaj-feed' : favBtn.closest('.talent-card') ? 'search-explorer' : favBtn.closest('#publicMemberProfileModal') ? 'profile-modal' : favBtn.closest('#lyannDetailModal') ? 'lyann-detail' : 'general');
            const type = favBtn.dataset.favoriteType || favBtn.dataset.favType;
            const id = favBtn.dataset.favoriteId || favBtn.dataset.favId;

            if (!type || !id) return;
            if (!await window.LYANN_ROUTER.requireAuthForInteraction('favorite', { entityType: type, entityId: id })) return;
            const currentUserId = window.LYANN_AUTH_STATE.getSnapshot().userId;

            if (favBtn.dataset.favoritePending === 'true') return;

            const previousFavorite = favBtn.classList.contains('is-favorite');
            const nextFavorite = !previousFavorite;

            const paintFavoriteState = (isFavorite) => {
                favBtn.classList.toggle('is-favorite', isFavorite);
                favBtn.style.color = isFavorite ? '#4A7C59' : '#94A3B8';
                favBtn.innerHTML = isFavorite
                    ? '<i class="ph-fill ph-bookmark-simple"></i>'
                    : '<i class="ph ph-bookmark-simple"></i>';
                favBtn.setAttribute('aria-label', isFavorite ? 'Retirer des favoris' : 'Ajouter aux favoris');
                favBtn.setAttribute('title', isFavorite ? 'Retirer des favoris' : 'Ajouter aux favoris');
                favBtn.setAttribute('aria-pressed', isFavorite ? 'true' : 'false');
            };

            // OPTIMISTIC FAVORITE UI: paint before network round-trip.
            paintFavoriteState(nextFavorite);
            favBtn.dataset.favoritePending = 'true';

            try {
                const res = await window.LyannFavoritesService.toggleFavorite(type, id);

                console.log(`[FavoriteMutation] operation=${res.operation || 'UNKNOWN'} table=user_favorites userId=${currentUserId || 'UNKNOWN'} entityType=${type} entityId=${id} result=${res.success ? 'SUCCESS' : 'ERROR'} errorCode=${res.errorCode || 'NONE'} errorMessage=${res.error || 'NONE'} insertedRowId=${res.data?.id || 'NONE'}`);

                if (!res.success) {
                    paintFavoriteState(previousFavorite);
                    if (window.NotificationService && typeof window.NotificationService.showToast === 'function') {
                        window.NotificationService.showToast('warning', res.error || "Impossible de modifier vos favoris.");
                    } else if (typeof window.lyannAlert === 'function') {
                        window.lyannAlert(res.error || "Impossible de modifier vos favoris.");
                    }
                    return;
                }

                const serverFavorite = res.operation === 'ADD';
                paintFavoriteState(serverFavorite);

                if (window.NotificationService && typeof window.NotificationService.showToast === 'function') {
                    window.NotificationService.showToast(serverFavorite ? 'success' : 'info', serverFavorite ? 'Ajouté à vos favoris.' : 'Retiré de vos favoris.');
                }

                if (document.getElementById('favSubViewContainer')) {
                    const activeFilter = document.querySelector('.fav-tab-btn.active')?.dataset.favFilter || 'ALL';
                    window.loadAccountFavoritesSubView(activeFilter);
                }
            } catch (err) {
                console.error('[FavoriteTap] Toggle error:', err);
                paintFavoriteState(previousFavorite);
            } finally {
                delete favBtn.dataset.favoritePending;
            }
        }

        // Bind delegator with capture: true on both touchend and click for immediate iOS WebKit response
        document.addEventListener('touchend', handleFavoriteBtnTap, { passive: false, capture: true });
        document.addEventListener('click', handleFavoriteBtnTap, { capture: true });

        // Tab filter delegator for Account Center Favorites SubView
        document.addEventListener('click', async function(e) {
            const filterBtn = e.target.closest('.fav-tab-btn');
            if (filterBtn) {
                e.preventDefault();
                document.querySelectorAll('.fav-tab-btn').forEach(b => {
                    b.classList.remove('active');
                    b.style.background = '#FFF';
                    b.style.color = '#475569';
                });
                filterBtn.classList.add('active');
                filterBtn.style.background = '#1E293B';
                filterBtn.style.color = '#FFF';
                const filter = filterBtn.dataset.favFilter || 'ALL';
                window.loadAccountFavoritesSubView(filter);
            }
        }, { capture: true });
    }

    let authInitializationComplete = false;

    // ABSOLUTE AUTH CONTRACT: Supabase Auth Session is the ONLY source of truth.
    async function getActiveSupabaseSession() {
        if (!window.LYANN_API_CLIENT || !window.LYANN_API_CLIENT.supabase) {
            console.log('[AUTH_TRACE] getSession result: no Supabase client available');
            console.log('[AUTH_REAL] getSession session exists = false');
            console.log('[AUTH_REAL] getSession user id = null');
            if (window.__LYANN_AUTH_REAL__) {
                window.__LYANN_AUTH_REAL__.hasSession = false;
                window.__LYANN_AUTH_REAL__.userId = null;
            }
            return null;
        }
        if (window.LYANN_SESSION && typeof window.LYANN_SESSION.getSnapshot === 'function') {
            const snap = window.LYANN_SESSION.getSnapshot();
            if (snap.status === 'ready' && snap.session && snap.session.user) {
                return snap.session;
            }
        }
        try {
            const { data, error } = await window.LYANN_API_CLIENT.supabase.auth.getSession();
            const session = data?.session;
            const isValid = !!(session && session.user && !error);
            console.log('[AUTH_TRACE] getSession result:', {
                hasSession: isValid,
                userId: session?.user?.id || null,
                email: session?.user?.email || null
            });
            console.log('[AUTH_REAL] getSession session exists = ' + isValid);
            console.log('[AUTH_REAL] getSession user id = ' + (session?.user?.id || 'null'));
            if (window.__LYANN_AUTH_REAL__) {
                window.__LYANN_AUTH_REAL__.hasSession = isValid;
                window.__LYANN_AUTH_REAL__.userId = session?.user?.id || null;
            }
            return isValid ? session : null;
        } catch (err) {
            console.warn('[AUTH_TRACE] getSession error:', err);
            console.log('[AUTH_REAL] getSession session exists = false');
            console.log('[AUTH_REAL] getSession user id = null');
            if (window.__LYANN_AUTH_REAL__) {
                window.__LYANN_AUTH_REAL__.hasSession = false;
                window.__LYANN_AUTH_REAL__.userId = null;
            }
            return null;
        }
    }
    window.getActiveSupabaseSession = getActiveSupabaseSession;

    // PROTECTED ROUTE GATE: Require valid Supabase session before allowing access
    async function requireAuthSession(actionName = 'protected action') {
        const session = await getActiveSupabaseSession();
        if (!session || !session.user) {
            console.log(`[AUTH_TRACE] protected route gate: DENIED for '${actionName}' - valid session required.`);
            console.log('[AUTH_REAL] requireAuthSession result = deny');
            window.CURRENT_USER_ID = null;
            window.LYANN_CURRENT_USER = null;
            document.body.classList.remove('user-is-logged-in');
            syncDrawerAuthState(false, null);
            if (typeof window.openLoginModal === 'function') {
                window.openLoginModal();
            } else {
                document.querySelector('.open-login-trigger')?.click();
            }
            return null;
        }
        console.log(`[AUTH_TRACE] protected route gate: GRANTED for '${actionName}' (userId: ${session.user.id}).`);
        console.log('[AUTH_REAL] requireAuthSession result = allow');
        return session;
    }
    window.requireAuthSession = requireAuthSession;

    // Synchronize Hamburger Drawer & Header elements based strictly on verified session state
    function syncDrawerAuthState(isLoggedIn, profileData) {
        const drawerUserName = document.getElementById('drawerUserName');
        const drawerUserBadge = document.getElementById('drawerUserBadge');
        const drawerUserAvatar = document.getElementById('drawerUserAvatar');
        
        console.log('[AUTH_TRACE] drawer state update:', { isLoggedIn, profileId: profileData?.id || null });

        if (isLoggedIn && profileData) {
            const nameStr = window.formatPublicName ? window.formatPublicName(profileData, null, 'Membre LYANN') : (profileData.first_name || 'Membre LYANN');

            if (drawerUserName) drawerUserName.textContent = nameStr;

            // Render drawer badge ONLY IF real backend data verifies it
            if (drawerUserBadge) {
                if (['tdktfbtqceldlaeqjtow','bmbmdnytctdxktwjmmqn'].includes(window.LYANN_SUPABASE_LOCK)) {
                    const label = window.LYANN_PLANS?.badgeLabel(profileData) || '';
                    drawerUserBadge.textContent = label;
                    drawerUserBadge.style.display = label ? 'inline-flex' : 'none';
                } else if (profileData.is_pro || profileData.is_pro_verified || profileData.pro_verification_status === 'verified') {
                    drawerUserBadge.innerHTML = '<span class="account-v3-badge account-v3-badge-pro"><i class="ph-fill ph-seal-check"></i> PRO</span>';
                    drawerUserBadge.style.display = 'inline-flex';
                } else if (profileData.is_verified || profileData.verification_status === 'verified') {
                    drawerUserBadge.innerHTML = '<span class="account-v3-badge account-v3-badge-verified"><i class="ph-fill ph-seal-check"></i> Profil vérifié</span>';
                    drawerUserBadge.style.display = 'inline-flex';
                } else {
                    drawerUserBadge.textContent = '';
                    drawerUserBadge.style.display = 'none';
                }
            }

            if (drawerUserAvatar) {
                drawerUserAvatar.src = window.resolveLyannAvatarSrc(profileData.avatar_url);
            }
        } else if (isLoggedIn) {
            if (drawerUserName && (!drawerUserName.textContent.trim() || drawerUserName.textContent === 'Connexion / Inscription')) {
                drawerUserName.textContent = 'Mon compte';
            }
        } else {
            if (drawerUserName) drawerUserName.textContent = 'Connexion / Inscription';
            if (drawerUserBadge) {
                drawerUserBadge.textContent = '';
                drawerUserBadge.style.display = 'none';
            }
            if (drawerUserAvatar) {
                drawerUserAvatar.src = "data:image/svg+xml,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%20viewBox%3D%220%200%20100%20100%22%20width%3D%22100%22%20height%3D%22100%22%3E%3Ccircle%20cx%3D%2250%22%20cy%3D%2250%22%20r%3D%2250%22%20fill%3D%22%23FAF7F2%22%2F%3E%3Ccircle%20cx%3D%2250%22%20cy%3D%2250%22%20r%3D%2248%22%20fill%3D%22%23EBF2ED%22%20stroke%3D%22rgba(74%2C124%2C89%2C0.25)%22%20stroke-width%3D%222%22%2F%3E%3Ccircle%20cx%3D%2250%22%20cy%3D%2238%22%20r%3D%2216%22%20fill%3D%22%234A7C59%22%2F%3E%3Cpath%20d%3D%22M%2022%2084%20C%2022%2066%2C%2034%2058%2C%2050%2058%20C%2066%2058%2C%2078%2066%2C%2078%2084%20Z%22%20fill%3D%22%234A7C59%22%2F%3E%3C%2Fsvg%3E";
            }
        }
    }
    window.syncDrawerAuthState = syncDrawerAuthState;

    let headerAuthGeneration = 0;
    async function updateHeaderAuthState() {
        const generation = ++headerAuthGeneration;
        const session = await getActiveSupabaseSession();
        if (generation !== headerAuthGeneration) return;
        const isLoggedIn = !!session;
        const userId = session?.user?.id || null;

        const welcomeScreenEl = document.querySelector('.app-welcome-screen');
        const loginModalEl = document.getElementById('loginModal');
        const loginModalVisible = loginModalEl ? (loginModalEl.classList.contains('active') || loginModalEl.style.display === 'block') : false;

        console.log('[AUTH_TRACE] updateHeaderAuthState:', {
            isLoggedIn,
            userId,
            initializationComplete: authInitializationComplete,
            nativeWelcomeVisible: !!welcomeScreenEl,
            loginModalVisible: loginModalVisible,
            pathname: window.location.pathname
        });

        if (isLoggedIn && userId) {
            document.body.classList.add('user-is-logged-in');
            const freeCta = document.querySelector('[data-plan-cta="FREE"]');
            if (freeCta) freeCta.textContent = 'Offre actuelle';
            document.querySelectorAll('.app-welcome-screen').forEach(el => el.remove());
            try { localStorage.removeItem('lyann_guest_browse'); } catch (e) {}
            window.CURRENT_USER_ID = userId;

            if (loginModalEl) {
                loginModalEl.classList.remove('active');
                loginModalEl.style.display = 'none';
            }
            const onboardingModalEl = document.getElementById('onboardingModal');
            if (onboardingModalEl) {
                onboardingModalEl.classList.remove('active');
                onboardingModalEl.style.display = 'none';
            }
            document.body.style.overflow = '';

            if (typeof safeStorage !== 'undefined') {
                safeStorage.setItem('lyan_user_logged_in', 'true');
                safeStorage.setItem('lyan_user_id', userId);
            }
            localStorage.setItem('lyan_user_logged_in', 'true');
            localStorage.setItem('lyan_user_id', userId);

            const profileData = await loadAndApplyUserProfile(userId, session);
            if (generation !== headerAuthGeneration) return;
            const voluntaryLegalRead = /(?:^|\/)(legal|confidentialite)\.html$/i.test(window.location.pathname || '');
            if (!voluntaryLegalRead && typeof window.lyannEnsureCguAcceptance === 'function') {
                const accepted = await window.lyannEnsureCguAcceptance(profileData);
                if (!accepted || generation !== headerAuthGeneration) return;
            }
            if (!voluntaryLegalRead && typeof window.lyannEnsureAdultDeclaration === 'function') {
                const adult = await window.lyannEnsureAdultDeclaration(profileData);
                if (!adult || generation !== headerAuthGeneration) return;
            }
            if (typeof window.__lyannBoot === 'function') window.__lyannBoot('profile');
            syncDrawerAuthState(true, profileData);

            if (isNativePlatform()) {
                const path = window.location.pathname;
                const isHome = isLegacyHomePath(path);
                const hasDeepLink = window.location.search && /[?&](view|action|post_id|chat)=/.test(window.location.search);
                if (typeof window.ensureDeterministicAppHeader === 'function') {
                    window.ensureDeterministicAppHeader();
                }
                if (isHome && !hasDeepLink && !window.LYANN_ROUTER?.hasAuthIntent?.()) {
                    window.location.replace('discover.html' + (window.location.search || '') + (window.location.hash || ''));
                }
            }
        } else {
            document.body.classList.remove('user-is-logged-in');
            const freeCta = document.querySelector('[data-plan-cta="FREE"]');
            if (freeCta) freeCta.textContent = 'Commencer gratuitement';
            window.CURRENT_USER_ID = null;
            window.LYANN_CURRENT_USER = null;
            window.LYANN_CURRENT_USER_PROFILE = null;
            window.LYANN_BOKANTAJ_PLACE?.choose('all', 'logout');

            try {
                if (typeof safeStorage !== 'undefined') {
                    safeStorage.removeItem('lyan_user_logged_in');
                    safeStorage.removeItem('lyan_user_id');
                    safeStorage.removeItem('lyan_user_profile');
                }
                localStorage.removeItem('lyan_user_logged_in');
                localStorage.removeItem('lyan_user_id');
                localStorage.removeItem('lyan_user_profile');
            } catch(e) {}

            syncDrawerAuthState(false, null);

            document.querySelectorAll('.app-welcome-screen').forEach((el) => el.remove());
            // Without a session the native app shows only the welcome slides, so the tab bar is removed.
            // The website never loads the mobile gate, and a public classification no longer exists there.
            const guestPath = window.location.pathname || '';
            const guestKind = window.LYANN_MOBILE_AUTH && typeof window.LYANN_MOBILE_AUTH.classifyPath === 'function'
                ? window.LYANN_MOBILE_AUTH.classifyPath(guestPath)
                : '';
            const keepVisitorTabs = typeof isNativePlatform === 'function' && isNativePlatform() && guestKind === 'public';
            if (!keepVisitorTabs) {
                document.querySelector('.mobile-bottom-nav')?.remove();
                document.body.classList.remove('has-member-nav');
            } else if (!document.querySelector('.mobile-bottom-nav') && typeof injectMobileInterface === 'function') {
                injectMobileInterface();
            }

            const nameEls = document.querySelectorAll('.user-name-display, #accountUserName, #accountModalName, #drawerUserName, #profileUserName, #quickProfileName, #publicMemberName');
            nameEls.forEach(el => {
                if (el) el.textContent = 'Connexion / Inscription';
            });
            const firstNameEls = document.querySelectorAll('#overviewFirstName');
            firstNameEls.forEach(el => {
                if (el) el.textContent = 'Membre';
            });

            const selfBadges = document.querySelectorAll('#accountModalBadge, #drawerUserBadge');
            selfBadges.forEach(b => {
                if (b) { b.textContent = ''; b.style.display = 'none'; }
            });

            const kpiRatingVal = document.getElementById('accountKpiRating');
            const kpiMissionsVal = document.getElementById('accountKpiMissions');
            const kpiDemandesVal = document.getElementById('accountKpiDemandes');
            const kpiRevenueVal = document.getElementById('accountKpiRevenue');
            const kpiExpensesVal = document.getElementById('accountKpiExpenses');
            const kpiAvailBalVal = document.getElementById('accountKpiAvailableBalance');
            const kpiPendBalVal = document.getElementById('accountKpiPendingBalance');

            if (kpiRatingVal) kpiRatingVal.textContent = '0.0 ★';
            if (kpiMissionsVal) kpiMissionsVal.textContent = '0';
            if (kpiDemandesVal) kpiDemandesVal.textContent = '0';
            if (kpiRevenueVal) kpiRevenueVal.textContent = '0,00 €';
            if (kpiExpensesVal) kpiExpensesVal.textContent = '0,00 €';
            if (kpiAvailBalVal) kpiAvailBalVal.textContent = '0,00 €';
            if (kpiPendBalVal) kpiPendBalVal.textContent = '0,00 €';
        }
    }

    let lyannResumeAttempted = false;
    async function resumeSavedConversation(event, session) {
        const api = window.LYANN_CONVERSATION_RESUME;
        if (!api) return;
        let stored = null;
        try { stored = JSON.parse(localStorage.getItem('lyann_last_active_contact') || 'null'); } catch (_) {}
        let leftForNavigation = false;
        try { leftForNavigation = sessionStorage.getItem('lyann_resume_hold') === '1'; } catch (_) {}
        const plan = api.resumePlan({
            event: event,
            sessionUserId: session && session.user && session.user.id,
            conversationOpen: document.body.classList.contains('chat-conversation-open'),
            alreadyAttempted: lyannResumeAttempted,
            leftForNavigation: leftForNavigation,
            explicitEntry: typeof api.explicitEntry === 'function' && api.explicitEntry(window.location.search, window.location.hash),
            stored: stored
        });
        if (plan.action === 'clear') {
            try { localStorage.removeItem('lyann_last_active_contact'); } catch (_) {}
            return;
        }
        if (plan.action !== 'verify') return;
        const messaging = window.LYANN_MESSAGING;
        const listConversations = window.LYANN_MESSAGING_REPOSITORY && window.LYANN_MESSAGING_REPOSITORY.listConversations;
        if (typeof listConversations !== 'function') return;
        lyannResumeAttempted = true;
        let rows = [];
        try {
            rows = await listConversations(session.user.id, { fresh: true });
        } catch (_) {
            return;
        }
        const access = api.accessPlan(plan.contact, rows, window.LYANN_SUPPORT_USER_ID || null);
        const openList = async () => {
            try { localStorage.removeItem('lyann_last_active_contact'); } catch (_) {}
            try { await messaging?.openList?.(); } catch (_) {}
        };
        if (access.action !== 'open' || !messaging || typeof messaging.openConversation !== 'function' || api.resumeTriggersPayment(access.payload)) {
            await openList();
            return;
        }
        try {
            const opened = await messaging.openConversation(access.payload);
            if (opened === false) await openList();
        } catch (_) {
            await openList();
        }
    }

    // Subscribe to Supabase Auth Changes
    if (window.LYANN_API_CLIENT && window.LYANN_API_CLIENT.supabase) {
        window.LYANN_API_CLIENT.supabase.auth.onAuthStateChange(async (event, session) => {
            const userId = session?.user?.id || null;
            console.log('[AUTH_TRACE] onAuthStateChange event:', event, '| hasSession:', !!session, '| userId:', userId);
            console.log('[AUTH_REAL] event = ' + event + ' | session = ' + !!session + ' | userId = ' + (userId || 'null'));

            if (window.__LYANN_AUTH_REAL__) {
                window.__LYANN_AUTH_REAL__.lastAuthEvent = event;
                window.__LYANN_AUTH_REAL__.hasSession = !!session;
                window.__LYANN_AUTH_REAL__.userId = userId;
            }

            if (event === 'PASSWORD_RECOVERY' && typeof window.openLyannPasswordRecovery === 'function') {
                window.openLyannPasswordRecovery();
            }

            if (event === 'INITIAL_SESSION') {
                console.log('[AUTH_REAL] INITIAL_SESSION processed. sessionPresent = ' + !!session);
                authInitializationComplete = true;
                if (typeof window.__lyannBoot === 'function') window.__lyannBoot('session');
                if (session && session.user) {
                    window.CURRENT_USER_ID = session.user.id;
                    const headerTask = updateHeaderAuthState();
                    if (window.LYANN_PUSH && typeof window.LYANN_PUSH.sync === 'function') {
                        window.LYANN_PUSH.sync();
                    }
                    const openedFromPush = window.LYANN_PUSH && typeof window.LYANN_PUSH.openPending === 'function'
                        ? window.LYANN_PUSH.openPending() === true
                        : false;
                    const resumeTask = openedFromPush ? Promise.resolve() : resumeSavedConversation(event, session);
                    await Promise.all([headerTask, resumeTask]);
                } else {
                    await updateHeaderAuthState();
                }
            } else if (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') {
                console.log('[AUTH_REAL] SIGNED_IN / SESSION_ACTIVE processed. userId = ' + (userId || 'null'));
                authInitializationComplete = true;
                if (session && session.user) {
                    window.CURRENT_USER_ID = session.user.id;
                }
                await updateHeaderAuthState();
                if (window.LYANN_PUSH && typeof window.LYANN_PUSH.sync === 'function') {
                    window.LYANN_PUSH.sync();
                }
                if (window.LYANN_PUSH && typeof window.LYANN_PUSH.openPending === 'function') {
                    window.LYANN_PUSH.openPending();
                }
            } else if (event === 'SIGNED_OUT') {
                console.log('[AUTH_REAL] SIGNED_OUT explicitly processed.');
                authInitializationComplete = true;
                window.CURRENT_USER_ID = null;
                window.LYANN_CURRENT_USER = null;
                if (window.LYANN_PUSH && typeof window.LYANN_PUSH.discard === 'function') {
                    window.LYANN_PUSH.discard();
                }
                try { window.LYANN_MESSAGING?.close?.(); } catch (_) {}
                window.LYANN_ACTIVE_CHAT_CONTACT = null;
                try { localStorage.removeItem('lyann_last_active_contact'); } catch (_) {}
                await updateHeaderAuthState();
                if (typeof isNativePlatform === 'function' && isNativePlatform()) {
                    const path = window.location.pathname;
                    const kind = window.LYANN_MOBILE_AUTH && typeof window.LYANN_MOBILE_AUTH.classifyPath === 'function'
                        ? window.LYANN_MOBILE_AUTH.classifyPath(path)
                        : '';
                    const isHome = isLegacyHomePath(path);
                    // After a logout the app returns to the welcome slides (the mobile gate does the same for a public
                    // page). A private page, including Bokantaj, never falls back to Découvrir as a visitor.
                    if (!isHome && kind !== 'guest-entry' && kind !== 'open') {
                        window.location.replace('bienvenue.html');
                    }
                }

                const userAccountModal = document.getElementById('userAccountModal');
                if (userAccountModal) {
                    userAccountModal.classList.remove('active');
                    userAccountModal.style.display = 'none';
                }
            }
        });
    }

    // Canonical Auth Bootstrap on startup
    (async function bootstrapAuth() {
        authInitializationComplete = false;
        console.log('[AUTH_TRACE] bootstrapAuth: initiating getActiveSupabaseSession...');
        const session = await getActiveSupabaseSession();
        console.log('[AUTH_TRACE] INITIAL_SESSION bootstrap getSession:', { hasSession: !!session, userId: session?.user?.id || null });
        authInitializationComplete = true;
        await updateHeaderAuthState();
    })();

    const accountLogoutBtn = document.getElementById('accountLogoutBtn');
    if (accountLogoutBtn) {
        
        accountLogoutBtn.addEventListener('click', () => {
            window.lyannConfirm('Êtes-vous sûr de vouloir vous déconnecter de votre espace LYANN ?').then(async confirmed => { 
                if (confirmed) {
                    if (window.LYANN_API_CLIENT && window.LYANN_API_CLIENT.supabase) {
                        await window.LYANN_API_CLIENT.logout();
                    }
                    safeStorage.setItem('lyan_user_logged_in', 'false');
                    await updateHeaderAuthState();
                    if (userAccountModal) userAccountModal.classList.remove('active');
                    document.body.style.overflow = '';
                    window.lyannAlert('🚪 Vous êtes désormais déconnecté. Les boutons Connexion & S\'inscrire sont de nouveau affichés.');
                }
            });
        });
    }

    // Initialisation au chargement de la page
    updateHeaderAuthState();

    // ==========================================================================
    // SYSTÈME DE TAG UTILISATEUR (@mention) & AUTOCOMPLÉTION
    // ==========================================================================
    function setupMentionAutocomplete(inputEl) {
        if (!inputEl) return;

        let dropdown = document.createElement('div');
        dropdown.className = 'mention-autocomplete-dropdown';
        document.body.appendChild(dropdown);

        inputEl.addEventListener('input', () => {
            const val = inputEl.value;
            const cursorPos = inputEl.selectionStart;
            const textBeforeCursor = val.slice(0, cursorPos);
            const lastAtPos = textBeforeCursor.lastIndexOf('@');

            if (lastAtPos !== -1 && lastAtPos < cursorPos) {
                const query = textBeforeCursor.slice(lastAtPos + 1).toLowerCase();
                const matchedMembers = LYANN_MEMBERS.filter(m => 
                    m.name.toLowerCase().includes(query) || m.role.toLowerCase().includes(query)
                );

                if (matchedMembers.length > 0) {
                    const rect = inputEl.getBoundingClientRect();
                    dropdown.style.top = `${window.scrollY + rect.bottom + 4}px`;
                    dropdown.style.left = `${window.scrollX + rect.left}px`;
                    dropdown.style.display = 'block';

                    dropdown.innerHTML = matchedMembers.map(m => `
                        <div class="mention-autocomplete-item" data-member-name="${m.name}">
                            <img src="${m.avatar}" alt="${m.name}" class="mention-item-avatar">
                            <div>
                                <div class="mention-item-name">@${m.name.replace(/\s+/g, '_')}</div>
                                <div class="mention-item-role">${m.role} • ${m.city}</div>
                            </div>
                        </div>
                    `).join('');

                    dropdown.querySelectorAll('.mention-autocomplete-item').forEach(item => {
                        item.addEventListener('click', () => {
                            const name = item.dataset.memberName;
                            const tagText = `@${name.replace(/\s+/g, '_')} `;
                            inputEl.value = val.slice(0, lastAtPos) + tagText + val.slice(cursorPos);
                            dropdown.style.display = 'none';
                            inputEl.focus();
                        });
                    });
                    return;
                }
            }
            dropdown.style.display = 'none';
        });

        document.addEventListener('click', (e) => {
            if (!dropdown.contains(e.target) && e.target !== inputEl) {
                dropdown.style.display = 'none';
            }
        });
    }

    // Attach mention autocomplete to main text inputs
    document.querySelectorAll('#flashContentInput, #chatInputField, #searchInput, #modalSearchInput, .modal-input').forEach(el => {
        setupMentionAutocomplete(el);
    });

    // Helper to parse @mentions into clickable tags in rendered content
    function parseMentionsInText(text) {
        if (!text) return '';
        return text.replace(/@([A-Za-z0-9_À-ÿ-]+)/g, (match, username) => {
            const cleanName = username.replace(/_/g, ' ');
            const matched = LYANN_MEMBERS.find(m => m.name.toLowerCase().includes(cleanName.toLowerCase()));
            const memberId = matched ? matched.id : 1;
            return `<a href="#" class="user-mention-tag trigger-quick-profile" data-member-id="${memberId}">${match}</a>`;
        });
    }

    // ==========================================================================
    // LOGIQUE BOUTON "🤝 LYANNER" & RACCOURCIS WHATSAPP / PHONE
    // ==========================================================================
    const lyannedConfirmationModal = document.getElementById('lyannedConfirmationModal');
    const closeLyannedModalBtn = document.getElementById('closeLyannedModalBtn');
    const lyannedMemberName = document.getElementById('lyannedMemberName');
    const whatsappShortcutBtn = document.getElementById('whatsappShortcutBtn');
    const phoneShortcutBtn = document.getElementById('phoneShortcutBtn');

    if (closeLyannedModalBtn) {
        closeLyannedModalBtn.addEventListener('click', () => {
            if (lyannedConfirmationModal) lyannedConfirmationModal.classList.remove('active');
        });
    }

    function triggerLyannerDeal(memberName = 'Prestataire LYANN', phone = '+590690001122') {
        if (lyannedMemberName) lyannedMemberName.textContent = memberName;

        if (whatsappShortcutBtn) {
            const encodedMsg = encodeURIComponent(`Bonjour ${memberName} ! Nous sommes Lyannés sur LYANN pour nos travaux / échanges.`);
            whatsappShortcutBtn.href = `https://wa.me/${phone.replace(/[^0-9]/g, '')}?text=${encodedMsg}`;
        }

        if (phoneShortcutBtn) {
            phoneShortcutBtn.href = `tel:${phone}`;
        }

        // Ajout à l'historique Mes LYANN
        const tabLyannHistory = document.getElementById('tab-account-lyann');
        if (tabLyannHistory) {
            const newItem = document.createElement('div');
            newItem.className = 'lyann-history-item';
            newItem.innerHTML = `
                <div class="lyann-history-info">
                    <div class="lyann-history-icon"><i class="ph ph-handshake"></i></div>
                    <div>
                        <div class="lyann-history-title">Accord LYANN conclu — ${memberName}</div>
                        <div class="lyann-history-sub">Mise en relation directe • À l'instant</div>
                    </div>
                </div>
                <span class="pill-badge pill-green">Lyannés 🤝</span>
            `;
            tabLyannHistory.appendChild(newItem);
        }

        if (chatModal) chatModal.classList.remove('active');
        if (quickProfileModal) quickProfileModal.classList.remove('active');
        if (lyannedConfirmationModal) lyannedConfirmationModal.classList.add('active');
    }

    document.querySelectorAll('.trigger-lyanner-deal, #chatLyannerBtn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            const activeName = chatHeaderName ? chatHeaderName.textContent : 'Prestataire LYANN';
            triggerLyannerDeal(activeName);
        });
    });

    // Écouteurs de Gestion des Bots IA sur le Web
    document.querySelectorAll('.btn-approve-ai').forEach(btn => {
        btn.addEventListener('click', () => {
            const postId = btn.getAttribute('data-post-id');
            window.lyannConfirm('Approuver cette publication IA et la diffuser immédiatement sur Bokantaj public ?').then(confirmed => { if (confirmed) {
                if (window.LYANN_AI_ECOSYSTEM) {
                    window.LYANN_AI_ECOSYSTEM.approvePendingPost(postId);
                }
                const item = btn.closest('.web-ai-pending-item');
                if (item) item.remove();
                window.lyannAlert('✅ Publication IA approuvée et diffusée en direct sur Bokantaj !');
            }});
        });
    });

    document.querySelectorAll('.btn-reject-ai').forEach(btn => {
        btn.addEventListener('click', () => {
            const postId = btn.getAttribute('data-post-id');
            window.lyannConfirm('Rejeter et supprimer cette proposition de contenu IA ?').then(confirmed => { if (confirmed) {
                if (window.LYANN_AI_ECOSYSTEM) {
                    window.LYANN_AI_ECOSYSTEM.rejectPendingPost(postId);
                }
                const item = btn.closest('.web-ai-pending-item');
                if (item) item.remove();
                window.lyannAlert('🚫 Proposition IA rejetée.');
            }});
        });
    });

    document.querySelectorAll('.btn-toggle-agent').forEach(btn => {
        btn.addEventListener('click', () => {
            const agentId = btn.getAttribute('data-agent-id');
            if (window.LYANN_AI_ECOSYSTEM) {
                const newStatus = window.LYANN_AI_ECOSYSTEM.toggleAgentStatus(agentId);
                if (newStatus === 'PAUSED') {
                    btn.textContent = 'Reprendre ▶️';
                    window.lyannAlert(`⏸️ Agent IA mis en pause avec succès.`);
                } else {
                    btn.textContent = 'Pause ⏸️';
                    window.lyannAlert(`▶️ Agent IA réactivé.`);
                }
            }
        });
    });

    // System Toast Notification
    function showLyanToast(message, icon = '✨') {
        if (typeof window.lyannToast === 'function') {
            window.lyannToast(message, icon === '⚠️' || icon === '❌' ? 'warning' : 'success');
            return;
        }
        let toastContainer = document.getElementById('lyanToastContainer');
        if (!toastContainer) {
            toastContainer = document.createElement('div');
            toastContainer.id = 'lyanToastContainer';
            toastContainer.style.cssText = `
                position: fixed;
                bottom: 24px;
                right: 24px;
                z-index: 9999;
                display: flex;
                flex-direction: column;
                gap: 10px;
                pointer-events: none;
            `;
            document.body.appendChild(toastContainer);
        }

        const toast = document.createElement('div');
        toast.style.cssText = `
            background: #1E2822;
            color: #FAF7F2;
            padding: 14px 20px;
            border-radius: 9999px;
            font-weight: 700;
            font-size: 0.88rem;
            box-shadow: 0 10px 30px rgba(0,0,0,0.25);
            display: flex;
            align-items: center;
            gap: 10px;
            opacity: 0;
            transform: translateY(20px);
            transition: all 0.35s cubic-bezier(0.25, 1, 0.5, 1);
            border: 1px solid rgba(255,255,255,0.15);
            pointer-events: auto;
        `;
        toast.innerHTML = `<span>${icon}</span> <span>${message}</span>`;
        toastContainer.appendChild(toast);

        requestAnimationFrame(() => {
            toast.style.opacity = '1';
            toast.style.transform = 'translateY(0)';
        });

        setTimeout(() => {
            toast.style.opacity = '0';
            toast.style.transform = 'translateY(20px)';
            setTimeout(() => toast.remove(), 400);
        }, 3200);
    }
    window.showLyanToast = showLyanToast;

    // Navbar Scroll Listener (Transparent at Top -> Opaque Fixed Sticky on Scroll)
    function updateNavbarScrollState() {
        const navbar = document.querySelector('.navbar') || document.querySelector('.bokantaj-native-header');
        if (navbar) {
            if (window.scrollY > 20) {
                navbar.classList.add('scrolled');
            } else {
                navbar.classList.remove('scrolled');
            }
        }
    }
    window.addEventListener('scroll', updateNavbarScrollState, { passive: true });
    updateNavbarScrollState();

    // Global Logout Handler ("Se déconnecter")
    document.addEventListener('click', async (e) => {
        const logoutBtn = e.target.closest('.btn-logout-trigger, .nav-logout-btn, .drawer-logout-btn');
        if (logoutBtn) {
            e.preventDefault();

            if (typeof window.closeLyannHamburgerDrawer === 'function') window.closeLyannHamburgerDrawer();
            const userAccountModal = document.getElementById('userAccountModal');
            if (userAccountModal) {
                userAccountModal.classList.remove('active');
                userAccountModal.style.display = 'none';
            }
            const ownProfile = document.getElementById('publicMemberProfileModal');
            if (ownProfile) {
                ownProfile.classList.remove('active');
                ownProfile.style.display = 'none';
            }

            try {
                if (typeof safeStorage !== 'undefined') {
                    safeStorage.removeItem('lyan_user_logged_in');
                    safeStorage.removeItem('lyan_user_id');
                    safeStorage.removeItem('lyan_user_profile');
                }
                localStorage.removeItem('lyan_user_logged_in');
                localStorage.removeItem('lyan_user_id');
                localStorage.removeItem('lyan_user_profile');
                sessionStorage.clear();
            } catch (err) {}

            if (window.LYANN_API_CLIENT && window.LYANN_API_CLIENT.supabase) {
                try {
                    await window.LYANN_API_CLIENT.signOut();
                } catch (err) {}
            }

            document.body.classList.remove('user-is-logged-in');
            if (typeof updateHeaderAuthState === 'function') {
                await updateHeaderAuthState();
            }

            if (window.NotificationService) {
                window.NotificationService.showToast('info', 'Vous avez été déconnecté.');
            } else if (typeof showLyanToast === 'function') {
                showLyanToast('info', 'Déconnexion réussie');
            }

            if (!isLegacyHomePath(window.location.pathname)) {
                setTimeout(() => {
                    window.location.href = 'index.html';
                }, 300);
            }
        }
    });

    // ==========================================================================
    // BOUTON FLOTTANT DE MESSAGERIE (BOKANTAJ) & SYSTÈME DE NOTIFICATIONS
    // ==========================================================================
    // 1. Bouton Flottant Messagerie (en bas à droite)
    const floatingChat = document.createElement('div');
    floatingChat.className = 'floating-chat-badge';
    floatingChat.title = 'Ouvrir Bokantaj (Messagerie)';
    floatingChat.innerHTML = `
        <i class="ph ph-chat-circle-dots"></i>
        <span class="floating-chat-badge-notif" id="floatingChatNotif"></span>
    `;
    document.body.appendChild(floatingChat);

    floatingChat.addEventListener('click', () => {
        const chatModal = document.getElementById('chatModal');
        if (chatModal) {
            let savedShortcut = null;
            try {
                const stored = localStorage.getItem('lyann_last_active_contact');
                if (stored) savedShortcut = window.LYANN_CONVERSATION_RESUME?.shortcutPayload?.(JSON.parse(stored)) || null;
            } catch(e) {}
            if (savedShortcut) window.LYANN_ROUTER?.go?.('messages', savedShortcut);
            else window.LYANN_ROUTER?.go?.('messages');
            const notif = document.getElementById('floatingChatNotif');
            if (notif) notif.classList.remove('active');
        } else {
            window.LYANN_ROUTER?.go?.('messages');
        }
    });

    // Account/auth deep links remain local; chat deep links are owned by LYANN_ROUTER.
    const urlParams = new URLSearchParams(window.location.search);
    const chatActionParam = urlParams.get('action');
    if (chatActionParam === 'email_confirmed' || urlParams.has('confirmed')) {
        setTimeout(() => {
            window.lyannAlert('✅ Adresse email confirmée avec succès ! Vous pouvez maintenant vous connecter à votre compte LYANN.');
            const loginModal = document.getElementById('loginModal');
            if (loginModal) loginModal.classList.add('active');
            window.history.replaceState({}, document.title, window.location.pathname);
        }, 400);
    } else if (chatActionParam === 'open_login') {
        setTimeout(() => {
            const loginModal = document.getElementById('loginModal');
            if (loginModal) loginModal.classList.add('active');
            window.history.replaceState({}, document.title, window.location.pathname);
        }, 400);
    } else if (chatActionParam === 'resend_confirmation') {
        setTimeout(async () => {
            if (typeof window.lyannOfferConfirmationResend === 'function') await window.lyannOfferConfirmationResend('request');
            window.history.replaceState({}, document.title, window.location.pathname);
        }, 400);
    }

    // 2. Bouton & Dropdown de Notifications (dans la Navbar)
    const navHost = document.querySelector('.mobile-header-actions') || document.querySelector('.nav-links');
    if (navHost && !document.getElementById('navNotifBtn') && !(typeof isNativePlatform === 'function' && isNativePlatform())) {
        const notifLi = document.createElement('div');
        notifLi.className = 'nav-notif-container logged-in-only';
        notifLi.style.position = 'relative';
        notifLi.style.display = 'flex';
        notifLi.style.alignItems = 'center';
        notifLi.innerHTML = `
            <button type="button" class="nav-notif-btn" id="navNotifBtn" title="Notifications" aria-label="Notifications" style="background: rgba(74, 124, 89, 0.12); border: none; font-size: 1.3rem; cursor: pointer; color: var(--primary, #4A7C59); position: relative; display: flex; align-items: center; justify-content: center; width: 40px; height: 40px; border-radius: 50%; padding: 0;">
                <i class="ph ph-bell"></i>
                <span class="nav-notif-badge notif-badge-count" id="navNotifBadge" style="position: absolute; top: 2px; right: 2px; background: #C95140; color: white; font-size: 0.68rem; font-weight: 700; min-width: 16px; height: 16px; border-radius: 50%; align-items: center; justify-content: center; border: 1.5px solid white; display: none;">0</span>
            </button>
        `;

        const profileBtn = navHost.querySelector('.nav-profile-btn, .open-account-modal-trigger');
        if (profileBtn) navHost.insertBefore(notifLi, profileBtn);
        else navHost.appendChild(notifLi);

        document.getElementById('navNotifBtn')?.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (typeof openNotificationsModal === 'function') openNotificationsModal();
        });
    }

    // Fonction de rendu des notifications
    function loadAndRenderNotifs() {
        const navNotifList = document.getElementById('navNotifList');
        const navNotifBadge = document.getElementById('navNotifBadge');
        if (!navNotifList) return;

        let logs = [];
        if (window.LYANN_NOTIFICATIONS && typeof window.LYANN_NOTIFICATIONS.getLogs === 'function') {
            logs = window.LYANN_NOTIFICATIONS.getLogs();
        }

        if (logs.length === 0) {
            navNotifList.innerHTML = `
                <div style="padding: 24px 16px; text-align: center; color: var(--text-muted); font-size: 0.85rem;">
                    <i class="ph ph-bell-slash" style="font-size: 1.6rem; display: block; margin-bottom: 6px; opacity: 0.6;"></i>
                    Aucune nouvelle notification
                </div>
            `;
            if (navNotifBadge) navNotifBadge.style.display = 'none';
            return;
        }

        if (navNotifBadge) {
            navNotifBadge.textContent = logs.length;
            navNotifBadge.style.display = 'flex';
        }

        navNotifList.innerHTML = '';
        logs.forEach(log => {
            const item = document.createElement('div');
            item.className = 'notif-item';
            
            let icon = '<i class="ph ph-envelope"></i>';
            let title = 'Notification';
            if (log.channel === 'sms') {
                icon = '<i class="ph ph-chat-text"></i>';
                title = `💬 SMS à ${log.recipientName}`;
            } else {
                icon = '<i class="ph ph-envelope"></i>';
                title = `✉️ E-mail à ${log.recipientName}`;
            }

            const dateObj = new Date(log.timestamp);
            const dateStr = isNaN(dateObj.getTime()) ? 'À l\'instant' : dateObj.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

            item.innerHTML = `
                <div class="notif-item-icon">${icon}</div>
                <div class="notif-item-body">
                    <div class="notif-item-title" style="font-weight: 700; font-size: 0.82rem; color: var(--primary-dark);">${title}</div>
                    <div class="notif-item-text" style="font-size: 0.76rem; color: var(--text); margin-top: 2px;">${log.content}</div>
                    <div class="notif-item-time" style="font-size: 0.68rem; color: #888; margin-top: 4px;">${dateStr}</div>
                </div>
            `;
            
            item.addEventListener('click', () => {
                const chatModal = document.getElementById('chatModal');
                if (chatModal) {
                    if (log.recipientName) {
                        window.LYANN_ROUTER?.go?.('messages', { name: log.recipientName });
                    } else {
                        window.LYANN_ROUTER?.go?.('messages');
                    }
                } else {
                    window.LYANN_ROUTER?.go?.('messages', log.recipientName ? { name: log.recipientName } : {});
                }
                if (navNotifDropdown) navNotifDropdown.style.display = 'none';
            });
            
            navNotifList.appendChild(item);
        });
    }

    // Écouteur d'envoi de notification
    window.addEventListener('lyann_notification_sent', () => {
        loadAndRenderNotifs();
        const notif = document.getElementById('floatingChatNotif');
        if (notif) notif.classList.add('active');
    });

    // Chargement initial au bout de 600ms
    setTimeout(() => {
        loadAndRenderNotifs();
    }, 600);

    renderFlashFeed();
    renderMyDashboardRealizations();


    // ==========================================================================
    // DEVIS AUDIT TRAIL & VERSIONING SYSTEM
    // ==========================================================================

    // Audit Trail Logger
    window.LYANN_logDevisEvent = function(devisId, action, userId, oldValue, newValue) {
        const trail = JSON.parse(safeStorage.getItem('lyann_devis_audit_trail') || '{}');
        if (!trail[devisId]) trail[devisId] = [];
        trail[devisId].push({
            action: action,
            userId: userId,
            timestamp: new Date().toISOString(),
            oldValue: oldValue,
            newValue: newValue
        });
        safeStorage.setItem('lyann_devis_audit_trail', JSON.stringify(trail));
    };

    // Revise Devis (provider side)
    window.LYANN_reviseDevis = function(contactName, msgIdx, newAmount, newMilestones, motif) {
        const convs = getConversations();
        const msg = convs[contactName] && convs[contactName][msgIdx];
        if (!msg || msg.type !== 'devis') return false;

        const devisData = msg.devisData;
        const oldAmount = devisData.amount;
        const oldVersion = devisData.currentVersion || 1;
        const newVersion = oldVersion + 1;

        // Save new version
        if (!devisData.versions) devisData.versions = [];
        devisData.versions.push({
            version: newVersion,
            amount: newAmount,
            milestones: newMilestones,
            motif: motif,
            createdAt: new Date().toISOString(),
            createdBy: 'provider'
        });

        devisData.currentVersion = newVersion;
        devisData.amount = newAmount;
        devisData.milestones = newMilestones;
        devisData.status = 'pending_revision';

        // Add revision message to conversation
        const timeNow = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        const diff = newAmount - oldAmount;
        const diffStr = diff >= 0 ? '+' + diff.toFixed(0) + ' €' : diff.toFixed(0) + ' €';

        convs[contactName].push({
            senderRole: 'provider',
            text: `📋 Devis révisé — ${devisData.devisId}`,
            type: 'devis-revision',
            timestamp: timeNow,
            revisionData: {
                devisId: devisData.devisId,
                oldAmount: oldAmount,
                newAmount: newAmount,
                diff: diff,
                diffStr: diffStr,
                motif: motif,
                version: newVersion,
                msgIdx: msgIdx
            }
        });

        saveConversations(convs);

        // Audit trail
        LYANN_logDevisEvent(devisData.devisId, 'devis_revised', 'provider', { amount: oldAmount, version: oldVersion }, { amount: newAmount, version: newVersion, motif: motif });

        return true;
    };

    // Accept Devis Revision (client side)
    window.LYANN_acceptRevision = function(contactName, devisMsgIdx) {
        const convs = getConversations();
        const msg = convs[contactName] && convs[contactName][devisMsgIdx];
        if (!msg || msg.type !== 'devis') return;

        msg.devisData.status = 'accepted';

        const timeNow = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        convs[contactName].push({
            senderRole: 'client',
            text: '✅ Proposition acceptée (v' + msg.devisData.currentVersion + ') — ' + msg.devisData.amount.toFixed(0) + ' €',
            type: 'status',
            timestamp: timeNow
        });

        saveConversations(convs);
        LYANN_logDevisEvent(msg.devisData.devisId, 'devis_revision_accepted', 'client', null, { version: msg.devisData.currentVersion });

        if (typeof renderActiveConversation === 'function') renderActiveConversation();
    };

    // Milestone Management Functions
    window.LYANN_addMilestone = function(contactName, devisMsgIdx, milestone) {
        const convs = getConversations();
        const msg = convs[contactName] && convs[contactName][devisMsgIdx];
        if (!msg || msg.type !== 'devis') return;

        const ms = msg.devisData.milestones || [];
        milestone.id = 'ms-' + (ms.length + 1);
        milestone.status = 'pending';
        milestone.order = ms.length + 1;
        ms.push(milestone);
        msg.devisData.milestones = ms;

        // Recalculate total
        msg.devisData.amount = ms.reduce((sum, m) => sum + (m.amount || 0), 0);
        msg.devisData.status = 'pending_revision';

        saveConversations(convs);
        LYANN_logDevisEvent(msg.devisData.devisId, 'milestone_added', 'provider', null, { milestone: milestone.title, amount: milestone.amount });
    };

    window.LYANN_removeMilestone = function(contactName, devisMsgIdx, milestoneId) {
        const convs = getConversations();
        const msg = convs[contactName] && convs[contactName][devisMsgIdx];
        if (!msg || msg.type !== 'devis') return false;

        const ms = msg.devisData.milestones || [];
        const msIdx = ms.findIndex(m => m.id === milestoneId);
        if (msIdx === -1) return false;

        // Protection: cannot remove paid/validated/completed milestones
        const milestone = ms[msIdx];
        if (['paid', 'validated', 'completed'].includes(milestone.status)) {
            return false; // Protected milestone
        }

        ms.splice(msIdx, 1);
        // Reorder
        ms.forEach((m, i) => m.order = i + 1);
        msg.devisData.milestones = ms;
        msg.devisData.amount = ms.reduce((sum, m) => sum + (m.amount || 0), 0);
        msg.devisData.status = 'pending_revision';

        saveConversations(convs);
        LYANN_logDevisEvent(msg.devisData.devisId, 'milestone_removed', 'provider', { milestone: milestone.title, amount: milestone.amount }, null);
        return true;
    };

    window.LYANN_updateMilestone = function(contactName, devisMsgIdx, milestoneId, updates) {
        const convs = getConversations();
        const msg = convs[contactName] && convs[contactName][devisMsgIdx];
        if (!msg || msg.type !== 'devis') return false;

        const ms = msg.devisData.milestones || [];
        const milestone = ms.find(m => m.id === milestoneId);
        if (!milestone) return false;

        // Protection: cannot modify paid/validated/completed milestones
        if (['paid', 'validated', 'completed'].includes(milestone.status)) {
            return false;
        }

        const oldValues = { title: milestone.title, amount: milestone.amount };
        if (updates.title !== undefined) milestone.title = updates.title;
        if (updates.amount !== undefined) milestone.amount = updates.amount;
        if (updates.order !== undefined) milestone.order = updates.order;

        msg.devisData.amount = ms.reduce((sum, m) => sum + (m.amount || 0), 0);
        msg.devisData.status = 'pending_revision';

        saveConversations(convs);
        LYANN_logDevisEvent(msg.devisData.devisId, 'milestone_updated', 'provider', oldValues, updates);
        return true;
    };

    // Get Devis Audit Trail
    window.LYANN_getDevisAuditTrail = function(devisId) {
        const trail = JSON.parse(safeStorage.getItem('lyann_devis_audit_trail') || '{}');
        return trail[devisId] || [];
    };

    // ==========================================================================
    // SYSTEME DE RECHERCHE ACTIF PAR COMMUNE & DEPARTEMENT DES ILES
    // ==========================================================================

    const TERRITORY_CITIES = {
        guadeloupe: [
            "Les Abymes", "Baie-Mahault", "Le Gosier", "Sainte-Anne", "Petit-Bourg", 
            "Le Moule", "Sainte-Rose", "Capesterre-Belle-Eau", "Pointe-à-Pitre", 
            "Morne-à-l'Eau", "Lamentin", "Saint-François", "Basse-Terre", 
            "Saint-Claude", "Trois-Rivières", "Gourbeyre", "Vieux-Habitants", 
            "Bouillante", "Port-Louis", "Grand-Bourg", "Petit-Canal", "Deshaies", 
            "Anse-Bertrand", "Capesterre-de-Marie-Galante", "Pointe-Noire", 
            "Saint-Louis", "Goyave", "Vieux-Fort", "La Désirade", 
            "Terre-de-Haut", "Terre-de-Bas"
        ],
        martinique: [
            "Fort-de-France", "Le Lamentin", "Le Robert", "Schœlcher", "Sainte-Marie", 
            "Ducos", "Saint-Joseph", "La Trinité", "Rivière-Pilote", "Le François", 
            "Rivière-Salée", "Gros-Morne", "Sainte-Luce", "Saint-Esprit", "Le Marin", 
            "Les Trois-Îlets", "Le Vauclin", "Case-Pilote", "Saint-Pierre", 
            "Les Anses-d'Arlet", "Le Carbet", "Basse-Pointe", "Lorrain", 
            "Bellefontaine", "Morne-Rouge", "Ajoupa-Bouillon", "Macouba", 
            "Grand'Rivière", "Prêcheur", "Fond-Saint-Denis", "Marigot", "Sainte-Anne", 
            "Diamant", "Morne-Vert"
        ],
        guyane: [
            "Cayenne", "Saint-Laurent-du-Maroni", "Kourou", "Matoury", "Remire-Montjoly", 
            "Macouria", "Maripasoula", "Mana", "Apatou", "Grand-Santi", "Sinnamary", 
            "Roura", "Saint-Georges", "Iracoubo", "Camopi", "Awala-Yalimapo", 
            "Montsinéry-Tonnegrande", "Regina", "Ouanary", "Saül", "Saint-Élie"
        ],
        reunion: [
            "Saint-Denis", "Saint-Paul", "Saint-Pierre", "Le Tampon", "Saint-André", 
            "Saint-Louis", "Le Port", "Saint-Joseph", "Saint-Benoît", "Sainte-Marie", 
            "Possession", "Sainte-Suzanne", "L'Étang-Salé", "Petite-Île", "Bras-Panon", 
            "Les Avirons", "Salazie", "Cilaos", "Entre-Deux", "Plaine-des-Palmistes", 
            "Trois-Bassins", "Sainte-Rose", "Saint-Philippe"
        ],
        "saint-martin": [
            "Marigot", "Grand-Case", "Orient Bay", "Quartier-d'Orléans", "Saint-Jean",
            "Philipsburg", "Simpson Bay", "Cole Bay"
        ]
    };

    function communesForTerritoryValue(value) {
        const labels = {
            guadeloupe: 'Guadeloupe (971)',
            martinique: 'Martinique (972)',
            guyane: 'Guyane (973)',
            reunion: 'La Réunion (974)',
            'saint-martin': 'Saint-Martin (978)'
        };
        const dataset = window.LYANN_TERRITORY_DATASET || {};
        const key = labels[value];
        if (key && dataset[key]) {
            return [...new Set(Object.values(dataset[key]).flat())].sort((a, b) => a.localeCompare(b, 'fr'));
        }
        return TERRITORY_CITIES[value] || [];
    }
    window.lyannCommunesForTerritory = communesForTerritoryValue;

    function updateCityDropdown() {
        const locationSelect = document.getElementById('locationSelect');
        const citySelect = document.getElementById('citySelect');
        if (!locationSelect || !citySelect) return;

        const selectedTerritory = locationSelect.value;
        const cities = communesForTerritoryValue(selectedTerritory);

        // Save selected city
        const oldVal = citySelect.value;

        // Keep "Toutes les communes" option
        citySelect.innerHTML = '<option value="" selected>Toutes les communes</option>';

        cities.forEach(city => {
            const opt = document.createElement('option');
            opt.value = city;
            opt.textContent = city;
            citySelect.appendChild(opt);
        });

        // Restore value if still valid
        if (cities.includes(oldVal)) {
            citySelect.value = oldVal;
        }
    }

    function setSelectValueSafely(selectElem, targetValue, fallbackValue) {
        if (!selectElem) return;
        let found = Array.from(selectElem.options).find(opt => opt.value === targetValue || opt.value === escapeSearchHtml(targetValue));
        if (found) {
            selectElem.value = found.value;
        } else if (fallbackValue) {
            let fallbackFound = Array.from(selectElem.options).find(opt => opt.value === fallbackValue || opt.value === escapeSearchHtml(fallbackValue));
            if (fallbackFound) selectElem.value = fallbackFound.value;
            else if (selectElem.options.length > 0) selectElem.options[0].selected = true;
        }
    }

(function setupWizardDomObserver() {
    function observeSelect(id) {
        const elem = document.getElementById(id);
        if (!elem) return;

        const observer = new MutationObserver((mutations) => {
            console.log('[STEP17 DOM MUTATION]', {
                time: performance.now(),
                field: id,
                value: elem.value,
                selectedIndex: elem.selectedIndex,
                optionsCount: elem.options.length,
                options: Array.from(elem.options).map(o => [o.value, o.selected]),
                mutations: mutations.map(m => m.type),
                stack: new Error().stack
            });
        });

        observer.observe(elem, { childList: true, attributes: true, subtree: true, characterData: true });
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => {
            observeSelect('wizardDomain');
            observeSelect('wizardCategory');
            observeSelect('wizardSubCat');
        });
    } else {
        observeSelect('wizardDomain');
        observeSelect('wizardCategory');
        observeSelect('wizardSubCat');
    }
})();

    async function syncWizardTaxonomyDropdowns(result) {
        const domainSelect = document.getElementById('wizardDomain');
        const catSelect = document.getElementById('wizardCategory');
        const subCatSelect = document.getElementById('wizardSubCat');

        if (!domainSelect || !catSelect || !subCatSelect) return { taxonomyLength: 0 };

        // Temporarily detach interactive change handlers to avoid intermediate resets
        domainSelect.onchange = null;
        catSelect.onchange = null;

        let taxonomyList = [];
        if (window.LyanAI && typeof window.LyanAI.fetchTaxonomyFromDB === 'function') {
            taxonomyList = await window.LyanAI.fetchTaxonomyFromDB();
        } else if (window.LyanAI && window.LyanAI.baselineTaxonomy) {
            taxonomyList = window.LyanAI.baselineTaxonomy;
        }

        // Assistant sans présélection métier (drapeau taxonomyNoPreselect) : aucune valeur n'est cochée « parce qu'elle est première » ;
        // seule une proposition CLASSIFIED présente dans la taxonomie est reprise, l'auteur choisit le reste.
        const uxNoPreselect = window.LYANN_TAXONOMY_UX;
        if (uxNoPreselect && uxNoPreselect.isEnabled('noPreselect', window.LYANN_FEATURES)) {
            const render = (selection) => {
                const state = uxNoPreselect.wizardState(taxonomyList, selection);
                domainSelect.innerHTML = uxNoPreselect.optionsHtml(state.universes, 'Choisir un domaine', state.universe, escapeSearchHtml);
                catSelect.innerHTML = uxNoPreselect.optionsHtml(state.categories, 'Choisir une catégorie', state.category, escapeSearchHtml);
                subCatSelect.innerHTML = uxNoPreselect.optionsHtml(state.subcategories, 'Choisir une sous-catégorie', state.subcategory, escapeSearchHtml);
            };
            render(uxNoPreselect.suggestionFrom(taxonomyList, result));
            domainSelect.onchange = () => render({ universe: domainSelect.value, category: '', subcategory: '' });
            catSelect.onchange = () => render({ universe: domainSelect.value, category: catSelect.value, subcategory: '' });
            return { taxonomyLength: taxonomyList.length };
        }

        if (!result || !result.universe || result.universe === "Autres Besoins") {
            console.trace('[REAL FALLBACK WRITE]', {
                source: 'syncWizardTaxonomyDropdowns_fallback',
                result: result
            });
        }

        const targetUniverse = (result && result.universe) || "Autres Besoins";
        const targetCat = (result && result.category) || null;
        const targetSub = (result && result.subcategory) || null;

        // 1. POPULATE DOMAINS
        const universes = Array.from(new Set(taxonomyList.map(t => t.universe))).filter(Boolean);
        if (!universes.includes("Autres Besoins")) universes.push("Autres Besoins");

        domainSelect.innerHTML = universes.map(u => 
            `<option value="${escapeSearchHtml(u)}">${escapeSearchHtml(u)}</option>`
        ).join('');

        // 2. SET DOMAIN
        setSelectValueSafely(domainSelect, targetUniverse, "Autres Besoins");
        const activeUniverse = domainSelect.value;

        // 3. POPULATE CATEGORIES FOR SELECTED DOMAIN
        const matchingCatItems = taxonomyList.filter(t => t.universe === activeUniverse);
        const categories = Array.from(new Set(matchingCatItems.map(t => t.category))).filter(Boolean);
        if (!categories.includes("Autre / Je ne trouve pas")) categories.push("Autre / Je ne trouve pas");

        catSelect.innerHTML = categories.map(c => 
            `<option value="${escapeSearchHtml(c)}">${escapeSearchHtml(c)}</option>`
        ).join('');

        // 4. SET CATEGORY
        const defaultCat = categories[0] || "Général";
        setSelectValueSafely(catSelect, targetCat || defaultCat, defaultCat);
        const activeCategory = catSelect.value;

        // 5. POPULATE SUBCATEGORIES FOR SELECTED CATEGORY
        const matchingSubItems = taxonomyList.filter(t => t.universe === activeUniverse && t.category === activeCategory);
        const subcategories = Array.from(new Set(matchingSubItems.map(t => t.subcategory))).filter(Boolean);
        if (!subcategories.includes("Demande libre")) subcategories.push("Demande libre");

        subCatSelect.innerHTML = subcategories.map(s => 
            `<option value="${escapeSearchHtml(s)}">${escapeSearchHtml(s)}</option>`
        ).join('');

        // 6. SET SUBCATEGORY
        const defaultSub = subcategories[0] || "Demande libre";
        setSelectValueSafely(subCatSelect, targetSub || defaultSub, defaultSub);

        // 7. ATTACH INTERACTIVE USER CHANGE HANDLERS
        domainSelect.onchange = () => {
            console.trace('[REAL FALLBACK WRITE]', { source: 'domainSelect_user_onchange', value: domainSelect.value });
            const selectedUniv = domainSelect.value;
            const univItems = taxonomyList.filter(t => t.universe === selectedUniv);
            const univCats = Array.from(new Set(univItems.map(t => t.category))).filter(Boolean);
            if (!univCats.includes("Autre / Je ne trouve pas")) univCats.push("Autre / Je ne trouve pas");

            catSelect.innerHTML = univCats.map(c => `<option value="${escapeSearchHtml(c)}">${escapeSearchHtml(c)}</option>`).join('');
            catSelect.value = univCats[0] || "Général";

            const selectedCat = catSelect.value;
            const catItems = taxonomyList.filter(t => t.universe === selectedUniv && t.category === selectedCat);
            const catSubs = Array.from(new Set(catItems.map(t => t.subcategory))).filter(Boolean);
            if (!catSubs.includes("Demande libre")) catSubs.push("Demande libre");

            subCatSelect.innerHTML = catSubs.map(s => `<option value="${escapeSearchHtml(s)}">${escapeSearchHtml(s)}</option>`).join('');
            subCatSelect.value = catSubs[0] || "Demande libre";
        };

        catSelect.onchange = () => {
            console.trace('[REAL FALLBACK WRITE]', { source: 'catSelect_user_onchange', value: catSelect.value });
            const selectedUniv = domainSelect.value;
            const selectedCat = catSelect.value;
            const catItems = taxonomyList.filter(t => t.universe === selectedUniv && t.category === selectedCat);
            const catSubs = Array.from(new Set(catItems.map(t => t.subcategory))).filter(Boolean);
            if (!catSubs.includes("Demande libre")) catSubs.push("Demande libre");

            subCatSelect.innerHTML = catSubs.map(s => `<option value="${escapeSearchHtml(s)}">${escapeSearchHtml(s)}</option>`).join('');
            subCatSelect.value = catSubs[0] || "Demande libre";
        };

        return { taxonomyLength: taxonomyList.length };
    }
    // Expose to window so the wizard scope (second safeDomReady) can access it
    window.syncWizardTaxonomyDropdowns = syncWizardTaxonomyDropdowns;
    window.escapeSearchHtml = escapeSearchHtml;
    window.setSelectValueSafely = setSelectValueSafely;

    function escapeSearchHtml(str) {
        if (!str) return '';
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#039;');
    }

    function performSearch(userTriggered = false) {
        // Explorer owns discovery. The homepage only supplies the search intent.
        if (!userTriggered) return;
        const params = new URLSearchParams({ mode: 'lyanneurs' });
        const query = document.getElementById('searchInput')?.value.trim();
        const area = document.getElementById('citySelect')?.value || document.getElementById('locationSelect')?.value;
        if (query) params.set('query', query);
        if (area) params.set('area', area);
        window.location.assign(`results.html?${params}`);
    }

    // Bind location select change
    const locationSelect = document.getElementById('locationSelect');
    if (locationSelect) {
        locationSelect.addEventListener('change', () => {
            updateCityDropdown();
            performSearch(false);
        });
        updateCityDropdown();
    }

    // Bind city select change
    const citySelect = document.getElementById('citySelect');
    if (citySelect) {
        citySelect.addEventListener('change', () => performSearch(false));
    }

    // Bind search toolbar selects
    const searchSortSelect = document.getElementById('searchSortSelect');
    if (searchSortSelect) {
        searchSortSelect.addEventListener('change', () => performSearch(false));
    }

    const modalCategoryFilterSelect = document.getElementById('modalCategoryFilterSelect');
    if (modalCategoryFilterSelect) {
        modalCategoryFilterSelect.addEventListener('change', () => performSearch(false));
    }

    // Bind form submit (Click "Trouver" or Press Enter)
    const heroSearchForm = document.getElementById('heroSearchForm');
    if (heroSearchForm) {
        heroSearchForm.addEventListener('submit', (e) => {
            e.preventDefault();
            const searchInput = document.getElementById('searchInput');
            if (searchInput && !searchInput.value.trim()) {
                const msg = 'Veuillez saisir un service ou un mot-clé (ex: Plombier, Jardinier...).';
                if (window.NotificationService && typeof window.NotificationService.showToast === 'function') {
                    window.NotificationService.showToast('warning', msg);
                } else if (typeof window.showLyanToast === 'function') {
                    window.showLyanToast(msg, '⚠️');
                }
                let errBanner = document.getElementById('heroSearchValidationError');
                if (!errBanner && searchInput.parentElement && searchInput.parentElement.parentElement) {
                    errBanner = document.createElement('div');
                    errBanner.id = 'heroSearchValidationError';
                    errBanner.className = 'search-validation-banner';
                    errBanner.setAttribute('role', 'alert');
                    errBanner.style.cssText = 'color: #DC2626; font-size: 0.85rem; font-weight: 700; margin-top: 6px; padding: 4px 8px; background: #FEF2F2; border-radius: 6px; border: 1px solid #FCA5A5; width: 100%; grid-column: 1 / -1;';
                    errBanner.innerText = msg;
                    searchInput.parentElement.parentElement.appendChild(errBanner);
                }
                searchInput.focus();
                return;
            }
            const errBanner = document.getElementById('heroSearchValidationError');
            if (errBanner) errBanner.remove();
            performSearch(true);
        });
    }

    // Bind Enter key in search input explicitly
    const searchInput = document.getElementById('searchInput');
    if (searchInput) {
        searchInput.addEventListener('keydown', (e) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                if (!searchInput.value.trim()) {
                    const msg = 'Veuillez saisir un service ou un mot-clé (ex: Plombier, Jardinier...).';
                    if (window.NotificationService && typeof window.NotificationService.showToast === 'function') {
                        window.NotificationService.showToast('warning', msg);
                    } else if (typeof window.showLyanToast === 'function') {
                        window.showLyanToast(msg, '⚠️');
                    }
                    let errBanner = document.getElementById('heroSearchValidationError');
                    if (!errBanner && searchInput.parentElement && searchInput.parentElement.parentElement) {
                        errBanner = document.createElement('div');
                        errBanner.id = 'heroSearchValidationError';
                        errBanner.className = 'search-validation-banner';
                        errBanner.setAttribute('role', 'alert');
                        errBanner.style.cssText = 'color: #DC2626; font-size: 0.85rem; font-weight: 700; margin-top: 6px; padding: 4px 8px; background: #FEF2F2; border-radius: 6px; border: 1px solid #FCA5A5; width: 100%; grid-column: 1 / -1;';
                        errBanner.innerText = msg;
                        searchInput.parentElement.parentElement.appendChild(errBanner);
                    }
                    searchInput.focus();
                    return;
                }
                const errBanner = document.getElementById('heroSearchValidationError');
                if (errBanner) errBanner.remove();
                performSearch(true);
            }
        });
    }

    // STEP 17 DUAL INTENT & EXAMPLE CHIPS BINDINGS
    function setupStep17SearchV2() {
        document.querySelectorAll('#btnIntentSearch, [data-intent="search"]').forEach(btnSearch => {
            btnSearch.addEventListener('click', () => {
                const parentContainer = btnSearch.closest('.hero-content, .results-hero-content') || document;
                const btnNeed = parentContainer.querySelector('#btnIntentNeed, [data-intent="need"]');
                const searchPanel = parentContainer.querySelector('#parcoursSearchPanel') || document.getElementById('parcoursSearchPanel');
                const needPanel = parentContainer.querySelector('#parcoursNeedPanel') || document.getElementById('parcoursNeedPanel');

                btnSearch.classList.add('active');
                if (btnNeed) btnNeed.classList.remove('active');
                if (searchPanel) searchPanel.style.display = 'block';
                if (needPanel) needPanel.style.display = 'none';
            });
        });

        document.querySelectorAll('#btnIntentNeed, [data-intent="need"]').forEach(btnNeed => {
            btnNeed.addEventListener('click', () => {
                const parentContainer = btnNeed.closest('.hero-content, .results-hero-content') || document;
                const btnSearch = parentContainer.querySelector('#btnIntentSearch, [data-intent="search"]');
                const searchPanel = parentContainer.querySelector('#parcoursSearchPanel') || document.getElementById('parcoursSearchPanel');
                const needPanel = parentContainer.querySelector('#parcoursNeedPanel') || document.getElementById('parcoursNeedPanel');

                btnNeed.classList.add('active');
                if (btnSearch) btnSearch.classList.remove('active');
                if (needPanel) needPanel.style.display = 'block';
                if (searchPanel) searchPanel.style.display = 'none';
            });
        });

        // Bind example chips in Parcours A
        document.querySelectorAll('.example-chip').forEach(chip => {
            if (chip.dataset.bound === 'true') return;
            chip.dataset.bound = 'true';
            chip.addEventListener('click', () => {
                const query = chip.getAttribute('data-search');
                const searchInput = document.getElementById('searchInput');
                if (searchInput && query) {
                    searchInput.value = query;
                    performSearch(true);
                }
            });
        });

        // Bind need quick chips in Parcours B
        document.querySelectorAll('.need-example-chip').forEach(chip => {
            if (chip.dataset.bound === 'true') return;
            chip.dataset.bound = 'true';
            chip.addEventListener('click', () => {
                const needText = chip.getAttribute('data-need');
                if (typeof window.openLyannWizard === 'function') {
                    window.openLyannWizard(needText);
                }
            });
        });

        // Bind launch need wizard button
        document.querySelectorAll('#btnLaunchNeedWizard').forEach(btnLaunchNeed => {
            if (btnLaunchNeed.dataset.bound === 'true') return;
            btnLaunchNeed.dataset.bound = 'true';
            btnLaunchNeed.addEventListener('click', () => {
                if (typeof window.openLyannWizard === 'function') {
                    window.openLyannWizard();
                }
            });
        });

    }

    setupStep17SearchV2();

    // Pre-fill search inputs on load if present in query string
    const searchUrlParams = new URLSearchParams(window.location.search);
    if (searchUrlParams.has('searchInput') || searchUrlParams.has('locationSelect') || searchUrlParams.has('citySelect') || searchUrlParams.has('category')) {
        const q = searchUrlParams.get('searchInput') || '';
        const loc = searchUrlParams.get('locationSelect') || searchUrlParams.get('category') || '';
        const city = searchUrlParams.get('citySelect') || '';
        
        if (searchInput) searchInput.value = q;
        
        if (locationSelect && loc) {
            const options = Array.from(locationSelect.options).map(o => o.value);
            if (options.includes(loc.toLowerCase())) {
                locationSelect.value = loc.toLowerCase();
                updateCityDropdown();
            }
        }
        
        setTimeout(() => {
            if (citySelect && city) citySelect.value = city;
            performSearch(false);
        }, 100);
    } else {
        // Initial search to display members on results.html by default
        const path = window.location.pathname || '';
        if (path.includes('results.html')) {
            performSearch(false);
        }
    }

});
// --- TEST ZONE: Reset Local Data ---
window.resetLocalData = function() {
    window.lyannConfirm("Voulez-vous vraiment effacer TOUTES les données locales pour repartir à zéro ?").then(confirmed => { if (confirmed) {
        localStorage.clear();
        sessionStorage.clear();
        window.lyannAlert("Tout a été effacé avec succès. La page va se recharger.");
        window.location.reload();
    }});
};

/* ==========================================================================
   WIZARD : BESOIN D'UN COUP DE MAIN
   ========================================================================== */
safeDomReady(() => {
    const modalRequestHelp = document.getElementById('modal-request-help');
    const openRequestTriggers = document.querySelectorAll('.open-request-help-trigger');
    const closeBtn = modalRequestHelp ? modalRequestHelp.querySelector('.modal-close-btn') : null;
    
    if(!modalRequestHelp) return;

    let currentStep = 1;
    // Requests currently have no persisted media field/bucket. Do not offer a
    // photo step that can silently discard files while reporting publication success.
    const publishedRequestSteps = [1, 2, 4, 6];
    const totalSteps = 6;
    const btnNext = document.getElementById('wizardBtnNext');
    const btnPrev = document.getElementById('wizardBtnPrev');
    const btnSubmit = document.getElementById('wizardBtnSubmit');
    const progressBar = modalRequestHelp.querySelector('.wizard-progress-fill');
    
    const steps = modalRequestHelp.querySelectorAll('.wizard-step');

    window.wizardSelectedPhotos = window.wizardSelectedPhotos || [];

    function syncDirectAudience() {
        const step = modalRequestHelp.querySelector('.wizard-step[data-step="6"]');
        if (!step) return;
        let box = step.querySelector('#wizardDirectAudience');
        if (!box) {
            box = document.createElement('fieldset');
            box.id = 'wizardDirectAudience';
            box.style.cssText = 'border:1px solid var(--border,#E2E8F0);border-radius:12px;padding:14px;margin-top:16px;';
            box.innerHTML = `
                <legend style="font-weight:800;padding:0 6px;">À qui souhaitez-vous envoyer cette demande ?</legend>
                <label style="display:flex;gap:8px;align-items:flex-start;margin:10px 0;font-weight:650;">
                    <input type="radio" name="wizardAudience" value="person" checked>
                    <span>Uniquement à <span id="wizardAudienceName">cette personne</span></span>
                </label>
                <label style="display:flex;gap:8px;align-items:flex-start;font-weight:650;">
                    <input type="radio" name="wizardAudience" value="network">
                    <span>À cette personne et à l’ensemble du réseau</span>
                </label>`;
            step.appendChild(box);
        }
        const active = Boolean(window._lyannDirectAskContactId);
        box.hidden = !active;
        const nameEl = box.querySelector('#wizardAudienceName');
        if (nameEl) nameEl.textContent = window._lyannDirectAskContactName || 'cette personne';
    }

    window.openLyannWizard = async function(prefillQuery = null) {
        if (!prefillQuery || !prefillQuery.editingRequestId) {
            window._lyannEditingRequestId = null;
            window.wizardPreservedPrice = null;
        }
        const directAsk = prefillQuery && typeof prefillQuery === 'object' ? prefillQuery : null;
        window._lyannDirectAskContactId = directAsk?.directContactId || null;
        window._lyannDirectAskContactName = directAsk?.directContactName || '';
        if (!await window.LYANN_ROUTER.requireAuthForInteraction('publish', { query: typeof prefillQuery === 'string' ? prefillQuery : null })) return;
        if(modalRequestHelp) {
            const resumeStep = window._lyannPublishResumeStep;
            window._lyannPublishResumeStep = null;
            const keepDraft = resumeStep && document.getElementById('wizardDescInput')?.value?.trim().length >= 10;
            if (!keepDraft) wizardDirty = false;
            if (!keepDraft) {
                window.wizardSelectedPhotos = [];
                if (typeof window.renderWizardPhotoPreviews === 'function') window.renderWizardPhotoPreviews();
            }
            syncDirectAudience();
            modalRequestHelp.classList.add('active');
            if (typeof window.lyannRaiseWindow === 'function') window.lyannRaiseWindow(modalRequestHelp);
            document.body.style.overflow = 'hidden';
            if (keepDraft) goToStep(resumeStep);
            else {
                goToStep(1);
                if (typeof prefillQuery === 'string' && prefillQuery) {
                    const wizardDescInput = document.getElementById('wizardDescInput');
                    if (wizardDescInput) wizardDescInput.value = prefillQuery;
                }
            }
        }
    };

    openRequestTriggers.forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            window.openLyannWizard();
        });
    });

    if (window.location.search.includes('openWizard=true')) {
        setTimeout(() => {
            if (window.openLyannWizard) window.openLyannWizard();
        }, 300);
    }

    if (window.location.search.includes('action=new-post')) {
        setTimeout(() => {
            const flashInput = document.getElementById('flashContentInput');
            if (!flashInput) return;
            flashInput.scrollIntoView({ behavior: 'smooth', block: 'center' });
            flashInput.focus();
        }, 300);
    }

    // --- Fermeture du formulaire d'annonce : jamais de perte silencieuse de saisie ---
    // `wizardDirty` ne s'allume que sur une saisie réelle (isTrusted) : un texte prérempli
    // par le code, ou un formulaire seulement ouvert, se ferme sans question.
    let wizardDirty = false;
    const markWizardDirty = (event) => { if (event.isTrusted) wizardDirty = true; };
    modalRequestHelp.addEventListener('input', markWizardDirty, true);
    modalRequestHelp.addEventListener('change', markWizardDirty, true);
    window.addEventListener('lyann_request_created', () => { wizardDirty = false; });

    function wizardIsOpen() { return modalRequestHelp.classList.contains('active'); }
    function wizardShowsPostPublish() {
        const done = modalRequestHelp.querySelector('.wizard-step[data-step="post-publish"]');
        return Boolean(done) && done.style.display === 'block';
    }
    function closeWizardNow() {
        modalRequestHelp.classList.remove('active');
        document.body.style.overflow = '';
    }
    function discardWizardDraft() {
        wizardDirty = false;
        window.wizardSelectedPhotos = [];
        if (typeof window.renderWizardPhotoPreviews === 'function') window.renderWizardPhotoPreviews();
        ['wizardDescInput', 'wizardTitleInput'].forEach((id) => {
            const field = document.getElementById(id);
            if (!field) return;
            field.value = '';
            field.dispatchEvent(new Event('input', { bubbles: true }));
        });
        window._lyannEditingRequestId = null;
        window.wizardPreservedPrice = null;
    }
    window.lyannWizardHasUnsavedChanges = () => wizardIsOpen() && !wizardShowsPostPublish() && wizardDirty;
    // Ferme le formulaire ; demande une confirmation quand il reste des saisies non publiées.
    window.lyannWizardRequestClose = async function () {
        if (!wizardIsOpen()) return false;
        if (!window.lyannWizardHasUnsavedChanges()) { closeWizardNow(); return true; }
        const leave = typeof window.lyannConfirm === 'function'
            ? await window.lyannConfirm(
                'Vous avez commencé à remplir cette annonce. Si vous quittez maintenant, ce que vous avez saisi sera perdu.',
                'warning', 'Quitter sans publier ?', { cancel: 'Continuer', confirm: 'Quitter' })
            : true;
        if (!leave) return true;
        discardWizardDraft();
        closeWizardNow();
        return true;
    };
    // Retour système : étape précédente d'abord, fermeture (avec confirmation si besoin) à la première.
    window.lyannWizardBack = async function () {
        if (!wizardIsOpen()) return false;
        const prev = modalRequestHelp.querySelector('#wizardBtnPrev');
        if (!wizardShowsPostPublish() && currentStep > 1 && prev) { prev.click(); return true; }
        return window.lyannWizardRequestClose();
    };

    if(closeBtn) {
        closeBtn.addEventListener('click', () => { window.lyannWizardRequestClose(); });
    }

    function goToStep(step) {
        // Hide all
        steps.forEach(s => {
            s.style.display = 'none';
            s.classList.remove('active', 'fade-in');
        });
        
        // Show target
        const target = modalRequestHelp.querySelector(`.wizard-step[data-step="${step}"]`);
        if(target) {
            target.style.display = 'block';
            const scroller = modalRequestHelp.querySelector('.modal-body');
            if (scroller) scroller.scrollTop = 0;
            const heading = target.querySelector('h4');
            if (heading) heading.textContent = heading.textContent.replace(/^\d+\./, `${publishedRequestSteps.indexOf(step) + 1}.`);
            // slight delay for animation
            setTimeout(() => target.classList.add('active', 'fade-in'), 10);
        }

        currentStep = step;
        
        // Update progress bar
        if(progressBar) {
            progressBar.style.width = `${((publishedRequestSteps.indexOf(currentStep) + 1) / publishedRequestSteps.length) * 100}%`;
        }

        // Dynamically query footer buttons within modal container
        const modal = document.getElementById('modal-request-help') || document.getElementById('wizardModal') || modalRequestHelp;
        const curBtnPrev = modal ? modal.querySelector('#wizardBtnPrev') : document.getElementById('wizardBtnPrev');
        const curBtnNext = modal ? modal.querySelector('#wizardBtnNext') : document.getElementById('wizardBtnNext');
        const curBtnSubmit = modal ? modal.querySelector('#wizardBtnSubmit') : document.getElementById('wizardBtnSubmit');

        // STRICT STEP BUTTON VISIBILITY ENGINE (Enforced with !important)
        const publishNote = document.getElementById('wizardPublishNote');
        if (publishNote && step !== totalSteps) publishNote.hidden = true;
        if (currentStep === 1) {
            if (curBtnPrev) curBtnPrev.style.setProperty('visibility', 'hidden', 'important');
            if (curBtnNext) curBtnNext.style.setProperty('display', 'inline-flex', 'important');
            if (curBtnSubmit) curBtnSubmit.style.setProperty('display', 'none', 'important');
        } else if (currentStep >= 2 && currentStep <= 5) {
            if (curBtnPrev) curBtnPrev.style.setProperty('visibility', 'visible', 'important');
            if (curBtnNext) curBtnNext.style.setProperty('display', 'inline-flex', 'important');
            if (curBtnSubmit) curBtnSubmit.style.setProperty('display', 'none', 'important');
        } else if (currentStep === totalSteps) { // Step 6 Review & Publish
            if (curBtnPrev) curBtnPrev.style.setProperty('visibility', 'visible', 'important');
            if (curBtnNext) curBtnNext.style.setProperty('display', 'none', 'important');
            if (curBtnSubmit) {
                curBtnSubmit.style.setProperty('display', 'inline-flex', 'important');
                curBtnSubmit.innerHTML = window._lyannEditingRequestId ? 'ENREGISTRER' : (window._lyannDirectAskContactId ? 'ENVOYER' : 'PUBLIER');
            }
            const publishNote = document.getElementById('wizardPublishNote');
            if (publishNote) publishNote.hidden = false;
            syncDirectAudience();
            
            // Populate step 6 summary
            const desc = document.getElementById('wizardDescInput')?.value || '';
            const summaryTitle = document.getElementById('wizardSummaryTitle');
            if (summaryTitle) {
                const chosenTitle = document.getElementById('wizardTitleInput')?.value.trim() || '';
                summaryTitle.textContent = chosenTitle || 'Titre à renseigner';
            }
            const summaryDesc = document.getElementById('wizardSummaryDesc');
            if(summaryDesc) summaryDesc.textContent = desc;

            // The preview reuses the formatters the Explorer card uses, so the author
            // reads exactly what will be published.
            const annonceFormat = window.LYANN_ANNONCE_FORMAT;
            const summaryDate = document.getElementById('wizardSummaryDate');
            if (summaryDate && annonceFormat) {
                const label = annonceFormat.dateLabel(readWizardSchedule()) || 'Date à renseigner';
                summaryDate.innerHTML = `<i class="ph ph-calendar"></i> ${window.escapeHtmlAttr(label)}`;
            }
            const summaryPrice = document.getElementById('wizardSummaryPrice');
            if (summaryPrice && annonceFormat) {
                const price = readWizardPrice();
                if (price.price_mode === 'QUOTE') {
                    summaryPrice.hidden = true;
                } else {
                    summaryPrice.hidden = false;
                    summaryPrice.innerHTML = `<i class="ph ph-currency-eur"></i> ${window.escapeHtmlAttr(annonceFormat.priceLabel(price))}`;
                }
            }

            const wizardCitySelect = document.getElementById('wizardCitySelect');
            const wizardTerritorySelect = document.getElementById('wizardTerritorySelect');
            const summaryCity = document.getElementById('wizardSummaryCity');
            if (summaryCity && wizardCitySelect) {
                const city = wizardCitySelect.value || '';
                const terrName = (wizardTerritorySelect && wizardTerritorySelect.options[wizardTerritorySelect.selectedIndex])
                    ? wizardTerritorySelect.options[wizardTerritorySelect.selectedIndex].text
                    : 'Guadeloupe (971)';
                summaryCity.innerHTML = city
                    ? `<i class="ph ph-map-pin"></i> ${city} (${terrName})`
                    : `<i class="ph ph-map-pin"></i> Lieu à renseigner`;
            }
            const summaryCategory = document.getElementById('wizardSummaryCategory');
            const categorySelect = document.getElementById('wizardCategory');
            if (summaryCategory) {
                const categoryValue = categorySelect ? String(categorySelect.value || '').trim() : '';
                const categoryLabel = categoryValue
                    ? (categorySelect.options[categorySelect.selectedIndex]?.text || categoryValue)
                    : '';
                summaryCategory.innerHTML = categoryLabel
                    ? `<i class="ph-fill ph-wrench"></i> ${categoryLabel}`
                    : `<i class="ph-fill ph-wrench"></i> Catégorie à renseigner`;
            }
        }

        if (currentStep === 3) {
            if (typeof window.renderWizardPhotoPreviews === 'function') {
                window.renderWizardPhotoPreviews();
            }
        }

        if (currentStep === 5) {
            if (typeof window.updateWizardBudgetState === 'function') {
                window.updateWizardBudgetState();
            }
        }
    }

    // --- PHOTO SELECTION, PREVIEW & PERSISTENCE ENGINE ---
    window.renderWizardPhotoPreviews = function() {
        const wizardPhotoPreviewContainer = document.getElementById('wizardPhotoPreviewContainer');
        const wizardPhotoPlaceholder = document.getElementById('wizardPhotoPlaceholder');
        if (!wizardPhotoPreviewContainer || !wizardPhotoPlaceholder) return;

        wizardPhotoPreviewContainer.innerHTML = '';
        if (!window.wizardSelectedPhotos || window.wizardSelectedPhotos.length === 0) {
            wizardPhotoPlaceholder.style.display = 'block';
            wizardPhotoPreviewContainer.style.display = 'none';
            return;
        }

        wizardPhotoPlaceholder.style.display = 'none';
        wizardPhotoPreviewContainer.style.display = 'flex';

        window.wizardSelectedPhotos.forEach((file, idx) => {
            const imgContainer = document.createElement('div');
            imgContainer.style.cssText = "position: relative; width: 80px; height: 80px; margin: 4px; display: inline-block;";

            const img = document.createElement('img');
            img.style.cssText = "width: 100%; height: 100%; object-fit: cover; border-radius: 8px; border: 1px solid var(--border); shadow: var(--shadow-sm);";

            if (file._previewUrl) {
                img.src = file._previewUrl;
            } else {
                const reader = new FileReader();
                reader.onload = (e) => {
                    file._previewUrl = e.target.result;
                    img.src = e.target.result;
                };
                reader.readAsDataURL(file);
            }

            const removeBtn = document.createElement('button');
            removeBtn.type = 'button';
            removeBtn.innerHTML = '&times;';
            removeBtn.className = 'photo-remove-btn';
            removeBtn.setAttribute('aria-label', 'Supprimer la photo');
            removeBtn.style.cssText = "position: absolute; top: -6px; right: -6px; background: #E74C3C; color: white; border: none; border-radius: 50%; width: 22px; height: 22px; display: flex; align-items: center; justify-content: center; font-size: 16px; font-weight: bold; cursor: pointer; line-height: 1; z-index: 5; box-shadow: 0 2px 4px rgba(0,0,0,0.2);";
            removeBtn.onclick = (ev) => {
                ev.preventDefault();
                ev.stopPropagation(); // prevent triggering file picker
                window.wizardSelectedPhotos.splice(idx, 1);
                window.renderWizardPhotoPreviews();
            };

            imgContainer.appendChild(img);
            imgContainer.appendChild(removeBtn);
            wizardPhotoPreviewContainer.appendChild(imgContainer);
        });
    };

    const wizardPhotoUploadZone = document.getElementById('wizardPhotoUploadZone');
    const wizardPhotoInput = document.getElementById('wizardPhotoInput');

    if (wizardPhotoUploadZone) {
        wizardPhotoUploadZone.addEventListener('click', (e) => {
            if (e.target.closest('.photo-remove-btn')) return;
            if (wizardPhotoUploadZone.tagName === 'LABEL') return;
            const input = document.getElementById('wizardPhotoInput');
            if (input) input.click();
        });
    }

    const wizardPhotoHint = document.querySelector('#wizardPhotoUploadZone p[style*="text-muted"], #wizardPhotoUploadZone .text-muted');
    if (wizardPhotoHint) wizardPhotoHint.textContent = 'Jusqu’à 3 photos, facultatives. JPG, PNG ou WEBP, 5 Mo maximum.';

    if (wizardPhotoInput) {
        wizardPhotoInput.addEventListener('change', (e) => {
            const files = Array.from(e.target.files || []);
            if (files.length === 0) return;

            const allowedMimes = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
            const maxSize = 5 * 1024 * 1024; // 5MB

            if (!window.wizardSelectedPhotos) window.wizardSelectedPhotos = [];
            const room = 3 - window.wizardSelectedPhotos.length;
            if (room <= 0) {
                const full = '3 photos maximum. Retirez-en une pour en ajouter une autre.';
                if (window.NotificationService) window.NotificationService.showToast('error', full);
                else alert(full);
                e.target.value = '';
                return;
            }
            let kept = 0;
            files.forEach((file) => {
                if (kept >= room) return;
                const fileType = (file.type || '').toLowerCase();
                if (!allowedMimes.includes(fileType)) {
                    const msg = `Format de fichier non accepté pour "${file.name}". Seuls JPG, PNG et WEBP sont autorisés.`;
                    if (window.NotificationService) window.NotificationService.showToast('error', msg);
                    else alert(msg);
                    return;
                }

                if (file.size > maxSize) {
                    const msg = `La photo "${file.name}" dépasse la limite de 5 Mo (${(file.size / (1024 * 1024)).toFixed(1)} Mo).`;
                    if (window.NotificationService) window.NotificationService.showToast('error', msg);
                    else alert(msg);
                    return;
                }

                window.wizardSelectedPhotos.push(file);
                kept += 1;
            });
            if (files.length > room) {
                const extra = '3 photos maximum. Les suivantes n’ont pas été ajoutées.';
                if (window.NotificationService) window.NotificationService.showToast('error', extra);
                else alert(extra);
            }

            e.target.value = ''; // Reset input to allow selecting same file again if removed
            window.renderWizardPhotoPreviews();
        });
    }

    // --- TITLE ENGINE ---
    // Step 1 is only the description, so the keyboard never covers the titles.
    // On the next page the AI proposes three titles from the finished need.
    const TITLE_MAX = window.LYANN_REQUEST_TITLE_MAX || 60;
    const titleBlock = document.getElementById('wizardTitleBlock');
    const titleInput = document.getElementById('wizardTitleInput');
    const titleCounter = document.getElementById('wizardTitleCounter');
    const titleSuggestBtn = document.getElementById('wizardTitleSuggest');
    const titleChoices = document.getElementById('wizardTitleChoices');
    const titleStatus = document.getElementById('wizardTitleStatus');
    const titleEdit = document.getElementById('wizardTitleEdit');
    const descriptionInput = document.getElementById('wizardDescInput');
    let titleTouched = false;
    let titlePicked = false;
    let titleSuggestedFor = '';
    let titleRequestSeq = 0;
    let titlesFromOwnWords = false;
    let titleChosenByUser = false;

    function placeWizardTitleOnNextStep() {
        const step2 = document.querySelector('#modal-request-help .wizard-step[data-step="2"]');
        if (!titleBlock || !step2) return;
        const heading = step2.querySelector('h4');
        if (titleBlock.parentElement !== step2) {
            if (heading) step2.insertBefore(titleBlock, heading);
            else step2.prepend(titleBlock);
        }
        const helper = titleBlock.querySelector('p:not(#wizardTitleHeading):not(#wizardTitleStatus)');
        if (helper) helper.hidden = true;
        const heading2 = document.getElementById('wizardTitleHeading');
        if (heading2) heading2.textContent = 'Titre de l’annonce';
        const editLabel = titleEdit && titleEdit.querySelector('label');
        if (editLabel) editLabel.textContent = 'Modifier le titre';
        if (titleSuggestBtn) titleSuggestBtn.textContent = 'Autres titres';
        if (heading) heading.textContent = 'Domaine et catégorie';
        const intro = heading && heading.nextElementSibling;
        if (intro && intro.tagName === 'P') intro.hidden = true;
        const labels = { wizardDomain: 'Domaine', wizardCategory: 'Catégorie', wizardSubCat: 'Précision' };
        Object.keys(labels).forEach((id) => {
            const select = document.getElementById(id);
            const label = select && select.previousElementSibling;
            if (!label || label.tagName !== 'LABEL') return;
            label.textContent = labels[id];
            label.htmlFor = id;
        });
        step2.classList.add('wizard-step-compact');
    }
    placeWizardTitleOnNextStep();

    function titleFromNeed(text, max) {
        const limit = max || TITLE_MAX;
        let raw = String(text || '').replace(/\s+/g, ' ').trim();
        if (!raw) return '';
        raw = raw.replace(/^(bonjour|salut|hello|coucou)[,!.\s]+/i, '');
        const sentence = (raw.split(/[.!?\n]/)[0] || raw).trim() || raw;
        let out = sentence;
        if (out.length > limit) {
            out = out.slice(0, limit);
            const sp = out.lastIndexOf(' ');
            if (sp >= Math.min(18, limit - 10)) out = out.slice(0, sp);
            out = out.replace(/[,;:\-–—]\s*$/, '');
        }
        if (!out) return '';
        return (out.charAt(0).toUpperCase() + out.slice(1)).slice(0, limit);
    }

    function stripNeedLead(text) {
        let raw = String(text || '').replace(/\s+/g, ' ').trim();
        raw = raw.replace(/^(bonjour|salut|hello|coucou)[,!.\s]+/i, '');
        raw = raw.replace(/^(?:j['’]ai besoin d['’]|il me faudrait|je cherche|je voudrais|je souhaite|je veux)\s+/i, '');
        raw = raw.replace(/^j['’]ai\s+(?:(?:un|une|des)\s+)?(?:(?:problème|probleme|souci)\s+(?:de|d['’]|avec)\s*)?/i, '');
        raw = raw.replace(/^(?:besoin de)\s+/i, '');
        raw = raw.replace(/^(?:quelqu['’]un|une personne|un artisan|un professionnel)\s+pour\s+/i, '');
        return raw.trim();
    }

    function objectFromNeed(text) {
        return String(text || '')
            .replace(/^(réparer|reparer|dépanner|depanner|installer|nettoyer|changer|remplacer|garder|tondre|peindre|coudre|retoucher)\s+/i, '')
            .replace(/^(?:ma|mon|mes|sa|son|ses|une|un|le|la|les|l['’])\s+/i, '')
            .trim();
    }

    function threeTitlesFromNeed(description) {
        const sentence = titleFromNeed(description);
        const coreSource = stripNeedLead(description);
        const core = titleFromNeed(coreSource);
        const object = titleFromNeed(objectFromNeed(coreSource));
        const out = [];
        [core, sentence, object].forEach((item) => {
            const value = titleFromNeed(item);
            if (value && value.length >= 3 && !out.some((title) => title.toLowerCase() === value.toLowerCase())) out.push(value);
        });
        return out.slice(0, 3);
    }
    window.threeTitlesFromNeed = threeTitlesFromNeed;

    function applyWizardTitle(text, { picked = true } = {}) {
        if (!titleInput || !text) return;
        titleInput.value = String(text).slice(0, TITLE_MAX);
        titlePicked = picked;
        if (titleEdit) titleEdit.hidden = false;
        if (titleBlock) titleBlock.hidden = false;
        syncWizardTitleCounter();
    }

    function distinctWizardTitles(list, description) {
        const banned = String(description || '').replace(/\s+/g, ' ').trim().toLowerCase();
        const seen = new Set();
        const out = [];
        for (const item of list) {
            const title = String(item || '').replace(/\s+/g, ' ').trim();
            const key = title.toLowerCase();
            if (title.length < 3 || title.length > TITLE_MAX || key === banned || seen.has(key)) continue;
            seen.add(key);
            out.push(title);
        }
        return out;
    }

    function ensureWizardTitleFromNeed() {
        return titleInput ? titleInput.value.trim() : '';
    }
    window.titleFromNeed = titleFromNeed;
    window.ensureWizardTitleFromNeed = ensureWizardTitleFromNeed;

    function syncWizardTitleCounter() {
        if (titleCounter && titleInput) titleCounter.textContent = `${titleInput.value.length} / ${TITLE_MAX}`;
    }

    function setWizardTitleStatus(message, isError = false) {
        if (!titleStatus) return;
        if (!message) {
            titleStatus.hidden = true;
            titleStatus.textContent = '';
            return;
        }
        titleStatus.hidden = false;
        titleStatus.textContent = message;
        titleStatus.classList.toggle('is-error', isError);
    }

    function renderWizardTitleChoices(titles) {
        if (!titleChoices) return;
        titleChoices.replaceChildren();
        titles.forEach((text, index) => {
            const label = document.createElement('label');
            label.className = 'wizard-title-choice';
            const radio = document.createElement('input');
            radio.type = 'radio';
            radio.name = 'wizardTitleChoice';
            radio.value = String(index);
            const span = document.createElement('span');
            span.textContent = text;
            label.append(radio, span);
            radio.addEventListener('change', () => {
                if (!radio.checked || !titleInput) return;
                titleInput.value = text;
                titlePicked = true;
                titleChosenByUser = true;
                titleTouched = false;
                if (titleEdit) titleEdit.hidden = false;
                syncWizardTitleCounter();
            });
            titleChoices.appendChild(label);
        });
    }

    async function suggestWizardTitle({ force = false } = {}) {
        if (!titleInput || !descriptionInput) return;
        const description = descriptionInput.value.trim();
        if (description.length < 8) return;
        if (!force && ((titlePicked || titleTouched) || description === titleSuggestedFor)) return;
        if (force && description === titleSuggestedFor && (titlePicked || titleTouched) && titleInput.value.trim().length >= 3) {
            if (titleBlock) titleBlock.hidden = false;
            return;
        }
        titleSuggestedFor = description;
        titleChosenByUser = false;
        if (titleBlock) titleBlock.hidden = false;
        const seq = ++titleRequestSeq;
        renderWizardTitleChoices([]);
        if (titleSuggestBtn) {
            titleSuggestBtn.hidden = true;
            titleSuggestBtn.disabled = true;
        }
        setWizardTitleStatus('Recherche de titres…');
        const result = await window.LYANN_API_CLIENT?.suggestRequestTitles?.(description);
        if (seq !== titleRequestSeq) return;
        if (titleSuggestBtn) titleSuggestBtn.disabled = false;
        if (!force && (titlePicked || titleTouched)) return;

        const proposed = distinctWizardTitles([].concat(result?.titles || [], threeTitlesFromNeed(description)), description);
        if (!proposed.length && description.length <= TITLE_MAX / 2) proposed.push(titleFromNeed(description));
        if (proposed.length) {
            const choices = proposed.slice(0, 3);
            renderWizardTitleChoices(choices);
            const first = titleChoices?.querySelector('input[name="wizardTitleChoice"]');
            if (first && !titleTouched) {
                first.checked = true;
                applyWizardTitle(choices[0], { picked: true });
            }
            // Sans service de propositions, le titre ne vient que des mots de l'auteur : on le dit au lieu de le faire passer pour une suggestion.
            titlesFromOwnWords = Boolean(result?.error);
            setWizardTitleStatus(result?.error === 'RATE'
                ? 'Trop de demandes : le premier titre est retenu.'
                : (result?.error ? 'Repris de vos mots, modifiable.' : 'Titres proposés, modifiables.'));
            if (titleSuggestBtn) titleSuggestBtn.hidden = false;
            return;
        }
        renderWizardTitleChoices([]);
        titlesFromOwnWords = true;
        if (titleEdit) titleEdit.hidden = false;
        if (titleSuggestBtn) titleSuggestBtn.hidden = false;
        setWizardTitleStatus('Écrivez un titre ou précisez votre besoin.');
    }
    window.suggestWizardTitle = suggestWizardTitle;

    // Besoin très court (« J'ai une fuite ») : la catégorie reconnue complète les titres tirés des mots de l'auteur.
    function addWizardCategoryTitle(result) {
        if (!titleInput || !titleChoices || titleTouched || !result || result.classification_status !== 'CLASSIFIED') return;
        const description = descriptionInput ? descriptionInput.value.trim() : '';
        const core = titleFromNeed(stripNeedLead(description));
        const category = String(result.category || '').trim();
        if (!core || !category || core.length > 20) return;
        const words = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 4);
        const coreWords = words(core);
        if (words(category).some((w) => coreWords.some((c) => c.startsWith(w.slice(0, 5))))) return;
        const candidate = titleFromNeed(`${category} : ${core.charAt(0).toLowerCase()}${core.slice(1)}`);
        const current = Array.from(titleChoices.querySelectorAll('.wizard-title-choice span')).map((span) => span.textContent);
        if (!candidate || current.some((title) => title.toLowerCase() === candidate.toLowerCase())) return;
        const list = [candidate].concat(current).slice(0, 3);
        const selected = titleChosenByUser ? list.indexOf(titleInput.value.trim()) : 0;
        renderWizardTitleChoices(list);
        const radio = titleChoices.querySelectorAll('input[name="wizardTitleChoice"]')[Math.max(selected, 0)];
        if (radio) radio.checked = true;
        if (selected <= 0) applyWizardTitle(list[0], { picked: true });
        if (titlesFromOwnWords) setWizardTitleStatus('Repris de vos mots, modifiable.');
    }
    window.addWizardCategoryTitle = addWizardCategoryTitle;

    if (descriptionInput) {
        descriptionInput.addEventListener('input', () => {
            if (descriptionInput.value.trim() !== titleSuggestedFor) {
                titlePicked = false;
                titleTouched = false;
            }
        });
    }
    titleInput?.addEventListener('input', () => {
        titleTouched = true;
        if (titleInput.value.trim().length >= 3) titlePicked = true;
        if (titleEdit) titleEdit.hidden = false;
        syncWizardTitleCounter();
    });
    titleSuggestBtn?.addEventListener('click', () => {
        titleTouched = false;
        titlePicked = false;
        suggestWizardTitle({ force: true });
    });

    // --- STEP 4 DATE MODE ENGINE ---
    // A precise date only means something with both a day and an hour, so the two
    // fields appear together and only for that mode.
    const dateTypeSelect = document.getElementById('wizardDateType');
    const exactDateRow = document.getElementById('wizardExactDateRow');
    window.updateWizardDateState = function() {
        if (!dateTypeSelect || !exactDateRow) return;
        exactDateRow.hidden = dateTypeSelect.value !== 'EXACT';
    };
    dateTypeSelect?.addEventListener('change', window.updateWizardDateState);
    window.updateWizardDateState();

    // Single reader of the date and price answers, shared by the step 6 preview and
    // the publication payload: the author never reviews one thing and publishes another.
    function readWizardSchedule() {
        const mode = dateTypeSelect?.value || 'FLEXIBLE';
        if (mode !== 'EXACT') return { date_mode: mode, scheduled_at: null };
        const day = document.getElementById('wizardDateInput')?.value || '';
        const time = document.getElementById('wizardTimeInput')?.value || '';
        const parsed = day && time ? new Date(`${day}T${time}`) : null;
        return { date_mode: 'EXACT', scheduled_at: parsed && !Number.isNaN(parsed.getTime()) ? parsed.toISOString() : null };
    }

    function readWizardPrice() {
        if (window._lyannEditingRequestId && window.wizardPreservedPrice) return window.wizardPreservedPrice;
        return { price_mode: 'QUOTE', budget: null, budget_max: null };
    }

    // --- STEP 5 PRICE MODE ENGINE & PERSISTENCE ---
    window.wizardBudgetChoice = 'propositions';
    window.wizardFixedBudgetValue = '';
    window.wizardPreservedRange = null;

    function setPriceFieldsEnabled(container, inputs, enabled) {
        if (container) {
            container.style.opacity = enabled ? '1' : '0.5';
            container.style.pointerEvents = enabled ? 'auto' : 'none';
        }
        inputs.filter(Boolean).forEach(input => {
            input.disabled = !enabled;
            if (enabled) input.removeAttribute('disabled');
            else input.setAttribute('disabled', 'disabled');
            input.setAttribute('aria-disabled', String(!enabled));
            input.style.pointerEvents = enabled ? 'auto' : 'none';
            input.style.cursor = enabled ? 'text' : 'not-allowed';
            if (!enabled) input.value = '';
        });
    }

    window.updateWizardBudgetState = function() {
        const fixedInput = document.getElementById('wizardBudgetInput');
        if (!fixedInput) return;

        let currentChoice = window.wizardBudgetChoice || 'propositions';
        for (const radio of document.getElementsByName('wizardBudget')) {
            if (radio.checked) {
                currentChoice = radio.value;
                break;
            }
        }
        window.wizardBudgetChoice = currentChoice;
        const container = document.getElementById('wizardBudgetInputContainer');
        const enabled = currentChoice === 'maximum';
        if (container) {
            container.hidden = !enabled;
            container.style.display = enabled ? 'flex' : 'none';
        }
        setPriceFieldsEnabled(container, [fixedInput], enabled);
        if (enabled && window.wizardFixedBudgetValue) {
            fixedInput.value = window.wizardFixedBudgetValue;
        }
    };

    const budgetRadios = document.getElementsByName('wizardBudget');
    const wizardBudgetInput = document.getElementById('wizardBudgetInput');

    if (budgetRadios && budgetRadios.length > 0) {
        budgetRadios.forEach(radio => {
            radio.addEventListener('change', () => {
                if (radio.checked) {
                    window.wizardBudgetChoice = radio.value;
                    if (radio.value !== 'maximum') window.wizardPreservedRange = null;
                }
                window.updateWizardBudgetState();
            });
        });
    }

    if (wizardBudgetInput) {
        wizardBudgetInput.addEventListener('input', (e) => {
            let val = e.target.value;
            if (val !== '' && (parseFloat(val) < 0 || isNaN(parseFloat(val)))) {
                e.target.value = '';
                val = '';
            }
            window.wizardFixedBudgetValue = val;
        });
    }

    function fillWizardCommunes() {
        const territorySelect = document.getElementById('wizardTerritorySelect');
        const citySelect = document.getElementById('wizardCitySelect');
        if (!territorySelect || !citySelect) return;
        const previous = citySelect.value;
        const cities = territorySelect.value
            ? (window.lyannCommunesForTerritory || (() => []))(territorySelect.value)
            : [];
        citySelect.innerHTML = '';
        const placeholder = document.createElement('option');
        placeholder.value = '';
        placeholder.textContent = 'Choisir une commune';
        citySelect.appendChild(placeholder);
        cities.forEach((c) => {
            const opt = document.createElement('option');
            opt.value = c;
            opt.textContent = c;
            citySelect.appendChild(opt);
        });
        if (cities.includes(previous)) citySelect.value = previous;
    }
    document.addEventListener('change', (event) => {
        if (event.target && event.target.id === 'wizardTerritorySelect') fillWizardCommunes();
    });
    setTimeout(fillWizardCommunes, 0);

    // Une ligne au-dessus des listes : la catégorie proposée, ou les métiers plausibles à confirmer d'un geste.
    function renderWizardClassificationBanner(result) {
        const step2 = document.querySelector('#modal-request-help .wizard-step[data-step="2"]');
        const domainSelect = document.getElementById('wizardDomain');
        if (!step2) return;
        let banner = document.getElementById('ai-classification-banner');
        if (!banner) {
            banner = document.createElement('div');
            banner.id = 'ai-classification-banner';
            banner.setAttribute('role', 'status');
        }
        const anchor = domainSelect && domainSelect.previousElementSibling && domainSelect.previousElementSibling.tagName === 'LABEL'
            ? domainSelect.previousElementSibling : step2.firstChild;
        if (banner.nextSibling !== anchor) step2.insertBefore(banner, anchor);
        const esc = window.escapeSearchHtml;
        const classified = Boolean(result && result.classification_status === 'CLASSIFIED');
        const candidates = !classified && result && Array.isArray(result.candidates) ? result.candidates.slice(0, 3) : [];
        banner.className = `wizard-class-banner ${classified ? 'is-classified' : 'is-pending'}`;
        if (classified) {
            const understood = [result.category, result.subcategory].filter((v) => v && v !== 'Demande libre').join(' · ');
            banner.title = understood;
            banner.innerHTML = `<i class="ph-fill ph-check-circle" aria-hidden="true"></i><span class="wizard-class-banner-text"><b>Proposée :</b> ${esc(understood || result.category)}</span>`;
            return;
        }
        banner.removeAttribute('title');
        banner.innerHTML = candidates.length > 1
            ? `<i class="ph-fill ph-info" aria-hidden="true"></i><span class="wizard-class-banner-text"><b>À confirmer :</b></span><span class="wizard-class-banner-picks">${candidates.map((c, i) => `<button type="button" class="wizard-class-pick" data-pick="${i}">${esc(c.category)}</button>`).join('')}</span>`
            : `<i class="ph-fill ph-info" aria-hidden="true"></i><span class="wizard-class-banner-text"><b>Catégorie à préciser</b> ci-dessous</span>`;
        banner.querySelectorAll('.wizard-class-pick').forEach((button) => {
            button.addEventListener('click', async () => {
                const pick = candidates[Number(button.dataset.pick)];
                if (!pick) return;
                const confirmed = { classification_status: 'CLASSIFIED', universe: pick.universe, category: pick.category, subcategory: 'Demande libre' };
                await window.syncWizardTaxonomyDropdowns(confirmed);
                renderWizardClassificationBanner(confirmed);
            });
        });
    }

    if(btnNext) {
        btnNext.addEventListener('click', async () => {
            if (currentStep === 1) {
                const rawDomDesc = document.getElementById('wizardDescInput')?.value;
                const desc = (rawDomDesc || '').trim();

                console.log('[REAL NEXT] step before =', currentStep);
                console.log('[REAL NEXT] description DOM =', rawDomDesc);
                console.log('[REAL NEXT] stored description =', desc);
                console.log('[REAL NEXT] LyanAI =', !!window.LyanAI);

                if (desc.length < 10) {
                    alert("Décrivez votre besoin en quelques mots.");
                    return;
                }
                if (document.activeElement && typeof document.activeElement.blur === 'function') document.activeElement.blur();
                const descField = document.getElementById('wizardDescInput');
                if (descField) {
                    descField.readOnly = true;
                    setTimeout(() => { descField.readOnly = false; }, 350);
                }
                
                // Show loader
                btnNext.disabled = true;
                btnNext.setAttribute('aria-busy', 'true');
                btnNext.classList.add('is-working');
                let wait = document.getElementById('wizardWaitStatus');
                if (!wait && btnNext.parentElement) {
                    wait = document.createElement('p');
                    wait.id = 'wizardWaitStatus';
                    wait.className = 'wizard-wait-status';
                    wait.setAttribute('role', 'status');
                    btnNext.parentElement.insertBefore(wait, btnNext);
                }
                if (wait) {
                    wait.hidden = false;
                    wait.textContent = 'Nous préparons le titre et la catégorie.';
                }
                try { window.Capacitor?.Plugins?.Haptics?.impact?.({ style: 'LIGHT' }); } catch (_) {}

                const restoreNext = () => {
                    btnNext.disabled = false;
                    btnNext.removeAttribute('aria-busy');
                    btnNext.classList.remove('is-working');
                    if (wait) wait.hidden = true;
                };

                try {
                    window.__REAL_CLASSIFY_COUNT = (window.__REAL_CLASSIFY_COUNT || 0) + 1;
                    console.log('[REAL CLASSIFY COUNT]', window.__REAL_CLASSIFY_COUNT);
                    console.log('[REAL CLASSIFY INPUT]', desc);

                    const [, result] = await Promise.all([
                        typeof suggestWizardTitle === 'function' ? suggestWizardTitle({ force: true }) : Promise.resolve(),
                        window.LyanAI.classifyNeed(desc)
                    ]);
                    console.log('[REAL CLASSIFY OUTPUT]', result);

                    if (result.needs_clarification && desc.length < 5) {
                        alert("Précision requise : " + (result.clarification_question || "Veuillez donner quelques précisions sur votre besoin."));
                        restoreNext();
                        return; // stay on step 1
                    }

                    const domainSelect = document.getElementById('wizardDomain');
                    const catSelect = document.getElementById('wizardCategory');
                    const subCatSelect = document.getElementById('wizardSubCat');

                    window.__REAL_SYNC_COUNT = (window.__REAL_SYNC_COUNT || 0) + 1;
                    console.log('[REAL SYNC COUNT]', window.__REAL_SYNC_COUNT);
                    console.log('[REAL SYNC INPUT]', result);

                    // Dynamically synchronize Step 10 taxonomy dropdowns
                    const syncRes = await window.syncWizardTaxonomyDropdowns(result);

                    console.log('[REAL SYNC OUTPUT]', {
                        domain: domainSelect ? domainSelect.value : null,
                        category: catSelect ? catSelect.value : null,
                        subcategory: subCatSelect ? subCatSelect.value : null
                    });

                    renderWizardClassificationBanner(result);
                    if (typeof window.addWizardCategoryTitle === 'function') window.addWizardCategoryTitle(result);

                    window._lyannWizardClassification = result || null;
                    restoreNext();
                    goToStep(2);

                    if (domainSelect) console.log('[STEP17 OPTIONS DOMAIN]', Array.from(domainSelect.options).map(o => [o.value, o.selected]));
                    if (catSelect) console.log('[STEP17 OPTIONS CATEGORY]', Array.from(catSelect.options).map(o => [o.value, o.selected]));
                    if (subCatSelect) console.log('[STEP17 OPTIONS SUBCAT]', Array.from(subCatSelect.options).map(o => [o.value, o.selected]));
                } catch (e) {
                    console.error("AI Error:", e);
                    restoreNext();

                    // Distinguish classification failure from JS runtime error
                    if (e instanceof ReferenceError || e instanceof TypeError || e instanceof SyntaxError) {
                        // Runtime/code bug — do NOT silently fall back to wrong taxonomy
                        console.error('[WIZARD RUNTIME ERROR] A code error occurred after classification. NOT masking with fallback taxonomy.', e);
                        if (window.NotificationService) {
                            window.NotificationService.showToast('error', "Erreur technique interne. Veuillez réessayer.");
                        } else {
                            alert("Erreur technique interne. Veuillez réessayer.");
                        }
                        // Stay on current step — do NOT goToStep(2) with wrong values
                    } else {
                        // Classification failure or network error — proceed with fallback
                        console.warn('[WIZARD CLASSIFICATION FALLBACK]', { source: 'btnNext_catch', error: e.message || e });
                        goToStep(2);
                    }
                }
            } else if (currentStep < totalSteps) {
                if (currentStep === 2 && window.LYANN_TAXONOMY_UX?.isEnabled('noPreselect', window.LYANN_FEATURES)) {
                    const chosen = window.LYANN_TAXONOMY_UX.validateSelection({ category: document.getElementById('wizardCategory')?.value });
                    if (!chosen.ok) {
                        if (window.NotificationService) window.NotificationService.showToast('error', chosen.message);
                        else alert(chosen.message);
                        return;
                    }
                }
                if (currentStep === 2) {
                    const title = (document.getElementById('wizardTitleInput')?.value || '').trim();
                    if (title.length < 3) {
                        alert('Choisissez un titre, ou écrivez-en un.');
                        return;
                    }
                }
                if (currentStep === 4) {
                    const city = document.getElementById('wizardCitySelect')?.value || '';
                    if (!city) {
                        const message = 'Choisissez la commune de la mission.';
                        if (window.NotificationService) window.NotificationService.showToast('error', message);
                        else alert(message);
                        return;
                    }
                }
                if (document.activeElement && typeof document.activeElement.blur === 'function') document.activeElement.blur();
                goToStep(publishedRequestSteps[publishedRequestSteps.indexOf(currentStep) + 1]);
            }
        });
    }

    if(btnPrev) {
        btnPrev.addEventListener('click', () => {
            if (currentStep > 1) goToStep(publishedRequestSteps[publishedRequestSteps.indexOf(currentStep) - 1]);
        });
    }

    if(btnSubmit) {
        btnSubmit.addEventListener('click', async (e) => {
            e.preventDefault();
            if (btnSubmit.dataset.publishing === '1') return;
            btnSubmit.dataset.publishing = '1';
            const releasePublishLock = () => {
                btnSubmit.dataset.publishing = '';
                btnSubmit.disabled = false;
                btnSubmit.innerHTML = 'Publier mon besoin <i class="ph ph-paper-plane-right"></i>';
            };

            // Check API Client
            if (!window.LYANN_API_CLIENT) {
                releasePublishLock();
                alert("Erreur système : API Client indisponible.");
                return;
            }

            const currentUser = await window.LYANN_API_CLIENT.getCurrentUser();
            if (!currentUser) {
                releasePublishLock();
                window._lyannPublishResumeStep = 6;
                if (typeof window.openLoginModal === 'function') window.openLoginModal();
                return;
            }

            // Extract form inputs
            const desc = document.getElementById('wizardDescInput')?.value?.trim() || '';
            const categorySelect = document.getElementById('wizardCategory');
            // Drapeau taxonomyNoPreselect : on lit la valeur choisie (jamais le libellé d'une option vide ni le repli « Général »).
            const noPreselect = Boolean(window.LYANN_TAXONOMY_UX?.isEnabled('noPreselect', window.LYANN_FEATURES));
            const categoryText = noPreselect
                ? String(categorySelect?.value || '').trim()
                : (categorySelect ? (categorySelect.options[categorySelect.selectedIndex]?.text || categorySelect.value) : 'Général');

            const subCatSelect = document.getElementById('wizardSubCat');
            const subCatText = noPreselect
                ? String(subCatSelect?.value || '').trim()
                : (subCatSelect ? (subCatSelect.options[subCatSelect.selectedIndex]?.text || subCatSelect.value) : '');
            
            const territorySelect = document.getElementById('wizardTerritorySelect');
            const territoryVal = territorySelect ? (territorySelect.options[territorySelect.selectedIndex]?.text || territorySelect.value) : '971 - Guadeloupe';
            
            const citySelect = document.getElementById('wizardCitySelect');
            const cityVal = citySelect ? citySelect.value : '';

            // Reject the publication before any write when an answer is incomplete,
            // and send the author back to the step that needs it.
            const refuse = (message, step) => {
                if (window.NotificationService) window.NotificationService.showToast('error', message);
                else alert(message);
                releasePublishLock();
                goToStep(step);
            };

            if (noPreselect) {
                const chosen = window.LYANN_TAXONOMY_UX.validateSelection({ category: categoryText });
                if (!chosen.ok) {
                    refuse(chosen.message, 2);
                    return;
                }
            }

            const title = (document.getElementById('wizardTitleInput')?.value || '').trim().slice(0, TITLE_MAX);
            if (title.length < 3) {
                refuse("Donnez un titre court à votre annonce (3 à 60 caractères).", 2);
                return;
            }
            if (!cityVal) {
                refuse('Choisissez la commune de la mission.', 4);
                return;
            }

            const schedule = readWizardSchedule();
            if (schedule.date_mode === 'EXACT' && !schedule.scheduled_at) {
                refuse("Indiquez la date et l'heure précises de votre besoin.", 4);
                return;
            }

            const price = readWizardPrice();

            // `urgency` predates date_mode and still feeds legacy reads; keep the two
            // consistent rather than letting them drift apart.
            const urgencyVal = { ASAP: 'urgent', FLEXIBLE: 'flexible', EXACT: 'date', TO_AGREE: 'date' }[schedule.date_mode] || 'flexible';
            const territoryKey = territorySelect?.value || '';
            const allowedTerritories = ['guadeloupe', 'martinique', 'guyane', 'reunion', 'saint-martin'];
            if (!allowedTerritories.includes(territoryKey)) {
                refuse('Choisissez un territoire : Guadeloupe, Martinique, Guyane, La Réunion ou Saint-Martin.', 4);
                return;
            }
            const location = `${cityVal} (${territoryVal})`;
            const classificationFor = (row) => (row ? 'CLASSIFIED' : 'UNCLASSIFIED');

            const editingId = window._lyannEditingRequestId || null;
            btnSubmit.disabled = true;
            btnSubmit.innerHTML = editingId
                ? '<i class="ph ph-spinner spin"></i> Enregistrement...'
                : '<i class="ph ph-spinner spin"></i> Publication...';

            let createdRequest = null;
            let insertedCount = 0;
            let directId = null;
            let privateOnly = false;
            try {
                if (editingId) {
                    const taxonomy = await window.LyanAI.fetchTaxonomyFromDB({ strict: true });
                    const selectedTaxonomy = taxonomy.find(t => t.universe === document.getElementById('wizardDomain')?.value && t.category === categoryText && t.subcategory === subCatText);
                    const updated = await window.LYANN_API_CLIENT.updateRequest(editingId, {
                        title,
                        description: desc,
                        category: categoryText,
                        taxonomy_id: selectedTaxonomy?.id || null,
                        classification_status: classificationFor(selectedTaxonomy),
                        city: cityVal,
                        territory: territoryKey,
                        location,
                        budget: price.budget,
                        budget_max: price.budget_max,
                        price_mode: price.price_mode,
                        date_mode: schedule.date_mode,
                        scheduled_at: schedule.scheduled_at,
                        urgency: urgencyVal
                    });
                    window._lyannEditingRequestId = null;
                    window.wizardPreservedPrice = null;
                    modalRequestHelp.classList.remove('active');
                    document.body.style.overflow = '';
                    releasePublishLock();
                    if (typeof window.showPublicationNotice === 'function') {
                        window.showPublicationNotice({
                            status: updated && updated.public_moderation_status,
                            edited: true
                        }, 'Annonce mise à jour.');
                    }
                    if (typeof window.loadBokantajFeedFromSupabase === 'function') window.loadBokantajFeedFromSupabase({ force: true });
                    if (typeof window.loadExplorerResults === 'function') window.loadExplorerResults();
                    if (updated && typeof window.openLyannDetailModal === 'function') window.openLyannDetailModal(editingId, updated);
                    return;
                }
                const taxonomy = await window.LyanAI.fetchTaxonomyFromDB({ strict: true });
                const selectedTaxonomy = taxonomy.find(t => t.universe === document.getElementById('wizardDomain')?.value && t.category === categoryText && t.subcategory === subCatText);
                // Call real Supabase DB API
                directId = window._lyannDirectAskContactId;
                const audience = document.querySelector('#wizardDirectAudience input[name="wizardAudience"]:checked')?.value || 'person';
                privateOnly = Boolean(directId) && audience !== 'network';
                const photos = (window.wizardSelectedPhotos || []).slice(0, 3);
                const mediaUrls = [];
                for (const file of photos) {
                    const url = await window.LYANN_API_CLIENT.uploadRequestPhoto(file);
                    if (!url) throw new Error('Une photo n’a pas pu être envoyée.');
                    mediaUrls.push(url);
                }
                createdRequest = await window.LYANN_API_CLIENT.createRequest({
                    title: title,
                    description: desc,
                    category: categoryText,
                    taxonomy_id: selectedTaxonomy?.id || null,
                    classification_status: classificationFor(selectedTaxonomy),
                    city: cityVal,
                    territory: territoryKey,
                    location: location,
                    budget: price.budget,
                    budget_max: price.budget_max,
                    price_mode: price.price_mode,
                    date_mode: schedule.date_mode,
                    scheduled_at: schedule.scheduled_at,
                    urgency: urgencyVal,
                    status: 'OPEN',
                    visibility: privateOnly ? 'DIRECT' : 'PUBLIC',
                    target_user_id: privateOnly ? directId : null,
                    media_urls: mediaUrls
                });
            } catch (err) {
                console.error("❌ Erreur publication demande Supabase:", err);
                releasePublishLock();
                if (window.NotificationService) {
                    window.NotificationService.showToast('error', "Erreur lors de la publication : " + (err.message || "Erreur serveur"));
                } else {
                    alert("Erreur lors de la publication : " + (err.message || "Erreur serveur"));
                }
                return;
            }

            try {
                window.wizardSelectedPhotos = [];
                if (typeof window.renderWizardPhotoPreviews === 'function') {
                    window.renderWizardPhotoPreviews();
                }

                console.log("✅ Real Request successfully inserted into Supabase DB:", createdRequest);

                const descInput = document.getElementById('wizardDescInput');
                if (descInput) descInput.value = '';
                // Leave no answer behind: the next annonce starts from a clean wizard.
                if (titleInput) titleInput.value = '';
                if (titleBlock) titleBlock.hidden = true;
                titleTouched = false;
                titleSuggestedFor = '';
                syncWizardTitleCounter();
                if (dateTypeSelect) dateTypeSelect.value = 'FLEXIBLE';
                window.updateWizardDateState();
                window.wizardPreservedPrice = null;
                window.wizardBudgetChoice = 'propositions';
                window.wizardPreservedRange = null;
                window.wizardFixedBudgetValue = '';

                try {
                    if (directId && createdRequest?.id && window.LYANN_API_CLIENT.bindConversationRequest) {
                        await window.LYANN_API_CLIENT.bindConversationRequest(createdRequest.id, directId, privateOnly ? 'DIRECT' : 'PUBLIC');
                        insertedCount = 1;
                    }
                    if (!privateOnly) {
                    let recipientIds = [];
                    if (window._lyannTargetLyanneurId) {
                        recipientIds = [window._lyannTargetLyanneurId];
                        window._lyannTargetLyanneurId = null;
                    } else {
                        const candidates = await fetchCandidatesForPostPublishMatching();
                        if (window.LyannMatchingEngine) {
                            const matchRes = window.LyannMatchingEngine.findMatchingLyanneursForNeed(createdRequest, candidates);
                            if (matchRes && matchRes.lyanneurs) {
                                recipientIds = matchRes.lyanneurs.map(c => c.user_id || c.candidate_id).filter(Boolean);
                            }
                        }
                    }
                    if (directId) recipientIds = [...new Set([directId, ...recipientIds])];

                    if (recipientIds.length > 0 && createdRequest && createdRequest.id) {
                        const inviteRes = await window.LYANN_API_CLIENT.sendRequestInvitations(createdRequest.id, recipientIds);
                        insertedCount = inviteRes ? (inviteRes.inserted_count || insertedCount) : insertedCount;
                    }
                    }
                } catch (inviteErr) {
                    console.warn("Notice: Invitation dispatch info:", inviteErr);
                }

                // Show success toast
                window._lyannDirectAskContactId = null;
                window._lyannDirectAskContactName = '';

                // Dispatch global event and update UI
                window.dispatchEvent(new CustomEvent('lyann_request_created', { detail: createdRequest }));

                if (typeof window.loadUserRequestsUI === 'function') {
                    await window.loadUserRequestsUI();
                }

                // ÉCRAN APRÈS PUBLICATION V2 : RÉSUMÉ ET CONFIRMATION BDD
                await showWizardPostPublishStep(createdRequest, insertedCount);
            } catch (afterErr) {
                console.error("Annonce enregistrée, confirmation interrompue:", afterErr);
                if (window.NotificationService) {
                    window.NotificationService.showToast('success', requestAwaitsValidation(createdRequest) ? REQUEST_AWAITING_VALIDATION_MESSAGE : 'Votre besoin a été publié.');
                }
                try { await showWizardPostPublishStep(createdRequest, insertedCount); } catch (_) {}
            }
        });
    }
});

// --- HELPER CANDIDATES FETCH FOR POST PUBLISH MATCHING ---
async function fetchCandidatesForPostPublishMatching() {
    let list = [];
    try {
        if (window.LYANN_API_CLIENT && window.LYANN_API_CLIENT.supabase) {
            const currentUser = await window.LYANN_API_CLIENT.getCurrentUser().catch(() => null);
            const currentUserId = currentUser ? currentUser.id : null;

            const { data: dbProfiles } = await window.LYANN_API_CLIENT.supabase
                .from('profiles')
                .select('*')
                .neq('id', currentUserId || '00000000-0000-0000-0000-000000000000');

            if (dbProfiles && dbProfiles.length > 0) {
                list = dbProfiles.map(p => ({
                    id: p.id,
                    candidate_id: p.id,
                    user_id: p.id,
                    name: window.formatPublicName(p, null, 'Lyanneur'),
                    display_name: window.formatPublicName(p, null, 'Lyanneur'),
                    avatar: window.getLyannAvatarUrl(p.avatar_url),
                    role: p.headline || p.activity || 'Services',
                    category: p.category || p.activity || 'general',
                    city: p.city || p.location || 'Guadeloupe',
                    rating: p.rating || 5.0,
                    reviewsCount: p.reviews_count || 0,
                    skills: p.skills || [],
                    bio: p.bio || ''
                }));
            }
        }
    } catch (e) {
        console.warn("Candidates fetch error:", e);
    }
    return list;
}

// --- MODÉRATION DES ANNONCES : le texte annonce l'état réel, jamais une visibilité prématurée ---
const REQUEST_AWAITING_VALIDATION_MESSAGE = 'Votre annonce est dans Annonces, avec la mention Vérification.';
// Seul « approved » signifie visible publiquement. Tout autre état (pending, absent) attend.
function requestAwaitsValidation(request) {
    return !request || request.public_moderation_status !== 'approved';
}
window.requestAwaitsValidation = requestAwaitsValidation;

// --- ÉCRAN APRÈS PUBLICATION V2 : RÉSUMÉ & STATUT INVITATIONS REAL BDD ---
async function showWizardPostPublishStep(createdRequest, insertedCount = 0) {
    const wizardModal = document.getElementById('modal-request-help') || document.getElementById('wizardModal');
    if (!wizardModal) return;

    const modalBody = wizardModal.querySelector('.modal-body') || document.getElementById('wizardModalBody');
    const modalFooter = wizardModal.querySelector('.modal-footer') || document.getElementById('wizardModalFooter');
    if (!modalBody || !modalFooter) return;

    const steps = modalBody.querySelectorAll('.wizard-step, .wiz-step');
    steps.forEach(s => s.style.display = 'none');

    let stepPost = modalBody.querySelector('.wizard-step[data-step="post-publish"], #wizStepPostPublish');
    if (!stepPost) {
        stepPost = document.createElement('div');
        stepPost.className = 'wizard-step';
        stepPost.setAttribute('data-step', 'post-publish');
        stepPost.style.padding = '24px';
        modalBody.appendChild(stepPost);
    }
    stepPost.style.display = 'block';

    const progressFill = wizardModal.querySelector('.wizard-progress-fill');
    if (progressFill) progressFill.style.width = '100%';

    const titleStr = createdRequest.title || createdRequest.description || 'Besoin';
    const budgetStr = createdRequest.budget ? `${createdRequest.budget} € maximum` : 'Les Lyanneurs me proposent leurs prix';
    const locStr = createdRequest.location || 'Guadeloupe';

    const countNum = Number(insertedCount) || 0;
    const awaitingValidation = requestAwaitsValidation(createdRequest);
    const notificationMsg = countNum > 0
        ? `Nous l'avons également partagé à <strong>${countNum} Lyanneur${countNum > 1 ? 's' : ''}</strong> correspondant à votre besoin.`
        : (awaitingValidation
            ? `Vous la voyez tout de suite. Les autres membres la verront à la fin de la vérification.`
            : `Votre besoin est maintenant visible dans Annonces. Aucun Lyanneur n'a encore été prévenu.`);
    const publishTitle = awaitingValidation ? 'Annonce envoyée' : 'Votre Lyann est publié !';
    const publishSubtitle = awaitingValidation
        ? REQUEST_AWAITING_VALIDATION_MESSAGE
        : 'Votre besoin est maintenant visible dans Annonces.';
    const statusLabel = awaitingValidation ? 'Vérification' : (createdRequest.status || 'OPEN');

    const publishedCopy = !awaitingValidation;
    const headline = publishedCopy ? 'Votre annonce est publiée !' : publishTitle;
    const lead = publishedCopy
        ? 'Les Lyanneurs peuvent maintenant découvrir votre besoin et vous proposer leurs talents.'
        : publishSubtitle;
    stepPost.innerHTML = `
        <div class="lyann-publish-success" role="status">
            <div class="lyann-publish-success-mark" aria-hidden="true"><i class="ph ph-check"></i></div>
            <h3>${headline}</h3>
            <p>${lead}</p>
            <p class="lyann-publish-success-creole">Sé lyann a lòt</p>
            <div class="lyann-publish-success-track" aria-hidden="true"><span></span></div>
            <p class="lyann-publish-success-return">Retour aux annonces…</p>
        </div>
    `;
    modalFooter.innerHTML = '';

    const createdRequestId = createdRequest ? (createdRequest.id || createdRequest.request_id) : null;
    if (createdRequestId) {
        window._lastCreatedRequestId = createdRequestId;
        window._lastCreatedRequestObject = createdRequest;
    }

    window.setTimeout(() => {
        wizardModal.classList.remove('active');
        document.body.style.overflow = '';
        const here = window.location.pathname || '';
        const onAnnonces = /results(?:\.html)?$/i.test(here) && new URLSearchParams(window.location.search).get('mode') === 'annonces';
        if (onAnnonces && typeof window.lyannRefreshExplorerResults === 'function') {
            window.lyannRefreshExplorerResults();
            return;
        }
        const router = window.LYANN_ROUTER;
        if (router && typeof router.go === 'function') {
            router.go('annonces');
            return;
        }
        window.location.assign('results.html?mode=annonces');
    }, 1800);
}

// --- FICHE DÉTAILLÉE DU LYANN (MODAL FICHE LYANN) ---
let lyannDetailOpenGeneration = 0;

function bindLyannDetailFooterClose() {
    const footerClose = document.getElementById('closeLyannDetailFooterBtn');
    if (!footerClose || footerClose.dataset.bound === 'true') return;
    footerClose.dataset.bound = 'true';
    footerClose.addEventListener('click', () => window.closeLyannDetailSurface('footer'));
}

function renderLyannDetailLoadingFooter() {
    const footerEl = document.getElementById('lyannDetailFooter');
    if (!footerEl) return;
    footerEl.innerHTML = `
        <button type="button" class="btn btn-outline" id="closeLyannDetailFooterBtn" style="flex: 1; justify-content: center;">Fermer</button>
    `;
    bindLyannDetailFooterClose();
}

window.closeLyannDetailSurface = function(reason = 'close') {
    lyannDetailOpenGeneration += 1;
    if (window.LYANN_SURFACES?.isOpen?.('lyann-detail')) {
        return window.LYANN_SURFACES.close('lyann-detail', { reason });
    }
    const modal = document.getElementById('lyannDetailModal');
    if (modal) {
        modal.classList.remove('active', 'lyann-surface-active');
        modal.style.display = 'none';
        modal.setAttribute('aria-hidden', 'true');
    }
    if (!document.body.classList.contains('lyann-messaging-open') && !window.LYANN_SURFACES?.current?.()) {
        document.body.style.overflow = '';
    }
    return false;
};

window.openLyannDetailModal = async function(requestId, initialData = null) {
    // 3.2C-2 : le détail d'une annonce demande un compte. Aucune donnée détaillée n'est demandée avant l'authentification.
    if (window.LYANN_ROUTER?.requireAuthForInteraction) {
        const allowed = await window.LYANN_ROUTER.requireAuthForInteraction('requestDetail', { requestId: String(requestId || '') });
        if (allowed !== true) return;
    }
    const generation = ++lyannDetailOpenGeneration;
    let modal = document.getElementById('lyannDetailModal');
    if (!modal) {
        // Dynamically create modal if not present on page
        modal = document.createElement('div');
        modal.className = 'modal-overlay';
        modal.id = 'lyannDetailModal';
        modal.style.display = 'none';
        modal.innerHTML = `
            <div class="modal-card" style="max-width: 540px; width: 90%; background: #FFF; border-radius: 20px; box-shadow: 0 20px 40px rgba(0,0,0,0.15); overflow: hidden; position: relative;">
                <div class="modal-header" style="display: flex; justify-content: space-between; align-items: center; padding: 16px 20px; border-bottom: 1px solid #E2E8F0; background: #FAFDFB;">
                    <div>
                        <span class="badge" id="lyannDetailBadge" style="background: rgba(74,124,89,0.12); color: var(--primary); font-weight: 700; font-size: 0.78rem; padding: 4px 10px; border-radius: 20px;">LYANN</span>
                        <span id="lyannDetailAge" style="font-size: 0.75rem; color: #64748B;"></span>
                        <h4 id="lyannDetailTitle" style="margin: 6px 0 0 0; font-size: 1.15rem; font-weight: 800; color: #1E2822;">Besoin d'entraide</h4>
                    </div>
                    <div style="display: flex; align-items: center; gap: 8px;">
                        <button type="button" class="lyann-favorite-btn btn-fav-toggle" id="lyannDetailFavBtn" data-favorite-type="REQUEST" data-favorite-id="${requestId}" data-fav-type="REQUEST" data-fav-id="${requestId}" data-surface="lyann-detail" aria-label="Ajouter aux favoris" title="Ajouter aux favoris" style="background: none; border: none; padding: 6px; font-size: 1.3rem; cursor: pointer; color: #94A3B8; display: inline-flex; align-items: center; justify-content: center; width: 44px; height: 44px; min-width: 44px; min-height: 44px; position: relative; z-index: 20; pointer-events: auto; touch-action: manipulation; -webkit-tap-highlight-color: transparent; flex-shrink: 0;">
                            <i class="ph ph-bookmark-simple"></i>
                        </button>
                        <span id="lyannDetailStatus" style="font-size: 0.8rem; font-weight: 700; color: var(--primary);">● OPEN</span>
                        <button type="button" class="modal-close" id="closeLyannDetailModalBtn" style="background: none; border: none; font-size: 1.4rem; cursor: pointer; color: #64748B;">&times;</button>
                    </div>
                </div>
                <div class="modal-body" id="lyannDetailBody" style="padding: 20px; max-height: 70vh; overflow-y: auto;"></div>
                <div class="modal-footer" id="lyannDetailFooter" style="padding: 14px 20px; border-top: 1px solid #E2E8F0; background: #F8FAFC;"></div>
            </div>
        `;
        document.body.appendChild(modal);
        if (window.LYANN_SURFACES) {
            window.LYANN_SURFACES.register('lyann-detail', {
                element: modal,
                mode: 'child',
                hideBottomNav: true,
                lockBody: true
            });
        }

        modal.addEventListener('click', (e) => {
            if (e.target === modal) {
                window.closeLyannDetailSurface('backdrop');
            }
        });
    }

    const titleEl = document.getElementById('lyannDetailTitle');
    const badgeEl = document.getElementById('lyannDetailBadge');
    const statusEl = document.getElementById('lyannDetailStatus');
    const bodyEl = document.getElementById('lyannDetailBody');
    const footerEl = document.getElementById('lyannDetailFooter');

    if (bodyEl) {
        bodyEl.innerHTML = `
            <div style="text-align: center; padding: 30px;">
                <i class="ph ph-spinner spinner" style="font-size: 2rem; color: var(--primary);"></i>
                <p style="margin-top: 10px; color: var(--text-muted);">Chargement du Lyann...</p>
            </div>
        `;
    }

    renderLyannDetailLoadingFooter();

    if (window.LYANN_SURFACES) {
        window.LYANN_SURFACES.register('lyann-detail', { element: modal, mode: 'child', hideBottomNav: true, lockBody: true });
        window.LYANN_SURFACES.open('lyann-detail', { requestId });
    } else {
        modal.style.display = 'flex';
        modal.classList.add('active');
        document.body.style.overflow = 'hidden';
    }
    modal.classList.add('opened-from-chat');
    modal.style.setProperty('z-index', '1000005', 'important');

    // Close button handler
    const closeBtn = document.getElementById('closeLyannDetailModalBtn');
    if (closeBtn && !closeBtn.dataset.bound) {
        closeBtn.dataset.bound = 'true';
        closeBtn.onclick = () => window.closeLyannDetailSurface('close-button');
    }

    let requestData = initialData || null;
    let authorProf = initialData ? (initialData.profiles || null) : null;

    await window.LYANN_AUTH_STATE?.ready?.();
    if (generation !== lyannDetailOpenGeneration) return;
    const publicRead = !window.LYANN_AUTH_STATE?.isAuthenticated?.();
    if (!requestData && publicRead) {
        try {
            requestData = (await window.LYANN_EXPLORER_REPOSITORY.loadRequests()).find(row => row.id === requestId) || null;
            authorProf = requestData?.profiles || null;
        } catch (_) {
            if (generation !== lyannDetailOpenGeneration) return;
            if (bodyEl) bodyEl.textContent = 'Annonce temporairement indisponible. Réessayez.';
            renderLyannDetailLoadingFooter();
            return;
        }
    }
    if (generation !== lyannDetailOpenGeneration) return;
    if (!requestData && !publicRead && window.LYANN_API_CLIENT && window.LYANN_API_CLIENT.supabase) {
        try {
            const { data, error } = await window.LYANN_API_CLIENT.supabase
                .from('requests')
                .select('*')
                .eq('id', requestId)
                .single();

            if (data && !error) {
                requestData = data;
                authorProf = await window.LYANN_API_CLIENT.getPublicProfileWithReputation(data.requester_id);
            }
        } catch (e) {
            console.warn("Detail Lyann Supabase error:", e);
        }
    }
    if (generation !== lyannDetailOpenGeneration) return;

    if (!requestData && typeof currentFlashPosts !== 'undefined') {
        const found = currentFlashPosts.find(p => (p.request_id === requestId || p.id === requestId));
        if (found) {
            requestData = {
                id: found.request_id || found.id,
                title: found.title || 'Besoin d\'entraide',
                description: found.content || found.description,
                category: found.category || 'Général',
                location: found.location || found.author_city,
                budget: found.budget,
                status: found.status || 'OPEN',
                created_at: found.created_at,
                requester_id: found.author_id
            };
            authorProf = {
                first_name: (found.author_name || '').split(' ')[0],
                last_name: (found.author_name || '').split(' ')[1] || '',
                avatar_url: found.author_avatar,
                city: found.author_city
            };
        }
    }

    if (!requestData) {
        if (bodyEl) bodyEl.innerHTML = '<div style="color: #DC2626; text-align: center; padding: 20px;">Impossible de charger ce Lyann.</div>';
        renderLyannDetailLoadingFooter();
        return;
    }
    if (generation !== lyannDetailOpenGeneration) return;

    const authorName = authorProf ? window.formatPublicName(authorProf, null, 'Lyanneur') : 'Lyanneur';
    const authorAvatar = window.getLyannAvatarUrl(authorProf?.avatar_url);
    const locationStr = requestData.location || authorProf?.city || 'Lieu à préciser';
    const dateStr = requestData.created_at ? new Date(requestData.created_at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }) : 'Récemment';

    // The taxonomy holds the subcategory, referenced by taxonomy_id on the record.
    let taxonomyLeaves = [];
    try {
        taxonomyLeaves = await window.LyanAI?.fetchTaxonomyFromDB?.({ strict: true }) || [];
    } catch (_) {
        taxonomyLeaves = [];
    }
    if (generation !== lyannDetailOpenGeneration) return;

    if (titleEl) titleEl.textContent = requestData.title || 'Demande d\'entraide';
    if (badgeEl) {
        const taxonomyText = window.LYANN_ANNONCE_FORMAT?.categoryLine(requestData, taxonomyLeaves);
        const resolverOn = window.LYANN_TAXONOMY_UX?.isEnabled('resolver', window.LYANN_FEATURES);
        badgeEl.textContent = `LYANN · ${taxonomyText || (resolverOn ? window.LYANN_TAXONOMY_UX.EMPTY_LABEL : (requestData.category || 'Général'))}`;
    }
    const ageEl = document.getElementById('lyannDetailAge');
    if (ageEl) {
        const age = window.LYANN_ANNONCE_FORMAT?.relativeAge(requestData.created_at);
        ageEl.textContent = age ? `· ${age}` : '';
        if (age) ageEl.title = `Publiée le ${dateStr}`;
    }
    if (statusEl) {
        const statusBadge = window.getRequestStatusBadge?.(requestData.status);
        statusEl.textContent = statusBadge?.label || 'Ouverte';
    }

    const favDetailBtn = document.getElementById('lyannDetailFavBtn');
    if (favDetailBtn && requestData.id) {
        favDetailBtn.dataset.favoriteId = requestData.id;
        favDetailBtn.dataset.favId = requestData.id;
        favDetailBtn.dataset.favoriteType = 'REQUEST';
        favDetailBtn.dataset.favType = 'REQUEST';
    }
    if (typeof window.syncFavoriteButtonStates === 'function') {
        window.syncFavoriteButtonStates();
    }

    const currentUserId = window.LYANN_AUTH_STATE?.getSnapshot?.().userId || window.CURRENT_USER_ID || null;
    const isOwnLyann = currentUserId && requestData.requester_id === currentUserId;

    if (bodyEl) {
        let photosHTML = '';
        if (requestData.media_urls && requestData.media_urls.length > 0) {
            photosHTML = `
                <div style="display: flex; gap: 10px; margin-top: 14px; overflow-x: auto;">
                    ${requestData.media_urls.map(url => `<img src="${url}" style="max-height: 140px; border-radius: 10px; object-fit: cover;">`).join('')}
                </div>
            `;
        }

        // The detail surface reads the record through the same formatters as the
        // Explorer card, so the two never disagree about a date or a price.
        const annonceFormat = window.LYANN_ANNONCE_FORMAT;
        const priceText = annonceFormat ? annonceFormat.priceLabel(requestData) : null;
        const priceMode = String(requestData.price_mode || '').toUpperCase();
        const priceCaption = priceMode === 'RANGE' ? 'Budget annoncé' : (priceMode === 'QUOTE' || !requestData.budget ? 'Prix' : 'Budget maximum');
        const priceHTML = priceText ? `
                <div style="background: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 12px; padding: 12px 16px; margin: 14px 0; display: flex; justify-content: space-between; align-items: center; gap: 12px;">
                    <span style="color: #64748B; font-weight: 600; font-size: 0.9rem;"><i class="ph ph-wallet"></i> ${priceCaption}</span>
                    <span style="font-size: 1.15rem; font-weight: 800; color: var(--primary-dark);">${window.escapeHtmlAttr(priceText)}</span>
                </div>
            ` : '';

        const dateText = annonceFormat ? annonceFormat.dateLabel(requestData) : null;
        const distanceText = window.LYANN_GEO?.describeDistanceTo?.(requestData.location) || null;
        const factRow = (icon, label, text, hint) => text ? `
                <li${hint ? ` title="${window.escapeHtmlAttr(hint)}"` : ''} style="display: flex; align-items: baseline; gap: 8px;">
                    <span aria-hidden="true" style="flex-shrink: 0;">${icon}</span>
                    <span style="position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0,0,0,0);">${window.escapeHtmlAttr(label)} : </span>
                    <span>${window.escapeHtmlAttr(text)}</span>
                </li>` : '';
        const factsHTML = `
            <ul style="list-style: none; margin: 0 0 14px; padding: 0; display: flex; flex-direction: column; gap: 6px; font-size: 0.93rem; color: #42504a;">
                ${factRow('📍', 'Lieu', [locationStr, distanceText].filter(Boolean).join(' · '), distanceText ? 'Distance approximative entre communes' : '')}
                ${factRow('🗓️', 'Date', dateText)}
            </ul>`;

        const authorBadge = annonceFormat?.verifiedLabel(authorProf);
        const authorRating = annonceFormat?.ratingLabel(authorProf);
        const authorMetaHTML = [
            authorBadge ? `<span style="display: inline-flex; align-items: center; gap: 3px; font-weight: 700; color: #2F6B45;"><i class="ph-fill ph-seal-check" aria-hidden="true"></i>${window.escapeHtmlAttr(authorBadge)}</span>` : '',
            authorRating ? `<span style="display: inline-flex; align-items: center; gap: 3px; font-weight: 700; color: #8A6A18;"><i class="ph-fill ph-star" aria-hidden="true"></i>${window.escapeHtmlAttr(authorRating)}</span>` : ''
        ].filter(Boolean).join('');

        // The author header opens the canonical public profile. A heading-free overlay
        // keeps the existing markup intact; the anonymous discovery contract withholds
        // the author identifier, so no affordance is rendered without one.
        const authorId = requestData.requester_id || authorProf?.id || '';
        const authorNeedsSignIn = !authorId && !window.LYANN_AUTH_STATE?.isAuthenticated?.();
        const authorTriggerStyle = 'position: absolute; inset: 0; min-width: 44px; min-height: 48px; background: none; border: 0; margin: 0; padding: 0; color: transparent; cursor: pointer; z-index: 2;';
        const authorTriggerHTML = authorId
            ? `<button type="button" id="lyannDetailAuthorBtn" data-member-id="${window.escapeHtmlAttr(authorId)}" aria-label="Voir le profil de ${window.escapeHtmlAttr(authorName)}" style="${authorTriggerStyle}"></button>`
            : authorNeedsSignIn
                ? `<button type="button" id="lyannDetailAuthorBtn" aria-label="Se connecter pour voir le profil de ${window.escapeHtmlAttr(authorName)}" style="${authorTriggerStyle}"></button>`
                : '';

        bodyEl.innerHTML = `
            <div style="position: relative; display: flex; align-items: center; gap: 12px; margin-bottom: 16px; padding-bottom: 12px; border-bottom: 1px solid #F1F5F9;">
                ${authorTriggerHTML}
                <img src="${authorAvatar}" alt="${window.escapeHtmlAttr(authorName)}" style="width: 48px; height: 48px; border-radius: 50%; object-fit: cover;">
                <div style="min-width: 0;">
                    <strong style="font-size: 1rem; color: #1E2822; display: block;">${window.escapeHtmlAttr(authorName)}</strong>
                    <span style="font-size: 0.85rem; color: #64748B; display: inline-flex; align-items: center; gap: 10px; flex-wrap: wrap;">${authorMetaHTML || `Publiée le ${dateStr}`}</span>
                </div>
            </div>

            ${factsHTML}

            <div style="color: #334155; font-size: 0.96rem; line-height: 1.6; white-space: pre-wrap; margin-bottom: 12px;">${window.escapeHtmlAttr(String(requestData.description || requestData.title || '').trim())}</div>

            ${priceHTML}
            ${photosHTML}
        `;

        document.getElementById('lyannDetailAuthorBtn')?.addEventListener('click', (event) => {
            const memberId = event.currentTarget.dataset.memberId;
            if (!memberId) {
                window.LYANN_ROUTER?.requireAuthForInteraction?.('requestAuthor', { requestId: requestData.id });
                return;
            }
            // The annonce is the parent surface: replace it rather than stacking modals.
            window.closeLyannDetailSurface('author-profile');
            window.openPublicMemberProfile?.(memberId, 'lyannDetailAuthor');
        });
    }

    if (generation !== lyannDetailOpenGeneration) return;
    if (footerEl) {
        if (isOwnLyann) {
            footerEl.innerHTML = `
                <div class="lyann-own-toolbar">
                    <button type="button" class="is-edit" id="btnEditMyLyann"><i class="ph ph-pencil-simple"></i> Modifier</button>
                    <button type="button" class="is-delete" id="btnDeleteMyAnnouncement"><i class="ph ph-trash"></i> Supprimer</button>
                </div>
                <button type="button" class="btn btn-outline" id="closeLyannDetailFooterBtn">Fermer</button>
            `;
            bindLyannDetailFooterClose();
            document.getElementById('btnEditMyLyann')?.addEventListener('click', () => {
                window.openAnnouncementEditor(requestData.id);
            });
            document.getElementById('btnDeleteMyAnnouncement')?.addEventListener('click', () => {
                window.deleteMyAnnouncement(requestData.id);
            });
        } else if (requestData.status !== 'OPEN') {
            footerEl.innerHTML = `
                <button type="button" class="btn btn-outline" id="closeLyannDetailFooterBtn" style="flex: 1; justify-content: center;">Fermer</button>
                <span style="flex: 2; color: #64748B; font-size: 0.88rem;">Cette annonce n’est plus ouverte aux propositions.</span>
            `;
            bindLyannDetailFooterClose();
        } else {
            footerEl.innerHTML = `
                <button type="button" class="btn btn-primary" id="btnHelpLyannFromModal">
                    <i class="ph ph-handshake"></i> Lyanner
                </button>
                <button type="button" class="btn btn-outline" id="closeLyannDetailFooterBtn">Fermer</button>
            `;
            bindLyannDetailFooterClose();
            document.getElementById('btnHelpLyannFromModal')?.addEventListener('click', () => {
                window.closeLyannDetailSurface('help');
                window.LYANN_ROUTER.go('messages', {
                    contactId: requestData.requester_id, name: authorName, requestId: requestData.id,
                    initialNeed: { requestId: requestData.id, requesterId: requestData.requester_id,
                        helperId: window.LYANN_AUTH_STATE?.getSnapshot?.().userId, title: requestData.title }
                });
            });
        }
    }
};


// --- RENDER USER REAL REQUESTS UNDER 'MES DEMANDES' ---
window.loadUserRequestsUI = async function() {
    const container = document.getElementById('myRequestsList');
    if (!container) return;

    if (!window.LYANN_API_CLIENT) return;

    const user = await window.LYANN_API_CLIENT.getCurrentUser();
    if (!user) {
        container.innerHTML = '<div class="empty-state-message">Connectez-vous pour voir vos demandes.</div>';
        return;
    }

    try {
        const requests = await window.LYANN_API_CLIENT.getRequests({ requester_id: user.id });
        if (!requests || requests.length === 0) {
            container.innerHTML = '<div class="empty-state-message">Vous n\'avez pas encore publié de demande.</div>';
            return;
        }

        let html = '<div class="user-requests-grid" style="display: grid; gap: 12px; margin-top: 10px;">';
        const esc = window.escapeHtmlAttr;
        const statusLabels = { OPEN: 'Ouverte', IN_PROGRESS: 'En cours', ASSIGNED: 'Attribuée', COMPLETED: 'Terminée', CLOSED: 'Clôturée', CANCELLED: 'Annulée', EXPIRED: 'Expirée' };
        for (const req of requests) {
            const dateStr = req.created_at ? new Date(req.created_at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' }) : 'Récemment';
            const budgetStr = req.budget ? `${esc(req.budget)} € maximum` : 'Les Lyanneurs me proposent leurs prix';
            const statusKey = String(req.status || 'OPEN').toUpperCase();
            const statusLabel = statusLabels[statusKey] || 'Ouverte';

            html += `
                <div class="request-card-item" data-id="${esc(req.id)}" style="background: var(--surface, #fff); border: 1px solid var(--border, #e2e8f0); border-radius: 12px; padding: 16px; box-shadow: 0 1px 3px rgba(0,0,0,0.05);">
                    <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 8px;">
                        <div>
                            <span class="badge" style="background: #EBF3EE; color: #2D5A39; font-weight: 700; font-size: 0.75rem; padding: 4px 8px; border-radius: 6px; text-transform: uppercase;">${esc(window.LYANN_TAXONOMY_UX ? window.LYANN_TAXONOMY_UX.displayCategory(req, null, { legacy: 'Besoin', features: window.LYANN_FEATURES }) : (req.category || 'Besoin'))}</span>
                            <h5 style="margin: 6px 0 2px 0; font-size: 1.05rem; font-weight: 700;">${esc(req.title || 'Sans titre')}</h5>
                        </div>
                        <span style="font-weight: 800; font-size: 1.1rem; color: var(--primary, #2D5A39);">${budgetStr}</span>
                    </div>
                    <p style="font-size: 0.9rem; color: #4a5568; margin-bottom: 12px; line-height: 1.4;">${esc(req.description || 'Pas de description')}</p>
                    <div style="display: flex; justify-content: space-between; align-items: center; font-size: 0.8rem; color: #718096; border-top: 1px solid #f0f0f0; padding-top: 8px;">
                        <span><i class="ph ph-map-pin"></i> ${esc(req.location || 'Guadeloupe')}</span>
                        <span><i class="ph ph-clock"></i> ${dateStr}</span>
                        <span class="status-pill" style="font-weight: 700; color: #2b6cb0;">● ${statusLabel}</span>
                    </div>
                </div>
            `;
        }
        html += '</div>';
        container.innerHTML = html;

    } catch (e) {
        console.error("Erreur chargement demandes utilisateur:", e);
        container.innerHTML = '<div class="empty-state-message">Erreur de chargement des demandes.</div>';
    }
};

// --- RENDER LYANNEUR RECEIVED INVITATIONS UNDER 'DEMANDES REÇUES' ---
window.loadUserReceivedInvitationsUI = async function() {
    const container = document.getElementById('accountReceivedInvitationsContainer');
    const badgeSpan = document.getElementById('accountReceivedInvitationsBadge');

    if (!window.LYANN_API_CLIENT) return;

    try {
        const invitations = await window.LYANN_API_CLIENT.getReceivedInvitations();

        if (badgeSpan) {
            const pendingCount = invitations.filter(i => i.status === 'PENDING').length;
            badgeSpan.textContent = `${pendingCount} nouvelle(s) / ${invitations.length} au total`;
        }

        if (!container) return;

        if (!invitations || invitations.length === 0) {
            container.innerHTML = '<div class="empty-state-message" style="padding: 16px; text-align: center; color: var(--text-muted); font-size: 0.88rem;">Vous n\'avez reçu aucune invitation pour le moment.</div>';
            return;
        }

        let html = '<div style="display: flex; flex-direction: column; gap: 12px;">';
        for (const inv of invitations) {
            const req = inv.requests || {};
            const requester = inv.requester || {};
            const requesterName = window.formatPublicName(requester, null, 'Un utilisateur');
            const dateStr = inv.created_at ? new Date(inv.created_at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }) : '';
            const budgetStr = req.budget ? `${req.budget} € maximum` : 'Les Lyanneurs me proposent leurs prix';

            let statusBadgeHtml = '';
            let actionsHtml = '';

            if (inv.status === 'PENDING') {
                statusBadgeHtml = '<span style="background: #FFF8E1; color: #D4A843; font-weight: 700; font-size: 0.75rem; padding: 4px 8px; border-radius: 6px;">● En attente</span>';
                actionsHtml = `
                    <div style="display: flex; gap: 8px; margin-top: 12px; flex-wrap: wrap;">
                        <button class="btn btn-outline btn-sm btn-inv-decline" data-inv-id="${inv.id}" style="color: #C95140; border-color: #CBD5E1; font-size: 0.82rem; padding: 6px 12px;">
                            <i class="ph ph-x"></i> Décliner
                        </button>
                        <button class="btn btn-primary btn-sm btn-inv-accept" data-inv-id="${inv.id}" data-req-title="${req.title || 'Demande'}" data-requester-name="${requesterName}" data-requester-id="${inv.requester_id}" style="background: var(--primary); font-weight: 800; font-size: 0.85rem; padding: 6px 14px;">
                            <i class="ph ph-handshake"></i> Lyanner
                        </button>
                    </div>
                `;
            } else if (inv.status === 'ACCEPTED') {
                statusBadgeHtml = '<span style="background: #E8F5E9; color: #2E7D32; font-weight: 700; font-size: 0.75rem; padding: 4px 8px; border-radius: 6px;">✔ Acceptée</span>';
                actionsHtml = `
                    <div style="margin-top: 10px;">
                        <button class="btn btn-outline btn-sm btn-inv-open-chat" data-conv-id="${inv.conversation_id}" data-requester-name="${requesterName}" data-requester-id="${inv.requester_id}" style="font-size: 0.82rem; padding: 6px 12px; border-color: var(--primary); color: var(--primary);">
                            <i class="ph ph-chats-teardrop"></i> Ouvrir le Chat
                        </button>
                    </div>
                `;
            } else if (inv.status === 'DECLINED') {
                statusBadgeHtml = '<span style="background: #FFEBEE; color: #C95140; font-weight: 700; font-size: 0.75rem; padding: 4px 8px; border-radius: 6px;">✖ Déclinée</span>';
            }

            html += `
                <div class="received-invitation-card" style="background: #FFFFFF; border: 1.5px solid #E2E8F0; border-radius: 12px; padding: 16px; box-shadow: 0 1px 3px rgba(0,0,0,0.04);">
                    <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 8px;">
                        <div style="display: flex; align-items: center; gap: 10px;">
                            <img src="${window.getLyannAvatarUrl(requester.avatar_url)}" onerror="window.handleAvatarError(this)" style="width: 40px; height: 40px; border-radius: 50%; object-fit: cover;">
                            <div>
                                <strong style="font-size: 0.95rem; color: var(--text-dark);">${requesterName} a un besoin</strong>
                                <div style="font-size: 0.78rem; color: var(--text-muted);"><i class="ph ph-map-pin"></i> ${req.location || requester.city || 'Guadeloupe'} · ${dateStr}</div>
                            </div>
                        </div>
                        ${statusBadgeHtml}
                    </div>

                    <div style="background: #F8FAFC; border-radius: 8px; padding: 10px 12px; margin: 8px 0; border: 1px solid #F1F5F9;">
                        <div style="font-weight: 700; font-size: 0.95rem; color: var(--primary-dark);">${req.title || 'Besoin d\'aide'}</div>
                        <p style="font-size: 0.85rem; color: #475569; margin: 4px 0 0 0; line-height: 1.4;">${req.description || 'Description non renseignée'}</p>
                        <div style="display: flex; gap: 16px; font-size: 0.8rem; font-weight: 600; color: #334155; margin-top: 6px;">
                            <span>Budget: <strong style="color: var(--primary);">${budgetStr}</strong></span>
                            <span>Urgence: <strong>${req.urgency || 'Flexible'}</strong></span>
                        </div>
                    </div>

                    ${actionsHtml}
                </div>
            `;
        }
        html += '</div>';
        container.innerHTML = html;

        // Attach Accept handlers
        container.querySelectorAll('.btn-inv-accept').forEach(btn => {
            btn.addEventListener('click', async () => {
                const invId = btn.getAttribute('data-inv-id');
                const reqTitle = btn.getAttribute('data-req-title');
                const requesterName = btn.getAttribute('data-requester-name');
                const requesterId = btn.getAttribute('data-requester-id');

                btn.disabled = true;
                btn.innerHTML = '<i class="ph ph-spinner spin"></i> Acceptation...';

                try {
                    const res = await window.LYANN_API_CLIENT.acceptInvitation(invId);
                    console.log("✅ Invitation acceptée avec succès:", res);

                    if (window.NotificationService) {
                        window.NotificationService.showToast('success', `Vous avez accepté la demande de ${requesterName} !`);
                    }

                    await window.loadUserReceivedInvitationsUI();

                    // Open the single canonical conversation surface.
                    if (requesterId) {
                        await window.LYANN_ROUTER?.go?.('messages', {
                            contactId: requesterId,
                            name: requesterName,
                            title: reqTitle
                        });
                    }

                } catch (err) {
                    console.error("❌ Erreur acceptation invitation:", err);
                    if (window.NotificationService) {
                        window.NotificationService.showToast('error', "Erreur d'acceptation : " + (err.message || "Erreur serveur"));
                    }
                } finally {
                    btn.disabled = false;
                }
            });
        });

        // Attach Decline handlers
        container.querySelectorAll('.btn-inv-decline').forEach(btn => {
            btn.addEventListener('click', async () => {
                const invId = btn.getAttribute('data-inv-id');

                btn.disabled = true;

                try {
                    await window.LYANN_API_CLIENT.declineInvitation(invId);
                    if (window.NotificationService) {
                        window.NotificationService.showToast('info', "Demande déclinée.");
                    }
                    await window.loadUserReceivedInvitationsUI();
                } catch (err) {
                    console.error("❌ Erreur refus invitation:", err);
                } finally {
                    btn.disabled = false;
                }
            });
        });

        // Attach Open Chat handlers
        container.querySelectorAll('.btn-inv-open-chat').forEach(btn => {
            btn.addEventListener('click', async () => {
                const requesterName = btn.getAttribute('data-requester-name');
                const requesterId = btn.getAttribute('data-requester-id');
                if (requesterId) {
                    await window.LYANN_ROUTER?.go?.('messages', {
                        contactId: requesterId,
                        name: requesterName
                    });
                }
            });
        });

    } catch (e) {
        console.error("Erreur chargement invitations reçues:", e);
        if (container) container.innerHTML = '<div class="empty-state-message">Erreur de chargement des invitations.</div>';
    }
};

// Automatically trigger loadUserRequestsUI & loadUserReceivedInvitationsUI when tabs are clicked
document.addEventListener('click', (e) => {
    const btn = e.target.closest('.profile-tab-btn[data-tab="tab-requests"], .account-tab-btn[data-account-tab="tab-acc-activities"]');
    if (btn) {
        if (typeof window.loadUserRequestsUI === 'function') window.loadUserRequestsUI();
        if (typeof window.loadUserReceivedInvitationsUI === 'function') window.loadUserReceivedInvitationsUI();
    }
});



function initTestimonialSlider() {
    const track = document.getElementById('testimonialTrack');
    const dotsContainer = document.getElementById('sliderDots');
    if (!track) return;

    const slides = track.querySelectorAll('.testimonial-slide');
    if (!slides.length) return;

    let currentIndex = 0;
    let autoSlideTimer = null;

    if (dotsContainer) {
        dotsContainer.innerHTML = '';
        slides.forEach((_, idx) => {
            const dot = document.createElement('span');
            dot.className = `dot ${idx === 0 ? 'active' : ''}`;
            dot.setAttribute('aria-label', `Aller au témoignage ${idx + 1}`);
            dot.addEventListener('click', () => goToSlide(idx));
            dotsContainer.appendChild(dot);
        });
    }

    function slideWidth() {
        return track.parentElement?.clientWidth || track.getBoundingClientRect().width || 0;
    }

    let sizeTries = 0;
    function sizeSlides() {
        const width = slideWidth();
        if (!width) {
            if (sizeTries++ < 8) requestAnimationFrame(sizeSlides);
            return;
        }
        slides.forEach((slide) => {
            slide.style.flex = `0 0 ${width}px`;
            slide.style.width = `${width}px`;
            slide.style.maxWidth = `${width}px`;
        });
        track.style.transform = `translate3d(-${currentIndex * width}px, 0, 0)`;
    }

    function goToSlide(index) {
        currentIndex = (index + slides.length) % slides.length;
        sizeSlides();
        if (dotsContainer) {
            const dots = dotsContainer.querySelectorAll('.dot');
            dots.forEach((d, i) => d.classList.toggle('active', i === currentIndex));
        }
        resetAutoSlide();
    }

    function resetAutoSlide() {
        if (autoSlideTimer) clearInterval(autoSlideTimer);
        autoSlideTimer = setInterval(() => {
            goToSlide(currentIndex + 1);
        }, 6000);
    }

    sizeSlides();
    resetAutoSlide();
    window.addEventListener('resize', sizeSlides);

    let startX = 0;
    let isDragging = false;
    track.addEventListener('touchstart', e => {
        startX = e.touches[0].clientX;
        isDragging = true;
    }, { passive: true });

    track.addEventListener('touchend', e => {
        if (!isDragging) return;
        isDragging = false;
        const endX = e.changedTouches[0].clientX;
        const diffX = startX - endX;
        if (Math.abs(diffX) > 40) {
            if (diffX > 0) goToSlide(currentIndex + 1);
            else goToSlide(currentIndex - 1);
        }
    }, { passive: true });
}

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
        if (typeof ensureMobileHamburgerDrawer === 'function') ensureMobileHamburgerDrawer();
        initTestimonialSlider();
    });
} else {
    if (typeof ensureMobileHamburgerDrawer === 'function') ensureMobileHamburgerDrawer();
    initTestimonialSlider();
}

// ==========================================================================
// LYANN STEP 9 — HELPER MODALS & HANDLERS (AVATAR, PORTFOLIO & LIGHTBOX)
// ==========================================================================

// 1. Lightbox Viewer
window.lyannOpenLightbox = function(imgUrl, title, caption) {
    let overlay = document.getElementById('lyannLightboxOverlay');
    if (!overlay) {
        overlay = document.createElement('div');
        overlay.id = 'lyannLightboxOverlay';
        overlay.className = 'lyann-lightbox-overlay';
        overlay.innerHTML = `
            <div class="lyann-lightbox-card">
                <button type="button" class="modal-close-btn" onclick="document.getElementById('lyannLightboxOverlay').classList.remove('active')" style="top:12px; right:12px; z-index:10; background:rgba(0,0,0,0.5); color:white; border-radius:50%; width:32px; height:32px; display:flex; align-items:center; justify-content:center;"><i class="ph ph-x"></i></button>
                <img id="lyannLightboxImg" src="" alt="Réalisation" class="lyann-lightbox-img">
                <div class="lyann-lightbox-details">
                    <h3 id="lyannLightboxTitle" style="margin:0 0 6px 0; font-size:1.15rem; color:#1D2A44;"></h3>
                    <p id="lyannLightboxCaption" style="margin:0; font-size:0.9rem; color:#475569; line-height:1.5;"></p>
                </div>
            </div>
        `;
        document.body.appendChild(overlay);
        overlay.onclick = function(e) {
            if (e.target === overlay) overlay.classList.remove('active');
        };
    }

    const imgEl = document.getElementById('lyannLightboxImg');
    const titleEl = document.getElementById('lyannLightboxTitle');
    const captionEl = document.getElementById('lyannLightboxCaption');
    if (imgEl) imgEl.src = imgUrl;
    if (titleEl) titleEl.textContent = title || 'Réalisation';
    if (captionEl) captionEl.textContent = caption || '';
    overlay.classList.add('active');
};

// 2. Avatar Management Modal
window.lyannOpenAvatarModal = function() {
    let modal = document.getElementById('lyannAvatarModal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'lyannAvatarModal';
        modal.className = 'modal-overlay';
        modal.innerHTML = `
            <div class="modal-card" style="max-width:420px; padding:24px; border-radius:20px; text-align:center; position:relative;">
                <button type="button" class="modal-close-btn" onclick="document.getElementById('lyannAvatarModal').classList.remove('active')"><i class="ph ph-x"></i></button>
                <h4 style="margin:0 0 16px 0; font-size:1.1rem; color:#1D2A44;"><i class="ph ph-camera"></i> Photo de profil</h4>
                <div style="margin-bottom:20px;">
                    <input type="file" id="lyannAvatarFileInput" accept="image/*" style="display:none;" onchange="window.lyannHandleAvatarFileSelected(event)">
                    <label for="lyannAvatarFileInput" class="btn btn-primary" style="width:100%; justify-content:center; margin-bottom:10px;"><i class="ph ph-upload-simple"></i> Changer ma photo</label>
                    <button type="button" class="btn btn-outline" style="width:100%; justify-content:center; color:#C95140; border-color:#FCA5A5;" onclick="window.lyannHandleAvatarDelete()"><i class="ph ph-trash"></i> Supprimer ma photo</button>
                </div>
            </div>
        `;
        document.body.appendChild(modal);
    }
    modal.classList.add('active');
};

window.lyannHandleAvatarFileSelected = async function(event) {
    const file = event.target.files[0];
    if (!file) return;

    if (window.showLyanToast) window.showLyanToast("Envoi de la photo...", "⏳");
    const modal = document.getElementById('lyannAvatarModal');
    if (modal) modal.classList.remove('active');

    try {
        const sessionRes = await window.apiClient.getSession();
        const userId = sessionRes?.data?.session?.user?.id;
        if (!userId) {
            if (window.showLyanToast) window.showLyanToast("Session non trouvée", "⚠️");
            return;
        }

        let photo = file;
        if (window.LYANN_BOKANTAJ_MEDIA && typeof window.LYANN_BOKANTAJ_MEDIA.preparePhoto === 'function') {
            try { photo = await window.LYANN_BOKANTAJ_MEDIA.preparePhoto(file); } catch (_) { photo = file; }
        }
        const res = await window.apiClient.uploadAvatar(userId, photo);
        if (res.error) {
            if (window.showLyanToast) window.showLyanToast(res.error.message || "Erreur d'upload", "❌");
        } else {
            const avatarPending = res.data && res.data.avatar_moderation_status === 'pending';
            const needsHuman = res.data && res.data.needs_human;
            if (window.showLyanToast) {
                const message = needsHuman
                    ? (res.data.message || 'Cette photo doit être regardée par l’équipe avant d’être publiée.')
                    : (avatarPending ? 'Votre photo est en cours de vérification.' : 'Photo de profil mise à jour ✨');
                window.showLyanToast(message, needsHuman || avatarPending ? '⏳' : '📸');
            }
            if (typeof window.openPublicMemberProfile === 'function') {
                window.openPublicMemberProfile(userId);
            }
        }
    } catch(e) {
        console.error('Avatar upload error:', e);
    }
};

window.lyannHandleAvatarDelete = async function() {
    if (window.showLyanToast) window.showLyanToast("Suppression en cours...", "⏳");
    const modal = document.getElementById('lyannAvatarModal');
    if (modal) modal.classList.remove('active');

    try {
        const sessionRes = await window.apiClient.getSession();
        const userId = sessionRes?.data?.session?.user?.id;
        if (!userId) return;

        await window.apiClient.deleteAvatar(userId);
        if (window.showLyanToast) window.showLyanToast("Photo de profil supprimée", "🗑️");
        if (typeof window.openPublicMemberProfile === 'function') {
            window.openPublicMemberProfile(userId);
        }
    } catch(e) {}
};

// 3. Add Portfolio Item Modal
window.lyannOpenAddPortfolioModal = function() {
    let modal = document.getElementById('lyannAddPortfolioModal');
    if (!modal) {
        modal = document.createElement('div');
        modal.id = 'lyannAddPortfolioModal';
        modal.className = 'modal-overlay';
        modal.innerHTML = `
            <div class="modal-card" style="max-width:480px; padding:24px; border-radius:20px; position:relative;">
                <button type="button" class="modal-close-btn" onclick="document.getElementById('lyannAddPortfolioModal').classList.remove('active')"><i class="ph ph-x"></i></button>
                <h4 style="margin:0 0 16px 0; font-size:1.1rem; color:#1D2A44;"><i class="ph ph-image"></i> Ajouter une réalisation</h4>
                <form id="lyannAddPortfolioForm" onsubmit="window.lyannHandleAddPortfolioSubmit(event)">
                    <div style="margin-bottom:14px;">
                        <label style="display:block; font-size:0.85rem; font-weight:700; color:#334155; margin-bottom:6px;">Titre de la réalisation</label>
                        <input type="text" id="lyannPortTitle" class="modal-input" placeholder="Ex: Taille de haie et entretien jardin" required>
                    </div>
                    <div style="margin-bottom:14px;">
                        <label style="display:block; font-size:0.85rem; font-weight:700; color:#334155; margin-bottom:6px;">Description / Légende</label>
                        <textarea id="lyannPortCaption" class="modal-input" style="height:70px;" placeholder="Ex: Remise en état complète d'un espace extérieur au Gosier."></textarea>
                    </div>
                    <div style="margin-bottom:14px;">
                        <label style="display:block; font-size:0.85rem; font-weight:700; color:#334155; margin-bottom:6px;">Photo</label>
                        <input type="file" id="lyannPortFileInput" accept="image/*" class="modal-input" required>
                    </div>
                    <div style="margin-bottom:20px; display:flex; align-items:center; gap:8px;">
                        <input type="checkbox" id="lyannPortPublicToggle" checked style="width:18px; height:18px; accent-color:#2D6A4F;">
                        <label for="lyannPortPublicToggle" style="font-size:0.88rem; font-weight:600; color:#334155;">Rendre cette réalisation publique sur mon profil</label>
                    </div>
                    <button type="submit" class="btn btn-primary" style="width:100%; justify-content:center;"><i class="ph ph-plus-circle"></i> Publier la réalisation</button>
                </form>
            </div>
        `;
        document.body.appendChild(modal);
    }
    modal.classList.add('active');
};

window.lyannHandleAddPortfolioSubmit = async function(event) {
    event.preventDefault();
    const title = document.getElementById('lyannPortTitle').value;
    const caption = document.getElementById('lyannPortCaption').value;
    const fileInput = document.getElementById('lyannPortFileInput');
    const isPublic = document.getElementById('lyannPortPublicToggle').checked;
    const submitBtn = event.target && event.target.querySelector ? event.target.querySelector('button[type="submit"]') : null;
    const notify = (message, icon) => { if (window.showLyanToast) window.showLyanToast(message, icon); };

    const file = fileInput.files[0];
    if (!file) return;
    if (submitBtn) submitBtn.disabled = true;

    try {
        notify('Préparation de la photo…', '⏳');
        // Redimensionnement + ré-encodage : la vérification automatique ne lit pas les fichiers > 5 Mio
        // (ils restaient indéfiniment « en cours de vérification »), et les métadonnées de position sont retirées.
        let prepared;
        try {
            prepared = await window.LYANN_IMAGE_PREPARE.prepare(file);
        } catch (prepError) {
            notify(prepError.message || 'Cette photo ne peut pas être utilisée. Choisissez une photo JPEG, PNG ou WebP.', '❌');
            return;
        }

        const sessionRes = await window.apiClient.getSession();
        const userId = sessionRes?.data?.session?.user?.id;
        if (!userId) { notify('Connectez-vous pour ajouter une réalisation.', '❌'); return; }

        document.getElementById('lyannAddPortfolioModal').classList.remove('active');
        notify('Envoi de la réalisation…', '⏳');

        const upRes = await window.apiClient.uploadPortfolioImage(userId, prepared);
        if (upRes.error) {
            notify(upRes.error.message || "Erreur d'upload photo", '❌');
            return;
        }

        const added = await window.apiClient.addPortfolioItem(userId, {
            image_url: upRes.data.image_url,
            title: title,
            caption: caption,
            is_public: isPublic
        });
        if (added && added.error) {
            console.error('Portfolio insert error:', added.error);
            notify((added.error.message && /PORTFOLIO_QUOTA/.test(added.error.message))
                ? 'Limite de photos atteinte. Vos photos existantes sont conservées.'
                : "La réalisation n'a pas pu être enregistrée. Réessayez.", '❌');
            return;
        }

        fileInput.value = '';
        notify('Photo envoyée. Elle sera visible dès la fin de la vérification.', '⏳');
        // Le profil est mis en cache : sans invalidation, la nouvelle réalisation n'apparaît pas.
        window.LYANN_DATA_CACHE?.invalidate?.('profile-bundle');
        window.LYANN_PROFILE_REPOSITORY?.invalidate?.(userId);
        if (document.body.classList.contains('lyann-profile-page') && typeof window.openPublicProfileModal === 'function') {
            const modal = document.getElementById('publicMemberProfileModal');
            window.__lyannProfileKeepScroll = modal ? modal.scrollTop : 0;
            window.openPublicProfileModal();
        } else if (typeof window.openPublicMemberProfile === 'function') {
            window.openPublicMemberProfile(userId);
        }
    } catch(e) {
        console.error('Portfolio submit error:', e);
        notify("L'envoi de la réalisation a échoué. Réessayez.", '❌');
    } finally {
        if (submitBtn) submitBtn.disabled = false;
    }
};

// Suivi du statut des photos « en cours de vérification » (propriétaire uniquement).
// La passerelle média répond : image = publiée ; SVG « en cours de vérification » = en attente ; SVG « n'a pas été publiée » = refusée.
window.lyannProbePortfolioMedia = async function(url) {
    try {
        const response = await fetch(url, { cache: 'no-store', credentials: 'omit' });
        const type = String(response.headers.get('content-type') || '');
        if (response.status === 404) return 'missing';
        if (!response.ok) return 'error';
        if (type.startsWith('image/svg')) {
            const text = await response.text();
            return /n.a pas été publiée/i.test(text) ? 'rejected' : 'pending';
        }
        if (type.startsWith('image/')) {
            if (response.body && response.body.cancel) response.body.cancel();
            return 'approved';
        }
        return 'error';
    } catch (_) {
        return 'error';
    }
};

window.lyannWatchPortfolioItems = function() {
    const SLOW_AFTER_MS = 5 * 60 * 1000;
    const GIVE_UP_MS = 30 * 60 * 1000;
    document.querySelectorAll('.lyann-portfolio-card[data-portfolio-item]').forEach((card) => {
        if (card.dataset.portfolioWatching === '1') return;
        card.dataset.portfolioWatching = '1';
        const src = card.dataset.portfolioSrc;
        const badge = card.querySelector('[data-portfolio-status]');
        const img = card.querySelector('img.lyann-portfolio-img');
        const startedAt = Date.now();
        const paint = (state, text, tone) => {
            card.dataset.portfolioState = state;
            if (!badge) return;
            badge.textContent = text;
            badge.hidden = !text;
            const tones = {
                wait: ['#FFF8E1', '#5B4300', '#E8C766'],
                bad: ['#FDECEA', '#7A1F14', '#E5A19A']
            };
            const [bg, fg, border] = tones[tone] || tones.wait;
            badge.style.background = bg; badge.style.color = fg; badge.style.borderColor = border;
        };
        const tick = async () => {
            if (!document.body.contains(card)) return;
            const state = await window.lyannProbePortfolioMedia(src);
            if (!document.body.contains(card)) return;
            if (state === 'approved') {
                paint('approved', '', 'wait');
                if (img) img.src = src + (src.includes('?') ? '&' : '?') + 'v=' + Date.now();
                if (window.showLyanToast) window.showLyanToast('Votre photo est publiée.', '✅');
                return;
            }
            if (state === 'rejected') {
                paint('rejected', "Photo non publiée. Supprimez-la puis essayez une autre photo.", 'bad');
                return;
            }
            const elapsed = Date.now() - startedAt;
            if (state === 'missing' && elapsed > 60000) {
                paint('missing', 'Photo introuvable. Supprimez-la puis réessayez.', 'bad');
                return;
            }
            if (state === 'pending' || state === 'error' || state === 'missing') {
                paint('pending', elapsed > SLOW_AFTER_MS
                    ? 'Vérification plus longue que prévu. Vous pouvez la supprimer et réessayer.'
                    : 'Vérification en cours…', 'wait');
            }
            if (elapsed > GIVE_UP_MS) return;
            setTimeout(tick, elapsed < 60000 ? 4000 : (elapsed < SLOW_AFTER_MS ? 10000 : 30000));
        };
        tick();
    });
};

window.lyannDeletePortfolioItem = async function(itemId) {
    if (!confirm('Voulez-vous vraiment supprimer cette réalisation ?')) return;
    try {
        await window.apiClient.deletePortfolioItem(itemId);
        if (window.showLyanToast) window.showLyanToast("Réalisation supprimée", "🗑️");
        const sessionRes = await window.apiClient.getSession();
        const userId = sessionRes?.data?.session?.user?.id;
        window.LYANN_DATA_CACHE?.invalidate?.('profile-bundle');
        window.LYANN_PROFILE_REPOSITORY?.invalidate?.(userId);
        if (userId && document.body.classList.contains('lyann-profile-page') && typeof window.openPublicProfileModal === 'function') {
            const modal = document.getElementById('publicMemberProfileModal');
            window.__lyannProfileKeepScroll = modal ? modal.scrollTop : 0;
            window.openPublicProfileModal();
        } else if (userId && typeof window.openPublicMemberProfile === 'function') {
            window.openPublicMemberProfile(userId);
        }
    } catch(e) {}
};

document.addEventListener('click', (event) => {
    const overlay = event.target?.classList?.contains('modal-overlay') ? event.target : null;
    if (!overlay) return;
    if (overlay.id === 'chatModal' && typeof window.closeLyannChatModal === 'function') {
        window.closeLyannChatModal(event);
        return;
    }
    const closer = overlay.querySelector(':scope > .modal-card > .modal-close-btn, :scope > .modal-close-btn, .modal-close-btn');
    if (closer) closer.click();
    else overlay.classList.remove('active');
});

// 4. Open Help Request with Target helper
window.openHelpRequestWithTarget = function(targetUserId, targetName) {
    if (document.getElementById('publicMemberProfileModal')) {
        document.getElementById('publicMemberProfileModal').classList.remove('active');
    }
    const bookingModal = document.getElementById('bookingModal');
    const reqModal = document.getElementById('modal-request-help');
    if (bookingModal) {
        const targetNameEl = document.getElementById('bookingTargetMemberName');
        if (targetNameEl) targetNameEl.textContent = `Demander un service à ${targetName}`;
        bookingModal.classList.add('active');
    } else if (reqModal) {
        reqModal.classList.add('active');
    }
};
