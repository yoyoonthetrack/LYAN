'use strict';
// Contrôles de la Preview Vercel de la nouvelle Production (cible LYANN_RUNTIME=rebuild), sans réseau ni git.
// Ils tournent dans le conteneur de build Vercel et dans les tests. Aucun message n'imprime de valeur.
const fs = require('fs');
const path = require('path');
const base = require('./package-integrity');

const REBUILD_REF = 'bmbmdnytctdxktwjmmqn';
const PRODUCTION_REF = 'gzispjfoywklpqatjyop';
const STAGING_REF = 'tdktfbtqceldlaeqjtow';
const PROJECT_NAME = 'lyann-rebuild-preview';
// Un déploiement Preview reçoit une URL propre : lyann-rebuild-preview-<id>-<équipe>.vercel.app. Jamais un domaine personnalisé.
const PREVIEW_HOST = /^lyann-rebuild-preview-[a-z0-9-]+-yoyo-d85d\.vercel\.app$/;
const STRIPE_NAMES = ['STRIPE_SECRET_KEY', 'STRIPE_PUBLISHABLE_KEY', 'STRIPE_WEBHOOK_SECRET', 'STRIPE_LIVE_ENABLED'];
const BROWSER_VISIBLE = ['LYANN_SUPABASE_URL', 'SUPABASE_URL', 'LYANN_SUPABASE_ANON_KEY', 'SUPABASE_ANON_KEY'];

function jwtClaims(token) {
    try { return JSON.parse(Buffer.from(String(token).split('.')[1], 'base64url').toString('utf8')); } catch (_) { return {}; }
}

const isJwt = (value) => /^eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}$/.test(String(value || ''));

/** Clé publique du navigateur : un JWT anon de la nouvelle Production, ou une clé publiable. Jamais une clé secrète. */
function browserKeyProblem(value) {
    if (isJwt(value)) {
        const claims = jwtClaims(value);
        if (claims.role !== 'anon') return 'la clé injectée au navigateur n\'est pas une clé anon';
        if (claims.ref !== REBUILD_REF) return 'clé anonyme d\'un autre projet que la nouvelle Production';
        return '';
    }
    if (/^sb_publishable_[A-Za-z0-9_-]{16,}$/.test(String(value || ''))) return '';
    return 'la clé injectée au navigateur n\'est ni un JWT anon ni une clé publiable';
}

/** Clé serveur : sb_secret_… ou JWT service_role de la nouvelle Production. Jamais une clé publique. */
function serverKeyProblem(value) {
    if (/^sb_secret_[A-Za-z0-9_-]{16,}$/.test(String(value || ''))) return '';
    if (isJwt(value)) {
        const claims = jwtClaims(value);
        if (claims.role !== 'service_role') return 'la clé serveur n\'a pas le rôle service_role';
        if (claims.ref !== REBUILD_REF) return 'clé serveur d\'un autre projet que la nouvelle Production';
        return '';
    }
    return 'la clé serveur n\'est ni sb_secret_ ni un JWT service_role';
}

/** Problèmes qui rendent un build de la Preview rebuild dangereux. Liste vide = configuration cohérente. */
function rebuildPreviewEnvProblems(env) {
    const problems = [];
    const get = (...names) => names.map((n) => String(env[n] || '').trim()).filter(Boolean);
    const only = (label, values, expected) => {
        if (!values.length) { problems.push(`${label} absent`); return; }
        for (const value of values) if (value !== expected) problems.push(`${label} incohérent`);
    };
    if (env.VERCEL_ENV !== 'preview') problems.push('VERCEL_ENV doit être preview');
    if (String(env.LYANN_RUNTIME || '').toLowerCase() !== 'rebuild') problems.push('LYANN_RUNTIME doit être rebuild');
    if (env.VERCEL_PROJECT_NAME !== PROJECT_NAME) problems.push('projet Vercel inattendu');
    if (env.LYANN_VERCEL_CLI_DEPLOY !== '1') problems.push('LYANN_VERCEL_CLI_DEPLOY doit valoir 1 (publication par le script uniquement)');
    if (String(env.LYANN_CUTOVER_NEW_PRODUCTION || '').trim()) problems.push('LYANN_CUTOVER_NEW_PRODUCTION est réservé à la bascule du domaine, pas à la Preview');
    const host = String(env.VERCEL_URL || '').replace(/^https?:\/\//, '').replace(/\/$/, '').toLowerCase();
    if (!PREVIEW_HOST.test(host)) problems.push('VERCEL_URL n\'est pas une URL de la Preview rebuild');

    only('URL Supabase', get('LYANN_SUPABASE_URL', 'SUPABASE_URL').map((u) => u.replace(/\/$/, '')), `https://${REBUILD_REF}.supabase.co`);
    only('verrou Supabase (LYANN_E2E_WRITE_PROJECT_REF)', get('LYANN_E2E_WRITE_PROJECT_REF'), REBUILD_REF);
    const lock = get('LYANN_SUPABASE_LOCK');
    if (lock.length) only('verrou Supabase (LYANN_SUPABASE_LOCK)', lock, REBUILD_REF);

    // Le serveur lit SUPABASE_ANON_KEY (client Supabase au nom de l'utilisateur) ; le navigateur reçoit l'une ou l'autre au build.
    if (!String(env.SUPABASE_ANON_KEY || '').trim()) problems.push('SUPABASE_ANON_KEY absente (client serveur au nom de l\'utilisateur)');
    const anons = get('LYANN_SUPABASE_ANON_KEY', 'SUPABASE_ANON_KEY');
    if (!anons.length) problems.push('clé publique Supabase absente');
    for (const anon of anons) {
        const problem = browserKeyProblem(anon);
        if (problem) problems.push(problem);
    }
    const serverKey = String(env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
    if (!serverKey) problems.push('clé serveur Supabase absente');
    else {
        const problem = serverKeyProblem(serverKey);
        if (problem) problems.push(problem);
        if (anons.includes(serverKey)) problems.push('la clé serveur est identique à la clé du navigateur');
    }
    // Aucune autre référence : ni l'ancienne Production, ni Staging, dans ce qui touche Supabase ou l'origine.
    for (const name of [...BROWSER_VISIBLE, 'SUPABASE_SERVICE_ROLE_KEY', 'LYANN_REBUILD_PUBLIC_ORIGIN', 'LYANN_E2E_WRITE_PROJECT_REF', 'LYANN_SUPABASE_LOCK']) {
        const value = String(env[name] || '');
        if (value.includes(PRODUCTION_REF)) problems.push(`${name} référence l'ancienne Production`);
        if (value.includes(STAGING_REF)) problems.push(`${name} référence Staging`);
    }
    const origin = String(env.LYANN_REBUILD_PUBLIC_ORIGIN || '').trim();
    if (origin) {
        const originHost = origin.replace(/^https?:\/\//i, '').replace(/\/$/, '').toLowerCase();
        if (/(^|\.)lyann\.app$/.test(originHost)) problems.push('origine publique de Production');
        else if (!PREVIEW_HOST.test(originHost)) problems.push('origine publique rebuild : ni une Preview rebuild ni vide');
    }
    // Aucun paiement : pas une clé de test, pas de webhook, et jamais Live. Les routes financières sont fermées par la passerelle.
    // Exception unique et explicite : LYANN_REBUILD_STRIPE_TEST=enabled ouvre un essai Stripe TEST (clés de test, secret de webhook, Live éteint).
    const stripeTestOptIn = String(env.LYANN_REBUILD_STRIPE_TEST || '') === 'enabled';
    for (const name of STRIPE_NAMES) if (/^(sk|pk|rk)_live_/.test(String(env[name] || ''))) problems.push(`${name} : clé Stripe Live refusée`);
    if (!stripeTestOptIn) {
        for (const name of STRIPE_NAMES) if (String(env[name] || '').trim()) problems.push(`${name} ne doit pas être défini sur la cible rebuild`);
    } else {
        const shape = { STRIPE_SECRET_KEY: /^sk_test_[A-Za-z0-9]{8,}$/, STRIPE_PUBLISHABLE_KEY: /^pk_test_[A-Za-z0-9]{8,}$/, STRIPE_WEBHOOK_SECRET: /^whsec_[A-Za-z0-9]{8,}$/ };
        for (const [name, pattern] of Object.entries(shape)) {
            if (!pattern.test(String(env[name] || '').trim())) problems.push(`${name} : un essai Stripe Test exige une valeur de test valide`);
        }
        if (String(env.STRIPE_LIVE_ENABLED || '').trim() && String(env.STRIPE_LIVE_ENABLED).trim() !== 'false') problems.push('STRIPE_LIVE_ENABLED ne doit pas être activé sur la cible rebuild');
    }
    if (!/^[0-9a-f]{40}$/.test(String(env.LYANN_RELEASE_SHA || ''))) problems.push('LYANN_RELEASE_SHA absent ou invalide');
    return problems;
}

/** Après le build HTML : chaque page qui charge api-client.js porte le verrou rebuild, et rien d'autre. */
function builtHtmlProblems(root) {
    const problems = [];
    let checked = 0;
    for (const file of fs.readdirSync(root).filter((f) => f.endsWith('.html')).sort()) {
        const html = fs.readFileSync(path.join(root, file), 'utf8');
        if (html.includes(PRODUCTION_REF)) problems.push(`${file} : référence à l'ancienne Production`);
        if (html.includes(STAGING_REF)) problems.push(`${file} : référence Staging`);
        if (/SERVICE_ROLE_KEY|sb_secret_/i.test(html)) problems.push(`${file} : clé serveur dans une page`);
        for (const token of html.match(/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/g) || []) {
            const claims = jwtClaims(token);
            if (claims.role && claims.role !== 'anon') problems.push(`${file} : jeton ${claims.role} dans une page`);
            if (claims.ref && claims.ref !== REBUILD_REF) problems.push(`${file} : jeton d'un autre projet`);
        }
        if (!html.includes('api-client.js')) continue;
        checked += 1;
        if (!html.includes(`window.LYANN_SUPABASE_LOCK="${REBUILD_REF}"`)) problems.push(`${file} : verrou rebuild absent`);
        if (!html.includes(`window.LYANN_SUPABASE_URL="https://${REBUILD_REF}.supabase.co"`)) problems.push(`${file} : URL Supabase rebuild absente`);
        // Même origine : les appels /v1 restent sur la Preview elle-même, jamais sur un autre hôte.
        const backend = /window\.LYANN_BACKEND_ORIGIN="([^"]*)"/.exec(html);
        if (!backend || backend[1] !== '') problems.push(`${file} : l'origine API doit rester vide (même origine)`);
    }
    if (!checked) problems.push('aucune page ne charge api-client.js');
    return { problems, checked };
}

/**
 * Politique de cible pour scripts/vercel-target-gate.js : le projet rebuild est le seul « autorisé », et le projet
 * Staging devient un projet interdit, au même titre que la Production.
 */
function rebuildTargetPolicy(stagingPolicy, rebuildConfig) {
    const ids = rebuildConfig.projectId ? [rebuildConfig.projectId] : [];
    return {
        ...stagingPolicy,
        productionProjectIds: [...new Set([...(stagingPolicy.productionProjectIds || []), ...(stagingPolicy.stagingProjectIds || [])])],
        productionProjectNames: [...new Set([...(stagingPolicy.productionProjectNames || []), ...(stagingPolicy.stagingProjectNames || [])])],
        productionDomains: stagingPolicy.productionDomains || [],
        stagingProjectIds: ids,
        stagingProjectNames: [rebuildConfig.projectName || PROJECT_NAME],
        stagingSupabaseRef: REBUILD_REF
    };
}

module.exports = {
    REBUILD_REF,
    PROJECT_NAME,
    PREVIEW_HOST,
    STRIPE_NAMES,
    browserKeyProblem,
    serverKeyProblem,
    rebuildPreviewEnvProblems,
    builtHtmlProblems,
    rebuildTargetPolicy,
    verifyMapAssets: base.verifyMapAssets,
    verifyPackage: (root, sha) => base.verifyPackage(root, sha, { shippedConfigFile: 'vercel.rebuild-preview.json' })
};
