'use strict';

// Vérifie les destinations webhook Live déjà créées. N'affiche aucun secret.
// Usage : STRIPE_SECRET_KEY=sk_live_… node scripts/verify-live-webhooks.js
const { eventDestinationEndpoint, liveWebhookEndpointReport, LIVE_WEBHOOK_PLAN } = require('../api/stripe-policy');

const secret = String(process.env.STRIPE_SECRET_KEY || '');
if (!secret.startsWith('sk_live_')) {
    console.log(JSON.stringify({ ok: false, code: 'LIVE_KEY_ABSENT' }));
    process.exit(2);
}

(async () => {
    const stripe = require('stripe')(secret);
    const listed = await stripe.webhookEndpoints.list({ limit: 100 });
    const endpoints = (listed && listed.data) || [];
    let thin = [];
    let thinListed = 0;
    let thinUnreadable = false;
    try {
        // L’URL est masquée tant que include ne la demande pas : sans elle, la destination existe mais le script la jette.
        for await (const destination of stripe.v2.core.eventDestinations.list({
            limit: 100,
            include: ['webhook_endpoint.url']
        })) {
            thinListed += 1;
            const endpoint = eventDestinationEndpoint(destination);
            if (endpoint) thin.push(endpoint);
        }
    } catch (_) {
        thinUnreadable = true;
        thin = [];
        thinListed = 0;
    }
    const thinUrlMissing = thinListed > 0 && thin.length === 0;
    const report = liveWebhookEndpointReport(endpoints.concat(thin));
    const ok = report.ok && !thinUnreadable && !thinUrlMissing;
    console.log(JSON.stringify({
        ok,
        endpoint: LIVE_WEBHOOK_PLAN.endpoint,
        liveEndpoints: report.liveEndpoints,
        thinListed,
        thinDestinations: thin.length,
        thinUrlMissing,
        thinUnreadable,
        thinSecretConfigured: Boolean(process.env.STRIPE_LIVE_THIN_WEBHOOK_SECRET),
        missingMoney: report.missingMoney,
        missingConnect: report.missingConnect
    }));
    process.exit(ok ? 0 : 1);
})().catch(() => {
    console.log(JSON.stringify({ ok: false, code: 'LIVE_WEBHOOK_CHECK_FAILED' }));
    process.exit(1);
});
