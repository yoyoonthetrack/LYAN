-- Réservé au GO de lancement. Ne pas exécuter avant.
-- Effet : e-mail, Google et Apple peuvent créer un compte. Les autres fournisseurs restent refusés.
-- Au même moment, dans le nouveau projet seulement : disable_signup = false.
-- La confirmation d'adresse reste exigée (mailer_autoconfirm false). Ne pas la désactiver.
-- Garde : la session doit porter lyann.allow_public_signup_launch = on.

DO $$
BEGIN
    IF current_setting('lyann.allow_public_signup_launch', true) IS DISTINCT FROM 'on' THEN
        RAISE EXCEPTION 'refus : ce script est réservé au lancement';
    END IF;
END
$$;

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
BEGIN
    IF v_provider IN ('email', 'google', 'apple') AND v_email ~ '^[^@[:space:]]+@[^@[:space:]]+$' THEN
        RETURN '{}'::jsonb;
    END IF;
    RAISE LOG 'owner_signup_gate: refus provider=%', left(v_provider, 24);
    RETURN jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message', 'Les inscriptions ne sont pas ouvertes.'));
END
$fn$;

REVOKE ALL ON FUNCTION public.hook_before_user_created_owner_only(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hook_before_user_created_owner_only(jsonb) TO supabase_auth_admin;
