-- Rollback of migration 105: remove the dispute settlement functions, table and columns, restore the migration 101 helper.
-- Staging only (tdktfbtqceldlaeqjtow). Refuses to run while a settlement exists (data would be lost).
BEGIN;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.disputes WHERE settlement_status IS NOT NULL) THEN
        RAISE EXCEPTION 'Rollback 105 refused: dispute settlements exist. Archive them first.';
    END IF;
END
$$;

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
        SELECT p.milestone_id, p.payment_status, p.transfer_status, p.stripe_transfer_id
          FROM public.payments p
          JOIN public.milestones m ON m.id = p.milestone_id
          JOIN public.quotes q ON q.id = m.quote_id
         WHERE q.request_id = p_request_id
           AND p.payment_status IN ('SUCCEEDED', 'REQUIRES_ACTION', 'PROCESSING', 'DISPUTED', 'PARTIALLY_REFUNDED')
    ),
    delivered AS (
        SELECT h.milestone_id
          FROM held h
         WHERE h.payment_status = 'SUCCEEDED'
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
                          AND NOT (h.payment_status = 'SUCCEEDED'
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

REVOKE ALL ON FUNCTION public.lyann_request_money_settled(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lyann_request_money_settled(uuid) TO authenticated, service_role;

DROP FUNCTION IF EXISTS public.lyann_dispute_settlement_record_transfer(uuid, uuid, text, bigint);
DROP FUNCTION IF EXISTS public.lyann_dispute_settlement_review(uuid, uuid, text);
DROP FUNCTION IF EXISTS public.lyann_dispute_settlement_bump_attempt(uuid, uuid);
DROP FUNCTION IF EXISTS public.lyann_dispute_settlement_record_refund(uuid, uuid, text, bigint);
DROP FUNCTION IF EXISTS public.lyann_dispute_settlement_unreserve_refund(uuid, uuid);
DROP FUNCTION IF EXISTS public.lyann_dispute_settlement_reserve_refund(uuid, uuid);
DROP FUNCTION IF EXISTS public.lyann_dispute_settlement_claim_ok(uuid, uuid);
DROP FUNCTION IF EXISTS public.lyann_dispute_settlement_release(uuid, uuid, text);
DROP FUNCTION IF EXISTS public.lyann_dispute_settlement_claim(uuid, uuid, integer);
DROP FUNCTION IF EXISTS public.lyann_dispute_settlement_decide(uuid, uuid, integer, text, jsonb);
DROP FUNCTION IF EXISTS public.lyann_dispute_settlement_log(uuid, uuid, text, jsonb);
DROP TABLE IF EXISTS public.dispute_settlement_runtime;
DROP INDEX IF EXISTS public.uq_disputes_one_settlement_per_payment;
ALTER TABLE public.disputes DROP CONSTRAINT IF EXISTS chk_disputes_settlement;
ALTER TABLE public.disputes
    DROP COLUMN IF EXISTS settlement_executed_at,
    DROP COLUMN IF EXISTS settlement_transfer_id,
    DROP COLUMN IF EXISTS settlement_refund_id,
    DROP COLUMN IF EXISTS settlement_decided_at,
    DROP COLUMN IF EXISTS settlement_decided_by,
    DROP COLUMN IF EXISTS settlement_status,
    DROP COLUMN IF EXISTS settlement_retained_cents,
    DROP COLUMN IF EXISTS settlement_release_cents,
    DROP COLUMN IF EXISTS settlement_refund_cents,
    DROP COLUMN IF EXISTS settlement_total_cents,
    DROP COLUMN IF EXISTS provider_share_pct;

COMMIT;
