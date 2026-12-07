/**
 * Vercel Serverless Function Entrypoint for LYANN REST API
 *
 * This file is also the security gateway in front of the historical Express
 * application. Keep security decisions here fail-closed so legacy routes in
 * api/server.js cannot accidentally become reachable in production.
 *
 * IMPORTANT: This gateway is a containment layer, not a replacement for
 * removing legacy/mock code from api/server.js. Dead legacy code should be
 * deleted in a later cleanup after regression validation.
 */
const { createClient } = require('@supabase/supabase-js');
const { inspectStripeEnv, stagingBrowserOriginAllowed, publicPaymentsClosed, isStripeWebhookPath, isPublicPaymentPath, stripeTestBetaReady, publicPaymentAccess, stripeKeysForRuntime, loadStripeTestBetaAllowlist, stripeTestBetaUserIds, liveArmingComplete, loadStripeLiveBetaAllowlist, stripeLiveBetaUserIds } = require('./stripe-policy');
const { assertHostedIsolation, browserOriginAllowed, runtimeIdentity, hostedKind, rebuildBrowserOriginAllowed, rebuildStripeTestAllowed } = require('./runtime-isolation');
let expressApp = null;
function getExpressApp() {
    if (!expressApp) {
        expressApp = require('./server.js');
    }
    return expressApp;
}

const IS_VERCEL_PRODUCTION = process.env.VERCEL_ENV === 'production';
const IS_PRODUCTION = IS_VERCEL_PRODUCTION || process.env.NODE_ENV === 'production';
const LYANN_PRODUCTION_SUPABASE_HOST = 'gzispjfoywklpqatjyop.supabase.co';
const LYANN_STAGING_SUPABASE_HOST = 'tdktfbtqceldlaeqjtow.supabase.co';

function isStagingSupabaseConfigured() {
    const url = process.env.SUPABASE_URL || process.env.LYANN_SUPABASE_URL;
    if (!url) return false;
    try {
        return new URL(url).hostname === LYANN_STAGING_SUPABASE_HOST;
    } catch (e) {
        return false;
    }
}

const PRODUCTION_DISABLED_ROUTES = new Set([
    '/v1/auth/login',
    '/v1/members',
    '/v1/deals/lyanner',
    '/v1/payments/create-intent',
    '/v1/payments/validate-and-transfer',
    '/v1/payments/dispute'
]);

const PRODUCTION_FINANCIAL_ROUTES = new Set([
    '/v1/payments/config',
    '/v1/payments/create-milestone-intent',
    '/v1/payments/connect/account',
    '/v1/payments/connect/onboarding-link',
    '/v1/payments/connect/account-session',
    '/v1/payments/connect/express-dashboard-link',
    '/v1/payments/connect/status',
    '/v1/payments/connect/peer-status',
    '/v1/payments/refund-untransferred',
    '/v1/milestones/start-work',
    '/v1/milestones/submit-completion',
    '/v1/milestones/release-payment',
    '/v1/milestones/claim-transfer',
    '/v1/milestones/raise-dispute',
    '/v1/milestones/request-cancel',
    '/v1/milestones/decide-cancel'
]);

function normalizePathValue(value) {
    const raw = String(value || '').split('?')[0];
    if (!raw) return '';
    if (raw.startsWith('/api/v1')) return raw.slice(4);
    if (raw.startsWith('/api/admin')) return '/v1' + raw.slice(4);
    if (raw.startsWith('/api/') && !raw.startsWith('/api/v1')) return '/v1' + raw.slice(4);
    return raw;
}

function getCandidatePaths(req) {
    // Vercel rewrites may expose the original URL through different request
    // properties/headers depending on runtime. Security checks therefore
    // evaluate every available candidate rather than trusting a single field.
    const candidates = [
        req.url,
        req.originalUrl,
        req.headers['x-vercel-original-url'],
        req.headers['x-forwarded-uri'],
        req.headers['x-original-url']
    ];

    return [...new Set(candidates.map(normalizePathValue).filter(Boolean))];
}

function matchesAnyPath(paths, predicate) {
    return paths.some(predicate);
}

function isDisabledProductionRoute(path) {
    if (PRODUCTION_DISABLED_ROUTES.has(path)) return true;
    // Legacy member details endpoint, backed by static demo fixtures.
    if (/^\/v1\/members\/[^/]+$/.test(path)) return true;
    return false;
}

function isStripeWebhook(path) {
    return isStripeWebhookPath(path);
}

function isFinancialRoute(path) {
    return PRODUCTION_FINANCIAL_ROUTES.has(path) || isStripeWebhook(path);
}

function isMissionLifecycleRoute(path) {
    return path === '/v1/milestones/start-work'
        || path === '/v1/milestones/submit-completion'
        || path === '/v1/milestones/raise-dispute'
        || path === '/v1/milestones/request-cancel'
        || path === '/v1/milestones/decide-cancel';
}

async function bearerUserId(req) {
    const authHeader = req.headers.authorization || req.headers.Authorization || '';
    if (!authHeader.startsWith('Bearer ')) return null;
    const token = authHeader.slice('Bearer '.length).trim();
    if (!token) return null;
    const client = getAdminClient();
    if (!client) return null;
    try {
        const { data, error } = await client.auth.getUser(token);
        if (error || !data?.user?.id) return null;
        return data.user.id;
    } catch (_) {
        return null;
    }
}

function isProductionSupabaseConfigured() {
    const url = process.env.SUPABASE_URL;
    if (!url) return false;
    try {
        return new URL(url).hostname === LYANN_PRODUCTION_SUPABASE_HOST;
    } catch (e) {
        return false;
    }
}

function jsonError(res, status, code, message) {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    return res.end(JSON.stringify({ success: false, code, error: message }));
}

let adminClient = null;
function getAdminClient() {
    if (adminClient) return adminClient;

    const url = process.env.SUPABASE_URL;
    const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !serviceRoleKey) return null;

    adminClient = createClient(url, serviceRoleKey, {
        auth: { autoRefreshToken: false, persistSession: false }
    });
    return adminClient;
}

async function verifyAdminRequest(req) {
    const authHeader = req.headers.authorization || req.headers.Authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return { ok: false, status: 401, code: 'ADMIN_AUTH_REQUIRED' };
    }

    const client = getAdminClient();
    if (!client) {
        return { ok: false, status: 503, code: 'ADMIN_SECURITY_CONFIG_MISSING' };
    }

    const token = authHeader.slice('Bearer '.length).trim();
    const { data: authData, error: authError } = await client.auth.getUser(token);
    if (authError || !authData?.user?.id) {
        return { ok: false, status: 401, code: 'ADMIN_TOKEN_INVALID' };
    }

    const { data: member, error: memberError } = await client
        .from('admin_members')
        .select('user_id,status')
        .eq('user_id', authData.user.id)
        .eq('status', 'ACTIVE')
        .maybeSingle();

    if (memberError || !member) {
        return { ok: false, status: 403, code: 'ADMIN_ACCESS_DENIED' };
    }

    return { ok: true };
}

module.exports = async function lyannApiGateway(req, res) {
    const paths = getCandidatePaths(req);
    const origin = req.headers.origin;
    const hasDisabledRoute = matchesAnyPath(paths, isDisabledProductionRoute);
    const hasFinancialRoute = matchesAnyPath(paths, isFinancialRoute);
    const hasStripeWebhook = matchesAnyPath(paths, isStripeWebhook);
    const hasAdminRoute = paths.some(path => path === '/v1/admin' || path.startsWith('/v1/admin/'));

    // Native Capacitor WebViews send Origin: capacitor://localhost (or ionic://).
    // Requests with no Origin header remain allowed (non-browser / native HTTP).
    // Browser requests in production must originate from a LYANN-owned origin.
    if (IS_VERCEL_PRODUCTION && origin && !browserOriginAllowed(origin, process.env)) {
        return jsonError(res, 403, 'ORIGIN_NOT_ALLOWED', 'Origine non autorisée.');
    }

    // Cible rebuild (nouvelle Production, Preview isolée) : son propre déploiement seulement, jamais lyann.app.
    const IS_REBUILD = hostedKind(process.env) === 'rebuild';
    if (IS_REBUILD && origin && !rebuildBrowserOriginAllowed(origin, process.env)) {
        return jsonError(res, 403, 'REBUILD_ORIGIN_NOT_ALLOWED', 'Origine non autorisée pour la cible rebuild.');
    }

    if (!IS_VERCEL_PRODUCTION && isStagingSupabaseConfigured() && origin && !stagingBrowserOriginAllowed(origin, process.env)) {
        return jsonError(res, 403, 'STAGING_ORIGIN_NOT_ALLOWED', 'Origine non autorisée pour Staging.');
    }

    // Let legitimate browser preflights reach Express CORS only after the
    // production origin allowlist above has accepted them.
    if (paths.some((path) => path === '/v1/runtime/identity' || path === '/runtime/identity')) {
        const identity = runtimeIdentity(process.env);
        if (identity.production) {
            return jsonError(res, 503, 'RUNTIME_IDENTITY_PRODUCTION_HIDDEN', 'Identité runtime masquée hors Staging.');
        }
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        return res.end(JSON.stringify({
            success: identity.success,
            vercel_env: identity.vercel_env,
            kind: identity.kind,
            supabase_ref: identity.supabase_ref,
            isolation: identity.isolation,
            staging: identity.staging,
            rebuild: identity.rebuild,
            production: false,
            commit: identity.commit
        }));
    }

    if (req.method === 'OPTIONS') {
        return getExpressApp()(req, res);
    }

    const isolation = assertHostedIsolation(process.env);
    if (!isolation.ok && (hasFinancialRoute || hasAdminRoute || hasStripeWebhook || IS_REBUILD)) {
        return jsonError(res, 503, isolation.code, isolation.message);
    }

    // Aucun paiement sur la cible rebuild, même avec des clés de test : Stripe reste hors périmètre.
    if (IS_REBUILD && hasFinancialRoute && !rebuildStripeTestAllowed(process.env).allowed) {
        return jsonError(res, 403, 'REBUILD_PAYMENTS_DISABLED', 'Les paiements sont désactivés sur la cible rebuild.');
    }

    if (!IS_VERCEL_PRODUCTION && hasFinancialRoute && isProductionSupabaseConfigured()) {
        return jsonError(
            res,
            403,
            'PAYMENT_WRITES_BLOCKED_ON_PRODUCTION',
            'Écriture de paiement bloquée : cet environnement n’est pas la production Vercel et pointe vers le Supabase de production.'
        );
    }

    const stripeEnv = inspectStripeEnv(stripeKeysForRuntime(process.env));
    if (publicPaymentsClosed(process.env)) {
        const paymentPaths = paths.filter(isPublicPaymentPath);
        if (paymentPaths.length) {
            // Un en-tête qui ajoute un chemin de webhook ne doit pas ouvrir une route de paiement.
            const webhookOnly = paymentPaths.every(isStripeWebhookPath);
            let userId = null;
            let allowlist;
            let liveAllowlist;
            if (!webhookOnly && liveArmingComplete(process.env)) {
                userId = await bearerUserId(req);
                const stored = await loadStripeLiveBetaAllowlist(getAdminClient());
                liveAllowlist = Array.isArray(stored) ? stored : stripeLiveBetaUserIds(process.env);
            } else if (!webhookOnly && stripeTestBetaReady(process.env).open) {
                userId = await bearerUserId(req);
                const stored = await loadStripeTestBetaAllowlist(getAdminClient());
                allowlist = Array.isArray(stored) ? stored : stripeTestBetaUserIds(process.env);
            }
            const access = publicPaymentAccess(process.env, { webhook: webhookOnly, userId, allowlist, liveAllowlist });
            if (!access.allow) return jsonError(res, access.status, access.code, access.error);
        }
    }
    if (hasFinancialRoute && !matchesAnyPath(paths, isMissionLifecycleRoute) && process.env.STRIPE_LIVE_ENABLED !== 'true' && stripeEnv.liveBlocked) {
        return jsonError(res, 503, 'STRIPE_LIVE_DISABLED', 'Stripe Live est désactivé.');
    }
    if (hasFinancialRoute && (stripeEnv.secretKind === 'invalid' || stripeEnv.publishableKind === 'invalid')) {
        return jsonError(res, 503, 'STRIPE_KEY_INVALID', 'Configuration Stripe invalide.');
    }

    // Historical mock/demo endpoints must never be callable in production.
    if ((IS_PRODUCTION || IS_REBUILD) && hasDisabledRoute) {
        return jsonError(res, 410, 'LEGACY_ENDPOINT_DISABLED', 'Cette route historique est désactivée.');
    }

    // Any production financial path must have the trusted database credential.
    // This prevents api/server.js from silently falling back to anon privileges.
    if (IS_PRODUCTION && hasFinancialRoute && !process.env.SUPABASE_SERVICE_ROLE_KEY) {
        return jsonError(res, 503, 'FINANCIAL_DB_CONFIG_MISSING', 'Configuration financière indisponible.');
    }

    // Production must never use the historical mock Stripe branches.
    if (IS_PRODUCTION && hasFinancialRoute && !process.env.STRIPE_SECRET_KEY) {
        return jsonError(res, 503, 'STRIPE_CONFIG_MISSING', 'Configuration Stripe indisponible.');
    }

    // Webhooks are authoritative financial inputs. In production, accepting an
    // unsigned body because a secret is missing is forbidden: fail closed.
    if ((IS_PRODUCTION || IS_REBUILD || isStagingSupabaseConfigured()) && hasStripeWebhook) {
        if (!process.env.STRIPE_WEBHOOK_SECRET) {
            return jsonError(res, 503, 'STRIPE_WEBHOOK_CONFIG_MISSING', 'Configuration webhook Stripe incomplète.');
        }
        if (!req.headers['stripe-signature']) {
            return jsonError(res, 400, 'STRIPE_SIGNATURE_REQUIRED', 'Signature Stripe requise.');
        }
    }

    // Global admin boundary. Individual routes may require finer permissions,
    // but no /v1/admin route is allowed to rely solely on route-local hygiene.
    if ((IS_PRODUCTION || IS_REBUILD) && hasAdminRoute) {
        const admin = await verifyAdminRequest(req);
        if (!admin.ok) {
            const messages = {
                ADMIN_AUTH_REQUIRED: 'Authentification administrative requise.',
                ADMIN_TOKEN_INVALID: 'Jeton administrateur invalide ou expiré.',
                ADMIN_ACCESS_DENIED: 'Accès administrateur refusé.',
                ADMIN_SECURITY_CONFIG_MISSING: 'Configuration de sécurité administrateur indisponible.'
            };
            return jsonError(res, admin.status, admin.code, messages[admin.code]);
        }
    }

    // Restore the public /v1 path before Express sees the request.
    // Vercel rewrites `/v1/:path*` to `/api`, so req.url may be `/api` while
    // the original route lives in x-vercel-original-url / x-forwarded-uri.
    const original = paths.find((candidate) => candidate.startsWith('/v1/'));
    if (original) {
        const incomingQuery = String(req.url || '').includes('?')
            ? String(req.url).slice(String(req.url).indexOf('?'))
            : (original.includes('?') ? original.slice(original.indexOf('?')) : '');
        req.url = original.split('?')[0] + incomingQuery;
    }

    return getExpressApp()(req, res);
};
