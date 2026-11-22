-- Comportement du verrou d'inscription. LOCAL SEULEMENT, annulé à la fin. Ne jamais lancer sur un projet hébergé.
-- Préalable : production-owner-signup-gate.sql appliqué avec lyann.owner_email = 'real.owner@gmail.com'.
\set ON_ERROR_STOP on
BEGIN;

CREATE FUNCTION pg_temp.gate(p_user jsonb) RETURNS text LANGUAGE sql AS $$
    SELECT CASE WHEN public.hook_before_user_created_owner_only(jsonb_build_object('metadata', jsonb_build_object('name', 'before-user-created'), 'user', p_user)) = '{}'::jsonb
                THEN 'allow' ELSE 'deny' END
$$;

CREATE TEMP TABLE gate_cases(label text, expected text, actual text) ON COMMIT DROP;
INSERT INTO gate_cases VALUES
 ('propriétaire par Google',                       'allow', pg_temp.gate('{"email":"real.owner@gmail.com","app_metadata":{"provider":"google"}}')),
 ('propriétaire, casse et espaces',                'allow', pg_temp.gate('{"email":"  Real.Owner@Gmail.com ","app_metadata":{"provider":"google"}}')),
 ('propriétaire par e-mail et mot de passe',       'deny',  pg_temp.gate('{"email":"real.owner@gmail.com","app_metadata":{"provider":"email"}}')),
 ('autre compte Google',                           'deny',  pg_temp.gate('{"email":"someone.else@gmail.com","app_metadata":{"provider":"google"}}')),
 ('autre fournisseur, même adresse',               'deny',  pg_temp.gate('{"email":"real.owner@gmail.com","app_metadata":{"provider":"apple"}}')),
 ('support par e-mail',                            'deny',  pg_temp.gate('{"email":"aide@lyann.app","app_metadata":{"provider":"email"}}')),
 ('adresse voisine (suffixe)',                     'deny',  pg_temp.gate('{"email":"real.owner@gmail.com.evil.example","app_metadata":{"provider":"google"}}')),
 ('adresse voisine (préfixe)',                     'deny',  pg_temp.gate('{"email":"x.real.owner@gmail.com","app_metadata":{"provider":"google"}}')),
 ('sans fournisseur',                              'deny',  pg_temp.gate('{"email":"real.owner@gmail.com"}')),
 ('sans adresse',                                  'deny',  pg_temp.gate('{"app_metadata":{"provider":"google"}}')),
 ('utilisateur absent',                            'deny',  pg_temp.gate('null')),
 ('événement vide',                                'deny',  (SELECT CASE WHEN public.hook_before_user_created_owner_only('{}'::jsonb) = '{}'::jsonb THEN 'allow' ELSE 'deny' END));

-- Fermé par défaut : sans adresse configurée, plus personne ne passe, pas même le propriétaire.
DELETE FROM public.lyann_runtime_config WHERE key = 'owner_signup_email';
INSERT INTO gate_cases VALUES ('adresse non configurée', 'deny', pg_temp.gate('{"email":"real.owner@gmail.com","app_metadata":{"provider":"google"}}'));
INSERT INTO public.lyann_runtime_config (key, value) VALUES ('owner_signup_email', 'aide@lyann.app')
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value;
INSERT INTO gate_cases VALUES ('adresse configurée non Gmail', 'deny', pg_temp.gate('{"email":"aide@lyann.app","app_metadata":{"provider":"google"}}'));

-- Droits : seul supabase_auth_admin peut appeler le crochet.
INSERT INTO gate_cases VALUES
 ('EXECUTE anon',                 'false', has_function_privilege('anon', 'public.hook_before_user_created_owner_only(jsonb)', 'EXECUTE')::text),
 ('EXECUTE authenticated',        'false', has_function_privilege('authenticated', 'public.hook_before_user_created_owner_only(jsonb)', 'EXECUTE')::text),
 ('EXECUTE PUBLIC',               'false', (SELECT (EXISTS (SELECT 1 FROM pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                                     WHERE p.proname = 'hook_before_user_created_owner_only' AND a.grantee = 0 AND a.privilege_type = 'EXECUTE'))::text)),
 ('EXECUTE supabase_auth_admin',  'true',  has_function_privilege('supabase_auth_admin', 'public.hook_before_user_created_owner_only(jsonb)', 'EXECUTE')::text),
 ('SECURITY DEFINER, search_path fixe', 'true public, pg_temp',
    (SELECT p.prosecdef::text || ' ' || replace((SELECT c FROM unnest(p.proconfig) c WHERE c LIKE 'search_path=%'), 'search_path=', '')
       FROM pg_proc p WHERE p.proname = 'hook_before_user_created_owner_only'));

SELECT CASE WHEN expected = actual THEN 'PASS' ELSE 'FAIL' END || '|' || label || '|' || expected || '|' || actual FROM gate_cases;
SELECT CASE WHEN bool_and(expected = actual) THEN 'PASS' ELSE 'FAIL' END || '|RÉSUMÉ|' || count(*) || ' cas|' || count(*) FILTER (WHERE expected <> actual) || ' en échec' FROM gate_cases;
ROLLBACK;
