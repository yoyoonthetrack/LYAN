-- LYANN Migration 101 — let a request complete once every secured payment has been delivered.
-- Status: PROPOSED, not applied. Staging only (tdktfbtqceldlaeqjtow). Never applied to Production.
--
-- Defect (audit E2E, Staging): releasing the LAST milestone of a deal creates the Stripe transfer
-- but the milestone stays COMPLETED, the request stays IN_PROGRESS and the mission stays AGREED.
-- Cause: trigger trg_request_completed_on_release sets requests.status = 'COMPLETED' when the last
-- milestone becomes RELEASED, and trg_lyann_block_request_close_when_paid (migration 88) refuses
-- that change because lyann_request_has_engaged_money() also counts RELEASED milestones and
-- SUCCEEDED payments. The whole milestone UPDATE is rolled back with the error 22000.
--
-- Fix: the guard keeps refusing CLOSED / CANCELLED / CANCELED and DELETE exactly as before.
-- COMPLETED is accepted only when lyann_request_money_settled() is true, i.e. for the accepted quote(s):
--   1. every milestone is RELEASED or CANCELLED (nothing PENDING, FUNDED, IN_PROGRESS, COMPLETED, DISPUTED);
--   2. at least one milestone is RELEASED and delivered, so a fully cancelled deal is never "completed";
--   3. every RELEASED milestone has a payment SUCCEEDED + TRANSFERRED with a Stripe transfer id written
--      by the server, and no other money-holding payment row (REQUIRES_ACTION, PROCESSING, DISPUTED,
--      PARTIALLY_REFUNDED, a transfer pending / processing / failed / being reversed);
--   4. every CANCELLED milestone holds no money (its payment is REFUNDED, never paid, failed or cancelled);
--   5. no money-holding payment exists on any other milestone of the request.
-- COMPLETED is also refused outright when the accepted quote has a CANCELLED milestone and no RELEASED
-- one (a cancelled mission is not a finished service), whatever the money state.
-- Not decided here (to arbitrate): one RELEASED + one CANCELLED milestone stays COMPLETED, which is the
-- rule already applied by trg_request_completed_on_release and quoteFullyReleased().
-- No financial rule changes: funds that are held, disputed or in transit still forbid any closing.
-- Rollback: 101_request_completion_after_final_release_rollback.sql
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

-- A cancelled deal is never "completed": the accepted quote has a CANCELLED milestone and nothing delivered.
CREATE OR REPLACE FUNCTION public.lyann_request_cancelled_without_delivery(p_request_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
    SELECT EXISTS (
               SELECT 1
                 FROM public.quotes q
                 JOIN public.milestones m ON m.quote_id = q.id
                WHERE q.request_id = p_request_id
                  AND q.status = 'ACCEPTED'
                  AND m.status = 'CANCELLED'
           )
       AND NOT EXISTS (
               SELECT 1
                 FROM public.quotes q
                 JOIN public.milestones m ON m.quote_id = q.id
                WHERE q.request_id = p_request_id
                  AND q.status = 'ACCEPTED'
                  AND m.status = 'RELEASED'
           );
$function$;

REVOKE ALL ON FUNCTION public.lyann_request_cancelled_without_delivery(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lyann_request_cancelled_without_delivery(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.lyann_block_request_close_when_paid()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF public.lyann_request_has_engaged_money(OLD.id) THEN
            RAISE EXCEPTION 'Cette annonce a un paiement sécurisé. Ouvrez le dossier pour annuler et récupérer les fonds.'
                USING ERRCODE = '22000';
        END IF;
        RETURN OLD;
    END IF;

    IF NEW.status IS DISTINCT FROM OLD.status
       AND NEW.status = 'COMPLETED'
       AND public.lyann_request_cancelled_without_delivery(NEW.id) THEN
        RAISE EXCEPTION 'Cette annonce correspond à une mission annulée : elle ne peut pas être marquée comme terminée.'
            USING ERRCODE = '22000';
    END IF;

    IF NEW.status IS DISTINCT FROM OLD.status
       AND NEW.status IN ('CLOSED', 'COMPLETED', 'CANCELLED', 'CANCELED')
       AND public.lyann_request_has_engaged_money(NEW.id) THEN
        IF NEW.status = 'COMPLETED' AND public.lyann_request_money_settled(NEW.id) THEN
            RETURN NEW;
        END IF;
        RAISE EXCEPTION 'Cette annonce a un paiement sécurisé. Ouvrez le dossier pour annuler et récupérer les fonds.'
            USING ERRCODE = '22000';
    END IF;

    RETURN NEW;
END;
$function$;

DO $$
BEGIN
    IF to_regprocedure('public.lyann_request_money_settled(uuid)') IS NULL THEN
        RAISE EXCEPTION 'Migration 101: lyann_request_money_settled missing';
    END IF;
    IF position('lyann_request_money_settled' IN pg_get_functiondef('public.lyann_block_request_close_when_paid()'::regprocedure)) = 0 THEN
        RAISE EXCEPTION 'Migration 101: guard not updated';
    END IF;
    IF to_regprocedure('public.lyann_request_cancelled_without_delivery(uuid)') IS NULL THEN
        RAISE EXCEPTION 'Migration 101: lyann_request_cancelled_without_delivery missing';
    END IF;
    IF has_function_privilege('anon', 'public.lyann_request_money_settled(uuid)', 'EXECUTE')
       OR has_function_privilege('anon', 'public.lyann_request_cancelled_without_delivery(uuid)', 'EXECUTE') THEN
        RAISE EXCEPTION 'Migration 101: anon must not execute the settlement helpers';
    END IF;
END $$;

COMMIT;
