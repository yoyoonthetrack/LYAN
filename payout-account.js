(function (root, factory) {
    const api = factory();
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    root.LYANN_PAYOUT_ACCOUNT = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
    'use strict';

    // Same payable rule as connectPayoutReady: ready does not depend on payouts_enabled.
    // pending = account exists, onboarding done, transfers not yet active (verification).
    function payoutAccountState(status) {
        if (!status || status.success === false) return 'error';
        const payable = status.ready === true
            && status.account_created === true
            && status.onboarding_completed === true
            && status.transfers_active === true;
        if (payable) return 'active';
        if (status.account_created === true && status.onboarding_completed === true && status.transfers_active !== true) {
            return 'pending';
        }
        if (status.account_created === true) return 'incomplete';
        return 'none';
    }

    function payoutReturnUrlsFromLocation(href) {
        try {
            const url = new URL(String(href || ''));
            if (url.protocol === 'capacitor:' || url.protocol === 'ionic:') {
                return {
                    return_url: 'https://lyann.app/?action=finances&connect=return',
                    refresh_url: 'https://lyann.app/?action=finances&connect=refresh'
                };
            }
            if (url.hostname === '127.0.0.1' && String(url.port || '') === '8098') {
                const page = url.pathname && url.pathname !== '/' ? url.pathname : '/feed.html';
                const base = 'http://127.0.0.1:8098' + page;
                return {
                    return_url: base + '?action=finances&connect=return',
                    refresh_url: base + '?action=finances&connect=refresh'
                };
            }
            if (url.hostname === 'staging.lyann.app') {
                const page = url.pathname && url.pathname !== '/' ? url.pathname : '/';
                const base = 'https://staging.lyann.app' + page;
                return {
                    return_url: base + '?action=finances&connect=return',
                    refresh_url: base + '?action=finances&connect=refresh'
                };
            }
        } catch (_) {}
        return {
            return_url: 'https://lyann.app/?action=finances&connect=return',
            refresh_url: 'https://lyann.app/?action=finances&connect=refresh'
        };
    }

    function payoutReturnUrls() {
        const href = typeof window !== 'undefined' && window.location ? window.location.href : '';
        return payoutReturnUrlsFromLocation(href);
    }

    function readConnectParam(search) {
        const value = new URLSearchParams(search || '').get('connect');
        return value === 'return' || value === 'refresh' ? value : '';
    }

    function clearConnectParam(href) {
        const url = new URL(href, 'https://lyann.app/');
        url.searchParams.delete('connect');
        return url.pathname + url.search + url.hash;
    }

    const COPY = {
        loading: { title: 'Recevez vos gains', subtitle: 'Vérification…', action: '', ready: false, intent: 'onboarding' },
        none: { title: 'Recevez vos gains', subtitle: 'Configurez votre compte de versement pour recevoir l’argent de vos missions.', action: 'Configurer mon compte de versement', ready: false, intent: 'onboarding' },
        incomplete: { title: 'Recevez vos gains', subtitle: 'Configurez votre compte de versement pour recevoir l’argent de vos missions.', action: 'Terminer la configuration', ready: false, intent: 'onboarding' },
        pending: { title: 'Compte de versement en vérification', subtitle: 'Nous vérifions votre compte. Vous pourrez recevoir vos gains dès qu’il sera prêt.', action: '', ready: false, intent: '' },
        active: {
            title: 'Compte de versement actif',
            subtitle: 'Vous pouvez recevoir vos gains.',
            action: 'Gérer mon compte de versement',
            ready: true,
            intent: 'update'
        },
        error: { title: 'Recevez vos gains', subtitle: 'Impossible de vérifier pour le moment. Vérifiez votre connexion, puis réessayez.', action: 'Réessayer', ready: false, intent: 'onboarding' }
    };

    function payoutLinkPath(intent) {
        return intent === 'update'
            ? '/v1/payments/connect/express-dashboard-link'
            : '/v1/payments/connect/onboarding-link';
    }

    function shouldUseEmbeddedOnboarding(native) {
        return native !== true;
    }

    function nativeConnectPlugin() {
        const plugins = typeof window !== 'undefined' && window.Capacitor && window.Capacitor.Plugins;
        const plugin = plugins && plugins.LyannStripeConnect;
        return plugin && typeof plugin.present === 'function' ? plugin : null;
    }

    function nativeConnectRoute(native, pluginAvailable, intent) {
        if (native !== true) return 'web';
        if (intent === 'update' || !pluginAvailable) return 'browser';
        return 'native';
    }

    const CONNECT_STATUS_POLL_MS = 2000;
    const CONNECT_STATUS_TIMEOUT_MS = 12000;
    const ACTIVE_NOTICE_MS = 4000;
    const ACTIVE_NOTICE = 'Vous pouvez recevoir vos gains !';

    function connectReturnPlan(previousState, nextState) {
        if (nextState === 'active' && previousState !== 'active') return { close: true, notice: 'active' };
        if (nextState === 'pending' && previousState !== 'pending' && previousState !== 'active') {
            return { close: true, notice: 'pending' };
        }
        return { close: false, notice: '' };
    }

    function payoutReturnNotice(state) {
        return state === 'active' ? ACTIVE_NOTICE : '';
    }

    function withTimeout(promise, ms) {
        return new Promise((resolve, reject) => {
            let settled = false;
            const timer = setTimeout(() => {
                if (settled) return;
                settled = true;
                const error = new Error('timeout');
                error.code = 'CONNECT_STATUS_TIMEOUT';
                reject(error);
            }, ms);
            Promise.resolve(promise).then((value) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                resolve(value);
            }, (error) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                reject(error);
            });
        });
    }

    function onboardingCollectionOptions() {
        return { fields: 'currently_due', futureRequirements: 'omit' };
    }

    function embeddedComponentForIntent(intent) {
        return intent === 'update' ? 'account-management' : 'account-onboarding';
    }

    function resolveConnectInitializer(scope) {
        const host = scope || {};
        if (host.StripeConnect && typeof host.StripeConnect.init === 'function') return host.StripeConnect.init;
        if (typeof host.loadConnectAndInitialize === 'function') return host.loadConnectAndInitialize;
        return null;
    }

    function connectAppearance() {
        return {
            overlays: 'dialog',
            variables: {
                fontFamily: 'Outfit, sans-serif',
                colorPrimary: '#4A7C59',
                colorBackground: '#FDFCF9',
                colorText: '#243329',
                colorSecondaryText: '#5C6E62',
                colorBorder: '#E0D2C0',
                buttonPrimaryColorBackground: '#4A7C59',
                buttonPrimaryColorBorder: '#4A7C59',
                buttonPrimaryColorText: '#FFFFFF',
                buttonSecondaryColorBackground: '#FFFFFF',
                buttonSecondaryColorText: '#2D5A39',
                formBackgroundColor: '#FFFFFF',
                borderRadius: '18px',
                actionPrimaryColorText: '#2D5A39'
            }
        };
    }

    function renderPayoutAccount(state) {
        const view = COPY[state] || COPY.error;
        return {
            state,
            title: view.title,
            subtitle: view.subtitle,
            actionLabel: view.action,
            actionVisible: Boolean(view.action),
            readyVisible: view.ready,
            intent: view.intent
        };
    }

    async function authHeader() {
        const supabase = window.LYANN_API_CLIENT && window.LYANN_API_CLIENT.supabase;
        const session = supabase ? await supabase.auth.getSession() : null;
        const token = session && session.data && session.data.session && session.data.session.access_token;
        if (!token) return null;
        return { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' };
    }

    const SIM_KEY = 'lyann_connect_sim';

    function connectSimulationBody(state) {
        const base = {
            success: true,
            ready: false,
            account_created: false,
            onboarding_completed: false,
            transfers_active: false,
            payouts_enabled: false,
            charges_enabled: false
        };
        if (state === 'none') return base;
        if (state === 'incomplete') return Object.assign({}, base, { account_created: true });
        if (state === 'pending') return Object.assign({}, base, { account_created: true, onboarding_completed: true });
        if (state === 'active') {
            return Object.assign({}, base, {
                ready: true,
                account_created: true,
                onboarding_completed: true,
                transfers_active: true
            });
        }
        if (state === 'error') return { success: false };
        return null;
    }

    function readConnectSimulation() {
        try {
            const raw = sessionStorage.getItem(SIM_KEY);
            const parsed = raw ? JSON.parse(raw) : null;
            return parsed && parsed.state ? String(parsed.state) : '';
        } catch (_) {
            return '';
        }
    }

    function simulateConnect(state) {
        try {
            if (!state) sessionStorage.removeItem(SIM_KEY);
            else sessionStorage.setItem(SIM_KEY, JSON.stringify({ state: String(state) }));
        } catch (_) {}
        return readConnectSimulation();
    }

    async function connectRequest(path, options) {
        const method = String((options && options.method) || 'GET').toUpperCase();
        const sim = readConnectSimulation();
        if (sim && method === 'GET' && /\/v1\/payments\/connect\/(status|peer-status)/.test(String(path || ''))) {
            if (sim === 'unknown') {
                const error = new Error('unknown');
                error.code = 'unknown';
                throw error;
            }
            const body = connectSimulationBody(sim);
            if (body) return body;
        }
        const headers = await authHeader();
        if (!headers) {
            const error = new Error('auth');
            error.code = 401;
            throw error;
        }
        const fetcher = window.lyannBackendFetch || window.fetch.bind(window);
        let response;
        try {
            response = await fetcher(path, Object.assign({ headers }, options || {}));
        } catch (networkError) {
            const error = new Error('network');
            error.code = 0;
            error.cause = networkError;
            throw error;
        }
        let body = {};
        try { body = await response.json(); } catch (_) {}
        if (response.status === 401) {
            const error = new Error('auth');
            error.code = 401;
            throw error;
        }
        if (!response.ok) {
            const error = new Error('api');
            error.code = response.status;
            error.apiCode = body && body.code;
            throw error;
        }
        return body;
    }

    function isNative() {
        return (typeof window.isNativePlatform === 'function' && window.isNativePlatform())
            || (window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
    }

    const RETURN_KEY = 'lyann_payout_return';

    function rememberPayoutReturn(hint) {
        const payload = hint && typeof hint === 'object' ? {
            requestId: hint.requestId || null,
            invitationId: hint.invitationId || null,
            contactId: hint.contactId || null,
            conversationId: hint.conversationId || null,
            contactName: hint.contactName || '',
            at: Date.now()
        } : null;
        try {
            if (payload && (payload.requestId || payload.invitationId || payload.contactId)) {
                sessionStorage.setItem(RETURN_KEY, JSON.stringify(payload));
            }
            sessionStorage.setItem('lyann_payout_setup', '1');
        } catch (_) {}
        return payload;
    }

    function readPayoutReturn() {
        try {
            const raw = sessionStorage.getItem(RETURN_KEY);
            return raw ? JSON.parse(raw) : null;
        } catch (_) {
            return null;
        }
    }

    function clearPayoutReturn() {
        try { sessionStorage.removeItem(RETURN_KEY); } catch (_) {}
    }

    async function openStripe(url, options) {
        if (!options || options.remember !== false) {
            try { sessionStorage.setItem('lyann_payout_setup', '1'); } catch (_) {}
        }
        const app = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
        if (isNative() && app && typeof app.openUrl === 'function') {
            try {
                await app.openUrl({ url: url });
                return;
            } catch (_) {}
        }
        if (isNative()) {
            const opened = window.open(url, '_blank');
            if (!opened) window.location.assign(url);
            return;
        }
        window.location.assign(url);
    }

    async function fetchReadiness(userId) {
        const sim = readConnectSimulation();
        if (sim === 'unknown') return 'unknown';
        if (sim === 'error') return 'error';
        if (sim) return payoutAccountState(connectSimulationBody(sim));
        const supabase = window.LYANN_API_CLIENT && window.LYANN_API_CLIENT.supabase;
        const session = supabase ? await supabase.auth.getSession() : null;
        const mine = session && session.data && session.data.session && session.data.session.user && session.data.session.user.id;
        const path = mine && String(userId) === String(mine)
            ? '/v1/payments/connect/status'
            : '/v1/payments/connect/peer-status?user_id=' + encodeURIComponent(String(userId || ''));
        const body = await connectRequest(path);
        return payoutAccountState(body);
    }

    async function beginEmbeddedOrHosted() {
        const route = nativeConnectRoute(isNative(), Boolean(nativeConnectPlugin()), 'onboarding');
        if (route === 'native') {
            const outcome = await presentNativeConnect('onboarding');
            if (outcome !== 'unavailable') return;
            return startOnboarding();
        }
        if (route === 'browser') return startOnboarding();
        if (typeof document !== 'undefined' && document.getElementById('payoutAccountRow')) return startEmbedded();
        return startOnboarding();
    }

    async function beginPayoutSetup(hint) {
        rememberPayoutReturn(hint);
        try {
            await beginEmbeddedOrHosted();
        } catch (error) {
            if (error && error.code === 401 && typeof window.requireAuthSession === 'function') {
                window.requireAuthSession('Configurer mes gains');
            }
            throw error;
        }
    }

    function ensureOnboardingPanel() {
        const row = document.getElementById('payoutAccountRow');
        if (!row || !row.parentNode) return null;
        let panel = document.getElementById('payoutOnboardingPanel');
        if (panel) return panel;
        panel = document.createElement('div');
        panel.id = 'payoutOnboardingPanel';
        panel.className = 'payout-onboarding-panel';
        panel.hidden = true;
        panel.innerHTML = [
            '<p id="payoutOnboardingStatus" class="payout-onboarding-status" role="status"></p>',
            '<div id="payoutOnboardingSkeleton" class="payout-onboarding-skeleton" hidden aria-hidden="true"><span></span><span></span><span></span></div>',
            '<div id="payoutOnboardingMount"></div>',
            '<button type="button" class="btn btn-outline" id="payoutOnboardingFallback" hidden>Continuer sur la page Stripe</button>'
        ].join('');
        row.insertAdjacentElement('afterend', panel);
        const fallback = panel.querySelector('#payoutOnboardingFallback');
        if (fallback && !fallback.dataset.bound) {
            fallback.dataset.bound = '1';
            fallback.addEventListener('click', async () => {
                fallback.disabled = true;
                try {
                    const action = document.getElementById('payoutAccountAction');
                    if (action && action.dataset.intent === 'update') await startAccountUpdate();
                    else await startOnboarding();
                } catch (_) {
                    paint(renderPayoutAccount('error'));
                } finally {
                    fallback.disabled = false;
                }
            });
        }
        return panel;
    }

    function setOnboardingSkeleton(visible) {
        const skeleton = document.getElementById('payoutOnboardingSkeleton');
        if (!skeleton) return;
        skeleton.hidden = !visible;
        skeleton.setAttribute('aria-hidden', visible ? 'false' : 'true');
    }

    function closeOnboardingPanel() {
        const mount = document.getElementById('payoutOnboardingMount');
        if (mount) mount.replaceChildren();
        setOnboardingSkeleton(false);
        const panel = document.getElementById('payoutOnboardingPanel');
        if (panel) panel.hidden = true;
    }

    function showOnboardingFallback(message) {
        const panel = ensureOnboardingPanel();
        if (!panel) return false;
        panel.hidden = false;
        const status = document.getElementById('payoutOnboardingStatus');
        const fallback = document.getElementById('payoutOnboardingFallback');
        const mount = document.getElementById('payoutOnboardingMount');
        if (mount) {
            mount.replaceChildren();
            mount.hidden = true;
        }
        setOnboardingSkeleton(false);
        if (status) status.textContent = message;
        if (fallback) fallback.hidden = false;
        return true;
    }

    let connectJsPromise = null;

    function loadConnectJs() {
        const ready = resolveConnectInitializer(typeof window === 'undefined' ? {} : window);
        if (ready) return Promise.resolve(ready);
        if (connectJsPromise) return connectJsPromise;
        if (typeof document === 'undefined') return Promise.reject(new Error('connect-js'));
        connectJsPromise = new Promise((resolve, reject) => {
            const prior = document.querySelector('script[data-lyann-connect-js]');
            const script = prior || document.createElement('script');
            const finish = () => {
                const loader = resolveConnectInitializer(window);
                if (typeof loader === 'function') resolve(loader);
                else {
                    connectJsPromise = null;
                    reject(new Error('connect-js'));
                }
            };
            const fail = () => {
                connectJsPromise = null;
                reject(new Error('connect-js'));
            };
            if (prior) {
                if (prior.dataset.ready === '1') finish();
                else {
                    prior.addEventListener('load', finish, { once: true });
                    prior.addEventListener('error', fail, { once: true });
                }
                return;
            }
            script.src = 'https://connect-js.stripe.com/v1.0/connect.js';
            script.async = true;
            script.dataset.lyannConnectJs = '1';
            script.addEventListener('load', () => {
                script.dataset.ready = '1';
                finish();
            }, { once: true });
            script.addEventListener('error', fail, { once: true });
            document.head.appendChild(script);
        });
        return connectJsPromise;
    }

    function warmConnect() {
        if (typeof document === 'undefined' || !document.head) return;
        loadConnectJs().catch(() => {});
    }

    function connectClickPlan(options) {
        const input = options || {};
        const calls = [];
        if (!input.scriptReady) calls.push('connect.js');
        if (!input.statusFresh) calls.push('status');
        if (input.needsAccount) calls.push('account');
        calls.push('account-session');
        return {
            calls,
            sessions: 1,
            inits: input.instanceReady ? 0 : 1
        };
    }

    function connectClientKey(publishable, secret) {
        const key = String(publishable || '');
        const live = key.startsWith('pk_live_');
        const test = key.startsWith('pk_test_');
        if (!secret || live === test) return null;
        return { publishable: key, secret: String(secret) };
    }

    async function fetchAccountSession(intent) {
        const body = await connectRequest('/v1/payments/connect/account-session', {
            method: 'POST',
            body: JSON.stringify({ intent: intent === 'update' ? 'update' : 'onboarding' })
        });
        const accepted = connectClientKey(body && body.publishable_key, body && body.client_secret);
        if (!accepted) {
            const error = new Error('session');
            error.code = 'CONNECT_SESSION_UNAVAILABLE';
            throw error;
        }
        return accepted;
    }

    let connectInstance = null;
    let connectIntent = 'onboarding';
    let embeddedGeneration = 0;
    let nativeFlowOpen = false;
    let nativeStatusCheck = null;
    let pendingSecret = '';
    let statusCache = null;
    let lastOpenTiming = null;
    let noticeToken = 0;
    const STATUS_FRESH_MS = 15000;

    function readConnectOpenTiming() {
        return lastOpenTiming;
    }

    function rememberStatus(body) {
        if (body && typeof body.account_created === 'boolean') statusCache = { at: Date.now(), body };
    }

    function freshStatus() {
        if (!statusCache || Date.now() - statusCache.at > STATUS_FRESH_MS) return null;
        return statusCache.body;
    }

    async function startEmbedded(intent) {
        const mode = intent === 'update' ? 'update' : 'onboarding';
        connectIntent = mode;
        const openedAt = Date.now();
        const panel = ensureOnboardingPanel();
        if (!panel) {
            if (mode === 'update') await startAccountUpdate();
            else await startOnboarding();
            return;
        }
        panel.hidden = false;
        const embeddedAttempt = ++embeddedGeneration;
        const status = document.getElementById('payoutOnboardingStatus');
        const fallback = document.getElementById('payoutOnboardingFallback');
        const mount = document.getElementById('payoutOnboardingMount');
        if (status) status.textContent = '';
        if (fallback) fallback.hidden = true;
        setOnboardingSkeleton(true);
        setTimeout(() => {
            if (embeddedAttempt !== embeddedGeneration) return;
            const skeleton = document.getElementById('payoutOnboardingSkeleton');
            if (!skeleton || skeleton.hidden) return;
            showOnboardingFallback('Le formulaire intégré met trop de temps à s’ouvrir. Vous pouvez continuer sur la page Stripe.');
        }, CONNECT_STATUS_TIMEOUT_MS);
        if (mount) {
            mount.hidden = true;
            mount.replaceChildren();
        }
        const scriptPromise = loadConnectJs();
        let session;
        let statusMs = 0;
        let sessionMs = 0;
        let scriptWaitMs = 0;
        let createdAccount = false;
        try {
            let statusBody = freshStatus();
            if (!statusBody) {
                const statusStarted = Date.now();
                statusBody = await connectRequest('/v1/payments/connect/status');
                statusMs = Date.now() - statusStarted;
                rememberStatus(statusBody);
            }
            if (!statusBody.account_created && mode !== 'update') {
                createdAccount = true;
                await connectRequest('/v1/payments/connect/account', { method: 'POST', body: '{}' });
                statusCache = null;
            }
            const sessionStarted = Date.now();
            const sessionPromise = fetchAccountSession(connectIntent);
            session = await sessionPromise;
            sessionMs = Date.now() - sessionStarted;
            const scriptStarted = Date.now();
            const initConnect = await scriptPromise;
            scriptWaitMs = Date.now() - scriptStarted;
            pendingSecret = session.secret;
            const reusingInstance = Boolean(connectInstance);
            if (!connectInstance) {
                connectInstance = initConnect({
                    publishableKey: session.publishable,
                    fetchClientSecret: async () => {
                        if (pendingSecret) {
                            const current = pendingSecret;
                            pendingSecret = '';
                            return current;
                        }
                        const next = await withTimeout(fetchAccountSession(connectIntent), CONNECT_STATUS_TIMEOUT_MS);
                        return next.secret;
                    },
                    appearance: connectAppearance(),
                    locale: 'fr-FR'
                });
            }
            const form = connectInstance.create(embeddedComponentForIntent(mode));
            if (form && typeof form.setCollectionOptions === 'function') {
                form.setCollectionOptions(onboardingCollectionOptions());
            }
            const openedState = payoutAccountState(statusBody);
            let embeddedClosed = false;
            let stopWatch = function () {};
            const finishEmbedded = () => {
                if (embeddedClosed) return;
                embeddedClosed = true;
                stopWatch();
                closeOnboardingPanel();
                refreshAfterReturn();
            };
            if (mode === 'onboarding') {
                try { sessionStorage.setItem('lyann_payout_setup', '1'); } catch (_) {}
                stopWatch = watchConnectStatus(openedState, finishEmbedded);
            }
            if (form && typeof form.setOnExit === 'function') {
                form.setOnExit(finishEmbedded);
            }
            if (form && typeof form.addEventListener === 'function') {
                form.addEventListener('loaderror', () => {
                    showOnboardingFallback('Le formulaire intégré n’a pas pu s’afficher. Vous pouvez continuer sur la page Stripe.');
                });
            }
            if (mount && form) {
                setOnboardingSkeleton(false);
                mount.hidden = false;
                mount.appendChild(form);
                if (status) status.textContent = '';
            } else {
                showOnboardingFallback('Le formulaire intégré n’a pas pu s’ouvrir. Vous pouvez continuer sur la page Stripe.');
            }
            lastOpenTiming = {
                totalMs: Date.now() - openedAt,
                statusMs,
                sessionMs,
                scriptWaitMs,
                createdAccount,
                sessions: 1,
                inits: reusingInstance ? 0 : 1
            };
            console.info(JSON.stringify({ scope: 'connect_open', ...lastOpenTiming }));
        } catch (error) {
            if (error && error.code === 401) {
                closeOnboardingPanel();
                throw error;
            }
            if (mount) mount.replaceChildren();
            const shown = showOnboardingFallback('Le formulaire intégré n’a pas pu s’ouvrir. Vous pouvez continuer sur la page Stripe.');
            if (!shown) throw error;
        }
    }

    async function presentNativeConnect(intent) {
        const plugin = nativeConnectPlugin();
        if (nativeConnectRoute(true, Boolean(plugin), intent) !== 'native' || !plugin) return 'unavailable';
        ensureOnboardingPanel();
        setOnboardingSkeleton(true);
        let listener = null;
        let stopWatch = function () {};
        nativeFlowOpen = true;
        try {
            if (typeof plugin.addListener === 'function') {
                listener = await plugin.addListener('secretRequested', async () => {
                    try {
                        const next = await withTimeout(fetchAccountSession('onboarding'), CONNECT_STATUS_TIMEOUT_MS);
                        await plugin.provideClientSecret({ clientSecret: next.secret });
                    } catch (_) {
                        try { await plugin.provideClientSecret({ clientSecret: '' }); } catch (__) {}
                    }
                });
            }
            let statusBody = freshStatus();
            if (!statusBody) {
                statusBody = await connectRequest('/v1/payments/connect/status');
                rememberStatus(statusBody);
            }
            const openedState = payoutAccountState(statusBody);
            if (!statusBody.account_created) {
                await connectRequest('/v1/payments/connect/account', { method: 'POST', body: '{}' });
                statusCache = null;
            }
            const session = await fetchAccountSession('onboarding');
            try { sessionStorage.setItem('lyann_payout_setup', '1'); } catch (_) {}
            let closed = false;
            const presentPromise = plugin.present({
                publishableKey: session.publishable,
                clientSecret: session.secret
            });
            const closeNative = () => {
                if (closed || typeof plugin.finish !== 'function') return;
                closed = true;
                plugin.finish().catch(() => {});
            };
            stopWatch = watchConnectStatus(openedState, closeNative);
            nativeStatusCheck = stopWatch.check || null;
            try {
                const result = await presentPromise;
                if (result && result.closed === false) {
                    paint(renderPayoutAccount('error'));
                    return 'failed';
                }
            } catch (error) {
                if (error && error.code === 401) throw error;
                const state = await refreshAfterReturn();
                if (state === 'active' || state === 'pending') return 'closed';
                paint(renderPayoutAccount('error'));
                return 'failed';
            }
            await refreshAfterReturn();
            return 'closed';
        } catch (error) {
            if (error && error.code === 401) throw error;
            return 'unavailable';
        } finally {
            nativeFlowOpen = false;
            nativeStatusCheck = null;
            stopWatch();
            setOnboardingSkeleton(false);
            if (listener && typeof listener.remove === 'function') {
                try { await listener.remove(); } catch (_) {}
            }
        }
    }

    async function startOnboarding() {
        const urls = payoutReturnUrls();
        if (urls.blocked) {
            const subtitle = document.getElementById('payoutAccountState');
            if (subtitle) subtitle.textContent = 'Le retour depuis Stripe n’est pas encore relié à cette installation. Le compte n’est pas activé.';
            const error = new Error('native-return');
            error.code = 'NATIVE_RETURN_UNAVAILABLE';
            throw error;
        }
        const status = await connectRequest('/v1/payments/connect/status');
        if (!status.account_created) await connectRequest('/v1/payments/connect/account', { method: 'POST', body: '{}' });
        const link = await connectRequest('/v1/payments/connect/onboarding-link', {
            method: 'POST',
            body: JSON.stringify({ return_url: urls.return_url, refresh_url: urls.refresh_url })
        });
        if (!link.url) throw new Error('api');
        await openStripe(link.url);
    }

    async function startAccountUpdate() {
        const link = await connectRequest(payoutLinkPath('update'), {
            method: 'POST',
            body: '{}'
        });
        if (!link.url) throw new Error('api');
        await openStripe(link.url, { remember: false });
    }

    function paint(view) {
        const title = document.getElementById('payoutAccountTitle');
        const subtitle = document.getElementById('payoutAccountState');
        const action = document.getElementById('payoutAccountAction');
        const ready = document.getElementById('payoutAccountReady');
        const row = document.getElementById('payoutAccountRow');
        if (row) row.dataset.payoutState = view.state || '';
        if (title) title.textContent = view.title;
        if (subtitle) subtitle.textContent = view.subtitle;
        if (action) {
            action.hidden = !view.actionVisible;
            action.textContent = view.actionLabel;
            action.disabled = false;
            action.dataset.intent = view.intent || 'onboarding';
            action.classList.toggle('is-payout-update', view.intent === 'update');
        }
        if (ready) ready.hidden = !view.readyVisible;
    }

    async function refresh() {
        paint(renderPayoutAccount('loading'));
        try {
            const status = await connectRequest('/v1/payments/connect/status');
            rememberStatus(status);
            const state = payoutAccountState(status);
            paint(renderPayoutAccount(state));
            if (state === 'active') {
                try { sessionStorage.removeItem('lyann_payout_setup'); } catch (_) {}
            }
            return state;
        } catch (error) {
            if (error && error.code === 401 && typeof window.requireAuthSession === 'function') {
                window.requireAuthSession('Configurer mes gains');
            }
            paint(renderPayoutAccount('error'));
            return 'error';
        }
    }

    function mount() {
        const action = document.getElementById('payoutAccountAction');
        if (action && !action.dataset.bound) {
            action.dataset.bound = '1';
            action.addEventListener('click', async () => {
                action.disabled = true;
                try {
                    const intent = action.dataset.intent === 'update' ? 'update' : 'onboarding';
                    const route = nativeConnectRoute(isNative(), Boolean(nativeConnectPlugin()), intent);
                    if (route === 'native') {
                        const outcome = await presentNativeConnect(intent);
                        if (outcome === 'unavailable') await startOnboarding();
                    } else if (route === 'web') {
                        await startEmbedded(intent);
                    } else if (intent === 'update') {
                        await startAccountUpdate();
                    } else {
                        await startOnboarding();
                    }
                } catch (error) {
                    if (error && error.code === 401 && typeof window.requireAuthSession === 'function') {
                        window.requireAuthSession('Configurer mes gains');
                    }
                    paint(renderPayoutAccount('error'));
                } finally {
                    const panel = document.getElementById('payoutOnboardingPanel');
                    if (!panel || panel.hidden) action.disabled = false;
                }
            });
        }
        if (!isNative()) warmConnect();
        if (typeof window !== 'undefined' && !window.__LYANN_NATIVE_CONNECT_BOUND) {
            window.__LYANN_NATIVE_CONNECT_BOUND = true;
            window.addEventListener('lyann-open-native-connect', () => {
                if (!document.getElementById('payoutAccountAction') || window.__LYANN_NATIVE_CONNECT_STARTED) return;
                window.__LYANN_NATIVE_CONNECT_STARTED = true;
                presentNativeConnect('onboarding').catch(() => {});
            });
        }
        if (typeof window !== 'undefined' && window.__LYANN_OPEN_NATIVE_CONNECT && !window.__LYANN_NATIVE_CONNECT_STARTED) {
            window.__LYANN_NATIVE_CONNECT_STARTED = true;
            presentNativeConnect('onboarding').catch(() => {});
        }
        return refresh();
    }

    function stagingLock() {
        return typeof window !== 'undefined' ? String(window.LYANN_SUPABASE_LOCK || '') : '';
    }

    function handleExternalReturn(rawUrl) {
        let url;
        try {
            const normalized = String(rawUrl || '').replace(/^app\.lyann\.dom:\/\//i, 'https://app.lyann.dom/');
            url = new URL(normalized);
        } catch (_) {
            return Promise.resolve({ ok: false, code: 'BAD_URL' });
        }
        const host = String(url.hostname || '').toLowerCase();
        const lock = stagingLock();
        if ((host === 'lyann.app' || host === 'www.lyann.app') && lock && lock !== 'gzispjfoywklpqatjyop') {
            return Promise.resolve({ ok: false, code: 'PRODUCTION_URL_IGNORED' });
        }
        const connect = url.searchParams.get('connect');
        if (connect !== 'return' && connect !== 'refresh') {
            return Promise.resolve({ ok: false, code: 'IGNORED' });
        }
        return refreshAfterReturn().then((state) => ({ ok: true, code: 'CONNECT_REFRESHED', state: state || 'error' }));
    }

    function consumeReturn() {
        const mode = readConnectParam(window.location.search);
        if (!mode) return;
        const next = clearConnectParam(window.location.href);
        window.history.replaceState({}, '', next);
        const open = () => {
            if (typeof window.openAccountModalSubView === 'function') {
                return window.openAccountModalSubView('finances');
            }
            return null;
        };
        Promise.resolve(open()).then(async () => {
            const hint = readPayoutReturn();
            const state = await refreshAfterReturn();
            try {
                window.dispatchEvent(new CustomEvent('lyann:payout-readiness', { detail: { state: state || 'error', hint: hint || null } }));
                window.dispatchEvent(new CustomEvent('lyann:payout-return', { detail: { state: state || 'error', hint: hint || null } }));
            } catch (_) {}
            if (hint && (hint.requestId || hint.invitationId)) return;
            if (mode === 'refresh' && state !== 'active' && state !== 'error') {
                try { await startOnboarding(); } catch (_) { paint(renderPayoutAccount('error')); }
            }
        });
    }

    function watchConnectStatus(previousState, onClose) {
        let stopped = false;
        const check = () => {
            if (stopped) return;
            connectRequest('/v1/payments/connect/status').then((body) => {
                if (stopped || !body) return;
                rememberStatus(body);
                if (!connectReturnPlan(previousState, payoutAccountState(body)).close) return;
                stopped = true;
                clearInterval(timer);
                onClose();
            }).catch(() => {});
        };
        const timer = setInterval(check, CONNECT_STATUS_POLL_MS);
        const stop = () => {
            stopped = true;
            clearInterval(timer);
        };
        stop.check = check;
        return stop;
    }

    function showActiveNotice() {
        const subtitle = document.getElementById('payoutAccountState');
        if (!subtitle) return;
        subtitle.textContent = ACTIVE_NOTICE;
        const token = ++noticeToken;
        setTimeout(() => {
            if (noticeToken !== token) return;
            const current = document.getElementById('payoutAccountState');
            if (current && current.textContent === ACTIVE_NOTICE) paint(renderPayoutAccount('active'));
        }, ACTIVE_NOTICE_MS);
    }

    async function refreshAfterReturn() {
        let returning = false;
        try { returning = sessionStorage.getItem('lyann_payout_setup') === '1'; } catch (_) {}
        let state = 'error';
        try {
            state = await withTimeout(refresh(), CONNECT_STATUS_TIMEOUT_MS);
        } catch (_) {
            paint(renderPayoutAccount('error'));
            return 'error';
        }
        if (returning && state === 'active') showActiveNotice();
        return state;
    }

    async function resumeSetup() {
        if (nativeFlowOpen) {
            if (typeof nativeStatusCheck === 'function') nativeStatusCheck();
            return null;
        }
        let pending = '';
        try { pending = sessionStorage.getItem('lyann_payout_setup') || ''; } catch (_) {}
        if (pending !== '1') return null;
        if (typeof window.openAccountModalSubView === 'function') {
            try { await window.openAccountModalSubView('finances'); } catch (_) {}
        }
        const hint = readPayoutReturn();
        const state = await refreshAfterReturn();
        try {
            window.dispatchEvent(new CustomEvent('lyann:payout-readiness', { detail: { state: state || 'error', hint: hint || null } }));
            window.dispatchEvent(new CustomEvent('lyann:payout-return', { detail: { state: state || 'error', hint: hint || null } }));
        } catch (_) {}
        return state;
    }

    function watchAppReturn() {
        const resume = () => { resumeSetup(); };
        document.addEventListener('visibilitychange', () => {
            if (!document.hidden) resume();
        });
        const app = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App;
        if (app && typeof app.addListener === 'function') {
            app.addListener('appStateChange', (state) => {
                if (state && state.isActive) resume();
            });
        }
    }

    if (typeof document !== 'undefined') {
        const boot = () => {
            watchAppReturn();
            consumeReturn();
            if (!readConnectParam(window.location.search)) {
                Promise.resolve(resumeSetup()).catch(() => {});
            }
        };
        if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
        else boot();
    }

    return { payoutAccountState, payoutReturnUrls, payoutReturnUrlsFromLocation, payoutLinkPath, shouldUseEmbeddedOnboarding, nativeConnectRoute, connectReturnPlan, payoutReturnNotice, presentNativeConnect, connectClientKey, onboardingCollectionOptions, embeddedComponentForIntent, resolveConnectInitializer, connectAppearance, connectClickPlan, readConnectOpenTiming, readConnectParam, clearConnectParam, renderPayoutAccount, mount, refresh, fetchReadiness, beginPayoutSetup, resumeSetup, rememberPayoutReturn, readPayoutReturn, clearPayoutReturn, simulateConnect, connectSimulationBody, readConnectSimulation, handleExternalReturn };
});
