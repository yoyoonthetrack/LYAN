-- Retour arrière de la fenêtre QA : restaure la fonction OWNER-only d'origine (même nom, même signature, mêmes droits),
-- ferme et vide la liste QA. Le crochet Auth ne change pas. Les comptes QA déjà créés ne sont pas supprimés ici
-- (voir scripts/qa/cleanup-qa-perimeter.sql pour le nettoyage contrôlé).
UPDATE public.lyann_runtime_config SET value = 'off', updated_at = now() WHERE key = 'qa_signup_enabled';

CREATE OR REPLACE FUNCTION public.hook_before_user_created_owner_only(event jsonb)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
    v_email    text := lower(btrim(coalesce(event #>> '{user,email}', '')));
    v_provider text := coalesce(event #>> '{user,app_metadata,provider}', '');
    v_allowed  text := lower(btrim(coalesce((SELECT value FROM public.lyann_runtime_config WHERE key = 'owner_signup_email'), '')));
BEGIN
    IF v_allowed ~ '^[^@[:space:]]+@gmail\.com$' AND v_provider = 'google' AND v_email = v_allowed THEN
        RETURN '{}'::jsonb;
    END IF;
    -- Trace de diagnostic dans les journaux Postgres, sans adresse : le message renvoyé au client reste uniforme.
    RAISE LOG 'owner_signup_gate: refus provider=% adresse_identique=% adresse_configuree=%',
        left(v_provider, 24), (v_email <> '' AND v_email = v_allowed), (v_allowed <> '');
    RETURN jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message', 'Les inscriptions ne sont pas ouvertes.'));
END
$fn$;

REVOKE ALL ON FUNCTION public.hook_before_user_created_owner_only(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hook_before_user_created_owner_only(jsonb) TO supabase_auth_admin;

DROP TABLE IF EXISTS public.lyann_qa_signup_allowlist;
DROP FUNCTION IF EXISTS public.lyann_qa_allowlist_guard();
DELETE FROM public.lyann_runtime_config WHERE key = 'qa_signup_enabled';
