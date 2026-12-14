'use strict';

// Banc de parcours métier sur la pile QA locale : trois comptes synthétiques (demandeur, Lyanneur, second demandeur), le vrai
// api/server.js, la doublure Stripe, des clients supabase-js qui passent par l'Auth de remplacement comme le ferait l'application.
// Tout est local et jetable. Aucune donnée réelle.

const path = require('path');
const { createClient } = require('@supabase/supabase-js');
const stripeLib = require('stripe');
const { startLocalStack } = require('./local-stack');
const { startStripeStub } = require('./stripe-stub');

const ROOT = path.join(__dirname, '..', '..', '..');
const PASSWORD = 'Passw0rd!local';
const WHSEC = 'whsec_local_qa_only';

async function setupJourney(options = {}) {
    const stack = await startLocalStack(options);
    const stub = await startStripeStub();
    const emails = { requester: 'qa.demandeur@example.test', provider: 'qa.lyanneur@example.test', other: 'qa.autre@example.test', admin: 'qa.admin@example.test' };
    stack.db.query("INSERT INTO public.lyann_runtime_config(key,value) VALUES ('qa_signup_enabled','on')");
    for (const email of Object.values(emails)) {
        stack.db.query(`INSERT INTO public.lyann_qa_signup_allowlist(email, label, expires_at) VALUES ('${email}', 'qa-local', now() + interval '2 days')`);
    }
    stack.createUser({ email: emails.requester, password: PASSWORD, userMetadata: { full_name: 'QA Demandeur' } });
    stack.createUser({ email: emails.provider, password: PASSWORD, userMetadata: { full_name: 'QA Lyanneur' } });
    stack.createUser({ email: emails.other, password: PASSWORD, userMetadata: { full_name: 'QA Autre' } });

    const login = async (email) => {
        const client = createClient(stack.url, stack.anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
        const { data, error } = await client.auth.signInWithPassword({ email, password: PASSWORD });
        if (error) throw new Error(`connexion ${email} : ${error.message}`);
        return { client, user: data.user, token: data.session.access_token };
    };
    const A = await login(emails.requester);
    const B = await login(emails.provider);
    const C = await login(emails.other);

    const apiEnv = {
        NODE_OPTIONS: `--require ${path.join(ROOT, 'scripts', 'qa', 'lib', 'stripe-stub-preload.js')}`,
        LYANN_QA_STRIPE_STUB_PORT: String(stub.port),
        STRIPE_SECRET_KEY: 'sk_test_51' + 'LyannQAOnly' + '_local_stub',
        STRIPE_PUBLISHABLE_KEY: 'pk_test_local_qa_only',
        STRIPE_WEBHOOK_SECRET: WHSEC,
        ...(options.apiEnv || {})
    };
    if (options.testBetaPair === true) {
        // Même contrat /payments/config que le chat, sur la pile jetable uniquement.
        apiEnv.LYANN_PUBLIC_PAYMENTS = 'closed';
        apiEnv.LYANN_STRIPE_TEST_BETA_USER_IDS = [A.user.id, B.user.id].join(',');
        if (stack.db.value("SELECT to_regclass('public.lyann_stripe_test_beta') IS NOT NULL") === 't') {
            stack.db.query(`INSERT INTO public.lyann_stripe_test_beta(user_id) VALUES ('${A.user.id}'), ('${B.user.id}') ON CONFLICT DO NOTHING`);
        }
    }
    await stack.startApi(apiEnv);

    const call = async (method, p, token, body) => {
        const response = await fetch(stack.apiUrl + p, {
            method,
            headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), 'content-type': 'application/json' },
            body: method === 'GET' ? undefined : JSON.stringify(body || {})
        });
        const text = await response.text();
        let json = {};
        try { json = JSON.parse(text); } catch (_) { json = { raw: text }; }
        return { status: response.status, body: json };
    };
    const post = (p, token, body) => call('POST', p, token, body);

    const sign = (payload, secret = WHSEC) => stripeLib.webhooks.generateTestHeaderString({ payload, secret });
    // Poste un événement Stripe signé (ou non signé / mal signé) sur le point d'entrée des webhooks.
    const webhook = async (event, { signature, secret } = {}) => {
        const payload = JSON.stringify(event);
        const response = await fetch(stack.apiUrl + '/v1/payments/webhook', {
            method: 'POST',
            headers: { 'content-type': 'application/json', ...(signature === null ? {} : { 'stripe-signature': signature || sign(payload, secret) }) },
            body: payload
        });
        const text = await response.text();
        let json = {};
        try { json = JSON.parse(text); } catch (_) { json = { raw: text }; }
        return { status: response.status, body: json, id: event.id };
    };
    const intentEvent = (type, intentId) => stub.event(type, { ...stub.intent(intentId) });

    let sequence = 0;
    // Annonce → invitation → réponse → devis → acceptation, par les mêmes appels que l'application.
    async function deal(label, milestones = [{ title: 'Prestation', description: 'Parcours QA', amount: 25, percentage: 100 }], { requester = A, provider = B } = {}) {
        sequence += 1;
        const request = await requester.client.from('requests').insert({
            requester_id: requester.user.id, visibility: 'PUBLIC', title: `QA ${label} ${sequence}`, description: 'Parcours local synthétique. Aucun paiement réel.',
            category: 'Jardinage', location: 'Le Gosier', urgency: 'Normale', status: 'OPEN', price_mode: 'QUOTE', date_mode: 'FLEXIBLE'
        }).select('id').single();
        if (request.error) throw new Error('annonce : ' + request.error.message);
        const invite = await requester.client.rpc('send_request_invitations', { p_request_id: request.data.id, p_recipient_ids: [provider.user.id] });
        if (invite.error) throw new Error('invitation : ' + invite.error.message);
        const found = await requester.client.from('request_invitations').select('id').eq('request_id', request.data.id).eq('recipient_id', provider.user.id).limit(1);
        const invitationId = found.data && found.data[0] && found.data[0].id;
        const accepted = await provider.client.rpc('accept_request_invitation', { p_invitation_id: invitationId });
        if (accepted.error) throw new Error('réponse du Lyanneur : ' + accepted.error.message);
        const quote = await provider.client.rpc('create_request_quote', { p_invitation_id: invitationId, p_description: label, p_valid_until: null, p_milestones_json: milestones });
        if (quote.error) throw new Error('devis : ' + quote.error.message);
        const quoteId = quote.data.quote_id || quote.data.id;
        const acceptedQuote = await requester.client.rpc('accept_request_quote', { p_quote_id: quoteId, p_expected_version: quote.data.version || 1 });
        if (acceptedQuote.error) throw new Error('acceptation du devis : ' + acceptedQuote.error.message);
        const rows = stack.db.rows(`SELECT id, status, amount FROM public.milestones WHERE quote_id = '${quoteId}' ORDER BY display_order`);
        return { requestId: request.data.id, invitationId, quoteId, milestones: rows, milestoneId: rows[0] && rows[0].id };
    }

    // Compte de versement du Lyanneur : prêt (virements actifs) ou en attente d'onboarding.
    function connect(userId, ready = true) {
        const account = stub.createAccount(ready);
        stack.db.query(`DELETE FROM public.lyann_connect_accounts WHERE user_id = '${userId}'`);
        stack.db.query(`INSERT INTO public.lyann_connect_accounts(user_id, stripe_mode, stripe_account_id) VALUES ('${userId}', 'test', '${account}')`);
        return account;
    }

    const milestone = (id) => stack.db.rows(`SELECT id, status FROM public.milestones WHERE id = '${id}'`)[0];
    const payments = (milestoneId) => stack.db.rows(`SELECT id, payment_status, transfer_status, stripe_payment_intent_id, stripe_transfer_id, customer_total_cents, service_amount_cents, customer_fee_cents, provider_fee_cents, provider_net_cents, lyann_revenue_cents, amount_refunded_cents FROM public.payments WHERE milestone_id = '${milestoneId}' ORDER BY created_at`);
    const state = (milestoneId) => ({ milestone: milestone(milestoneId).status, payments: payments(milestoneId).map((p) => `${p.payment_status}/${p.transfer_status}`) });

    return {
        stack, stub, A, B, C, testBetaPair: options.testBetaPair === true, emails, login, call, post, webhook, sign, intentEvent, deal, connect, milestone, payments, state, PASSWORD, WHSEC,
        async stop() { await stub.close(); await stack.stop(); }
    };
}

module.exports = { setupJourney, PASSWORD, WHSEC };
