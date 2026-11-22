-- 107 : épingle le search_path des quatre fonctions SECURITY DEFINER qui n'en avaient pas.
--
-- Fonctions : enforce_simplified_request_safety(), get_public_profile_pro_status(uuid),
--             protect_pro_document_authoritative_fields(), protect_pro_identity_authoritative_fields().
--
-- Pourquoi : une fonction SECURITY DEFINER sans search_path fixe résout ses noms non qualifiés avec le
-- search_path de l'appelant. Les 182 autres fonctions SECURITY DEFINER du schéma public l'épinglent déjà.
--
-- Pourquoi le comportement ne change pas :
--   - ALTER FUNCTION ... SET ne touche ni le corps, ni les droits, ni le propriétaire, ni la volatilité.
--   - Les quatre corps qualifient déjà leurs objets (public.has_admin_permission, auth.uid(),
--     public.professional_identities, public.user_activity_eligibility). Les seuls noms non qualifiés sont des
--     fonctions et opérateurs de pg_catalog, toujours résolus en premier.
--   - La valeur choisie, public + pg_temp en dernier, est celle des 182 autres fonctions.
--
-- Cette migration est destinée à Staging (synchronisation ultérieure) et au chargement de la nouvelle Production.
-- Retour arrière : 107_secdef_search_path_pin_rollback.sql.

BEGIN;

DO $pre$
DECLARE
    v_missing text;
BEGIN
    SELECT string_agg(sig, ', ') INTO v_missing
      FROM unnest(ARRAY[
          'public.enforce_simplified_request_safety()',
          'public.get_public_profile_pro_status(uuid)',
          'public.protect_pro_document_authoritative_fields()',
          'public.protect_pro_identity_authoritative_fields()'
      ]) AS sig
     WHERE to_regprocedure(sig) IS NULL
        OR NOT (SELECT prosecdef FROM pg_proc WHERE oid = to_regprocedure(sig));
    IF v_missing IS NOT NULL THEN
        RAISE EXCEPTION '107 refusée : fonctions absentes ou non SECURITY DEFINER : %', v_missing;
    END IF;
END
$pre$;

ALTER FUNCTION public.enforce_simplified_request_safety() SET search_path = public, pg_temp;
ALTER FUNCTION public.get_public_profile_pro_status(uuid) SET search_path = public, pg_temp;
ALTER FUNCTION public.protect_pro_document_authoritative_fields() SET search_path = public, pg_temp;
ALTER FUNCTION public.protect_pro_identity_authoritative_fields() SET search_path = public, pg_temp;

DO $post$
DECLARE
    v_left text;
BEGIN
    SELECT string_agg(p.oid::regprocedure::text, ', ') INTO v_left
      FROM pg_proc p
     WHERE p.pronamespace = 'public'::regnamespace
       AND p.prosecdef
       AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
       AND (p.proconfig IS NULL OR NOT EXISTS (SELECT 1 FROM unnest(p.proconfig) c WHERE c LIKE 'search_path=%'));
    IF v_left IS NOT NULL THEN
        RAISE EXCEPTION '107 refusée : SECURITY DEFINER sans search_path fixe : %', v_left;
    END IF;
END
$post$;

COMMIT;
