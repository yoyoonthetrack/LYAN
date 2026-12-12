'use strict';

// Répartition partielle des fonds d'un litige (back-office, fiche de litige existante).
//
// Ce module contient :
//   1. le calcul exact (pourcentage entier -> remboursement, versement, commission, montant conservé) ;
//   2. les protections (droits, indicateur fermé par défaut, Stripe Test uniquement, états du paiement, charge Stripe) ;
//   3. l'exécuteur : remboursement puis transfert, reprenable entre deux opérations Stripe, idempotent ;
//   4. l'enregistrement des routes du back-office.
//
// Rien ici ne modifie la libération standard ni le remboursement standard. Toute opération Stripe reste fermée tant que
// LYANN_DISPUTE_SETTLEMENT_EXECUTION n'est pas "1", et seulement avec une clé Stripe de test, hors cible de production.
// Les écritures en base passent par des fonctions SQL transactionnelles (migration 105) ; ce module reçoit son accès
// (store) et son client Stripe par injection, ce qui permet de tout tester sans réseau.

const crypto = require('crypto');
const {
    refundReservationId,
    refundIdempotencyKey,
    isRefundReservation,
    existingMilestoneTransferDecision
} = require('./stripe-policy');
const { settlementCopy } = require('./deal-notification-copy');

const FEE_POLICY = require('../fee-policy');
const LEASE_SECONDS = 120;

const STATUS = Object.freeze({
    PLANNED: 'PLANNED',
    REFUND_DONE: 'REFUND_DONE',
    DONE: 'DONE',
    REVIEW: 'REVIEW'
});

const KIND = Object.freeze({
    FULL_REFUND: 'full_refund',
    SPLIT: 'split',
    STANDARD_RELEASE: 'standard_release'
});

const DISPUTE_CLOSED = new Set([
    'RESOLVED_CLIENT', 'RESOLVED_PROVIDER', 'RESOLVED_PARTIAL', 'CANCELLED',
    'RESOLVED_REFUND', 'RESOLVED_PAYOUT', 'CLOSED'
]);
// Un litige déjà tranché pour le demandeur ou en décision partielle, dont les fonds sont encore gelés, peut recevoir
// sa répartition. Un litige tranché pour le Lyanneur ou annulé ne le peut pas.
const DISPUTE_SETTLEABLE_AFTER_CLOSE = new Set(['RESOLVED_CLIENT', 'RESOLVED_PARTIAL']);

const LEGACY_PRODUCTION_REF = 'gzispjfoywklpqatjyop';
const LIVE_PRODUCTION_REF = 'bmbmdnytctdxktwjmmqn';

function refuse(http, code, extra) {
    return { ok: false, http, code, ...(extra || {}) };
}

function whole(value) {
    if (value == null || value === '') return null;
    const n = Number(value);
    return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

// Arrondi au centime le plus proche, moitié vers le haut : même règle que halfUpPercent de stripe-policy.
function halfUp(cents, numerator, denominator) {
    return Number((BigInt(cents) * BigInt(numerator) + BigInt(denominator) / 2n) / BigInt(denominator));
}

function hasTransferEvidence(payment) {
    if (!payment) return false;
    if (payment.stripe_transfer_id) return true;
    return ['TRANSFERRED', 'REVERSAL_PROCESSING', 'REVERSED', 'PARTIALLY_REVERSED', 'REVERSAL_FAILED', 'TRANSFER_PROCESSING']
        .includes(String(payment.transfer_status || ''));
}

// --- 1. Calcul -------------------------------------------------------------------------------------------------------

function computeSettlement(payment, providerPct) {
    if (!Number.isInteger(providerPct) || providerPct < 0 || providerPct > 100) {
        return refuse(400, 'INVALID_PERCENT');
    }
    if (!payment) return refuse(404, 'PAYMENT_NOT_FOUND');
    // La retenue Lyanneur est celle de la politique figée sur CE paiement (fee_policy_version), jamais un taux courant :
    // un litige sur un paiement historique se règle au taux historique.
    const feePolicy = FEE_POLICY.find(payment.fee_policy_version);
    if (!feePolicy) return refuse(409, 'FEE_POLICY_UNKNOWN');
    const commissionPercent = feePolicy.providerPercent;
    const service = whole(payment.service_amount_cents);
    const fee = whole(payment.customer_fee_cents);
    const total = whole(payment.customer_total_cents);
    const providerFee = whole(payment.provider_fee_cents);
    const providerNet = whole(payment.provider_net_cents);
    if ([service, fee, total, providerFee, providerNet].some((v) => v === null) || service <= 0) {
        return refuse(409, 'LEDGER_INCOMPLETE');
    }
    if (total !== service + fee || providerNet !== service - providerFee || providerFee !== halfUp(service, commissionPercent, 100)) {
        return refuse(409, 'LEDGER_MISMATCH');
    }

    const gross = halfUp(service, providerPct, 100);
    const commission = halfUp(gross, commissionPercent, 100);
    const transfer = gross - commission;

    let kind;
    let refund;
    let retained;
    let feeRefunded;
    if (providerPct === 0) {
        kind = KIND.FULL_REFUND;
        refund = total;
        retained = 0;
        feeRefunded = fee;
    } else if (providerPct === 100) {
        kind = KIND.STANDARD_RELEASE;
        refund = 0;
        retained = fee + commission;
        feeRefunded = 0;
    } else {
        kind = KIND.SPLIT;
        refund = service - gross;
        retained = fee + commission;
        feeRefunded = 0;
        if (transfer <= 0) return refuse(409, 'SHARE_TOO_SMALL');
        if (refund <= 0) return refuse(409, 'REFUND_TOO_SMALL');
    }
    if (refund + transfer + retained !== total) return refuse(409, 'AMOUNTS_DO_NOT_ADD_UP');
    if (kind === KIND.STANDARD_RELEASE && transfer !== providerNet) return refuse(409, 'LEDGER_MISMATCH');

    const serviceRefunded = kind === KIND.FULL_REFUND ? service : service - gross;
    return {
        ok: true,
        kind,
        provider_share_pct: providerPct,
        requester_share_pct: 100 - providerPct,
        total_cents: total,
        service_cents: service,
        customer_fee_cents: fee,
        provider_gross_cents: gross,
        commission_percent: commissionPercent,
        fee_policy_version: feePolicy.version,
        commission_cents: commission,
        refund_cents: refund,
        transfer_cents: transfer,
        retained_cents: retained,
        customer_fee_retained_cents: kind === KIND.FULL_REFUND ? 0 : fee,
        customer_fee_refunded_cents: feeRefunded,
        ledger: {
            amount_refunded_cents: refund,
            service_refunded_cents: serviceRefunded,
            customer_fee_refunded_cents: feeRefunded,
            provider_fee_reversed_cents: providerFee - commission,
            provider_net_reversed_cents: providerNet - transfer
        }
    };
}

function reversalCents(payment) {
    const fee = payment && payment.provider_fee_reversed_cents;
    const net = payment && payment.provider_net_reversed_cents;
    return {
        fee: fee == null || fee === '' ? 0 : Number(fee),
        net: net == null || net === '' ? 0 : Number(net)
    };
}

function reversalsMatch(payment, ledger) {
    const pair = reversalCents(payment);
    return pair.fee === ledger.provider_fee_reversed_cents && pair.net === ledger.provider_net_reversed_cents;
}

// 0 sur une colonne veut dire « pas encore écrit » seulement si l'autre colonne n'est pas déjà une valeur différente
// du plan. Une contrepassation réelle et différente est un conflit : on ne l'écrase pas.
function reversalsBackfillable(payment, ledger) {
    if (reversalsMatch(payment, ledger)) return false;
    const pair = reversalCents(payment);
    const feeOk = pair.fee === 0 || pair.fee === ledger.provider_fee_reversed_cents;
    const netOk = pair.net === 0 || pair.net === ledger.provider_net_reversed_cents;
    return feeOk && netOk;
}

function applyAmicableLedger(payment, ledger) {
    payment.provider_fee_reversed_cents = ledger.provider_fee_reversed_cents;
    payment.provider_net_reversed_cents = ledger.provider_net_reversed_cents;
    payment.service_refunded_cents = ledger.service_refunded_cents;
    payment.customer_fee_refunded_cents = ledger.customer_fee_refunded_cents;
}

function agreedPartialPct(reason) {
    const line = String(reason || '').split('\n')[0].trim().toLowerCase();
    const match = /^lyann-cancel:v1:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:(\d{1,2})$/.exec(line);
    if (!match) return null;
    const pct = Number(match[1]);
    if (!Number.isInteger(pct) || pct < 1 || pct > 99) return null;
    return pct;
}

// Même critère que lyann_payment_amicable_partial_settled : un règlement amiable n'est soldé que si
// l'accord accepté, le remboursement, le transfert et les contrepassations recomptent exactement.
// Un litige, même clos, ne passe pas par cette branche.
function amicablePartialSettled(payment, milestone, options) {
    if (!payment || !milestone) return false;
    if (options && options.hasDispute) return false;
    if (payment.payment_status !== 'PARTIALLY_REFUNDED') return false;
    if (payment.transfer_status !== 'TRANSFERRED') return false;
    if (!payment.stripe_transfer_id || !String(payment.stripe_transfer_id).startsWith('tr_')) return false;
    if (!payment.stripe_refund_id || !String(payment.stripe_refund_id).startsWith('re_')) return false;
    if (payment.stripe_reversal_id) return false;
    if (String(milestone.cancellation_status || '').toUpperCase() !== 'ACCEPTED') return false;
    const pct = agreedPartialPct(milestone.cancellation_reason);
    if (pct == null) return false;
    const plan = computeSettlement(payment, pct);
    if (!plan.ok || plan.kind !== KIND.SPLIT) return false;
    if (Number(payment.amount_refunded_cents) !== plan.refund_cents) return false;
    if (Number(payment.service_refunded_cents) !== plan.ledger.service_refunded_cents) return false;
    if (Number(payment.customer_fee_refunded_cents) !== plan.ledger.customer_fee_refunded_cents) return false;
    if (!reversalsMatch(payment, plan.ledger)) return false;
    const transfer = Number(payment.provider_net_cents) - Number(payment.provider_net_reversed_cents);
    return transfer === plan.transfer_cents && transfer > 0;
}

function stripeAccountId(value) {
    if (!value) return null;
    if (typeof value === 'string') return value;
    return value.id || null;
}

// Lecture seule : un remboursement, un transfert, la destination Connect, le rattachement à la charge,
// aucune contrepassation Stripe. N'appelle ni refunds.create ni transfers.create.
async function readAmicableStripeEvidence(ctx, { refundId, transferId }) {
    const payment = ctx.loaded && ctx.loaded.payment;
    const milestone = ctx.loaded && ctx.loaded.milestone;
    const plan = ctx.plan;
    if (!payment || !plan || !refundId || !transferId) {
        return refuse(409, 'STRIPE_EVIDENCE_MISMATCH', { resumable: true, stripe_called: false });
    }
    let connect;
    try {
        connect = await ctx.connectAccount(payment.provider_id);
    } catch (_) {
        return refuse(502, 'STRIPE_READ_UNCERTAIN', { resumable: true, stripe_called: false });
    }
    if (!connect || connect.ok !== true || !connect.accountId) {
        return refuse(409, (connect && connect.code) || 'CONNECT_NOT_READY', { resumable: true, stripe_called: false });
    }
    let charge;
    let refundPage;
    let transfer;
    try {
        charge = await ctx.stripe.charges.retrieve(payment.stripe_charge_id);
        refundPage = await ctx.stripe.refunds.list({ payment_intent: payment.stripe_payment_intent_id, limit: 10 });
        transfer = await ctx.stripe.transfers.retrieve(transferId);
    } catch (_) {
        return refuse(502, 'STRIPE_READ_UNCERTAIN', { resumable: true, stripe_called: false });
    }
    let matches = false;
    try {
        const rawRefunds = refundPage && refundPage.data;
        const refunds = (Array.isArray(rawRefunds) ? rawRefunds : []).filter((row) => row && row.id && !['canceled', 'failed'].includes(String(row.status || '')));
        const destination = stripeAccountId(transfer && transfer.destination);
        const source = stripeAccountId(transfer && transfer.source_transaction);
        const meta = (transfer && transfer.metadata) || {};
        const paidSince = Math.floor(new Date(payment.created_at || payment.funded_at || 0).getTime() / 1000);
        const listParams = { destination: connect.accountId, limit: 100 };
        if (paidSince > 0) listParams.created = { gte: paidSince - 3600 };
        const earlier = await collect(ctx.stripe.transfers.list(listParams), 1000);
        const plain = earlier.map((row) => ({
            id: row && row.id,
            amount: Number(row && row.amount),
            destination: stripeAccountId(row && row.destination),
            reversed: row && row.reversed === true,
            amount_reversed: Number(row && row.amount_reversed || 0),
            metadata: { milestone_id: row && row.metadata && row.metadata.milestone_id }
        }));
        const listed = existingMilestoneTransferDecision(plain, milestone && milestone.id, plan.transfer_cents, connect.accountId);
        matches = !!(charge
            && charge.livemode === (ctx.live === true)
            && Number(charge.amount_refunded) === plan.refund_cents
            && refunds.length === 1
            && refunds[0].id === refundId
            && Number(refunds[0].amount) === plan.refund_cents
            && transfer
            && Number(transfer.amount) === plan.transfer_cents
            && String(transfer.currency || '').toLowerCase() === 'eur'
            && destination === connect.accountId
            && transfer.reversed !== true
            && Number(transfer.amount_reversed || 0) === 0
            && source === payment.stripe_charge_id
            && meta.kind === 'amicable_partial'
            && String(meta.provider_share_pct) === String(plan.provider_share_pct)
            && String(meta.payment_id) === String(payment.id)
            && String(meta.milestone_id) === String(milestone && milestone.id)
            && listed.action === 'complete'
            && listed.transferId === transferId
            && earlier.length < 1000);
    } catch (err) {
        console.log('[amicable-partial] evidence', String(err && err.name || 'Error'), evidenceFrame(err));
        return refuse(502, 'STRIPE_READ_UNCERTAIN', { resumable: true, stripe_called: false });
    }
    if (!matches) return refuse(409, 'STRIPE_EVIDENCE_MISMATCH', { resumable: true, stripe_called: false });
    return { ok: true };
}

// La reprise d'objets déjà créés ne reçoit que des lectures. Un create lève avant tout appel réseau.
function readOnlyStripe(stripe) {
    const forbid = (name) => async () => {
        const error = new Error(name);
        error.code = 'CREATE_FORBIDDEN';
        throw error;
    };
    return {
        charges: { retrieve: (...args) => stripe.charges.retrieve(...args) },
        refunds: {
            list: (...args) => stripe.refunds.list(...args),
            create: forbid('refunds.create')
        },
        transfers: {
            list: (...args) => stripe.transfers.list(...args),
            retrieve: (...args) => stripe.transfers.retrieve(...args),
            create: forbid('transfers.create')
        }
    };
}

// --- 2. Protections ---------------------------------------------------------------------------------------------------

// Exécution Live autorisée seulement si liveExecutionReadiness est complète. L'ancienne base reste refusée.
// La nouvelle production (bmbmdnyt) est la seule cible. Stripe Test hors production ne change pas.
const LIVE_EXECUTION_CODE_UNLOCKED = true;
const LIVE_ARM_MAX_HOURS = 24;

function supabaseUrl(e) {
    return String((e && e.SUPABASE_URL) || '');
}

function isLegacyProduction(e) {
    return supabaseUrl(e).includes(LEGACY_PRODUCTION_REF);
}

function isProductionTarget(e, productionTarget) {
    if (isLegacyProduction(e)) return false;
    if (supabaseUrl(e).includes(LIVE_PRODUCTION_REF)) return true;
    return productionTarget === true;
}

// Conditions cumulatives d'une exécution Live. Rien n'est supposé : chaque condition manquante est nommée.
// `codeUnlocked` n'est injectable que pour les tests de cette fonction ; executionGate utilise toujours la constante.
function liveExecutionReadiness(env, { productionTarget, adminId, now, codeUnlocked } = {}) {
    const e = env || {};
    const unmet = [];
    if (codeUnlocked !== undefined ? codeUnlocked !== true : LIVE_EXECUTION_CODE_UNLOCKED !== true) unmet.push('CODE_LOCKED');
    if (String(e.LYANN_DISPUTE_SETTLEMENT_EXECUTION || '') !== '1') unmet.push('EXECUTION_FLAG_ABSENT');
    if (!String(e.STRIPE_SECRET_KEY || '').startsWith('sk_live_')) unmet.push('STRIPE_KEY_NOT_LIVE');
    if (String(e.STRIPE_LIVE_ENABLED || '') !== 'true') unmet.push('STRIPE_LIVE_NOT_ENABLED');
    if (!isProductionTarget(e, productionTarget)) unmet.push('NOT_PRODUCTION_TARGET');
    // Armement daté : l'ouverture Live expire d'elle-même (24 h au plus), elle ne reste jamais ouverte par oubli.
    const armedUntil = Date.parse(String(e.LYANN_DISPUTE_SETTLEMENT_LIVE_ARMED_UNTIL || ''));
    const clock = Number.isFinite(Number(now)) ? Number(now) : Date.now();
    if (!Number.isFinite(armedUntil) || armedUntil <= clock || armedUntil - clock > LIVE_ARM_MAX_HOURS * 3600 * 1000) {
        unmet.push('LIVE_ARM_ABSENT_OR_EXPIRED');
    }
    const allowed = String(e.LYANN_DISPUTE_SETTLEMENT_LIVE_ADMINS || '').split(',').map((s) => s.trim()).filter(Boolean);
    if (!adminId || !allowed.includes(String(adminId))) unmet.push('ADMIN_NOT_ALLOWLISTED');
    const ceiling = Number(e.LYANN_DISPUTE_SETTLEMENT_LIVE_MAX_CENTS);
    if (!Number.isSafeInteger(ceiling) || ceiling <= 0) unmet.push('CEILING_MISSING');
    return { ready: unmet.length === 0, unmet };
}

function executionGate(env, { productionTarget, adminId, now } = {}) {
    const e = env || {};
    if (String(e.LYANN_DISPUTE_SETTLEMENT_EXECUTION || '') !== '1') return { open: false, code: 'EXECUTION_DISABLED' };
    if (isLegacyProduction(e)) return { open: false, code: 'PRODUCTION_FORBIDDEN' };
    const testKey = String(e.STRIPE_SECRET_KEY || '').startsWith('sk_test_') && String(e.STRIPE_LIVE_ENABLED || '') !== 'true';
    const production = isProductionTarget(e, productionTarget);
    if (testKey && !production) return { open: true, code: 'OPEN', mode: 'test' };
    if (!LIVE_EXECUTION_CODE_UNLOCKED) return { open: false, code: testKey ? 'PRODUCTION_FORBIDDEN' : 'STRIPE_TEST_ONLY' };
    const readiness = liveExecutionReadiness(e, { productionTarget, adminId, now });
    if (!readiness.ready) return { open: false, code: 'LIVE_NOT_READY', unmet: readiness.unmet };
    return { open: true, code: 'OPEN', mode: 'live' };
}

// Plafond Live par règlement : remboursement + versement ne dépassent jamais le montant configuré.
function liveCeilingCheck(plan, env) {
    const ceiling = Number(env && env.LYANN_DISPUTE_SETTLEMENT_LIVE_MAX_CENTS);
    if (!Number.isSafeInteger(ceiling) || ceiling <= 0) return refuse(403, 'LIVE_CEILING_MISSING', { stripe_called: false });
    if (Number(plan.refund_cents) + Number(plan.transfer_cents) > ceiling) return refuse(403, 'LIVE_CEILING_EXCEEDED', { stripe_called: false });
    return { ok: true };
}

function paymentDecisionCheck(payment) {
    if (!payment) return refuse(404, 'PAYMENT_NOT_FOUND');
    if (String(payment.payment_status || '') !== 'DISPUTED') return refuse(409, 'PAYMENT_STATE');
    if (hasTransferEvidence(payment)) return refuse(409, 'TRANSFER_EXISTS');
    if (payment.stripe_refund_id) return refuse(409, 'REFUND_EXISTS');
    if (whole(payment.amount_refunded_cents)) return refuse(409, 'REFUND_EXISTS');
    return { ok: true };
}

function chargeCheck(charge, payment, expectedRefundedCents, { live } = {}) {
    if (!charge || !charge.id || !payment.stripe_charge_id || String(charge.id) !== String(payment.stripe_charge_id)) {
        return refuse(409, 'CHARGE_UNKNOWN');
    }
    // La charge doit être dans le même mode que l'exécution : Test aujourd'hui, Live seulement si le verrou de code est levé.
    if (charge.livemode !== (live === true)) return refuse(409, 'CHARGE_LIVEMODE');
    if (charge.status !== 'succeeded' || Number(charge.amount) !== Number(payment.customer_total_cents)
        || String(charge.currency || '').toLowerCase() !== 'eur') {
        return refuse(409, 'CHARGE_MISMATCH');
    }
    if (charge.disputed === true || charge.dispute) return refuse(409, 'CHARGE_DISPUTED');
    if (Number(charge.amount_refunded || 0) !== Number(expectedRefundedCents)) return refuse(409, 'CHARGE_REFUND_STATE');
    return { ok: true };
}

// Erreur Stripe définitive : la requête n'a pas pu créer l'objet. Toute autre erreur (réseau, 5xx, limite, clé
// d'idempotence) reste incertaine : l'état est conservé et la reprise relit Stripe avant de rejouer.
function definitiveStripeFailure(err) {
    if (!err) return false;
    const type = String(err.type || err.rawType || '');
    if (['StripeInvalidRequestError', 'StripeCardError', 'StripePermissionError', 'StripeAuthenticationError'].includes(type)) return true;
    const status = Number(err.statusCode);
    return Number.isFinite(status) && status >= 400 && status < 500 && status !== 409 && status !== 429;
}

function evidenceFrame(err) {
    return String(err && err.stack || '')
        .split('\n')
        .slice(0, 3)
        .map((line) => line.replace(/\(.*\)/g, '').replace(/\/\S+/g, '').trim())
        .filter(Boolean)
        .join(' | ')
        .slice(0, 160);
}

async function collect(list, max) {
    // La promesse de liste Stripe porte aussi un itérateur qui pagine tout le compte.
    // On ne lit que la page demandée.
    const page = await list;
    if (Array.isArray(page && page.data)) return page.data.slice(0, max);
    if (page && typeof page[Symbol.asyncIterator] === 'function') {
        const rows = [];
        for await (const row of page) {
            rows.push(row);
            if (rows.length >= max) break;
        }
        return rows;
    }
    return [];
}

function planFromDispute(dispute, payment) {
    if (!dispute || dispute.provider_share_pct == null) return refuse(409, 'NO_DECISION');
    const plan = computeSettlement(payment, Number(dispute.provider_share_pct));
    if (!plan.ok) return plan;
    if (Number(dispute.settlement_refund_cents) !== plan.refund_cents
        || Number(dispute.settlement_release_cents) !== plan.transfer_cents
        || Number(dispute.settlement_retained_cents) !== plan.retained_cents
        || Number(dispute.settlement_total_cents) !== plan.total_cents) {
        return refuse(409, 'PLAN_MISMATCH');
    }
    return plan;
}

// --- 3. Aperçu, décision, exécution -------------------------------------------------------------------------------------

async function previewSettlement({ disputeId, pct, deps }) {
    const { store, env } = deps;
    const loaded = await store.load(disputeId);
    if (!loaded || !loaded.dispute) return refuse(404, 'DISPUTE_NOT_FOUND');
    const { dispute, payment } = loaded;
    const gate = executionGate(env, { productionTarget: deps.productionTarget && deps.productionTarget() });
    const base = {
        dispute_id: dispute.id,
        dispute_status: dispute.status,
        settlement_status: dispute.settlement_status || null,
        execution: gate
    };
    if (pct == null || pct === '') {
        // Sans pourcentage : l'état courant de la décision, tel qu'enregistré.
        return {
            ok: true,
            ...base,
            decided: dispute.settlement_status ? {
                provider_share_pct: dispute.provider_share_pct,
                refund_cents: dispute.settlement_refund_cents,
                transfer_cents: dispute.settlement_release_cents,
                retained_cents: dispute.settlement_retained_cents,
                total_cents: dispute.settlement_total_cents,
                last_error: dispute.settlement_last_error || null
            } : null
        };
    }
    const percent = Number(pct);
    const plan = computeSettlement(payment, percent);
    if (!plan.ok) return plan;
    const eligible = decisionEligibility(dispute, payment);
    return { ok: true, ...base, plan, eligible: eligible.ok, eligibility_code: eligible.ok ? null : eligible.code };
}

function decisionEligibility(dispute, payment) {
    const status = String(dispute.status || '').toUpperCase();
    if (dispute.settlement_status) return refuse(409, 'ALREADY_DECIDED');
    if (DISPUTE_CLOSED.has(status) && !DISPUTE_SETTLEABLE_AFTER_CLOSE.has(status)) return refuse(409, 'DISPUTE_CLOSED');
    return paymentDecisionCheck(payment);
}

async function decideSettlement({ disputeId, adminId, pct, note, deps }) {
    const { store } = deps;
    const cleanNote = String(note || '').trim().slice(0, 2000);
    if (!cleanNote) return refuse(400, 'NOTE_REQUIRED');
    if (typeof pct !== 'number' || !Number.isInteger(pct) || pct < 0 || pct > 100) return refuse(400, 'INVALID_PERCENT');
    const loaded = await store.load(disputeId);
    if (!loaded || !loaded.dispute) return refuse(404, 'DISPUTE_NOT_FOUND');
    const { dispute, payment } = loaded;
    if (dispute.settlement_status) {
        if (Number(dispute.provider_share_pct) === pct) {
            return { ok: true, idempotent: true, status: dispute.settlement_status, plan: planFromDispute(dispute, payment) };
        }
        return refuse(409, 'ALREADY_DECIDED');
    }
    const eligible = decisionEligibility(dispute, payment);
    if (!eligible.ok) return eligible;
    const plan = computeSettlement(payment, pct);
    if (!plan.ok) return plan;
    const decided = await store.decide({ disputeId, adminId, pct, note: cleanNote, plan, paymentId: payment.id });
    if (!decided || decided.ok !== true) {
        return refuse(Number(decided && decided.http) || 409, (decided && decided.code) || 'DECISION_REFUSED');
    }
    if (typeof deps.notify === 'function') {
        await deps.notify({ phase: 'decided', dispute: loaded.dispute, requestId: loaded.requestId, plan });
    }
    return { ok: true, status: STATUS.PLANNED, plan, execution_executed: false };
}

async function executeSettlement({ disputeId, adminId, deps }) {
    const { store, env } = deps;
    const gate = executionGate(env, { productionTarget: deps.productionTarget && deps.productionTarget(), adminId });
    if (!gate.open) return refuse(gate.code === 'EXECUTION_DISABLED' ? 409 : 403, gate.code, { stripe_called: false });
    if (!deps.stripe) return refuse(503, 'STRIPE_CONFIG_MISSING', { stripe_called: false });

    const loaded = await store.load(disputeId);
    if (!loaded || !loaded.dispute) return refuse(404, 'DISPUTE_NOT_FOUND');
    const { dispute, payment } = loaded;
    if (!dispute.settlement_status) return refuse(409, 'NO_DECISION');
    if (dispute.settlement_status === STATUS.DONE) {
        if (typeof deps.notify === 'function') {
            await deps.notify({ phase: 'executed', dispute, requestId: loaded.requestId, plan: planFromDispute(dispute, payment) });
        }
        return { ok: true, idempotent: true, status: STATUS.DONE, refund_id: dispute.settlement_refund_id || null, transfer_id: dispute.settlement_transfer_id || null };
    }
    if (dispute.settlement_status === STATUS.REVIEW) return refuse(409, 'REVIEW_REQUIRED');
    if (!payment) return refuse(404, 'PAYMENT_NOT_FOUND');
    if (String(loaded.milestone && loaded.milestone.status || '') === 'RELEASED') return refuse(409, 'MILESTONE_STATE');

    const plan = planFromDispute(dispute, payment);
    if (!plan.ok) return plan;
    if (gate.mode === 'live') {
        const ceiling = liveCeilingCheck(plan, env);
        if (!ceiling.ok) return ceiling;
        if (String(payment.stripe_funds || '') !== 'live') {
            return refuse(403, 'LIVE_BETA_FORBIDDEN', { stripe_called: false });
        }
        const allowed = typeof deps.liveBetaAllowed === 'function' ? await deps.liveBetaAllowed(payment) : false;
        if (allowed !== true) return refuse(403, 'LIVE_BETA_FORBIDDEN', { stripe_called: false });
    }

    const claim = await store.claim({ disputeId, adminId, leaseSeconds: LEASE_SECONDS });
    if (!claim || claim.ok !== true) {
        return refuse(409, (claim && claim.code) || 'SETTLEMENT_IN_PROGRESS');
    }
    const ctx = { ...deps, store, disputeId, adminId, token: claim.token, attempt: Number(claim.attempt) || 1, plan, loaded, live: gate.mode === 'live' };

    let outcome;
    try {
        outcome = plan.refund_cents === 0
            ? await transferStage(ctx, null)
            : (claim.status === STATUS.REFUND_DONE
                ? await transferStage(ctx, dispute.settlement_refund_id)
                : await refundStage(ctx));
    } catch (err) {
        // Erreur inattendue : l'état persistant reste le dernier état sûr, la reprise relit Stripe.
        console.error('[dispute-settlement] unexpected', String(err && err.message || err).slice(0, 160));
        outcome = refuse(500, 'SETTLEMENT_ERROR', { resumable: true });
    }
    if (outcome.release !== false) {
        await store.release({ disputeId, token: claim.token, error: outcome.ok ? null : outcome.code });
    }
    return outcome;
}

async function toReview(ctx, code) {
    await ctx.store.review({ disputeId: ctx.disputeId, token: ctx.token, reason: code });
    return { ...refuse(409, code, { status: STATUS.REVIEW }), release: false };
}

async function refundStage(ctx) {
    const { store, stripe, plan, loaded } = ctx;
    const payment = loaded.payment;

    // Compte Connect vérifié AVANT tout remboursement : un remboursement ne doit jamais précéder un versement impossible.
    if (plan.transfer_cents > 0) {
        const connect = await ctx.connectAccount(payment.provider_id || loaded.dispute.provider_id);
        if (!connect || connect.ok !== true) {
            return refuse(409, (connect && connect.code) || 'CONNECT_NOT_READY', { stripe_called: false, resumable: true });
        }
    }

    let charge;
    try {
        charge = await stripe.charges.retrieve(payment.stripe_charge_id);
    } catch (_) {
        return refuse(502, 'STRIPE_READ_UNCERTAIN', { resumable: true });
    }

    let listed;
    try {
        const page = await stripe.refunds.list({ payment_intent: payment.stripe_payment_intent_id, limit: 10 });
        listed = (page && page.data || []).filter((row) => row && row.id && !['canceled', 'failed'].includes(String(row.status || '')));
    } catch (_) {
        return refuse(502, 'STRIPE_READ_UNCERTAIN', { resumable: true });
    }

    let refundId = null;
    if (listed.length) {
        const sum = listed.reduce((acc, row) => acc + Number(row.amount || 0), 0);
        if (listed.length !== 1 || sum !== plan.refund_cents) return toReview(ctx, 'REFUND_TO_VERIFY');
        const adopted = chargeCheck(charge, payment, plan.refund_cents, { live: ctx.live });
        if (!adopted.ok) return toReview(ctx, 'REFUND_TO_VERIFY');
        refundId = listed[0].id;
    } else {
        const agreedHold = ctx.agreedCancellation === true
            && String(payment.payment_status || '') === 'SUCCEEDED'
            && String(ctx.loaded.milestone && ctx.loaded.milestone.cancellation_status || '').toUpperCase() === 'ACCEPTED';
        if (String(payment.payment_status || '') !== 'DISPUTED' && !agreedHold) return refuse(409, 'PAYMENT_STATE');
        if (hasTransferEvidence(payment) || whole(payment.amount_refunded_cents)) return refuse(409, 'TRANSFER_EXISTS');
        if (payment.stripe_refund_id && !isRefundReservation(payment.stripe_refund_id)) return refuse(409, 'REFUND_EXISTS');
        const fresh = chargeCheck(charge, payment, 0, { live: ctx.live });
        if (!fresh.ok) return fresh;

        const reserved = await store.reserveRefund({ disputeId: ctx.disputeId, token: ctx.token });
        if (!reserved || reserved.ok !== true) return refuse(409, (reserved && reserved.code) || 'CONCURRENCY_LOCK_FAILED');

        // 0/100 : même clé d'idempotence que le remboursement standard, donc jamais deux remboursements du même paiement.
        const key = ctx.refundIdempotencyKey
            || (plan.kind === KIND.FULL_REFUND
                ? refundIdempotencyKey(payment.id)
                : `lyann:dispute:${ctx.disputeId}:refund`);
        try {
            const refund = await stripe.refunds.create({
                payment_intent: payment.stripe_payment_intent_id,
                amount: plan.refund_cents,
                metadata: {
                    payment_id: String(payment.id),
                    kind: ctx.agreedCancellation ? 'amicable_partial' : 'dispute_settlement',
                    ...(ctx.agreedCancellation ? {} : { dispute_id: String(ctx.disputeId) })
                }
            }, { idempotencyKey: key });
            refundId = refund.id;
        } catch (err) {
            const recovered = err && (err.refund || (err.raw && err.raw.refund));
            if (recovered && recovered.id) {
                refundId = recovered.id;
            } else if (definitiveStripeFailure(err)) {
                await store.unreserveRefund({ disputeId: ctx.disputeId, token: ctx.token });
                return refuse(409, 'REFUND_REFUSED', { stripe_called: true, resumable: true });
            } else {
                return refuse(502, 'REFUND_UNCERTAIN', { stripe_called: true, resumable: true });
            }
        }
    }

    const recorded = await store.recordRefund({
        disputeId: ctx.disputeId,
        token: ctx.token,
        refundId,
        amountCents: plan.refund_cents
    });
    if (!recorded || recorded.ok !== true) {
        return refuse(500, (recorded && recorded.code) || 'REFUND_NOT_RECORDED', { refund_id: refundId, resumable: true });
    }
    if (plan.kind === KIND.FULL_REFUND) {
        return finish(ctx, { refund_id: refundId, transfer_id: null });
    }
    return transferStage(ctx, refundId);
}

async function transferStage(ctx, refundId) {
    const { store, stripe, plan } = ctx;
    // Relire le paiement : le remboursement vient d'être enregistré (ou l'a été par une exécution précédente).
    const loaded = await store.load(ctx.disputeId);
    const payment = loaded.payment;
    const milestone = loaded.milestone;
    if (hasTransferEvidence(payment) && payment.stripe_transfer_id) {
        return finish(ctx, { refund_id: refundId, transfer_id: payment.stripe_transfer_id, adopt: true });
    }
    if (hasTransferEvidence(payment)) return toReview(ctx, 'TRANSFER_TO_VERIFY');

    const connect = await ctx.connectAccount(payment.provider_id || loaded.dispute.provider_id);
    if (!connect || connect.ok !== true || !connect.accountId) {
        return refuse(409, (connect && connect.code) || 'CONNECT_NOT_READY', { refund_id: refundId, resumable: true });
    }

    let charge;
    try {
        charge = await stripe.charges.retrieve(payment.stripe_charge_id);
    } catch (_) {
        return refuse(502, 'STRIPE_READ_UNCERTAIN', { refund_id: refundId, resumable: true });
    }
    const checked = chargeCheck(charge, payment, plan.refund_cents, { live: ctx.live });
    if (!checked.ok) return { ...checked, refund_id: refundId, resumable: true };

    // Plafond strict : jamais plus que la décision, que la part nette du Lyanneur ni que le solde réel de la charge.
    const remaining = Number(charge.amount) - Number(charge.amount_refunded || 0);
    if (plan.transfer_cents > Number(payment.provider_net_cents) || plan.transfer_cents > remaining
        || plan.transfer_cents !== Number(loaded.dispute.settlement_release_cents)) {
        return toReview(ctx, 'TRANSFER_EXCEEDS_DECISION');
    }

    // Stripe oublie les clés d'idempotence après 24 h : chercher un versement déjà fait pour ce jalon avant d'en créer un.
    const paidSince = Math.floor(new Date(payment.created_at || payment.funded_at || 0).getTime() / 1000);
    const listParams = { destination: connect.accountId, limit: 100 };
    if (paidSince > 0) listParams.created = { gte: paidSince - 3600 };
    let earlier;
    try {
        earlier = await collect(stripe.transfers.list(listParams), 1000);
    } catch (_) {
        return refuse(502, 'STRIPE_READ_UNCERTAIN', { refund_id: refundId, resumable: true });
    }
    const previous = existingMilestoneTransferDecision(earlier, milestone.id, plan.transfer_cents, connect.accountId);
    if (previous.action === 'block' || earlier.length >= 1000) return toReview(ctx, previous.code || 'TRANSFER_TO_VERIFY');

    let transferId = null;
    if (previous.action === 'complete') {
        transferId = previous.transferId;
    } else {
        try {
            const transfer = await stripe.transfers.create({
                amount: plan.transfer_cents,
                currency: 'eur',
                destination: connect.accountId,
                source_transaction: payment.stripe_charge_id,
                description: ctx.agreedCancellation
                    ? `Versement Partie LYANN ${milestone.id} (annulation amiable)`
                    : `Versement Partie LYANN ${milestone.id} (litige ${ctx.disputeId})`,
                metadata: {
                    milestone_id: String(milestone.id),
                    payment_id: String(payment.id),
                    mission_id: String(payment.mission_id || ''),
                    provider_id: String(payment.provider_id || ''),
                    kind: ctx.agreedCancellation ? 'amicable_partial' : 'dispute_settlement',
                    provider_share_pct: String(plan.provider_share_pct),
                    ...(ctx.agreedCancellation ? {} : { dispute_id: String(ctx.disputeId) })
                }
            }, { idempotencyKey: ctx.transferIdempotencyKey
                ? `${ctx.transferIdempotencyKey}:${ctx.attempt}`
                : `lyann:dispute:${ctx.disputeId}:transfer:${ctx.attempt}` });
            transferId = transfer.id;
        } catch (err) {
            const recovered = err && (err.transfer || (err.raw && err.raw.transfer));
            if (recovered && recovered.id) {
                transferId = recovered.id;
            } else if (definitiveStripeFailure(err)) {
                // Même clé = même erreur rejouée : un nouvel essai prend un nouveau numéro.
                await store.bumpAttempt({ disputeId: ctx.disputeId, token: ctx.token });
                return refuse(409, 'TRANSFER_REFUSED', { refund_id: refundId, stripe_called: true, resumable: true });
            } else {
                return refuse(502, 'TRANSFER_UNCERTAIN', { refund_id: refundId, stripe_called: true, resumable: true });
            }
        }
    }
    return finish(ctx, { refund_id: refundId, transfer_id: transferId });
}

async function finish(ctx, { refund_id, transfer_id, adopt }) {
    const { store, plan } = ctx;
    // Reprise : relire les objets Stripe déjà créés. Aucun second remboursement, aucun second transfert.
    if (adopt === true && plan.kind !== KIND.FULL_REFUND) {
        const evidence = await readAmicableStripeEvidence(ctx, { refundId: refund_id, transferId: transfer_id });
        if (!evidence.ok) return evidence;
    }
    // 0/100 : l'enregistrement du remboursement clôt déjà le règlement (aucun transfert).
    if (plan.kind !== KIND.FULL_REFUND) {
        const recorded = await store.recordTransfer({
            disputeId: ctx.disputeId,
            token: ctx.token,
            transferId: transfer_id,
            amountCents: plan.transfer_cents
        });
        if (!recorded || recorded.ok !== true) {
            return refuse(500, (recorded && recorded.code) || 'SETTLEMENT_NOT_RECORDED', { refund_id, transfer_id, resumable: true });
        }
    }
    const after = await store.load(ctx.disputeId);
    if (typeof ctx.notify === 'function' && after && after.dispute) {
        await ctx.notify({ phase: 'executed', dispute: after.dispute, requestId: after.requestId, plan });
    }
    return { ok: true, status: STATUS.DONE, refund_id, transfer_id, adopted: adopt === true };
}

// Annulation amiable partielle : mêmes étapes Stripe que le règlement de litige (remboursement, puis transfert,
// clôture seulement après les deux). Pas d'armement administrateur. Le paiement reste SUCCEEDED et le jalon ACCEPTED.
function amicableExecutionGate(env, { payment, liveBetaAllowed, productionTarget } = {}) {
    const e = env || {};
    const secret = String(e.STRIPE_SECRET_KEY || '');
    const liveKey = secret.startsWith('sk_live_');
    const fundsLive = String(payment && payment.stripe_funds || '') === 'live';
    if (fundsLive || liveKey) {
        if (isLegacyProduction(e)) return { open: false, code: 'PRODUCTION_FORBIDDEN' };
        if (!liveKey || String(e.STRIPE_LIVE_ENABLED || '') !== 'true') return { open: false, code: 'LIVE_REFUNDS_CLOSED' };
        if (!fundsLive || liveBetaAllowed !== true) return { open: false, code: 'LIVE_BETA_FORBIDDEN' };
        if (!isProductionTarget(e, productionTarget === true)) return { open: false, code: 'PRODUCTION_FORBIDDEN' };
        return { open: true, mode: 'live' };
    }
    if (secret && !secret.startsWith('sk_test_')) return { open: false, code: 'STRIPE_CONFIG_MISSING' };
    return { open: true, mode: 'test' };
}

async function executeAgreedPartial({ payment, milestone, pct, deps }) {
    const env = (deps && deps.env) || {};
    const plan = computeSettlement(payment, pct);
    if (!plan.ok) return { ...plan, stripe_called: false };
    if (plan.kind !== KIND.SPLIT) return refuse(409, 'NOT_PARTIAL', { stripe_called: false });
    if (!milestone || String(milestone.cancellation_status || '').toUpperCase() !== 'ACCEPTED') {
        return refuse(409, 'AGREEMENT_REQUIRED', { stripe_called: false });
    }
    if (String(milestone.status || '') === 'DISPUTED' || String(payment.payment_status || '') === 'DISPUTED') {
        return refuse(409, 'DISPUTED', { stripe_called: false });
    }
    const fundsLive = String(payment.stripe_funds || '') === 'live';
    const liveKey = String(env.STRIPE_SECRET_KEY || '').startsWith('sk_live_');
    let liveBetaAllowed = false;
    if (fundsLive || liveKey) {
        liveBetaAllowed = typeof deps.liveBetaAllowed === 'function'
            ? await deps.liveBetaAllowed(payment)
            : deps.liveBetaAllowed === true;
    }
    const gate = amicableExecutionGate(env, {
        payment,
        liveBetaAllowed,
        productionTarget: deps.productionTarget && deps.productionTarget()
    });
    if (!gate.open) return refuse(gate.code === 'LIVE_REFUNDS_CLOSED' ? 409 : 403, gate.code, { stripe_called: false });
    if (!deps.stripe) return refuse(503, 'STRIPE_CONFIG_MISSING', { stripe_called: false });
    if (!deps.store) return refuse(500, 'STORE_MISSING', { stripe_called: false });

    const store = deps.store;
    const disputeId = milestone.id;
    const loaded = await store.load(disputeId);
    if (!loaded || !loaded.payment || !loaded.milestone) return refuse(404, 'PAYMENT_NOT_FOUND', { stripe_called: false });
    if (loaded.dispute.settlement_status === STATUS.DONE && String(loaded.milestone.status || '') === 'RELEASED') {
        return {
            ok: true,
            idempotent: true,
            status: STATUS.DONE,
            stripe_called: false,
            refund_cents: plan.refund_cents,
            transfer_cents: plan.transfer_cents,
            retained_cents: plan.retained_cents
        };
    }
    if (loaded.dispute.settlement_status === STATUS.REVIEW) return refuse(409, 'REVIEW_REQUIRED', { stripe_called: false });

    const claim = await store.claim({ disputeId, leaseSeconds: LEASE_SECONDS });
    if (!claim || claim.ok !== true) {
        return refuse(409, (claim && claim.code) || 'SETTLEMENT_IN_PROGRESS', { stripe_called: false });
    }
    const ctx = {
        ...deps,
        store,
        disputeId,
        token: claim.token,
        attempt: Number(claim.attempt) || 1,
        plan,
        loaded,
        live: gate.mode === 'live',
        agreedCancellation: true,
        refundIdempotencyKey: `lyann:amicable:${payment.id}:refund`,
        transferIdempotencyKey: `lyann:amicable:${payment.id}:transfer`
    };
    let outcome;
    const stage = claim.status === STATUS.DONE ? 'done' : (claim.status === STATUS.REFUND_DONE ? 'refund-done' : 'planned');
    try {
        if (claim.status === STATUS.DONE) {
            outcome = await finish(Object.assign({}, ctx, { stripe: readOnlyStripe(ctx.stripe) }), {
                refund_id: loaded.dispute.settlement_refund_id,
                transfer_id: loaded.dispute.settlement_transfer_id,
                adopt: true
            });
        } else {
            outcome = claim.status === STATUS.REFUND_DONE
                ? await transferStage(ctx, loaded.dispute.settlement_refund_id)
                : await refundStage(ctx);
        }
    } catch (err) {
        const where = String(err && err.stack || '').split('\n').slice(1, 4)
            .map((line) => ((line.match(/at ([A-Za-z0-9_$.]+)/) || [])[1] || ''))
            .filter(Boolean)
            .join('>')
            .slice(0, 100);
        console.log('[amicable-partial] unexpected', stage, String(err && err.name || 'Error'), where);
        outcome = refuse(500, 'SETTLEMENT_ERROR', { resumable: true, failure: stage + ':' + String(err && err.name || 'Error') + ':' + where });
    }
    if (outcome.release !== false) {
        await store.release({ disputeId, token: claim.token, error: outcome.ok ? null : outcome.code });
    }
    return {
        ...outcome,
        stripe_called: outcome.ok ? outcome.idempotent !== true && outcome.adopted !== true : outcome.stripe_called === true,
        refund_cents: plan.refund_cents,
        transfer_cents: plan.transfer_cents,
        retained_cents: plan.retained_cents
    };
}

function amicableSettlementView(payment, milestone, plan, meta) {
    const refundId = payment && payment.stripe_refund_id && !isRefundReservation(payment.stripe_refund_id)
        ? payment.stripe_refund_id
        : null;
    let status = STATUS.PLANNED;
    if (refundId && payment.stripe_transfer_id && Number(payment.amount_refunded_cents) === plan.refund_cents) status = STATUS.DONE;
    else if (meta && meta.amicable_review) status = STATUS.REVIEW;
    else if (refundId && payment.payment_status === 'PARTIALLY_REFUNDED' && !payment.stripe_transfer_id
        && Number(payment.amount_refunded_cents) === plan.refund_cents) status = STATUS.REFUND_DONE;
    return {
        id: milestone && milestone.id,
        provider_id: payment && payment.provider_id,
        provider_share_pct: plan.provider_share_pct,
        settlement_status: status,
        settlement_refund_cents: plan.refund_cents,
        settlement_release_cents: plan.transfer_cents,
        settlement_retained_cents: plan.retained_cents,
        settlement_total_cents: plan.total_cents,
        settlement_refund_id: refundId,
        settlement_transfer_id: payment && payment.stripe_transfer_id || null,
        settlement_attempt: Number(meta && meta.amicable_attempt) || 1
    };
}

function createAmicableMemoryStore(world) {
    const clone = (value) => JSON.parse(JSON.stringify(value));
    const payment = () => world.payment;
    const milestone = () => world.milestone;
    const plan = () => world.plan;
    const pending = () => refundReservationId(payment().id);
    const meta = () => payment().metadata || {};
    const view = () => amicableSettlementView(payment(), milestone(), plan(), meta());
    const now = () => (world.clock ? world.clock.t : Date.now());
    const tokenOk = (token) => !!(world.lease && world.lease.token === token);
    return {
        async load() {
            return { dispute: view(), payment: clone(payment()), milestone: clone(milestone()), requestId: world.requestId || null };
        },
        async claim({ leaseSeconds }) {
            const status = view().settlement_status;
            if (status === STATUS.DONE && milestone().status === 'RELEASED') return { ok: false, code: 'ALREADY_DONE' };
            if (status === STATUS.REVIEW) return { ok: false, code: 'REVIEW_REQUIRED' };
            if (world.lease && world.lease.until > now()) return { ok: false, code: 'SETTLEMENT_IN_PROGRESS' };
            const token = `amicable-${now()}-${Math.random().toString(16).slice(2)}`;
            world.lease = { token, until: now() + (leaseSeconds || LEASE_SECONDS) * 1000 };
            return { ok: true, token, status, attempt: view().settlement_attempt };
        },
        async release({ token, error }) {
            if (tokenOk(token)) {
                world.lease = null;
                world.lastError = error || null;
            }
            return { ok: true };
        },
        async reserveRefund({ token }) {
            if (!tokenOk(token)) return { ok: false, code: 'CLAIM_LOST' };
            const row = payment();
            if (row.stripe_refund_id === pending()) return { ok: true };
            if (row.payment_status === 'SUCCEEDED' && !row.stripe_refund_id && !row.stripe_transfer_id) {
                row.stripe_refund_id = pending();
                return { ok: true };
            }
            return { ok: false, code: 'CONCURRENCY_LOCK_FAILED' };
        },
        async unreserveRefund({ token }) {
            if (!tokenOk(token)) return { ok: false, code: 'CLAIM_LOST' };
            if (payment().stripe_refund_id === pending()) payment().stripe_refund_id = null;
            return { ok: true };
        },
        async recordRefund({ token, refundId, amountCents }) {
            if (!tokenOk(token)) return { ok: false, code: 'CLAIM_LOST' };
            const row = payment();
            const ledger = plan().ledger;
            if (amountCents !== plan().refund_cents) return { ok: false, code: 'AMOUNT_MISMATCH' };
            if (row.payment_status === 'PARTIALLY_REFUNDED' && row.stripe_refund_id === refundId
                && Number(row.amount_refunded_cents) === amountCents && !isRefundReservation(row.stripe_refund_id)) {
                if (reversalsMatch(row, ledger)) return { ok: true, idempotent: true };
                if (!reversalsBackfillable(row, ledger)) return { ok: false, code: 'LEDGER_CONFLICT' };
                applyAmicableLedger(row, ledger);
                return { ok: true, backfilled: true };
            }
            if (row.payment_status !== 'SUCCEEDED' || row.stripe_refund_id !== pending()) {
                return { ok: false, code: 'CONCURRENCY_LOCK_FAILED' };
            }
            Object.assign(row, {
                payment_status: 'PARTIALLY_REFUNDED',
                stripe_refund_id: refundId,
                amount_refunded_cents: ledger.amount_refunded_cents,
                service_refunded_cents: ledger.service_refunded_cents,
                customer_fee_refunded_cents: ledger.customer_fee_refunded_cents,
                provider_fee_reversed_cents: ledger.provider_fee_reversed_cents,
                provider_net_reversed_cents: ledger.provider_net_reversed_cents
            });
            return { ok: true };
        },
        async bumpAttempt({ token }) {
            if (!tokenOk(token)) return { ok: false, code: 'CLAIM_LOST' };
            payment().metadata = Object.assign({}, meta(), { amicable_attempt: (Number(meta().amicable_attempt) || 1) + 1 });
            return { ok: true };
        },
        async review({ token, reason }) {
            if (!tokenOk(token)) return { ok: false, code: 'CLAIM_LOST' };
            payment().metadata = Object.assign({}, meta(), { amicable_review: reason });
            world.lease = null;
            return { ok: true };
        },
        async recordTransfer({ token, transferId, amountCents }) {
            if (!tokenOk(token)) return { ok: false, code: 'CLAIM_LOST' };
            const row = payment();
            const ledger = plan().ledger;
            if (amountCents !== plan().transfer_cents || Number(row.amount_refunded_cents) !== plan().refund_cents) {
                return { ok: false, code: 'AMOUNT_MISMATCH' };
            }
            if (row.payment_status !== 'PARTIALLY_REFUNDED' || isRefundReservation(row.stripe_refund_id)) {
                return { ok: false, code: 'REFUND_NOT_DONE' };
            }
            if (row.stripe_reversal_id) return { ok: false, code: 'REVERSAL_PRESENT' };
            if (row.stripe_transfer_id && row.stripe_transfer_id !== transferId) return { ok: false, code: 'TRANSFER_EXISTS' };
            if (!reversalsMatch(row, ledger)) {
                if (!reversalsBackfillable(row, ledger)) return { ok: false, code: 'LEDGER_CONFLICT' };
                applyAmicableLedger(row, ledger);
            }
            if (!reversalsMatch(row, ledger)) return { ok: false, code: 'LEDGER_INCOMPLETE' };
            const alreadyClosed = row.stripe_transfer_id === transferId
                && row.transfer_status === 'TRANSFERRED'
                && milestone().status === 'RELEASED';
            row.stripe_transfer_id = transferId;
            row.transfer_status = 'TRANSFERRED';
            if (!row.released_at) row.released_at = new Date(now()).toISOString();
            milestone().status = 'RELEASED';
            if (row.metadata) delete row.metadata.amicable_review;
            return { ok: true, idempotent: alreadyClosed };
        }
    };
}

function createSupabaseAmicableStore(supabaseAdmin, { paymentId, milestoneId, plan }) {
    const pending = refundReservationId(paymentId);
    let heldToken = null;
    async function read() {
        const { data: payment } = await supabaseAdmin.from('payments').select('*').eq('id', paymentId).maybeSingle();
        const { data: milestone } = await supabaseAdmin.from('milestones').select('id, status, cancellation_status, quote_id').eq('id', milestoneId).maybeSingle();
        return { payment: payment || null, milestone: milestone || null };
    }
    function metaOf(payment) {
        return payment && payment.metadata && typeof payment.metadata === 'object' ? payment.metadata : {};
    }
    return {
        async load() {
            const row = await read();
            if (!row.payment || !row.milestone) return null;
            return {
                dispute: amicableSettlementView(row.payment, row.milestone, plan, metaOf(row.payment)),
                payment: row.payment,
                milestone: row.milestone,
                requestId: null
            };
        },
        async claim() {
            const row = await read();
            if (!row.payment) return { ok: false, code: 'PAYMENT_NOT_FOUND' };
            const dispute = amicableSettlementView(row.payment, row.milestone, plan, metaOf(row.payment));
            if (dispute.settlement_status === STATUS.DONE && row.milestone && row.milestone.status === 'RELEASED') {
                return { ok: false, code: 'ALREADY_DONE' };
            }
            if (dispute.settlement_status === STATUS.REVIEW) return { ok: false, code: 'REVIEW_REQUIRED' };
            const meta = metaOf(row.payment);
            if (Date.parse(meta.amicable_claim_until || 0) > Date.now()) return { ok: false, code: 'SETTLEMENT_IN_PROGRESS' };
            const token = crypto.randomUUID();
            const next = Object.assign({}, meta, {
                amicable_claim_token: token,
                amicable_claim_until: new Date(Date.now() + LEASE_SECONDS * 1000).toISOString()
            });
            const { data } = await supabaseAdmin.from('payments').update({ metadata: next }).eq('id', paymentId).select('metadata').maybeSingle();
            if (!data || !data.metadata || data.metadata.amicable_claim_token !== token) {
                return { ok: false, code: 'SETTLEMENT_IN_PROGRESS' };
            }
            heldToken = token;
            return { ok: true, token, status: dispute.settlement_status, attempt: dispute.settlement_attempt };
        },
        async release({ token }) {
            if (token !== heldToken) return { ok: true };
            const row = await read();
            const meta = Object.assign({}, metaOf(row.payment));
            if (meta.amicable_claim_token !== token) return { ok: true };
            delete meta.amicable_claim_token;
            delete meta.amicable_claim_until;
            await supabaseAdmin.from('payments').update({ metadata: meta }).eq('id', paymentId);
            heldToken = null;
            return { ok: true };
        },
        async reserveRefund({ token }) {
            const row = await read();
            if (metaOf(row.payment).amicable_claim_token !== token) return { ok: false, code: 'CLAIM_LOST' };
            const { data } = await supabaseAdmin.from('payments').update({ stripe_refund_id: pending })
                .eq('id', paymentId)
                .eq('payment_status', 'SUCCEEDED')
                .is('stripe_refund_id', null)
                .is('stripe_transfer_id', null)
                .select('id')
                .maybeSingle();
            if (data && data.id) return { ok: true };
            const again = await read();
            if (again.payment && again.payment.stripe_refund_id === pending && metaOf(again.payment).amicable_claim_token === token) {
                return { ok: true };
            }
            return { ok: false, code: 'CONCURRENCY_LOCK_FAILED' };
        },
        async unreserveRefund({ token }) {
            const row = await read();
            if (metaOf(row.payment).amicable_claim_token !== token) return { ok: false, code: 'CLAIM_LOST' };
            if (row.payment && row.payment.stripe_refund_id === pending) {
                await supabaseAdmin.from('payments').update({ stripe_refund_id: null })
                    .eq('id', paymentId)
                    .eq('stripe_refund_id', pending)
                    .eq('payment_status', 'SUCCEEDED');
            }
            return { ok: true };
        },
        async recordRefund({ token, refundId, amountCents }) {
            const row = await read();
            if (metaOf(row.payment).amicable_claim_token !== token) return { ok: false, code: 'CLAIM_LOST' };
            if (amountCents !== plan.refund_cents) return { ok: false, code: 'AMOUNT_MISMATCH' };
            const ledger = plan.ledger;
            const sameRefund = row.payment
                && row.payment.payment_status === 'PARTIALLY_REFUNDED'
                && row.payment.stripe_refund_id === refundId
                && Number(row.payment.amount_refunded_cents) === amountCents
                && !isRefundReservation(row.payment.stripe_refund_id);
            if (sameRefund && reversalsMatch(row.payment, ledger)) return { ok: true, idempotent: true };
            if (sameRefund && !reversalsBackfillable(row.payment, ledger)) return { ok: false, code: 'LEDGER_CONFLICT' };
            if (!sameRefund) {
                const { data } = await supabaseAdmin.from('payments').update({
                    payment_status: 'PARTIALLY_REFUNDED',
                    stripe_refund_id: refundId,
                    amount_refunded_cents: ledger.amount_refunded_cents,
                    service_refunded_cents: ledger.service_refunded_cents,
                    customer_fee_refunded_cents: ledger.customer_fee_refunded_cents,
                    provider_fee_reversed_cents: ledger.provider_fee_reversed_cents,
                    provider_net_reversed_cents: ledger.provider_net_reversed_cents
                }).eq('id', paymentId)
                    .eq('payment_status', 'SUCCEEDED')
                    .eq('stripe_refund_id', pending)
                    .is('stripe_transfer_id', null)
                    .select('id')
                    .maybeSingle();
                if (data && data.id) return { ok: true };
            }
            const feeFilter = [0, ledger.provider_fee_reversed_cents];
            const netFilter = [0, ledger.provider_net_reversed_cents];
            const backfill = await supabaseAdmin.from('payments').update({
                service_refunded_cents: ledger.service_refunded_cents,
                customer_fee_refunded_cents: ledger.customer_fee_refunded_cents,
                provider_fee_reversed_cents: ledger.provider_fee_reversed_cents,
                provider_net_reversed_cents: ledger.provider_net_reversed_cents
            }).eq('id', paymentId)
                .eq('payment_status', 'PARTIALLY_REFUNDED')
                .eq('stripe_refund_id', refundId)
                .eq('amount_refunded_cents', amountCents)
                .in('provider_fee_reversed_cents', feeFilter)
                .in('provider_net_reversed_cents', netFilter)
                .select('id')
                .maybeSingle();
            if (backfill.data && backfill.data.id) return { ok: true, backfilled: true };
            const again = await read();
            if (again.payment && again.payment.stripe_refund_id === refundId
                && again.payment.payment_status === 'PARTIALLY_REFUNDED'
                && reversalsMatch(again.payment, ledger)) {
                return { ok: true, idempotent: true };
            }
            if (again.payment && again.payment.stripe_refund_id === refundId && !reversalsBackfillable(again.payment, ledger)) {
                return { ok: false, code: 'LEDGER_CONFLICT' };
            }
            return { ok: false, code: 'REFUND_NOT_RECORDED' };
        },
        async bumpAttempt({ token }) {
            const row = await read();
            const meta = metaOf(row.payment);
            if (meta.amicable_claim_token !== token) return { ok: false, code: 'CLAIM_LOST' };
            await supabaseAdmin.from('payments').update({
                metadata: Object.assign({}, meta, { amicable_attempt: (Number(meta.amicable_attempt) || 1) + 1 })
            }).eq('id', paymentId);
            return { ok: true };
        },
        async review({ token, reason }) {
            const row = await read();
            const meta = metaOf(row.payment);
            if (meta.amicable_claim_token !== token) return { ok: false, code: 'CLAIM_LOST' };
            const next = Object.assign({}, meta, { amicable_review: reason });
            delete next.amicable_claim_token;
            delete next.amicable_claim_until;
            await supabaseAdmin.from('payments').update({ metadata: next }).eq('id', paymentId);
            heldToken = null;
            return { ok: true };
        },
        async recordTransfer({ token, transferId, amountCents }) {
            if (amountCents !== plan.transfer_cents) return { ok: false, code: 'AMOUNT_MISMATCH' };
            const { data, error } = await supabaseAdmin.rpc('lyann_amicable_partial_finalize', {
                p_payment_id: paymentId,
                p_milestone_id: milestoneId,
                p_claim_token: token,
                p_transfer_id: transferId,
                p_refund_cents: plan.refund_cents,
                p_transfer_cents: plan.transfer_cents,
                p_fee_reversed: plan.ledger.provider_fee_reversed_cents,
                p_net_reversed: plan.ledger.provider_net_reversed_cents
            });
            if (error) return { ok: false, code: 'DB_ERROR' };
            if (!data || data.ok !== true) return { ok: false, code: (data && data.code) || 'MILESTONE_NOT_RELEASED' };
            return { ok: true, idempotent: data.idempotent === true };
        }
    };
}

// --- 4. Accès base (fonctions SQL de la migration 105) ----------------------------------------------------------------

function createSupabaseStore(supabaseAdmin) {
    async function rpc(name, args) {
        const { data, error } = await supabaseAdmin.rpc(name, args);
        if (error) return { ok: false, http: 500, code: 'DB_ERROR' };
        return data && typeof data === 'object' ? data : { ok: false, http: 500, code: 'DB_ERROR' };
    }
    return {
        async load(disputeId) {
            const { data: found } = await supabaseAdmin.from('disputes').select('*').eq('id', disputeId).maybeSingle();
            if (!found) return null;
            // Bail, numéro d'essai et dernière erreur vivent dans une table réservée au serveur (migration 105).
            const { data: runtime } = await supabaseAdmin
                .from('dispute_settlement_runtime')
                .select('transfer_attempt, last_error, claimed_until')
                .eq('dispute_id', disputeId)
                .maybeSingle();
            const dispute = {
                ...found,
                settlement_attempt: (runtime && runtime.transfer_attempt) || 1,
                settlement_last_error: (runtime && runtime.last_error) || null,
                settlement_claimed_until: (runtime && runtime.claimed_until) || null
            };
            const { data: payment } = dispute.payment_id
                ? await supabaseAdmin.from('payments').select('*').eq('id', dispute.payment_id).maybeSingle()
                : { data: null };
            const { data: milestone } = dispute.milestone_id
                ? await supabaseAdmin.from('milestones').select('id, status, quote_id, quotes(request_id)').eq('id', dispute.milestone_id).maybeSingle()
                : { data: null };
            return {
                dispute,
                payment: payment || null,
                milestone: milestone || null,
                requestId: (milestone && milestone.quotes && milestone.quotes.request_id) || null
            };
        },
        decide: ({ disputeId, adminId, pct, note, plan }) => rpc('lyann_dispute_settlement_decide', {
            p_dispute_id: disputeId, p_admin: adminId, p_pct: pct, p_note: note, p_plan: plan
        }),
        claim: ({ disputeId, adminId, leaseSeconds }) => rpc('lyann_dispute_settlement_claim', {
            p_dispute_id: disputeId, p_admin: adminId, p_lease_seconds: leaseSeconds
        }),
        release: ({ disputeId, token, error }) => rpc('lyann_dispute_settlement_release', {
            p_dispute_id: disputeId, p_token: token, p_error: error || null
        }),
        reserveRefund: ({ disputeId, token }) => rpc('lyann_dispute_settlement_reserve_refund', { p_dispute_id: disputeId, p_token: token }),
        unreserveRefund: ({ disputeId, token }) => rpc('lyann_dispute_settlement_unreserve_refund', { p_dispute_id: disputeId, p_token: token }),
        recordRefund: ({ disputeId, token, refundId, amountCents }) => rpc('lyann_dispute_settlement_record_refund', {
            p_dispute_id: disputeId, p_token: token, p_refund_id: refundId, p_amount_cents: amountCents
        }),
        bumpAttempt: ({ disputeId, token }) => rpc('lyann_dispute_settlement_bump_attempt', { p_dispute_id: disputeId, p_token: token }),
        review: ({ disputeId, token, reason }) => rpc('lyann_dispute_settlement_review', {
            p_dispute_id: disputeId, p_token: token, p_reason: reason
        }),
        recordTransfer: ({ disputeId, token, transferId, amountCents }) => rpc('lyann_dispute_settlement_record_transfer', {
            p_dispute_id: disputeId, p_token: token, p_transfer_id: transferId, p_amount_cents: amountCents
        }),
        async listPending() {
            const { data, error } = await supabaseAdmin
                .from('disputes')
                .select('id, status, payment_id, milestone_id, provider_share_pct, settlement_status, settlement_refund_cents, settlement_release_cents, settlement_retained_cents, settlement_decided_at, settlement_refund_id, settlement_transfer_id')
                .in('settlement_status', ['PLANNED', 'REFUND_DONE', 'REVIEW'])
                .order('settlement_decided_at', { ascending: true })
                .limit(200);
            // Avant la migration 105 les colonnes n'existent pas : aucune répartition à reprendre.
            if (error) return [];
            const rows = data || [];
            if (!rows.length) return rows;
            const { data: runtime } = await supabaseAdmin
                .from('dispute_settlement_runtime')
                .select('dispute_id, claimed_until, last_error')
                .in('dispute_id', rows.map((row) => row.id));
            const byId = new Map((runtime || []).map((row) => [row.dispute_id, row]));
            return rows.map((row) => ({
                ...row,
                settlement_claimed_until: (byId.get(row.id) || {}).claimed_until || null,
                settlement_last_error: (byId.get(row.id) || {}).last_error || null
            }));
        }
    };
}

// Les deux parties sont prévenues. Une alerte qui échoue ne change jamais la décision.
function createNotifier({ notifyDealParty }) {
    return async function notify({ phase, dispute, requestId, plan }) {
        try {
            if (typeof notifyDealParty !== 'function' || !dispute || !dispute.milestone_id || !plan || plan.ok === false) return;
            const sides = [
                ['requester', dispute.requester_id, dispute.provider_id],
                ['provider', dispute.provider_id, dispute.requester_id]
            ];
            for (const [role, userId, counterpartId] of sides) {
                const copy = settlementCopy(phase, role, plan);
                if (!copy || !userId || !counterpartId) continue;
                await notifyDealParty({
                    userId, counterpartId, type: copy.type, title: copy.title, body: copy.body,
                    milestoneId: dispute.milestone_id, requestId
                });
            }
        } catch (e) {
            console.warn('[dispute-settlement] notification skipped', e && e.message ? e.message : e);
        }
    };
}

// Un remboursement dont la décision est enregistrée dans un règlement de litige est celui de LYANN : le webhook
// ne le signale pas comme remboursement externe.
async function paymentCoveredBySettlement(supabaseAdmin, paymentId) {
    try {
        const { data, error } = await supabaseAdmin
            .from('disputes')
            .select('id')
            .eq('payment_id', paymentId)
            .in('settlement_status', ['PLANNED', 'REFUND_DONE', 'DONE'])
            .limit(1);
        return !error && Array.isArray(data) && data.length > 0;
    } catch (_) {
        return false;
    }
}

// --- 5. Routes -------------------------------------------------------------------------------------------------------

function registerDisputeSettlement(app, deps) {
    const { supabaseAdmin, verifyAdminPermission, notifyDealParty } = deps;
    const store = deps.store || createSupabaseStore(supabaseAdmin);
    const notify = createNotifier({ notifyDealParty });

    function shared() {
        return {
            store,
            notify,
            env: process.env,
            stripe: deps.getStripe ? deps.getStripe() : null,
            productionTarget: deps.productionTarget,
            connectAccount: deps.connectAccount,
            liveBetaAllowed: deps.liveBetaAllowed
        };
    }

    async function authorize(req, res, permissions) {
        for (const permission of permissions) {
            const auth = await verifyAdminPermission(req, permission);
            if (auth && auth.authorized) return auth;
        }
        const last = await verifyAdminPermission(req, permissions[0]);
        res.status(last.status || 403).json({ success: false, code: 'FORBIDDEN', error: last.error || 'Accès refusé.' });
        return null;
    }

    function send(res, result) {
        const { http, ok, ...rest } = result;
        return res.status(ok ? 200 : (http || 409)).json({ success: ok === true, ...rest });
    }

    app.get('/v1/admin/ops/disputes/:id/settlement-preview', async (req, res) => {
        const auth = await authorize(req, res, ['disputes.manage', 'finance.refund']);
        if (!auth) return;
        try {
            const raw = req.query && req.query.pct;
            const result = await previewSettlement({ disputeId: req.params.id, pct: raw == null || raw === '' ? null : Number(raw), deps: shared() });
            return send(res, result);
        } catch (e) {
            return res.status(500).json({ success: false, code: 'PREVIEW_FAILED', error: 'Aperçu impossible.' });
        }
    });

    app.post('/v1/admin/ops/disputes/:id/settlement', async (req, res) => {
        if (deps.rejectProduction && deps.rejectProduction(req, res)) return;
        const auth = await authorize(req, res, ['disputes.manage']);
        if (!auth) return;
        try {
            if (req.body && req.body.confirm !== true) {
                return res.status(400).json({ success: false, code: 'CONFIRMATION_REQUIRED', error: 'Confirmation explicite requise.' });
            }
            const pct = req.body && req.body.pct;
            const result = await decideSettlement({
                disputeId: req.params.id,
                adminId: auth.userId,
                pct: typeof pct === 'number' ? pct : (typeof pct === 'string' && /^\d{1,3}$/.test(pct) ? Number(pct) : NaN),
                note: req.body && req.body.note,
                deps: shared()
            });
            return send(res, result);
        } catch (e) {
            return res.status(500).json({ success: false, code: 'DECISION_FAILED', error: 'Décision impossible.' });
        }
    });

    app.post('/v1/admin/ops/disputes/:id/settlement/execute', async (req, res) => {
        if (deps.rejectProduction && deps.rejectProduction(req, res)) return;
        const auth = await authorize(req, res, ['finance.refund']);
        if (!auth) return;
        try {
            if (!req.body || req.body.confirm !== true) {
                return res.status(400).json({ success: false, code: 'CONFIRMATION_REQUIRED', error: 'Confirmation explicite requise.' });
            }
            const result = await executeSettlement({ disputeId: req.params.id, adminId: auth.userId, deps: shared() });
            return send(res, result);
        } catch (e) {
            return res.status(500).json({ success: false, code: 'EXECUTION_FAILED', error: 'Exécution impossible.', resumable: true });
        }
    });

    // Conditions d'une future exécution Live : lecture seule, aucun secret, aucune opération Stripe.
    app.get('/v1/admin/ops/dispute-settlements/live-readiness', async (req, res) => {
        const auth = await authorize(req, res, ['finance.refund']);
        if (!auth) return;
        const readiness = liveExecutionReadiness(process.env, {
            productionTarget: deps.productionTarget && deps.productionTarget(),
            adminId: auth.userId
        });
        return res.json({ success: true, code_unlocked: LIVE_EXECUTION_CODE_UNLOCKED === true, ready: readiness.ready, unmet: readiness.unmet });
    });

    // Réconciliation après interruption : lecture seule. La reprise passe par la route d'exécution (idempotente).
    app.get('/v1/admin/ops/dispute-settlements/pending', async (req, res) => {
        const auth = await authorize(req, res, ['finance.refund', 'disputes.manage']);
        if (!auth) return;
        try {
            const rows = await store.listPending();
            const now = Date.now();
            return res.json({
                success: true,
                rows: rows.map((row) => ({
                    ...row,
                    in_progress: !!(row.settlement_claimed_until && new Date(row.settlement_claimed_until).getTime() > now),
                    next_action: row.settlement_status === 'REVIEW' ? 'verification_manuelle' : 'reprendre_execution'
                }))
            });
        } catch (e) {
            return res.status(500).json({ success: false, code: 'LIST_FAILED', error: 'Lecture impossible.' });
        }
    });
}

module.exports = {
    LEASE_SECONDS,
    STATUS,
    KIND,
    computeSettlement,
    amicablePartialSettled,
    executionGate,
    liveExecutionReadiness,
    liveCeilingCheck,
    LIVE_EXECUTION_CODE_UNLOCKED,
    paymentDecisionCheck,
    chargeCheck,
    planFromDispute,
    previewSettlement,
    decideSettlement,
    executeSettlement,
    executeAgreedPartial,
    createAmicableMemoryStore,
    createSupabaseAmicableStore,
    createSupabaseStore,
    createNotifier,
    registerDisputeSettlement,
    paymentCoveredBySettlement,
    refundReservationId
};
