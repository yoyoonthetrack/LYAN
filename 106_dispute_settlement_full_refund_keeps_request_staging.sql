-- LYANN Migration 106 — règlement 0/100 : la mission est annulée, l'annonce est conservée (en pause).
-- Staging only (tdktfbtqceldlaeqjtow). Never applied to Production.
--
-- Règle validée : après remboursement intégral confirmé, les jalons intégralement remboursés et la mission passent à
-- CANCELLED. L'annonce n'est ni supprimée ni annulée : le demandeur garde son besoin et peut la republier lui-même
-- (sélecteur d'état de l'annonce, état OPEN). Aucune réouverture automatique, aucune fermeture automatique.
--
-- Remplace la fonction de la migration 105 : une annonce « en cours » (IN_PROGRESS ou ASSIGNED) passe à PAUSED, état
-- déjà utilisé après l'acceptation d'un devis, avec auto_close_at = NULL (la fermeture automatique de la migration 43
-- ne s'applique qu'avec une échéance). Une annonce déjà OPEN, PAUSED ou CLOSED n'est pas modifiée.
-- Rollback: 106_dispute_settlement_full_refund_keeps_request_rollback.sql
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
        -- Quand toutes les étapes du devis retenu sont annulées : la mission est annulée, l'annonce est conservée.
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
            -- L'annonce n'est ni supprimée ni annulée ni rouverte : elle sort de l'état « en cours » et attend le demandeur.
            UPDATE public.requests SET status = 'PAUSED', auto_close_at = NULL, close_notice_sent = true, updated_at = now()
             WHERE id = v_request AND status IN ('IN_PROGRESS', 'ASSIGNED');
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
