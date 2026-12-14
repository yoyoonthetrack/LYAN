/** LYANN platform core — extracted from legacy script.js without behavior changes. */

// === LYANN SINGLE SOURCE OF TRUTH DEFAULT USER AVATAR ===
if (!window.getLyannDefaultAvatar) {
    (function() {
        const rawSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100"><circle cx="50" cy="50" r="50" fill="#FAF7F2"/><circle cx="50" cy="50" r="48" fill="#EBF2ED" stroke="rgba(74,124,89,0.25)" stroke-width="2"/><circle cx="50" cy="38" r="16" fill="#4A7C59"/><path d="M 22 84 C 22 66, 34 58, 50 58 C 66 58, 78 66, 78 84 Z" fill="#4A7C59"/></svg>`;
        window.LYANN_DEFAULT_AVATAR_SVG = 'data:image/svg+xml,' + encodeURIComponent(rawSvg);
        window.LYANN_DEFAULT_AVATAR_PATH = window.LYANN_DEFAULT_AVATAR_SVG;
    })();

    window.getLyannDefaultAvatar = function() {
        return window.LYANN_DEFAULT_AVATAR_SVG;
    };

    window.escapeHtmlAttr = function(str) {
        if (str === null || str === undefined) return '';
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');
    };

    window.resolveLyannAvatarSrc = function(input) {
        if (!input) return window.getLyannDefaultAvatar();

        let raw = input;
        if (typeof input === 'object') {
            raw = input.avatar_url || input.author_avatar || input.authorAvatar || input.avatar || input.profile_photo || '';
        }

        if (typeof raw !== 'string') return window.getLyannDefaultAvatar();

        let clean = raw.trim();
        if (!clean) return window.getLyannDefaultAvatar();

        // Extract URL if caller passed raw <img> tag
        if (clean.includes('<') || clean.includes('>')) {
            const match = clean.match(/src=["']([^"']+)["']/i);
            if (match && match[1]) {
                clean = match[1].trim();
            } else {
                return window.getLyannDefaultAvatar();
            }
        }

        if (clean === 'null' || clean === 'undefined' || 
            clean.includes('dicebear.com') || clean.includes('bottts') || 
            clean.includes('avataaars') || clean.includes('avatar_01.png') || 
            clean.includes('david-34.png') || clean === 'default-avatar.svg') {
            return window.getLyannDefaultAvatar();
        }

        return clean;
    };

    window.getLyannAvatarUrl = window.resolveLyannAvatarSrc;

    window.handleAvatarError = function(imgEl) {
        if (imgEl && !imgEl.dataset.fallbackDone) {
            imgEl.dataset.fallbackDone = 'true';
            imgEl.onerror = null;
            imgEl.src = window.LYANN_DEFAULT_AVATAR_SVG;
        }
    };
}


// === LYANN OFFICIAL DOM COMMUNES DICTIONARY ===
window.LYANN_DOM_COMMUNES = {
    'Guadeloupe (971)': [
        'Baie-Mahault (97122)', 'Les Abymes (97139)', 'Pointe-à-Pitre (97110)', 'Le Gosier (97190)', 
        'Sainte-Anne (97180)', 'Saint-François (97118)', 'Sainte-Rose (97115)', 'Le Moule (97160)', 
        'Petit-Bourg (97170)', 'Capesterre-Belle-Eau (97130)', 'Morne-à-l\'Eau (97111)', 'Lamentin (97129)', 
        'Saint-Claude (97120)', 'Basse-Terre (97100)', 'Trois-Rivières (97114)', 'Gourbeyre (97113)', 
        'Goyave (97128)', 'Anse-Bertrand (97121)', 'Port-Louis (97131)', 'Deshaies (97126)', 
        'Pointe-Noire (97116)', 'Bouillante (97125)', 'Vieux-Habitants (97125)', 'Terre-de-Haut (97137)', 
        'Terre-de-Bas (97136)', 'Grand-Bourg (Marie-Galante) (97112)', 'Capesterre-de-Marie-Galante (97140)', 
        'Saint-Louis (Marie-Galante) (97134)', 'Désirade (97127)'
    ],
    'Martinique (972)': [
        'Fort-de-France (97200)', 'Le Lamentin (97232)', 'Le Robert (97231)', 'Schoelcher (97233)', 
        'Le François (97240)', 'Sainte-Marie (97230)', 'Saint-Joseph (97212)', 'Ducos (97224)', 
        'La Trinité (97220)', 'Rivière-Pilote (97211)', 'Rivière-Salée (97215)', 'Gros-Morne (97213)', 
        'Sainte-Luce (97228)', 'Saint-Esprit (97270)', 'Les Anses-d\'Arlet (97217)', 'Le Marin (97290)', 
        'Le Vauclin (97280)', 'Trois-Îlets (97229)', 'Case-Pilote (97222)', 'Saint-Pierre (97250)', 
        'Le Carbet (97221)', 'Basse-Pointe (97218)', 'Le Lorrain (97214)'
    ],
    'Guyane (973)': [
        'Cayenne (97300)', 'Matoury (97351)', 'Saint-Laurent-du-Maroni (97320)', 'Kourou (97310)', 
        'Remire-Montjoly (97354)', 'Mana (97360)', 'Macouria (97355)', 'Apatou (97317)', 
        'Maripasoula (97370)', 'Grand-Santi (97340)', 'Saint-Georges (97313)', 'Sinnamary (97315)'
    ],
    'La Réunion (974)': [
        'Saint-Denis (97400)', 'Saint-Paul (97460)', 'Saint-Pierre (97410)', 'Le Tampon (97430)', 
        'Saint-André (97440)', 'Saint-Louis (97450)', 'Le Port (97420)', 'Saint-Joseph (97480)', 
        'Saint-Benoît (97470)', 'Sainte-Marie (97438)', 'Saint-Leu (97416)', 'La Possession (97419)', 
        'Sainte-Suzanne (97441)', 'Petite-Île (97429)', 'Salazie (97433)'
    ],
    'Saint-Martin (978)': [
        'Marigot', 'Grand-Case', 'Orient Bay', 'Quartier-d\'Orléans', 'Saint-Jean',
        'Philipsburg', 'Simpson Bay', 'Cole Bay'
    ]
};

// Global helper to bind datalist to all commune inputs
function initLyannCommunesAutocomplete() {
    let datalist = document.getElementById('lyannCommunesDatalist');
    if (!datalist) {
        datalist = document.createElement('datalist');
        datalist.id = 'lyannCommunesDatalist';
        document.body.appendChild(datalist);
    }

    let allCommunes = [];
    Object.values(window.LYANN_DOM_COMMUNES).forEach(list => {
        allCommunes = allCommunes.concat(list);
    });

    datalist.innerHTML = allCommunes.map(c => `<option value="${c}"></option>`).join('');

    const cityInputs = document.querySelectorAll('#cpCityInput, #obCityInput, #needCityInput, #filterCityInput, input[placeholder*="Commune"], input[placeholder*="Ville"]');
    cityInputs.forEach(input => {
        if (input) input.setAttribute('list', 'lyannCommunesDatalist');
    });
}
window.initLyannCommunesAutocomplete = initLyannCommunesAutocomplete;

function getNativePlugin(name) {
    const plugins = window.Capacitor && window.Capacitor.Plugins;
    if (!plugins) return null;
    const platform = window.Capacitor.getPlatform && window.Capacitor.getPlatform();
    const native = typeof isNativePlatform === 'function'
        ? isNativePlatform()
        : (platform === 'ios' || platform === 'android');
    if (!native) return null;
    return plugins[name] || null;
}

// 📷 Appareil Photo & Galerie
async function getPhotoNative() {
    const cameraPlugin = getNativePlugin('Camera');
    if (cameraPlugin) {
        try {
            const image = await cameraPlugin.getPhoto({
                quality: 80,
                allowEditing: false,
                resultType: 'dataUrl', // base64 data url
                source: 'PROMPT' // Camera or Gallery prompt
            });
            return image.dataUrl;
        } catch (e) {
            console.warn("Camera cancelled or failed:", e);
            return null;
        }
    }
    return null;
}

// 📍 Géolocalisation & Reverse Geocoding
async function getNativeCoordinates() {
    const geo = getNativePlugin('Geolocation');
    if (geo) {
        try {
            const position = await geo.getCurrentPosition({
                enableHighAccuracy: true,
                timeout: 6000
            });
            return position.coords;
        } catch (e) {
            console.warn("Failed to get coordinates:", e);
            return null;
        }
    }
    return null;
}

async function getCityNameFromCoords(lat, lon) {
    try {
        const response = await fetch(`https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lon}&zoom=10`);
        const data = await response.json();
        if (data && data.address) {
            return data.address.city || data.address.town || data.address.village || data.address.suburb || data.address.county || "Guadeloupe";
        }
    } catch (e) {
        console.warn("Reverse geocoding failed:", e);
    }
    return null;
}

// 🔗 Partage Natif
async function shareNative(title, text, url) {
    const sharePlugin = getNativePlugin('Share');
    if (sharePlugin) {
        try {
            await sharePlugin.share({
                title: title,
                text: text,
                url: url,
                dialogTitle: 'Partager avec la communauté'
            });
            return true;
        } catch (e) {
            console.warn("Share cancelled or failed:", e);
            return false;
        }
    }
    return false;
}

// 🔙 Retour système Android
// Ordre : boîte de dialogue, formulaire d'annonce, panneaux de l'explorateur (Affiner, Carte),
// messagerie et fenêtres, tiroir. Sans surface ouverte, la navigation suit l'usage Android :
// un onglet secondaire revient à Découvrir (sans empiler l'historique des onglets),
// Découvrir quitte l'application, une page de détail revient en arrière.
const LYANN_NATIVE_ROOT_PAGES = new Set(['', 'index.html', 'discover.html', 'bienvenue.html']);
const LYANN_NATIVE_TAB_PAGES = new Set(['results.html']);

function nativeBackPageName() {
    const last = String(window.location.pathname || '').split('/').pop() || '';
    return last.toLowerCase();
}

// Renvoie true quand une surface ouverte a absorbé le retour.
async function dismissTopSurfaceForBack() {
    const dialog = document.getElementById('lyannDialogOverlay');
    if (dialog && dialog.classList.contains('active')) {
        const buttons = dialog.querySelectorAll('#lyannDialogActions button');
        if (buttons.length) buttons[0].click();
        return true;
    }
    if (document.querySelector('#modal-request-help.active') && typeof window.lyannWizardBack === 'function') {
        return window.lyannWizardBack();
    }
    if (typeof window.lyannExplorerBack === 'function' && window.lyannExplorerBack()) return true;
    const drawer = document.querySelector('#mobileHamburgerDrawerOverlay.active, .mobile-menu-overlay.active, .hamburger-drawer-overlay.active');
    if (drawer && typeof window.closeLyannHamburgerDrawer === 'function') {
        window.closeLyannHamburgerDrawer();
        return true;
    }
    const surfaces = window.LYANN_SURFACES;
    const top = surfaces && typeof surfaces.current === 'function' ? surfaces.current() : null;
    if (top && top.name === 'messaging') {
        // Conversation ouverte : retour à la liste ; liste : fermeture de la messagerie.
        if (document.body.classList.contains('chat-conversation-open') && typeof window.backToChatContacts === 'function') window.backToChatContacts();
        else if (typeof window.closeLyannChatModal === 'function') window.closeLyannChatModal();
        else surfaces.closeTop();
        return true;
    }
    if (top && surfaces.closeTop()) return true;
    const activeModal = document.querySelector('.modal-overlay.active');
    if (activeModal) {
        if (activeModal.id === 'chatModal' && document.body.classList.contains('chat-conversation-open') && typeof window.backToChatContacts === 'function') {
            window.backToChatContacts();
        } else if (activeModal.id === 'chatModal' && typeof window.closeLyannChatModal === 'function') {
            window.closeLyannChatModal();
        } else if (activeModal.id === 'lyannDetailModal' && typeof window.closeLyannDetailSurface === 'function') {
            window.closeLyannDetailSurface('back');
        } else {
            activeModal.classList.remove('active');
            activeModal.style.display = 'none';
            document.body.style.overflow = '';
        }
        return true;
    }
    return false;
}

async function handleNativeBackButton(appPlugin) {
    if (await dismissTopSurfaceForBack()) return;
    const page = nativeBackPageName();
    if (LYANN_NATIVE_ROOT_PAGES.has(page)) {
        appPlugin.exitApp();
        return;
    }
    if (LYANN_NATIVE_TAB_PAGES.has(page)) {
        // replace : le retour depuis un onglet ne laisse pas de trace dans l'historique.
        window.location.replace('discover.html');
        return;
    }
    if ((page === 'legal.html' || page === 'confidentialite.html') && typeof window.lyannStepBackFromLegal === 'function') {
        window.lyannStepBackFromLegal();
        return;
    }
    if (window.history.length > 1) window.history.back();
    else window.location.replace('discover.html');
}

function registerNativeBackButton() {
    if (window.__lyannNativeBackRegistered) return;
    const appPlugin = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
    if (!appPlugin || typeof appPlugin.addListener !== 'function') return;
    window.__lyannNativeBackRegistered = true;
    appPlugin.addListener('backButton', () => {
        handleNativeBackButton(appPlugin).catch(() => {});
    });
}

// Sur Android, l'origine de la coque est https://localhost : le démarrage natif historique
// (capacitor://, http://localhost) ne s'exécute pas. Le retour système et les notifications
// sont donc installés ici. iOS continue de passer par initializeNativeFeatures.
(function installAndroidBackButton() {
    let tries = 0;
    const attempt = () => {
        tries += 1;
        try {
            const cap = window.Capacitor;
            if (!cap || typeof cap.getPlatform !== 'function') {
                if (tries < 40) setTimeout(attempt, 250);
                return;
            }
            if (cap.getPlatform() !== 'android') return;
            registerNativeBackButton();
            if (getNativePlugin('PushNotifications')) setupNativePushNotifications();
            else if (tries < 40) setTimeout(attempt, 250);
        } catch (_) {
            if (tries < 40) setTimeout(attempt, 250);
        }
    };
    attempt();
})();

// 📲 initialisation des plugins et gestion Android Back Button / Status Bar
function initializeNativeFeatures() {
    console.log("⚡ Initializing native features...");
    document.body.classList.add('is-native-app');
    
    // Status Bar Style
    const statusBar = getNativePlugin('StatusBar');
    if (statusBar) {
        statusBar.setStyle({ style: 'DARK' }).catch(() => {});
        statusBar.setBackgroundColor({ color: '#4A7C59' }).catch(() => {});
    }

    // Android Back Button listener (une seule installation, voir registerNativeBackButton)
    registerNativeBackButton();

    // Keyboard accessory bar: it carries the arrows and the Done button, the
    // only way to close the keyboard on a page with no free space to tap.
    // The option is named isVisible; with the wrong name the call does nothing.
    const keyboard = getNativePlugin('Keyboard');
    if (keyboard) {
        keyboard.setAccessoryBarVisible({ isVisible: true }).catch(() => {});
    }
    
    // Request initial push permissions
    setupNativePushNotifications();
}

async function setupNativePushNotifications() {
    if (window.__lyannPushSetupStarted) return;
    const push = getNativePlugin('PushNotifications');
    if (!push) return;
    window.__lyannPushSetupStarted = true;
    if (!window.__lyannPushRetryBound) {
        window.__lyannPushRetryBound = true;
        const retry = () => {
            // A logout deactivates the server row but the WebView still holds the token.
            // Re-post that live token once a session exists. Never treat memory as proof
            // that the server row is still active.
            if (latestPushToken) {
                if (currentPushSessionUser()) registerPushDevice(latestPushToken).catch(() => {});
                return;
            }
            window.__lyannPushSetupStarted = false;
            setupNativePushNotifications();
        };
        window.addEventListener('lyann:auth-state', (event) => {
            if (event.detail && event.detail.authenticated) retry();
        });
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') retry();
        });
    }
    window.LYANN_PUSH = {
        deactivate: deactivatePushDevice,
        sync: function () { return registerPushDevice(latestPushToken); },
        openPending: openPendingPushNotification,
        discard: discardPendingPushNotification,
        open: openLyannNotification
    };
    try {
        let perm = await push.checkPermissions();
        if (perm.receive === 'denied') return;
        if (perm.receive !== 'granted') {
            await waitForSignedInCalm();
            perm = await push.requestPermissions();
        }
        if (perm.receive !== 'granted') return;
        await ensureAndroidPushChannel(push);
        await push.addListener('registration', (event) => {
            latestPushToken = (event && event.value) || '';
            registerPushDevice(latestPushToken).catch(() => {});
        });
        await push.addListener('registrationError', () => {
            console.warn('Push registration failed');
        });
        await push.register();
        push.addListener('pushNotificationReceived', (event) => {
            const data = event && (event.data || (event.notification && event.notification.data));
            if (shouldSkipForegroundPushToast(data)) return;
            if (typeof window.showLyanToast === 'function') {
                window.showLyanToast('Nouvelle notification LYANN', '🔔');
            }
        });
        push.addListener('pushNotificationActionPerformed', (event) => {
            const data = event && event.notification && (event.notification.data || event.notification);
            rememberPendingPushTarget(data, currentPushSessionUser());
            openPushNotification(data);
        });
    } catch (error) {
        console.warn('Push setup failed');
    }
}

// The system prompt is shown once, to a signed-in member, after the welcome screen and the terms gate,
// steady for PUSH_PROMPT_CALM_MS so that a terms check still in flight can raise its gate first.
const PUSH_PROMPT_CALM_MS = 1500;

function pushPromptAllowed() {
    const body = document.body;
    return !!currentPushSessionUser()
        && !!body
        && !document.getElementById('lyannLoginCurtain')
        && !body.classList.contains('lyann-cgu-blocking');
}

function waitForSignedInCalm() {
    return new Promise((resolve) => {
        let calmSince = 0;
        const timer = setInterval(() => {
            if (!pushPromptAllowed()) { calmSince = 0; return; }
            if (!calmSince) { calmSince = Date.now(); return; }
            if (Date.now() - calmSince < PUSH_PROMPT_CALM_MS) return;
            clearInterval(timer);
            resolve();
        }, 250);
    });
}

let latestPushToken = '';

function pushInstallationId() {
    const key = 'lyann_install_id';
    try {
        const existing = localStorage.getItem(key);
        if (existing && /^[0-9a-f-]{36}$/i.test(existing)) return existing;
        const created = (window.crypto && window.crypto.randomUUID) ? window.crypto.randomUUID() : '';
        if (!created) return '';
        localStorage.setItem(key, created);
        return created;
    } catch (_) {
        return '';
    }
}

function nativePushPlatform() {
    try {
        const platform = window.Capacitor && window.Capacitor.getPlatform && window.Capacitor.getPlatform();
        if (platform === 'android' || platform === 'ios') return platform;
    } catch (_) {}
    return '';
}

function pushEnvironment() {
    const debug = window.Capacitor && window.Capacitor.DEBUG;
    return debug ? 'sandbox' : 'production';
}

async function ensureAndroidPushChannel(push) {
    if (nativePushPlatform() !== 'android' || !push || typeof push.createChannel !== 'function') return;
    try {
        await push.createChannel({
            id: 'lyann_chime',
            name: 'LYANN',
            description: 'Messages et missions',
            importance: 5,
            visibility: 1,
            vibration: true,
            sound: 'lyann_notif'
        });
    } catch (_) {}
    // The previous channel was created with the system sound and cannot be retuned.
    try {
        if (typeof push.deleteChannel === 'function') await push.deleteChannel({ id: 'lyann_default' });
    } catch (_) {}
}

async function pushAuthHeader() {
    const supabase = window.LYANN_API_CLIENT && window.LYANN_API_CLIENT.supabase;
    const session = supabase ? await supabase.auth.getSession() : null;
    const token = session && session.data && session.data.session && session.data.session.access_token;
    if (!token) return null;
    return { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
}

async function registerPushDevice(deviceToken, attempt) {
    const installationId = pushInstallationId();
    if (!installationId || !deviceToken) return;
    const headers = await pushAuthHeader();
    if (!headers) {
        if ((attempt || 0) < 8) {
            setTimeout(() => { registerPushDevice(deviceToken, (attempt || 0) + 1).catch(() => {}); }, 1500);
        }
        return;
    }
    const platform = nativePushPlatform();
    if (platform !== 'ios' && platform !== 'android') return;
    const registration = {
        installation_id: installationId,
        token: deviceToken,
        platform
    };
    if (platform === 'ios') registration.apns_environment = pushEnvironment();
    const fetcher = window.lyannBackendFetch || window.fetch.bind(window);
    let response = null;
    try {
        response = await fetcher('/v1/notifications/devices', {
            method: 'POST',
            headers,
            body: JSON.stringify(registration)
        });
    } catch (_) {
        response = null;
    }
    if ((!response || !response.ok) && (attempt || 0) < 8) {
        setTimeout(() => { registerPushDevice(deviceToken, (attempt || 0) + 1).catch(() => {}); }, 1500);
    }
}

function pushThreadAlreadyOpen(data) {
    return shouldSkipForegroundPushToast(data);
}

function shouldSkipForegroundPushToast(data) {
    const policy = window.LYANN_DEAL_NOTIFICATION_POLICY;
    const active = window.LYANN_ACTIVE_CHAT_CONTACT;
    const chatOpen = document.body.classList.contains('lyann-messaging-open');
    const context = {
        appVisible: typeof document === 'undefined' || !document.hidden,
        realtimeLive: window.LYANN_NOTIFICATION_LIVE === true
    };
    const surface = {
        chatOpen,
        contactId: active && (active.id || active.contactId),
        requestId: active && active.requestId
    };
    if (policy && typeof policy.shouldSkipForegroundToast === 'function') {
        return policy.shouldSkipForegroundToast(data, surface, context);
    }
    if (policy && typeof policy.parseNotificationTarget === 'function' && typeof policy.isTargetDisplayed === 'function') {
        return policy.isTargetDisplayed(policy.parseNotificationTarget(data), surface);
    }
    const contactId = data && data.contactId;
    return Boolean(contactId && active && String(contactId) === String(active.id) && chatOpen);
}

async function pushResourceVisible(route, targetId, sessionUserId) {
    const supabase = window.LYANN_API_CLIENT && window.LYANN_API_CLIENT.supabase;
    if (!supabase || !targetId) return false;
    if (route === 'messages') {
        if (sessionUserId) {
            const mine = await supabase
                .from('conversation_participants')
                .select('conversation_id')
                .eq('user_id', sessionUserId);
            if (mine.error || !Array.isArray(mine.data) || !mine.data.length) return false;
            const ids = mine.data.map((row) => row.conversation_id).filter(Boolean);
            const peer = await supabase
                .from('conversation_participants')
                .select('conversation_id')
                .eq('user_id', targetId)
                .in('conversation_id', ids)
                .limit(1);
            return !peer.error && Array.isArray(peer.data) && peer.data.length > 0;
        }
        const { data, error } = await supabase
            .from('conversation_participants')
            .select('conversation_id')
            .eq('user_id', targetId)
            .limit(1);
        return !error && Array.isArray(data) && data.length > 0;
    }
    if (route === 'mission') {
        const { data, error } = await supabase
            .from('requests')
            .select('id')
            .eq('id', targetId)
            .limit(1);
        return !error && Array.isArray(data) && data.length > 0;
    }
    return false;
}

function currentPushSessionUser() {
    return window.CURRENT_USER_ID
        || window.LYANN_AUTH_STATE?.getSnapshot?.().userId
        || null;
}

function rememberPendingPushTarget(data, audienceUserId) {
    const policy = window.LYANN_DEAL_NOTIFICATION_POLICY;
    try {
        const raw = policy && typeof policy.serializePendingPushTarget === 'function'
            ? policy.serializePendingPushTarget(data)
            : JSON.stringify({
                route: (data && data.route) || '',
                contactId: (data && data.contactId) || '',
                requestId: (data && data.requestId) || '',
                invitationId: (data && data.invitationId) || '',
                quoteId: (data && data.quoteId) || '',
                missionId: (data && data.missionId) || '',
                milestoneId: (data && data.milestoneId) || '',
                postId: (data && (data.postId || data.post_id)) || ''
            });
        sessionStorage.setItem('lyann_push_target', JSON.stringify({
            version: 1,
            audienceUserId: audienceUserId || '',
            target: JSON.parse(raw)
        }));
    } catch (_) {}
}

function readPendingPushTarget() {
    const policy = window.LYANN_DEAL_NOTIFICATION_POLICY;
    let stored = null;
    try { stored = JSON.parse(sessionStorage.getItem('lyann_push_target') || 'null'); } catch (_) { stored = null; }
    if (!stored) return null;
    if (stored.target) {
        const pending = policy && typeof policy.parsePendingPushTarget === 'function'
            ? policy.parsePendingPushTarget(stored.target)
            : stored.target;
        if (!pending || !pending.route) return null;
        return { audienceUserId: stored.audienceUserId || '', target: pending };
    }
    const pending = policy && typeof policy.parsePendingPushTarget === 'function'
        ? policy.parsePendingPushTarget(stored)
        : stored;
    if (!pending || !pending.route) return null;
    return { audienceUserId: '', target: pending };
}

function discardPendingPushNotification() {
    try { sessionStorage.removeItem('lyann_push_target'); } catch (_) {}
}

function announceUnavailableNotification(target, code) {
    const policy = window.LYANN_DEAL_NOTIFICATION_POLICY;
    const message = policy && typeof policy.notificationUnavailableMessage === 'function'
        ? policy.notificationUnavailableMessage(Object.assign({}, target || {}, code ? { code } : {}))
        : 'Ce contenu n’est plus accessible.';
    if (target && target.route === 'bokantaj' && document.querySelector('.bokantaj-reveal-miss')) {
        return message;
    }
    if (typeof window.showLyanToast === 'function') window.showLyanToast(message, 'ℹ️');
    return message;
}

async function attachQuoteConversation(plan, sessionUserId) {
    if (!plan || plan.route !== 'messages' || !plan.target || !plan.target.quoteId) return { status: 'skip' };
    const supabase = window.LYANN_API_CLIENT && window.LYANN_API_CLIENT.supabase;
    const policy = window.LYANN_DEAL_NOTIFICATION_POLICY;
    if (!supabase || !policy || typeof policy.resolveQuoteThread !== 'function') return { status: 'retry' };
    const quote = await supabase
        .from('quotes')
        .select('id,conversation_id,requester_id,provider_id,request_id')
        .eq('id', plan.target.quoteId)
        .limit(1);
    if (quote.error) return { status: 'retry' };
    const resolved = policy.resolveQuoteThread(quote.data && quote.data[0], sessionUserId);
    if (!resolved.ok) return { status: 'unavailable', code: resolved.code };
    const participant = await supabase
        .from('conversation_participants')
        .select('conversation_id')
        .eq('conversation_id', resolved.conversationId)
        .eq('user_id', sessionUserId)
        .limit(1);
    if (participant.error) return { status: 'retry' };
    if (!participant.data || !participant.data.length) return { status: 'unavailable', code: 'conversation_unavailable' };
    plan.payload = Object.assign({}, plan.payload, {
        contactId: resolved.contactId,
        conversationId: resolved.conversationId,
        quoteId: resolved.quoteId,
        requestId: resolved.requestId || undefined,
        scopeSource: 'notification'
    });
    plan.target.contactId = resolved.contactId;
    plan.target.conversationId = resolved.conversationId;
    if (resolved.requestId) plan.target.requestId = resolved.requestId;
    plan.target.code = null;
    return { status: 'ready' };
}

async function notificationResourceAllowed(plan, sessionUserId, audienceUserId) {
    if (!plan || !plan.open || !plan.target) return false;
    if (plan.target.access && plan.target.access.authorized === true) return false;
    if (audienceUserId && sessionUserId && String(audienceUserId) !== String(sessionUserId)) return false;
    if (plan.route === 'finances') return true;
    if (plan.route === 'bokantaj') return true;
    if (plan.route === 'messages') {
        if (!plan.payload || !plan.payload.contactId) return false;
        if (!await pushResourceVisible('messages', plan.payload.contactId, sessionUserId)) return false;
        if (plan.payload.requestId && !await pushResourceVisible('mission', plan.payload.requestId, sessionUserId)) {
            plan.payload.requestId = undefined;
            plan.target.requestId = null;
        }
        return true;
    }
    if (plan.route === 'mission') {
        return pushResourceVisible('mission', plan.payload && plan.payload.requestId, sessionUserId);
    }
    return false;
}

async function attachVisibleDealRequest(plan, sessionUserId) {
    if (!plan || plan.route !== 'messages' || !plan.payload || plan.payload.requestId || !plan.target) return plan;
    const supabase = window.LYANN_API_CLIENT && window.LYANN_API_CLIENT.supabase;
    const policy = window.LYANN_DEAL_NOTIFICATION_POLICY;
    if (!supabase || !policy || typeof policy.isUuid !== 'function') return plan;
    let quoteId = plan.target.quoteId || null;
    if (!quoteId && plan.target.milestoneId) {
        const milestone = await supabase.from('milestones').select('quote_id').eq('id', plan.target.milestoneId).limit(1);
        quoteId = !milestone.error && milestone.data && milestone.data[0] ? milestone.data[0].quote_id : null;
    }
    if (!quoteId) return plan;
    const quote = await supabase.from('quotes').select('request_id').eq('id', quoteId).limit(1);
    const requestId = !quote.error && quote.data && quote.data[0] ? quote.data[0].request_id : null;
    if (!policy.isUuid(requestId)) return plan;
    if (!await pushResourceVisible('mission', requestId, sessionUserId)) return plan;
    plan.payload = Object.assign({}, plan.payload, { requestId: String(requestId) });
    plan.target.requestId = String(requestId);
    return plan;
}

async function waitForNotificationRouter() {
    for (let attempt = 0; attempt < 30; attempt += 1) {
        if (window.LYANN_ROUTER && typeof window.LYANN_ROUTER.go === 'function') return window.LYANN_ROUTER;
        await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return null;
}

const notificationNavigationFlights = new Map();

function notificationFlightKey(data) {
    const policy = window.LYANN_DEAL_NOTIFICATION_POLICY;
    const parsed = policy && typeof policy.parseNotificationTarget === 'function'
        ? policy.parseNotificationTarget(data)
        : null;
    if (!parsed) return '';
    return [
        parsed.type || '',
        parsed.route || '',
        parsed.contactId || '',
        parsed.requestId || '',
        parsed.postId || '',
        parsed.quoteId || '',
        parsed.conversationId || '',
        parsed.milestoneId || ''
    ].join('|');
}

async function openLyannNotification(data, options) {
    const opts = options || {};
    const key = notificationFlightKey(data);
    if (key && notificationNavigationFlights.has(key)) return notificationNavigationFlights.get(key);
    const flight = openLyannNotificationNow(data, opts);
    if (key) {
        notificationNavigationFlights.set(key, flight);
        flight.finally(() => { notificationNavigationFlights.delete(key); });
    }
    return flight;
}

async function openLyannNotificationNow(data, options) {
    const policy = window.LYANN_DEAL_NOTIFICATION_POLICY;
    if (window.LYANN_AUTH_STATE && typeof window.LYANN_AUTH_STATE.ready === 'function') {
        try { await window.LYANN_AUTH_STATE.ready(); } catch (_) {}
    }
    const sessionUser = currentPushSessionUser();
    const audienceUserId = options.audienceUserId || '';
    if (audienceUserId && sessionUser && String(audienceUserId) !== String(sessionUser)) {
        if (options.source !== 'bell') discardPendingPushNotification();
        const message = announceUnavailableNotification(null, 'session_mismatch');
        return { opened: false, announced: true, message };
    }
    if (!sessionUser) {
        if (options.source !== 'bell') rememberPendingPushTarget(data, '');
        const snapshot = window.LYANN_AUTH_STATE?.getSnapshot?.();
        if (snapshot && snapshot.status === 'ready' && snapshot.authenticated !== true && typeof window.openLoginModal === 'function') {
            window.openLoginModal();
        }
        return { opened: false, queued: options.source !== 'bell' };
    }
    const router = await waitForNotificationRouter();
    if (!router) {
        if (options.source !== 'bell') rememberPendingPushTarget(data, sessionUser);
        return { opened: false, queued: options.source !== 'bell' };
    }
    if (currentPushSessionUser() !== sessionUser) return { opened: false };
    const plan = policy && typeof policy.planNotificationNavigation === 'function'
        ? policy.planNotificationNavigation(data, { viewerId: sessionUser })
        : null;
    if (plan) {
        if (!plan.open) {
            if (options.source !== 'bell') discardPendingPushNotification();
            const message = announceUnavailableNotification(plan.target);
            return { opened: false, announced: true, message };
        }
        try { await attachVisibleDealRequest(plan, sessionUser); } catch (_) {}
        const quoteDestination = plan.target && plan.target.quoteId
            ? await attachQuoteConversation(plan, sessionUser).catch(() => ({ status: 'retry' }))
            : { status: 'skip' };
        if (quoteDestination.status === 'retry') {
            if (options.source !== 'bell') rememberPendingPushTarget(data, sessionUser);
            return { opened: false, queued: true };
        }
        if (quoteDestination.status === 'unavailable') {
            if (options.source !== 'bell') discardPendingPushNotification();
            const message = announceUnavailableNotification(plan.target, quoteDestination.code);
            return { opened: false, announced: true, message };
        }
        if (quoteDestination.status === 'ready') {
            if (currentPushSessionUser() !== sessionUser) return { opened: false };
            const opened = Boolean(await window.LYANN_ROUTER.go('messages', plan.payload));
            if (opened) {
                if (options.source !== 'bell') discardPendingPushNotification();
            } else if (options.source !== 'bell') {
                rememberPendingPushTarget(data, sessionUser);
            }
            return { opened, route: 'messages' };
        }
        if (plan.route === 'messages' && plan.target && plan.target.type === 'PAYMENT_FAILED') {
            const conversationAllowed = await notificationResourceAllowed(plan, sessionUser, audienceUserId);
            if (!conversationAllowed) {
                if (currentPushSessionUser() !== sessionUser) return { opened: false };
                if (options.source !== 'bell') discardPendingPushNotification();
                const openedFinances = await window.LYANN_ROUTER.go('finances');
                return { opened: Boolean(openedFinances), route: 'finances' };
            }
        } else if (!await notificationResourceAllowed(plan, sessionUser, audienceUserId)) {
            if (options.source !== 'bell') discardPendingPushNotification();
            const code = plan.route === 'mission' ? 'request_unavailable' : (plan.route === 'messages' ? 'conversation_unavailable' : '');
            const message = announceUnavailableNotification(plan.target, code);
            return { opened: false, announced: true, message };
        }
        if (currentPushSessionUser() !== sessionUser) return { opened: false };
        if (options.source !== 'bell') discardPendingPushNotification();
        if (plan.route === 'finances') return { opened: Boolean(await window.LYANN_ROUTER.go('finances')), route: 'finances' };
        if (plan.route === 'messages') return { opened: Boolean(await window.LYANN_ROUTER.go('messages', plan.payload)), route: 'messages' };
        if (plan.route === 'mission') return { opened: Boolean(await window.LYANN_ROUTER.go('mission', plan.payload)), route: 'mission' };
        if (plan.route === 'bokantaj') {
            const opened = Boolean(await window.LYANN_ROUTER.go('bokantaj', plan.payload));
            if (!opened) {
                const message = announceUnavailableNotification(plan.target, 'post_unavailable');
                return { opened: false, announced: true, message, route: 'bokantaj' };
            }
            return { opened: true, route: 'bokantaj' };
        }
        return { opened: false };
    }
    return { opened: false };
}

async function openPushNotification(data) {
    const sessionUser = currentPushSessionUser();
    return openLyannNotification(data, { source: 'push', audienceUserId: sessionUser || '' });
}

function openPendingPushNotification() {
    const stored = readPendingPushTarget();
    if (!stored) return false;
    const sessionUser = currentPushSessionUser();
    if (stored.audienceUserId && sessionUser && String(stored.audienceUserId) !== String(sessionUser)) {
        discardPendingPushNotification();
        return false;
    }
    if (!sessionUser) return false;
    return openLyannNotification(stored.target, {
        source: 'push',
        audienceUserId: stored.audienceUserId || sessionUser,
        replay: true
    });
}

window.openLyannNotification = openLyannNotification;

async function deactivatePushDevice() {
    const installationId = pushInstallationId();
    if (!installationId) return;
    const headers = await pushAuthHeader();
    if (!headers) return;
    const fetcher = window.lyannBackendFetch || window.fetch.bind(window);
    await fetcher('/v1/notifications/devices/deactivate', {
        method: 'POST',
        headers,
        body: JSON.stringify({ installation_id: installationId })
    });
}

// === HAPTIC VIBRATION UTILITY ===
async function triggerHaptic(type = 'light') {
    const haptics = getNativePlugin('Haptics');
    if (haptics) {
        try {
            if (type === 'success') {
                await haptics.notification({ type: 'SUCCESS' });
            } else if (type === 'warning') {
                await haptics.notification({ type: 'WARNING' });
            } else if (type === 'error') {
                await haptics.notification({ type: 'ERROR' });
            } else {
                await haptics.impact({ style: 'LIGHT' });
            }
        } catch(e) {
            console.warn("Haptics trigger failed:", e);
        }
    }
}
