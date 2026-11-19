-- LYANN Migration 102 — a refunded payment never leaves its milestone shown as funded.
-- Status: Staging only (tdktfbtqceldlaeqjtow). Never applied to Production.
--
-- Defect (audit E2E, Staging): the webhook `charge.refunded` sets payments.payment_status = 'REFUNDED'
-- but the milestone was only moved to CANCELLED by the HTTP refund route, in a second write. A crash between
-- the two writes, a late webhook or a refund reserved by the route and confirmed by Stripe leaves
-- payment REFUNDED + milestone FUNDED, and the dossier keeps saying "Le paiement est sécurisé".
--
-- Fix, entirely inside the database so both writes live in one transaction:
--   * lyann_refund_sync_verdict(payment)   pure, read-only decision (in_sync / cancel / partial / initiated / review / na);
--   * lyann_sync_refunded_milestone(payment) idempotent: CANCELLED only when the verdict is "cancel";
--   * trigger on payments (REFUNDED) calls it, so no interruption can split payment and milestone;
--   * lyann_refund_reconciliation(apply)  lists every refund-related payment and, on request, re-applies the same
--                                         idempotent rule to the ones that were left behind.
-- A milestone becomes CANCELLED only when ALL of these hold:
--   1. payment REFUNDED with a confirmed Stripe refund id (never a pending_re_ reservation);
--   2. the refund covers the whole customer total (amount_refunded_cents >= customer_total_cents);
--   3. no Connect transfer exists or is in progress / reversed (a transferred payment is never touched);
--   4. the milestone is not RELEASED;
--   5. no dispute is open on the milestone;
--   6. the milestone is FUNDED, IN_PROGRESS or COMPLETED.
-- Partial refunds, refunds made outside LYANN, initiated-but-unconfirmed refunds and everything ambiguous are
-- reported ("partial", "initiated", "review") and never auto-cancelled. Nothing here moves money.
-- Also adds milestones.cancellation_reason (optional free text given by the requester).
-- Rollback: 102_refund_milestone_sync_rollback.sql
BEGIN;

ALTER TABLE public.milestones ADD COLUMN IF NOT EXISTS cancellation_reason text;

CREATE OR REPLACE FUNCTION public.lyann_refund_sync_verdict(p_payment_id uuid)
RETURNS TABLE(verdict text, reason text, milestone_id uuid, milestone_status text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    p public.payments%ROWTYPE;
    m public.milestones%ROWTYPE;
    v_total bigint;
    v_refunded bigint;
BEGIN
    SELECT * INTO p FROM public.payments WHERE id = p_payment_id;
    IF NOT FOUND THEN
        RETURN QUERY SELECT 'na'::text, 'Paiement introuvable'::text, NULL::uuid, NULL::text;
        RETURN;
    END IF;
    SELECT * INTO m FROM public.milestones WHERE id = p.milestone_id;
    IF NOT FOUND THEN
        RETURN QUERY SELECT 'na'::text, 'Jalon introuvable'::text, NULL::uuid, NULL::text;
        RETURN;
    END IF;
    v_total := COALESCE(p.customer_total_cents, 0);
    v_refunded := COALESCE(p.amount_refunded_cents, 0);

    IF p.payment_status = 'REFUNDED' THEN
        IF m.status = 'CANCELLED' THEN
            RETURN QUERY SELECT 'in_sync'::text, 'Remboursement confirmé et jalon annulé'::text, m.id, m.status;
        ELSIF p.stripe_refund_id IS NULL OR p.stripe_refund_id LIKE 'pending_re\_%' THEN
            RETURN QUERY SELECT 'review'::text, 'Paiement REFUNDED sans identifiant de remboursement confirmé'::text, m.id, m.status;
        ELSIF p.stripe_transfer_id IS NOT NULL
              OR COALESCE(p.transfer_status, 'NOT_STARTED') IN
                 ('TRANSFERRED', 'TRANSFER_PROCESSING', 'REVERSAL_PROCESSING', 'REVERSED', 'PARTIALLY_REVERSED', 'REVERSAL_FAILED') THEN
            RETURN QUERY SELECT 'review'::text, 'Transfert Connect déjà effectué : aucune annulation automatique'::text, m.id, m.status;
        ELSIF m.status = 'RELEASED' THEN
            RETURN QUERY SELECT 'review'::text, 'Jalon déjà libéré : aucune annulation automatique'::text, m.id, m.status;
        ELSIF EXISTS (
            SELECT 1 FROM public.disputes d
             WHERE d.milestone_id = m.id
               AND d.status NOT IN ('RESOLVED_CLIENT', 'RESOLVED_PROVIDER', 'RESOLVED_PARTIAL', 'CANCELLED', 'RESOLVED_REFUND', 'RESOLVED_PAYOUT', 'CLOSED')
        ) THEN
            RETURN QUERY SELECT 'review'::text, 'Litige ouvert sur ce jalon'::text, m.id, m.status;
        ELSIF v_total <= 0 OR v_refunded <= 0 THEN
            RETURN QUERY SELECT 'review'::text, 'Montant remboursé non enregistré'::text, m.id, m.status;
        ELSIF v_refunded < v_total THEN
            RETURN QUERY SELECT 'review'::text, 'Montant remboursé inférieur au total payé (frais à arbitrer)'::text, m.id, m.status;
        ELSIF m.status NOT IN ('FUNDED', 'IN_PROGRESS', 'COMPLETED') THEN
            RETURN QUERY SELECT 'review'::text, 'Jalon dans un état inattendu : ' || m.status, m.id, m.status;
        ELSE
            RETURN QUERY SELECT 'cancel'::text, 'Remboursement intégral confirmé, aucun transfert'::text, m.id, m.status;
        END IF;
    ELSIF p.payment_status = 'PARTIALLY_REFUNDED' THEN
        RETURN QUERY SELECT 'partial'::text, 'Remboursement partiel : le jalon reste en l''état'::text, m.id, m.status;
    ELSIF p.stripe_refund_id LIKE 'pending_re\_%' AND p.payment_status = 'SUCCEEDED' THEN
        RETURN QUERY SELECT 'initiated'::text, 'Remboursement initié, non confirmé par Stripe'::text, m.id, m.status;
    ELSE
        RETURN QUERY SELECT 'na'::text, 'Aucun remboursement'::text, m.id, m.status;
    END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.lyann_sync_refunded_milestone(p_payment_id uuid)
RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v record;
    v_rows integer;
BEGIN
    SELECT * INTO v FROM public.lyann_refund_sync_verdict(p_payment_id);
    IF v.verdict IS DISTINCT FROM 'cancel' THEN
        RETURN COALESCE(v.verdict, 'na');
    END IF;
    UPDATE public.milestones
       SET status = 'CANCELLED', updated_at = now()
     WHERE id = v.milestone_id
       AND status IN ('FUNDED', 'IN_PROGRESS', 'COMPLETED');
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    RETURN CASE WHEN v_rows > 0 THEN 'cancelled' ELSE 'in_sync' END;
END;
$function$;

CREATE OR REPLACE FUNCTION public.lyann_payment_refund_sync_trg()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
    PERFORM public.lyann_sync_refunded_milestone(NEW.id);
    RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_lyann_payment_refund_sync ON public.payments;
CREATE TRIGGER trg_lyann_payment_refund_sync
    AFTER UPDATE OF payment_status, amount_refunded_cents, stripe_refund_id, transfer_status, stripe_transfer_id
    ON public.payments
    FOR EACH ROW
    WHEN (NEW.payment_status = 'REFUNDED')
    EXECUTE FUNCTION public.lyann_payment_refund_sync_trg();

CREATE OR REPLACE FUNCTION public.lyann_refund_reconciliation(p_apply boolean DEFAULT false)
RETURNS TABLE(
    payment_id uuid, milestone_id uuid, request_id uuid, payment_status text, transfer_status text,
    milestone_status text, verdict text, reason text, applied boolean, stale boolean
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    r record;
    v record;
    v_applied boolean;
    v_after text;
BEGIN
    FOR r IN
        SELECT p.id, p.milestone_id, p.payment_status, p.transfer_status, p.stripe_refund_id, p.updated_at,
               q.request_id AS req_id
          FROM public.payments p
          LEFT JOIN public.milestones m ON m.id = p.milestone_id
          LEFT JOIN public.quotes q ON q.id = m.quote_id
         WHERE p.payment_status IN ('REFUNDED', 'PARTIALLY_REFUNDED')
            OR p.stripe_refund_id LIKE 'pending_re\_%'
         ORDER BY p.created_at
    LOOP
        SELECT * INTO v FROM public.lyann_refund_sync_verdict(r.id);
        v_applied := false;
        IF p_apply AND v.verdict = 'cancel' THEN
            v_after := public.lyann_sync_refunded_milestone(r.id);
            v_applied := (v_after = 'cancelled');
            SELECT * INTO v FROM public.lyann_refund_sync_verdict(r.id);
        END IF;
        payment_id := r.id;
        milestone_id := v.milestone_id;
        request_id := r.req_id;
        payment_status := r.payment_status;
        transfer_status := r.transfer_status;
        milestone_status := v.milestone_status;
        verdict := v.verdict;
        reason := v.reason;
        applied := v_applied;
        stale := (r.stripe_refund_id LIKE 'pending_re\_%' AND r.updated_at < now() - interval '15 minutes');
        RETURN NEXT;
    END LOOP;
END;
$function$;

REVOKE ALL ON FUNCTION public.lyann_refund_sync_verdict(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lyann_sync_refunded_milestone(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lyann_payment_refund_sync_trg() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lyann_refund_reconciliation(boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lyann_refund_sync_verdict(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.lyann_sync_refunded_milestone(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.lyann_refund_reconciliation(boolean) TO service_role;

COMMIT;
