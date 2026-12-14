-- Staging : restriction des nouveaux avis et mise à niveau des seules notifications d'avis manquantes.
-- Aucune reprise des avis existants. Conserver les producteurs installés par 130 s'ils existent.
BEGIN;

CREATE POLICY lyann_review_completed_participants ON public.reviews
AS RESTRICTIVE FOR INSERT TO authenticated
WITH CHECK (
    author_id = (SELECT auth.uid()) AND author_id <> target_id
    AND rating BETWEEN 1 AND 5 AND rating IS NOT NULL
    AND EXISTS (
        SELECT 1 FROM public.missions AS m
        WHERE m.id = reviews.mission_id AND m.status = 'COMPLETED'
          AND ((m.requester_id = reviews.author_id AND m.helper_id = reviews.target_id)
            OR (m.helper_id = reviews.author_id AND m.requester_id = reviews.target_id))
    )
);

DO $repair$
BEGIN
    IF to_regprocedure('public.lyann_notify_review_invite()') IS NULL THEN
        EXECUTE $definition$
CREATE FUNCTION public.lyann_notify_review_invite()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_user uuid;
    v_other uuid;
BEGIN
    IF TG_OP <> 'UPDATE'
       OR NEW.status IS NOT DISTINCT FROM OLD.status
       OR NEW.status <> 'COMPLETED' THEN
        RETURN NEW;
    END IF;
    FOREACH v_user IN ARRAY ARRAY[NEW.requester_id, NEW.helper_id]
    LOOP
        IF v_user IS NULL OR v_user = public.lyann_support_user_id() THEN
            CONTINUE;
        END IF;
        IF public.lyann_pref_enabled(v_user, 'missions') IS NOT TRUE THEN
            CONTINUE;
        END IF;
        v_other := CASE WHEN v_user = NEW.requester_id THEN NEW.helper_id ELSE NEW.requester_id END;
        IF v_other IS NULL OR v_other = v_user THEN
            CONTINUE;
        END IF;
        PERFORM public.lyann_insert_notification(
            v_user,
            'REVIEW_REQUEST',
            'Avis à laisser',
            'La mission est terminée. Vous pouvez laisser un avis.',
            'mission',
            v_other::text || ':' || NEW.id::text
        );
    END LOOP;
    RETURN NEW;
EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'lyann_notify_review_invite: %', SQLERRM;
    RETURN NEW;
END;
$$;
        $definition$;
        REVOKE ALL ON FUNCTION public.lyann_notify_review_invite() FROM PUBLIC, anon, authenticated;
    END IF;
    IF NOT EXISTS (SELECT FROM pg_trigger WHERE tgrelid = 'public.missions'::regclass
                   AND tgfoid = 'public.lyann_notify_review_invite()'::regprocedure AND NOT tgisinternal) THEN
        CREATE TRIGGER trg_lyann_notify_review_invite
    AFTER UPDATE OF status ON public.missions
    FOR EACH ROW
    EXECUTE FUNCTION public.lyann_notify_review_invite();
    END IF;
    IF to_regprocedure('public.lyann_notify_review_received()') IS NULL THEN
        EXECUTE $definition$
CREATE FUNCTION public.lyann_notify_review_received()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    IF NEW.target_id IS NULL OR NEW.target_id = NEW.author_id THEN
        RETURN NEW;
    END IF;
    IF NEW.target_id = public.lyann_support_user_id() THEN
        RETURN NEW;
    END IF;
    IF public.lyann_pref_enabled(NEW.target_id, 'news') IS NOT TRUE THEN
        RETURN NEW;
    END IF;
    PERFORM public.lyann_insert_notification(
        NEW.target_id,
        'REVIEW_RECEIVED',
        'Nouvel avis',
        'Vous avez reçu un avis.',
        'review',
        NEW.author_id::text || COALESCE(':' || NEW.mission_id::text, '')
    );
    RETURN NEW;
EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'lyann_notify_review_received: %', SQLERRM;
    RETURN NEW;
END;
$$;
        $definition$;
        REVOKE ALL ON FUNCTION public.lyann_notify_review_received() FROM PUBLIC, anon, authenticated;
    END IF;
    IF NOT EXISTS (SELECT FROM pg_trigger WHERE tgrelid = 'public.reviews'::regclass
                   AND tgfoid = 'public.lyann_notify_review_received()'::regprocedure AND NOT tgisinternal) THEN
        CREATE TRIGGER trg_lyann_notify_review_received
    AFTER INSERT ON public.reviews
    FOR EACH ROW
    EXECUTE FUNCTION public.lyann_notify_review_received();
    END IF;
END
$repair$;
COMMIT;
