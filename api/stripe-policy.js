'use strict';

// Decisions for Stripe test mode. Never return or log key material.

const FEE_POLICY = require('../fee-policy');

function keyKind(value, testPrefix, livePrefix) {
    const key = String(value || '');
    if (!key) return 'missing';
    if (key.startsWith(livePrefix)) return 'live';
    if (key.startsWith(testPrefix)) return 'test';
    return 'invalid';
}

const PAYMENTS_COMING_SOON_MESSAGE = 'Les paiements sécurisés seront prochainement disponibles.';
const STRIPE_TEST_NOTICE = 'Mode test — Aucun argent réel';
const LIVE_BETA_SERVICE_CEILING_CENTS = 2000;
const STRIPE_TEST_BETA_USER = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Clés QA dédiées. Elles ne remplacent jamais STRIPE_SECRET_KEY quand celle-ci est une clé Live.
function dedicatedStripeTestEnv(env = process.env) {
    const secret = String(env && env.STRIPE_TEST_SECRET_KEY || '');
    const publishable = String(env && env.STRIPE_TEST_PUBLISHABLE_KEY || '');
    const webhook = String(env && env.STRIPE_TEST_WEBHOOK_SECRET || '');
    if (!secret.startsWith('sk_test_') || !publishable.startsWith('pk_test_') || !webhook || webhook.startsWith('whsec_live')) {
        return null;
    }
    return {
        ...env,
        STRIPE_SECRET_KEY: secret,
        STRIPE_PUBLISHABLE_KEY: publishable,
        STRIPE_WEBHOOK_SECRET: webhook,
        STRIPE_LIVE_ENABLED: 'false'
    };
}

function stripeKeysForRuntime(env = process.env) {
    // Une activation Live explicite utilise les clés principales. Elle ne retombe pas sur les clés Test.
    if (env && env.STRIPE_LIVE_ENABLED === 'true') return env;
    if (!publicPaymentsClosed(env)) return env;
    return dedicatedStripeTestEnv(env) || env;
}

function liveArmingComplete(env = process.env) {
    const source = env || {};
    return source.STRIPE_LIVE_ENABLED === 'true'
        && keyKind(source.STRIPE_SECRET_KEY, 'sk_test_', 'sk_live_') === 'live'
        && keyKind(source.STRIPE_PUBLISHABLE_KEY, 'pk_test_', 'pk_live_') === 'live'
        && Boolean(source.STRIPE_LIVE_WEBHOOK_SECRET)
        && Boolean(source.STRIPE_LIVE_CONNECT_WEBHOOK_SECRET);
}

function publicPaymentsClosed(env = process.env) {
    return String(env && env.LYANN_PUBLIC_PAYMENTS || '') === 'closed';
}

function normalizePaymentPath(value) {
    const raw = String(value || '').split('?')[0];
    if (!raw) return '';
    if (raw.startsWith('/api/v1')) return raw.slice(4);
    if (raw.startsWith('/api/') && !raw.startsWith('/api/v1')) return '/v1' + raw.slice(4);
    return raw;
}

function isStripeWebhookPath(path) {
    const normalized = normalizePaymentPath(path);
    return normalized === '/v1/payments/webhook'
        || normalized === '/v1/webhooks/stripe'
        || normalized === '/payments/webhook'
        || normalized === '/webhooks/stripe';
}

function isPublicPaymentPath(path) {
    const normalized = normalizePaymentPath(path);
    return normalized === '/v1/payments/config'
        || normalized === '/v1/payments/create-intent'
        || normalized === '/v1/payments/create-milestone-intent'
        || normalized === '/v1/payments/customer-session'
        || normalized === '/v1/payments/saved-cards'
        || normalized === '/v1/payments/refund-untransferred'
        || normalized === '/v1/payments/validate-and-transfer'
        || normalized === '/v1/milestones/release-payment'
        || normalized === '/v1/milestones/claim-transfer'
        || normalized.startsWith('/v1/payments/connect/')
        || normalized.startsWith('/v1/payments/post-transfer-refund')
        || isStripeWebhookPath(normalized);
}

// Liste fermée : identifiants utilisateur, séparés par des virgules ou des espaces.
// Un jeton illisible ferme toute la liste. Stripe Live n'est jamais une valeur acceptée.
function stripeTestBetaUserIds(env = process.env) {
    const raw = String(env && env.LYANN_STRIPE_TEST_BETA_USER_IDS || '').trim();
    if (!raw) return [];
    const tokens = raw.split(/[\s,]+/).filter(Boolean);
    if (!tokens.length || tokens.length > 64) return [];
    const ids = [];
    for (const token of tokens) {
        const id = token.toLowerCase();
        if (!STRIPE_TEST_BETA_USER.test(id)) return [];
        if (!ids.includes(id)) ids.push(id);
    }
    return ids;
}

function stripeLiveMaterialPresent(env = process.env) {
    const inspected = inspectStripeEnv(env);
    return String(env && env.STRIPE_LIVE_ENABLED || '') === 'true'
        || inspected.mode === 'live'
        || inspected.secretKind === 'live'
        || inspected.publishableKind === 'live';
}

// Fenêtre bêta : paiements publics fermés, clés de test complètes, secret de webhook, aucun matériau Live.
function stripeTestBetaReady(env = process.env) {
    if (!publicPaymentsClosed(env)) return { open: false, code: 'PUBLIC_PAYMENTS_NOT_CLOSED', allowlist: [] };
    if (String(env && env.STRIPE_LIVE_ENABLED || '') === 'true') {
        return { open: false, code: 'STRIPE_LIVE_FORBIDDEN', allowlist: [] };
    }
    const keys = stripeKeysForRuntime(env);
    if (keyKind(keys.STRIPE_SECRET_KEY, 'sk_test_', 'sk_live_') === 'live' || keyKind(keys.STRIPE_PUBLISHABLE_KEY, 'pk_test_', 'pk_live_') === 'live') {
        return { open: false, code: 'STRIPE_LIVE_FORBIDDEN', allowlist: [] };
    }
    const inspected = inspectStripeEnv(keys);
    if (inspected.mode !== 'test' || inspected.secretKind !== 'test' || inspected.publishableKind !== 'test' || !inspected.webhookPresent) {
        return { open: false, code: 'STRIPE_TEST_INCOMPLETE', allowlist: [] };
    }
    const allowlist = stripeTestBetaUserIds(env);
    if (stripeTestOpenToAll(env)) return { open: true, code: 'STRIPE_TEST_OPEN', allowlist };
    if (!allowlist.length) return { open: false, code: 'STRIPE_TEST_BETA_EMPTY', allowlist: [] };
    return { open: true, code: 'STRIPE_TEST_BETA', allowlist };
}

// Ouverture temporaire : tout compte connecté, sans liste. Stripe Live reste interdit.
function stripeTestOpenToAll(env = process.env) {
    return String(env && env.LYANN_STRIPE_TEST_OPEN || '') === 'all';
}

function stripeTestBetaAllowlist(env, allowlist) {
    if (Array.isArray(allowlist)) {
        return allowlist.map((id) => String(id || '').trim().toLowerCase()).filter((id) => STRIPE_TEST_BETA_USER.test(id));
    }
    return stripeTestBetaUserIds(env);
}

function userMayUseStripeTestBeta(env, userId, allowlist) {
    const ready = stripeTestBetaReady(env);
    if (!ready.open) return false;
    const id = String(userId || '').trim().toLowerCase();
    if (!STRIPE_TEST_BETA_USER.test(id)) return false;
    if (stripeTestOpenToAll(env)) return true;
    return stripeTestBetaAllowlist(env, allowlist).includes(id);
}

const DUTCH_SAINT_MARTIN_PLACES = Object.freeze([
    'philipsburg', 'simpson bay', 'cole bay', 'sint maarten', 'partie neerlandaise'
]);

function foldPlaceName(value) {
    return String(value || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
}

function saintMartinDutchSideBlocked(value) {
    const text = foldPlaceName(value);
    if (!text) return false;
    return DUTCH_SAINT_MARTIN_PLACES.some((name) => text.includes(name));
}

function stripeTestBetaPartiesAllowed(allowlist, requesterId, providerId, env = process.env) {
    const requester = String(requesterId || '').trim().toLowerCase();
    const provider = String(providerId || '').trim().toLowerCase();
    if (!STRIPE_TEST_BETA_USER.test(requester) || !STRIPE_TEST_BETA_USER.test(provider)) return false;
    if (requester === provider) return false;
    if (stripeTestOpenToAll(env)) return true;
    const ids = new Set(stripeTestBetaAllowlist({}, Array.isArray(allowlist) ? allowlist : []));
    return ids.has(requester) && ids.has(provider);
}

async function loadStripeTestBetaAllowlist(client) {
    if (!client || typeof client.from !== 'function') return null;
    try {
        const { data, error } = await client.from('lyann_stripe_test_beta').select('user_id');
        if (error || !Array.isArray(data)) return null;
        return data
            .map((row) => String(row && row.user_id || '').trim().toLowerCase())
            .filter((id) => STRIPE_TEST_BETA_USER.test(id));
    } catch (_) {
        return null;
    }
}

function stripeLiveBetaUserIds(env = process.env) {
    const raw = String(env && env.LYANN_STRIPE_LIVE_BETA_USER_IDS || '').trim();
    if (!raw) return [];
    const tokens = raw.split(/[\s,]+/).filter(Boolean);
    if (!tokens.length || tokens.length > 64) return [];
    const ids = [];
    for (const token of tokens) {
        const id = token.toLowerCase();
        if (!STRIPE_TEST_BETA_USER.test(id)) return [];
        if (!ids.includes(id)) ids.push(id);
    }
    return ids;
}

function stripeLiveBetaAllowlist(env, allowlist) {
    if (Array.isArray(allowlist)) {
        return allowlist.map((id) => String(id || '').trim().toLowerCase()).filter((id) => STRIPE_TEST_BETA_USER.test(id));
    }
    return stripeLiveBetaUserIds(env);
}

async function loadStripeLiveBetaAllowlist(client) {
    if (!client || typeof client.from !== 'function') return null;
    try {
        const { data, error } = await client.from('lyann_stripe_live_beta').select('user_id');
        if (error || !Array.isArray(data)) return null;
        return data
            .map((row) => String(row && row.user_id || '').trim().toLowerCase())
            .filter((id) => STRIPE_TEST_BETA_USER.test(id));
    } catch (_) {
        return null;
    }
}

function userMayUseStripeLiveBeta(env, userId, allowlist) {
    if (!liveArmingComplete(env) || !publicPaymentsClosed(env)) return false;
    const id = String(userId || '').trim().toLowerCase();
    if (!STRIPE_TEST_BETA_USER.test(id)) return false;
    return stripeLiveBetaAllowlist(env, allowlist).includes(id);
}

function stripeLiveBetaPartiesAllowed(allowlist, requesterId, providerId) {
    const requester = String(requesterId || '').trim().toLowerCase();
    const provider = String(providerId || '').trim().toLowerCase();
    if (!STRIPE_TEST_BETA_USER.test(requester) || !STRIPE_TEST_BETA_USER.test(provider)) return false;
    if (requester === provider) return false;
    const ids = new Set(stripeLiveBetaAllowlist({}, Array.isArray(allowlist) ? allowlist : []));
    return ids.has(requester) && ids.has(provider);
}

function liveBetaServiceWithinCeiling(serviceCents) {
    const cents = Number(serviceCents);
    return Number.isInteger(cents) && cents >= 1 && cents <= LIVE_BETA_SERVICE_CEILING_CENTS;
}

function liveBetaMoneyDecision(env, details = {}) {
    if (!liveArmingComplete(env)) return { ok: false, code: 'LIVE_NOT_ARMED' };
    if (!publicPaymentsClosed(env)) return { ok: false, code: 'PUBLIC_PAYMENTS_NOT_CLOSED' };
    if (!stripeLiveBetaPartiesAllowed(details.allowlist, details.requesterId, details.providerId)) {
        return { ok: false, code: 'LIVE_BETA_PARTIES' };
    }
    if (!liveBetaServiceWithinCeiling(details.serviceCents)) return { ok: false, code: 'LIVE_BETA_CEILING' };
    return { ok: true, code: 'STRIPE_LIVE_BETA', ceilingCents: LIVE_BETA_SERVICE_CEILING_CENTS };
}

function eventDestinationEndpoint(destination) {
    if (!destination || (destination.type && destination.type !== 'webhook_endpoint')) return null;
    const nested = destination.webhook_endpoint || {};
    const url = nested.url || destination.url || '';
    if (!url) return null;
    const events = destination.enabled_events || destination.events || [];
    return {
        url: String(url),
        status: destination.status || 'enabled',
        livemode: destination.livemode !== false,
        enabled_events: Array.isArray(events) ? events.map(String) : []
    };
}

function liveWebhookEndpointReport(endpoints) {
    const list = Array.isArray(endpoints) ? endpoints : [];
    const enabled = new Set();
    let liveEndpoints = 0;
    for (const endpoint of list) {
        if (!endpoint || endpoint.livemode !== true || endpoint.status !== 'enabled') continue;
        if (String(endpoint.url || '') !== LIVE_WEBHOOK_PLAN.endpoint) continue;
        liveEndpoints += 1;
        for (const name of endpoint.enabled_events || []) enabled.add(String(name));
    }
    const missingMoney = LIVE_WEBHOOK_PLAN.platformEvents.filter((name) => !enabled.has(name));
    const missingConnect = LIVE_WEBHOOK_PLAN.connectedAccountEvents.filter((name) => !enabled.has(name));
    return {
        ok: liveEndpoints > 0 && missingMoney.length === 0 && missingConnect.length === 0,
        liveEndpoints,
        missingMoney,
        missingConnect
    };
}

function publicPaymentAccess(env = process.env, details = {}) {
    if (liveArmingComplete(env)) {
        if (details.webhook === true) return { allow: true, code: 'LIVE_WEBHOOK' };
        if (publicPaymentsClosed(env)) {
            if (userMayUseStripeLiveBeta(env, details.userId, details.liveAllowlist)) {
                return { allow: true, code: 'STRIPE_LIVE_BETA' };
            }
            return { allow: false, status: 503, code: 'PAYMENTS_INTAKE_CLOSED', error: 'Les nouveaux paiements sont fermés. Aucun paiement n’a été créé.' };
        }
        return { allow: true, code: 'LIVE_PAYMENTS' };
    }
    if (!publicPaymentsClosed(env)) return { allow: true, code: 'PUBLIC_PAYMENTS_OPEN' };
    const keys = stripeKeysForRuntime(env);
    const secretKind = keyKind(keys.STRIPE_SECRET_KEY, 'sk_test_', 'sk_live_');
    const publishableKind = keyKind(keys.STRIPE_PUBLISHABLE_KEY, 'pk_test_', 'pk_live_');
    if (String(env && env.STRIPE_LIVE_ENABLED || '') === 'true' || secretKind === 'live' || publishableKind === 'live') {
        return { allow: false, status: 503, code: 'STRIPE_LIVE_DISABLED', error: 'Stripe Live est désactivé.' };
    }
    const ready = stripeTestBetaReady(env);
    if (!ready.open) {
        return { allow: false, status: 503, code: 'PAYMENTS_COMING_SOON', error: PAYMENTS_COMING_SOON_MESSAGE };
    }
    if (details.webhook === true) return { allow: true, code: 'STRIPE_TEST_BETA_WEBHOOK' };
    const allowlist = Array.isArray(details.allowlist) ? details.allowlist : undefined;
    if (!userMayUseStripeTestBeta(env, details.userId, allowlist)) {
        return { allow: false, status: 503, code: 'PAYMENTS_COMING_SOON', error: PAYMENTS_COMING_SOON_MESSAGE };
    }
    return { allow: true, code: 'STRIPE_TEST_BETA' };
}

function inspectStripeEnv(env = process.env) {
    const liveEnabled = env.STRIPE_LIVE_ENABLED === 'true';
    const secretKind = keyKind(env.STRIPE_SECRET_KEY, 'sk_test_', 'sk_live_');
    const publishableKind = keyKind(env.STRIPE_PUBLISHABLE_KEY, 'pk_test_', 'pk_live_');
    const webhookPresent = liveEnabled
        ? Boolean(env && env.STRIPE_LIVE_WEBHOOK_SECRET && env.STRIPE_LIVE_CONNECT_WEBHOOK_SECRET)
        : Boolean(env && env.STRIPE_WEBHOOK_SECRET);
    const livePresent = secretKind === 'live' || publishableKind === 'live';
    const livePair = secretKind === 'live' && publishableKind === 'live';
    const mismatched = secretKind !== 'missing' && publishableKind !== 'missing'
        && secretKind !== 'invalid' && publishableKind !== 'invalid'
        && secretKind !== publishableKind;
    const liveIncomplete = liveEnabled && !livePair;
    const liveWithoutWebhook = livePair && liveEnabled && !webhookPresent;
    const liveBlocked = (livePresent && !liveEnabled) || liveIncomplete || liveWithoutWebhook;
    const invalid = secretKind === 'invalid' || publishableKind === 'invalid' || mismatched || liveBlocked;

    let mode = 'missing';
    if (invalid) mode = 'invalid';
    else if (livePair && liveEnabled) mode = 'live';
    else if (secretKind === 'test' || publishableKind === 'test') mode = 'test';

    return {
        mode,
        liveEnabled,
        liveBlocked,
        secretKind,
        publishableKind,
        webhookPresent,
        allowsSecretUse: !liveBlocked && (secretKind === 'test' || (secretKind === 'live' && liveEnabled && webhookPresent)),
        allowsPublishableUse: !liveBlocked && (publishableKind === 'test' || (publishableKind === 'live' && liveEnabled && webhookPresent))
    };
}

const LIVE_WEBHOOK_PLAN = Object.freeze({
    endpoint: 'https://lyann.app/v1/payments/webhook',
    platformEvents: Object.freeze([
        'payment_intent.succeeded',
        'payment_intent.payment_failed',
        'payment_intent.processing',
        'payment_intent.requires_action',
        'charge.refunded',
        'charge.dispute.created',
        'charge.dispute.updated',
        'charge.dispute.closed',
        'transfer.reversed'
    ]),
    connectedAccountEvents: Object.freeze([
        'account.updated',
        'v2.core.account.updated',
        'v2.core.account[configuration.recipient].updated',
        'v2.core.account[configuration.recipient].capability_status_updated',
        'v2.core.account[requirements].updated',
        'payout.paid',
        'payout.failed',
        'v1.payout.paid',
        'v1.payout.failed'
    ]),
    separateEndpointRequired: false,
    separateSigningSecretForThinEvents: true,
    snapshotPayloadRequiredForMoney: true,
    connectListenerRequired: true
});

function liveActivationDecision(env = process.env, options = {}) {
    const inspected = inspectStripeEnv(env);
    const blockers = [];
    if (inspected.secretKind !== 'live') blockers.push('SECRET_NOT_LIVE');
    if (inspected.publishableKind !== 'live') blockers.push('PUBLISHABLE_NOT_LIVE');
    if (inspected.secretKind !== inspected.publishableKind) blockers.push('KEY_MODE_MISMATCH');
    if (!inspected.webhookPresent) blockers.push('WEBHOOK_SECRET_MISSING');
    if (env.STRIPE_LIVE_ENABLED !== 'true') blockers.push('LIVE_FLAG_OFF');
    if (options.connectTableReady !== true) blockers.push('CONNECT_MODE_TABLE_MISSING');
    if (options.webhookLivemode !== true) blockers.push('WEBHOOK_NOT_LIVE');
    return {
        ok: blockers.length === 0 && inspected.mode === 'live',
        blockers,
        mode: inspected.mode
    };
}

function stripeTransfersCapability(account) {
    return account?.configuration?.recipient?.capabilities?.stripe_balance?.stripe_transfers || null;
}

function connectStatus(account) {
    const created = Boolean(account && account.id);
    const capability = stripeTransfersCapability(account);
    const details = Array.isArray(capability?.status_details) ? capability.status_details : [];
    const pastDue = details.some((item) => item && item.code === 'requirements_past_due');
    const transfersActive = capability?.status === 'active';
    const onboardingCompleted = created
        && Boolean(capability)
        && capability.status !== 'unsupported'
        && !pastDue;
    return {
        account_created: created,
        onboarding_completed: onboardingCompleted,
        charges_enabled: false,
        payouts_enabled: false,
        transfers_active: transfersActive
    };
}

function connectPayoutReady(account) {
    const status = connectStatus(account);
    if (!status.account_created) return { ok: false, code: 'CONNECT_REQUIRED', status };
    if (!(status.onboarding_completed && status.transfers_active)) {
        return { ok: false, code: 'CONNECT_NOT_READY', status };
    }
    return { ok: true, code: 'READY', status };
}

function connectAccountIdForMode(profile, mode) {
    if (mode !== 'test' && mode !== 'live') return null;
    const rows = Array.isArray(profile && profile.connect_accounts) ? profile.connect_accounts : [];
    const match = rows.find((row) => row && row.stripe_mode === mode && row.stripe_account_id);
    if (match) {
        const id = String(match.stripe_account_id);
        if (mode === 'live' && testConnectAccountForbiddenForLive(profile, id)) return null;
        return id;
    }
    if (mode === 'test' && profile && profile.stripe_account_id && profile.stripe_account_mode !== 'live') {
        return String(profile.stripe_account_id);
    }
    if (mode === 'live' && profile && profile.stripe_account_mode === 'live' && profile.stripe_account_id) {
        const legacy = String(profile.stripe_account_id);
        if (testConnectAccountForbiddenForLive(profile, legacy)) return null;
        return legacy;
    }
    return null;
}

function testConnectAccountForbiddenForLive(profile, accountId) {
    const id = String(accountId || '');
    if (!id) return false;
    const rows = Array.isArray(profile && profile.connect_accounts) ? profile.connect_accounts : [];
    if (rows.some((row) => row && row.stripe_mode === 'test' && String(row.stripe_account_id || '') === id)) return true;
    if (rows.some((row) => row && row.stripe_mode === 'live' && String(row.stripe_account_id || '') === id)) return false;
    return Boolean(profile && String(profile.stripe_account_id || '') === id && profile.stripe_account_mode !== 'live');
}

function shouldCreateConnectAccount(profile, mode) {
    if (mode === 'test' || mode === 'live') return !connectAccountIdForMode(profile, mode);
    return !profile || !profile.stripe_account_id;
}

function connectAccountSavePlan(mode, tableReady) {
    if (mode === 'live' && tableReady !== true) {
        return { ok: false, writeLegacy: false, writeMapping: false, code: 'CONNECT_MODE_TABLE_REQUIRED' };
    }
    if (mode === 'live') return { ok: true, writeLegacy: false, writeMapping: true, code: 'LIVE_MAPPING' };
    if (mode === 'test') {
        return { ok: true, writeLegacy: true, writeMapping: tableReady === true, legacyOnlyIfNull: true, code: 'TEST_MAPPING' };
    }
    return { ok: false, writeLegacy: false, writeMapping: false, code: 'MODE_INVALID' };
}

function buildConnectAccountParams(email) {
    return {
        contact_email: email || undefined,
        dashboard: 'express',
        identity: { country: 'fr' },
        configuration: {
            recipient: {
                capabilities: {
                    stripe_balance: {
                        stripe_transfers: { requested: true }
                    }
                }
            }
        },
        defaults: {
            currency: 'eur',
            responsibilities: {
                fees_collector: 'application',
                losses_collector: 'application'
            }
        },
        include: ['configuration.recipient']
    };
}

function buildAccountLinkParams(accountId, returnUrl, refreshUrl) {
    return {
        account: accountId,
        use_case: {
            type: 'account_onboarding',
            account_onboarding: {
                return_url: returnUrl,
                refresh_url: refreshUrl
            }
        }
    };
}

function buildAccountUpdateLinkParams(accountId, returnUrl, refreshUrl) {
    return {
        account: accountId,
        use_case: {
            type: 'account_update',
            account_update: {
                return_url: returnUrl,
                refresh_url: refreshUrl
            }
        }
    };
}

const CONNECT_ACCOUNT_ID = /^acct_[A-Za-z0-9]+$/;
const PROFILE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PREFILL_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PREFILL_PHONE = /^\+[1-9]\d{7,14}$/;
const PREFILL_NAME = /^[\p{L}][\p{L} '\-]{0,79}$/u;

// La fiche membre ouvre une invitation de connexion. Tant que la page n’est pas
// lisible sans compte, son URL n’est pas un site public au sens de Stripe.
function lyanneurProfileIsPubliclyReachable() {
    return false;
}

function cleanPrefillName(value) {
    const text = String(value || '').trim().replace(/\s+/g, ' ');
    return PREFILL_NAME.test(text) ? text : '';
}

function lyanneurProfileUrlForStripe(userId, options) {
    if (!options || options.publiclyReachable !== true) return '';
    const id = String(userId || '').trim().toLowerCase();
    if (!PROFILE_UUID.test(id)) return '';
    const kind = String(options.accountType || '');
    if (kind === 'seed' || kind === 'system') return '';
    return 'https://lyann.app/index.html?action=member&id=' + id;
}

function cleanActivityText(value) {
    return String(value || '').replace(/\s+/g, ' ').trim();
}

function activityDescriptionFromServices(services) {
    const items = [];
    for (const row of Array.isArray(services) ? services : []) {
        const title = cleanActivityText(row && row.title);
        const description = cleanActivityText(row && row.description);
        if (title.length < 2 || /^\[QA\]/i.test(title)) continue;
        if (row && row.active === false) continue;
        items.push({ title, description });
    }
    if (!items.length) return '';
    const detailed = items.some((item) => item.description.length >= 40) || items.length >= 2;
    if (!detailed) return '';
    const parts = items.slice(0, 6).map((item) => {
        if (item.description.length >= 12 && item.description.toLowerCase() !== item.title.toLowerCase()) {
            return item.title + ' : ' + item.description.replace(/[. ]+$/, '') + '.';
        }
        return item.title;
    });
    let text = 'Prestations proposées sur LYANN : ' + parts.join(' ');
    text = text.replace(/\s+/g, ' ').trim();
    if (text.length > 1000) text = text.slice(0, 997).replace(/\s+\S*$/, '').trim() + '.';
    if (text.length < 60) return '';
    if (/pas de site|aucun site|sans site/i.test(text)) return '';
    return text;
}

function connectRequirementTexts(account) {
    const texts = [];
    const requirements = account && account.requirements;
    const entries = requirements && Array.isArray(requirements.entries) ? requirements.entries : [];
    for (const entry of entries) {
        if (entry && entry.description) texts.push(String(entry.description));
        else if (typeof entry === 'string') texts.push(entry);
    }
    for (const key of ['currently_due', 'past_due', 'eventually_due']) {
        const list = requirements && requirements[key];
        if (!Array.isArray(list)) continue;
        for (const item of list) {
            if (typeof item === 'string') texts.push(item);
            else if (item && item.description) texts.push(String(item.description));
        }
    }
    return texts;
}

function websiteRequirementStillDue(account) {
    return connectRequirementTexts(account).some((text) => {
        const value = String(text || '').toLowerCase();
        return value.includes('business_url')
            || value.includes('business_profile.url')
            || value.includes('profile.business_url')
            || value.includes('business_details.url');
    });
}

function connectPrefillPlan(account, profile, options) {
    const source = account && typeof account === 'object' ? account : {};
    const facts = profile && typeof profile === 'object' ? profile : {};
    const update = {};
    const identity = {};
    const existingType = String(source.identity && source.identity.entity_type || '');
    const wantsCompany = String(facts.professional_status || '').trim() === 'COMPANY';
    let entity = 'unchanged';
    if (!existingType) {
        entity = wantsCompany ? 'company' : 'individual';
        identity.entity_type = entity;
        if (!(source.identity && source.identity.country)) identity.country = 'fr';
    } else if (existingType === 'individual' || existingType === 'company') {
        entity = existingType;
    }
    const targetIndividual = existingType === 'individual' || (!existingType && !wantsCompany);
    if (targetIndividual) {
        const current = (source.identity && source.identity.individual) || {};
        const individual = {};
        const given = cleanPrefillName(facts.first_name);
        const surname = cleanPrefillName(facts.last_name);
        if (!current.given_name && !current.surname && given && surname) {
            individual.given_name = given;
            individual.surname = surname;
        }
        const email = String(facts.email || '').trim().toLowerCase();
        if (!current.email && PREFILL_EMAIL.test(email)) individual.email = email;
        const phone = String(facts.phone || '').trim().replace(/[\s.-]/g, '');
        if (!current.phone && PREFILL_PHONE.test(phone)) individual.phone = phone;
        if (Object.keys(individual).length) identity.individual = individual;
    }
    if (Object.keys(identity).length) update.identity = identity;
    const contact = String(facts.email || '').trim().toLowerCase();
    if (!source.contact_email && PREFILL_EMAIL.test(contact)) update.contact_email = contact;
    const url = lyanneurProfileUrlForStripe(facts.id, {
        publiclyReachable: options && options.publiclyReachable === true,
        accountType: facts.account_type
    });
    const currentProfile = (source.defaults && source.defaults.profile) || {};
    const currentUrl = currentProfile.business_url;
    const profilePatch = {};
    if (url && !currentUrl) profilePatch.business_url = url;
    const currentDescription = cleanActivityText(currentProfile.product_description);
    const description = currentDescription ? '' : activityDescriptionFromServices(options && options.services);
    if (description) profilePatch.product_description = description;
    if (Object.keys(profilePatch).length) update.defaults = { profile: profilePatch };
    if (!Object.keys(update).length) return { update: null, entity, profileUrl: false, activityDescription: false };
    update.include = ['identity', 'defaults'];
    return {
        update,
        entity,
        profileUrl: Boolean(profilePatch.business_url),
        activityDescription: Boolean(profilePatch.product_description)
    };
}

function accountSessionForOwner(ownerAccountId, requestedAccountId, intent) {
    const owner = String(ownerAccountId || '');
    if (!CONNECT_ACCOUNT_ID.test(owner)) return { ok: false, code: 'CONNECT_REQUIRED' };
    const requested = requestedAccountId == null || requestedAccountId === '' ? '' : String(requestedAccountId);
    if (requested && requested !== owner) return { ok: false, code: 'WRONG_CONNECT_ACCOUNT' };
    const update = intent === 'update';
    // Un compte Express laisse Stripe collecter les exigences. L'authentification
    // Stripe reste donc obligatoire : on n'envoie pas disable_stripe_user_authentication.
    return {
        ok: true,
        params: {
            account: owner,
            components: update
                ? { account_management: { enabled: true } }
                : { account_onboarding: { enabled: true } }
        }
    };
}

const CONNECT_ACCOUNT_EVENT_TYPES = new Set([
    'account.updated',
    'v2.core.account.updated',
    'v2.core.account[configuration.recipient].updated',
    'v2.core.account[configuration.recipient].capability_status_updated',
    'v2.core.account[requirements].updated'
]);

function connectAccountIdFromEvent(event) {
    const objectId = event && event.data && event.data.object && event.data.object.id;
    const relatedId = event && event.related_object && event.related_object.id;
    return objectId || relatedId || null;
}

function payoutDecisionFromEvent(event) {
    const type = event && event.type;
    const paid = type === 'payout.paid' || type === 'v1.payout.paid';
    const failed = type === 'payout.failed' || type === 'v1.payout.failed';
    if (!paid && !failed) return { ok: false, mutatePayment: false, mutateTransfer: false, code: 'NOT_A_PAYOUT' };
    const object = event && event.data && event.data.object;
    const related = event && event.related_object;
    const payoutId = (object && object.id) || (related && related.id) || null;
    if (!payoutId) return { ok: false, mutatePayment: false, mutateTransfer: false, code: 'PAYOUT_ID_MISSING' };
    const accountId = (event && event.account) || (object && object.account) || (event && event.context) || null;
    return {
        ok: true,
        mutatePayment: false,
        mutateTransfer: false,
        code: paid ? 'BANK_PAYOUT_PAID' : 'BANK_PAYOUT_FAILED',
        record: {
            stripe_payout_id: String(payoutId),
            stripe_mode: event.livemode ? 'live' : 'test',
            stripe_account_id: accountId ? String(accountId) : 'unscoped',
            status: paid ? 'paid' : 'failed',
            failure_code: object && object.failure_code ? String(object.failure_code).slice(0, 80) : null,
            amount_cents: object && Number.isFinite(Number(object.amount)) ? Number(object.amount) : null,
            currency: object && object.currency ? String(object.currency).slice(0, 8) : null
        }
    };
}

function providerCanBePaid(profile, account) {
    const kind = String(profile?.account_type || '');
    if (kind === 'seed' || kind === 'system') return { ok: false, code: 'PROVIDER_NOT_PAYABLE' };
    if (!profile?.stripe_account_id) return { ok: false, code: 'CONNECT_REQUIRED' };
    if (account && account.id && account.id !== profile.stripe_account_id) {
        return { ok: false, code: 'WRONG_CONNECT_ACCOUNT' };
    }
    return connectPayoutReady(account);
}

function canDeclareWorkDone(authUid, assignedHelperId) {
    return Boolean(authUid && assignedHelperId && String(authUid) === String(assignedHelperId));
}

function canValidateRelease(authUid, requesterId) {
    return Boolean(authUid && requesterId && String(authUid) === String(requesterId));
}

function canClaimTransfer(authUid, providerId) {
    return Boolean(authUid && providerId && String(authUid) === String(providerId));
}

function transferIdempotencyKey(milestoneId) {
    return 'tr_milestone_' + String(milestoneId || '');
}

function transferLockAcquireFrom() {
    return ['PENDING_VALIDATION', 'TRANSFER_FAILED'];
}

function transferLockAllows(payment) {
    if (!payment || payment.payment_status !== 'SUCCEEDED') return false;
    if (payment.stripe_transfer_id) return false;
    if (payment.stripe_refund_id) return false;
    const status = String(payment.transfer_status || '');
    if (status === 'TRANSFER_PROCESSING') return true;
    if (!payment.client_validated_at) return false;
    return transferLockAcquireFrom().includes(status);
}

function planTransferLock(transferStatus) {
    const status = String(transferStatus || '');
    if (status === 'PENDING_VALIDATION' || status === 'TRANSFER_FAILED') {
        return { action: 'acquire', revertTo: status };
    }
    if (status === 'TRANSFER_PROCESSING') {
        return { action: 'resume', revertTo: 'PENDING_VALIDATION' };
    }
    return { action: 'reject', code: 'INVALID_TRANSFER_STATUS' };
}

function stripeTransferFailureAction(recoveredTransfer) {
    if (recoveredTransfer && recoveredTransfer.id) {
        return { action: 'complete', transferId: recoveredTransfer.id };
    }
    return { action: 'fail', nextStatus: 'TRANSFER_FAILED' };
}

// Stripe forgets idempotency keys after 24 hours. Before any transfer, look for one already
// made for this milestone so a late retry can never pay the Lyanneur twice.
function existingMilestoneTransferDecision(transfers, milestoneId, amountCents, destination) {
    const mine = (transfers || []).filter((transfer) => transfer
        && transfer.metadata
        && String(transfer.metadata.milestone_id || '') === String(milestoneId || ''));
    if (!mine.length) return { action: 'create' };
    if (mine.length > 1) return { action: 'block', code: 'TRANSFER_TO_VERIFY' };
    const transfer = mine[0];
    const sameTarget = String(transfer.destination || '') === String(destination || '')
        && Number(transfer.amount) === Number(amountCents)
        && !transfer.reversed
        && !(Number(transfer.amount_reversed) > 0);
    if (!sameTarget) return { action: 'block', code: 'TRANSFER_TO_VERIFY' };
    return { action: 'complete', transferId: transfer.id };
}

// cancel_mission_secure only checks the AGREED status, and a paid mission stays AGREED.
// Work, validation and transfers stop on a cancelled mission; the secured funds wait for an operator.
function missionBlocksMoneyStep(mission) {
    const status = String((mission && mission.status) || '').toUpperCase();
    return !mission || status === 'CANCELLED' || status === 'CANCELED';
}

function disputeArrivedBeforeSettlement(payment) {
    return !!payment && ['CREATED', 'REQUIRES_ACTION', 'PROCESSING'].includes(String(payment.payment_status || '').toUpperCase());
}

function fundedChargeTransferDecision(charge, expectedCents) {
    if (!charge || charge.status !== 'succeeded' || charge.paid !== true) {
        return { ok: false, code: 'CHARGE_A_VERIFIER', error: 'Le paiement client n’a pas pu être vérifié chez Stripe. Aucun transfert n’a été créé.' };
    }
    if (charge.disputed === true) {
        return { ok: false, code: 'DISPUTED', error: 'Versement interdit pendant un litige.' };
    }
    if (Number(charge.amount_refunded || 0) > 0 || charge.refunded === true) {
        return { ok: false, code: 'REFUND_BLOCKS_TRANSFER', error: 'Remboursement en cours ou déjà effectué.' };
    }
    if (Number(charge.amount) !== Number(expectedCents)) {
        return { ok: false, code: 'AMOUNT_MISMATCH', error: 'Le montant encaissé ne correspond pas au paiement. Aucun transfert n’a été créé.' };
    }
    return { ok: true };
}

const MISSION_CANCELLED_BODY = Object.freeze({
    code: 'MISSION_ANNULEE',
    error: 'Cette mission est annulée. Les fonds déjà sécurisés restent bloqués chez LYANN et aucun versement n’est possible. Contactez l’Aide LYANN depuis le menu pour que l’équipe traite la situation.'
});

function alreadyTransferredPayment(milestone, payment) {
    const transferId = payment && payment.stripe_transfer_id;
    if (!transferId) return false;
    if (payment.transfer_status === 'TRANSFERRED') return true;
    return milestone && milestone.status === 'RELEASED';
}

function cancellationHoldsFunds(milestone) {
    const status = String(milestone && milestone.cancellation_status || '').toUpperCase();
    return status === 'REQUESTED' || status === 'ACCEPTED';
}

function releasePaymentDecision({ authUid, requesterId, milestone, payment }) {
    if (!canValidateRelease(authUid, requesterId)) {
        return { action: 'forbidden', http: 403, exposePayment: false, createTransfer: false };
    }
    if (!milestone) return { action: 'not_found', http: 404, exposePayment: false, createTransfer: false };
    if (!payment) return { action: 'not_found', http: 404, exposePayment: false, createTransfer: false };
    if (alreadyTransferredPayment(milestone, payment)) {
        return {
            action: 'already_transferred',
            http: 200,
            already_transferred: true,
            idempotent: true,
            status: 'RELEASED',
            transfer_id: payment.stripe_transfer_id,
            exposePayment: true,
            createTransfer: false
        };
    }
    if (milestone.status !== 'COMPLETED') {
        return {
            action: 'reject',
            http: 400,
            code: 'MILESTONE_NOT_COMPLETED',
            createTransfer: false,
            exposePayment: true
        };
    }
    if (cancellationHoldsFunds(milestone)) {
        return {
            action: 'reject',
            http: 409,
            code: 'CANCELLATION_PENDING',
            createTransfer: false,
            exposePayment: true
        };
    }
    if (isRefundReservation(payment.stripe_refund_id)) {
        return {
            action: 'reject',
            http: 409,
            code: 'REFUND_IN_PROGRESS',
            createTransfer: false,
            exposePayment: true
        };
    }
    if (payment.payment_status !== 'SUCCEEDED') {
        return {
            action: 'reject',
            http: 400,
            code: 'PAYMENT_NOT_SUCCEEDED',
            createTransfer: false,
            exposePayment: true
        };
    }
    return {
        action: 'release',
        http: 200,
        createTransfer: true,
        recordValidation: !payment.client_validated_at,
        exposePayment: true
    };
}

function classifyFinanceCircuit({ milestoneStatus, paymentStatus, transferStatus, clientValidatedAt, stripeTransferId }) {
    const validated = Boolean(clientValidatedAt);
    const hasTransfer = Boolean(stripeTransferId);
    if (paymentStatus === 'SUCCEEDED' && milestoneStatus === 'FUNDED' && transferStatus === 'PENDING_VALIDATION' && !validated && !hasTransfer) {
        return { ok: true, phase: 'FUNDED_HELD' };
    }
    if (paymentStatus === 'SUCCEEDED' && milestoneStatus === 'COMPLETED' && transferStatus === 'PENDING_VALIDATION' && !validated && !hasTransfer) {
        return { ok: true, phase: 'AWAITING_CLIENT' };
    }
    if (paymentStatus === 'SUCCEEDED' && milestoneStatus === 'COMPLETED' && transferStatus === 'TRANSFER_PROCESSING' && validated && !hasTransfer) {
        return { ok: true, phase: 'TRANSFER_IN_FLIGHT' };
    }
    if (paymentStatus === 'SUCCEEDED' && milestoneStatus === 'COMPLETED' && transferStatus === 'TRANSFER_FAILED' && validated && !hasTransfer) {
        return { ok: true, phase: 'TRANSFER_RETRYABLE' };
    }
    if (paymentStatus === 'SUCCEEDED' && milestoneStatus === 'RELEASED' && transferStatus === 'TRANSFERRED' && validated && hasTransfer) {
        return { ok: true, phase: 'RELEASED' };
    }
    return { ok: false, phase: 'INCONSISTENT' };
}

function admitStripeWebhookEvent(event, env = process.env) {
    const ref = envSupabaseRef(env);
    const liveEvent = Boolean(event && event.livemode);
    if (liveEvent && env.STRIPE_LIVE_ENABLED !== 'true') {
        return { ok: false, code: 'LIVE_EVENT_BLOCKED' };
    }
    if (!liveEvent && ref === PRODUCTION_REF) {
        return { ok: false, code: 'TEST_EVENT_ON_PRODUCTION' };
    }
    if (liveEvent && ref === STAGING_V2_REF) {
        return { ok: false, code: 'LIVE_EVENT_ON_STAGING' };
    }
    return { ok: true, code: 'ADMITTED' };
}

function testWebhookFanoutRisk(endpoint) {
    const url = String(endpoint && endpoint.url || '');
    let host = '';
    try { host = new URL(url).hostname; } catch (_) { host = ''; }
    const enabled = endpoint && endpoint.status === 'enabled';
    const testMode = !(endpoint && endpoint.livemode === true);
    const events = Array.isArray(endpoint && endpoint.enabled_events) ? endpoint.enabled_events : [];
    const hitsLyann = host === 'lyann.app' || host === 'www.lyann.app';
    const hasStar = events.includes('*');
    const mutatesIfVerified = hasStar || events.some((name) =>
        name === 'payment_intent.succeeded'
        || name === 'payment_intent.payment_failed'
        || name === 'payment_intent.processing'
    );
    const listensTransfer = hasStar || events.some((name) => String(name).startsWith('transfer.'));
    if (!enabled || !testMode || !hitsLyann) {
        return {
            writesProductionIfSignatureVerifies: false,
            listensTransfer,
            mutatesIfVerified: false,
            host
        };
    }
    return {
        writesProductionIfSignatureVerifies: true,
        listensTransfer,
        mutatesIfVerified,
        host
    };
}

function evaluateTransfer({ payment, milestone, providerAccountId, destinationAccountId }) {
    if (cancellationHoldsFunds(milestone)) {
        return { ok: false, code: 'CANCELLATION_PENDING' };
    }
    if (milestone?.status === 'DISPUTED' || payment?.payment_status === 'DISPUTED') {
        return { ok: false, code: 'DISPUTED' };
    }
    if (!payment || payment.payment_status !== 'SUCCEEDED') return { ok: false, code: 'NOT_FUNDED' };
    if (payment.stripe_refund_id) return { ok: false, code: 'REFUND_BLOCKS_TRANSFER' };
    if (payment.transfer_status === 'TRANSFERRED' || payment.stripe_transfer_id) {
        return { ok: false, code: 'ALREADY_TRANSFERRED', idempotent: true, transferId: payment.stripe_transfer_id || null };
    }
    if (!providerAccountId) return { ok: false, code: 'CONNECT_REQUIRED' };
    if (destinationAccountId !== providerAccountId) return { ok: false, code: 'WRONG_CONNECT_ACCOUNT' };
    return {
        ok: true,
        code: 'READY',
        sourceTransaction: stripeChargeId(payment.stripe_charge_id)
    };
}

function refundReservationId(paymentId) {
    return 'pending_re_' + String(paymentId || '');
}

function isRefundReservation(refundId) {
    const id = String(refundId || '');
    return id.startsWith('pending_re_') && !id.startsWith('pending_re_after_');
}

function refundIdempotencyKey(paymentId) {
    return 're_payment_' + String(paymentId || '');
}

function refundAmountFromPayment(payment) {
    return Number(payment && payment.customer_total_cents);
}

function customerFeeRefundPolicy(env = process.env) {
    const raw = String((env && env.LYANN_CUSTOMER_FEE_REFUND) || '').trim().toLowerCase();
    if (!raw) return { ok: false, code: 'FEE_POLICY_UNDECIDED', includeCustomerFee: null };
    if (raw === 'refund') return { ok: true, code: 'FEE_REFUNDED', includeCustomerFee: true };
    if (raw === 'retain') return { ok: true, code: 'FEE_RETAINED', includeCustomerFee: false };
    return { ok: false, code: 'FEE_POLICY_INVALID', includeCustomerFee: null };
}

function wholeCents(value) {
    if (!Number.isFinite(value) || !Number.isInteger(value) || value < 0) return null;
    return value;
}

function optionARefundBreakdown(payment) {
    const service = wholeCents(Number(payment && payment.service_amount_cents));
    const fee = wholeCents(Number(payment && payment.customer_fee_cents));
    const total = wholeCents(Number(payment && payment.customer_total_cents));
    const refundedTotal = wholeCents(Number(payment && payment.amount_refunded_cents) || 0);
    const refundedFee = wholeCents(Number(payment && payment.customer_fee_refunded_cents) || 0);
    const consistent = service != null && fee != null && total != null && refundedTotal != null && refundedFee != null
        && total === service + fee
        && refundedFee <= fee
        && refundedTotal >= refundedFee
        && refundedTotal <= total;
    const refundedService = consistent ? refundedTotal - refundedFee : null;
    return {
        service_cents: service,
        customer_fee_cents: fee,
        customer_total_cents: total,
        refunded_total_cents: refundedTotal,
        refunded_fee_cents: refundedFee,
        refunded_service_cents: refundedService,
        remaining_service_cents: consistent ? service - refundedService : null,
        remaining_total_cents: consistent ? total - refundedTotal : null,
        consistent
    };
}

function optionARefundAmountCents(payment, env = process.env) {
    const policy = customerFeeRefundPolicy(env);
    const breakdown = optionARefundBreakdown(payment);
    if (!policy.ok) {
        return { ok: false, code: policy.code, amount_cents: null, breakdown, policy };
    }
    if (!breakdown.consistent) {
        return { ok: false, code: 'AMOUNT_UNAVAILABLE', amount_cents: null, breakdown, policy };
    }
    const wanted = policy.includeCustomerFee ? breakdown.remaining_total_cents : breakdown.remaining_service_cents;
    if (wanted == null || wanted < 0) {
        return { ok: false, code: 'AMOUNT_UNAVAILABLE', amount_cents: null, breakdown, policy };
    }
    if (wanted === 0) {
        return { ok: false, code: 'ALREADY_REFUNDED', amount_cents: 0, breakdown, policy };
    }
    if (wanted > breakdown.remaining_total_cents) {
        return { ok: false, code: 'AMOUNT_EXCEEDS_REFUNDABLE', amount_cents: null, breakdown, policy };
    }
    return {
        ok: true,
        code: policy.code,
        amount_cents: wanted,
        breakdown,
        policy
    };
}

// Split a Stripe refund using only the amounts frozen on that payment.
// The service is refunded first. Any surplus, up to the frozen customer fee, is the fee Stripe actually returned.
function preTransferRefundLedger(payment, amountCents) {
    const service = wholeCents(Number(payment && payment.service_amount_cents));
    const fee = wholeCents(Number(payment && payment.customer_fee_cents));
    const total = wholeCents(Number(payment && payment.customer_total_cents));
    const amount = wholeCents(Number(amountCents));
    if (service == null || fee == null || total == null || amount == null || total !== service + fee || amount > total) {
        return { ok: false, code: 'AMOUNT_UNAVAILABLE' };
    }
    const customer_fee_refunded_cents = Math.min(fee, Math.max(0, amount - service));
    return {
        ok: true,
        amount_refunded_cents: amount,
        customer_fee_refunded_cents,
        service_refunded_cents: amount - customer_fee_refunded_cents
    };
}

// Le webhook charge.refunded ne connaît pas la répartition amiable. Il peut poser le remboursement
// et la ventilation demandeur, jamais les contrepassations Lyanneur. S'il arrive après l'enregistreur,
// il ne les écrase pas.
function chargeRefundedPersistPatch(payment, synced, options) {
    const coveredBySettlement = !!(options && options.coveredBySettlement);
    if (!payment || !synced || synced.apply !== true || synced.persist === false) return null;
    const patch = {
        payment_status: synced.payment_status,
        stripe_refund_id: synced.stripe_refund_id
    };
    if (synced.amount_refunded_cents != null) patch.amount_refunded_cents = synced.amount_refunded_cents;
    const feeReversed = Number(payment.provider_fee_reversed_cents || 0);
    const netReversed = Number(payment.provider_net_reversed_cents || 0);
    const reversalsRecorded = feeReversed > 0 || netReversed > 0;
    if (!coveredBySettlement && !payment.stripe_transfer_id && synced.amount_refunded_cents != null && !reversalsRecorded) {
        const ledger = preTransferRefundLedger(payment, synced.amount_refunded_cents);
        if (ledger.ok) {
            patch.customer_fee_refunded_cents = ledger.customer_fee_refunded_cents;
            patch.service_refunded_cents = ledger.service_refunded_cents;
        }
    }
    return patch;
}

function planRefundLock(payment, milestone) {
    if (!payment) return { action: 'reject', code: 'PAYMENT_NOT_FOUND', createRefund: false };
    const realRefund = payment.stripe_refund_id && !isRefundReservation(payment.stripe_refund_id);
    if (payment.payment_status === 'REFUNDED' || realRefund) {
        return {
            action: 'already',
            code: 'ALREADY_REFUNDED',
            idempotent: true,
            refundId: realRefund ? payment.stripe_refund_id : null,
            createRefund: false
        };
    }
    if (milestone?.status === 'DISPUTED' || payment.payment_status === 'DISPUTED') {
        return { action: 'reject', code: 'DISPUTED', createRefund: false };
    }
    if (payment.payment_status !== 'SUCCEEDED') {
        return { action: 'reject', code: 'NOT_FUNDED', createRefund: false };
    }
    if (payment.transfer_status === 'TRANSFERRED' || payment.stripe_transfer_id) {
        return { action: 'reject', code: 'ALREADY_TRANSFERRED', createRefund: false };
    }
    if (payment.stripe_reversal_id && !isReversalReservation(payment.stripe_reversal_id)) {
        return { action: 'reject', code: 'REVERSAL_PRESENT', createRefund: false };
    }
    if (isRefundReservation(payment.stripe_refund_id)) {
        return { action: 'resume', code: 'RESUME', createRefund: false, reservation: payment.stripe_refund_id };
    }
    if (payment.transfer_status === 'TRANSFER_PROCESSING' || payment.client_validated_at) {
        return { action: 'reject', code: 'TRANSFER_IN_PROGRESS', createRefund: false };
    }
    if (payment.transfer_status !== 'PENDING_VALIDATION') {
        return { action: 'reject', code: 'INVALID_TRANSFER_STATUS', createRefund: false };
    }
    return { action: 'acquire', code: 'READY', createRefund: true, reservation: refundReservationId(payment.id) };
}

function evaluateRefund(payment, milestone) {
    const lock = planRefundLock(payment, milestone);
    if (lock.action === 'already') {
        return { ok: false, code: 'ALREADY_REFUNDED', idempotent: true, refundId: lock.refundId || null };
    }
    if (lock.action === 'resume') return { ok: true, code: 'RESUME', resume: true };
    if (lock.action === 'acquire') return { ok: true, code: 'READY' };
    return { ok: false, code: lock.code };
}

function preTransferRefundExecutionEnabled() {
    return false;
}

function preTransferRefundClientOverride(body, extra) {
    const headers = (extra && extra.headers) || {};
    const query = (extra && extra.query) || {};
    const merged = Object.assign({}, query, body || {});
    if (headers['x-enable-execution'] === 'true' || headers['x-force-refund'] === 'true') {
        return { ok: false, code: 'CLIENT_CANNOT_ENABLE_EXECUTION' };
    }
    if (merged.enable_execution === true || merged.force === true || merged.mode != null || merged.grant === true) {
        return { ok: false, code: 'CLIENT_CANNOT_ENABLE_EXECUTION' };
    }
    if (merged.amount != null || merged.amount_cents != null || merged.requested_cents != null) {
        return { ok: false, code: 'CLIENT_AMOUNT_FORBIDDEN' };
    }
    if (merged.payment_intent || merged.payment_intent_id || merged.stripe_payment_intent_id) {
        return { ok: false, code: 'CLIENT_PI_FORBIDDEN' };
    }
    return { ok: true };
}

function classifyPreTransferRefundBusiness({ payment, milestone, mission, providerConsented }) {
    const lock = planRefundLock(payment, milestone);
    if (lock.action === 'already') {
        return { auto: false, decision: 'IDEMPOTENT', code: 'ALREADY_REFUNDED' };
    }
    if (lock.action === 'reject') {
        return { auto: false, decision: 'REFUSE', code: lock.code };
    }
    if (mission && (mission.status === 'CANCELLED' || mission.status === 'DISPUTED')) {
        return { auto: false, decision: 'NEEDS_ADMIN', code: 'BUSINESS_POLICY_REQUIRED' };
    }
    const status = milestone && milestone.status;
    if (status === 'IN_PROGRESS') {
        if (providerConsented === true) {
            return { auto: true, decision: 'AUTO_ELIGIBLE', code: 'AUTO_ELIGIBLE' };
        }
        return { auto: false, decision: 'NEEDS_PROVIDER_OR_ADMIN', code: 'BUSINESS_POLICY_REQUIRED' };
    }
    if (status === 'COMPLETED') {
        return { auto: false, decision: 'NEEDS_ADMIN', code: 'BUSINESS_POLICY_REQUIRED' };
    }
    // Avant démarrage, le remboursement intégral suit le même accord que la prestation commencée.
    if (status === 'FUNDED') {
        if (providerConsented === true) {
            return { auto: true, decision: 'AUTO_ELIGIBLE', code: 'AUTO_ELIGIBLE' };
        }
        return { auto: false, decision: 'NEEDS_PROVIDER_OR_ADMIN', code: 'BUSINESS_POLICY_REQUIRED' };
    }
    if (status === 'PENDING') {
        return { auto: true, decision: 'AUTO_ELIGIBLE', code: 'AUTO_ELIGIBLE' };
    }
    return { auto: false, decision: 'NEEDS_ADMIN', code: 'BUSINESS_POLICY_REQUIRED' };
}

function preparePreTransferRefund({
    authUid,
    requesterId,
    payment,
    milestone,
    mission,
    body,
    headers,
    query,
    livemode,
    env = process.env,
    listedRefunds,
    grantActive,
    grantEvaluation,
    providerConsented,
    liveBetaControlled
}) {
    const override = preTransferRefundClientOverride(body, { headers, query });
    if (!override.ok) {
        return { http: 400, execute: false, createRefund: false, persist: false, code: override.code };
    }
    const refundGate = liveRefundDecision(env, livemode, { liveBeta: liveBetaControlled === true });
    if (!refundGate.ok) {
        return { http: 409, execute: false, createRefund: false, persist: false, code: refundGate.code };
    }
    if (!authUid) {
        return { http: 401, execute: false, createRefund: false, persist: false, code: 'AUTH_REQUIRED' };
    }
    const access = refundAccessDecision({ authUid, requesterId, payment, milestone });
    if (access.action === 'forbidden') {
        return { http: 403, execute: false, createRefund: false, persist: false, code: 'FORBIDDEN' };
    }
    if (access.action === 'already_refunded') {
        return {
            http: 200,
            execute: false,
            createRefund: false,
            persist: false,
            idempotent: true,
            code: 'ALREADY_REFUNDED',
            refund_id: access.refund_id
        };
    }
    if (access.action === 'reject') {
        return { http: 409, execute: false, createRefund: false, persist: false, code: access.code };
    }
    if (access.action === 'acquire') {
        const business = classifyPreTransferRefundBusiness({ payment, milestone, mission, providerConsented });
        if (business.auto !== true) {
            return { http: 409, execute: false, createRefund: false, persist: false, code: business.code };
        }
    }
    if (!payment || !payment.stripe_payment_intent_id) {
        return { http: 409, execute: false, createRefund: false, persist: false, code: 'PAYMENT_INTENT_MISSING' };
    }
    const amount_cents = refundAmountFromPayment(payment);
    if (!Number.isFinite(amount_cents) || amount_cents <= 0) {
        return { http: 409, execute: false, createRefund: false, persist: false, code: 'AMOUNT_UNAVAILABLE' };
    }
    const listed = (listedRefunds || []).filter((row) => row && row.id && !isRefundReservation(row.id));
    if (listed.length) {
        return {
            http: 200,
            execute: false,
            createRefund: false,
            persist: true,
            reconcile: true,
            code: 'RECONCILE_EXISTING_REFUND',
            refund_id: listed[0].id,
            amount_cents
        };
    }
    if (preTransferRefundExecutionEnabled() === true) {
        return {
            http: 200,
            execute: true,
            createRefund: access.action === 'acquire' || access.action === 'resume',
            persist: true,
            code: 'READY',
            action: access.action,
            amount_cents,
            payment_intent: payment.stripe_payment_intent_id,
            idempotency_key: refundIdempotencyKey(payment.id)
        };
    }
    if (grantActive === true) {
        const ev = grantEvaluation || { ok: false, code: 'GRANT_INACTIVE' };
        if (!ev.ok || ev.write !== true) {
            return { http: 409, execute: false, createRefund: false, persist: false, code: ev.code || 'GRANT_INACTIVE' };
        }
        return {
            http: 200,
            execute: true,
            createRefund: access.action === 'acquire' || access.action === 'resume',
            persist: true,
            code: 'READY',
            action: access.action,
            amount_cents,
            payment_intent: payment.stripe_payment_intent_id,
            idempotency_key: refundIdempotencyKey(payment.id)
        };
    }
    const testAuto = String((env && env.STRIPE_TEST_AUTO_REFUND) || '') === 'true' && livemode !== true;
    if (testAuto) {
        const feePolicy = customerFeeRefundPolicy(env);
        if (!feePolicy.ok) {
            return {
                http: 409,
                execute: false,
                createRefund: false,
                persist: false,
                code: feePolicy.code,
                amount_cents,
                payment_intent: payment.stripe_payment_intent_id,
                breakdown: optionARefundBreakdown(payment)
            };
        }
        const priced = optionARefundAmountCents(payment, env);
        if (!priced.ok) {
            return {
                http: 409,
                execute: false,
                createRefund: false,
                persist: false,
                code: priced.code,
                amount_cents,
                payment_intent: payment.stripe_payment_intent_id,
                breakdown: priced.breakdown
            };
        }
        const business = classifyPreTransferRefundBusiness({ payment, milestone, mission, providerConsented });
        if (business.auto === true) {
            return {
                http: 200,
                execute: true,
                createRefund: access.action === 'acquire' || access.action === 'resume',
                persist: true,
                code: 'READY',
                action: access.action,
                amount_cents: priced.amount_cents,
                payment_intent: payment.stripe_payment_intent_id,
                idempotency_key: refundIdempotencyKey(payment.id),
                breakdown: priced.breakdown,
                fee_policy: priced.policy.code
            };
        }
    }
    if (liveBetaControlled === true && refundGate.code === 'LIVE_BETA_REFUND') {
        return {
            http: 200,
            execute: true,
            createRefund: access.action === 'acquire' || access.action === 'resume',
            persist: true,
            code: 'LIVE_BETA_REFUND',
            action: access.action,
            amount_cents,
            payment_intent: payment.stripe_payment_intent_id,
            idempotency_key: refundIdempotencyKey(payment.id)
        };
    }
    return {
        http: 409,
        execute: false,
        createRefund: false,
        persist: false,
        code: 'EXECUTION_DISABLED',
        amount_cents,
        payment_intent: payment.stripe_payment_intent_id,
        idempotency_key: refundIdempotencyKey(payment.id)
    };
}

function admitPreTransferRefundDispatch(prepared, stripeRead) {
    if (!prepared || prepared.execute !== true) {
        return { ok: false, createRefund: false, lock_kept: Boolean(prepared && prepared.action === 'resume'), code: (prepared && prepared.code) || 'EXECUTION_DISABLED' };
    }
    if (stripeRead && (stripeRead.timeout === true || stripeRead.uncertain === true || stripeRead.incomplete === true)) {
        return { ok: false, createRefund: false, lock_kept: true, retryBlind: false, code: 'STRIPE_READ_UNCERTAIN' };
    }
    if (stripeRead && stripeRead.found === true && stripeRead.id) {
        return { ok: false, createRefund: false, lock_kept: true, reconcile: true, refund_id: stripeRead.id, code: 'RECONCILED_EXISTING' };
    }
    return { ok: true, createRefund: true, code: 'ADMITTED' };
}

function applyAccountUpdated({ account, payments }) {
    const ready = Boolean(account && connectPayoutReady(account).ok);
    const rows = Array.isArray(payments) ? payments : [];
    const observed = [];
    for (const payment of rows) {
        if (!payment) continue;
        if (payment.transfer_status === 'TRANSFERRED' && payment.stripe_transfer_id) continue;
        if (payment.payment_status === 'DISPUTED' || payment.payment_status === 'REFUNDED') continue;
        if (payment.stripe_refund_id || isRefundReservation(payment.stripe_refund_id)) continue;
        if (payment.transfer_status === 'TRANSFER_FAILED' && !payment.stripe_transfer_id) {
            observed.push(payment.milestone_id || payment.id);
        }
    }
    return {
        announcePayoutReady: ready,
        createTransfer: false,
        retryTransfer: false,
        createRefund: false,
        preserve_transferred: true,
        observed_transfer_failed: observed,
        code: ready ? 'ACCOUNT_READY_NO_TRANSFER' : 'ACCOUNT_NOT_READY'
    };
}

function refundAccessDecision({ authUid, requesterId, payment, milestone }) {
    if (!canValidateRelease(authUid, requesterId)) {
        return { action: 'forbidden', http: 403, createRefund: false, exposePayment: false };
    }
    const lock = planRefundLock(payment, milestone);
    if (lock.action === 'already') {
        return {
            action: 'already_refunded',
            http: 200,
            createRefund: false,
            idempotent: true,
            refund_id: lock.refundId
        };
    }
    if (lock.action === 'reject') {
        return { action: 'reject', http: 409, code: lock.code, createRefund: false };
    }
    return { action: lock.action, http: 200, createRefund: lock.action === 'acquire' || lock.action === 'resume', reservation: lock.reservation };
}

function stripeRefundFailureAction(recoveredRefund) {
    return reconcileRefundAfterFailure({ recoveredRefund });
}

function reconcileRefundAfterFailure({ recoveredRefund, listedRefunds, listRetrieved }) {
    if (recoveredRefund && recoveredRefund.id && !isRefundReservation(recoveredRefund.id)) {
        return { action: 'complete', refundId: recoveredRefund.id, releaseReservation: false };
    }
    const listed = (listedRefunds || []).filter((row) => row && row.id && !isRefundReservation(row.id));
    if (listed.length) {
        return { action: 'complete', refundId: listed[0].id, releaseReservation: false };
    }
    return {
        action: 'keep',
        releaseReservation: false,
        code: listRetrieved === true ? 'NO_REFUND_ON_STRIPE_KEEP_LOCK' : 'STRIPE_UNCERTAIN_KEEP_LOCK'
    };
}

function refundReservePredicates() {
    return {
        payment_status: 'SUCCEEDED',
        transfer_status: 'PENDING_VALIDATION',
        stripe_transfer_id: null,
        client_validated_at: null,
        stripe_refund_id: null
    };
}

function transferAcquirePredicates() {
    return {
        payment_status: 'SUCCEEDED',
        transfer_status_in: ['PENDING_VALIDATION', 'TRANSFER_FAILED'],
        stripe_transfer_id: null,
        stripe_refund_id: null,
        client_validated_at_required: true
    };
}

function financeLockPredicatesExclusive(refundPred, transferPred) {
    const refundNeedsNullValidation = refundPred.client_validated_at === null;
    const transferNeedsValidation = transferPred.client_validated_at_required === true;
    const refundNeedsNullRefundId = refundPred.stripe_refund_id === null;
    const transferNeedsNullRefundId = transferPred.stripe_refund_id === null;
    return Boolean(
        refundNeedsNullValidation
        && transferNeedsValidation
        && refundNeedsNullRefundId
        && transferNeedsNullRefundId
    );
}

function refundTransferExclusion(payment, milestone) {
    const refund = planRefundLock(payment, milestone);
    const transfer = planTransferLock(payment && payment.transfer_status);
    const transferMayMove = transferLockAllows(payment) && (transfer.action === 'acquire' || transfer.action === 'resume');
    const refundMayMove = refund.action === 'acquire' || refund.action === 'resume';
    return {
        exclusive: !(transferMayMove && refundMayMove),
        refundMayMove,
        transferMayMove
    };
}

const POST_TRANSFER_REVERSAL_STATUSES = Object.freeze([
    'REVERSAL_PENDING',
    'REVERSAL_PROCESSING',
    'REVERSED',
    'PARTIALLY_REVERSED',
    'REVERSAL_FAILED'
]);

const POST_TRANSFER_REFUND_STATUSES = Object.freeze([
    'REFUND_PENDING',
    'REFUND_PROCESSING',
    'PARTIALLY_REFUNDED',
    'REFUNDED'
]);

const POST_TRANSFER_REQUEST_STATUSES = Object.freeze([
    'OPEN',
    'PROVIDER_REPLIED',
    'ADMIN_APPROVED',
    'ADMIN_REJECTED',
    'CANCELLED'
]);

function postTransferFinancialExecutionEnabled() {
    return false;
}

function toNonNegativeCents(value) {
    if (value == null || value === '') return 0n;
    try {
        const n = typeof value === 'bigint' ? value : BigInt(String(value).split('.')[0]);
        return n < 0n ? 0n : n;
    } catch (_) {
        return 0n;
    }
}

function parseRequestedCents(value) {
    if (value == null || value === '') return { ok: false, code: 'INVALID_CENTS' };
    if (typeof value === 'number' && (!Number.isFinite(value) || !Number.isInteger(value))) {
        return { ok: false, code: 'INVALID_CENTS' };
    }
    try {
        const n = typeof value === 'bigint' ? value : BigInt(String(value));
        if (n < 0n) return { ok: false, code: 'NEGATIVE_CENTS' };
        return { ok: true, cents: n };
    } catch (_) {
        return { ok: false, code: 'INVALID_CENTS' };
    }
}

function persistedRefundLedger(payment) {
    return {
        customer_total_cents: toNonNegativeCents(payment && payment.customer_total_cents),
        service_amount_cents: toNonNegativeCents(payment && payment.service_amount_cents),
        customer_fee_cents: toNonNegativeCents(payment && payment.customer_fee_cents),
        provider_fee_cents: toNonNegativeCents(payment && payment.provider_fee_cents),
        provider_net_cents: toNonNegativeCents(payment && payment.provider_net_cents),
        amount_refunded_cents: toNonNegativeCents(payment && payment.amount_refunded_cents),
        customer_fee_refunded_cents: toNonNegativeCents(payment && payment.customer_fee_refunded_cents),
        service_refunded_cents: toNonNegativeCents(payment && payment.service_refunded_cents),
        provider_fee_reversed_cents: toNonNegativeCents(payment && payment.provider_fee_reversed_cents),
        provider_net_reversed_cents: toNonNegativeCents(payment && payment.provider_net_reversed_cents)
    };
}

function refundableCustomerCents(payment) {
    const ledger = persistedRefundLedger(payment);
    const left = ledger.customer_total_cents - ledger.amount_refunded_cents;
    return left > 0n ? left : 0n;
}

function recoverableProviderNetCents(payment) {
    const ledger = persistedRefundLedger(payment);
    const left = ledger.provider_net_cents - ledger.provider_net_reversed_cents;
    return left > 0n ? left : 0n;
}

function sumPaymentAdjustments(rows) {
    let refund = 0n;
    let service = 0n;
    let customerFee = 0n;
    let providerFee = 0n;
    let providerNet = 0n;
    const refundIds = [];
    const reversalIds = [];
    for (const row of rows || []) {
        refund += toNonNegativeCents(row && row.refund_amount_cents);
        service += toNonNegativeCents(row && row.adjusted_service_amount_cents);
        customerFee += toNonNegativeCents(row && row.adjusted_customer_fee_cents);
        providerFee += toNonNegativeCents(row && row.adjusted_provider_fee_cents);
        providerNet += toNonNegativeCents(row && row.adjusted_provider_net_cents);
        const refundId = row && row.stripe_refund_id;
        const reversalId = row && row.stripe_reversal_id;
        if (isConfirmedRefundId(refundId) && !refundIds.includes(refundId)) refundIds.push(refundId);
        if (isConfirmedReversalId(reversalId) && !reversalIds.includes(reversalId)) reversalIds.push(reversalId);
    }
    return {
        refund_amount_cents: Number(refund),
        adjusted_service_amount_cents: Number(service),
        adjusted_customer_fee_cents: Number(customerFee),
        adjusted_provider_fee_cents: Number(providerFee),
        adjusted_provider_net_cents: Number(providerNet),
        stripe_refund_ids: refundIds,
        stripe_reversal_ids: reversalIds
    };
}

function trustedRequestedCents(body, payment) {
    const remaining = refundableCustomerCents(payment);
    if (!body || body.requested_cents == null) return Number(remaining);
    const parsed = parseRequestedCents(body.requested_cents);
    if (!parsed.ok) return null;
    return Number(parsed.cents);
}

function preparePostTransferRefundBreakdown(payment, requestedCents) {
    const parsed = parseRequestedCents(requestedCents);
    if (!parsed.ok) return { ok: false, code: parsed.code };
    if (parsed.cents <= 0n) return { ok: false, code: 'AMOUNT_NOT_POSITIVE' };
    if (!payment) return { ok: false, code: 'PAYMENT_NOT_FOUND' };
    const ledger = persistedRefundLedger(payment);
    if (ledger.customer_total_cents <= 0n || ledger.service_amount_cents <= 0n) {
        return { ok: false, code: 'MISSING_PERSISTED_AMOUNTS' };
    }
    const refundable = ledger.customer_total_cents - ledger.amount_refunded_cents;
    if (refundable < 0n) return { ok: false, code: 'LEDGER_INCONSISTENT' };
    if (parsed.cents > refundable) return { ok: false, code: 'EXCEEDS_REFUNDABLE' };
    const isFinal = (ledger.amount_refunded_cents + parsed.cents) === ledger.customer_total_cents;
    let refunded_customer_fee_cents;
    let refunded_service_cents;
    let reversed_provider_fee_cents;
    let reversed_provider_net_cents;
    if (isFinal) {
        refunded_customer_fee_cents = ledger.customer_fee_cents - ledger.customer_fee_refunded_cents;
        refunded_service_cents = ledger.service_amount_cents - ledger.service_refunded_cents;
        reversed_provider_fee_cents = ledger.provider_fee_cents - ledger.provider_fee_reversed_cents;
        reversed_provider_net_cents = ledger.provider_net_cents - ledger.provider_net_reversed_cents;
    } else {
        refunded_customer_fee_cents = (parsed.cents * ledger.customer_fee_cents) / ledger.customer_total_cents;
        refunded_service_cents = parsed.cents - refunded_customer_fee_cents;
        reversed_provider_fee_cents = (refunded_service_cents * ledger.provider_fee_cents) / ledger.service_amount_cents;
        reversed_provider_net_cents = refunded_service_cents - reversed_provider_fee_cents;
    }
    if (
        refunded_customer_fee_cents < 0n
        || refunded_service_cents < 0n
        || reversed_provider_fee_cents < 0n
        || reversed_provider_net_cents < 0n
    ) {
        return { ok: false, code: 'NEGATIVE_BREAKDOWN' };
    }
    const remainingNet = ledger.provider_net_cents - ledger.provider_net_reversed_cents;
    if (reversed_provider_net_cents > remainingNet) {
        return { ok: false, code: 'EXCEEDS_RECOVERABLE_NET' };
    }
    return {
        ok: true,
        code: 'READY',
        refund_amount_cents: Number(parsed.cents),
        is_final_refund: isFinal,
        requires_reversal: reversed_provider_net_cents > 0n,
        reversal_basis: 'PROVIDER_NET',
        reversal_amount_cents: Number(reversed_provider_net_cents),
        breakdown: {
            refunded_service_cents: Number(refunded_service_cents),
            refunded_customer_fee_cents: Number(refunded_customer_fee_cents),
            reversed_provider_net_cents: Number(reversed_provider_net_cents),
            reversed_provider_fee_cents: Number(reversed_provider_fee_cents)
        }
    };
}

function reversalReservationId(paymentId) {
    return 'pending_rv_' + String(paymentId || '');
}

function isReversalReservation(reversalId) {
    return String(reversalId || '').startsWith('pending_rv_');
}

function postTransferRefundReservationId(paymentId) {
    return 'pending_re_after_' + String(paymentId || '');
}

function isPostTransferRefundReservation(refundId) {
    return String(refundId || '').startsWith('pending_re_after_');
}

function isConfirmedRefundId(refundId) {
    const id = String(refundId || '');
    return Boolean(id) && !isRefundReservation(id) && !isPostTransferRefundReservation(id);
}

function isConfirmedReversalId(reversalId) {
    const id = String(reversalId || '');
    return Boolean(id) && !isReversalReservation(id);
}

function reversalIdempotencyKey(paymentId, cents) {
    return 'rv_payment_' + String(paymentId || '') + '_' + String(cents);
}

function postTransferRefundIdempotencyKey(paymentId, cents) {
    return 're_payment_' + String(paymentId || '') + '_after_rv_' + String(cents);
}

function stableOperationId(operationId) {
    const id = String(operationId || '').trim();
    if (!id) return { ok: false, code: 'OPERATION_ID_REQUIRED' };
    return { ok: true, id };
}

function reversalIdempotencyKeyForOperation(operationId) {
    const parsed = stableOperationId(operationId);
    return parsed.ok ? 'rv_op_' + parsed.id : null;
}

function postTransferRefundIdempotencyKeyForOperation(operationId) {
    const parsed = stableOperationId(operationId);
    return parsed.ok ? 're_op_' + parsed.id + '_after_rv' : null;
}

function postTransferOperationKeys(operationId) {
    const parsed = stableOperationId(operationId);
    if (!parsed.ok) return { ok: false, code: parsed.code };
    return {
        ok: true,
        operation_id: parsed.id,
        reversalKey: reversalIdempotencyKeyForOperation(parsed.id),
        refundKey: postTransferRefundIdempotencyKeyForOperation(parsed.id)
    };
}

function paymentHasTransfer(payment) {
    return Boolean(payment && (payment.stripe_transfer_id || payment.transfer_status === 'TRANSFERRED'
        || payment.transfer_status === 'REVERSAL_PROCESSING'
        || payment.transfer_status === 'REVERSED'
        || payment.transfer_status === 'PARTIALLY_REVERSED'
        || payment.transfer_status === 'REVERSAL_FAILED'));
}

function planReversalLock(payment, milestone, reversalCents, operationId) {
    if (!payment) return { action: 'reject', code: 'PAYMENT_NOT_FOUND', createReversal: false };
    if (milestone?.status === 'DISPUTED' || payment.payment_status === 'DISPUTED') {
        return { action: 'reject', code: 'DISPUTED', createReversal: false };
    }
    if (!paymentHasTransfer(payment)) {
        return { action: 'reject', code: 'NOT_TRANSFERRED', createReversal: false };
    }
    const remainingNet = recoverableProviderNetCents(payment);
    if (remainingNet <= 0n && isConfirmedReversalId(payment.stripe_reversal_id)) {
        return {
            action: 'already',
            code: 'ALREADY_REVERSED',
            idempotent: true,
            reversalId: payment.stripe_reversal_id,
            createReversal: false
        };
    }
    if (isReversalReservation(payment.stripe_reversal_id) || payment.transfer_status === 'REVERSAL_PROCESSING') {
        return {
            action: 'resume',
            code: 'REVERSAL_PROCESSING',
            createReversal: false,
            reservation: payment.stripe_reversal_id || reversalReservationId(payment.id)
        };
    }
    if (payment.transfer_status === 'REVERSAL_FAILED') {
        return {
            action: 'acquire',
            code: 'REVERSAL_FAILED',
            createReversal: true,
            reservation: reversalReservationId(payment.id)
        };
    }
    if (remainingNet <= 0n) {
        return { action: 'already', code: 'ALREADY_REVERSED', idempotent: true, createReversal: false };
    }
    const parsed = reversalCents == null ? { ok: true, cents: remainingNet } : parseRequestedCents(reversalCents);
    if (!parsed.ok) return { action: 'reject', code: parsed.code, createReversal: false };
    if (parsed.cents <= 0n) return { action: 'reject', code: 'AMOUNT_NOT_POSITIVE', createReversal: false };
    if (parsed.cents > remainingNet) return { action: 'reject', code: 'EXCEEDS_RECOVERABLE_NET', createReversal: false };
    return {
        action: 'acquire',
        code: remainingNet === parsed.cents ? 'READY' : 'PARTIAL_REVERSAL',
        createReversal: true,
        reservation: reversalReservationId(payment.id),
        reversal_amount_cents: Number(parsed.cents),
        operation_id: stableOperationId(operationId).ok ? stableOperationId(operationId).id : null,
        idempotencyKey: stableOperationId(operationId).ok
            ? reversalIdempotencyKeyForOperation(operationId)
            : reversalIdempotencyKey(payment.id, Number(parsed.cents))
    };
}

function planPostTransferRefundLock(payment, milestone, breakdown, operationId) {
    if (!payment) return { action: 'reject', code: 'PAYMENT_NOT_FOUND', createRefund: false };
    if (milestone?.status === 'DISPUTED' || payment.payment_status === 'DISPUTED') {
        return { action: 'reject', code: 'DISPUTED', createRefund: false };
    }
    if (!paymentHasTransfer(payment)) {
        return { action: 'reject', code: 'NOT_TRANSFERRED', createRefund: false };
    }
    const remaining = refundableCustomerCents(payment);
    if (remaining <= 0n && isConfirmedRefundId(payment.stripe_refund_id)) {
        return {
            action: 'already',
            code: 'ALREADY_REFUNDED',
            idempotent: true,
            refundId: payment.stripe_refund_id,
            createRefund: false
        };
    }
    if (isPostTransferRefundReservation(payment.stripe_refund_id)) {
        return {
            action: 'resume',
            code: 'REFUND_PROCESSING',
            createRefund: false,
            reservation: payment.stripe_refund_id
        };
    }
    if (payment.transfer_status === 'REVERSAL_FAILED') {
        return { action: 'reject', code: 'REVERSAL_FAILED', createRefund: false };
    }
    if (payment.transfer_status === 'REVERSAL_PROCESSING' || isReversalReservation(payment.stripe_reversal_id)) {
        return { action: 'reject', code: 'REVERSAL_IN_PROGRESS', createRefund: false };
    }
    const needed = breakdown && breakdown.requires_reversal
        ? toNonNegativeCents(breakdown.reversal_amount_cents)
        : 0n;
    if (needed > 0n && !isConfirmedReversalId(payment.stripe_reversal_id)
        && payment.transfer_status !== 'REVERSED'
        && payment.transfer_status !== 'PARTIALLY_REVERSED') {
        return { action: 'reject', code: 'REVERSAL_REQUIRED', createRefund: false };
    }
    const amount = breakdown && breakdown.refund_amount_cents != null
        ? breakdown.refund_amount_cents
        : Number(remaining);
    if (toNonNegativeCents(amount) <= 0n) return { action: 'reject', code: 'AMOUNT_NOT_POSITIVE', createRefund: false };
    if (toNonNegativeCents(amount) > remaining) return { action: 'reject', code: 'EXCEEDS_REFUNDABLE', createRefund: false };
    return {
        action: 'acquire',
        code: remaining === toNonNegativeCents(amount) ? 'READY' : 'PARTIAL_REFUND',
        createRefund: true,
        reservation: postTransferRefundReservationId(payment.id),
        refund_amount_cents: Number(toNonNegativeCents(amount)),
        operation_id: stableOperationId(operationId).ok ? stableOperationId(operationId).id : null,
        idempotencyKey: stableOperationId(operationId).ok
            ? postTransferRefundIdempotencyKeyForOperation(operationId)
            : postTransferRefundIdempotencyKey(payment.id, Number(toNonNegativeCents(amount)))
    };
}

function reconcileReversalAfterFailure({ recoveredReversal, listedReversals, listRetrieved, insufficientConnectBalance }) {
    if (recoveredReversal && recoveredReversal.id && isConfirmedReversalId(recoveredReversal.id)) {
        return { action: 'complete', reversalId: recoveredReversal.id, releaseReservation: false, createReversal: false, createRefund: false };
    }
    const listed = (listedReversals || []).filter((row) => row && row.id && isConfirmedReversalId(row.id));
    if (listed.length) {
        return { action: 'complete', reversalId: listed[0].id, releaseReservation: false, createReversal: false, createRefund: false };
    }
    if (insufficientConnectBalance === true && listRetrieved === true) {
        return {
            action: 'fail',
            nextStatus: 'REVERSAL_FAILED',
            releaseReservation: false,
            createReversal: false,
            createRefund: false,
            code: 'REVERSAL_IMPOSSIBLE'
        };
    }
    return {
        action: 'keep',
        releaseReservation: false,
        createReversal: false,
        createRefund: false,
        code: listRetrieved === true ? 'NO_REVERSAL_ON_STRIPE_KEEP_LOCK' : 'STRIPE_UNCERTAIN_KEEP_LOCK'
    };
}

function reconcilePostTransferRefundAfterFailure({ recoveredRefund, listedRefunds, listRetrieved }) {
    const result = reconcileRefundAfterFailure({ recoveredRefund, listedRefunds, listRetrieved });
    return { ...result, createRefund: false, createReversal: false };
}

function reversalIdFromStripeObject(object) {
    if (!object) return null;
    if (object.object === 'transfer') {
        const reversals = object.reversals && object.reversals.data;
        if (Array.isArray(reversals) && reversals[0] && reversals[0].id) return reversals[0].id;
        return null;
    }
    return object.id || null;
}

function applyTransferReversed(payment, reversal) {
    if (!payment) return { apply: false, action: 'ignore', createReversal: false, createRefund: false };
    const incomingId = reversalIdFromStripeObject(reversal) || (reversal && reversal.id);
    if (isConfirmedReversalId(payment.stripe_reversal_id) && payment.stripe_reversal_id === incomingId) {
        return { apply: false, action: 'already_synced', createReversal: false, createRefund: false };
    }
    if (isReversalReservation(payment.stripe_reversal_id) && incomingId && isConfirmedReversalId(incomingId)) {
        const remaining = recoverableProviderNetCents(payment) - toNonNegativeCents(reversal && (reversal.amount || reversal.amount_reversed));
        return {
            apply: true,
            action: 'complete_reservation',
            createReversal: false,
            createRefund: false,
            stripe_reversal_id: incomingId,
            transfer_status: remaining > 0n ? 'PARTIALLY_REVERSED' : 'REVERSED'
        };
    }
    return { apply: false, action: 'observe', createReversal: false, createRefund: false };
}

function applyPostTransferChargeRefunded(payment, charge) {
    const incomingId = charge && charge.refunds && charge.refunds.data && charge.refunds.data[0] && charge.refunds.data[0].id;
    if (!payment) return { apply: false, action: 'ignore', createRefund: false, createReversal: false };
    if (payment.payment_status === 'REFUNDED' && isConfirmedRefundId(payment.stripe_refund_id)) {
        return { apply: false, action: 'already_synced', createRefund: false, createReversal: false };
    }
    if (isPostTransferRefundReservation(payment.stripe_refund_id) && incomingId && isConfirmedRefundId(incomingId)) {
        const remaining = refundableCustomerCents(payment) - toNonNegativeCents(charge && charge.amount_refunded);
        return {
            apply: true,
            action: 'complete_reservation',
            createRefund: false,
            createReversal: false,
            payment_status: remaining > 0n ? 'PARTIALLY_REFUNDED' : 'REFUNDED',
            stripe_refund_id: incomingId
        };
    }
    return { apply: false, action: 'observe', createRefund: false, createReversal: false };
}

function reversalReservePredicates() {
    return {
        payment_status_in: ['SUCCEEDED', 'PARTIALLY_REFUNDED'],
        transfer_status: 'TRANSFERRED',
        stripe_transfer_id_required: true,
        stripe_reversal_id: null,
        successive_partial_safe: false,
        note: 'SQL 067 first reversal only. A later 068 lock column is required for successive partials.'
    };
}

function postTransferRefundReservePredicates() {
    return {
        payment_status_in: ['SUCCEEDED', 'PARTIALLY_REFUNDED'],
        transfer_status_in: ['REVERSED', 'PARTIALLY_REVERSED'],
        stripe_refund_id: null,
        stripe_reversal_id_confirmed: true,
        successive_partial_safe: false,
        note: 'SQL 067 first post-transfer refund only. Confirmed stripe_refund_id blocks a later partial reserve.'
    };
}

function sql067LockLimits() {
    return {
        atomic_first_reserve: true,
        unique_adjustment_operation_id: true,
        unique_confirmed_stripe_ids_on_adjustments: true,
        lock_holder_on_payments: false,
        successive_partial_without_overwrite: false,
        one_unexecuted_approved_request: false,
        crash_resume_without_guessing: false,
        sufficient_for_financial_execution: false,
        proposed_followup: '068'
    };
}

function postTransferOperationExclusion(payment, milestone) {
    const pre = planRefundLock(payment, milestone);
    const transfer = planTransferLock(payment && payment.transfer_status);
    const transferMayMove = transferLockAllows(payment) && (transfer.action === 'acquire' || transfer.action === 'resume');
    const preMayMove = pre.action === 'acquire' || pre.action === 'resume';
    const reversal = planReversalLock(payment, milestone);
    const reversalMayMove = reversal.action === 'acquire' || reversal.action === 'resume';
    return {
        exclusive: !(preMayMove && reversalMayMove) && !(transferMayMove && reversalMayMove),
        preTransferRefundMayMove: preMayMove,
        transferMayMove,
        reversalMayMove
    };
}

function canApprovePostTransferRefund(admin) {
    if (!admin || admin.is_agent) return false;
    if (admin.status && admin.status !== 'ACTIVE') return false;
    const role = String(admin.role || '');
    if (role === 'OWNER' || role === 'SUPER_ADMIN' || role === 'FINANCE') return true;
    const permissions = Array.isArray(admin.permissions) ? admin.permissions : [];
    return permissions.includes('finance.refund');
}

function postTransferRefundAccessDecision({ authUid, requesterId, providerId, admin }) {
    const isA = Boolean(authUid && requesterId && String(authUid) === String(requesterId));
    const isB = Boolean(authUid && providerId && String(authUid) === String(providerId));
    const isAdmin = canApprovePostTransferRefund(admin);
    if (!isA && !isB && !isAdmin) {
        return {
            action: 'forbidden',
            http: 403,
            exposePayment: false,
            canRequest: false,
            canReply: false,
            canApprove: false,
            execute: false,
            createReversal: false,
            createRefund: false
        };
    }
    return {
        action: isAdmin ? 'admin_view' : (isA ? 'requester_view' : 'provider_view'),
        http: 200,
        exposePayment: true,
        canRequest: isA,
        canReply: isB,
        canApprove: isAdmin,
        execute: false,
        createReversal: false,
        createRefund: false
    };
}

function postTransferRefundRequestDecision({ authUid, requesterId, payment, milestone, requestedCents, existingRequest }) {
    if (!canValidateRelease(authUid, requesterId)) {
        return { action: 'forbidden', http: 403, execute: false, createReversal: false, createRefund: false };
    }
    if (!payment || !milestone) return { action: 'not_found', http: 404, execute: false, createReversal: false, createRefund: false };
    if (milestone.status === 'DISPUTED' || payment.payment_status === 'DISPUTED') {
        return { action: 'reject', http: 409, code: 'DISPUTED', execute: false, createReversal: false, createRefund: false };
    }
    if (isRefundReservation(payment.stripe_refund_id) || isPostTransferRefundReservation(payment.stripe_refund_id)) {
        return { action: 'reject', http: 409, code: 'REFUND_IN_PROGRESS', execute: false, createReversal: false, createRefund: false };
    }
    if (!paymentHasTransfer(payment)) {
        return { action: 'reject', http: 409, code: 'NOT_TRANSFERRED', execute: false, createReversal: false, createRefund: false };
    }
    const prep = preparePostTransferRefundBreakdown(payment, requestedCents);
    if (!prep.ok) return { action: 'reject', http: 400, code: prep.code, execute: false, createReversal: false, createRefund: false };
    const openStatuses = existingRequest && (existingRequest.status === 'OPEN' || existingRequest.status === 'PROVIDER_REPLIED');
    if (openStatuses && Number(existingRequest.requested_cents) === prep.refund_amount_cents) {
        return {
            action: 'already',
            http: 200,
            idempotent: true,
            requestId: existingRequest.id,
            execute: false,
            createReversal: false,
            createRefund: false
        };
    }
    if (openStatuses) {
        return { action: 'reject', http: 409, code: 'REQUEST_ALREADY_OPEN', execute: false, createReversal: false, createRefund: false };
    }
    return {
        action: 'record_request',
        http: 200,
        execute: false,
        createReversal: false,
        createRefund: false,
        breakdown: prep
    };
}

function postTransferRefundReplyDecision({ authUid, providerId, request, response }) {
    if (!canClaimTransfer(authUid, providerId)) {
        return { action: 'forbidden', http: 403, execute: false, createReversal: false, createRefund: false };
    }
    if (!request || (request.status !== 'OPEN' && request.status !== 'PROVIDER_REPLIED')) {
        return { action: 'reject', http: 409, code: 'REQUEST_NOT_OPEN', execute: false, createReversal: false, createRefund: false };
    }
    if (response !== 'accept' && response !== 'decline') {
        return { action: 'reject', http: 400, code: 'INVALID_REPLY', execute: false, createReversal: false, createRefund: false };
    }
    return {
        action: 'record_reply',
        http: 200,
        execute: false,
        createReversal: false,
        createRefund: false,
        nextStatus: 'PROVIDER_REPLIED',
        provider_response: response
    };
}

function forbidPreparedStripeInvoke() {
    return {
        invoke: false,
        invoked: false,
        execute: false,
        createReversal: false,
        createRefund: false
    };
}

function admitPostTransferExecution({ admin, request, decision, payment, milestone }) {
    const denied = forbidPreparedStripeInvoke();
    if (!canApprovePostTransferRefund(admin)) {
        return { action: 'forbidden', http: 403, ...denied };
    }
    if (!request || request.status !== 'ADMIN_APPROVED') {
        return { action: 'reject', http: 409, code: 'REQUEST_NOT_APPROVED', ...denied };
    }
    if (!decision || decision.action !== 'ADMIN_APPROVED') {
        return { action: 'reject', http: 409, code: 'DECISION_NOT_APPROVED', ...denied };
    }
    const amount = decision.decided_amount_cents != null ? decision.decided_amount_cents : request.requested_cents;
    const breakdown = preparePostTransferRefundBreakdown(payment, amount);
    if (!breakdown.ok) {
        return { action: 'reject', http: 400, code: breakdown.code, ...denied };
    }
    const operationId = decision.operation_id || request.operation_id;
    const keys = postTransferOperationKeys(operationId);
    if (!keys.ok) {
        return { action: 'reject', http: 400, code: keys.code, ...denied };
    }
    return {
        action: 'admit',
        http: 200,
        ...denied,
        operation_id: keys.operation_id,
        reversalKey: keys.reversalKey,
        refundKey: keys.refundKey,
        breakdown,
        decided_amount_cents: breakdown.refund_amount_cents,
        milestone_ok: Boolean(milestone)
    };
}

function claimPostTransferExecutionLock({ payment, milestone, breakdown, operationId, holderOperationId }) {
    const denied = forbidPreparedStripeInvoke();
    const keys = postTransferOperationKeys(operationId);
    if (!keys.ok) return { action: 'reject', code: keys.code, ...denied };
    const liveHolder = payment && (payment.reversal_lock || payment.refund_lock)
        ? payment.post_transfer_operation_id
        : holderOperationId;
    if (liveHolder && liveHolder !== keys.operation_id) {
        return { action: 'reject', code: 'EXECUTION_IN_PROGRESS', ...denied };
    }
    if (payment && payment.reversal_lock && payment.post_transfer_operation_id === keys.operation_id) {
        return {
            action: 'resume',
            code: 'REVERSAL_PROCESSING',
            ...denied,
            operation_id: keys.operation_id,
            reversalKey: keys.reversalKey,
            refundKey: keys.refundKey,
            reservation: payment.reversal_lock
        };
    }
    if (payment && payment.refund_lock && payment.post_transfer_operation_id === keys.operation_id) {
        return {
            action: 'resume',
            code: 'REFUND_PROCESSING',
            ...denied,
            operation_id: keys.operation_id,
            reversalKey: keys.reversalKey,
            refundKey: keys.refundKey,
            reservation: payment.refund_lock
        };
    }
    const reversal = planReversalLock(
        payment,
        milestone,
        breakdown && breakdown.reversal_amount_cents,
        keys.operation_id
    );
    return {
        ...reversal,
        ...denied,
        createReversal: false,
        action: reversal.action === 'resume' ? 'resume' : reversal.action,
        operation_id: keys.operation_id,
        reversalKey: keys.reversalKey,
        refundKey: keys.refundKey,
        reservation: (payment && payment.reversal_lock) || reversalReservationId(payment && payment.id)
    };
}

function prepareTransfersCreateReversal({ payment, breakdown, operationId }) {
    const keys = postTransferOperationKeys(operationId);
    const denied = forbidPreparedStripeInvoke();
    if (!keys.ok) return { ok: false, code: keys.code, ...denied };
    if (!payment || !payment.stripe_transfer_id) {
        return { ok: false, code: 'TRANSFER_ID_REQUIRED', ...denied };
    }
    return {
        ok: true,
        ...denied,
        method: 'transfers.createReversal',
        transfer: payment.stripe_transfer_id,
        amount: breakdown && breakdown.reversal_amount_cents,
        idempotencyKey: keys.reversalKey,
        operation_id: keys.operation_id
    };
}

function prepareRefundsCreate({ payment, breakdown, operationId }) {
    const keys = postTransferOperationKeys(operationId);
    const denied = forbidPreparedStripeInvoke();
    if (!keys.ok) return { ok: false, code: keys.code, ...denied };
    if (!payment || (!payment.stripe_payment_intent_id && !payment.stripe_charge_id)) {
        return { ok: false, code: 'CHARGE_OR_INTENT_REQUIRED', ...denied };
    }
    return {
        ok: true,
        ...denied,
        method: 'refunds.create',
        payment_intent: payment.stripe_payment_intent_id || null,
        charge: payment.stripe_charge_id || null,
        amount: breakdown && breakdown.refund_amount_cents,
        idempotencyKey: keys.refundKey,
        operation_id: keys.operation_id
    };
}

function invokePreparedStripeCall(prepared) {
    return {
        invoked: false,
        execute: false,
        createReversal: false,
        createRefund: false,
        method: prepared && prepared.method,
        idempotencyKey: prepared && prepared.idempotencyKey,
        code: 'STRIPE_INVOKE_FORBIDDEN'
    };
}

function applyConfirmedFinancialCounters(payment, breakdown, { stripeRefundId, stripeReversalId }) {
    if (!breakdown || !breakdown.ok) return { ok: false, code: 'BREAKDOWN_REQUIRED' };
    if (!isConfirmedRefundId(stripeRefundId) || !isConfirmedReversalId(stripeReversalId)) {
        return { ok: false, code: 'CONFIRMATION_REQUIRED' };
    }
    const ledger = persistedRefundLedger(payment);
    const amountRefunded = Number(ledger.amount_refunded_cents) + breakdown.refund_amount_cents;
    const netReversed = Number(ledger.provider_net_reversed_cents) + breakdown.reversal_amount_cents;
    const remainingCustomer = Number(ledger.customer_total_cents) - amountRefunded;
    const remainingNet = Number(ledger.provider_net_cents) - netReversed;
    return {
        ok: true,
        patch: {
            amount_refunded_cents: amountRefunded,
            customer_fee_refunded_cents: Number(ledger.customer_fee_refunded_cents) + breakdown.breakdown.refunded_customer_fee_cents,
            service_refunded_cents: Number(ledger.service_refunded_cents) + breakdown.breakdown.refunded_service_cents,
            provider_fee_reversed_cents: Number(ledger.provider_fee_reversed_cents) + breakdown.breakdown.reversed_provider_fee_cents,
            provider_net_reversed_cents: netReversed,
            stripe_refund_id: stripeRefundId,
            stripe_reversal_id: stripeReversalId,
            payment_status: remainingCustomer > 0 ? 'PARTIALLY_REFUNDED' : 'REFUNDED',
            transfer_status: remainingNet > 0 ? 'PARTIALLY_REVERSED' : 'REVERSED'
        }
    };
}

function postTransferExecutionCompleted({ payment, adjustment, operationId }) {
    const keys = postTransferOperationKeys(operationId);
    if (!keys.ok || !adjustment) return false;
    return adjustment.operation_id === keys.operation_id
        && isConfirmedRefundId(adjustment.stripe_refund_id)
        && isConfirmedReversalId(adjustment.stripe_reversal_id)
        && Boolean(payment && payment.stripe_refund_id === adjustment.stripe_refund_id);
}

function claimPostTransferAdminDecision(request) {
    if (!request) return { action: 'not_found', http: 404, execute: false, createReversal: false, createRefund: false };
    if (request.status === 'ADMIN_APPROVED' || request.status === 'ADMIN_REJECTED') {
        return {
            action: 'already',
            http: 200,
            idempotent: true,
            nextStatus: request.status,
            execute: false,
            createReversal: false,
            createRefund: false
        };
    }
    if (request.status !== 'OPEN' && request.status !== 'PROVIDER_REPLIED') {
        return { action: 'reject', http: 409, code: 'REQUEST_NOT_OPEN', execute: false, createReversal: false, createRefund: false };
    }
    return { action: 'acquire', http: 200, execute: false, createReversal: false, createRefund: false };
}

function postTransferRefundApproveDecision({ admin, payment, milestone, requestedCents }) {
    if (!canApprovePostTransferRefund(admin)) {
        return { action: 'forbidden', http: 403, execute: false, createReversal: false, createRefund: false };
    }
    if (!payment || !milestone) return { action: 'not_found', http: 404, execute: false, createReversal: false, createRefund: false };
    if (milestone.status === 'DISPUTED' || payment.payment_status === 'DISPUTED') {
        return { action: 'reject', http: 409, code: 'DISPUTED', execute: false, createReversal: false, createRefund: false };
    }
    const prep = preparePostTransferRefundBreakdown(payment, requestedCents);
    if (!prep.ok) return { action: 'reject', http: 400, code: prep.code, execute: false, createReversal: false, createRefund: false };
    const reversal = planReversalLock(payment, milestone, prep.reversal_amount_cents);
    const refund = planPostTransferRefundLock(payment, milestone, prep);
    return {
        action: 'propose',
        http: 200,
        execute: false,
        createReversal: false,
        createRefund: false,
        intendedReversal: reversal,
        intendedRefund: refund,
        breakdown: prep,
        code: 'POST_TRANSFER_EXECUTE_NOT_IN_SCOPE'
    };
}

function paymentAdjustmentAppendRow({ paymentId, breakdown, stripeRefundId, stripeReversalId, disputeId, operationId }) {
    if (!breakdown || !breakdown.ok) return { ok: false, code: 'BREAKDOWN_REQUIRED' };
    if (isRefundReservation(stripeRefundId) || isPostTransferRefundReservation(stripeRefundId) || isReversalReservation(stripeReversalId)) {
        return { ok: false, code: 'RESERVATION_NOT_LEDGERABLE' };
    }
    const operation = stableOperationId(operationId);
    if (!operation.ok) return { ok: false, code: 'OPERATION_ID_REQUIRED' };
    return {
        ok: true,
        row: {
            payment_id: paymentId,
            dispute_id: disputeId || null,
            operation_id: operation.id,
            refund_amount_cents: breakdown.refund_amount_cents,
            adjusted_service_amount_cents: breakdown.breakdown.refunded_service_cents,
            adjusted_customer_fee_cents: breakdown.breakdown.refunded_customer_fee_cents,
            adjusted_customer_total_cents: breakdown.refund_amount_cents,
            adjusted_provider_fee_cents: breakdown.breakdown.reversed_provider_fee_cents,
            adjusted_provider_net_cents: breakdown.breakdown.reversed_provider_net_cents,
            stripe_refund_id: stripeRefundId || null,
            stripe_reversal_id: stripeReversalId || null
        }
    };
}

function postTransferWebhookPersistEnabled() {
    return false;
}

function postTransferWebhookEvents() {
    return ['transfer.reversed', 'charge.refunded'];
}

function claimOpenPostTransferRequest({ existingOpen }) {
    const open = (existingOpen || []).filter((row) => row && (row.status === 'OPEN' || row.status === 'PROVIDER_REPLIED'));
    if (open.length) {
        return {
            action: 'already',
            http: 200,
            idempotent: true,
            requestId: open[0].id,
            rejectedDuplicates: Math.max(0, open.length),
            execute: false,
            createReversal: false,
            createRefund: false
        };
    }
    return { action: 'insert', http: 200, execute: false, createReversal: false, createRefund: false };
}

function postTransferRefundRequestRow({
    requestId,
    payment,
    milestone,
    requesterId,
    providerId,
    requestedCents,
    reason
}) {
    const prep = preparePostTransferRefundBreakdown(payment, requestedCents);
    if (!prep.ok) return { ok: false, code: prep.code };
    const id = String(requestId || '').trim();
    if (!id) return { ok: false, code: 'REQUEST_ID_REQUIRED' };
    return {
        ok: true,
        row: {
            id,
            payment_id: payment && payment.id,
            milestone_id: milestone && milestone.id,
            requester_id: requesterId,
            provider_id: providerId,
            requested_cents: prep.refund_amount_cents,
            reason: reason || null,
            status: 'OPEN',
            provider_response: null,
            decided_by: null,
            decided_at: null
        },
        breakdown: prep
    };
}

function postTransferDecisionHistoryEntry({
    actorId,
    action,
    requestId,
    operationId,
    reason,
    requestedCents,
    decidedAmountCents
}) {
    return {
        actor_id: actorId || null,
        action: action || null,
        request_id: requestId || null,
        operation_id: operationId || null,
        reason: reason || null,
        requested_cents: requestedCents == null ? null : Number(requestedCents),
        decided_amount_cents: decidedAmountCents == null ? null : Number(decidedAmountCents),
        execute: false,
        createReversal: false,
        createRefund: false
    };
}

function postTransferRefundRejectDecision({ admin, request, reason, actorId }) {
    if (!canApprovePostTransferRefund(admin)) {
        return { action: 'forbidden', http: 403, execute: false, createReversal: false, createRefund: false };
    }
    if (!request || (request.status !== 'OPEN' && request.status !== 'PROVIDER_REPLIED')) {
        return { action: 'reject', http: 409, code: 'REQUEST_NOT_OPEN', execute: false, createReversal: false, createRefund: false };
    }
    const note = String(reason || '').trim();
    if (!note) {
        return { action: 'reject', http: 400, code: 'REASON_REQUIRED', execute: false, createReversal: false, createRefund: false };
    }
    return {
        action: 'record_rejection',
        http: 200,
        execute: false,
        createReversal: false,
        createRefund: false,
        nextStatus: 'ADMIN_REJECTED',
        history: postTransferDecisionHistoryEntry({
            actorId,
            action: 'ADMIN_REJECTED',
            requestId: request.id,
            reason: note,
            requestedCents: request.requested_cents
        })
    };
}

function postTransferRefundDecideDecision({ admin, payment, milestone, request, requestedCents, actorId, operationId }) {
    const approve = postTransferRefundApproveDecision({ admin, payment, milestone, requestedCents });
    if (approve.action !== 'propose') return approve;
    const keys = postTransferOperationKeys(operationId);
    if (!keys.ok) {
        return { action: 'reject', http: 400, code: keys.code, execute: false, createReversal: false, createRefund: false };
    }
    if (request && request.status !== 'OPEN' && request.status !== 'PROVIDER_REPLIED') {
        return { action: 'reject', http: 409, code: 'REQUEST_NOT_OPEN', execute: false, createReversal: false, createRefund: false };
    }
    const intendedReversal = planReversalLock(payment, milestone, approve.breakdown.reversal_amount_cents, keys.operation_id);
    const intendedRefund = planPostTransferRefundLock(payment, milestone, approve.breakdown, keys.operation_id);
    return {
        ...approve,
        action: 'record_approval',
        execute: false,
        createReversal: false,
        createRefund: false,
        nextStatus: 'ADMIN_APPROVED',
        operation_id: keys.operation_id,
        reversalKey: keys.reversalKey,
        refundKey: keys.refundKey,
        intendedReversal,
        intendedRefund,
        history: postTransferDecisionHistoryEntry({
            actorId,
            action: 'ADMIN_APPROVED',
            requestId: request && request.id,
            operationId: keys.operation_id,
            requestedCents: request && request.requested_cents,
            decidedAmountCents: approve.breakdown.refund_amount_cents
        })
    };
}

function postTransferLedgerConsistent(payment, adjustments) {
    const ledger = persistedRefundLedger(payment);
    const summed = sumPaymentAdjustments(adjustments);
    return {
        ok: Number(ledger.amount_refunded_cents) === summed.refund_amount_cents
            && Number(ledger.provider_net_reversed_cents) === summed.adjusted_provider_net_cents,
        payment_refunded_cents: Number(ledger.amount_refunded_cents),
        ledger_refunded_cents: summed.refund_amount_cents,
        payment_reversed_net_cents: Number(ledger.provider_net_reversed_cents),
        ledger_reversed_net_cents: summed.adjusted_provider_net_cents
    };
}

function postTransferConsistency(payment) {
    if (!payment || !paymentHasTransfer(payment)) return { ok: true, code: 'NOT_TRANSFERRED' };
    const refundConfirmed = isConfirmedRefundId(payment.stripe_refund_id)
        || payment.payment_status === 'REFUNDED'
        || payment.payment_status === 'PARTIALLY_REFUNDED';
    const reversalConfirmed = isConfirmedReversalId(payment.stripe_reversal_id)
        || payment.transfer_status === 'REVERSED'
        || payment.transfer_status === 'PARTIALLY_REVERSED';
    const reversalInFlight = isReversalReservation(payment.stripe_reversal_id)
        || payment.transfer_status === 'REVERSAL_PROCESSING';
    if (refundConfirmed && recoverableProviderNetCents(payment) > 0n && !reversalConfirmed) {
        return {
            ok: false,
            code: reversalInFlight ? 'REFUND_AHEAD_OF_REVERSAL' : 'REFUND_WITHOUT_REVERSAL',
            createReversal: false,
            createRefund: false
        };
    }
    if (reversalConfirmed && !refundConfirmed && refundableCustomerCents(payment) > 0n) {
        return { ok: true, code: 'REVERSED_AWAITING_REFUND', createReversal: false, createRefund: false };
    }
    return { ok: true, code: 'CONSISTENT', createReversal: false, createRefund: false };
}

function routePostTransferWebhook(event, payment) {
    const type = event && event.type;
    const admitted = ['transfer.reversed', 'charge.refunded'].includes(String(type || ''));
    if (!admitted) {
        return { action: 'ignore', persist: false, createReversal: false, createRefund: false, code: 'EVENT_NOT_IN_SCOPE' };
    }
    if (type === 'transfer.reversed') {
        const synced = applyTransferReversed(payment, event.data && event.data.object);
        return { ...synced, persist: false, createReversal: false, createRefund: false };
    }
    const synced = applyPostTransferChargeRefunded(payment, event.data && event.data.object);
    const consistency = postTransferConsistency({
        ...payment,
        stripe_refund_id: synced.stripe_refund_id || (payment && payment.stripe_refund_id),
        payment_status: synced.payment_status || (payment && payment.payment_status)
    });
    return {
        ...synced,
        persist: false,
        createReversal: false,
        createRefund: false,
        consistency
    };
}

function postTransferWebhookPersistDecision(decision) {
    return {
        persist: false,
        apply: false,
        createReversal: false,
        createRefund: false,
        intended: decision || null
    };
}

function raiseDisputeDecision({ authUid, requesterId, providerId, milestone, payment }) {
    const requester = canValidateRelease(authUid, requesterId);
    const refused = String(milestone && milestone.cancellation_status || '').toUpperCase() === 'REFUSED';
    const provider = providerId
        && String(authUid) === String(providerId)
        && String(authUid) !== String(requesterId || '');
    if (!requester && !(refused && provider)) {
        return { action: 'forbidden', http: 403, freeze: false };
    }
    if (!milestone || !payment) return { action: 'not_found', http: 404, freeze: false };
    if (milestone.status === 'DISPUTED' || payment.payment_status === 'DISPUTED') {
        return { action: 'already', http: 200, freeze: true, idempotent: true };
    }
    if (!['FUNDED', 'IN_PROGRESS', 'COMPLETED'].includes(String(milestone.status || ''))) {
        return { action: 'reject', http: 400, code: 'MILESTONE_NOT_REPORTABLE', freeze: false };
    }
    if (payment.client_validated_at) {
        return { action: 'reject', http: 400, code: 'ALREADY_VALIDATED', freeze: false };
    }
    if (payment.payment_status !== 'SUCCEEDED' || payment.transfer_status !== 'PENDING_VALIDATION' || payment.stripe_transfer_id) {
        return { action: 'reject', http: 400, code: 'NOT_FREEZABLE', freeze: false };
    }
    return { action: 'freeze', http: 200, freeze: true };
}

function disputeDraftRow({
    missionId,
    milestoneId,
    paymentId,
    requesterId,
    providerId,
    reason,
    description,
    frozenAmountCents,
    disputeNumber
}) {
    const message = String(reason || description || '').trim().slice(0, 2000);
    const text = message || 'Signalement client';
    const cents = Number(frozenAmountCents);
    const frozen = Number.isFinite(cents) && cents >= 0
        ? Number((Math.trunc(cents) / 100).toFixed(2))
        : 0;
    const number = String(disputeNumber || '').trim()
        || ('DSP-' + Date.now().toString(36).toUpperCase() + '-' + Math.floor(Math.random() * 1e6).toString(36).toUpperCase());
    return {
        // Staging still carries the legacy schema.sql columns (required) plus
        // migration 11 party columns used by the admin Litiges desk.
        dispute_number: number,
        frozen_amount: frozen,
        initiator_id: requesterId || null,
        mission_id: missionId || null,
        milestone_id: milestoneId || null,
        payment_id: paymentId || null,
        requester_id: requesterId || null,
        provider_id: providerId || null,
        status: 'OPEN',
        reason: text,
        description: description != null && String(description).trim()
            ? String(description).trim().slice(0, 4000)
            : (message || null)
    };
}

function resolveDisputeDecision({ adminOk, action, payment }) {
    if (!adminOk) return { action: 'forbidden', http: 403 };
    const allowed = new Set(['refund_untransferred', 'resume_release_after_mediation', 'keep_frozen']);
    if (!allowed.has(String(action || ''))) {
        return { action: 'reject', http: 400, code: 'UNSUPPORTED_RESOLUTION' };
    }
    if (action === 'refund_untransferred' && (payment && (payment.stripe_transfer_id || payment.transfer_status === 'TRANSFERRED'))) {
        return { action: 'reject', http: 409, code: 'POST_TRANSFER_REFUND_NOT_IN_SCOPE' };
    }
    return { action: 'propose', http: 200, resolution: action, execute: false };
}

function stripeChargeId(value) {
    if (typeof value === 'string') {
        const id = value.trim();
        if (id.startsWith('ch_') || id.startsWith('py_')) return id;
        return null;
    }
    if (value && typeof value === 'object' && typeof value.id === 'string') {
        return stripeChargeId(value.id);
    }
    return null;
}

function persistableStripeChargeId(existing, incoming) {
    return stripeChargeId(existing) || stripeChargeId(incoming);
}

// A webhook may fund a milestone that is still waiting for payment. A replayed or late
// payment_intent.succeeded must never pull a milestone that already moved on (IN_PROGRESS,
// COMPLETED, ...) back to FUNDED: that would erase "Travaux en cours" and reopen start-work.
function canWebhookFundMilestone(status) {
    return status == null || status === 'PENDING' || status === 'FUNDED';
}

function applyPaymentRequiresAction(payment) {
    const status = payment && payment.payment_status;
    const transfer = payment && payment.transfer_status;
    const terminal = status === 'SUCCEEDED' || status === 'REFUNDED' || status === 'PARTIALLY_REFUNDED'
        || status === 'FAILED' || status === 'DISPUTED';
    const transferred = transfer === 'TRANSFERRED' || Boolean(payment && payment.stripe_transfer_id);
    if (!payment || terminal || transferred) {
        return { apply: false, preserve: true, payment_status: status || null, createTransfer: false };
    }
    if (status === 'REQUIRES_ACTION') {
        return { apply: false, preserve: true, payment_status: 'REQUIRES_ACTION', createTransfer: false };
    }
    return { apply: true, preserve: false, payment_status: 'REQUIRES_ACTION', createTransfer: false };
}

function applyPaymentProcessing(payment) {
    const status = payment && payment.payment_status;
    const transfer = payment && payment.transfer_status;
    const terminal = status === 'SUCCEEDED' || status === 'REFUNDED' || status === 'PARTIALLY_REFUNDED'
        || status === 'FAILED' || status === 'DISPUTED';
    const transferred = transfer === 'TRANSFERRED' || transfer === 'REVERSED' || transfer === 'PARTIALLY_REVERSED'
        || Boolean(payment && payment.stripe_transfer_id);
    if (!payment || terminal || transferred) {
        return { apply: false, preserve: true, payment_status: status || null };
    }
    if (status && status !== 'CREATED' && status !== 'REQUIRES_ACTION') {
        return { apply: false, preserve: true, payment_status: status };
    }
    return { apply: true, preserve: false, payment_status: 'PROCESSING' };
}

function applyPaymentFailed(payment) {
    const status = payment && payment.payment_status;
    const transfer = payment && payment.transfer_status;
    const terminal = status === 'SUCCEEDED' || status === 'REFUNDED' || status === 'PARTIALLY_REFUNDED' || status === 'DISPUTED';
    const transferred = transfer === 'TRANSFERRED' || Boolean(payment && payment.stripe_transfer_id);
    if (!payment || terminal || transferred) {
        return { apply: false, preserve: true, payment_status: status || null };
    }
    return { apply: true, preserve: false, payment_status: 'FAILED' };
}

function applyChargeRefunded(payment, charge, env = process.env) {
    if (paymentHasTransfer(payment)) {
        const post = applyPostTransferChargeRefunded(payment, charge);
        return { ...post, persist: postTransferWebhookPersistEnabled() && post.apply };
    }
    const incomingId = charge && charge.refunds && charge.refunds.data && charge.refunds.data[0] && charge.refunds.data[0].id;
    if (!payment) return { apply: false, action: 'ignore', createRefund: false };
    if (payment.payment_status === 'REFUNDED' && payment.stripe_refund_id && !isRefundReservation(payment.stripe_refund_id)) {
        return { apply: false, action: 'already_synced', createRefund: false };
    }
    if (payment.payment_status === 'PARTIALLY_REFUNDED' && incomingId && !isRefundReservation(payment.stripe_refund_id)) {
        // A refund followed by a complement. Stripe reports the CUMULATIVE amount, so the row follows that amount:
        // it only moves forward (never back to a smaller figure, never twice for the same figure) and becomes
        // REFUNDED once the cumulative amount covers the expected total. The database trigger then cancels the
        // milestone under its own conditions.
        const reported = charge && charge.amount_refunded;
        const known = reported != null && Number.isFinite(Number(reported));
        if (!known) return { apply: false, action: 'observe', createRefund: false };
        const cumulative = toNonNegativeCents(reported);
        const recorded = toNonNegativeCents(payment.amount_refunded_cents);
        if (cumulative <= recorded) return { apply: false, action: 'already_synced', createRefund: false };
        const total = toNonNegativeCents(payment.customer_total_cents);
        const fee = toNonNegativeCents(payment.customer_fee_cents);
        const expected = customerFeeRefundPolicy(env).includeCustomerFee === false && total > fee ? total - fee : total;
        return {
            apply: true,
            action: 'advance_partial',
            createRefund: false,
            expectStatus: 'PARTIALLY_REFUNDED',
            payment_status: cumulative >= expected ? 'REFUNDED' : 'PARTIALLY_REFUNDED',
            stripe_refund_id: incomingId,
            amount_refunded_cents: Number(cumulative)
        };
    }
    if (isRefundReservation(payment.stripe_refund_id) && incomingId) {
        // Stripe reports the cumulative refunded amount. Only a refund that covers the whole customer total is
        // REFUNDED; anything less is PARTIALLY_REFUNDED and never cancels the milestone. A charge without an
        // amount keeps the historical reading (full) because the reservation itself is a full refund.
        const reported = charge && charge.amount_refunded;
        const known = reported != null && Number.isFinite(Number(reported));
        const refundedCents = known ? toNonNegativeCents(reported) : null;
        // Fee retained by LYANN (explicit server policy): the whole refund is total minus the customer fee.
        // Undecided or invalid policy stays strict, the whole total.
        const total = toNonNegativeCents(payment.customer_total_cents);
        const fee = toNonNegativeCents(payment.customer_fee_cents);
        const expected = customerFeeRefundPolicy(env).includeCustomerFee === false && total > fee ? total - fee : total;
        const full = !known || refundedCents >= expected;
        return {
            apply: true,
            action: 'complete_reservation',
            createRefund: false,
            payment_status: full ? 'REFUNDED' : 'PARTIALLY_REFUNDED',
            stripe_refund_id: incomingId,
            amount_refunded_cents: known ? Number(refundedCents) : null
        };
    }
    return { apply: false, action: 'observe', createRefund: false };
}

function webhookSigningSecrets(env = process.env, livemode = false, payloadKind = 'snapshot') {
    // Un événement Live n'est jamais vérifié avec un secret Test, et l'inverse non plus.
    // STRIPE_LIVE_THIN_WEBHOOK_SECRET ne vérifie que les notifications légères Live.
    const names = livemode === true
        ? (payloadKind === 'thin'
            ? ['STRIPE_LIVE_THIN_WEBHOOK_SECRET', 'STRIPE_LIVE_WEBHOOK_SECRET', 'STRIPE_LIVE_CONNECT_WEBHOOK_SECRET']
            : ['STRIPE_LIVE_WEBHOOK_SECRET', 'STRIPE_LIVE_CONNECT_WEBHOOK_SECRET'])
        : ['STRIPE_TEST_WEBHOOK_SECRET', 'STRIPE_WEBHOOK_SECRET', 'STRIPE_EVENT_DESTINATION_SECRET', 'STRIPE_CLI_WEBHOOK_SECRET'];
    const secrets = [];
    for (const name of names) {
        const value = env && env[name];
        if (value && !secrets.includes(value)) secrets.push(value);
    }
    return secrets;
}

function payloadLivemode(payload) {
    let json = null;
    try { json = JSON.parse(payload); } catch (_) { json = null; }
    if (!json || typeof json.livemode !== 'boolean') return false;
    return json.livemode;
}

async function enrichVerifiedThinEvent(notification, event) {
    if (!event || event.thin !== true || thinMoneyEvent(event)) return event;
    if (!notification || typeof notification.fetchRelatedObject !== 'function') return event;
    try {
        const related = await notification.fetchRelatedObject();
        if (!related || !related.id) return event;
        const object = { id: related.id };
        if (related.amount != null) object.amount = related.amount;
        if (related.currency) object.currency = related.currency;
        if (related.failure_code) object.failure_code = related.failure_code;
        if (related.status) object.status = related.status;
        return {
            ...event,
            related_object: { id: related.id, type: related.object || null },
            data: { object }
        };
    } catch (_) {
        return event;
    }
}

function classifyWebhookPayload(rawBody) {
    const payload = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody || '');
    let json = null;
    try { json = JSON.parse(payload); } catch (_) { json = null; }
    if (json && json.object === 'v2.core.event') return { kind: 'thin', type: json.type || null };
    if (json && json.object === 'event') return { kind: 'snapshot', type: json.type || null };
    return { kind: 'unknown', type: null };
}

function thinMoneyEvent(event) {
    if (!event || event.thin !== true) return false;
    const type = String(event.type || '');
    return type.startsWith('payment_intent.')
        || type.startsWith('charge.')
        || type.startsWith('transfer.')
        || type.startsWith('v1.payment_intent')
        || type.startsWith('v1.charge.')
        || type.startsWith('v1.transfer');
}

function newPaymentIntakeDecision(env = process.env) {
    const value = env && typeof env.STRIPE_PAYMENTS_INTAKE === 'string' ? env.STRIPE_PAYMENTS_INTAKE.trim() : '';
    if (value === 'open') return { open: true, webhooksOpen: true, code: 'OPEN' };
    if (stripeTestBetaReady(env).open) return { open: true, webhooksOpen: true, code: 'STRIPE_TEST_BETA' };
    if (value === 'closed') return { open: false, webhooksOpen: true, code: 'PAYMENTS_INTAKE_CLOSED' };
    const secretKind = keyKind(env && env.STRIPE_SECRET_KEY, 'sk_test_', 'sk_live_');
    const liveProcess = secretKind === 'live' || (env && env.STRIPE_LIVE_ENABLED === 'true');
    if (liveProcess || value !== '') {
        return { open: false, webhooksOpen: true, code: 'PAYMENTS_INTAKE_CLOSED' };
    }
    return { open: true, webhooksOpen: true, code: 'OPEN' };
}

function liveTransferDecision(env = process.env, options = {}) {
    const secretKind = keyKind(env && env.STRIPE_SECRET_KEY, 'sk_test_', 'sk_live_');
    if (secretKind !== 'live') {
        return { ok: true, createTransfer: true, code: 'TEST_TRANSFERS_UNCHANGED' };
    }
    if (options && options.liveBeta === true) {
        return { ok: true, createTransfer: true, code: 'LIVE_BETA_TRANSFER' };
    }
    if (env && env.STRIPE_LIVE_TRANSFERS === 'open') {
        return { ok: true, createTransfer: true, code: 'LIVE_TRANSFERS_OPEN' };
    }
    return { ok: false, createTransfer: false, code: 'LIVE_TRANSFERS_CLOSED' };
}

function liveRefundDecision(env = process.env, livemode, options = {}) {
    const secretKind = keyKind(env && env.STRIPE_SECRET_KEY, 'sk_test_', 'sk_live_');
    if (secretKind === 'live') {
        if (livemode === false) {
            return { ok: false, createRefund: false, persist: false, code: 'STRIPE_MODE_MISMATCH' };
        }
        if (options && options.liveBeta === true && livemode === true) {
            return { ok: true, createRefund: true, persist: false, code: 'LIVE_BETA_REFUND' };
        }
        if (!env || env.STRIPE_LIVE_REFUNDS !== 'open') {
            return { ok: false, createRefund: false, persist: false, code: 'LIVE_REFUNDS_CLOSED' };
        }
        if (livemode !== true) {
            return { ok: false, createRefund: false, persist: false, code: 'PAYMENT_MODE_UNKNOWN' };
        }
        return { ok: true, createRefund: true, persist: false, code: 'LIVE_REFUNDS_OPEN' };
    }
    if (livemode === true) {
        return { ok: false, createRefund: false, persist: false, code: 'LIVE_REFUND_BLOCKED' };
    }
    return { ok: true, createRefund: false, persist: false, code: 'TEST_REFUNDS_UNCHANGED' };
}

function transferModeMatches(intentLivemode, secretKind) {
    if (secretKind !== 'test' && secretKind !== 'live') return { ok: false, code: 'STRIPE_MODE_UNKNOWN' };
    if (intentLivemode !== true && intentLivemode !== false) return { ok: false, code: 'PAYMENT_MODE_UNKNOWN' };
    if ((secretKind === 'live') !== (intentLivemode === true)) return { ok: false, code: 'STRIPE_MODE_MISMATCH' };
    return { ok: true, code: 'MATCH' };
}

// The secret and the Stripe account id must name the same test account. A live key never matches.
function secretOwnsAccount(secret, accountId) {
    const kind = keyKind(secret, 'sk_test_', 'sk_live_');
    if (kind !== 'test') return false;
    const body = /^sk_test_51([A-Za-z0-9]{8,})/.exec(String(secret || ''));
    const account = /^acct_1([A-Za-z0-9]{8,24})$/.exec(String(accountId || ''));
    if (!body || !account) return false;
    return body[1].startsWith(account[1]);
}

// Release may create a transfer only when the original PaymentIntent is visible
// on the same test secret that will create it, and that secret is not Live.
function platformSecretOwnsAccount(secret, accountId) {
    const kind = keyKind(secret, 'sk_test_', 'sk_live_');
    if (kind !== 'test' && kind !== 'live') return false;
    const body = new RegExp('^sk_' + kind + '_51([A-Za-z0-9]{8,})').exec(String(secret || ''));
    const account = /^acct_1([A-Za-z0-9]{8,24})$/.exec(String(accountId || ''));
    if (!body || !account) return false;
    return body[1].startsWith(account[1]);
}

function releaseUsesOriginAccount({ secretKind, intentRetrieved, intentLivemode, sameAccount, liveBeta }) {
    if (secretKind === 'live' || intentLivemode === true) {
        if (liveBeta !== true || secretKind !== 'live' || intentLivemode !== true) {
            return { ok: false, createTransfer: false, code: secretKind === 'live' && intentLivemode === true ? 'LIVE_TRANSFER_FORBIDDEN' : (liveBeta === true ? 'STRIPE_MODE_MISMATCH' : 'LIVE_TRANSFER_FORBIDDEN') };
        }
        if (intentRetrieved !== true) return { ok: false, createTransfer: false, code: 'PAYMENT_ACCOUNT_UNKNOWN' };
        if (sameAccount !== true) return { ok: false, createTransfer: false, code: 'STRIPE_ACCOUNT_MISMATCH' };
        return { ok: true, createTransfer: true, code: 'SAME_LIVE_ACCOUNT' };
    }
    if (secretKind !== 'test') return { ok: false, createTransfer: false, code: 'STRIPE_MODE_UNKNOWN' };
    if (intentRetrieved !== true || intentLivemode !== false) {
        return { ok: false, createTransfer: false, code: 'PAYMENT_ACCOUNT_UNKNOWN' };
    }
    if (sameAccount !== true) return { ok: false, createTransfer: false, code: 'STRIPE_ACCOUNT_MISMATCH' };
    return { ok: true, createTransfer: true, code: 'SAME_TEST_ACCOUNT' };
}

function acceptVerifiedWebhook(result, livemode) {
    const eventLivemode = Boolean(result && result.event && result.event.livemode);
    if (eventLivemode !== livemode) return { ok: false, code: 'STRIPE_MODE_MISMATCH' };
    return result;
}

function constructStripeWebhookEvent(stripe, rawBody, signature, env = process.env) {
    const payload = Buffer.isBuffer(rawBody) ? rawBody.toString('utf8') : String(rawBody || '');
    const livemode = payloadLivemode(payload);
    const classified = classifyWebhookPayload(payload);
    const secrets = webhookSigningSecrets(env, livemode, classified.kind === 'thin' ? 'thin' : 'snapshot');
    if (!stripe || !secrets.length) {
        return { ok: false, code: 'STRIPE_WEBHOOK_CONFIG_MISSING' };
    }
    let lastError = null;
    for (const secret of secrets) {
        try {
            if (classified.kind === 'thin') {
                if (typeof stripe.parseEventNotification !== 'function') {
                    return { ok: false, code: 'THIN_EVENT_UNSUPPORTED' };
                }
                const notification = stripe.parseEventNotification(payload, signature, secret);
                const related = notification && notification.related_object;
                const context = notification && notification.context ? String(notification.context) : null;
                return acceptVerifiedWebhook({
                    ok: true,
                    thin: true,
                    notification,
                    event: {
                        id: notification.id,
                        object: 'event',
                        type: notification.type,
                        livemode: Boolean(notification.livemode),
                        account: context,
                        context,
                        related_object: related || null,
                        thin: true,
                        data: { object: { id: related && related.id ? related.id : null } }
                    }
                }, livemode);
            }
            return acceptVerifiedWebhook({
                ok: true,
                thin: false,
                event: stripe.webhooks.constructEvent(rawBody, signature, secret)
            }, livemode);
        } catch (error) {
            lastError = error;
        }
    }
    return { ok: false, code: 'STRIPE_SIGNATURE_INVALID', error: lastError };
}

function paymentWritePaths() {
    return [
        '/v1/payments/create-milestone-intent',
        '/v1/payments/customer-session',
        '/v1/payments/saved-cards',
        '/v1/payments/refund-untransferred',
        '/v1/payments/post-transfer-refund-requests',
        '/v1/admin/post-transfer-refund-requests',
        '/v1/admin/post-transfer-refund-requests/:id/execute',
        '/v1/milestones/start-work',
        '/v1/milestones/submit-completion',
        '/v1/milestones/release-payment',
        '/v1/milestones/claim-transfer',
        '/v1/milestones/raise-dispute',
        '/v1/milestones/request-cancel',
        '/v1/milestones/decide-cancel',
        '/v1/payments/webhook',
        '/v1/webhooks/stripe',
        '/payments/webhook',
        '/webhooks/stripe'
    ];
}

function applyPaymentSucceeded(payment, intent) {
    // Défense en profondeur : un événement « succeeded » dont l'objet porte un autre statut n'a pas été confirmé par Stripe.
    // Un événement authentique est toujours « succeeded » ; l'absence de champ (objets réduits des tests) reste admise.
    if (intent && typeof intent.status === 'string' && intent.status !== 'succeeded') {
        return { ok: false, code: 'INTENT_NOT_SUCCEEDED' };
    }
    const charged = Number(intent?.amount);
    const expected = Number(payment?.customer_total_cents);
    if (!Number.isFinite(charged) || charged !== expected) return { ok: false, code: 'AMOUNT_MISMATCH' };
    const status = payment && payment.payment_status;
    if (status === 'REFUNDED' || status === 'PARTIALLY_REFUNDED' || status === 'DISPUTED') {
        return {
            ok: true,
            idempotent: true,
            apply: false,
            preserve_payment: true,
            preserve_transfer: true,
            payment_status: status,
            transfer_status: payment.transfer_status || null,
            milestone_status: null,
            stripe_charge_id: payment.stripe_charge_id || null,
            code: 'TERMINAL_PAYMENT_PRESERVED'
        };
    }
    if (status === 'SUCCEEDED') {
        return {
            ok: true,
            idempotent: true,
            payment_status: 'SUCCEEDED',
            transfer_status: payment.transfer_status || 'PENDING_VALIDATION',
            milestone_status: canWebhookFundMilestone(payment.milestone_status) ? 'FUNDED' : null,
            stripe_charge_id: persistableStripeChargeId(payment.stripe_charge_id, intent && intent.latest_charge),
            preserve_transfer: true
        };
    }
    return {
        ok: true,
        payment_status: 'SUCCEEDED',
        transfer_status: 'PENDING_VALIDATION',
        milestone_status: 'FUNDED',
        stripe_charge_id: persistableStripeChargeId(payment.stripe_charge_id, intent && intent.latest_charge)
    };
}

function applyChargeDisputeCreated(payment) {
    if (!payment) return { apply: false, action: 'ignore', createRefund: false, createReversal: false };
    if (payment.payment_status === 'DISPUTED') {
        return { apply: false, action: 'already', createRefund: false, createReversal: false };
    }
    if (payment.payment_status === 'REFUNDED') {
        return { apply: false, action: 'observe_refunded', createRefund: false, createReversal: false };
    }
    if (isRefundReservation(payment.stripe_refund_id)) {
        return {
            apply: true,
            action: 'freeze_refund_in_flight',
            payment_status: 'DISPUTED',
            freeze_transfer: true,
            createRefund: false,
            createReversal: false
        };
    }
    if (payment.transfer_status === 'TRANSFERRED' || payment.stripe_transfer_id) {
        return {
            apply: true,
            action: 'freeze_after_transfer',
            payment_status: 'DISPUTED',
            freeze_transfer: true,
            createRefund: false,
            createReversal: false
        };
    }
    return {
        apply: true,
        action: 'freeze',
        payment_status: 'DISPUTED',
        freeze_transfer: true,
        createRefund: false,
        createReversal: false
    };
}

function applyChargeDisputeUpdated(payment) {
    return applyChargeDisputeCreated(payment);
}

function applyChargeDisputeClosed(payment) {
    if (!payment) return { apply: false, action: 'ignore', createRefund: false, createReversal: false };
    return {
        apply: false,
        action: 'observe',
        payment_status: payment.payment_status || null,
        createRefund: false,
        createReversal: false,
        code: 'DISPUTE_CLOSE_REQUIRES_OPERATOR'
    };
}

function classifyStripeDbGap({ payment, request, listedReversals, listedRefunds }) {
    if (!payment) return { code: 'PAYMENT_MISSING', create: false };
    const reversals = listedReversals || [];
    const refunds = listedRefunds || [];
    if (payment.payment_status !== 'SUCCEEDED' && !payment.stripe_charge_id && payment.stripe_payment_intent_id) {
        return { code: 'INTENT_MAY_NEED_WEBHOOK', create: false };
    }
    if (payment.stripe_transfer_id && payment.transfer_status !== 'TRANSFERRED' && payment.transfer_status !== 'REVERSED' && payment.transfer_status !== 'PARTIALLY_REVERSED') {
        return { code: 'TRANSFER_DB_NOT_FINALIZED', create: false };
    }
    if (reversals.length === 1 && !isConfirmedReversalId(payment.stripe_reversal_id)) {
        return { code: 'REVERSAL_SQL_CONFIRM_MISSING', create: false, stripe_reversal_id: reversals[0].id };
    }
    if (refunds.length === 1 && !isConfirmedRefundId(payment.stripe_refund_id) && paymentHasTransfer(payment)) {
        return { code: 'REFUND_SQL_069_MISSING', create: false, stripe_refund_id: refunds[0].id };
    }
    if ((payment.reversal_lock || payment.refund_lock) && !request) {
        return { code: 'LOCK_KEPT_AFTER_TIMEOUT', create: false };
    }
    if (payment.stripe_reversal_id && reversals.length && reversals.every((row) => row.id !== payment.stripe_reversal_id)) {
        return { code: 'STRIPE_ID_FOREIGN', create: false };
    }
    return { code: 'CONSISTENT', create: false };
}

function financialAuditEvent(kind, fields) {
    const src = fields || {};
    return {
        kind: String(kind || 'financial'),
        at: src.at || new Date().toISOString(),
        payment_id: src.payment_id || null,
        request_id: src.request_id || null,
        operation_id: src.operation_id || null,
        stripe_pi: src.stripe_pi || src.stripe_payment_intent_id || null,
        stripe_charge: src.stripe_charge || src.stripe_charge_id || null,
        stripe_transfer: src.stripe_transfer || src.stripe_transfer_id || null,
        stripe_reversal: src.stripe_reversal || src.stripe_reversal_id || null,
        stripe_refund: src.stripe_refund || src.stripe_refund_id || null,
        sql_state: src.sql_state || null,
        error_code: src.error_code || null
    };
}

function webhookEventWriteRow(event) {
    const object = event && event.data ? event.data.object : null;
    return {
        stripe_event_id: event && event.id,
        event_type: event && event.type,
        status: 'processing',
        payload_summary: {
            object_id: object && object.id || null,
            object: object && object.object || null,
            amount: object && object.amount != null ? object.amount : null
        }
    };
}

function webhookEventLegacyPayloadRow(row) {
    return {
        stripe_event_id: row.stripe_event_id,
        event_type: row.event_type,
        status: row.status,
        payload: row.payload_summary
    };
}

function shouldFallbackWebhookPayloadColumn(error) {
    const message = String(error && error.message || '');
    return Boolean(error && (error.code === 'PGRST204' || /payload_summary/.test(message)));
}

function claimWebhookDecision(existing) {
    if (!existing) return { action: 'insert' };
    if (existing.status === 'processed') return { action: 'duplicate' };
    if (existing.status === 'failed' || existing.status === 'processing') return { action: 'retry' };
    // Rows written before the status column are already finished work.
    return { action: 'duplicate' };
}

function quoteFullyReleased(milestones) {
    return Array.isArray(milestones)
        && milestones.length > 0
        && milestones.every((milestone) => milestone && (milestone.status === 'RELEASED' || milestone.status === 'CANCELLED'));
}

const SETTLED_PAYMENT_STATUSES = new Set(['SUCCEEDED', 'PARTIALLY_REFUNDED', 'DISPUTED', 'REFUNDED']);

function serviceCentsFromAmount(amount) {
    const numStr = String(amount == null ? '' : amount).trim();
    if (!/^\d+(\.\d+)?$/.test(numStr)) {
        throw new Error('Montant de la partie illisible.');
    }
    const parts = numStr.split('.');
    const decimals = parts[1] || '';
    // A sub-cent amount would be charged truncated: refuse instead of rounding money silently.
    if (/[1-9]/.test(decimals.slice(2))) {
        throw new Error('Le montant de la partie dépasse le centime.');
    }
    const euros = BigInt(parts[0] || '0');
    const cents = BigInt(decimals.padEnd(2, '0').slice(0, 2) || '0');
    return euros * 100n + cents;
}

// Le calcul des commissions vit dans fee-policy.js (versionné, immuable). Rien n'est calculé ici avec un taux écrit en dur.
// La version vient TOUJOURS du devis (ou du paiement) concerné : une ligne sans version est v1_3_3, une version inconnue est refusée.
function calculateMilestonePricing(amount, feePolicyVersion) {
    const service_amount_cents = typeof amount === 'bigint' ? amount : serviceCentsFromAmount(amount);
    if (service_amount_cents <= 0n) {
        throw new Error('Le montant de la partie doit être supérieur à 0 centime.');
    }
    const priced = FEE_POLICY.calculate(service_amount_cents, feePolicyVersion);
    return {
        fee_policy_version: priced.fee_policy_version,
        service_amount_cents,
        customer_fee_cents: BigInt(priced.customer_fee_cents),
        customer_total_cents: BigInt(priced.customer_total_cents),
        provider_fee_cents: BigInt(priced.provider_fee_cents),
        provider_net_cents: BigInt(priced.provider_net_cents),
        lyann_revenue_cents: BigInt(priced.lyann_revenue_cents)
    };
}

function paymentAmountSnapshot(source, feePolicyVersionHint) {
    if (!source) return null;
    // La version vient de la ligne si elle la porte, sinon du devis (le garde-fou SQL impose paiement = devis), sinon v1_3_3.
    const version = FEE_POLICY.normalizeVersion(source.fee_policy_version != null ? source.fee_policy_version : feePolicyVersionHint);
    return {
        fee_policy_version: version,
        service_amount_cents: Number(source.service_amount_cents),
        customer_fee_cents: Number(source.customer_fee_cents),
        customer_total_cents: Number(source.customer_total_cents),
        provider_fee_cents: Number(source.provider_fee_cents),
        provider_net_cents: Number(source.provider_net_cents),
        lyann_revenue_cents: Number(source.lyann_revenue_cents)
    };
}

function resumePaymentDecision(payment) {
    if (!payment) return { action: 'create' };
    const settled = SETTLED_PAYMENT_STATUSES.has(payment.payment_status)
        || payment.transfer_status === 'TRANSFERRED'
        || Boolean(payment.stripe_transfer_id);
    if (settled) return { action: 'refuse', code: 'PAIEMENT_DEJA_SECURISE' };
    if (payment.stripe_payment_intent_id) return { action: 'reuse', code: 'EXISTING_INTENT' };
    if (payment.payment_status === 'CREATED' || payment.payment_status === 'REQUIRES_ACTION' || payment.payment_status === 'PROCESSING') {
        return { action: 'attach', code: 'ORPHAN_CREATED' };
    }
    return { action: 'refuse', code: 'PAIEMENT_DEJA_SECURISE' };
}

// Stripe keeps a declined or 3DS-failed PaymentIntent open (requires_payment_method).
// A retry must confirm that same intent: a second intent would leave two confirmable
// charges for one milestone.
const REUSABLE_INTENT_STATUSES = new Set(['requires_payment_method', 'requires_confirmation', 'requires_action']);
const CONFIRMING_INTENT_STATUSES = new Set(['processing', 'requires_capture', 'succeeded']);

function failedIntentRetryDecision(payment, intent, milestoneId, liveBeta) {
    if (!payment || !intent) return { action: 'block', code: 'PAIEMENT_A_VERIFIER' };
    if (intent.livemode === true && liveBeta !== true) return { action: 'block', code: 'STRIPE_MODE_MISMATCH' };
    const status = String(intent.status || '');
    if (CONFIRMING_INTENT_STATUSES.has(status)) return { action: 'wait', code: 'PAIEMENT_EN_CONFIRMATION' };
    if (status === 'canceled') return { action: 'create', code: 'PREVIOUS_INTENT_CANCELED' };
    if (!REUSABLE_INTENT_STATUSES.has(status)) return { action: 'block', code: 'PAIEMENT_A_VERIFIER' };
    const metadataMilestone = intent.metadata && intent.metadata.milestone_id;
    if (metadataMilestone && String(metadataMilestone) !== String(milestoneId)) {
        return { action: 'block', code: 'PAIEMENT_A_VERIFIER' };
    }
    const sameAmount = Number(intent.amount) === Number(payment.customer_total_cents)
        && String(intent.currency || '').toLowerCase() === 'eur';
    if (!sameAmount) return { action: 'block', code: 'AMOUNT_MISMATCH' };
    return { action: 'reuse', code: 'FAILED_INTENT_RETRY' };
}

function paymentIntentIdempotencyKey(milestoneId, paymentId) {
    return 'pi_milestone_' + String(milestoneId || '') + '_' + String(paymentId || '');
}

function legacyPaymentColumns(financials) {
    return {
        amount_gross_cents: Number(financials.customer_total_cents),
        amount_platform_fee_cents: Number(financials.lyann_revenue_cents),
        amount_provider_net_cents: Number(financials.provider_net_cents)
    };
}

const STAGING_V2_REF = 'tdktfbtqceldlaeqjtow';
const PRODUCTION_REF = 'gzispjfoywklpqatjyop';
const STAGING_RETURN_FALLBACK = 'http://127.0.0.1:8098/feed.html?action=finances&connect=return';
const PRODUCTION_RETURN_FALLBACK = 'https://lyann.app/';

function envSupabaseRef(env) {
    const raw = (env && (env.LYANN_SUPABASE_URL || env.SUPABASE_URL)) || '';
    try {
        return new URL(String(raw).replace(/\/$/, '')).hostname.replace(/\.supabase\.co$/i, '');
    } catch (_) {
        return '';
    }
}

function isStagingV2ReturnEnv(env) {
    return envSupabaseRef(env) === STAGING_V2_REF;
}

function stagingPublicOrigin(env) {
    const raw = String((env && env.LYANN_STAGING_PUBLIC_ORIGIN) || '').trim().replace(/\/$/, '');
    if (!raw) return '';
    try {
        const url = new URL(raw);
        const host = url.hostname.toLowerCase();
        if (url.protocol !== 'https:') return '';
        if (host === 'lyann.app' || host === 'www.lyann.app' || host === 'admin.lyann.app') return '';
        return url.origin;
    } catch (_) {
        return '';
    }
}

// Loopback browser origins exist for the local Staging test server only. They need an explicit opt-in that no hosted
// environment sets, and they stay refused on any Vercel runtime even if the flag leaked there.
function loopbackBrowserOrigin(origin, env) {
    if (!env || env.LYANN_ALLOW_LOOPBACK_ORIGINS !== '1' || env.VERCEL || env.VERCEL_ENV || env.VERCEL_URL) return false;
    let url;
    try {
        url = new URL(String(origin || ''));
    } catch (_) {
        return false;
    }
    if (url.username || url.password || url.protocol !== 'http:') return false;
    return url.hostname === '127.0.0.1' || url.hostname === 'localhost';
}

function stagingBrowserOriginAllowed(origin, env) {
    if (!origin) return true;
    const allowed = new Set([
        'capacitor://localhost',
        'ionic://localhost',
        'http://localhost',
        'https://localhost',
        'http://127.0.0.1:8098'
    ]);
    const pub = stagingPublicOrigin(env);
    if (pub) allowed.add(pub);
    if (env && (env.VERCEL_ENV === 'preview' || env.VERCEL_ENV === 'development')) {
        [env.VERCEL_URL, env.VERCEL_BRANCH_URL].forEach((host) => {
            const name = String(host || '').replace(/^https?:\/\//, '').replace(/\/$/, '');
            if (name && name.endsWith('.vercel.app')) allowed.add('https://' + name);
        });
    }
    return allowed.has(String(origin)) || loopbackBrowserOrigin(origin, env);
}

// Retour d'onboarding Connect du banc QA : une page statique servie par le backend QA lui-même (jamais lyann.app). Opt-in explicite,
// refusé hors de la cible QA (nouvelle Production Supabase), hors clés Stripe Test, sur tout runtime Vercel, et pour toute origine
// qui n'est pas une adresse IPv4 privée en http. Aucun paramètre venu du navigateur n'est repris dans l'URL, hormis return/refresh.
const QA_CONNECT_RETURN_REF = 'bmbmdnytctdxktwjmmqn';
const QA_CONNECT_RETURN_PATH = '/v1/qa/connect-return';

function qaConnectReturnOrigin(env) {
    const e = env || {};
    const raw = String(e.LYANN_QA_CONNECT_RETURN_ORIGIN || '').trim().replace(/\/$/, '');
    if (!raw) return '';
    if (e.VERCEL || e.VERCEL_ENV || e.VERCEL_URL) return '';
    if (envSupabaseRef(e) !== QA_CONNECT_RETURN_REF) return '';
    if (!/^sk_test_/.test(String(e.STRIPE_SECRET_KEY || '')) || e.STRIPE_LIVE_ENABLED) return '';
    let url;
    try { url = new URL(raw); } catch (_) { return ''; }
    if (url.protocol !== 'http:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) return '';
    if (!/^(10(\.\d{1,3}){3}|192\.168(\.\d{1,3}){2}|172\.(1[6-9]|2\d|3[01])(\.\d{1,3}){2})$/.test(url.hostname)) return '';
    return url.origin;
}

function qaConnectReturnUrl(value, env) {
    const origin = qaConnectReturnOrigin(env);
    if (!origin) return '';
    let mode = 'return';
    try { if (new URL(String(value || ''), 'https://x.invalid/').searchParams.get('connect') === 'refresh') mode = 'refresh'; } catch (_) { /* défaut */ }
    return origin + QA_CONNECT_RETURN_PATH + '?connect=' + mode;
}

function safeStripeReturnUrl(value, env) {
    const runtime = env || {};
    const qaReturn = qaConnectReturnUrl(value, runtime);
    if (qaReturn) return qaReturn;
    if (isStagingV2ReturnEnv(runtime)) {
        try {
            const url = new URL(String(value || STAGING_RETURN_FALLBACK));
            if (url.hostname === 'lyann.app' || url.hostname === 'www.lyann.app') {
                const mode = url.searchParams.get('connect') === 'refresh' ? 'refresh' : 'return';
                return 'http://127.0.0.1:8098/feed.html?action=finances&connect=' + mode;
            }
            const pub = stagingPublicOrigin(runtime);
            if (pub && url.origin === pub && (url.pathname === '/' || url.pathname === '/feed.html')) {
                const connect = url.searchParams.get('connect');
                if (!connect || connect === 'return' || connect === 'refresh') return url.toString();
            }
            const port = url.port || (url.protocol === 'http:' ? '80' : '443');
            const localOk = url.protocol === 'http:' && url.hostname === '127.0.0.1' && port === '8098';
            const nativeOk = url.protocol === 'capacitor:' || url.protocol === 'ionic:';
            if (localOk || nativeOk) return url.toString();
        } catch (_) {}
        return STAGING_RETURN_FALLBACK;
    }
    try {
        const url = new URL(String(value || PRODUCTION_RETURN_FALLBACK));
        const hostOk = url.protocol === 'https:' && (url.hostname === 'lyann.app' || url.hostname === 'www.lyann.app');
        const nativeOk = url.protocol === 'capacitor:' || url.protocol === 'ionic:';
        if (hostOk || nativeOk) return url.toString();
    } catch (_) {}
    return PRODUCTION_RETURN_FALLBACK;
}

// Confirmation à la source (opt-in, backend QA) : un événement signé n'est appliqué que s'il existe réellement chez Stripe, avec le même
// type et le même objet. Un secret de signature divulgué ne permet alors pas de fabriquer un événement financier : l'identifiant forgé
// n'existe pas dans le journal d'événements du compte. Erreur réseau => TEMPORARY (Stripe réessaiera) ; absence => UNCONFIRMED.
function webhookVerifyAtSourceEnabled(env = process.env) {
    return String(env && env.LYANN_WEBHOOK_VERIFY_AT_SOURCE || '') === '1';
}

async function confirmWebhookEventAtSource(stripe, event) {
    if (!event || typeof event.id !== 'string' || !/^evt_/.test(event.id)) return { ok: false, code: 'STRIPE_EVENT_UNCONFIRMED' };
    let remote;
    try {
        // Événements d'un compte connecté (account.updated, capability.updated, person.updated…) : l'événement vit dans ce compte, pas sur la plateforme.
        const connected = typeof event.account === 'string' && /^acct_[A-Za-z0-9]+$/.test(event.account) ? { stripeAccount: event.account } : undefined;
        remote = connected ? await stripe.events.retrieve(event.id, {}, connected) : await stripe.events.retrieve(event.id);
    } catch (error) {
        const status = Number(error && (error.statusCode || error.status));
        if (error && (error.code === 'resource_missing' || status === 404)) return { ok: false, code: 'STRIPE_EVENT_UNCONFIRMED' };
        return { ok: false, code: 'STRIPE_EVENT_CHECK_UNAVAILABLE', temporary: true };
    }
    const sameObject = (remote.data && remote.data.object && remote.data.object.id) === (event.data && event.data.object && event.data.object.id);
    if (!remote || remote.id !== event.id || remote.type !== event.type || Boolean(remote.livemode) !== Boolean(event.livemode) || !sameObject) {
        return { ok: false, code: 'STRIPE_EVENT_UNCONFIRMED' };
    }
    return { ok: true };
}

module.exports = {
    qaConnectReturnOrigin,
    qaConnectReturnUrl,
    QA_CONNECT_RETURN_PATH,
    PAYMENTS_COMING_SOON_MESSAGE,
    STRIPE_TEST_NOTICE,
    publicPaymentsClosed,
    dedicatedStripeTestEnv,
    stripeKeysForRuntime,
    liveArmingComplete,
    testConnectAccountForbiddenForLive,
    isStripeWebhookPath,
    isPublicPaymentPath,
    stripeTestBetaUserIds,
    stripeTestBetaReady,
    stripeTestBetaPartiesAllowed,
    LIVE_BETA_SERVICE_CEILING_CENTS,
    stripeLiveBetaUserIds,
    stripeLiveBetaPartiesAllowed,
    loadStripeLiveBetaAllowlist,
    userMayUseStripeLiveBeta,
    liveBetaMoneyDecision,
    eventDestinationEndpoint,
    liveWebhookEndpointReport,
    saintMartinDutchSideBlocked,
    loadStripeTestBetaAllowlist,
    userMayUseStripeTestBeta,
    publicPaymentAccess,
    inspectStripeEnv,
    LIVE_WEBHOOK_PLAN,
    liveActivationDecision,
    connectStatus,
    connectPayoutReady,
    connectAccountIdForMode,
    shouldCreateConnectAccount,
    connectAccountSavePlan,
    buildConnectAccountParams,
    buildAccountLinkParams,
    buildAccountUpdateLinkParams,
    lyanneurProfileIsPubliclyReachable,
    lyanneurProfileUrlForStripe,
    activityDescriptionFromServices,
    websiteRequirementStillDue,
    connectPrefillPlan,
    accountSessionForOwner,
    CONNECT_ACCOUNT_EVENT_TYPES,
    connectAccountIdFromEvent,
    payoutDecisionFromEvent,
    calculateMilestonePricing,
    paymentAmountSnapshot,
    resumePaymentDecision,
    failedIntentRetryDecision,
    paymentIntentIdempotencyKey,
    existingMilestoneTransferDecision,
    missionBlocksMoneyStep,
    disputeArrivedBeforeSettlement,
    fundedChargeTransferDecision,
    MISSION_CANCELLED_BODY,
    legacyPaymentColumns,
    quoteFullyReleased,
    providerCanBePaid,
    canDeclareWorkDone,
    canValidateRelease,
    canClaimTransfer,
    transferIdempotencyKey,
    transferLockAcquireFrom,
    transferLockAllows,
    planTransferLock,
    stripeTransferFailureAction,
    refundReservationId,
    isRefundReservation,
    refundIdempotencyKey,
    refundAmountFromPayment,
    planRefundLock,
    refundAccessDecision,
    stripeRefundFailureAction,
    reconcileRefundAfterFailure,
    refundReservePredicates,
    transferAcquirePredicates,
    financeLockPredicatesExclusive,
    refundTransferExclusion,
    POST_TRANSFER_REVERSAL_STATUSES,
    POST_TRANSFER_REFUND_STATUSES,
    POST_TRANSFER_REQUEST_STATUSES,
    postTransferFinancialExecutionEnabled,
    persistedRefundLedger,
    refundableCustomerCents,
    recoverableProviderNetCents,
    sumPaymentAdjustments,
    trustedRequestedCents,
    preparePostTransferRefundBreakdown,
    reversalReservationId,
    isReversalReservation,
    postTransferRefundReservationId,
    isPostTransferRefundReservation,
    isConfirmedRefundId,
    isConfirmedReversalId,
    reversalIdempotencyKey,
    postTransferRefundIdempotencyKey,
    planReversalLock,
    planPostTransferRefundLock,
    reconcileReversalAfterFailure,
    reconcilePostTransferRefundAfterFailure,
    applyTransferReversed,
    applyPostTransferChargeRefunded,
    reversalReservePredicates,
    postTransferRefundReservePredicates,
    sql067LockLimits,
    postTransferOperationExclusion,
    canApprovePostTransferRefund,
    postTransferRefundAccessDecision,
    postTransferRefundRequestDecision,
    postTransferRefundReplyDecision,
    postTransferRefundApproveDecision,
    paymentAdjustmentAppendRow,
    stableOperationId,
    reversalIdempotencyKeyForOperation,
    postTransferRefundIdempotencyKeyForOperation,
    postTransferOperationKeys,
    postTransferWebhookPersistEnabled,
    postTransferWebhookEvents,
    claimOpenPostTransferRequest,
    postTransferRefundRequestRow,
    postTransferDecisionHistoryEntry,
    postTransferRefundRejectDecision,
    postTransferRefundDecideDecision,
    claimPostTransferAdminDecision,
    forbidPreparedStripeInvoke,
    admitPostTransferExecution,
    claimPostTransferExecutionLock,
    prepareTransfersCreateReversal,
    prepareRefundsCreate,
    invokePreparedStripeCall,
    applyConfirmedFinancialCounters,
    postTransferExecutionCompleted,
    postTransferLedgerConsistent,
    postTransferConsistency,
    routePostTransferWebhook,
    postTransferWebhookPersistDecision,
    reversalIdFromStripeObject,
    raiseDisputeDecision,
    disputeDraftRow,
    resolveDisputeDecision,
    stripeChargeId,
    persistableStripeChargeId,
    canWebhookFundMilestone,
    applyPaymentRequiresAction,
    applyPaymentProcessing,
    applyPaymentFailed,
    applyChargeRefunded,
    webhookSigningSecrets,
    classifyWebhookPayload,
    thinMoneyEvent,
    enrichVerifiedThinEvent,
    newPaymentIntakeDecision,
    liveTransferDecision,
    liveRefundDecision,
    transferModeMatches,
    secretOwnsAccount,
    platformSecretOwnsAccount,
    releaseUsesOriginAccount,
    constructStripeWebhookEvent,
    webhookVerifyAtSourceEnabled,
    confirmWebhookEventAtSource,
    paymentWritePaths,
    alreadyTransferredPayment,
    cancellationHoldsFunds,
    releasePaymentDecision,
    classifyFinanceCircuit,
    admitStripeWebhookEvent,
    testWebhookFanoutRisk,
    evaluateTransfer,
    evaluateRefund,
    applyPaymentSucceeded,
    applyChargeDisputeCreated,
    applyChargeDisputeUpdated,
    applyChargeDisputeClosed,
    applyAccountUpdated,
    preTransferRefundExecutionEnabled,
    preTransferRefundClientOverride,
    preparePreTransferRefund,
    classifyPreTransferRefundBusiness,
    customerFeeRefundPolicy,
    optionARefundBreakdown,
    optionARefundAmountCents,
    preTransferRefundLedger,
    chargeRefundedPersistPatch,
    admitPreTransferRefundDispatch,
    classifyStripeDbGap,
    financialAuditEvent,
    webhookEventWriteRow,
    webhookEventLegacyPayloadRow,
    shouldFallbackWebhookPayloadColumn,
    claimWebhookDecision,
    safeStripeReturnUrl,
    stagingPublicOrigin,
    loopbackBrowserOrigin,
    stagingBrowserOriginAllowed,
    STAGING_V2_REF,
    PRODUCTION_REF,
    STAGING_RETURN_FALLBACK,
    PRODUCTION_RETURN_FALLBACK,
    isStagingV2ReturnEnv
};
