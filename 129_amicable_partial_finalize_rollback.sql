-- Annule 129 : retrouve le garde-fou de la migration 105 et retire les deux fonctions amiables.
-- Ne modifie aucune ligne de paiement.

BEGIN;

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
                AND EXISTS (SELECT 1 FROM public.disputes d
                             WHERE d.payment_id = p.id
                               AND d.settlement_status = 'DONE'
                               AND d.settlement_transfer_id = p.stripe_transfer_id)) AS settled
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

DROP FUNCTION IF EXISTS public.lyann_amicable_partial_finalize(uuid, uuid, text, text, bigint, bigint, bigint, bigint);
DROP FUNCTION IF EXISTS public.lyann_payment_amicable_partial_settled(uuid);

COMMIT;
