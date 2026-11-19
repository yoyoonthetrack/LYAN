-- LYANN Migration 104 — audited, idempotent repair of a milestone stuck at COMPLETED after its transfer succeeded.
-- Status: Staging only (tdktfbtqceldlaeqjtow). Never applied to Production.
-- Context: before migration 101, releasing the last milestone created the Stripe transfer but the milestone write was
-- refused by the request-close guard. The money had left; only the LYANN state stayed behind.
-- This function moves such a milestone COMPLETED -> RELEASED and nothing else. It creates no transfer, no refund, no
-- Stripe call. It refuses unless, inside the same transaction, ALL of the following are true:
--   * the milestone is COMPLETED and has exactly one live payment: SUCCEEDED + TRANSFERRED, with a Stripe transfer id,
--     a recorded requester validation, no refund, no reversal, no dispute, and a transfer id used by no other payment;
--   * the caller supplies evidence (checked by the caller against Stripe) whose transfer id and amount equal the row.
-- Idempotent: a milestone already RELEASED returns 'already'. Every repair writes one admin_audit_events row.
-- Callable by service_role only. Rollback: 104_repair_transferred_milestone_rollback.sql
BEGIN;

CREATE OR REPLACE FUNCTION public.lyann_repair_transferred_milestone(p_milestone_id uuid, p_evidence jsonb, p_actor text DEFAULT 'audit')
RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    m public.milestones%ROWTYPE;
    p public.payments%ROWTYPE;
    v_live integer;
    v_same integer;
BEGIN
    SELECT * INTO m FROM public.milestones WHERE id = p_milestone_id FOR UPDATE;
    IF NOT FOUND THEN
        RETURN 'refused: jalon introuvable';
    END IF;
    IF m.status = 'RELEASED' THEN
        RETURN 'already';
    END IF;
    IF m.status <> 'COMPLETED' THEN
        RETURN 'refused: jalon ' || m.status;
    END IF;

    SELECT count(*) INTO v_live FROM public.payments
     WHERE milestone_id = m.id AND payment_status NOT IN ('FAILED', 'CANCELLED');
    IF v_live <> 1 THEN
        RETURN 'refused: ' || v_live || ' paiements actifs';
    END IF;
    SELECT * INTO p FROM public.payments
     WHERE milestone_id = m.id AND payment_status NOT IN ('FAILED', 'CANCELLED');

    IF p.payment_status <> 'SUCCEEDED' OR p.transfer_status <> 'TRANSFERRED' OR p.stripe_transfer_id IS NULL THEN
        RETURN 'refused: versement non confirmé';
    END IF;
    IF p.client_validated_at IS NULL THEN
        RETURN 'refused: validation du demandeur absente';
    END IF;
    IF p.stripe_refund_id IS NOT NULL OR p.stripe_reversal_id IS NOT NULL OR COALESCE(p.amount_refunded_cents, 0) > 0 THEN
        RETURN 'refused: remboursement ou inversion présent';
    END IF;
    IF EXISTS (SELECT 1 FROM public.disputes d WHERE d.milestone_id = m.id) THEN
        RETURN 'refused: litige présent';
    END IF;
    SELECT count(*) INTO v_same FROM public.payments WHERE stripe_transfer_id = p.stripe_transfer_id;
    IF v_same <> 1 THEN
        RETURN 'refused: transfert partagé';
    END IF;
    IF COALESCE(p_evidence ->> 'verified_by_stripe', 'false') <> 'true'
       OR p_evidence ->> 'transfer_id' IS DISTINCT FROM p.stripe_transfer_id
       OR (p_evidence ->> 'amount_cents')::bigint IS DISTINCT FROM p.provider_net_cents
       OR COALESCE(p_evidence ->> 'reversed', 'true') <> 'false' THEN
        RETURN 'refused: preuve Stripe absente ou différente';
    END IF;

    UPDATE public.milestones SET status = 'RELEASED', updated_at = now() WHERE id = m.id AND status = 'COMPLETED';

    INSERT INTO public.admin_audit_events(actor_type, actor_name, action, module_name, target_type, target_id,
                                          before_state, after_state, reason, metadata, created_at)
    VALUES ('SYSTEM', COALESCE(p_actor, 'audit'), 'HISTORICAL_RELEASE_REPAIR', 'finance', 'milestone', m.id::text,
            jsonb_build_object('milestone_status', 'COMPLETED', 'payment_status', p.payment_status, 'transfer_status', p.transfer_status),
            jsonb_build_object('milestone_status', 'RELEASED'),
            'Jalon resté COMPLETED après un transfert Stripe confirmé (garde migration 88). Aucun nouveau transfert.',
            jsonb_build_object('payment_id', p.id, 'stripe_transfer_id', p.stripe_transfer_id, 'amount_cents', p.provider_net_cents, 'evidence', p_evidence),
            now());
    RETURN 'repaired';
END;
$function$;

REVOKE ALL ON FUNCTION public.lyann_repair_transferred_milestone(uuid, jsonb, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lyann_repair_transferred_milestone(uuid, jsonb, text) TO service_role;

COMMIT;
