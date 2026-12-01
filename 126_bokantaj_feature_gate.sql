-- 126 — Bokantaj closed in this version of LYANN, on the database side as well.
-- Nothing is deleted: posts, comments, likes, reports and old notifications stay as they are.
-- While public.lyann_feature_flags says 'bokantaj' = false:
--   * no new post, and no comment or like on a post, can be written, whoever writes it;
--   * members cannot edit posts or post comments (moderation by the service role keeps working);
--   * likes and comments on LYANN requests, which share these tables, are not affected;
--   * no Bokantaj notification is created, so none is pushed either.
-- Reopening: UPDATE public.lyann_feature_flags SET enabled = true WHERE key = 'bokantaj';
-- together with lyann-features.js and LYANN_BOKANTAJ_ENABLED on the API.
BEGIN;

CREATE TABLE IF NOT EXISTS public.lyann_feature_flags (
    key text PRIMARY KEY,
    enabled boolean NOT NULL DEFAULT false,
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.lyann_feature_flags ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.lyann_feature_flags FROM PUBLIC, anon, authenticated;
INSERT INTO public.lyann_feature_flags (key, enabled) VALUES ('bokantaj', false)
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.lyann_feature_enabled(p_key text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT COALESCE((SELECT f.enabled FROM public.lyann_feature_flags f WHERE f.key = p_key), false);
$$;
REVOKE ALL ON FUNCTION public.lyann_feature_enabled(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lyann_feature_enabled(text) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.lyann_bokantaj_write_gate()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF public.lyann_feature_enabled('bokantaj') THEN
        RETURN NEW;
    END IF;
    IF TG_OP = 'UPDATE' AND public.lyann_is_service_role() THEN
        RETURN NEW;
    END IF;
    -- Likes and comments on a LYANN request share these tables: only Bokantaj posts are closed.
    IF TG_TABLE_NAME <> 'bokantaj_posts' THEN
        IF NEW.post_id IS NULL THEN
            RETURN NEW;
        END IF;
    END IF;
    RAISE EXCEPTION 'Bokantaj n’est pas disponible dans cette version de LYANN.'
        USING ERRCODE = 'P0001', HINT = 'BOKANTAJ_DISABLED';
END;
$$;
REVOKE ALL ON FUNCTION public.lyann_bokantaj_write_gate() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_lyann_bokantaj_gate_posts ON public.bokantaj_posts;
CREATE TRIGGER trg_lyann_bokantaj_gate_posts
    BEFORE INSERT OR UPDATE ON public.bokantaj_posts
    FOR EACH ROW EXECUTE FUNCTION public.lyann_bokantaj_write_gate();

DROP TRIGGER IF EXISTS trg_lyann_bokantaj_gate_comments ON public.bokantaj_comments;
CREATE TRIGGER trg_lyann_bokantaj_gate_comments
    BEFORE INSERT OR UPDATE ON public.bokantaj_comments
    FOR EACH ROW EXECUTE FUNCTION public.lyann_bokantaj_write_gate();

DROP TRIGGER IF EXISTS trg_lyann_bokantaj_gate_likes ON public.bokantaj_likes;
CREATE TRIGGER trg_lyann_bokantaj_gate_likes
    BEFORE INSERT ON public.bokantaj_likes
    FOR EACH ROW EXECUTE FUNCTION public.lyann_bokantaj_write_gate();

-- A Bokantaj notification is dropped before it exists: nothing to show, count or push.
CREATE OR REPLACE FUNCTION public.lyann_bokantaj_notification_gate()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF NEW.type LIKE 'BOKANTAJ%' AND NOT public.lyann_feature_enabled('bokantaj') THEN
        RETURN NULL;
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.lyann_bokantaj_notification_gate() FROM PUBLIC;

DROP TRIGGER IF EXISTS trg_lyann_bokantaj_notification_gate ON public.notifications;
CREATE TRIGGER trg_lyann_bokantaj_notification_gate
    BEFORE INSERT ON public.notifications
    FOR EACH ROW EXECUTE FUNCTION public.lyann_bokantaj_notification_gate();

COMMIT;
