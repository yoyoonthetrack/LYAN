-- LYANN — 110 rollback : retire le versionnement tarifaire.
-- REFUSE de s'exécuter si un devis ou un paiement porte une version autre que v1_3_3 : supprimer la colonne
-- ferait perdre le contrat tarifaire de ces lignes. Dans ce cas, revenir d'abord à la version active v1_3_3
-- (110_fee_policy_activate_v2_5_5_rollback.sql) NE SUFFIT PAS : les devis déjà créés en v2_5_5 restent v2_5_5.
-- Les fonctions sont restituées telles qu'observées avant la 110.

BEGIN;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.quotes WHERE fee_policy_version <> 'v1_3_3')
       OR EXISTS (SELECT 1 FROM public.payments WHERE fee_policy_version <> 'v1_3_3') THEN
        RAISE EXCEPTION 'Retour arrière refusé : des devis ou paiements portent une politique autre que v1_3_3.'
            USING ERRCODE = '22000', HINT = 'fee_policy_in_use';
    END IF;
END;
$$;

DROP TRIGGER IF EXISTS trg_quotes_fee_policy_immutable ON public.quotes;
DROP TRIGGER IF EXISTS trg_payments_fee_policy_immutable ON public.payments;
DROP TRIGGER IF EXISTS trg_quote_fee_policy_on_insert ON public.quotes;

-- Fonctions d'origine (avant 110)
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
    IF p_pct IS NULL OR p_pct < 0 OR p_pct > 99 THEN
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
    v_comm := (v_gross * 3 + 50) / 100;
    v_transfer := v_gross - v_comm;
    IF p_pct = 0 THEN
        v_refund := p.customer_total_cents;
        v_retained := 0;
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
        status = CASE WHEN p_pct = 0 THEN 'RESOLVED_CLIENT' ELSE 'RESOLVED_PARTIAL' END,
        resolution_type = CASE WHEN p_pct = 0 THEN 'FULL_REFUND' ELSE 'PARTIAL_SETTLEMENT' END,
        resolution_note = btrim(p_note),
        resolved_at = COALESCE(resolved_at, now()),
        resolved_by = COALESCE(resolved_by, p_admin),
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
$$;

CREATE OR REPLACE FUNCTION public.lyann_guard_payment_insert() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
    v_quote_id uuid;
    v_milestone public.milestones%ROWTYPE;
    v_quote public.quotes%ROWTYPE;
    v_service_cents bigint;
    v_provider_fee bigint;
    v_customer_fee bigint;
BEGIN
    PERFORM set_config('lock_timeout', '4s', true);
    IF current_setting('lyann.payment_insert', true) IS DISTINCT FROM 'on' THEN
        RAISE EXCEPTION 'Création de paiement refusée hors du parcours verrouillé.'
            USING ERRCODE = '42501';
    END IF;
    SELECT quote_id INTO v_quote_id
    FROM public.milestones
    WHERE id = NEW.milestone_id;
    IF v_quote_id IS NULL THEN
        RAISE EXCEPTION 'Étape de paiement introuvable.' USING ERRCODE = 'P0002';
    END IF;
    PERFORM public.lyann_lock_quote_payment_rows(v_quote_id);
    SELECT * INTO v_milestone FROM public.milestones WHERE id = NEW.milestone_id;
    SELECT * INTO v_quote FROM public.quotes WHERE id = v_quote_id;
    IF v_milestone.status IS DISTINCT FROM 'PENDING' OR v_quote.status IS DISTINCT FROM 'ACCEPTED' THEN
        RAISE EXCEPTION 'Cette Partie n''est pas payable.' USING ERRCODE = '22000';
    END IF;
    v_service_cents := public.lyann_money_cents(v_milestone.amount);
    -- halfUpPercent: nearest cent, halves upward. Not a ceiling.
    v_provider_fee := (v_service_cents * 3 + 50) / 100;
    v_customer_fee := GREATEST(v_provider_fee, 149);
    IF v_service_cents <= 0
       OR NEW.service_amount_cents IS DISTINCT FROM v_service_cents
       OR NEW.customer_fee_cents IS DISTINCT FROM v_customer_fee
       OR NEW.provider_fee_cents IS DISTINCT FROM v_provider_fee
       OR NEW.customer_total_cents IS DISTINCT FROM v_service_cents + v_customer_fee
       OR NEW.provider_net_cents IS DISTINCT FROM v_service_cents - v_provider_fee
       OR NEW.lyann_revenue_cents IS DISTINCT FROM v_customer_fee + v_provider_fee
       OR NEW.payment_status IS DISTINCT FROM 'CREATED'
       OR NEW.transfer_status IS DISTINCT FROM 'NOT_STARTED'
    THEN
        RAISE EXCEPTION 'Le montant du jalon a changé. Aucun paiement n''a été créé.'
            USING ERRCODE = '22000', HINT = 'amount_mismatch';
    END IF;
    RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.lyann_insert_milestone_payment(p_milestone_id uuid, p_row jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
DECLARE
    v_quote_id uuid;
    v_milestone public.milestones%ROWTYPE;
    v_quote public.quotes%ROWTYPE;
    v_payment public.payments%ROWTYPE;
    v_service_cents bigint;
    v_provider_fee bigint;
    v_customer_fee bigint;
BEGIN
    PERFORM set_config('lock_timeout', '4s', true);
    SELECT quote_id INTO v_quote_id
    FROM public.milestones
    WHERE id = p_milestone_id;
    IF v_quote_id IS NULL THEN
        RAISE EXCEPTION 'Étape de paiement introuvable.' USING ERRCODE = 'P0002';
    END IF;
    PERFORM public.lyann_lock_quote_payment_rows(v_quote_id);
    SELECT * INTO v_milestone FROM public.milestones WHERE id = p_milestone_id;
    SELECT * INTO v_quote FROM public.quotes WHERE id = v_quote_id;
    IF v_milestone.id IS NULL OR v_quote.id IS NULL THEN
        RAISE EXCEPTION 'Étape de paiement introuvable.' USING ERRCODE = 'P0002';
    END IF;
    IF v_milestone.status IS DISTINCT FROM 'PENDING' OR v_quote.status IS DISTINCT FROM 'ACCEPTED' THEN
        RAISE EXCEPTION 'Cette Partie n''est pas payable.' USING ERRCODE = '22000';
    END IF;
    v_service_cents := public.lyann_money_cents(v_milestone.amount);
    IF v_service_cents <= 0 THEN
        RAISE EXCEPTION 'Le montant de la partie doit être supérieur à 0 centime.' USING ERRCODE = '22000';
    END IF;
    IF (p_row->>'service_amount_cents')::bigint IS DISTINCT FROM v_service_cents THEN
        RAISE EXCEPTION 'Le montant du jalon a changé. Aucun paiement n''a été créé.'
            USING ERRCODE = '22000', HINT = 'amount_mismatch';
    END IF;
    -- Same arithmetic as halfUpPercent. Nearest cent, halves upward. Not a ceiling.
    v_provider_fee := (v_service_cents * 3 + 50) / 100;
    v_customer_fee := GREATEST(v_provider_fee, 149);
    IF (p_row->>'customer_fee_cents')::bigint IS DISTINCT FROM v_customer_fee
       OR (p_row->>'provider_fee_cents')::bigint IS DISTINCT FROM v_provider_fee
       OR (p_row->>'customer_total_cents')::bigint IS DISTINCT FROM v_service_cents + v_customer_fee
       OR (p_row->>'provider_net_cents')::bigint IS DISTINCT FROM v_service_cents - v_provider_fee
       OR (p_row->>'lyann_revenue_cents')::bigint IS DISTINCT FROM v_customer_fee + v_provider_fee
       OR (p_row->>'amount_gross_cents')::bigint IS DISTINCT FROM v_service_cents + v_customer_fee
       OR (p_row->>'amount_platform_fee_cents')::bigint IS DISTINCT FROM v_customer_fee + v_provider_fee
       OR (p_row->>'amount_provider_net_cents')::bigint IS DISTINCT FROM v_service_cents - v_provider_fee
    THEN
        RAISE EXCEPTION 'Les frais ne correspondent pas au montant du jalon. Aucun paiement n''a été créé.'
            USING ERRCODE = '22000', HINT = 'pricing_mismatch';
    END IF;
    -- Local to this transaction, and cleared before the function returns.
    PERFORM set_config('lyann.payment_insert', 'on', true);
    INSERT INTO public.payments (
        milestone_id, quote_id, mission_id, requester_id, provider_id,
        service_amount_cents, customer_fee_cents, customer_total_cents,
        provider_fee_cents, provider_net_cents, lyann_revenue_cents,
        amount_refunded_cents, currency, payment_status, transfer_status,
        amount_gross_cents, amount_platform_fee_cents, amount_provider_net_cents,
        metadata
    ) VALUES (
        v_milestone.id,
        v_quote.id,
        v_quote.mission_id,
        COALESCE(v_quote.requester_id, (p_row->>'requester_id')::uuid),
        COALESCE(v_quote.provider_id, (p_row->>'provider_id')::uuid),
        (p_row->>'service_amount_cents')::bigint,
        (p_row->>'customer_fee_cents')::bigint,
        (p_row->>'customer_total_cents')::bigint,
        (p_row->>'provider_fee_cents')::bigint,
        (p_row->>'provider_net_cents')::bigint,
        (p_row->>'lyann_revenue_cents')::bigint,
        COALESCE((p_row->>'amount_refunded_cents')::bigint, 0),
        COALESCE(p_row->>'currency', 'EUR'),
        'CREATED',
        'NOT_STARTED',
        (p_row->>'amount_gross_cents')::bigint,
        (p_row->>'amount_platform_fee_cents')::bigint,
        (p_row->>'amount_provider_net_cents')::bigint,
        COALESCE(p_row->'metadata', '{}'::jsonb)
    )
    RETURNING * INTO v_payment;
    PERFORM set_config('lyann.payment_insert', 'off', true);
    RETURN to_jsonb(v_payment);
END;
$$;

ALTER TABLE public.payments DROP COLUMN IF EXISTS fee_policy_version;
ALTER TABLE public.quotes DROP COLUMN IF EXISTS fee_policy_version;

DROP FUNCTION IF EXISTS public.lyann_fee_policy_version_immutable();
DROP FUNCTION IF EXISTS public.lyann_quote_fee_policy_on_insert();
DROP FUNCTION IF EXISTS public.lyann_fee_pricing(bigint, text);
DROP FUNCTION IF EXISTS public.lyann_fee_provider_percent(text);
DROP FUNCTION IF EXISTS public.lyann_active_fee_policy();
DROP TABLE IF EXISTS public.fee_policy_settings;
DROP TRIGGER IF EXISTS trg_fee_policies_immutable ON public.fee_policies;
DROP TABLE IF EXISTS public.fee_policies;
DROP FUNCTION IF EXISTS public.lyann_fee_policies_immutable();

COMMIT;
