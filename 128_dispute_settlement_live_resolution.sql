-- Règlement de litige : le statut financier n'est posé qu'après l'enregistrement Stripe.
-- 100/0 (versement au Lyanneur) est accepté. 0/100 et la répartition intermédiaire ne changent pas de montants.
-- Aucune ligne de paiement n'est modifiée par l'application de ce fichier : seules les fonctions sont remplacées.

CREATE OR REPLACE FUNCTION public.lyann_dispute_settlement_decide(p_dispute_id uuid, p_admin uuid, p_pct integer, p_note text, p_plan jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
DECLARE
    d public.disputes%ROWTYPE;
    p public.payments%ROWTYPE;
    v_gross bigint;
    v_comm bigint;
    v_transfer bigint;
    v_refund bigint;
    v_retained bigint;
BEGIN
    IF p_pct IS NULL OR p_pct < 0 OR p_pct > 100 THEN
        RETURN jsonb_build_object('ok', false, 'http', 400, 'code', 'INVALID_PERCENT');
    END IF;
    IF COALESCE(btrim(p_note), '') = '' THEN
        RETURN jsonb_build_object('ok', false, 'http', 400, 'code', 'NOTE_REQUIRED');
    END IF;
    SELECT * INTO d FROM public.disputes WHERE id = p_dispute_id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'http', 404, 'code', 'DISPUTE_NOT_FOUND'); END IF;
    IF d.settlement_status IS NOT NULL THEN
        RETURN jsonb_build_object('ok', false, 'http', 409, 'code', 'ALREADY_DECIDED');
    END IF;
    IF upper(COALESCE(d.status, '')) IN ('RESOLVED_PROVIDER', 'CANCELLED', 'RESOLVED_REFUND', 'RESOLVED_PAYOUT', 'CLOSED') THEN
        RETURN jsonb_build_object('ok', false, 'http', 409, 'code', 'DISPUTE_CLOSED');
    END IF;
    SELECT * INTO p FROM public.payments WHERE id = d.payment_id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'http', 404, 'code', 'PAYMENT_NOT_FOUND'); END IF;
    IF p.payment_status IS DISTINCT FROM 'DISPUTED' THEN
        RETURN jsonb_build_object('ok', false, 'http', 409, 'code', 'PAYMENT_STATE');
    END IF;
    IF p.stripe_transfer_id IS NOT NULL
       OR COALESCE(p.transfer_status, '') IN ('TRANSFERRED', 'TRANSFER_PROCESSING', 'REVERSAL_PROCESSING', 'REVERSED', 'PARTIALLY_REVERSED', 'REVERSAL_FAILED') THEN
        RETURN jsonb_build_object('ok', false, 'http', 409, 'code', 'TRANSFER_EXISTS');
    END IF;
    IF p.stripe_refund_id IS NOT NULL OR COALESCE(p.amount_refunded_cents, 0) > 0 THEN
        RETURN jsonb_build_object('ok', false, 'http', 409, 'code', 'REFUND_EXISTS');
    END IF;

    v_gross := (p.service_amount_cents * p_pct + 50) / 100;
    v_comm := (v_gross * public.lyann_fee_provider_percent(p.fee_policy_version) + 50) / 100;
    v_transfer := v_gross - v_comm;
    IF p_pct = 0 THEN
        v_refund := p.customer_total_cents;
        v_transfer := 0;
        v_retained := 0;
    ELSIF p_pct = 100 THEN
        v_refund := 0;
        v_transfer := p.provider_net_cents;
        v_retained := p.customer_fee_cents + p.provider_fee_cents;
        IF v_transfer <= 0 THEN RETURN jsonb_build_object('ok', false, 'http', 409, 'code', 'SHARE_TOO_SMALL'); END IF;
    ELSE
        v_refund := p.service_amount_cents - v_gross;
        v_retained := p.customer_fee_cents + v_comm;
        IF v_transfer <= 0 THEN RETURN jsonb_build_object('ok', false, 'http', 409, 'code', 'SHARE_TOO_SMALL'); END IF;
        IF v_refund <= 0 THEN RETURN jsonb_build_object('ok', false, 'http', 409, 'code', 'REFUND_TOO_SMALL'); END IF;
    END IF;
    IF v_refund + v_transfer + v_retained <> p.customer_total_cents
       OR (p_plan->>'total_cents')::bigint IS DISTINCT FROM p.customer_total_cents
       OR (p_plan->>'refund_cents')::bigint IS DISTINCT FROM v_refund
       OR (p_plan->>'transfer_cents')::bigint IS DISTINCT FROM v_transfer
       OR (p_plan->>'retained_cents')::bigint IS DISTINCT FROM v_retained THEN
        RETURN jsonb_build_object('ok', false, 'http', 409, 'code', 'PLAN_MISMATCH');
    END IF;

    UPDATE public.disputes SET
        resolution_note = btrim(p_note),
        provider_share_pct = p_pct,
        settlement_total_cents = p.customer_total_cents,
        settlement_refund_cents = v_refund,
        settlement_release_cents = v_transfer,
        settlement_retained_cents = v_retained,
        settlement_status = 'PLANNED',
        settlement_decided_by = p_admin,
        settlement_decided_at = now(),
        updated_at = now()
    WHERE id = d.id;
    INSERT INTO public.dispute_settlement_runtime (dispute_id) VALUES (d.id) ON CONFLICT (dispute_id) DO NOTHING;
    PERFORM public.lyann_dispute_settlement_log(d.id, p_admin, 'DISPUTE_SETTLEMENT_DECIDED', jsonb_build_object(
        'provider_share_pct', p_pct, 'refund_cents', v_refund, 'release_cents', v_transfer, 'retained_cents', v_retained,
        'total_cents', p.customer_total_cents, 'note', btrim(p_note), 'stripe_execution', false));
    RETURN jsonb_build_object('ok', true, 'status', 'PLANNED');
END;
$$;

CREATE OR REPLACE FUNCTION public.lyann_dispute_settlement_record_refund(p_dispute_id uuid, p_token uuid, p_refund_id text, p_amount_cents bigint) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public', 'pg_temp'
    AS $$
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
    v_comm := (v_gross * public.lyann_fee_provider_percent(p.fee_policy_version) + 50) / 100;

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
        UPDATE public.disputes SET
            settlement_status = 'DONE',
            settlement_refund_id = p_refund_id,
            settlement_executed_at = now(),
            status = 'RESOLVED_CLIENT',
            resolution_type = 'FULL_REFUND',
            resolved_at = COALESCE(resolved_at, now()),
            resolved_by = COALESCE(resolved_by, (SELECT claimed_by FROM public.dispute_settlement_runtime WHERE dispute_id = d.id)),
            updated_at = now()
         WHERE id = d.id;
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
$$;

CREATE OR REPLACE FUNCTION public.lyann_dispute_settlement_record_transfer(
    p_dispute_id uuid, p_token uuid, p_transfer_id text, p_amount_cents bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    d public.disputes%ROWTYPE;
    p public.payments%ROWTYPE;
    rt public.dispute_settlement_runtime%ROWTYPE;
    v_provider_only boolean;
BEGIN
    SELECT * INTO d FROM public.disputes WHERE id = p_dispute_id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'code', 'DISPUTE_NOT_FOUND'); END IF;
    IF d.settlement_status = 'DONE' AND d.settlement_transfer_id = p_transfer_id THEN
        RETURN jsonb_build_object('ok', true, 'idempotent', true);
    END IF;
    IF NOT public.lyann_dispute_settlement_claim_ok(p_dispute_id, p_token) THEN
        RETURN jsonb_build_object('ok', false, 'code', 'CLAIM_LOST');
    END IF;
    IF p_transfer_id IS NULL OR p_transfer_id !~ '^tr_' THEN
        RETURN jsonb_build_object('ok', false, 'code', 'INVALID_TRANSFER_ID');
    END IF;
    v_provider_only := d.settlement_status = 'PLANNED' AND COALESCE(d.settlement_refund_cents, 0) = 0 AND COALESCE(d.settlement_release_cents, 0) > 0;
    IF NOT v_provider_only AND d.settlement_status IS DISTINCT FROM 'REFUND_DONE' THEN
        RETURN jsonb_build_object('ok', false, 'code', 'SETTLEMENT_STATE');
    END IF;
    IF p_amount_cents IS DISTINCT FROM d.settlement_release_cents OR d.settlement_release_cents > (
        SELECT provider_net_cents FROM public.payments WHERE id = d.payment_id) THEN
        RETURN jsonb_build_object('ok', false, 'code', 'AMOUNT_MISMATCH');
    END IF;
    SELECT * INTO p FROM public.payments WHERE id = d.payment_id FOR UPDATE;
    IF v_provider_only THEN
        IF NOT FOUND OR p.payment_status IS DISTINCT FROM 'DISPUTED'
           OR p.stripe_refund_id IS NOT NULL
           OR COALESCE(p.amount_refunded_cents, 0) <> 0
           OR p.stripe_transfer_id IS NOT NULL
           OR COALESCE(p.transfer_status, '') IN ('TRANSFERRED', 'TRANSFER_PROCESSING', 'REVERSAL_PROCESSING', 'REVERSED', 'PARTIALLY_REVERSED', 'REVERSAL_FAILED')
           OR p_amount_cents IS DISTINCT FROM p.provider_net_cents THEN
            RETURN jsonb_build_object('ok', false, 'code', 'PAYMENT_STATE');
        END IF;
        UPDATE public.payments SET
            payment_status = 'SUCCEEDED',
            stripe_transfer_id = p_transfer_id,
            transfer_status = 'TRANSFERRED',
            released_at = now()
         WHERE id = p.id;
        UPDATE public.disputes SET
            settlement_status = 'DONE',
            settlement_transfer_id = p_transfer_id,
            settlement_executed_at = now(),
            status = 'RESOLVED_PROVIDER',
            resolution_type = 'FULL_RELEASE',
            resolved_at = COALESCE(resolved_at, now()),
            resolved_by = COALESCE(resolved_by, (SELECT claimed_by FROM public.dispute_settlement_runtime WHERE dispute_id = d.id)),
            updated_at = now()
         WHERE id = d.id;
    ELSE
        IF NOT FOUND OR p.payment_status IS DISTINCT FROM 'PARTIALLY_REFUNDED'
           OR p.stripe_refund_id IS DISTINCT FROM d.settlement_refund_id
           OR COALESCE(p.amount_refunded_cents, 0) IS DISTINCT FROM d.settlement_refund_cents
           OR NOT (p.stripe_transfer_id IS NULL OR p.stripe_transfer_id = p_transfer_id) THEN
            RETURN jsonb_build_object('ok', false, 'code', 'PAYMENT_STATE');
        END IF;
        UPDATE public.payments SET stripe_transfer_id = p_transfer_id, transfer_status = 'TRANSFERRED', released_at = now()
         WHERE id = p.id;
        UPDATE public.disputes SET
            settlement_status = 'DONE',
            settlement_transfer_id = p_transfer_id,
            settlement_executed_at = now(),
            status = 'RESOLVED_PARTIAL',
            resolution_type = 'PARTIAL_SETTLEMENT',
            resolved_at = COALESCE(resolved_at, now()),
            resolved_by = COALESCE(resolved_by, (SELECT claimed_by FROM public.dispute_settlement_runtime WHERE dispute_id = d.id)),
            updated_at = now()
         WHERE id = d.id;
    END IF;
    UPDATE public.milestones SET status = 'RELEASED', updated_at = now()
     WHERE id = d.milestone_id AND status IN ('DISPUTED', 'COMPLETED', 'VALIDATED', 'RELEASED');
    SELECT * INTO rt FROM public.dispute_settlement_runtime WHERE dispute_id = d.id;
    PERFORM public.lyann_dispute_settlement_log(d.id, rt.claimed_by, 'DISPUTE_SETTLEMENT_TRANSFERRED',
        jsonb_build_object('transfer_id', p_transfer_id, 'release_cents', p_amount_cents,
                           'refund_id', d.settlement_refund_id, 'provider_share_pct', d.provider_share_pct));
    RETURN jsonb_build_object('ok', true, 'status', 'DONE');
END;
$function$;
