-- LYANN SQL 069 — proposed only. Do not apply without a later authorization.
-- Staging V2 candidate. Never apply on Production from this file.
-- Depends on applied SQL 067 + 068. Does not rewrite historical payments.
-- 6.10K-2: hardened invoker, decision, amount binding, Stripe id prefixes.

BEGIN;

CREATE OR REPLACE FUNCTION public.confirm_post_transfer_refund_secure(
    p_payment_id uuid,
    p_request_id uuid,
    p_operation_id text,
    p_stripe_refund_id text,
    p_stripe_reversal_id text,
    p_amount_cents bigint,
    p_refund_service_cents bigint,
    p_refund_cust_fee_cents bigint,
    p_refund_prov_net_cents bigint,
    p_refund_prov_fee_cents bigint
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    v_payment public.payments%ROWTYPE;
    v_request public.post_transfer_refund_requests%ROWTYPE;
    v_decision public.post_transfer_refund_decisions%ROWTYPE;
    v_existing public.payment_adjustments%ROWTYPE;
    v_new_refunded bigint;
    v_new_net bigint;
    v_new_fee bigint;
    v_new_service bigint;
    v_new_status text;
    v_new_transfer text;
BEGIN
    IF SESSION_USER IN ('authenticated', 'anon') THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    IF p_operation_id IS NULL OR length(btrim(p_operation_id)) = 0 THEN
        RAISE EXCEPTION 'OPERATION_ID_REQUIRED' USING ERRCODE = 'P0001';
    END IF;
    IF p_stripe_refund_id IS NULL
       OR p_stripe_refund_id NOT LIKE 're\_%' ESCAPE '\'
       OR p_stripe_refund_id LIKE 'pending_re_%' THEN
        RAISE EXCEPTION 'CONFIRMATION_REQUIRED' USING ERRCODE = 'P0001';
    END IF;
    IF p_stripe_reversal_id IS NULL
       OR p_stripe_reversal_id NOT LIKE 'trr\_%' ESCAPE '\'
       OR p_stripe_reversal_id LIKE 'pending_rv_%' THEN
        RAISE EXCEPTION 'CONFIRMATION_REQUIRED' USING ERRCODE = 'P0001';
    END IF;
    IF p_amount_cents IS NULL OR p_amount_cents <= 0
       OR COALESCE(p_refund_service_cents, -1) < 0
       OR COALESCE(p_refund_cust_fee_cents, -1) < 0
       OR COALESCE(p_refund_prov_net_cents, -1) < 0
       OR COALESCE(p_refund_prov_fee_cents, -1) < 0 THEN
        RAISE EXCEPTION 'AMOUNT_REQUIRED' USING ERRCODE = 'P0001';
    END IF;
    IF (p_refund_service_cents + p_refund_cust_fee_cents) IS DISTINCT FROM p_amount_cents THEN
        RAISE EXCEPTION 'AMOUNT_COMPONENTS_MISMATCH' USING ERRCODE = 'P0001';
    END IF;
    IF (p_refund_prov_net_cents + p_refund_prov_fee_cents) IS DISTINCT FROM p_refund_service_cents THEN
        RAISE EXCEPTION 'REVERSAL_COMPONENTS_MISMATCH' USING ERRCODE = 'P0001';
    END IF;

    SELECT * INTO v_payment
    FROM public.payments
    WHERE id = p_payment_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'PAYMENT_NOT_FOUND' USING ERRCODE = 'P0002';
    END IF;

    SELECT * INTO v_request
    FROM public.post_transfer_refund_requests
    WHERE id = p_request_id
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'REQUEST_NOT_FOUND' USING ERRCODE = 'P0002';
    END IF;

    IF v_request.payment_id IS DISTINCT FROM p_payment_id THEN
        RAISE EXCEPTION 'PAYMENT_MISMATCH' USING ERRCODE = 'P0001';
    END IF;

    SELECT * INTO v_decision
    FROM public.post_transfer_refund_decisions
    WHERE request_id = p_request_id
      AND payment_id = p_payment_id
      AND action = 'ADMIN_APPROVED'
      AND operation_id = p_operation_id
    ORDER BY created_at DESC NULLS LAST
    LIMIT 1
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'DECISION_REQUIRED' USING ERRCODE = 'P0001';
    END IF;

    SELECT * INTO v_existing
    FROM public.payment_adjustments
    WHERE operation_id = p_operation_id
    FOR UPDATE;
    IF FOUND THEN
        IF v_request.executed_at IS NOT NULL
           AND v_request.execution_operation_id = p_operation_id
           AND v_existing.stripe_refund_id IS NOT DISTINCT FROM p_stripe_refund_id
           AND v_existing.stripe_reversal_id IS NOT DISTINCT FROM p_stripe_reversal_id THEN
            RETURN jsonb_build_object(
                'ok', true,
                'action', 'already',
                'idempotent', true,
                'payment_id', p_payment_id,
                'operation_id', p_operation_id
            );
        END IF;
        RAISE EXCEPTION 'DUPLICATE_OPERATION' USING ERRCODE = '23505';
    END IF;

    IF v_request.status IS DISTINCT FROM 'ADMIN_APPROVED' THEN
        RAISE EXCEPTION 'REQUEST_NOT_APPROVED' USING ERRCODE = 'P0001';
    END IF;
    IF v_request.executed_at IS NOT NULL THEN
        RAISE EXCEPTION 'ALREADY_EXECUTED' USING ERRCODE = 'P0001';
    END IF;
    IF v_request.requested_cents IS DISTINCT FROM p_amount_cents THEN
        RAISE EXCEPTION 'AMOUNT_MISMATCH' USING ERRCODE = 'P0001';
    END IF;
    IF v_decision.decided_amount_cents IS NOT NULL
       AND v_decision.decided_amount_cents IS DISTINCT FROM p_amount_cents THEN
        RAISE EXCEPTION 'AMOUNT_MISMATCH' USING ERRCODE = 'P0001';
    END IF;
    IF v_payment.payment_status NOT IN ('SUCCEEDED', 'PARTIALLY_REFUNDED') THEN
        RAISE EXCEPTION 'PAYMENT_STATUS_BLOCKED' USING ERRCODE = 'P0001';
    END IF;
    IF v_payment.payment_status = 'DISPUTED' THEN
        RAISE EXCEPTION 'DISPUTED' USING ERRCODE = 'P0001';
    END IF;
    IF v_payment.post_transfer_operation_id IS DISTINCT FROM p_operation_id THEN
        RAISE EXCEPTION 'UNKNOWN_OPERATION' USING ERRCODE = 'P0001';
    END IF;
    IF v_payment.refund_lock IS DISTINCT FROM ('pending_re_after_' || v_payment.id::text) THEN
        RAISE EXCEPTION 'REFUND_LOCK_REQUIRED' USING ERRCODE = 'P0001';
    END IF;
    IF v_payment.reversal_lock IS NOT NULL THEN
        RAISE EXCEPTION 'REVERSAL_STILL_LOCKED' USING ERRCODE = 'P0001';
    END IF;
    IF v_payment.stripe_reversal_id IS DISTINCT FROM p_stripe_reversal_id
       OR v_payment.stripe_reversal_id LIKE 'pending_rv_%' THEN
        RAISE EXCEPTION 'CONFIRMATION_REQUIRED' USING ERRCODE = 'P0001';
    END IF;

    v_new_refunded := COALESCE(v_payment.amount_refunded_cents, 0) + p_amount_cents;
    v_new_net := COALESCE(v_payment.provider_net_reversed_cents, 0) + p_refund_prov_net_cents;
    v_new_fee := COALESCE(v_payment.customer_fee_refunded_cents, 0) + p_refund_cust_fee_cents;
    v_new_service := COALESCE(v_payment.service_refunded_cents, 0) + p_refund_service_cents;
    IF v_new_refunded > v_payment.customer_total_cents
       OR v_new_fee > v_payment.customer_fee_cents
       OR v_new_service > v_payment.service_amount_cents THEN
        RAISE EXCEPTION 'EXCEEDS_REFUNDABLE' USING ERRCODE = 'P0001';
    END IF;
    IF v_new_net > v_payment.provider_net_cents THEN
        RAISE EXCEPTION 'EXCEEDS_REVERSIBLE' USING ERRCODE = 'P0001';
    END IF;

    INSERT INTO public.payment_adjustments (
        payment_id,
        operation_id,
        refund_amount_cents,
        adjusted_service_amount_cents,
        adjusted_customer_fee_cents,
        adjusted_customer_total_cents,
        adjusted_provider_fee_cents,
        adjusted_provider_net_cents,
        stripe_refund_id,
        stripe_reversal_id
    ) VALUES (
        p_payment_id,
        p_operation_id,
        p_amount_cents,
        p_refund_service_cents,
        p_refund_cust_fee_cents,
        p_amount_cents,
        p_refund_prov_fee_cents,
        p_refund_prov_net_cents,
        p_stripe_refund_id,
        p_stripe_reversal_id
    );

    v_new_status := CASE
        WHEN v_new_refunded >= v_payment.customer_total_cents THEN 'REFUNDED'
        ELSE 'PARTIALLY_REFUNDED'
    END;
    v_new_transfer := CASE
        WHEN v_new_net >= v_payment.provider_net_cents THEN 'REVERSED'
        ELSE 'PARTIALLY_REVERSED'
    END;

    UPDATE public.payments
    SET stripe_refund_id = p_stripe_refund_id,
        payment_status = v_new_status,
        transfer_status = v_new_transfer,
        amount_refunded_cents = v_new_refunded,
        customer_fee_refunded_cents = v_new_fee,
        service_refunded_cents = v_new_service,
        provider_fee_reversed_cents = provider_fee_reversed_cents + p_refund_prov_fee_cents,
        provider_net_reversed_cents = v_new_net,
        refund_lock = NULL,
        post_transfer_operation_id = NULL
    WHERE id = p_payment_id
      AND post_transfer_operation_id = p_operation_id
      AND refund_lock = ('pending_re_after_' || id::text)
      AND stripe_reversal_id = p_stripe_reversal_id
      AND stripe_reversal_id NOT LIKE 'pending_rv_%'
      AND (amount_refunded_cents + p_amount_cents) <= customer_total_cents;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'LOCK_LOST' USING ERRCODE = 'P0001';
    END IF;

    UPDATE public.post_transfer_refund_requests
    SET executed_at = now(),
        execution_operation_id = p_operation_id
    WHERE id = p_request_id
      AND status = 'ADMIN_APPROVED'
      AND executed_at IS NULL
      AND execution_operation_id IS NULL;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'MARK_EXECUTED_FAILED' USING ERRCODE = 'P0001';
    END IF;

    RETURN jsonb_build_object(
        'ok', true,
        'action', 'complete',
        'idempotent', false,
        'payment_id', p_payment_id,
        'operation_id', p_operation_id,
        'payment_status', v_new_status,
        'transfer_status', v_new_transfer,
        'amount_refunded_cents', v_new_refunded
    );
END;
$function$;

REVOKE ALL ON FUNCTION public.confirm_post_transfer_refund_secure(
    uuid, uuid, text, text, text, bigint, bigint, bigint, bigint, bigint
) FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.confirm_post_transfer_refund_secure(
    uuid, uuid, text, text, text, bigint, bigint, bigint, bigint, bigint
) TO service_role;

COMMENT ON FUNCTION public.confirm_post_transfer_refund_secure(
    uuid, uuid, text, text, text, bigint, bigint, bigint, bigint, bigint
) IS
  'Atomic post-Transfer finalize. service_role only. Binds request/decision/lock/Stripe ids. Never calls Stripe.';

COMMIT;
