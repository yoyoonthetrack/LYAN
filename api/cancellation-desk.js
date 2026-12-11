'use strict';

// Back-office desk "Annulations à traiter". An accepted cancellation with secured funds needs an administrative
// follow-up, but it is not a dispute: both parties agree. The desk is derived from the existing rows (milestone,
// payment, quote, mission) so it can never drift from them. Nothing here moves money.

const { humanReason, parseOffer } = require('./amicable-cancel');

const TAKEN = 'CANCELLATION_TAKEN_IN_CHARGE';
const NOTE = 'CANCELLATION_NOTE';
const REFUND_EXECUTION = Object.freeze({
    available: false,
    reason: 'Exécution des remboursements désactivée : la politique de remboursement doit être validée.'
});

function isReservation(id) {
    return String(id || '').startsWith('pending_re_');
}

function cents(value) {
    const n = Number(value);
    return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}

function funds(payment) {
    if (!payment) return { secured_cents: 0, released_cents: 0, refunded_cents: 0 };
    const total = cents(payment.customer_total_cents);
    const refunded = cents(payment.amount_refunded_cents);
    const transferred = payment.transfer_status === 'TRANSFERRED' || Boolean(payment.stripe_transfer_id);
    const holds = ['SUCCEEDED', 'PARTIALLY_REFUNDED', 'DISPUTED'].includes(payment.payment_status) && !transferred;
    return {
        secured_cents: holds ? Math.max(total - refunded, 0) : 0,
        released_cents: transferred ? cents(payment.provider_net_cents) : 0,
        refunded_cents: refunded
    };
}

// Pure classification of one cancellation. `handled` is the latest back-office handling event, if any.
function classifyCancellation({ milestone, payment, handled }) {
    const cancel = String((milestone && milestone.cancellation_status) || '').toUpperCase();
    const money = funds(payment);
    const base = { funds: money, refund_execution: REFUND_EXECUTION };
    if (cancel === 'REQUESTED') {
        return { ...base, state: 'AWAITING_PROVIDER', label: 'En attente du Lyanneur', finished: false, actions: [] };
    }
    if (cancel !== 'ACCEPTED') {
        return { ...base, state: 'NONE', label: 'Aucune annulation', finished: false, actions: [] };
    }
    const refunded = payment && payment.payment_status === 'REFUNDED';
    if (refunded && milestone.status === 'CANCELLED') {
        return { ...base, state: 'DONE', label: 'Annulation traitée : remboursement confirmé', finished: true, actions: [] };
    }
    if (refunded) {
        return { ...base, state: 'REVIEW', label: 'Remboursement confirmé : jalon à synchroniser', finished: false, actions: ['reconcile', 'note'] };
    }
    if (payment && isReservation(payment.stripe_refund_id)) {
        return { ...base, state: 'REFUND_INITIATED', label: 'Remboursement initié, non confirmé', finished: false, actions: ['reconcile', 'note'] };
    }
    if (payment && (payment.transfer_status === 'TRANSFERRED' || payment.stripe_transfer_id || milestone.status === 'RELEASED')) {
        return { ...base, state: 'REVIEW', label: 'Fonds déjà versés : examen administratif', finished: false, actions: ['note'] };
    }
    if (!payment || !['SUCCEEDED', 'PARTIALLY_REFUNDED'].includes(payment.payment_status)) {
        return { ...base, state: 'DONE', label: 'Annulation sans fonds sécurisés', finished: true, actions: [] };
    }
    if (handled) {
        return { ...base, state: 'IN_PROGRESS', label: 'Annulation en cours de traitement', finished: false, actions: ['note'] };
    }
    return { ...base, state: 'TO_PROCESS', label: 'Annulation à traiter', finished: false, actions: ['take_charge', 'note'] };
}

function displayName(profile) {
    if (!profile) return '—';
    const name = `${profile.first_name || ''} ${profile.last_name || ''}`.trim();
    return name || profile.email || profile.id || '—';
}

async function loadCancellationRows(supabaseAdmin, { limit = 200 } = {}) {
    const { data: milestones, error } = await supabaseAdmin
        .from('milestones')
        .select('id, title, amount, status, quote_id, cancellation_status, cancellation_requested_at, cancellation_decided_at, cancellation_reason, quotes(id, status, request_id, mission_id, requester_id, provider_id)')
        .in('cancellation_status', ['REQUESTED', 'ACCEPTED'])
        .order('cancellation_requested_at', { ascending: false })
        .limit(limit);
    if (error) throw error;
    const list = milestones || [];
    if (!list.length) return [];
    const ids = list.map((m) => m.id);
    const people = [...new Set(list.flatMap((m) => [m.quotes && m.quotes.requester_id, m.quotes && m.quotes.provider_id]).filter(Boolean))];
    const missionIds = [...new Set(list.map((m) => m.quotes && m.quotes.mission_id).filter(Boolean))];
    const requestIds = [...new Set(list.map((m) => m.quotes && m.quotes.request_id).filter(Boolean))];
    const [payments, profiles, missions, requests, audits] = await Promise.all([
        supabaseAdmin.from('payments')
            .select('id, milestone_id, payment_status, transfer_status, customer_total_cents, amount_refunded_cents, provider_net_cents, stripe_refund_id, stripe_transfer_id, created_at')
            .in('milestone_id', ids).not('payment_status', 'in', '(FAILED,CANCELLED)'),
        people.length ? supabaseAdmin.from('profiles').select('id, first_name, last_name, email').in('id', people) : { data: [] },
        missionIds.length ? supabaseAdmin.from('missions').select('id, title, status').in('id', missionIds) : { data: [] },
        requestIds.length ? supabaseAdmin.from('requests').select('id, title').in('id', requestIds) : { data: [] },
        supabaseAdmin.from('admin_audit_events')
            .select('id, action, actor_name, target_id, reason, created_at')
            .in('action', [TAKEN, NOTE]).in('target_id', ids).order('created_at', { ascending: false })
    ]);
    const byId = (rows) => Object.fromEntries((rows.data || []).map((r) => [r.id, r]));
    const paymentByMilestone = Object.fromEntries((payments.data || []).map((p) => [p.milestone_id, p]));
    const profileMap = byId(profiles);
    const missionMap = byId(missions);
    const requestMap = byId(requests);
    const events = audits.data || [];
    return list.map((m) => {
        const quote = m.quotes || {};
        const payment = paymentByMilestone[m.id] || null;
        const offer = parseOffer(m.cancellation_reason);
        const mine = events.filter((e) => e.target_id === m.id);
        const taken = mine.find((e) => e.action === TAKEN) || null;
        const verdict = classifyCancellation({ milestone: m, payment, handled: taken });
        return {
            milestone_id: m.id,
            milestone_title: m.title,
            milestone_amount: m.amount,
            milestone_status: m.status,
            quote_id: m.quote_id,
            quote_status: quote.status || null,
            request_id: quote.request_id || null,
            request_title: (requestMap[quote.request_id] || {}).title || null,
            mission_id: quote.mission_id || null,
            mission_title: (missionMap[quote.mission_id] || {}).title || null,
            mission_status: (missionMap[quote.mission_id] || {}).status || null,
            requester_id: quote.requester_id || null,
            requester_name: displayName(profileMap[quote.requester_id]),
            provider_id: quote.provider_id || null,
            provider_name: displayName(profileMap[quote.provider_id]),
            requested_at: m.cancellation_requested_at,
            requested_by: (offer && offer.by) || quote.requester_id || null,
            requested_by_name: displayName(profileMap[(offer && offer.by) || quote.requester_id]),
            reason: humanReason(m.cancellation_reason),
            decided_at: m.cancellation_decided_at,
            payment: payment ? {
                id: payment.id,
                status: payment.payment_status,
                transfer_status: payment.transfer_status,
                stripe_refund_id: isReservation(payment.stripe_refund_id) ? null : payment.stripe_refund_id,
                stripe_transfer_id: payment.stripe_transfer_id || null
            } : null,
            state: verdict.state,
            status_label: verdict.label,
            finished: verdict.finished,
            funds: verdict.funds,
            actions: verdict.actions,
            refund_execution: verdict.refund_execution,
            handling: mine.map((e) => ({ action: e.action, by: e.actor_name, at: e.created_at, note: e.reason || null }))
        };
    });
}

function registerCancellationDesk(app, { supabaseAdmin, verifyAdminPermission }) {
    async function authorize(req) {
        const auth = await verifyAdminPermission(req, 'disputes.manage');
        if (auth.authorized) return auth;
        const fallback = await verifyAdminPermission(req, 'finance.refund');
        return fallback.authorized ? fallback : auth;
    }

    app.get('/v1/admin/ops/cancellations', async (req, res) => {
        const auth = await authorize(req);
        if (!auth.authorized) return res.status(auth.status || 403).json({ success: false, error: auth.error });
        try {
            const rows = await loadCancellationRows(supabaseAdmin, { limit: Math.min(Number(req.query.limit) || 200, 300) });
            const filter = String(req.query.state || '').toUpperCase();
            const shown = filter ? rows.filter((r) => r.state === filter) : rows;
            return res.json({
                success: true,
                rows: shown,
                to_process: rows.filter((r) => r.state === 'TO_PROCESS').length
            });
        } catch (e) {
            return res.status(503).json({ success: false, error: 'Annulations indisponibles.' });
        }
    });

    app.post('/v1/admin/ops/cancellations/:milestoneId/handle', async (req, res) => {
        const auth = await authorize(req);
        if (!auth.authorized) return res.status(auth.status || 403).json({ success: false, error: auth.error });
        try {
            const action = String((req.body && req.body.action) || '').trim();
            const note = String((req.body && req.body.note) || '').trim().slice(0, 2000);
            if (!['take_charge', 'note'].includes(action)) {
                return res.status(400).json({ success: false, error: 'Action inconnue.', allowed: ['take_charge', 'note'] });
            }
            if (action === 'note' && !note) return res.status(400).json({ success: false, error: 'Une note est obligatoire.' });
            const rows = (await loadCancellationRows(supabaseAdmin, { limit: 300 })).filter((r) => r.milestone_id === req.params.milestoneId);
            const row = rows[0];
            if (!row) return res.status(404).json({ success: false, error: 'Annulation introuvable.' });
            if (action === 'take_charge' && row.handling.some((h) => h.action === TAKEN)) {
                return res.json({ success: true, idempotent: true, state: row.state });
            }
            if (!row.actions.includes(action)) {
                return res.status(409).json({ success: false, error: 'Action non autorisée dans cet état.', state: row.state, allowed: row.actions });
            }
            const { error } = await supabaseAdmin.from('admin_audit_events').insert({
                actor_type: 'ADMIN',
                actor_id: auth.userId || null,
                actor_name: auth.email || auth.role || 'Admin',
                action: action === 'take_charge' ? TAKEN : NOTE,
                module_name: 'cancellations',
                target_type: 'milestone',
                target_id: row.milestone_id,
                reason: note || null,
                metadata: { quote_id: row.quote_id, mission_id: row.mission_id, payment_id: row.payment ? row.payment.id : null },
                created_at: new Date().toISOString()
            });
            if (error) return res.status(500).json({ success: false, error: 'Traitement non enregistré.' });
            return res.json({ success: true, idempotent: false, state: action === 'take_charge' ? 'IN_PROGRESS' : row.state });
        } catch (e) {
            return res.status(500).json({ success: false, error: 'Traitement impossible.' });
        }
    });
}

module.exports = { classifyCancellation, loadCancellationRows, registerCancellationDesk, funds, TAKEN, NOTE };
