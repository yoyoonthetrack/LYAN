-- LYANN SQL 071 — 6.10Y hardened. Proposed only. Do not apply without later authorization.
-- Staging V2 candidate. Never apply on Production from this file.
-- Depends on applied SQL 067 + 068 + 069. Does not rewrite historical payments.
-- Purpose: service_role RPC for 068 lock steps. Never calls Stripe. Never finalizes (069).
-- A client-supplied trr_ is not Stripe proof. confirm_reversal requires p_server_attested.

BEGIN;

DROP FUNCTION IF EXISTS public.post_transfer_lock_step_secure(text, uuid, text, text, text);

CREATE OR REPLACE FUNCTION public.post_transfer_lock_step_secure(
    p_step text,
    p_payment_id uuid,
    p_operation_id text,
    p_stripe_reversal_id text DEFAULT NULL,
    p_next_transfer_status text DEFAULT NULL,
    p_request_id uuid DEFAULT NULL,
    p_server_attested boolean DEFAULT false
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
    v_updated public.payments%ROWTYPE;
    v_jwt_role text;
    v_op text;
BEGIN
    v_jwt_role := COALESCE(auth.role(), current_setting('request.jwt.claim.role', true), '');
    IF SESSION_USER IN ('authenticated', 'anon')
       OR v_jwt_role IN ('authenticated', 'anon') THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    IF p_step IS NULL OR p_step NOT IN ('acquire', 'resume_reversal', 'confirm_reversal', 'resume_refund') THEN
        RAISE EXCEPTION 'LOCK_STEP_UNKNOWN' USING ERRCODE = 'P0001';
    END IF;
    IF p_payment_id IS NULL THEN
        RAISE EXCEPTION 'PAYMENT_NOT_FOUND' USING ERRCODE = 'P0002';
    END IF;
    v_op := btrim(COALESCE(p_operation_id, ''));
    IF v_op = '' OR v_op !~ '^[A-Za-z0-9._:-]{1,128}$' THEN
        RAISE EXCEPTION 'OPERATION_ID_REQUIRED' USING ERRCODE = 'P0001';
    END IF;
    IF p_request_id IS NULL THEN
        RAISE EXCEPTION 'REQUEST_REQUIRED' USING ERRCODE = 'P0001';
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
    IF v_request.status IS DISTINCT FROM 'ADMIN_APPROVED' THEN
        RAISE EXCEPTION 'REQUEST_NOT_APPROVED' USING ERRCODE = 'P0001';
    END IF;

    SELECT * INTO v_decision
    FROM public.post_transfer_refund_decisions
    WHERE request_id = p_request_id
      AND payment_id = p_payment_id
      AND action = 'ADMIN_APPROVED'
      AND operation_id = v_op
    ORDER BY created_at DESC NULLS LAST
    LIMIT 1
    FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'DECISION_REQUIRED' USING ERRCODE = 'P0001';
    END IF;
    IF v_decision.decided_amount_cents IS NOT NULL
       AND v_decision.decided_amount_cents IS DISTINCT FROM v_request.requested_cents THEN
        RAISE EXCEPTION 'AMOUNT_MISMATCH' USING ERRCODE = 'P0001';
    END IF;
    IF v_request.requested_cents IS NULL OR v_request.requested_cents <= 0 THEN
        RAISE EXCEPTION 'AMOUNT_REQUIRED' USING ERRCODE = 'P0001';
    END IF;

    IF v_payment.payment_status = 'DISPUTED' THEN
        RAISE EXCEPTION 'DISPUTED' USING ERRCODE = 'P0001';
    END IF;

    IF p_step IN ('acquire', 'confirm_reversal')
       AND v_request.executed_at IS NOT NULL
       AND v_payment.reversal_lock IS NULL
       AND v_payment.refund_lock IS NULL THEN
        RAISE EXCEPTION 'ALREADY_EXECUTED' USING ERRCODE = 'P0001';
    END IF;

    IF p_step = 'resume_reversal' THEN
        IF v_payment.post_transfer_operation_id IS NOT DISTINCT FROM v_op
           AND v_payment.reversal_lock IS NOT DISTINCT FROM ('pending_rv_' || v_payment.id::text) THEN
            RETURN jsonb_build_object(
                'ok', true,
                'action', 'resume',
                'persisted', true,
                'payment_id', v_payment.id,
                'request_id', p_request_id,
                'operation_id', v_op,
                'reversal_lock', v_payment.reversal_lock,
                'refund_lock', v_payment.refund_lock,
                'stripe_reversal_id', v_payment.stripe_reversal_id,
                'transfer_status', v_payment.transfer_status
            );
        END IF;
        RAISE EXCEPTION 'UNKNOWN_OPERATION' USING ERRCODE = 'P0001';
    END IF;

    IF p_step = 'resume_refund' THEN
        IF v_payment.post_transfer_operation_id IS NOT DISTINCT FROM v_op
           AND v_payment.refund_lock IS NOT DISTINCT FROM ('pending_re_after_' || v_payment.id::text) THEN
            RETURN jsonb_build_object(
                'ok', true,
                'action', 'resume',
                'persisted', true,
                'payment_id', v_payment.id,
                'request_id', p_request_id,
                'operation_id', v_op,
                'reversal_lock', v_payment.reversal_lock,
                'refund_lock', v_payment.refund_lock,
                'stripe_reversal_id', v_payment.stripe_reversal_id,
                'stripe_refund_id', v_payment.stripe_refund_id
            );
        END IF;
        RAISE EXCEPTION 'UNKNOWN_OPERATION' USING ERRCODE = 'P0001';
    END IF;

    IF p_step = 'acquire' THEN
        IF v_payment.post_transfer_operation_id IS NOT DISTINCT FROM v_op
           AND v_payment.reversal_lock IS NOT DISTINCT FROM ('pending_rv_' || v_payment.id::text) THEN
            RETURN jsonb_build_object(
                'ok', true,
                'action', 'resume',
                'persisted', true,
                'row_count', 0,
                'payment_id', v_payment.id,
                'request_id', p_request_id,
                'operation_id', v_op,
                'reversal_lock', v_payment.reversal_lock,
                'preserved_stripe_reversal_id', v_payment.stripe_reversal_id
            );
        END IF;
        IF v_payment.post_transfer_operation_id IS NOT DISTINCT FROM v_op
           AND v_payment.refund_lock IS NOT DISTINCT FROM ('pending_re_after_' || v_payment.id::text) THEN
            RETURN jsonb_build_object(
                'ok', true,
                'action', 'resume_refund',
                'persisted', true,
                'row_count', 0,
                'payment_id', v_payment.id,
                'request_id', p_request_id,
                'operation_id', v_op,
                'refund_lock', v_payment.refund_lock
            );
        END IF;
        IF v_payment.payment_status = 'REFUNDED' THEN
            RAISE EXCEPTION 'PAYMENT_ALREADY_REFUNDED' USING ERRCODE = 'P0001';
        END IF;
        IF v_payment.reversal_lock IS NOT NULL OR v_payment.refund_lock IS NOT NULL THEN
            RAISE EXCEPTION 'EXECUTION_IN_PROGRESS' USING ERRCODE = 'P0001';
        END IF;

        UPDATE public.payments
        SET reversal_lock = 'pending_rv_' || id::text,
            post_transfer_operation_id = v_op,
            transfer_status = 'REVERSAL_PROCESSING'
        WHERE id = p_payment_id
          AND reversal_lock IS NULL
          AND refund_lock IS NULL
          AND transfer_status IN ('TRANSFERRED', 'PARTIALLY_REVERSED', 'REVERSAL_FAILED')
          AND payment_status IN ('SUCCEEDED', 'PARTIALLY_REFUNDED')
          AND stripe_transfer_id IS NOT NULL
        RETURNING * INTO v_updated;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'NOT_ACQUIRABLE' USING ERRCODE = 'P0001';
        END IF;

        RETURN jsonb_build_object(
            'ok', true,
            'action', 'acquire',
            'persisted', true,
            'row_count', 1,
            'payment_id', v_updated.id,
            'request_id', p_request_id,
            'operation_id', v_op,
            'reversal_lock', v_updated.reversal_lock,
            'post_transfer_operation_id', v_updated.post_transfer_operation_id,
            'preserved_stripe_reversal_id', v_updated.stripe_reversal_id,
            'transfer_status', v_updated.transfer_status
        );
    END IF;

    IF p_step = 'confirm_reversal' THEN
        IF p_server_attested IS DISTINCT FROM true THEN
            RAISE EXCEPTION 'CONFIRMATION_REQUIRED' USING ERRCODE = 'P0001';
        END IF;
        IF p_stripe_reversal_id IS NULL
           OR p_stripe_reversal_id LIKE 'pending_rv_%'
           OR p_stripe_reversal_id NOT LIKE 'trr\_%' ESCAPE '\'
           OR length(p_stripe_reversal_id) < 8 THEN
            RAISE EXCEPTION 'CONFIRMATION_REQUIRED' USING ERRCODE = 'P0001';
        END IF;
        IF p_next_transfer_status IS NULL
           OR p_next_transfer_status NOT IN ('REVERSED', 'PARTIALLY_REVERSED') THEN
            RAISE EXCEPTION 'TRANSFER_STATUS_REQUIRED' USING ERRCODE = 'P0001';
        END IF;

        IF EXISTS (
            SELECT 1
            FROM public.payments other
            WHERE other.id IS DISTINCT FROM p_payment_id
              AND other.stripe_reversal_id IS NOT DISTINCT FROM p_stripe_reversal_id
        ) THEN
            RAISE EXCEPTION 'STRIPE_ID_FOREIGN' USING ERRCODE = 'P0001';
        END IF;

        SELECT * INTO v_existing
        FROM public.payment_adjustments
        WHERE operation_id = v_op
        FOR UPDATE;
        IF FOUND
           AND v_existing.stripe_reversal_id IS NOT NULL
           AND v_existing.stripe_reversal_id LIKE 'trr\_%' ESCAPE '\'
           AND v_existing.stripe_reversal_id IS DISTINCT FROM p_stripe_reversal_id THEN
            RAISE EXCEPTION 'STRIPE_ID_PRESERVED' USING ERRCODE = 'P0001';
        END IF;

        IF v_payment.post_transfer_operation_id IS NOT DISTINCT FROM v_op
           AND v_payment.refund_lock IS NOT DISTINCT FROM ('pending_re_after_' || v_payment.id::text)
           AND v_payment.reversal_lock IS NULL
           AND v_payment.stripe_reversal_id IS NOT DISTINCT FROM p_stripe_reversal_id THEN
            RETURN jsonb_build_object(
                'ok', true,
                'action', 'already',
                'idempotent', true,
                'persisted', true,
                'payment_id', v_payment.id,
                'request_id', p_request_id,
                'operation_id', v_op,
                'stripe_reversal_id', v_payment.stripe_reversal_id,
                'refund_lock', v_payment.refund_lock
            );
        END IF;

        IF v_payment.refund_lock IS NOT NULL
           AND v_payment.stripe_reversal_id IS NOT NULL
           AND v_payment.stripe_reversal_id LIKE 'trr\_%' ESCAPE '\'
           AND v_payment.stripe_reversal_id IS DISTINCT FROM p_stripe_reversal_id THEN
            RAISE EXCEPTION 'STRIPE_ID_PRESERVED' USING ERRCODE = 'P0001';
        END IF;

        UPDATE public.payments
        SET stripe_reversal_id = p_stripe_reversal_id,
            transfer_status = p_next_transfer_status,
            reversal_lock = NULL,
            refund_lock = 'pending_re_after_' || id::text
        WHERE id = p_payment_id
          AND post_transfer_operation_id = v_op
          AND reversal_lock = ('pending_rv_' || id::text)
          AND refund_lock IS NULL
          AND p_stripe_reversal_id NOT LIKE 'pending_rv_%'
          AND p_stripe_reversal_id LIKE 'trr\_%' ESCAPE '\'
        RETURNING * INTO v_updated;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'UNKNOWN_OPERATION' USING ERRCODE = 'P0001';
        END IF;

        RETURN jsonb_build_object(
            'ok', true,
            'action', 'confirm',
            'persisted', true,
            'row_count', 1,
            'payment_id', v_updated.id,
            'request_id', p_request_id,
            'operation_id', v_op,
            'stripe_reversal_id', v_updated.stripe_reversal_id,
            'refund_lock', v_updated.refund_lock,
            'reversal_lock', v_updated.reversal_lock,
            'transfer_status', v_updated.transfer_status,
            'server_attested', true
        );
    END IF;

    RAISE EXCEPTION 'LOCK_STEP_UNKNOWN' USING ERRCODE = 'P0001';
END;
$function$;

REVOKE ALL ON FUNCTION public.post_transfer_lock_step_secure(text, uuid, text, text, text, uuid, boolean)
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION public.post_transfer_lock_step_secure(text, uuid, text, text, text, uuid, boolean)
  TO service_role;

COMMENT ON FUNCTION public.post_transfer_lock_step_secure(text, uuid, text, text, text, uuid, boolean) IS
  '6.10Y hardened 068 lock RPC. service_role only. Binds approved request/decision. confirm_reversal requires server attestation. Never calls Stripe. Never finalizes.';

COMMIT;
