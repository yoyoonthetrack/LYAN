-- Rollback of migration 106: restore the migration 105 version of record_refund (0/100 cancels mission and request).
-- Staging only (tdktfbtqceldlaeqjtow). Settlements already executed keep their state.
BEGIN;

CREATE OR REPLACE FUNCTION public.lyann_dispute_settlement_record_refund(
    p_dispute_id uuid, p_token uuid, p_refund_id text, p_amount_cents bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    d public.disputes%ROWTYPE;
    p public.payments%ROWTYPE;
    rt public.dispute_settlement_runtime%ROWTYPE;
    v_full boolean;
    v_gross bigint;
    v_comm bigint;
    v_pct integer;
    v_quote uuid;
    v_request uuid;
    v_mission uuid;
BEGIN
    SELECT * INTO d FROM public.disputes WHERE id = p_dispute_id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'code', 'DISPUTE_NOT_FOUND'); END IF;
    IF d.settlement_status IN ('REFUND_DONE', 'DONE') AND d.settlement_refund_id = p_refund_id THEN
        RETURN jsonb_build_object('ok', true, 'idempotent', true);
    END IF;
    IF NOT public.lyann_dispute_settlement_claim_ok(p_dispute_id, p_token) THEN
        RETURN jsonb_build_object('ok', false, 'code', 'CLAIM_LOST');
    END IF;
    IF d.settlement_status IS DISTINCT FROM 'PLANNED' THEN
        RETURN jsonb_build_object('ok', false, 'code', 'SETTLEMENT_STATE');
    END IF;
    IF p_refund_id IS NULL OR p_refund_id !~ '^re_' THEN
        RETURN jsonb_build_object('ok', false, 'code', 'INVALID_REFUND_ID');
    END IF;
    IF p_amount_cents IS DISTINCT FROM d.settlement_refund_cents THEN
        RETURN jsonb_build_object('ok', false, 'code', 'AMOUNT_MISMATCH');
    END IF;
    SELECT * INTO p FROM public.payments WHERE id = d.payment_id FOR UPDATE;
    IF NOT FOUND OR p.payment_status NOT IN ('DISPUTED', 'PARTIALLY_REFUNDED', 'REFUNDED')
       OR p.stripe_transfer_id IS NOT NULL
       OR COALESCE(p.transfer_status, '') IN ('TRANSFERRED', 'TRANSFER_PROCESSING', 'REVERSAL_PROCESSING', 'REVERSED', 'PARTIALLY_REVERSED', 'REVERSAL_FAILED')
       OR NOT (p.stripe_refund_id IS NULL OR p.stripe_refund_id = 'pending_re_' || p.id::text OR p.stripe_refund_id = p_refund_id)
       OR COALESCE(p.amount_refunded_cents, 0) NOT IN (0, p_amount_cents) THEN
        RETURN jsonb_build_object('ok', false, 'code', 'PAYMENT_STATE');
    END IF;

    v_pct := d.provider_share_pct;
    v_full := (p_amount_cents = p.customer_total_cents);
    v_gross := (p.service_amount_cents * v_pct + 50) / 100;
    v_comm := (v_gross * 3 + 50) / 100;

    UPDATE public.payments SET
        payment_status = CASE WHEN v_full THEN 'REFUNDED' ELSE 'PARTIALLY_REFUNDED' END,
        stripe_refund_id = p_refund_id,
        amount_refunded_cents = p_amount_cents,
        service_refunded_cents = CASE WHEN v_full THEN p.service_amount_cents ELSE p.service_amount_cents - v_gross END,
        customer_fee_refunded_cents = CASE WHEN v_full THEN p.customer_fee_cents ELSE 0 END,
        provider_fee_reversed_cents = CASE WHEN v_full THEN p.provider_fee_cents ELSE p.provider_fee_cents - v_comm END,
        provider_net_reversed_cents = CASE WHEN v_full THEN p.provider_net_cents ELSE p.provider_net_cents - d.settlement_release_cents END
    WHERE id = p.id;

    IF v_full THEN
        UPDATE public.milestones SET status = 'CANCELLED', updated_at = now()
         WHERE id = d.milestone_id AND status IN ('DISPUTED', 'FUNDED', 'IN_PROGRESS', 'COMPLETED');
        UPDATE public.disputes SET settlement_status = 'DONE', settlement_refund_id = p_refund_id,
               settlement_executed_at = now(), updated_at = now() WHERE id = d.id;
        -- Remboursement intégral confirmé : quand toutes les étapes du devis retenu sont annulées, la mission et
        -- l'annonce ne restent pas « en cours ». Les gardes de la migration 88/101 refusent l'annulation d'une annonce
        -- qui garde de l'argent engagé : ici le paiement est REFUNDED et le jalon CANCELLED, donc elles passent.
        SELECT q.id, COALESCE(q.request_id, ms.related_request_id), q.mission_id
          INTO v_quote, v_request, v_mission
          FROM public.milestones m
          JOIN public.quotes q ON q.id = m.quote_id
          LEFT JOIN public.missions ms ON ms.id = q.mission_id
         WHERE m.id = d.milestone_id;
        IF v_quote IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM public.milestones WHERE quote_id = v_quote AND status <> 'CANCELLED') THEN
            UPDATE public.missions SET status = 'CANCELLED', updated_at = now()
             WHERE id = v_mission AND status IN ('AGREED', 'PAYMENT_PENDING', 'IN_PROGRESS');
            UPDATE public.requests SET status = 'CANCELLED', auto_close_at = NULL, updated_at = now()
             WHERE id = v_request AND status IN ('OPEN', 'PAUSED', 'ASSIGNED', 'IN_PROGRESS');
        END IF;
    ELSE
        UPDATE public.disputes SET settlement_status = 'REFUND_DONE', settlement_refund_id = p_refund_id, updated_at = now()
         WHERE id = d.id;
    END IF;
    SELECT * INTO rt FROM public.dispute_settlement_runtime WHERE dispute_id = d.id;
    PERFORM public.lyann_dispute_settlement_log(d.id, rt.claimed_by,
        CASE WHEN v_full THEN 'DISPUTE_SETTLEMENT_REFUNDED_FULL' ELSE 'DISPUTE_SETTLEMENT_REFUNDED' END,
        jsonb_build_object('refund_id', p_refund_id, 'refund_cents', p_amount_cents, 'provider_share_pct', v_pct));
    RETURN jsonb_build_object('ok', true, 'status', CASE WHEN v_full THEN 'DONE' ELSE 'REFUND_DONE' END);
END;
$function$;

REVOKE ALL ON FUNCTION public.lyann_dispute_settlement_record_refund(uuid, uuid, text, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lyann_dispute_settlement_record_refund(uuid, uuid, text, bigint) TO service_role;

COMMIT;
