'use strict';

/*
 * Isolation du Stripe Test QA par rapport aux environnements historiques LYANN.
 *
 * Un compte (ou « sandbox ») Stripe de test reçoit TOUS ses événements sur TOUS ses endpoints de webhook : un paiement QA y
 * déclencherait aussi les endpoints de l'ancien Staging. Ce module décide, sans rien écrire chez Stripe (lectures seules), si le compte
 * visé par les clés est un compte QA indépendant :
 *   - le compte n'est pas l'un des comptes historiques (liste ci-dessous) ;
 *   - la clé secrète, la clé publiable et le profil du Stripe CLI appartiennent au même compte ;
 *   - le secret de webhook saisi est celui de la session `stripe listen` de CE compte ;
 *   - aucun endpoint de webhook (v1) ni destination d'événements (v2) ACTIF ne vise un domaine historique LYANN.
 * Rien n'est modifié ni désactivé : un endpoint historique actif est un refus de démarrer, jamais une correction automatique.
 */

const { execFileSync } = require('child_process');
const crypto = require('crypto');

// Comptes Stripe de test historiques (ancien Staging). Le backend QA refuse de s'y brancher.
const HISTORIC_STRIPE_ACCOUNT_IDS = ['acct_1U1RkJLqYzmscXLu'];
const HISTORIC_SUPABASE_REFS = ['gzispjfoywklpqatjyop', 'tdktfbtqceldlaeqjtow'];
const DEFAULT_CLI_PROFILE = 'lyann-qa';

function hostOf(url) {
    try { return new URL(String(url)).hostname.toLowerCase(); } catch (_) { return ''; }
}

// Domaine historique : lyann.app et ses sous-domaines, tout hôte contenant « lyann » (aperçus Vercel compris), anciennes bases Supabase.
function isHistoricWebhookUrl(url) {
    const host = hostOf(url);
    if (!host) return true; // URL illisible : par prudence, traitée comme historique
    if (host === 'lyann.app' || host.endsWith('.lyann.app')) return true;
    if (host.includes('lyann')) return true;
    return HISTORIC_SUPABASE_REFS.some((ref) => host === ref + '.supabase.co' || host.startsWith(ref + '.'));
}

function describe(url) {
    const host = hostOf(url);
    return host || '(URL illisible)';
}

// Entrées : endpoints v1 (webhookEndpoints.list().data) et destinations v2 (type webhook_endpoint). Seuls les ACTIFS comptent.
function webhookEndpointProblems(endpointsV1, destinationsV2) {
    const problems = [];
    for (const e of endpointsV1 || []) {
        if (e && e.status === 'enabled' && isHistoricWebhookUrl(e.url)) problems.push('webhook actif vers un domaine historique : ' + describe(e.url) + ' (' + String(e.id).slice(0, 11) + '…)');
    }
    for (const d of destinationsV2 || []) {
        if (!d || d.status !== 'enabled' || d.type !== 'webhook_endpoint') continue;
        const url = d.webhook_endpoint && d.webhook_endpoint.url;
        if (isHistoricWebhookUrl(url)) problems.push('destination d\'événements active vers un domaine historique : ' + describe(url) + ' (' + String(d.id).slice(0, 11) + '…)');
    }
    return problems;
}

// Les clés sk_test_51… / pk_test_51… commencent par l'identifiant du compte : « 51 » + acct_ sans « acct_1 ».
function keyAccountSuffix(key) {
    return /^(?:sk|pk|rk)_test_51[A-Za-z0-9]{10,}/.test(String(key || '')) ? String(key).replace(/^(?:sk|pk|rk)_test_51/, '') : '';
}

function keyBelongsToAccount(key, accountId) {
    const expected = accountSuffix(accountId);
    const body = keyAccountSuffix(key);
    return Boolean(expected) && Boolean(body) && body.startsWith(expected);
}

function accountSuffix(accountId) {
    const m = /^acct_1([A-Za-z0-9]{10,24})$/.exec(String(accountId || ''));
    return m ? m[1] : '';
}

function sameDigest(a, b) {
    const ha = crypto.createHash('sha256').update(String(a || '')).digest();
    const hb = crypto.createHash('sha256').update(String(b || '')).digest();
    return Boolean(a) && Boolean(b) && crypto.timingSafeEqual(ha, hb);
}

// Pure : compare les identités. `accountId` vient de Stripe (clé secrète), `cli` du profil CLI dédié.
function identityProblems({ env, accountId, cli }) {
    const problems = [];
    const e = env || {};
    if (!/^acct_[A-Za-z0-9]+$/.test(String(accountId || ''))) return ['compte Stripe de la clé secrète illisible'];
    if (HISTORIC_STRIPE_ACCOUNT_IDS.includes(accountId)) problems.push('la clé secrète appartient à un compte Stripe historique (' + accountId + ') : un sandbox QA distinct est exigé');
    if (!keyAccountSuffix(e.STRIPE_PUBLISHABLE_KEY)) problems.push('la clé publiable ne permet pas d\'identifier son compte (format inattendu) : saisir la clé publiable du même sandbox');
    else if (!keyBelongsToAccount(e.STRIPE_PUBLISHABLE_KEY, accountId)) problems.push('la clé publiable appartient à un autre compte Stripe que la clé secrète');
    if (!keyBelongsToAccount(e.STRIPE_SECRET_KEY, accountId)) problems.push('la clé secrète ne correspond pas au compte annoncé par Stripe');
    if (!cli || !cli.accountId) problems.push('profil du Stripe CLI « ' + DEFAULT_CLI_PROFILE + ' » illisible : exécuter stripe login -p ' + DEFAULT_CLI_PROFILE + ' dans le sandbox QA');
    else {
        if (cli.accountId !== accountId) problems.push('le profil du Stripe CLI (' + cli.accountId + ') n\'est pas le compte des clés (' + accountId + ')');
        if (HISTORIC_STRIPE_ACCOUNT_IDS.includes(cli.accountId)) problems.push('le profil du Stripe CLI vise un compte historique');
        if (!cli.webhookSecret) problems.push('secret de session `stripe listen` illisible');
        else if (!sameDigest(e.STRIPE_WEBHOOK_SECRET, cli.webhookSecret)) problems.push('STRIPE_WEBHOOK_SECRET n\'est pas celui de la session `stripe listen` du compte des clés (relancer scripts/qa/stripe-listen.sh)');
    }
    return problems;
}

// Lectures seules chez Stripe. `stripe` = client du SDK (clé secrète du compte à contrôler).
async function inspectStripeAccount(stripe) {
    const warnings = [];
    const account = await stripe.accounts.retrieve();
    const v1 = await stripe.webhookEndpoints.list({ limit: 100 });
    let v2 = [];
    try {
        for await (const d of stripe.v2.core.eventDestinations.list({ limit: 100 })) v2.push(d);
    } catch (_) {
        warnings.push('destinations d\'événements v2 illisibles avec cette clé : contrôle limité aux webhooks v1');
        v2 = [];
    }
    return { accountId: account.id, endpointsV1: v1.data || [], destinationsV2: v2, warnings };
}

// Profil du Stripe CLI : compte + secret de session. Rien n'est affiché ; les valeurs ne servent qu'à comparer.
function readCliIdentity(profile = DEFAULT_CLI_PROFILE, run = execFileSync) {
    const opts = { encoding: 'utf8', timeout: 25000, stdio: ['ignore', 'pipe', 'ignore'] };
    try {
        const raw = run('stripe', ['get', '/v1/account', '-p', profile], opts);
        const account = JSON.parse(String(raw).slice(String(raw).indexOf('{')));
        let webhookSecret = '';
        try { webhookSecret = String(run('stripe', ['listen', '--print-secret', '-p', profile], opts)).replace(/\s+/g, ''); } catch (_) { /* absent */ }
        return { accountId: account.id, livemode: account.livemode === true, webhookSecret };
    } catch (_) {
        return null;
    }
}

async function verifyStripeQaIsolation({ env, stripe, cli }) {
    const info = await inspectStripeAccount(stripe);
    const problems = [
        ...identityProblems({ env, accountId: info.accountId, cli }),
        ...webhookEndpointProblems(info.endpointsV1, info.destinationsV2)
    ];
    return { accountId: info.accountId, problems: [...new Set(problems)], warnings: info.warnings };
}

module.exports = {
    HISTORIC_STRIPE_ACCOUNT_IDS,
    DEFAULT_CLI_PROFILE,
    isHistoricWebhookUrl,
    webhookEndpointProblems,
    keyAccountSuffix,
    keyBelongsToAccount,
    accountSuffix,
    identityProblems,
    inspectStripeAccount,
    readCliIdentity,
    verifyStripeQaIsolation
};
