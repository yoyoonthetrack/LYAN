-- Retour arrière de 101 : retire la fonction de retrait et rétablit la garde d'origine du déclencheur.
-- STATUT : PRÉPARÉ, NON APPLIQUÉ.

DROP FUNCTION IF EXISTS public.admin_withdraw_request(uuid);

CREATE OR REPLACE FUNCTION public.enforce_request_moderation()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
    v_decision text;
    v_text text;
BEGIN
    IF TG_OP = 'INSERT' AND NOT public.lyann_is_service_role() AND NOT public.lyann_public_intake_open() THEN
        RAISE EXCEPTION 'Les nouvelles publications sont temporairement suspendues.' USING ERRCODE = 'P0001';
    END IF;
    IF TG_OP = 'UPDATE' AND public.lyann_is_service_role() THEN
        IF NEW.public_moderation_status = 'rejected' AND OLD.public_moderation_status = 'approved'
           AND NEW.title IS NOT DISTINCT FROM OLD.title
           AND NEW.description IS NOT DISTINCT FROM OLD.description THEN
            NEW.title := OLD.title;
            NEW.description := OLD.description;
            NEW.public_moderation_status := 'approved';
        ELSIF NEW.public_moderation_status = 'approved'
           AND NEW.title IS NOT DISTINCT FROM OLD.title
           AND NEW.description IS NOT DISTINCT FROM OLD.description
           AND (OLD.title_pending IS NOT NULL OR OLD.description_pending IS NOT NULL) THEN
            NEW.title := coalesce(OLD.title_pending, OLD.title);
            NEW.description := coalesce(OLD.description_pending, OLD.description);
        END IF;
        NEW.title_pending := NULL;
        NEW.description_pending := NULL;
        RETURN NEW;
    END IF;

    v_text := btrim(coalesce(NEW.title, '') || ' ' || coalesce(NEW.description, ''));
    v_decision := public.lyann_moderate_public_text(v_text, '[]'::jsonb);
    IF v_decision = 'rejected' THEN
        RAISE EXCEPTION 'Ce contenu ne peut pas être publié.' USING ERRCODE = 'P0001';
    END IF;
    IF TG_OP = 'UPDATE' AND v_decision = 'pending' AND OLD.public_moderation_status = 'approved' THEN
        INSERT INTO public.content_moderation_queue (subject_type, subject_id, payload)
        VALUES ('request', OLD.id, jsonb_build_object('title', NEW.title, 'description', NEW.description));
        NEW.title := OLD.title;
        NEW.description := OLD.description;
        NEW.title_pending := NULL;
        NEW.description_pending := NULL;
        NEW.public_moderation_status := 'approved';
        RETURN NEW;
    END IF;
    NEW.title_pending := NULL;
    NEW.description_pending := NULL;
    NEW.public_moderation_status := CASE WHEN v_decision = 'approved' THEN 'approved' ELSE 'pending' END;
    RETURN NEW;
END;
$function$;
