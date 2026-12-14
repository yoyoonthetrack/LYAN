'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { payoutAccountState, payoutReturnUrls, payoutLinkPath, shouldUseEmbeddedOnboarding, nativeConnectRoute, connectReturnPlan, payoutReturnNotice, presentNativeConnect, connectClientKey, onboardingCollectionOptions, embeddedComponentForIntent, resolveConnectInitializer, connectAppearance, connectClickPlan, readConnectParam, clearConnectParam, renderPayoutAccount } = require('../payout-account.js');

const ready = {
    success: true,
    ready: true,
    account_created: true,
    onboarding_completed: true,
    charges_enabled: true,
    transfers_active: true,
    payouts_enabled: true
};

test('no payout account offers setup', () => {
    assert.equal(payoutAccountState({ success: true, account_created: false, payouts_enabled: false }), 'none');
    const view = renderPayoutAccount('none');
    assert.equal(view.subtitle, 'Configurez votre compte de versement pour recevoir l’argent de vos missions.');
    assert.equal(view.actionLabel, 'Configurer mon compte de versement');
    assert.equal(view.readyVisible, false);
});

test('pending verification is distinct from incomplete onboarding', () => {
    assert.equal(payoutAccountState({
        success: true,
        ready: false,
        account_created: true,
        onboarding_completed: true,
        transfers_active: false
    }), 'pending');
    const view = renderPayoutAccount('pending');
    assert.equal(view.subtitle, 'Nous vérifions votre compte. Vous pourrez recevoir vos gains dès qu’il sera prêt.');
    assert.equal(view.actionVisible, false);
    assert.equal(view.readyVisible, false);
});

test('incomplete onboarding is not shown as active', () => {
    assert.equal(payoutAccountState({
        success: true,
        ready: false,
        account_created: true,
        onboarding_completed: false,
        transfers_active: false,
        payouts_enabled: true
    }), 'incomplete');
    const view = renderPayoutAccount('incomplete');
    assert.equal(view.subtitle, 'Configurez votre compte de versement pour recevoir l’argent de vos missions.');
    assert.equal(view.actionLabel, 'Terminer la configuration');
});

test('active matches the server payable rule and ignores payouts_enabled', () => {
    assert.equal(payoutAccountState(ready), 'active');
    assert.equal(payoutAccountState({ ...ready, payouts_enabled: false }), 'active');
    assert.equal(payoutAccountState({ ...ready, ready: false, payouts_enabled: true }), 'incomplete');
    assert.equal(payoutAccountState({ ...ready, transfers_active: false }), 'pending');
    assert.equal(payoutAccountState({ ...ready, onboarding_completed: false }), 'incomplete');
    const active = renderPayoutAccount('active');
    assert.equal(active.title, 'Compte de versement actif');
    assert.equal(active.subtitle, 'Vous pouvez recevoir vos gains.');
    assert.equal(active.actionLabel, 'Gérer mon compte de versement');
    assert.equal(active.actionVisible, true);
    assert.equal(active.readyVisible, true);
    assert.equal(active.intent, 'update');
    assert.equal(payoutLinkPath('update'), '/v1/payments/connect/express-dashboard-link');
    assert.equal(renderPayoutAccount('none').title, 'Recevez vos gains');
    assert.equal(renderPayoutAccount('none').actionLabel, 'Configurer mon compte de versement');
    assert.equal(renderPayoutAccount('incomplete').actionLabel, 'Terminer la configuration');
    assert.equal(payoutLinkPath('onboarding'), '/v1/payments/connect/onboarding-link');
    assert.equal(shouldUseEmbeddedOnboarding(false), true);
    assert.equal(shouldUseEmbeddedOnboarding(true), false);
    assert.equal(nativeConnectRoute(false, true, 'onboarding'), 'web');
    assert.equal(nativeConnectRoute(true, true, 'onboarding'), 'native');
    assert.equal(nativeConnectRoute(true, false, 'onboarding'), 'browser');
    assert.equal(nativeConnectRoute(true, true, 'update'), 'browser');
    assert.equal(embeddedComponentForIntent('onboarding'), 'account-onboarding');
    assert.equal(embeddedComponentForIntent('update'), 'account-management');
    assert.equal(typeof resolveConnectInitializer({ StripeConnect: { init() { return 'script'; } } }), 'function');
    assert.equal(resolveConnectInitializer({ StripeConnect: { init() { return 'script'; } } })(), 'script');
    assert.equal(resolveConnectInitializer({}), null);
    const collection = onboardingCollectionOptions();
    assert.equal(collection.fields, 'currently_due');
    assert.equal(collection.futureRequirements, 'omit');
    assert.equal(collection.requirements, undefined);
    assert.equal(connectAppearance().variables.colorPrimary, '#4A7C59');
    assert.equal(connectAppearance().variables.fontFamily, 'Outfit, sans-serif');
    const cold = connectClickPlan({});
    assert.deepEqual(cold.calls, ['connect.js', 'status', 'account-session']);
    assert.equal(cold.sessions, 1);
    assert.equal(cold.inits, 1);
    const warm = connectClickPlan({ scriptReady: true, statusFresh: true, instanceReady: true });
    assert.deepEqual(warm.calls, ['account-session']);
    assert.equal(warm.sessions, 1);
    assert.equal(warm.inits, 0);
});

test('return and refresh urls stay on the finances page', () => {
    const { payoutReturnUrlsFromLocation } = require('../payout-account.js');
    const local = payoutReturnUrlsFromLocation('http://127.0.0.1:8098/feed.html');
    assert.equal(local.return_url, 'http://127.0.0.1:8098/feed.html?action=finances&connect=return');
    assert.equal(local.refresh_url, 'http://127.0.0.1:8098/feed.html?action=finances&connect=refresh');
    const staging = payoutReturnUrlsFromLocation('https://staging.lyann.app/feed.html');
    assert.equal(staging.return_url, 'https://staging.lyann.app/feed.html?action=finances&connect=return');
    assert.equal(staging.refresh_url, 'https://staging.lyann.app/feed.html?action=finances&connect=refresh');
    const native = payoutReturnUrlsFromLocation('capacitor://localhost/index.html');
    assert.equal(native.blocked, undefined);
    assert.equal(native.return_url, 'https://lyann.app/?action=finances&connect=return');
    assert.equal(native.refresh_url, 'https://lyann.app/?action=finances&connect=refresh');
    const urls = payoutReturnUrls();
    assert.equal(urls.return_url, 'https://lyann.app/?action=finances&connect=return');
    assert.equal(urls.refresh_url, 'https://lyann.app/?action=finances&connect=refresh');
    assert.equal(readConnectParam('?action=finances&connect=return'), 'return');
    assert.equal(readConnectParam('?action=finances&connect=refresh'), 'refresh');
    assert.equal(clearConnectParam('https://lyann.app/?action=finances&connect=return'), '/?action=finances');
});

test('a live publishable key opens the embedded Connect form', () => {
    assert.equal(connectClientKey('pk_live_unit', 'cs_live').publishable, 'pk_live_unit');
    assert.equal(connectClientKey('pk_test_unit', 'cs_test').secret, 'cs_test');
    assert.equal(connectClientKey('pk_live_unit', ''), null);
    assert.equal(connectClientKey('pk_unknown', 'cs'), null);
});

test('an API failure is not presented as an active account', () => {
    assert.equal(payoutAccountState(null), 'error');
    assert.equal(payoutAccountState({ success: false }), 'error');
    assert.equal(renderPayoutAccount('error').actionLabel, 'Réessayer');
});

test('native onboarding presents once, closes, then refreshes the payout status', async () => {
    const calls = [];
    let presented = null;
    const elements = {};
    global.document = {
        getElementById(id) { return elements[id] || null; },
        createElement() { return { hidden: true, className: '', innerHTML: '', querySelector() { return null; }, insertAdjacentElement() {} }; },
        addEventListener() {},
        readyState: 'complete',
        head: { appendChild() {} }
    };
    global.window = {
        LYANN_API_CLIENT: { supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'token', user: { id: 'user' } } } }) } } },
        lyannBackendFetch: async (path) => {
            calls.push(String(path));
            const body = path.includes('account-session')
                ? { client_secret: 'cs_test_once', publishable_key: 'pk_test_native' }
                : { success: true, account_created: true, onboarding_completed: false, transfers_active: false, ready: false };
            return { ok: true, status: 200, json: async () => body };
        },
        Capacitor: {
            Plugins: {
                LyannStripeConnect: {
                    addListener: async () => ({ remove() {} }),
                    present: async (payload) => {
                        presented = payload;
                        return { closed: true };
                    },
                    provideClientSecret: async () => {}
                }
            }
        }
    };
    const opened = await presentNativeConnect('onboarding');
    assert.equal(opened, 'closed');
    assert.equal(presented.publishableKey, 'pk_test_native');
    assert.equal(presented.clientSecret, 'cs_test_once');
    assert.equal(calls.filter((path) => path.includes('account-session')).length, 1);
    assert.equal(calls.filter((path) => path.endsWith('/status')).length, 2);
    const plugin = window.Capacitor.Plugins.LyannStripeConnect;
    plugin.present = async () => { throw new Error('load'); };
    const failed = await presentNativeConnect('onboarding');
    assert.equal(failed, 'failed');
});

test('a finished Connect account closes the native screen and the success line is only for an active account', async () => {
    assert.deepEqual(connectReturnPlan('incomplete', 'incomplete'), { close: false, notice: '' });
    assert.deepEqual(connectReturnPlan('incomplete', 'pending'), { close: true, notice: 'pending' });
    assert.deepEqual(connectReturnPlan('incomplete', 'active'), { close: true, notice: 'active' });
    assert.deepEqual(connectReturnPlan('pending', 'pending'), { close: false, notice: '' });
    assert.equal(payoutReturnNotice('active'), 'Vous pouvez recevoir vos gains !');
    assert.equal(payoutReturnNotice('pending'), '');
    assert.equal(payoutReturnNotice('incomplete'), '');
    const elements = {
        payoutAccountState: { textContent: '' },
        payoutAccountTitle: { textContent: '' },
        payoutAccountAction: { hidden: false, textContent: '', disabled: false, dataset: {}, classList: { toggle() {} } },
        payoutAccountReady: { hidden: true }
    };
    const store = new Map();
    global.sessionStorage = {
        getItem(key) { return store.has(key) ? store.get(key) : null; },
        setItem(key, value) { store.set(key, value); },
        removeItem(key) { store.delete(key); }
    };
    global.document = {
        getElementById(id) { return elements[id] || null; },
        createElement() { return { hidden: true, className: '', innerHTML: '', querySelector() { return null; }, insertAdjacentElement() {} }; },
        addEventListener() {},
        readyState: 'complete',
        head: { appendChild() {} }
    };
    const originalNow = Date.now;
    Date.now = () => originalNow() + 60000;
    let statusReads = 0;
    let finished = 0;
    global.window = {
        LYANN_API_CLIENT: { supabase: { auth: { getSession: async () => ({ data: { session: { access_token: 'token', user: { id: 'user' } } } }) } } },
        lyannBackendFetch: async (path) => {
            if (String(path).includes('account-session')) {
                return { ok: true, status: 200, json: async () => ({ client_secret: 'cs_test_once', publishable_key: 'pk_test_native' }) };
            }
            statusReads += 1;
            const done = statusReads > 1;
            const body = {
                success: true,
                account_created: true,
                onboarding_completed: done,
                transfers_active: done,
                ready: done
            };
            return { ok: true, status: 200, json: async () => body };
        },
        Capacitor: {
            Plugins: {
                LyannStripeConnect: {
                    addListener: async () => ({ remove() {} }),
                    present: () => new Promise((resolve) => {
                        global.window.Capacitor.Plugins.LyannStripeConnect.finish = async () => {
                            finished += 1;
                            resolve({ closed: true });
                        };
                    }),
                    provideClientSecret: async () => {}
                }
            }
        }
    };
    const originalInterval = global.setInterval;
    const originalTimeout = global.setTimeout;
    global.setInterval = (fn) => {
        fn();
        return 1;
    };
    global.setTimeout = (fn, ms) => (ms >= 4000 ? 0 : originalTimeout(fn, ms));
    try {
        const outcome = await presentNativeConnect('onboarding');
        assert.equal(outcome, 'closed');
        assert.equal(finished, 1);
        assert.equal(elements.payoutAccountState.textContent, 'Vous pouvez recevoir vos gains !');
    } finally {
        Date.now = originalNow;
        global.setInterval = originalInterval;
        global.setTimeout = originalTimeout;
    }
});
