'use strict';

// Doublures pour tester la répartition partielle sans réseau : un "store" en mémoire qui reproduit la sémantique des
// fonctions SQL de la migration 105, et un faux client Stripe avec journal d'appels et pannes injectables.

const { applyChargeRefunded } = require('../../api/stripe-policy');

function halfUp(n, num, den) {
    return Number((BigInt(n) * BigInt(num) + BigInt(den) / 2n) / BigInt(den));
}

function makePayment(serviceCents = 2000, extra = {}) {
    const providerFee = halfUp(serviceCents, 3, 100);
    const customerFee = Math.max(providerFee, 149);
    return {
        id: 'pay-1',
        mission_id: 'mis-1',
        milestone_id: 'ms-1',
        requester_id: 'user-req',
        provider_id: 'user-pro',
        payment_status: 'DISPUTED',
        transfer_status: 'PENDING_VALIDATION',
        stripe_payment_intent_id: 'pi_1',
        stripe_charge_id: 'ch_1',
        stripe_refund_id: null,
        stripe_transfer_id: null,
        service_amount_cents: serviceCents,
        customer_fee_cents: customerFee,
        customer_total_cents: serviceCents + customerFee,
        provider_fee_cents: providerFee,
        provider_net_cents: serviceCents - providerFee,
        amount_refunded_cents: 0,
        created_at: '2026-11-19T10:00:00.000Z',
        ...extra
    };
}

function makeWorld({ serviceCents = 2000, paymentExtra, disputeExtra, now } = {}) {
    const clock = { t: now || Date.parse('2026-11-20T10:00:00.000Z') };
    const world = {
        clock,
        payment: makePayment(serviceCents, paymentExtra),
        milestone: { id: 'ms-1', status: 'DISPUTED', quote_id: 'q-1' },
        dispute: {
            id: 'disp-1',
            status: 'UNDER_REVIEW',
            payment_id: 'pay-1',
            milestone_id: 'ms-1',
            requester_id: 'user-req',
            provider_id: 'user-pro',
            settlement_status: null,
            provider_share_pct: null,
            settlement_attempt: 1,
            ...(disputeExtra || {})
        },
        requestId: 'req-1',
        mission: { id: 'mis-1', status: 'AGREED' },
        request: { id: 'req-1', status: 'IN_PROGRESS' },
        notifications: [],
        audit: [],
        failures: { store: {} }
    };
    return world;
}

function createMemoryStore(world) {
    const clone = (v) => (v ? JSON.parse(JSON.stringify(v)) : v);
    const p = () => world.payment;
    const d = () => world.dispute;
    const failNext = (name) => {
        const queue = world.failures.store[name];
        if (queue && queue.length) {
            const mode = queue.shift();
            return mode;
        }
        return null;
    };
    const tokenOk = (token) => d().settlement_claim_token && d().settlement_claim_token === token;

    return {
        async load(disputeId) {
            if (disputeId !== d().id) return null;
            return { dispute: clone(d()), payment: clone(p()), milestone: clone(world.milestone), requestId: world.requestId };
        },
        async decide({ pct, note, plan, adminId }) {
            if (d().settlement_status) return { ok: false, http: 409, code: 'ALREADY_DECIDED' };
            Object.assign(d(), {
                resolution_note: note,
                provider_share_pct: pct,
                settlement_total_cents: plan.total_cents,
                settlement_refund_cents: plan.refund_cents,
                settlement_release_cents: plan.transfer_cents,
                settlement_retained_cents: plan.retained_cents,
                settlement_status: 'PLANNED',
                settlement_decided_by: adminId
            });
            world.audit.push('DISPUTE_SETTLEMENT_DECIDED');
            return { ok: true };
        },
        async claim({ adminId, leaseSeconds }) {
            const status = d().settlement_status;
            if (status === 'DONE') return { ok: false, code: 'ALREADY_DONE' };
            if (status === 'REVIEW') return { ok: false, code: 'REVIEW_REQUIRED' };
            if (d().settlement_claimed_until && d().settlement_claimed_until > world.clock.t) {
                return { ok: false, code: 'SETTLEMENT_IN_PROGRESS' };
            }
            d().settlement_claim_token = `tok-${world.clock.t}-${Math.random().toString(16).slice(2)}`;
            d().settlement_claimed_until = world.clock.t + leaseSeconds * 1000;
            d().settlement_claimed_by = adminId;
            return { ok: true, token: d().settlement_claim_token, attempt: d().settlement_attempt, status };
        },
        async release({ token, error }) {
            if (tokenOk(token)) {
                d().settlement_claim_token = null;
                d().settlement_claimed_until = null;
                d().settlement_last_error = error || null;
            }
            return { ok: true };
        },
        async reserveRefund({ token }) {
            if (!tokenOk(token)) return { ok: false, code: 'CLAIM_LOST' };
            const mode = failNext('reserveRefund');
            if (mode) return { ok: false, code: 'DB_ERROR' };
            if (p().payment_status === 'DISPUTED' && !p().stripe_refund_id) {
                p().stripe_refund_id = 'pending_re_' + p().id;
                return { ok: true };
            }
            if (String(p().stripe_refund_id || '') === 'pending_re_' + p().id) return { ok: true };
            return { ok: false, code: 'CONCURRENCY_LOCK_FAILED' };
        },
        async unreserveRefund({ token }) {
            if (!tokenOk(token)) return { ok: false, code: 'CLAIM_LOST' };
            if (p().stripe_refund_id === 'pending_re_' + p().id) p().stripe_refund_id = null;
            return { ok: true };
        },
        async recordRefund({ token, refundId, amountCents }) {
            if (failNext('recordRefund')) return { ok: false, code: 'DB_ERROR' };
            if (d().settlement_status === 'REFUND_DONE' && d().settlement_refund_id === refundId) return { ok: true, idempotent: true };
            if (!tokenOk(token) || d().settlement_status !== 'PLANNED') return { ok: false, code: 'CLAIM_LOST' };
            const full = amountCents === Number(p().customer_total_cents);
            Object.assign(p(), {
                payment_status: full ? 'REFUNDED' : 'PARTIALLY_REFUNDED',
                stripe_refund_id: refundId,
                amount_refunded_cents: amountCents
            });
            d().settlement_refund_id = refundId;
            if (full) {
                d().status = 'RESOLVED_CLIENT';
                d().resolution_type = 'FULL_REFUND';
                world.milestone.status = 'CANCELLED';
                // Migration 106 : toutes les étapes du devis retenu sont annulées, la mission l'est aussi ; l'annonce est conservée,
                // en pause (jamais annulée, jamais rouverte automatiquement).
                if (world.mission && ['AGREED', 'PAYMENT_PENDING', 'IN_PROGRESS'].includes(world.mission.status)) world.mission.status = 'CANCELLED';
                if (world.request && ['IN_PROGRESS', 'ASSIGNED'].includes(world.request.status)) world.request.status = 'PAUSED';
                d().settlement_status = 'DONE';
                world.audit.push('DISPUTE_SETTLEMENT_REFUNDED_FULL');
            } else {
                d().settlement_status = 'REFUND_DONE';
                world.audit.push('DISPUTE_SETTLEMENT_REFUNDED');
            }
            return { ok: true };
        },
        async bumpAttempt({ token }) {
            if (!tokenOk(token)) return { ok: false, code: 'CLAIM_LOST' };
            d().settlement_attempt += 1;
            return { ok: true };
        },
        async review({ token, reason }) {
            if (!tokenOk(token)) return { ok: false, code: 'CLAIM_LOST' };
            d().settlement_status = 'REVIEW';
            d().settlement_last_error = reason;
            d().settlement_claim_token = null;
            d().settlement_claimed_until = null;
            return { ok: true };
        },
        async recordTransfer({ token, transferId }) {
            if (failNext('recordTransfer')) return { ok: false, code: 'DB_ERROR' };
            if (d().settlement_status === 'DONE' && d().settlement_transfer_id === transferId) return { ok: true, idempotent: true };
            const providerOnly = Number(d().settlement_refund_cents) === 0 && d().settlement_status === 'PLANNED';
            if (!tokenOk(token) || (d().settlement_status !== 'REFUND_DONE' && !providerOnly)) return { ok: false, code: 'CLAIM_LOST' };
            Object.assign(p(), {
                transfer_status: 'TRANSFERRED',
                stripe_transfer_id: transferId,
                payment_status: providerOnly ? 'SUCCEEDED' : p().payment_status
            });
            world.milestone.status = 'RELEASED';
            d().settlement_transfer_id = transferId;
            d().settlement_status = 'DONE';
            d().status = providerOnly ? 'RESOLVED_PROVIDER' : 'RESOLVED_PARTIAL';
            d().resolution_type = providerOnly ? 'FULL_RELEASE' : 'PARTIAL_SETTLEMENT';
            world.audit.push('DISPUTE_SETTLEMENT_TRANSFERRED');
            return { ok: true };
        }
    };
}

// Faux Stripe. `inject('refunds.create', 'definitive' | 'uncertain' | 'lost')` :
//   definitive : refus Stripe (400), rien créé ; uncertain : erreur réseau, rien créé ;
//   lost : l'objet est créé chez Stripe puis la réponse se perd (erreur réseau).
function createFakeStripe(world, { livemode = false } = {}) {
    const calls = [];
    const faults = {};
    const byKey = new Map();
    const refunds = [];
    const transfers = [];
    const charge = {
        id: 'ch_1', livemode, status: 'succeeded', currency: 'eur',
        amount: world.payment.customer_total_cents, amount_refunded: 0, disputed: false, dispute: null
    };
    let seq = 0;

    function inject(name, mode) {
        (faults[name] = faults[name] || []).push(mode);
    }
    function fault(name) {
        const queue = faults[name];
        return queue && queue.length ? queue.shift() : null;
    }
    const definitive = () => Object.assign(new Error('refused'), { type: 'StripeInvalidRequestError', statusCode: 400 });
    const network = () => Object.assign(new Error('network'), { type: 'StripeConnectionError' });

    const stripe = {
        calls,
        charge,
        refunds_list: refunds,
        transfers_list: transfers,
        inject,
        charges: {
            async retrieve(id) {
                calls.push({ op: 'charges.retrieve', id });
                if (fault('charges.retrieve')) throw network();
                return JSON.parse(JSON.stringify(charge));
            }
        },
        refunds: {
            async list(params) {
                calls.push({ op: 'refunds.list', params });
                if (fault('refunds.list')) throw network();
                return { data: JSON.parse(JSON.stringify(refunds)) };
            },
            async create(params, options) {
                calls.push({ op: 'refunds.create', params, key: options && options.idempotencyKey });
                const f = fault('refunds.create');
                if (f === 'definitive') throw definitive();
                if (f === 'uncertain') throw network();
                const key = options && options.idempotencyKey;
                if (key && byKey.has(key)) return byKey.get(key);
                const row = { id: 're_' + (++seq), amount: params.amount, status: 'succeeded', payment_intent: params.payment_intent };
                refunds.push(row);
                charge.amount_refunded += params.amount;
                if (key) byKey.set(key, row);
                if (f === 'lost') throw network();
                return row;
            }
        },
        transfers: {
            list(params) {
                calls.push({ op: 'transfers.list', params });
                if (fault('transfers.list')) return Promise.reject(network());
                return Promise.resolve({ data: JSON.parse(JSON.stringify(transfers)) });
            },
            async retrieve(id) {
                calls.push({ op: 'transfers.retrieve', id });
                if (fault('transfers.retrieve')) throw network();
                const found = transfers.find((row) => row.id === id);
                if (!found) throw Object.assign(new Error('missing'), { type: 'StripeInvalidRequestError', statusCode: 404 });
                return JSON.parse(JSON.stringify(found));
            },
            async create(params, options) {
                calls.push({ op: 'transfers.create', params, key: options && options.idempotencyKey });
                const f = fault('transfers.create');
                if (f === 'definitive') throw definitive();
                if (f === 'uncertain') throw network();
                const key = options && options.idempotencyKey;
                if (key && byKey.has(key)) return byKey.get(key);
                const row = {
                    id: 'tr_' + (++seq), amount: params.amount, destination: params.destination,
                    metadata: params.metadata, reversed: false, amount_reversed: 0
                };
                transfers.push(row);
                if (key) byKey.set(key, row);
                if (f === 'lost') throw network();
                return row;
            }
        }
    };
    return stripe;
}

// Ce que fait le webhook charge.refunded pour le paiement (même règle que api/server.js).
function applyWebhook(world, stripe) {
    const charge = {
        id: stripe.charge.id,
        amount_refunded: stripe.charge.amount_refunded,
        refunds: { data: stripe.refunds_list.slice().reverse().map((r) => ({ id: r.id })) }
    };
    const synced = applyChargeRefunded(world.payment, charge, {});
    if (synced.apply && synced.persist !== false) {
        const patch = { payment_status: synced.payment_status, stripe_refund_id: synced.stripe_refund_id };
        if (synced.amount_refunded_cents != null) patch.amount_refunded_cents = synced.amount_refunded_cents;
        if (!synced.expectStatus || world.payment.payment_status === synced.expectStatus) Object.assign(world.payment, patch);
    }
    return synced;
}

function makeDeps(world, stripe, extra = {}) {
    const store = createMemoryStore(world);
    return {
        store,
        stripe,
        env: {
            LYANN_DISPUTE_SETTLEMENT_EXECUTION: '1',
            STRIPE_SECRET_KEY: 'sk_test_fake',
            SUPABASE_URL: 'https://tdktfbtqceldlaeqjtow.supabase.co'
        },
        productionTarget: () => false,
        connectAccount: async () => ({ ok: true, accountId: 'acct_pro' }),
        notify: async ({ phase, dispute }) => { world.notifications.push({ phase, id: dispute.id }); },
        ...extra
    };
}

module.exports = { makePayment, makeWorld, createMemoryStore, createFakeStripe, applyWebhook, makeDeps, halfUp };
