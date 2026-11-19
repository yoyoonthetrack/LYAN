-- Rollback of migration 101: restore the migration 88 version of the guard and drop the helper.
-- Staging only (tdktfbtqceldlaeqjtow).
BEGIN;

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
        RAISE EXCEPTION 'Cette annonce a un paiement sécurisé. Ouvrez le dossier pour annuler et récupérer les fonds.'
            USING ERRCODE = '22000';
    END IF;

    RETURN NEW;
END;
$function$;

DROP FUNCTION IF EXISTS public.lyann_request_money_settled(uuid);
DROP FUNCTION IF EXISTS public.lyann_request_cancelled_without_delivery(uuid);

COMMIT;
