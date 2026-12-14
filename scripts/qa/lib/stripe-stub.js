'use strict';

/*
 * Doublure LOCALE de l'API Stripe, pour exécuter le VRAI api/server.js sans réseau.
 *
 * CE N'EST PAS STRIPE. Elle prouve le comportement de LYANN face à des réponses Stripe maîtrisées (succès, refus, 3DS,
 * remboursement, litige, versement, rejeu, retard). Elle ne prouve rien sur Stripe lui-même : la confirmation réelle reste
 * à obtenir en mode Test avec de vraies clés (voir docs/QA_LOCAL_STACK.md).
 *
 * Elle ne confirme jamais un paiement de son propre chef : un PaymentIntent reste « requires_payment_method » tant que le
 * test n'appelle pas explicitement confirm()/pay() (comme Stripe, où seul le moyen de paiement confirme).
 */

const http = require('http');
const crypto = require('crypto');

function parseForm(text) {
    // Corps « application/x-www-form-urlencoded » de Stripe : a[b]=1&c[0]=x&c[1]=y.
    const out = {};
    for (const [rawKey, value] of new URLSearchParams(text)) {
        const path = rawKey.replace(/\]/g, '').split('[');
        let node = out;
        path.forEach((part, i) => {
            if (i === path.length - 1) node[part] = value;
            else { node[part] = node[part] || {}; node = node[part]; }
        });
    }
    return out;
}

const id = (prefix) => `${prefix}_stub_${crypto.randomBytes(8).toString('hex')}`;
const now = () => Math.floor(Date.now() / 1000);

async function startStripeStub() {
    const state = {
        intents: new Map(), charges: new Map(), refunds: new Map(), transfers: new Map(), customers: new Map(),
        accounts: new Map(), idem: new Map(), calls: [], failNext: new Map()
    };

    const intentView = (pi) => ({ ...pi });
    function failIfArmed(key) {
        const f = state.failNext.get(key);
        if (!f) return null;
        if (f.times <= 1) state.failNext.delete(key); else f.times -= 1;
        return f;
    }

    const handlers = [];
    const route = (method, pattern, fn) => handlers.push({ method, pattern: new RegExp(`^${pattern}$`), fn });

    // Identité fixe de la plateforme fictive, indépendante des comptes Connect.
    route('GET', '/v1/account', () => ({id:'acct_1LyannQAOnly', object:'account', livemode:false}));

    route('POST', '/v1/payment_intents', ({ body }) => {
        const armed = failIfArmed('payment_intent');
        if (armed) return [armed.status || 500, { error: { type: 'api_error', message: armed.message || 'panne simulée de Stripe' } }];
        const pi = {
            id: id('pi'), object: 'payment_intent', amount: Number(body.amount), currency: body.currency || 'eur', status: 'requires_payment_method',
            metadata: body.metadata || {}, livemode: false, latest_charge: null, last_payment_error: null, created: now(),
            customer: body.customer || null, setup_future_usage: body.setup_future_usage || null, payment_method: null
        };
        pi.client_secret = `${pi.id}_secret_${crypto.randomBytes(6).toString('hex')}`;
        state.intents.set(pi.id, pi);
        return intentView(pi);
    });
    route('GET', '/v1/payment_intents/(pi_[a-z0-9_]+)', ({ m }) => {
        const pi = state.intents.get(m[1]);
        return pi ? intentView(pi) : [404, notFound('payment_intent', m[1])];
    });
    route('POST', '/v1/payment_intents/(pi_[a-z0-9_]+)', ({ m, body }) => {
        const pi = state.intents.get(m[1]);
        if (!pi) return [404, notFound('payment_intent', m[1])];
        if (body.metadata) pi.metadata = { ...pi.metadata, ...body.metadata };
        ['customer', 'setup_future_usage'].forEach((k) => { if (body[k] !== undefined) pi[k] = body[k]; });
        return intentView(pi);
    });
    route('POST', '/v1/payment_intents/(pi_[a-z0-9_]+)/cancel', ({ m }) => {
        const pi = state.intents.get(m[1]);
        if (!pi) return [404, notFound('payment_intent', m[1])];
        if (pi.status === 'succeeded') return [400, { error: { type: 'invalid_request_error', code: 'payment_intent_unexpected_state', message: 'cannot cancel a succeeded PaymentIntent' } }];
        pi.status = 'canceled';
        return intentView(pi);
    });
    route('POST', '/v1/payment_intents/(pi_[a-z0-9_]+)/confirm', ({ m, body }) => {
        const result = confirmIntent(m[1], body.payment_method);
        return result;
    });

    function confirmIntent(piId, paymentMethod) {
        const pi = state.intents.get(piId);
        if (!pi) return [404, notFound('payment_intent', piId)];
        if (pi.status === 'succeeded') return [400, { error: { type: 'invalid_request_error', code: 'payment_intent_unexpected_state', message: 'already succeeded', payment_intent: intentView(pi) } }];
        pi.payment_method = paymentMethod || 'pm_card_visa';
        if (/chargeDeclined|declined/i.test(pi.payment_method)) {
            pi.status = 'requires_payment_method';
            pi.last_payment_error = { code: 'card_declined', decline_code: 'generic_decline', type: 'card_error', message: 'Your card was declined.' };
            return [402, { error: { ...pi.last_payment_error, payment_intent: intentView(pi) } }];
        }
        if (/authenticationRequired|threeDS/i.test(pi.payment_method)) {
            pi.status = 'requires_action';
            return intentView(pi);
        }
        pi.status = 'succeeded';
        pi.last_payment_error = null;
        const ch = { id: id('ch'), object: 'charge', amount: pi.amount, amount_captured: pi.amount, amount_refunded: 0, currency: pi.currency, paid: true, refunded: false,
            status: 'succeeded', payment_intent: pi.id, livemode: false, metadata: {}, created: now(), disputed: false };
        state.charges.set(ch.id, ch);
        pi.latest_charge = ch.id;
        return intentView(pi);
    }

    const chargeView = (ch) => ({ ...ch, refunds: { object: 'list', data: [...state.refunds.values()].filter((r) => r.charge === ch.id), has_more: false } });
    route('GET', '/v1/charges/(ch_[a-z0-9_]+)', ({ m }) => {
        const ch = state.charges.get(m[1]);
        return ch ? chargeView(ch) : [404, notFound('charge', m[1])];
    });

    route('POST', '/v1/refunds', ({ body }) => {
        const armed = failIfArmed('refund');
        if (armed) return [armed.status || 400, { error: { type: 'invalid_request_error', code: armed.code || 'charge_already_refunded', message: armed.message || 'refund refused' } }];
        let ch = body.charge ? state.charges.get(body.charge) : null;
        if (!ch && body.payment_intent) { const pi = state.intents.get(body.payment_intent); ch = pi && state.charges.get(pi.latest_charge); }
        if (!ch) return [400, { error: { type: 'invalid_request_error', code: 'resource_missing', message: 'charge introuvable' } }];
        const amount = body.amount !== undefined ? Number(body.amount) : ch.amount - ch.amount_refunded;
        if (amount <= 0 || amount > ch.amount - ch.amount_refunded) return [400, { error: { type: 'invalid_request_error', code: 'amount_too_large', message: 'amount exceeds refundable' } }];
        const refund = { id: id('re'), object: 'refund', amount, currency: ch.currency, charge: ch.id, payment_intent: ch.payment_intent, status: 'succeeded', metadata: body.metadata || {}, reason: body.reason || null, created: now() };
        state.refunds.set(refund.id, refund);
        ch.amount_refunded += amount;
        ch.refunded = ch.amount_refunded >= ch.amount;
        return refund;
    });
    route('GET', '/v1/refunds', ({ query }) => ({
        object: 'list', has_more: false,
        data: [...state.refunds.values()].filter((r) => (!query.charge || r.charge === query.charge) && (!query.payment_intent || r.payment_intent === query.payment_intent))
    }));

    route('POST', '/v1/transfers', ({ body }) => {
        const armed = failIfArmed('transfer');
        if (armed) return [armed.status || 400, { error: { type: 'invalid_request_error', code: armed.code || 'balance_insufficient', message: armed.message || 'transfer refused' } }];
        const acct = state.accounts.get(body.destination);
        if (!acct) return [400, { error: { type: 'invalid_request_error', code: 'resource_missing', message: 'destination inconnue' } }];
        const tr = { id: id('tr'), object: 'transfer', amount: Number(body.amount), currency: body.currency || 'eur', destination: body.destination, transfer_group: body.transfer_group || null,
            source_transaction: body.source_transaction || null, metadata: body.metadata || {}, reversed: false, amount_reversed: 0, created: now(), livemode: false };
        state.transfers.set(tr.id, tr);
        return tr;
    });
    route('GET', '/v1/transfers', ({ query }) => ({
        object: 'list', has_more: false,
        data: [...state.transfers.values()].filter((t) => (!query.transfer_group || t.transfer_group === query.transfer_group) && (!query.destination || t.destination === query.destination))
    }));

    route('POST', '/v1/customers', ({ body }) => {
        const c = { id: id('cus'), object: 'customer', email: body.email || null, metadata: body.metadata || {}, livemode: false, created: now() };
        state.customers.set(c.id, c);
        return c;
    });
    route('GET', '/v1/customers/(cus_[a-z0-9_]+)', ({ m }) => state.customers.get(m[1]) || [404, notFound('customer', m[1])]);
    route('POST', '/v1/customer_sessions', () => ({ object: 'customer_session', client_secret: `cuss_stub_${crypto.randomBytes(6).toString('hex')}`, livemode: false }));
    route('GET', '/v1/payment_methods', () => ({ object: 'list', has_more: false, data: [] }));

    // ----- Connect (API v2) -----
    const accountView = (a) => ({ id: a.id, object: 'v2.core.account', livemode: false, created: a.created, identity: a.identity || {}, contact_email: a.contact_email || null,
        configuration: { recipient: { applied: true, capabilities: { stripe_balance: { stripe_transfers: { status: a.transfers, status_details: a.details || [] } } } } },
        requirements: { summary: { minimum_deadline: a.transfers === 'active' ? null : { status: 'currently_due' } } } });
    route('POST', '/v2/core/accounts', ({ body }) => {
        const a = { id: id('acct'), created: new Date().toISOString(), transfers: 'pending', details: [{ code: 'requirements_past_due', resolution: 'provide_info' }], contact_email: body.contact_email, identity: body.identity };
        state.accounts.set(a.id, a);
        return accountView(a);
    });
    route('GET', '/v2/core/accounts/(acct_[a-z0-9_]+)', ({ m }) => {
        const a = state.accounts.get(m[1]);
        return a ? accountView(a) : [404, { error: { type: 'not_found', code: 'not_found', message: 'compte introuvable' } }];
    });
    route('POST', '/v2/core/account_links', ({ body }) => ({ object: 'v2.core.account_link', url: `http://127.0.0.1/connect-onboarding-stub/${body.account || 'acct'}`, created: new Date().toISOString(), expires_at: new Date(Date.now() + 300000).toISOString() }));

    function notFound(kind, resource) { return { error: { type: 'invalid_request_error', code: 'resource_missing', message: `No such ${kind}: '${resource}'` } }; }

    const server = http.createServer((req, res) => {
        const chunks = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
            const url = new URL(req.url, 'http://127.0.0.1');
            const raw = Buffer.concat(chunks).toString('utf8');
            const isJson = String(req.headers['content-type'] || '').includes('json');
            let body = {};
            try { body = isJson ? JSON.parse(raw || '{}') : parseForm(raw); } catch (_) { body = {}; }
            const query = Object.fromEntries(url.searchParams);
            const idemKey = req.headers['idempotency-key'];
            state.calls.push({ method: req.method, path: url.pathname, idem: idemKey || null, body });
            const send = (status, payload, extra = {}) => {
                res.writeHead(status, { 'content-type': 'application/json', 'request-id': id('req'), ...extra });
                res.end(JSON.stringify(payload));
            };
            if (!/^Bearer sk_test_/.test(String(req.headers.authorization || ''))) {
                return send(401, { error: { type: 'invalid_request_error', message: 'Invalid API Key provided (la doublure n\'accepte que sk_test_)' } });
            }
            const hit = handlers.find((h) => h.method === req.method && h.pattern.test(url.pathname));
            if (!hit) return send(404, { error: { type: 'invalid_request_error', message: `route Stripe non couverte par la doublure : ${req.method} ${url.pathname}` } });
            // Idempotence : même clé + mêmes paramètres = même réponse ; mêmes clé et chemin mais autres paramètres = erreur, comme Stripe.
            const fingerprint = crypto.createHash('sha256').update(req.method + url.pathname + JSON.stringify(body)).digest('hex');
            if (req.method === 'POST' && idemKey) {
                const prev = state.idem.get(idemKey);
                if (prev) {
                    if (prev.fingerprint !== fingerprint) return send(400, { error: { type: 'idempotency_error', message: 'Keys for idempotent requests can only be used with the same parameters they were first used with.' } });
                    return send(prev.status, prev.payload, { 'idempotent-replayed': 'true' });
                }
            }
            const match = url.pathname.match(hit.pattern);
            let out = hit.fn({ m: match, body, query });
            let status = 200;
            if (Array.isArray(out)) [status, out] = out;
            if (req.method === 'POST' && idemKey && status < 500) state.idem.set(idemKey, { fingerprint, status, payload: out });
            return send(status, out);
        });
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;

    const api = {
        port, state,
        // Le moyen de paiement confirme : succès, refus ou 3DS selon le moyen (pm_card_visa, pm_card_chargeDeclined, pm_card_authenticationRequired).
        pay(intentId, paymentMethod = 'pm_card_visa') {
            const out = confirmIntent(intentId, paymentMethod);
            return Array.isArray(out) ? { status: out[0], body: out[1] } : { status: 200, body: out };
        },
        // Fait d'abord réussir le 3DS d'un PaymentIntent en attente d'action.
        completeAction(intentId) {
            const pi = state.intents.get(intentId);
            pi.payment_method = 'pm_card_visa';
            return confirmIntent(intentId, 'pm_card_visa');
        },
        // Rend un compte Connect prêt (virements actifs) ou le laisse en attente, comme l'onboarding Express en Test.
        setAccountTransfers(accountId, status, details = []) {
            const a = state.accounts.get(accountId);
            a.transfers = status;
            a.details = details;
        },
        createAccount(ready = true) {
            const a = { id: id('acct'), created: new Date().toISOString(), transfers: ready ? 'active' : 'pending', details: ready ? [] : [{ code: 'requirements_past_due', resolution: 'provide_info' }] };
            state.accounts.set(a.id, a);
            return a.id;
        },
        // Un litige sur le débit : l'objet « dispute » tel que Stripe l'envoie dans charge.dispute.created.
        dispute(chargeId, { reason = 'fraudulent', status = 'needs_response' } = {}) {
            const ch = state.charges.get(chargeId);
            ch.disputed = true;
            return { id: id('dp'), object: 'dispute', amount: ch.amount, currency: ch.currency, charge: ch.id, payment_intent: ch.payment_intent, reason, status, created: now(), livemode: false, metadata: {} };
        },
        refundOutsideApp(chargeId, amount) {
            const ch = state.charges.get(chargeId);
            const refund = { id: id('re'), object: 'refund', amount: amount === undefined ? ch.amount - ch.amount_refunded : amount, currency: ch.currency, charge: ch.id, payment_intent: ch.payment_intent, status: 'succeeded', metadata: {}, created: now() };
            state.refunds.set(refund.id, refund);
            ch.amount_refunded += refund.amount;
            ch.refunded = ch.amount_refunded >= ch.amount;
            return refund;
        },
        // Fait échouer le prochain appel de ce type (« refund » ou « transfer »), pour prouver qu'aucun succès n'est inventé.
        failNext(kind, init = {}) { state.failNext.set(kind, { times: init.times || 1, ...init }); },
        chargeView: (chargeId) => chargeView(state.charges.get(chargeId)),
        intent: (intentId) => state.intents.get(intentId),
        callsTo: (method, pathPart) => state.calls.filter((c) => c.method === method && c.path.includes(pathPart)),
        // Événement Stripe (forme complète), à poster signé sur /v1/payments/webhook.
        event(type, object, extra = {}) {
            return { id: id('evt'), object: 'event', api_version: '2025-01-27.acacia', created: now(), type, livemode: false, pending_webhooks: 1, request: { id: null, idempotency_key: null }, data: { object }, ...extra };
        },
        close: () => new Promise((resolve) => { server.close(resolve); if (server.closeAllConnections) server.closeAllConnections(); })
    };
    return api;
}

module.exports = { startStripeStub };
