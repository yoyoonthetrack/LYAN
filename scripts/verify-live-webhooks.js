'use strict';

// Vérifie les destinations webhook Live déjà créées. N'affiche aucun secret.
// Usage : STRIPE_SECRET_KEY=sk_live_… node scripts/verify-live-webhooks.js
const { liveWebhookEndpointReport, LIVE_WEBHOOK_PLAN } = require('../api/stripe-policy');

const secret = String(process.env.STRIPE_SECRET_KEY || '');
if (!secret.startsWith('sk_live_')) {
    console.log(JSON.stringify({ ok: false, code: 'LIVE_KEY_ABSENT' }));
    process.exit(2);
}

(async () => {
    const stripe = require('stripe')(secret);
    const listed = await stripe.webhookEndpoints.list({ limit: 100 });
    const report = liveWebhookEndpointReport((listed && listed.data) || []);
    console.log(JSON.stringify({
        ok: report.ok,
        endpoint: LIVE_WEBHOOK_PLAN.endpoint,
        liveEndpoints: report.liveEndpoints,
        missingMoney: report.missingMoney,
        missingConnect: report.missingConnect
    }));
    process.exit(report.ok ? 0 : 1);
})().catch(() => {
    console.log(JSON.stringify({ ok: false, code: 'LIVE_WEBHOOK_CHECK_FAILED' }));
    process.exit(1);
});
