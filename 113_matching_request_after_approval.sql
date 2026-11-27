-- LYANN — 113 Annonce correspondante : notification seulement après approbation publique.
-- Destinataires : comptes réels, préférence matching_requests, même territoire quand les deux sont connus,
-- compétence correspondante, hors auteur, hors support, hors annonce privée ou ciblée.
-- Doublon : la transition vers « approved » ne notifie qu'une fois ; l'index unique
-- (user_id, type, entity_id) absorbe une course. Aucune notification existante n'est supprimée.

BEGIN;

DO $guard$
DECLARE
    v_actual text;
BEGIN
    IF to_regprocedure('public.lyann_notify_matching_request()') IS NULL THEN
        RAISE EXCEPTION '113 refusée : public.lyann_notify_matching_request() est absente.';
    END IF;
    IF pg_get_functiondef('public.lyann_notify_matching_request()'::regprocedure) LIKE '%lyann-113 approved-open-public%' THEN
        RETURN;
    END IF;
    v_actual := md5(pg_get_functiondef('public.lyann_notify_matching_request()'::regprocedure));
    IF v_actual IS DISTINCT FROM 'cb8bf16db20886d7b8c75a2353b4b8af' THEN
        RAISE EXCEPTION '113 refusée : lyann_notify_matching_request() n''est pas dans l''état attendu (empreinte %). Rebaser la migration.', v_actual;
    END IF;
END
$guard$;

CREATE OR REPLACE FUNCTION public.lyann_notify_matching_request()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
-- lyann-113 approved-open-public
DECLARE
    v_haystack text;
    v_tax text := '';
    v_status text;
    rec record;
    v_notified int := 0;
BEGIN
    IF COALESCE(NEW.public_moderation_status, '') IS DISTINCT FROM 'approved' THEN
        RETURN NEW;
    END IF;
    IF TG_OP = 'UPDATE' AND OLD.public_moderation_status IS NOT DISTINCT FROM 'approved' THEN
        RETURN NEW;
    END IF;

    v_status := upper(COALESCE(NEW.status, 'OPEN'));
    IF v_status IS DISTINCT FROM 'OPEN' THEN
        RETURN NEW;
    END IF;
    IF upper(COALESCE(NEW.visibility, 'PUBLIC')) IS DISTINCT FROM 'PUBLIC' THEN
        RETURN NEW;
    END IF;

    v_haystack := lower(unaccent(concat_ws(' ',
        NEW.title,
        NEW.category,
        left(COALESCE(NEW.description, ''), 400)
    )));

    IF NEW.taxonomy_id IS NOT NULL THEN
        SELECT lower(unaccent(concat_ws(' ', t.universe, t.category, t.subcategory, array_to_string(t.synonyms, ' '))))
        INTO v_tax
        FROM public.lyann_taxonomy t
        WHERE t.id = NEW.taxonomy_id;
        v_haystack := v_haystack || ' ' || COALESCE(v_tax, '');
    END IF;

    IF length(btrim(v_haystack)) < 3 THEN
        RETURN NEW;
    END IF;

    FOR rec IN
        SELECT DISTINCT s.owner_id, COALESCE(s.title, s.category) AS skill_title
        FROM public.services s
        JOIN public.profiles p ON p.id = s.owner_id
        WHERE s.owner_id IS DISTINCT FROM NEW.requester_id
          AND s.owner_id IS DISTINCT FROM public.lyann_support_user_id()
          AND COALESCE(p.account_type, 'real') = 'real'
          AND (NEW.target_user_id IS NULL OR s.owner_id = NEW.target_user_id)
          AND (
              NULLIF(lower(btrim(COALESCE(NEW.territory, ''))), '') IS NULL
              OR NULLIF(lower(btrim(COALESCE(p.territory, ''))), '') IS NULL
              OR lower(btrim(p.territory)) = lower(btrim(NEW.territory))
          )
          AND COALESCE(s.is_active, s.active, true)
          AND length(COALESCE(s.title, '')) >= 3
          AND (
              v_haystack LIKE '%' || lower(unaccent(s.title)) || '%'
              OR lower(unaccent(s.title)) LIKE '%' || split_part(v_haystack, ' ', 1) || '%'
              OR similarity(lower(unaccent(s.title)), v_haystack) > 0.18
              OR (
                  COALESCE(s.category, '') <> ''
                  AND v_haystack LIKE '%' || lower(unaccent(s.category)) || '%'
              )
          )
        LIMIT 80
    LOOP
        IF v_notified >= 40 THEN
            EXIT;
        END IF;
        IF public.lyann_pref_enabled(rec.owner_id, 'matching_requests') THEN
            BEGIN
                PERFORM public.lyann_insert_notification(
                    rec.owner_id,
                    'OPPORTUNITY',
                    'Un besoin correspond à vos compétences',
                    COALESCE(NULLIF(NEW.title, ''), 'Nouveau besoin') ||
                        CASE WHEN rec.skill_title IS NOT NULL THEN ' — proche de « ' || rec.skill_title || ' »' ELSE '' END,
                    'request',
                    NEW.id::text
                );
                v_notified := v_notified + 1;
            EXCEPTION WHEN unique_violation THEN
                NULL;
            END;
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
    AFTER INSERT OR UPDATE OF public_moderation_status ON public.requests
    FOR EACH ROW
    EXECUTE FUNCTION public.lyann_notify_matching_request();

COMMIT;
