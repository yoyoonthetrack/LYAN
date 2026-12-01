-- Rollback 126 — removes the Bokantaj gate. No Bokantaj data was touched by 126.
BEGIN;
DROP TRIGGER IF EXISTS trg_lyann_bokantaj_notification_gate ON public.notifications;
DROP TRIGGER IF EXISTS trg_lyann_bokantaj_gate_likes ON public.bokantaj_likes;
DROP TRIGGER IF EXISTS trg_lyann_bokantaj_gate_comments ON public.bokantaj_comments;
DROP TRIGGER IF EXISTS trg_lyann_bokantaj_gate_posts ON public.bokantaj_posts;
DROP FUNCTION IF EXISTS public.lyann_bokantaj_notification_gate();
DROP FUNCTION IF EXISTS public.lyann_bokantaj_write_gate();
DROP FUNCTION IF EXISTS public.lyann_feature_enabled(text);
DROP TABLE IF EXISTS public.lyann_feature_flags;
COMMIT;
