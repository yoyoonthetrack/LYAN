-- Fenêtre QA restreinte pour le crochet « Before User Created » (extension du verrou OWNER-only).
-- PRÉPARÉE, NON APPLIQUÉE sur la base hébergée : à exécuter seulement après autorisation explicite.
--
-- Principe : la fonction public.hook_before_user_created_owner_only(jsonb) garde son nom (le crochet Auth n'a pas à changer
-- d'URI) et sa première règle (OWNER par Google). Elle gagne une seconde règle, fermée par défaut, qui n'admet QUE :
--   * une adresse inscrite à l'identique (minuscules) dans public.lyann_qa_signup_allowlist, non expirée ;
--   * pendant que public.lyann_runtime_config.qa_signup_enabled vaut 'on' ;
--   * par e-mail/mot de passe (création par l'API d'administration ou inscription) ou par Google. Jamais Apple.
-- Aucun compte QA n'est administrateur : l'attribution OWNER reste exclusivement dans admin_members (jamais ici).
-- Fermeture : UPDATE qa_signup_enabled = 'off' (ou DELETE) ou fin de validité des lignes, sans toucher au crochet Auth.
-- Retour arrière complet : production-qa-signup-allowlist-rollback.sql (restaure la fonction OWNER-only d'origine).
--
-- Les adresses QA ne sont jamais écrites dans le dépôt : elles sont insérées à l'exécution (scripts/qa/qa-signup-window.sh).

-- Garde d'ordre : on ne remplace que le crochet OWNER-only d'origine (empreinte hébergée contrôlée en lecture seule). Une fonction
-- différente (ou déjà étendue) arrête l'installation sans rien changer.
DO $guard$
BEGIN
    IF to_regprocedure('public.hook_before_user_created_owner_only(jsonb)') IS NULL THEN
        RAISE EXCEPTION 'installation refusée : le crochet OWNER-only est absent';
    END IF;
    IF md5(pg_get_functiondef('public.hook_before_user_created_owner_only(jsonb)'::regprocedure)) <> '89a1a6dbb18dd186ef35e280494196fd' THEN
        RAISE EXCEPTION 'installation refusée : le crochet n''est pas dans l''état OWNER-only attendu';
    END IF;
END
$guard$;

CREATE TABLE IF NOT EXISTS public.lyann_qa_signup_allowlist (
    email       text        PRIMARY KEY,
    label       text        NOT NULL DEFAULT 'qa',
    created_at  timestamptz NOT NULL DEFAULT now(),
    expires_at  timestamptz NOT NULL,
    CONSTRAINT lyann_qa_email_format CHECK (email = lower(btrim(email)) AND email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
    CONSTRAINT lyann_qa_not_lyann_domain CHECK (email !~ '@([^@]*\.)?lyann\.app$'),
    CONSTRAINT lyann_qa_expiry_window CHECK (expires_at > created_at AND expires_at <= created_at + interval '14 days')
);

ALTER TABLE public.lyann_qa_signup_allowlist ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.lyann_qa_signup_allowlist FROM PUBLIC, anon, authenticated, service_role;

-- L'adresse du propriétaire ne peut pas entrer dans la liste QA : son chemin reste Google, seul et vérifié.
CREATE OR REPLACE FUNCTION public.lyann_qa_allowlist_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $fn$
DECLARE
    v_owner text := lower(btrim(coalesce((SELECT value FROM public.lyann_runtime_config WHERE key = 'owner_signup_email'), '')));
BEGIN
    IF NEW.email = v_owner THEN
        RAISE EXCEPTION 'liste QA refusée : l''adresse du propriétaire n''y a pas sa place';
    END IF;
    IF EXISTS (
        SELECT 1 FROM auth.users u JOIN public.admin_members m ON m.user_id = u.id
         WHERE lower(u.email) = NEW.email
    ) THEN
        RAISE EXCEPTION 'liste QA refusée : cette adresse appartient à un administrateur';
    END IF;
    RETURN NEW;
END
$fn$;

DROP TRIGGER IF EXISTS lyann_qa_allowlist_guard ON public.lyann_qa_signup_allowlist;
CREATE TRIGGER lyann_qa_allowlist_guard
    BEFORE INSERT OR UPDATE OF email ON public.lyann_qa_signup_allowlist
    FOR EACH ROW EXECUTE FUNCTION public.lyann_qa_allowlist_guard();
REVOKE ALL ON FUNCTION public.lyann_qa_allowlist_guard() FROM PUBLIC, anon, authenticated;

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
    v_qa_open  boolean := coalesce((SELECT value FROM public.lyann_runtime_config WHERE key = 'qa_signup_enabled'), '') = 'on';
    v_qa_ok    boolean := false;
BEGIN
    IF v_allowed ~ '^[^@[:space:]]+@gmail\.com$' AND v_provider = 'google' AND v_email = v_allowed THEN
        RETURN '{}'::jsonb;
    END IF;
    IF v_qa_open AND v_email <> '' AND v_email <> v_allowed AND v_provider IN ('email', 'google') THEN
        SELECT EXISTS (
            SELECT 1 FROM public.lyann_qa_signup_allowlist a WHERE a.email = v_email AND a.expires_at > now()
        ) INTO v_qa_ok;
        IF v_qa_ok THEN
            RETURN '{}'::jsonb;
        END IF;
    END IF;
    -- Trace de diagnostic dans les journaux Postgres, sans adresse : le message renvoyé au client reste uniforme.
    RAISE LOG 'owner_signup_gate: refus provider=% adresse_identique=% adresse_configuree=% fenetre_qa=%',
        left(v_provider, 24), (v_email <> '' AND v_email = v_allowed), (v_allowed <> ''), v_qa_open;
    RETURN jsonb_build_object('error', jsonb_build_object('http_code', 403, 'message', 'Les inscriptions ne sont pas ouvertes.'));
END
$fn$;

REVOKE ALL ON FUNCTION public.hook_before_user_created_owner_only(jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.hook_before_user_created_owner_only(jsonb) TO supabase_auth_admin;
