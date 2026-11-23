-- 108 : retrait par un administrateur d'une annonce déjà approuvée.
--
-- Numérotation : 101 à 107 existent déjà (101_request_completion_after_final_release … 107_secdef_search_path_pin). La nouvelle
-- Production a été chargée d'un bloc depuis production-schema-load.sql (Staging + 107) : elle ne tient aucun historique de
-- migrations (list_migrations est vide). 108 est donc le premier numéro libre, et la garde ci-dessous protège l'ordre.
--
-- STATUT : PRÉPARÉE, NON APPLIQUÉE. À exécuter sur la base hébergée uniquement après autorisation explicite.
--
-- Constat : `enforce_request_moderation()` annule, pour le rôle service, tout passage de `approved` à `rejected`
-- quand le texte ne change pas. Cette garde protège une annonce visible contre un travailleur automatique, mais elle
-- empêchait aussi un administrateur de retirer une annonce déjà publiée (la décision était annulée sans erreur).
--
-- Principe : la garde reste entière. Un retrait n'est possible que par la fonction `admin_withdraw_request`, réservée
-- au rôle service, qui lève un drapeau limité à la transaction. Le drapeau seul ne suffit pas : la branche du déclencheur
-- qui le lit n'est atteinte que si `lyann_is_service_role()` est vrai.
--
-- Rien d'autre ne change : les branches d'insertion et de modification par un utilisateur sont identiques à l'existant.

-- Garde d'ordre : cette migration remplace enforce_request_moderation(). Elle s'arrête sans rien changer si la fonction n'est pas
-- exactement celle du chargement de schéma 107 (une migration ultérieure l'aurait modifiée : il faudrait alors rebaser 108 dessus).
DO $guard$
DECLARE
    v_expected constant text := '02f1cd7fb3a5cc605511ed4b9ea4d518';
    v_actual text;
BEGIN
    IF to_regprocedure('public.enforce_request_moderation()') IS NULL THEN
        RAISE EXCEPTION '108 refusée : public.enforce_request_moderation() est absente.';
    END IF;
    SELECT md5(pg_get_functiondef('public.enforce_request_moderation()'::regprocedure)) INTO v_actual;
    IF v_actual IS DISTINCT FROM v_expected THEN
        RAISE EXCEPTION '108 refusée : enforce_request_moderation() n''est pas dans l''état attendu (empreinte %). Rebaser la migration.', v_actual;
    END IF;
    IF to_regprocedure('public.admin_withdraw_request(uuid)') IS NOT NULL THEN
        RAISE EXCEPTION '108 refusée : admin_withdraw_request(uuid) existe déjà.';
    END IF;
END
$guard$;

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
           AND NEW.description IS NOT DISTINCT FROM OLD.description
           AND coalesce(current_setting('lyann.admin_request_withdrawal', true), '') <> 'on' THEN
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

CREATE OR REPLACE FUNCTION public.admin_withdraw_request(p_request_id uuid)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
    v_status text;
BEGIN
    IF NOT public.lyann_is_service_role() THEN
        RAISE EXCEPTION 'Retrait réservé au service.' USING ERRCODE = '42501';
    END IF;

    SELECT public_moderation_status INTO v_status FROM public.requests WHERE id = p_request_id FOR UPDATE;
    IF NOT FOUND THEN
        RETURN 'not_found';
    END IF;
    IF v_status IS DISTINCT FROM 'approved' THEN
        RETURN coalesce(v_status, 'pending');
    END IF;

    PERFORM set_config('lyann.admin_request_withdrawal', 'on', true);
    UPDATE public.requests SET public_moderation_status = 'rejected' WHERE id = p_request_id;
    PERFORM set_config('lyann.admin_request_withdrawal', 'off', true);
    RETURN 'rejected';
END;
$function$;

REVOKE ALL ON FUNCTION public.admin_withdraw_request(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_withdraw_request(uuid) FROM anon, authenticated;
GRANT EXECUTE ON FUNCTION public.admin_withdraw_request(uuid) TO service_role;
