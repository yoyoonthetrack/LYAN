-- Contrôle du verrou d'inscription Google (crochet Before User Created). N'affiche jamais l'adresse du propriétaire.
--
--   scripts/new-production-psql.sh -X -At -F '|' -f scripts/sql/production-verify-owner-signup-gate.sql
-- Une ligne par contrôle : statut|contrôle|attendu|constaté, puis un résumé.
--
-- Limite connue : le rôle postgres ne peut pas endosser supabase_auth_admin sur l'hébergement. Le comportement est donc
-- exécuté en tant que propriétaire de la fonction, ce qui est équivalent puisqu'elle est SECURITY DEFINER ; les droits
-- d'exécution du rôle d'Auth sont contrôlés séparément (has_function_privilege). Le drapeau lyann.allow_signup_gate ne
-- concerne que l'installation : le crochet ne le lit jamais (contrôle 8).
-- Les essais « fermé par défaut » modifient la configuration dans une sous-transaction annulée, puis relisent la valeur.
-- Chaque refus écrit une ligne « owner_signup_gate: refus … » dans les journaux Postgres (sans adresse).

DO $guard$
BEGIN
    IF to_regprocedure('public.hook_before_user_created_owner_only(jsonb)') IS NULL THEN
        RAISE EXCEPTION 'crochet absent : appliquer d''abord production-owner-signup-gate.sql';
    END IF;
END
$guard$;

CREATE TEMP TABLE r (ord int, name text, expected text, actual text);

CREATE FUNCTION pg_temp.ev(p_email text, p_provider text) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $f$
    SELECT jsonb_build_object('user', jsonb_strip_nulls(jsonb_build_object('email', p_email,
           'app_metadata', CASE WHEN p_provider IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('provider', p_provider) END)))
$f$;

-- A. Structure et droits
WITH fn AS (SELECT p.* FROM pg_proc p WHERE p.oid = to_regprocedure('public.hook_before_user_created_owner_only(jsonb)')),
cfg AS (SELECT lower(btrim(value)) AS v FROM public.lyann_runtime_config WHERE key = 'owner_signup_email')
INSERT INTO r
          SELECT 1, 'fonction SECURITY DEFINER', 'true', (SELECT prosecdef::text FROM fn)
UNION ALL SELECT 2, 'search_path figé', 'true', (SELECT (coalesce(proconfig::text, '') LIKE '%search_path=public, pg_temp%')::text FROM fn)
UNION ALL SELECT 3, 'EXECUTE : supabase_auth_admin', 'true', (SELECT has_function_privilege('supabase_auth_admin', fn.oid, 'EXECUTE')::text FROM fn)
UNION ALL SELECT 4, 'EXECUTE : anon', 'false', (SELECT has_function_privilege('anon', fn.oid, 'EXECUTE')::text FROM fn)
UNION ALL SELECT 5, 'EXECUTE : authenticated', 'false', (SELECT has_function_privilege('authenticated', fn.oid, 'EXECUTE')::text FROM fn)
UNION ALL SELECT 6, 'EXECUTE : PUBLIC', 'false',
    (SELECT coalesce(bool_or(a.grantee = 0), false)::text FROM fn, aclexplode(coalesce(fn.proacl, acldefault('f', fn.proowner))) a)
UNION ALL SELECT 7, 'supabase_auth_admin voit le schéma public', 'true', (SELECT has_schema_privilege('supabase_auth_admin', 'public', 'USAGE')::text)
UNION ALL SELECT 8, 'le crochet ne lit pas lyann.allow_signup_gate', 'true', (SELECT (position('allow_signup_gate' IN fn.prosrc) = 0)::text FROM fn)
UNION ALL SELECT 9, 'adresse propriétaire configurée au format Gmail', 'true', (SELECT coalesce((SELECT v ~ '^[^@[:space:]]+@gmail\.com$' FROM cfg), false)::text)
UNION ALL SELECT 10, 'lyann_runtime_config illisible par anon et authenticated', 'false|false',
    (SELECT has_table_privilege('anon', 'public.lyann_runtime_config', 'SELECT')::text || '|' || has_table_privilege('authenticated', 'public.lyann_runtime_config', 'SELECT')::text)
UNION ALL SELECT 11, 'lyann_runtime_config : RLS active', 'true', (SELECT relrowsecurity::text FROM pg_class WHERE oid = 'public.lyann_runtime_config'::regclass);

-- B. Comportement, exécuté en tant que propriétaire de la fonction
WITH cfg AS (SELECT coalesce((SELECT lower(btrim(value)) FROM public.lyann_runtime_config WHERE key = 'owner_signup_email'), '') AS o),
cases(ord, name, expected, ev) AS (
          SELECT 20, 'propriétaire + google', 'allowed', pg_temp.ev(o, 'google') FROM cfg
UNION ALL SELECT 21, 'propriétaire en majuscules + google', 'allowed', pg_temp.ev(upper(o), 'google') FROM cfg
UNION ALL SELECT 22, 'propriétaire + e-mail/mot de passe', 'refused', pg_temp.ev(o, 'email') FROM cfg
UNION ALL SELECT 23, 'propriétaire + apple', 'refused', pg_temp.ev(o, 'apple') FROM cfg
UNION ALL SELECT 24, 'propriétaire sans fournisseur', 'refused', pg_temp.ev(o, NULL) FROM cfg
UNION ALL SELECT 25, 'autre Gmail + google', 'refused', pg_temp.ev('autre.personne@gmail.com', 'google') FROM cfg
UNION ALL SELECT 26, 'alias +tag du propriétaire + google', 'refused', pg_temp.ev(replace(o, '@gmail.com', '+x@gmail.com'), 'google') FROM cfg
UNION ALL SELECT 27, 'préfixe du propriétaire + google', 'refused', pg_temp.ev('x' || o, 'google') FROM cfg
UNION ALL SELECT 28, 'support aide@lyann.app + google', 'refused', pg_temp.ev('aide@lyann.app', 'google') FROM cfg
UNION ALL SELECT 29, 'support aide@lyann.app + e-mail', 'refused', pg_temp.ev('aide@lyann.app', 'email') FROM cfg
UNION ALL SELECT 30, 'google sans adresse', 'refused', pg_temp.ev(NULL, 'google') FROM cfg
UNION ALL SELECT 31, 'événement vide', 'refused', '{}'::jsonb FROM cfg
UNION ALL SELECT 32, 'événement nul côté utilisateur', 'refused', '{"user": null}'::jsonb FROM cfg
),
res AS (SELECT c.*, public.hook_before_user_created_owner_only(c.ev) AS verdict FROM cases c)
INSERT INTO r
SELECT ord, name, expected, CASE WHEN verdict = '{}'::jsonb THEN 'allowed' ELSE 'refused' END FROM res
UNION ALL
SELECT 40, 'tout refus renvoie un 403 uniforme', '0', (SELECT count(*)::text FROM res WHERE verdict <> '{}'::jsonb AND (verdict #>> '{error,http_code}') IS DISTINCT FROM '403');

-- C. Appels directs refusés à anon et authenticated (cas du point d'accès REST)
DO $acl$
DECLARE
    v_role text;
    v_state text;
BEGIN
    FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
        v_state := 'exécuté';
        BEGIN
            EXECUTE format('SET LOCAL ROLE %I', v_role);
            PERFORM public.hook_before_user_created_owner_only('{}'::jsonb);
        EXCEPTION WHEN insufficient_privilege THEN
            v_state := 'refusé';
        END;
        RESET ROLE;
        INSERT INTO r VALUES (50 + (v_role = 'authenticated')::int, 'appel direct par ' || v_role, 'refusé', v_state);
    END LOOP;
END
$acl$;

-- D. Fermé par défaut : configuration vidée ou absente (modification annulée à chaque fois)
DO $closed$
DECLARE
    v_owner text := coalesce((SELECT lower(btrim(value)) FROM public.lyann_runtime_config WHERE key = 'owner_signup_email'), '');
    v_empty text;
    v_absent text;
    v_after text;
BEGIN
    BEGIN
        UPDATE public.lyann_runtime_config SET value = '' WHERE key = 'owner_signup_email';
        v_empty := CASE WHEN public.hook_before_user_created_owner_only(pg_temp.ev(v_owner, 'google')) = '{}'::jsonb THEN 'allowed' ELSE 'refused' END;
        RAISE EXCEPTION 'annulation volontaire' USING ERRCODE = 'P0001';
    EXCEPTION WHEN SQLSTATE 'P0001' THEN NULL;
    END;
    BEGIN
        DELETE FROM public.lyann_runtime_config WHERE key = 'owner_signup_email';
        v_absent := CASE WHEN public.hook_before_user_created_owner_only(pg_temp.ev(v_owner, 'google')) = '{}'::jsonb THEN 'allowed' ELSE 'refused' END;
        RAISE EXCEPTION 'annulation volontaire' USING ERRCODE = 'P0001';
    EXCEPTION WHEN SQLSTATE 'P0001' THEN NULL;
    END;
    v_after := CASE WHEN coalesce((SELECT lower(btrim(value)) FROM public.lyann_runtime_config WHERE key = 'owner_signup_email'), '') = v_owner THEN 'intacte' ELSE 'MODIFIÉE' END;
    INSERT INTO r VALUES
        (60, 'configuration vide : propriétaire refusé', 'refused', v_empty),
        (61, 'configuration absente : propriétaire refusé', 'refused', v_absent),
        (62, 'valeur configurée après les essais annulés', 'intacte', v_after);
END
$closed$;

SELECT line FROM (
    SELECT ord, CASE WHEN expected IS NOT DISTINCT FROM actual THEN 'PASS' ELSE 'FAIL' END || '|' || name || '|' || coalesce(expected, '') || '|' || coalesce(actual, 'NULL') AS line FROM r
    UNION ALL
    SELECT 1000, CASE WHEN bool_and(expected IS NOT DISTINCT FROM actual) THEN 'PASS' ELSE 'FAIL' END || '|RÉSUMÉ|' || count(*) || ' contrôles|' || count(*) FILTER (WHERE expected IS DISTINCT FROM actual) || ' en échec' FROM r
    UNION ALL
    SELECT 1001, 'INFO|bénéficiaires EXECUTE|' || coalesce((SELECT string_agg(CASE WHEN a.grantee = 0 THEN 'PUBLIC' ELSE a.grantee::regrole::text END, ',' ORDER BY a.grantee)
        FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
        WHERE p.oid = to_regprocedure('public.hook_before_user_created_owner_only(jsonb)')), '') || '|'
) q ORDER BY ord;
