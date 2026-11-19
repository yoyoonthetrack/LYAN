-- LYANN Migration 101 — let a request complete once every secured payment has been released.
-- Status: PROPOSED, not applied. Staging only (tdktfbtqceldlaeqjtow). Never applied to Production.
--
-- Defect (audit E2E, Staging): releasing the LAST milestone of a deal creates the Stripe transfer
-- but the milestone stays COMPLETED, the request stays IN_PROGRESS and the mission stays AGREED.
-- Cause: trigger trg_request_completed_on_release sets requests.status = 'COMPLETED' when the last
-- milestone becomes RELEASED, and trg_lyann_block_request_close_when_paid (migration 88) refuses
-- that change because lyann_request_has_engaged_money() also counts RELEASED milestones and
-- SUCCEEDED payments. The whole milestone UPDATE is rolled back with the error 22000.
--
-- Fix: the guard keeps refusing CLOSED / CANCELLED / CANCELED and DELETE as before. It now lets
-- COMPLETED through only when the accepted quote has at least one RELEASED milestone and nothing
-- left in flight (no milestone other than RELEASED / CANCELLED, no payment REQUIRES_ACTION,
-- PROCESSING, DISPUTED or PARTIALLY_REFUNDED).
-- No financial rule changes: money still cannot be closed over while funds are held or disputed.
-- Rollback: 101_request_completion_after_final_release_rollback.sql
BEGIN;

CREATE OR REPLACE FUNCTION public.lyann_request_money_settled(p_request_id uuid)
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
                  AND m.status = 'RELEASED'
           )
       AND NOT EXISTS (
               SELECT 1
                 FROM public.quotes q
                 JOIN public.milestones m ON m.quote_id = q.id
                 LEFT JOIN public.payments p ON p.milestone_id = m.id
                WHERE q.request_id = p_request_id
                  AND q.status = 'ACCEPTED'
                  AND (
                      m.status NOT IN ('RELEASED', 'CANCELLED')
                      OR p.payment_status IN ('REQUIRES_ACTION', 'PROCESSING', 'DISPUTED', 'PARTIALLY_REFUNDED')
                  )
           );
$function$;

REVOKE ALL ON FUNCTION public.lyann_request_money_settled(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lyann_request_money_settled(uuid) TO authenticated, service_role;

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
    IF has_function_privilege('anon', 'public.lyann_request_money_settled(uuid)', 'EXECUTE') THEN
        RAISE EXCEPTION 'Migration 101: anon must not execute lyann_request_money_settled';
    END IF;
END $$;

COMMIT;
