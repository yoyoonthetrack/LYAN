-- Finalisation d'une annulation amiable partielle.
-- Ce fichier ne modifie aucune ligne de paiement, de jalon ou de litige :
-- il remplace deux fonctions et en ajoute deux. Aucun remboursement, aucun transfert.
--
-- 1. lyann_payment_amicable_partial_settled : un paiement partiellement remboursé n'est soldé
--    que si l'accord accepté (1 à 99 %), le remboursement, le transfert et les contrepassations
--    recomptent exactement la politique figée. Un litige, même clos, reste sur la branche administrative.
-- 2. lyann_request_money_settled : la branche litige DONE est inchangée. La branche amiable s'y ajoute.
-- 3. lyann_amicable_partial_finalize : contrepassations, transfert déjà créé et clôture du jalon
--    dans la même transaction. Rejouable. Refuse un second identifiant de transfert.

BEGIN;

CREATE OR REPLACE FUNCTION public.lyann_payment_amicable_partial_settled(p_payment_id uuid)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    p public.payments%ROWTYPE;
    m public.milestones%ROWTYPE;
    v_line text;
    v_pct integer;
    v_percent integer;
    v_gross bigint;
    v_comm bigint;
    v_transfer bigint;
    v_refund bigint;
BEGIN
    SELECT * INTO p FROM public.payments WHERE id = p_payment_id;
    IF NOT FOUND THEN RETURN false; END IF;
    IF p.payment_status IS DISTINCT FROM 'PARTIALLY_REFUNDED' THEN RETURN false; END IF;
    IF p.transfer_status IS DISTINCT FROM 'TRANSFERRED' THEN RETURN false; END IF;
    IF p.stripe_transfer_id IS NULL OR p.stripe_transfer_id !~ '^tr_' THEN RETURN false; END IF;
    IF p.stripe_refund_id IS NULL OR p.stripe_refund_id !~ '^re_' THEN RETURN false; END IF;
    IF COALESCE(p.stripe_reversal_id, '') <> '' THEN RETURN false; END IF;
    IF EXISTS (SELECT 1 FROM public.disputes d WHERE d.payment_id = p.id) THEN RETURN false; END IF;
    SELECT * INTO m FROM public.milestones WHERE id = p.milestone_id;
    IF NOT FOUND OR m.cancellation_status IS DISTINCT FROM 'ACCEPTED' THEN RETURN false; END IF;
    v_line := lower(split_part(coalesce(m.cancellation_reason, ''), E'\n', 1));
    IF v_line !~ '^lyann-cancel:v1:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9]{1,2}$' THEN
        RETURN false;
    END IF;
    v_pct := substring(v_line from ':([0-9]{1,2})$')::integer;
    IF v_pct < 1 OR v_pct > 99 THEN RETURN false; END IF;
    SELECT provider_percent INTO v_percent FROM public.fee_policies WHERE version = p.fee_policy_version;
    IF v_percent IS NULL THEN RETURN false; END IF;
    IF p.service_amount_cents IS NULL OR p.service_amount_cents <= 0 THEN RETURN false; END IF;
    IF p.customer_total_cents IS DISTINCT FROM (p.service_amount_cents + p.customer_fee_cents) THEN RETURN false; END IF;
    IF p.provider_net_cents IS DISTINCT FROM (p.service_amount_cents - p.provider_fee_cents) THEN RETURN false; END IF;
    IF p.provider_fee_cents IS DISTINCT FROM ((p.service_amount_cents * v_percent + 50) / 100) THEN RETURN false; END IF;
    v_gross := (p.service_amount_cents * v_pct + 50) / 100;
    v_comm := (v_gross * v_percent + 50) / 100;
    v_transfer := v_gross - v_comm;
    v_refund := p.service_amount_cents - v_gross;
    IF v_transfer <= 0 OR v_refund <= 0 THEN RETURN false; END IF;
    IF COALESCE(p.amount_refunded_cents, 0) IS DISTINCT FROM v_refund THEN RETURN false; END IF;
    IF COALESCE(p.customer_fee_refunded_cents, 0) <> 0 THEN RETURN false; END IF;
    IF COALESCE(p.service_refunded_cents, 0) IS DISTINCT FROM v_refund THEN RETURN false; END IF;
    IF COALESCE(p.provider_fee_reversed_cents, 0) IS DISTINCT FROM (p.provider_fee_cents - v_comm) THEN RETURN false; END IF;
    IF COALESCE(p.provider_net_reversed_cents, 0) IS DISTINCT FROM (p.provider_net_cents - v_transfer) THEN RETURN false; END IF;
    IF (v_refund + v_transfer + p.customer_fee_cents + v_comm) IS DISTINCT FROM p.customer_total_cents THEN RETURN false; END IF;
    RETURN true;
END;
$function$;

REVOKE ALL ON FUNCTION public.lyann_payment_amicable_partial_settled(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lyann_payment_amicable_partial_settled(uuid) TO service_role;

-- Branche administrative (migration 105) conservée. La branche amiable est un OU supplémentaire.
CREATE OR REPLACE FUNCTION public.lyann_request_money_settled(p_request_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
    WITH accepted AS (
        SELECT m.id, m.status
          FROM public.quotes q
          JOIN public.milestones m ON m.quote_id = q.id
         WHERE q.request_id = p_request_id
           AND q.status = 'ACCEPTED'
    ),
    held AS (
        SELECT p.milestone_id, p.payment_status, p.transfer_status, p.stripe_transfer_id,
               (p.payment_status = 'PARTIALLY_REFUNDED'
                AND p.transfer_status = 'TRANSFERRED'
                AND p.stripe_transfer_id IS NOT NULL
                AND (
                    EXISTS (SELECT 1 FROM public.disputes d
                             WHERE d.payment_id = p.id
                               AND d.settlement_status = 'DONE'
                               AND d.settlement_transfer_id = p.stripe_transfer_id)
                    OR public.lyann_payment_amicable_partial_settled(p.id)
                )) AS settled
          FROM public.payments p
          JOIN public.milestones m ON m.id = p.milestone_id
          JOIN public.quotes q ON q.id = m.quote_id
         WHERE q.request_id = p_request_id
           AND p.payment_status IN ('SUCCEEDED', 'REQUIRES_ACTION', 'PROCESSING', 'DISPUTED', 'PARTIALLY_REFUNDED')
    ),
    delivered AS (
        SELECT h.milestone_id
          FROM held h
         WHERE (h.payment_status = 'SUCCEEDED' OR h.settled)
           AND h.transfer_status = 'TRANSFERRED'
           AND h.stripe_transfer_id IS NOT NULL
    )
    SELECT
        EXISTS (
            SELECT 1 FROM accepted a
             WHERE a.status = 'RELEASED'
               AND a.id IN (SELECT milestone_id FROM delivered)
        )
        AND NOT EXISTS (
            SELECT 1 FROM accepted a WHERE a.status NOT IN ('RELEASED', 'CANCELLED')
        )
        AND NOT EXISTS (
            SELECT 1 FROM accepted a
             WHERE a.status = 'RELEASED'
               AND (
                   a.id NOT IN (SELECT milestone_id FROM delivered)
                   OR EXISTS (
                       SELECT 1 FROM held h
                        WHERE h.milestone_id = a.id
                          AND NOT ((h.payment_status = 'SUCCEEDED' OR h.settled)
                                   AND h.transfer_status = 'TRANSFERRED'
                                   AND h.stripe_transfer_id IS NOT NULL)
                   )
               )
        )
        AND NOT EXISTS (
            SELECT 1 FROM accepted a
             WHERE a.status = 'CANCELLED'
               AND EXISTS (SELECT 1 FROM held h WHERE h.milestone_id = a.id)
        )
        AND NOT EXISTS (
            SELECT 1 FROM held h WHERE h.milestone_id NOT IN (SELECT id FROM accepted)
        );
$function$;

CREATE OR REPLACE FUNCTION public.lyann_amicable_partial_finalize(
    p_payment_id uuid,
    p_milestone_id uuid,
    p_claim_token text,
    p_transfer_id text,
    p_refund_cents bigint,
    p_transfer_cents bigint,
    p_fee_reversed bigint,
    p_net_reversed bigint
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    p public.payments%ROWTYPE;
    m public.milestones%ROWTYPE;
    v_line text;
    v_pct integer;
    v_percent integer;
    v_gross bigint;
    v_comm bigint;
    v_transfer bigint;
    v_refund bigint;
    v_fee_reversed bigint;
    v_net_reversed bigint;
BEGIN
    SELECT * INTO p FROM public.payments WHERE id = p_payment_id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'code', 'PAYMENT_NOT_FOUND'); END IF;
    IF p.milestone_id IS DISTINCT FROM p_milestone_id THEN
        RETURN jsonb_build_object('ok', false, 'code', 'MILESTONE_MISMATCH');
    END IF;
    IF COALESCE(p.metadata->>'amicable_claim_token', '') = ''
       OR p.metadata->>'amicable_claim_token' IS DISTINCT FROM p_claim_token THEN
        RETURN jsonb_build_object('ok', false, 'code', 'CLAIM_LOST');
    END IF;
    SELECT * INTO m FROM public.milestones WHERE id = p_milestone_id FOR UPDATE;
    IF NOT FOUND OR m.cancellation_status IS DISTINCT FROM 'ACCEPTED' THEN
        RETURN jsonb_build_object('ok', false, 'code', 'AGREEMENT_REQUIRED');
    END IF;
    IF COALESCE(p.stripe_reversal_id, '') <> '' THEN
        RETURN jsonb_build_object('ok', false, 'code', 'REVERSAL_PRESENT');
    END IF;
    IF p.payment_status IS DISTINCT FROM 'PARTIALLY_REFUNDED'
       OR p.stripe_refund_id IS NULL
       OR p.stripe_refund_id !~ '^re_' THEN
        RETURN jsonb_build_object('ok', false, 'code', 'REFUND_NOT_DONE');
    END IF;
    IF p_transfer_id IS NULL OR p_transfer_id !~ '^tr_' THEN
        RETURN jsonb_build_object('ok', false, 'code', 'INVALID_TRANSFER_ID');
    END IF;
    IF p.stripe_transfer_id IS NOT NULL AND p.stripe_transfer_id IS DISTINCT FROM p_transfer_id THEN
        RETURN jsonb_build_object('ok', false, 'code', 'TRANSFER_EXISTS');
    END IF;
    v_line := lower(split_part(coalesce(m.cancellation_reason, ''), E'\n', 1));
    IF v_line !~ '^lyann-cancel:v1:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9]{1,2}$' THEN
        RETURN jsonb_build_object('ok', false, 'code', 'AGREEMENT_REQUIRED');
    END IF;
    v_pct := substring(v_line from ':([0-9]{1,2})$')::integer;
    IF v_pct < 1 OR v_pct > 99 THEN
        RETURN jsonb_build_object('ok', false, 'code', 'AGREEMENT_REQUIRED');
    END IF;
    SELECT provider_percent INTO v_percent FROM public.fee_policies WHERE version = p.fee_policy_version;
    IF v_percent IS NULL THEN RETURN jsonb_build_object('ok', false, 'code', 'FEE_POLICY_UNKNOWN'); END IF;
    IF p.customer_total_cents IS DISTINCT FROM (p.service_amount_cents + p.customer_fee_cents)
       OR p.provider_net_cents IS DISTINCT FROM (p.service_amount_cents - p.provider_fee_cents)
       OR p.provider_fee_cents IS DISTINCT FROM ((p.service_amount_cents * v_percent + 50) / 100) THEN
        RETURN jsonb_build_object('ok', false, 'code', 'LEDGER_MISMATCH');
    END IF;
    v_gross := (p.service_amount_cents * v_pct + 50) / 100;
    v_comm := (v_gross * v_percent + 50) / 100;
    v_transfer := v_gross - v_comm;
    v_refund := p.service_amount_cents - v_gross;
    v_fee_reversed := p.provider_fee_cents - v_comm;
    v_net_reversed := p.provider_net_cents - v_transfer;
    IF v_transfer <= 0 OR v_refund <= 0
       OR p.amount_refunded_cents IS DISTINCT FROM v_refund
       OR p_refund_cents IS DISTINCT FROM v_refund
       OR p_transfer_cents IS DISTINCT FROM v_transfer
       OR p_fee_reversed IS DISTINCT FROM v_fee_reversed
       OR p_net_reversed IS DISTINCT FROM v_net_reversed THEN
        RETURN jsonb_build_object('ok', false, 'code', 'AMOUNT_MISMATCH');
    END IF;
    IF COALESCE(p.provider_fee_reversed_cents, 0) NOT IN (0, v_fee_reversed)
       OR COALESCE(p.provider_net_reversed_cents, 0) NOT IN (0, v_net_reversed) THEN
        RETURN jsonb_build_object('ok', false, 'code', 'LEDGER_CONFLICT');
    END IF;
    IF m.status = 'RELEASED'
       AND p.stripe_transfer_id = p_transfer_id
       AND p.transfer_status = 'TRANSFERRED'
       AND p.provider_fee_reversed_cents IS NOT DISTINCT FROM v_fee_reversed
       AND p.provider_net_reversed_cents IS NOT DISTINCT FROM v_net_reversed THEN
        RETURN jsonb_build_object('ok', true, 'idempotent', true);
    END IF;
    IF m.status NOT IN ('FUNDED', 'IN_PROGRESS', 'COMPLETED', 'RELEASED') THEN
        RETURN jsonb_build_object('ok', false, 'code', 'MILESTONE_NOT_RELEASED');
    END IF;

    -- Les deux écritures sont dans le même bloc : si la clôture du jalon est refusée,
    -- les contrepassations de cette tentative sont annulées avec elle.
    BEGIN
        UPDATE public.payments
           SET provider_fee_reversed_cents = v_fee_reversed,
               provider_net_reversed_cents = v_net_reversed,
               service_refunded_cents = v_refund,
               customer_fee_refunded_cents = 0,
               stripe_transfer_id = p_transfer_id,
               transfer_status = 'TRANSFERRED',
               released_at = COALESCE(released_at, now())
         WHERE id = p.id
           AND payment_status = 'PARTIALLY_REFUNDED'
           AND stripe_refund_id = p.stripe_refund_id
           AND amount_refunded_cents = v_refund
           AND (stripe_transfer_id IS NULL OR stripe_transfer_id = p_transfer_id);
        IF NOT FOUND THEN
            RAISE EXCEPTION 'TRANSFER_NOT_RECORDED' USING ERRCODE = 'P0001';
        END IF;

        UPDATE public.milestones
           SET status = 'RELEASED',
               updated_at = now()
         WHERE id = m.id
           AND status IN ('FUNDED', 'IN_PROGRESS', 'COMPLETED', 'RELEASED')
           AND cancellation_status = 'ACCEPTED';
        IF NOT FOUND THEN
            RAISE EXCEPTION 'MILESTONE_NOT_RELEASED' USING ERRCODE = 'P0001';
        END IF;
    EXCEPTION
        WHEN OTHERS THEN
            RETURN jsonb_build_object('ok', false, 'code', CASE
                WHEN SQLERRM LIKE '%TRANSFER_NOT_RECORDED%' THEN 'TRANSFER_NOT_RECORDED'
                ELSE 'MILESTONE_NOT_RELEASED'
            END);
    END;
    RETURN jsonb_build_object('ok', true, 'idempotent', false);
END;
$function$;

REVOKE ALL ON FUNCTION public.lyann_amicable_partial_finalize(uuid, uuid, text, text, bigint, bigint, bigint, bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lyann_amicable_partial_finalize(uuid, uuid, text, text, bigint, bigint, bigint, bigint) TO service_role;

DO $$
BEGIN
    IF to_regprocedure('public.lyann_payment_amicable_partial_settled(uuid)') IS NULL THEN
        RAISE EXCEPTION '129: helper manquant';
    END IF;
    IF to_regprocedure('public.lyann_amicable_partial_finalize(uuid,uuid,text,text,bigint,bigint,bigint,bigint)') IS NULL THEN
        RAISE EXCEPTION '129: finalisation manquante';
    END IF;
    IF position('settlement_status = ''DONE''' IN pg_get_functiondef('public.lyann_request_money_settled(uuid)'::regprocedure)) = 0
       OR position('lyann_payment_amicable_partial_settled' IN pg_get_functiondef('public.lyann_request_money_settled(uuid)'::regprocedure)) = 0 THEN
        RAISE EXCEPTION '129: le garde-fou ne contient plus les deux branches';
    END IF;
    IF has_function_privilege('anon', 'public.lyann_amicable_partial_finalize(uuid,uuid,text,text,bigint,bigint,bigint,bigint)', 'EXECUTE')
       OR has_function_privilege('authenticated', 'public.lyann_amicable_partial_finalize(uuid,uuid,text,text,bigint,bigint,bigint,bigint)', 'EXECUTE')
       OR has_function_privilege('anon', 'public.lyann_payment_amicable_partial_settled(uuid)', 'EXECUTE') THEN
        RAISE EXCEPTION '129: fonction réservée au serveur';
    END IF;
END $$;

COMMIT;
