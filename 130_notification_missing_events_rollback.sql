-- Rollback de 130. Ne supprime aucune notification déjà écrite.
BEGIN;
DROP TRIGGER IF EXISTS trg_lyann_notify_quote_declined ON public.quotes;
DROP TRIGGER IF EXISTS trg_lyann_notify_payment_requested ON public.messages;
DROP TRIGGER IF EXISTS trg_lyann_notify_review_invite ON public.missions;
DROP TRIGGER IF EXISTS trg_lyann_notify_review_received ON public.reviews;
DROP TRIGGER IF EXISTS trg_lyann_notify_request_published ON public.requests;
DROP TRIGGER IF EXISTS trg_lyann_notify_mission_transition ON public.missions;
DROP FUNCTION IF EXISTS public.lyann_notify_quote_declined();
DROP FUNCTION IF EXISTS public.lyann_notify_payment_requested();
DROP FUNCTION IF EXISTS public.lyann_notify_review_invite();
DROP FUNCTION IF EXISTS public.lyann_notify_review_received();
DROP FUNCTION IF EXISTS public.lyann_notify_request_published();
DROP FUNCTION IF EXISTS public.lyann_notify_mission_transition();
COMMIT;
