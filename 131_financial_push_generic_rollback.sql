-- Rollback de 131. Ne supprime aucune livraison déjà écrite.
BEGIN;
DROP TRIGGER IF EXISTS trg_lyann_enqueue_financial_push ON public.notifications;
DROP FUNCTION IF EXISTS public.lyann_enqueue_financial_push();
COMMIT;
