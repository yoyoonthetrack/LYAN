-- Retour arrière de 113 : la notification redevient un déclencheur AFTER INSERT, sans garde d'approbation.
-- Ne supprime aucune notification déjà écrite.

BEGIN;

CREATE OR REPLACE FUNCTION public.lyann_notify_matching_request()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
    v_haystack text;
    v_tax text := '';
    v_status text;
    rec record;
    v_notified int := 0;
BEGIN
    v_status := upper(COALESCE(to_jsonb(NEW)->>'status', 'OPEN'));
    IF v_status IN ('CANCELLED', 'CLOSED', 'COMPLETED', 'DONE') THEN
        RETURN NEW;
    END IF;

    v_haystack := lower(unaccent(concat_ws(' ',
        to_jsonb(NEW)->>'title',
        to_jsonb(NEW)->>'category',
        left(COALESCE(to_jsonb(NEW)->>'description', ''), 400)
    )));

    IF (to_jsonb(NEW)->>'taxonomy_id') IS NOT NULL THEN
        SELECT lower(unaccent(concat_ws(' ', t.universe, t.category, t.subcategory, array_to_string(t.synonyms, ' '))))
        INTO v_tax
        FROM public.lyann_taxonomy t
        WHERE t.id = (to_jsonb(NEW)->>'taxonomy_id')::uuid;
        v_haystack := v_haystack || ' ' || COALESCE(v_tax, '');
    END IF;

    IF length(btrim(v_haystack)) < 3 THEN
        RETURN NEW;
    END IF;

    FOR rec IN
        SELECT DISTINCT s.owner_id, COALESCE(s.title, to_jsonb(s)->>'category') AS skill_title
        FROM public.services s
        WHERE s.owner_id IS DISTINCT FROM NEW.requester_id
          AND s.owner_id IS DISTINCT FROM public.lyann_support_user_id()
          AND COALESCE((to_jsonb(s)->>'is_active')::boolean, (to_jsonb(s)->>'active')::boolean, true)
          AND length(COALESCE(s.title, '')) >= 3
          AND (
              v_haystack LIKE '%' || lower(unaccent(s.title)) || '%'
              OR lower(unaccent(s.title)) LIKE '%' || split_part(v_haystack, ' ', 1) || '%'
              OR similarity(lower(unaccent(s.title)), v_haystack) > 0.18
              OR (
                  COALESCE(to_jsonb(s)->>'category', '') <> ''
                  AND v_haystack LIKE '%' || lower(unaccent(to_jsonb(s)->>'category')) || '%'
              )
          )
        LIMIT 80
    LOOP
        IF v_notified >= 40 THEN
            EXIT;
        END IF;
        IF public.lyann_pref_enabled(rec.owner_id, 'matching_requests') THEN
            PERFORM public.lyann_insert_notification(
                rec.owner_id,
                'OPPORTUNITY',
                'Un besoin correspond à vos compétences',
                COALESCE(NULLIF(to_jsonb(NEW)->>'title', ''), 'Nouveau besoin') ||
                    CASE WHEN rec.skill_title IS NOT NULL THEN ' — proche de « ' || rec.skill_title || ' »' ELSE '' END,
                'request',
                NEW.id::text
            );
            v_notified := v_notified + 1;
        END IF;
    END LOOP;
    RETURN NEW;
EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'lyann_notify_matching_request: %', SQLERRM;
    RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_lyann_notify_matching_request ON public.requests;
CREATE TRIGGER trg_lyann_notify_matching_request
    AFTER INSERT ON public.requests
    FOR EACH ROW
    EXECUTE FUNCTION public.lyann_notify_matching_request();

COMMIT;
