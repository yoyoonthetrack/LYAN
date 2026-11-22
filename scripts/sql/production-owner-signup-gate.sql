-- Verrou d'inscription : seule la connexion Google du propriétaire peut créer un compte.
-- À utiliser avec le crochet Auth « Before User Created » (tableau de bord, Authentication, Hooks), fonction
-- public.hook_before_user_created_owner_only. Le crochet ne s'active qu'à la main ; sans lui, ce fichier ne change rien.
--   psql -c "SET lyann.allow_signup_gate = 'on'" -c "SET lyann.owner_email = 'adresse@gmail.com'" -f ce fichier
-- Fermé par défaut : sans adresse configurée, ou avec un événement incomplet, toute création est refusée.
-- Le compte support n'en dépend pas : il est créé par l'API d'administration, avant l'activation du crochet.
-- Retour arrière : production-owner-signup-gate-rollback.sql. À retirer avant l'ouverture au public.

DO $gate$
DECLARE
    v_email text := lower(btrim(coalesce(current_setting('lyann.owner_email', true), '')));
BEGIN
    IF current_setting('lyann.allow_signup_gate', true) IS DISTINCT FROM 'on' THEN
        RAISE EXCEPTION 'verrou d''inscription refusé sans lyann.allow_signup_gate=on';
    END IF;
    IF v_email !~ '^[^@[:space:]]+@gmail\.com$' OR v_email = 'aide@lyann.app' OR v_email ~ '^qa[._+-]' THEN
        RAISE EXCEPTION 'verrou d''inscription refusé : une adresse Gmail explicite est requise';
    END IF;

    INSERT INTO public.lyann_runtime_config (key, value)
    VALUES ('owner_signup_email', v_email)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
END
$gate$;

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
