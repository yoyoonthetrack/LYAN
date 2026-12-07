'use strict';

const { inspectStripeEnv, liveArmingComplete, loopbackBrowserOrigin } = require('./stripe-policy');

const PRODUCTION_REF = 'gzispjfoywklpqatjyop';
const STAGING_REF = 'tdktfbtqceldlaeqjtow';
// Nouvelle Production en reconstruction. Elle n'est acceptée que par la cible explicite LYANN_RUNTIME=rebuild,
// jamais par la Production Vercel, jamais par Staging.
const NEW_PRODUCTION_REF = 'bmbmdnytctdxktwjmmqn';

function supabaseRefFromUrl(value) {
    try {
        return new URL(String(value || '')).hostname.replace(/\.supabase\.co$/i, '');
    } catch (_) {
        return '';
    }
}

function jwtPayload(token) {
    try {
        const part = String(token || '').split('.')[1];
        if (!part) return null;
        const json = Buffer.from(part, 'base64url').toString('utf8');
        return JSON.parse(json);
    } catch (_) {
        return null;
    }
}

function cutoverArmed(env) {
    return String((env && env.LYANN_CUTOVER_NEW_PRODUCTION) || '') === '1';
}

function hostedKind(env) {
    const runtime = String((env && env.LYANN_RUNTIME) || '').toLowerCase();
    if (runtime === 'rebuild') return 'rebuild';
    if (runtime === 'staging') return 'staging';
    if (runtime === 'production') return 'production';
    if (env && env.VERCEL_ENV === 'production') return 'production';
    if (env && (env.VERCEL_ENV === 'preview' || env.VERCEL_ENV === 'development')) return 'preview';
    return '';
}

// Les paiements restent coupés sur la cible rebuild. Un essai Stripe Test ne s'ouvre que par un choix explicite, et seulement si TOUT est en mode test :
// drapeau LYANN_REBUILD_STRIPE_TEST=enabled, clés secrète ET publiable de test, secret de webhook présent, drapeau Live éteint.
// Sans ce drapeau (valeur par défaut), le comportement est inchangé : 403 REBUILD_PAYMENTS_DISABLED.
function rebuildStripeTestAllowed(env) {
    const e = env || {};
    if (String(e.LYANN_REBUILD_STRIPE_TEST || '') !== 'enabled') return { allowed: false, code: 'REBUILD_PAYMENTS_DISABLED' };
    if (String(e.STRIPE_LIVE_ENABLED || '') === 'true') return { allowed: false, code: 'REBUILD_PAYMENTS_DISABLED' };
    const stripe = inspectStripeEnv(e);
    if (stripe.mode !== 'test' || stripe.secretKind !== 'test' || stripe.publishableKind !== 'test' || !stripe.webhookPresent) {
        return { allowed: false, code: 'REBUILD_PAYMENTS_DISABLED' };
    }
    return { allowed: true, code: 'REBUILD_STRIPE_TEST' };
}

function assertHostedIsolation(env) {
    const kind = hostedKind(env || {});
    if (!kind) return { ok: true, code: 'LOCAL_UNSCOPED' };
    const ref = supabaseRefFromUrl((env && (env.SUPABASE_URL || env.LYANN_SUPABASE_URL)) || '');
    const stripe = inspectStripeEnv(env || {});
    const service = jwtPayload(env && env.SUPABASE_SERVICE_ROLE_KEY);
    const publicOrigin = String((env && env.LYANN_STAGING_PUBLIC_ORIGIN) || '');

    if (kind === 'rebuild') {
        if (env.VERCEL_ENV === 'production') {
            return { ok: false, code: 'REBUILD_ON_VERCEL_PRODUCTION', message: 'La cible rebuild est refusée sur la Production Vercel.' };
        }
        if (ref !== NEW_PRODUCTION_REF) {
            return { ok: false, code: 'REBUILD_WRONG_SUPABASE', message: 'La cible rebuild refuse tout Supabase autre que ' + NEW_PRODUCTION_REF + '.' };
        }
        if (stripe.mode === 'live' || stripe.secretKind === 'live' || stripe.publishableKind === 'live') {
            return { ok: false, code: 'REBUILD_STRIPE_LIVE', message: 'La cible rebuild refuse Stripe Live.' };
        }
        if (service && service.ref !== NEW_PRODUCTION_REF) {
            return { ok: false, code: 'SERVICE_ROLE_REF_MISMATCH', message: 'La clé service ne correspond pas à la nouvelle Production.' };
        }
        if (service && service.role !== 'service_role') {
            return { ok: false, code: 'SERVICE_ROLE_REF_MISMATCH', message: 'La clé service n’a pas le rôle service_role.' };
        }
        const rebuildOrigin = String((env && env.LYANN_REBUILD_PUBLIC_ORIGIN) || '');
        if (/(^|\.)lyann\.app/i.test(rebuildOrigin.replace(/^https?:\/\//i, ''))) {
            return { ok: false, code: 'REBUILD_ORIGIN_IS_PRODUCTION', message: 'L’origine publique rebuild ne peut pas être lyann.app.' };
        }
        return { ok: true, code: 'REBUILD_ISOLATED' };
    }

    if (kind === 'staging' || kind === 'preview') {
        if (ref !== STAGING_REF) {
            return { ok: false, code: 'STAGING_POINTS_AT_PRODUCTION', message: 'Staging refuse un Supabase autre que tdktfbtqceldlaeqjtow.' };
        }
        if (stripe.mode === 'live' || stripe.secretKind === 'live' || stripe.publishableKind === 'live') {
            return { ok: false, code: 'STAGING_STRIPE_LIVE', message: 'Staging refuse Stripe Live.' };
        }
        if (service && service.ref && service.ref !== STAGING_REF) {
            return { ok: false, code: 'SERVICE_ROLE_REF_MISMATCH', message: 'La clé service Staging ne correspond pas au projet Staging.' };
        }
        if (service && service.role && service.role !== 'service_role') {
            return { ok: false, code: 'SERVICE_ROLE_REF_MISMATCH', message: 'La clé service Staging n’a pas le rôle service_role.' };
        }
        if (/lyann\.app/i.test(publicOrigin) && !/^https:\/\/staging\.lyann\.app$/i.test(publicOrigin)) {
            return { ok: false, code: 'STAGING_ORIGIN_IS_PRODUCTION', message: 'L’origine publique Staging ne peut pas être lyann.app.' };
        }
        return { ok: true, code: 'STAGING_ISOLATED' };
    }

    if (ref === STAGING_REF) {
        return { ok: false, code: 'PRODUCTION_POINTS_AT_STAGING', message: 'Production refuse le Supabase Staging.' };
    }
    if (cutoverArmed(env) && ref === NEW_PRODUCTION_REF) {
        if ((String(env.STRIPE_LIVE_ENABLED || '') === 'true' || stripe.mode === 'live') && !liveArmingComplete(env)) {
            return { ok: false, code: 'CUTOVER_STRIPE_LIVE', message: 'La bascule refuse une activation Stripe Live incomplète.' };
        }
        if (service && (service.ref !== NEW_PRODUCTION_REF || service.role !== 'service_role')) {
            return { ok: false, code: 'SERVICE_ROLE_REF_MISMATCH', message: 'La clé service ne correspond pas à la nouvelle Production.' };
        }
        if (publicOrigin) {
            return { ok: false, code: 'PRODUCTION_HAS_STAGING_ORIGIN', message: 'Production ne doit pas porter LYANN_STAGING_PUBLIC_ORIGIN.' };
        }
        return { ok: true, code: 'CUTOVER_NEW_PRODUCTION' };
    }
    if (ref && ref !== PRODUCTION_REF) {
        return { ok: false, code: 'PRODUCTION_SUPABASE_UNEXPECTED', message: 'Production refuse un projet Supabase inconnu.' };
    }
    if (publicOrigin) {
        return { ok: false, code: 'PRODUCTION_HAS_STAGING_ORIGIN', message: 'Production ne doit pas porter LYANN_STAGING_PUBLIC_ORIGIN.' };
    }
    return { ok: true, code: 'PRODUCTION_ISOLATED' };
}

function runtimeIdentity(env) {
    const isolation = assertHostedIsolation(env || {});
    const ref = supabaseRefFromUrl((env && (env.SUPABASE_URL || env.LYANN_SUPABASE_URL)) || '');
    return {
        success: isolation.ok,
        vercel_env: (env && env.VERCEL_ENV) || null,
        kind: hostedKind(env || {}),
        supabase_ref: ref || null,
        isolation: isolation.code,
        production: ref === PRODUCTION_REF,
        staging: ref === STAGING_REF,
        rebuild: ref === NEW_PRODUCTION_REF,
        commit: (env && (env.VERCEL_GIT_COMMIT_SHA || env.LYANN_RELEASE_SHA)) || null
    };
}

function stagingPreviewOrigin(origin) {
    let url;
    try {
        url = new URL(String(origin || ''));
    } catch (_) {
        return false;
    }
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return false;
    if (url.pathname !== '/' || url.search || url.hash) return false;
    // Preview deployments of lyann-staging-preview on the yoyo-d85d team.
    // The deployment id changes; the project and team do not. Origin is not authentication.
    return /^lyann-staging-preview-[a-z0-9-]+-yoyo-d85d\.vercel\.app$/i.test(url.hostname);
}

function browserOriginAllowed(origin, env) {
    if (!origin) return true;
    const known = new Set([
        'https://lyann.app',
        'https://www.lyann.app',
        'https://admin.lyann.app',
        'capacitor://localhost',
        'ionic://localhost',
        'http://localhost',
        'https://localhost'
    ]);
    if (known.has(origin)) return true;
    // Recette web du build iOS 28 : une origine exacte, jamais un motif.
    if (origin === 'https://lyann-rebuild-preview-fqyd5vvel-yoyo-d85d.vercel.app') return true;
    const ref = supabaseRefFromUrl((env && (env.SUPABASE_URL || env.LYANN_SUPABASE_URL)) || '');
    if (ref !== STAGING_REF) return false;
    return origin === 'https://staging.lyann.app' || stagingPreviewOrigin(origin) || loopbackBrowserOrigin(origin, env);
}

// Origines navigateur d'une Preview rebuild : son propre déploiement Vercel (hôtes posés par Vercel) et l'origine
// déclarée explicitement. Jamais lyann.app, ni ses sous-domaines.
//
// Coque native (QA uniquement) : Capacitor envoie Origin: capacitor://localhost (iOS) ou https://localhost (Android, androidScheme https).
// Elles ne sont admises que sur demande explicite (LYANN_REBUILD_NATIVE_ORIGINS=enabled, posé par le backend de test local) et seulement
// ces trois valeurs exactes. Par défaut : refusées. Une origine n'est PAS une preuve d'authentification : les contrôles de session,
// d'autorisation et de rôle de chaque route restent entiers.
const NATIVE_SHELL_ORIGINS = new Set(['capacitor://localhost', 'ionic://localhost', 'https://localhost']);
function rebuildBrowserOriginAllowed(origin, env) {
    if (!origin) return true;
    if (NATIVE_SHELL_ORIGINS.has(String(origin)) && String((env && env.LYANN_REBUILD_NATIVE_ORIGINS) || '') === 'enabled') return true;
    let url;
    try {
        url = new URL(String(origin));
    } catch (_) {
        return false;
    }
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.pathname !== '/' || url.search || url.hash) return false;
    if (/(^|\.)lyann\.app$/i.test(url.hostname)) return false;
    const allowed = new Set();
    const declared = String((env && env.LYANN_REBUILD_PUBLIC_ORIGIN) || '').replace(/\/$/, '');
    if (declared) allowed.add(declared);
    [env && env.VERCEL_URL, env && env.VERCEL_BRANCH_URL].forEach((host) => {
        const name = String(host || '').replace(/^https?:\/\//, '').replace(/\/$/, '');
        if (name.endsWith('.vercel.app')) allowed.add('https://' + name);
    });
    return allowed.has(url.origin);
}

module.exports = {
    PRODUCTION_REF,
    STAGING_REF,
    NEW_PRODUCTION_REF,
    rebuildBrowserOriginAllowed,
    hostedKind,
    assertHostedIsolation,
    rebuildStripeTestAllowed,
    runtimeIdentity,
    jwtPayload,
    browserOriginAllowed,
    stagingPreviewOrigin
};
