'use strict';

// Refund reconciliation. It never creates a refund, a transfer or a reversal: it only aligns LYANN's rows with what
// Stripe has already confirmed, through the idempotent database rule of migration 102.

const EXTERNAL_ACTION = 'REFUND_OUTSIDE_LYANN_DETECTED';

// A refund made outside LYANN (Stripe Dashboard) is not written to the payment. The finding is stored once per
// Stripe event so the back-office can show it.
async function recordExternalRefundFinding(supabaseAdmin, payment, charge, eventId) {
    try {
        if (!payment || !payment.id) return false;
        const key = String(eventId || (charge && charge.id) || '');
        const { data: existing } = await supabaseAdmin
            .from('admin_audit_events')
            .select('id')
            .eq('action', EXTERNAL_ACTION)
            .eq('target_id', String(payment.id))
            .contains('metadata', { stripe_event_id: key })
            .limit(1);
        if (existing && existing.length) return false;
        const { error } = await supabaseAdmin.from('admin_audit_events').insert({
            actor_type: 'SYSTEM',
            actor_name: 'Webhook Stripe',
            action: EXTERNAL_ACTION,
            module_name: 'finance',
            target_type: 'payment',
            target_id: String(payment.id),
            metadata: {
                stripe_event_id: key,
                stripe_charge_id: charge && charge.id ? String(charge.id) : null,
                amount_refunded_cents: charge && Number.isFinite(Number(charge.amount_refunded)) ? Number(charge.amount_refunded) : null,
                milestone_id: payment.milestone_id || null,
                payment_status: payment.payment_status || null,
                transfer_status: payment.transfer_status || null
            },
            reason: 'Remboursement détecté hors de LYANN : aucun état n’a été modifié.',
            created_at: new Date().toISOString()
        });
        return !error;
    } catch (_) {
        return false;
    }
}

async function externalFindings(supabaseAdmin, limit) {
    try {
        const { data } = await supabaseAdmin
            .from('admin_audit_events')
            .select('id, target_id, metadata, created_at')
            .eq('action', EXTERNAL_ACTION)
            .order('created_at', { ascending: false })
            .limit(limit || 50);
        return data || [];
    } catch (_) {
        return [];
    }
}

// Reads Stripe (never writes) for refunds reserved by LYANN a while ago and never confirmed by a webhook.
async function confirmStaleReservations({ supabaseAdmin, stripe, rows, apply, fee = false }) {
    const report = [];
    for (const row of rows.filter((r) => r.stale && r.payment_status === 'SUCCEEDED')) {
        const entry = { payment_id: row.payment_id, checked: false, stripe_refund_id: null, applied: false, note: '' };
        report.push(entry);
        if (!stripe) { entry.note = 'Stripe indisponible : aucune lecture'; continue; }
        const { data: payment } = await supabaseAdmin
            .from('payments')
            .select('id, stripe_payment_intent_id, customer_total_cents, customer_fee_cents, stripe_refund_id, payment_status')
            .eq('id', row.payment_id)
            .maybeSingle();
        if (!payment || !payment.stripe_payment_intent_id) { entry.note = 'Intention de paiement introuvable'; continue; }
        let listed;
        try {
            listed = await stripe.refunds.list({ payment_intent: payment.stripe_payment_intent_id, limit: 10 });
        } catch (_) {
            entry.note = 'Lecture Stripe incertaine : le verrou est conservé';
            continue;
        }
        entry.checked = true;
        const done = (listed.data || []).filter((r) => r && r.id && r.status === 'succeeded');
        const total = done.reduce((sum, r) => sum + Number(r.amount || 0), 0);
        if (!done.length) { entry.note = 'Aucun remboursement confirmé côté Stripe'; continue; }
        entry.stripe_refund_id = done[0].id;
        const expectedTotal = Number(payment.customer_total_cents || 0) - (fee ? Number(payment.customer_fee_cents || 0) : 0);
        if (total < expectedTotal) {
            entry.note = 'Remboursement Stripe partiel : à examiner par un administrateur';
            continue;
        }
        if (!apply) { entry.note = 'Remboursement intégral confirmé côté Stripe : applicable'; continue; }
        const { error, data } = await supabaseAdmin
            .from('payments')
            .update({ payment_status: 'REFUNDED', amount_refunded_cents: total, stripe_refund_id: done[0].id })
            .eq('id', payment.id)
            .eq('payment_status', 'SUCCEEDED')
            .eq('stripe_refund_id', payment.stripe_refund_id)
            .select('id');
        entry.applied = !error && Array.isArray(data) && data.length > 0;
        entry.note = entry.applied ? 'Remboursement confirmé appliqué' : 'Déjà synchronisé ou état modifié entre-temps';
    }
    return report;
}

async function runRefundReconciliation({ supabaseAdmin, stripe, apply, feeRetained }) {
    const fee = feeRetained === true;
    const confirmStaleFirst = apply === true;
    let rows = [];
    let first = await supabaseAdmin.rpc('lyann_refund_reconciliation', { p_apply: false, p_fee_retained: fee });
    if (first.error) throw new Error('RECONCILIATION_READ_FAILED');
    rows = first.data || [];
    const stale = await confirmStaleReservations({ supabaseAdmin, stripe, rows, apply: confirmStaleFirst, fee });
    const final = await supabaseAdmin.rpc('lyann_refund_reconciliation', { p_apply: apply === true, p_fee_retained: fee });
    if (final.error) throw new Error('RECONCILIATION_APPLY_FAILED');
    return {
        rows: final.data || [],
        stale_reservations: stale,
        external_findings: await externalFindings(supabaseAdmin, 50)
    };
}

// Recent Stripe API versions no longer embed `refunds` in the charge of a charge.refunded event. The refund list is read
// from Stripe (read-only), newest first, and attached so the policy can identify the confirming refund. A read failure
// throws: the webhook answers 500 and Stripe retries, which is safer than guessing.
async function chargeWithRefunds(stripe, charge) {
    if (!charge || !charge.id) return charge;
    if (charge.refunds && Array.isArray(charge.refunds.data) && charge.refunds.data.length) return charge;
    if (!stripe || !stripe.refunds || typeof stripe.refunds.list !== 'function') throw new Error('REFUND_LIST_UNAVAILABLE');
    const listed = await stripe.refunds.list({ charge: charge.id, limit: 10 });
    const data = (listed && listed.data ? listed.data : []).filter((r) => r && r.id && (r.status === 'succeeded' || r.status === 'pending'));
    return { ...charge, refunds: { object: 'list', data } };
}

module.exports = { chargeWithRefunds, recordExternalRefundFinding, runRefundReconciliation, confirmStaleReservations, EXTERNAL_ACTION };
