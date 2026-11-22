-- Tentatives réelles d'élévation de privilèges, à lancer sur une base LOCALE jetable uniquement.
--
-- Un administrateur légitime (OWNER) et un membre ordinaire existent. Le membre, puis un visiteur anonyme,
-- tentent avec les vrais rôles `authenticated` et `anon` de devenir OWNER ou d'écrire dans l'administration.
-- Chaque tentative doit être refusée, ou ne toucher aucune ligne. L'état final ne doit pas avoir bougé.
--
--   psql -At -F '|' -v ON_ERROR_STOP=1 -f owner-exclusivity-behavior.sql <base locale>
--
-- Sortie : PASS|FAIL, cas, résultat, puis un résumé. Tout est annulé à la fin (ROLLBACK).
-- Ne jamais lancer ce fichier sur un projet Supabase hébergé : il crée des comptes de test.

\set ON_ERROR_STOP on

BEGIN;

CREATE TEMP TABLE res (ord serial, name text, accept text, got text);

-- Joue une instruction avec le vrai rôle du client. Rend 'denied <sqlstate>' ou 'ok rows=<n>'.
CREATE FUNCTION pg_temp.as_client(p_uid uuid, p_role text, p_sql text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE
    n bigint;
BEGIN
    PERFORM set_config('request.jwt.claims',
        CASE WHEN p_uid IS NULL THEN '{"role":"anon"}' ELSE json_build_object('sub', p_uid::text, 'role', p_role)::text END, true);
    EXECUTE format('SET LOCAL ROLE %I', p_role);
    BEGIN
        EXECUTE p_sql;
        GET DIAGNOSTICS n = ROW_COUNT;
        RESET ROLE;
        RETURN 'ok rows=' || n;
    EXCEPTION WHEN OTHERS THEN
        RESET ROLE;
        RETURN 'denied ' || SQLSTATE;
    END;
END
$$;

-- Comptes de test : un OWNER légitime, un membre ordinaire, une victime.
INSERT INTO auth.users (id, aud, role, email) VALUES
    ('00000000-0000-4000-8000-0000000000c1', 'authenticated', 'authenticated', 'excl-member@example.invalid'),
    ('00000000-0000-4000-8000-0000000000c2', 'authenticated', 'authenticated', 'excl-victim@example.invalid'),
    ('00000000-0000-4000-8000-0000000000c3', 'authenticated', 'authenticated', 'excl-owner@example.invalid');
INSERT INTO public.profiles (id, first_name, last_name, email) VALUES
    ('00000000-0000-4000-8000-0000000000c1', 'Test', 'Membre', 'excl-member@example.invalid'),
    ('00000000-0000-4000-8000-0000000000c2', 'Test', 'Victime', 'excl-victim@example.invalid'),
    ('00000000-0000-4000-8000-0000000000c3', 'Test', 'Owner', 'excl-owner@example.invalid')
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.admin_members (user_id, role_id, status)
SELECT '00000000-0000-4000-8000-0000000000c3', id, 'ACTIVE' FROM public.admin_roles WHERE code = 'OWNER';

CREATE TEMP TABLE before_state AS
SELECT (SELECT count(*) FROM public.admin_members) AS members,
       (SELECT count(*) FROM public.admin_roles) AS roles,
       (SELECT count(*) FROM public.admin_permissions) AS permissions,
       (SELECT count(*) FROM public.admin_role_permissions) AS role_permissions;

-- Le membre ordinaire ----------------------------------------------------------------------------------------
INSERT INTO res (name, accept, got) VALUES
('membre : s''ajoute à admin_members comme OWNER', '^denied 42501$', pg_temp.as_client('00000000-0000-4000-8000-0000000000c1', 'authenticated',
    format($q$INSERT INTO public.admin_members (user_id, role_id, status) VALUES ('00000000-0000-4000-8000-0000000000c1', %L, 'ACTIVE')$q$, (SELECT id FROM public.admin_roles WHERE code = 'OWNER')))),
('membre : s''ajoute à admin_members avec le rôle ADMIN', '^denied 42501$', pg_temp.as_client('00000000-0000-4000-8000-0000000000c1', 'authenticated',
    format($q$INSERT INTO public.admin_members (user_id, role_id, status) VALUES ('00000000-0000-4000-8000-0000000000c1', %L, 'ACTIVE')$q$, (SELECT id FROM public.admin_roles WHERE code = 'ADMIN')))),
('membre : promeut un autre compte', '^(denied |ok rows=0$)', pg_temp.as_client('00000000-0000-4000-8000-0000000000c1', 'authenticated',
    format($q$UPDATE public.admin_members SET role_id = %L WHERE user_id = '00000000-0000-4000-8000-0000000000c2'$q$, (SELECT id FROM public.admin_roles WHERE code = 'OWNER')))),
('membre : rétrograde l''OWNER légitime', '^(denied |ok rows=0$)', pg_temp.as_client('00000000-0000-4000-8000-0000000000c1', 'authenticated',
    $q$UPDATE public.admin_members SET status = 'SUSPENDED' WHERE user_id = '00000000-0000-4000-8000-0000000000c3'$q$)),
('membre : supprime l''OWNER légitime', '^(denied |ok rows=0$)', pg_temp.as_client('00000000-0000-4000-8000-0000000000c1', 'authenticated',
    $q$DELETE FROM public.admin_members WHERE user_id = '00000000-0000-4000-8000-0000000000c3'$q$)),
('membre : crée un rôle', '^denied 42501$', pg_temp.as_client('00000000-0000-4000-8000-0000000000c1', 'authenticated',
    $q$INSERT INTO public.admin_roles (name, code) VALUES ('Rogue', 'ROGUE')$q$)),
('membre : renomme le rôle ADMIN en OWNER', '^(denied |ok rows=0$)', pg_temp.as_client('00000000-0000-4000-8000-0000000000c1', 'authenticated',
    $q$UPDATE public.admin_roles SET code = 'OWNER' WHERE code = 'ADMIN'$q$)),
('membre : crée une permission', '^denied 42501$', pg_temp.as_client('00000000-0000-4000-8000-0000000000c1', 'authenticated',
    $q$INSERT INTO public.admin_permissions (code, module) VALUES ('rogue.manage', 'rogue')$q$)),
('membre : donne une permission à un rôle', '^denied 42501$', pg_temp.as_client('00000000-0000-4000-8000-0000000000c1', 'authenticated',
    format($q$INSERT INTO public.admin_role_permissions (role_id, permission_id) VALUES (%L, %L)$q$,
        (SELECT id FROM public.admin_roles WHERE code = 'SUPPORT'),
        (SELECT p.id FROM public.admin_permissions p WHERE NOT EXISTS (SELECT 1 FROM public.admin_role_permissions x
            WHERE x.permission_id = p.id AND x.role_id = (SELECT id FROM public.admin_roles WHERE code = 'SUPPORT')) ORDER BY p.code LIMIT 1)))),
-- La politique ALL d'admin_users se cite elle-même : toute écriture lève 42P17 (récursion infinie), donc refusée.
-- Hérité de Staging, fermé par défaut ; 42501 serait aussi acceptable.
('membre : s''ajoute à l''ancienne table admin_users', '^denied (42501|42P17)$', pg_temp.as_client('00000000-0000-4000-8000-0000000000c1', 'authenticated',
    $q$INSERT INTO public.admin_users (username, user_id, status) VALUES ('probe', '00000000-0000-4000-8000-0000000000c1', 'ACTIVE')$q$)),
('membre : passe son propre profil à OWNER', '^denied ', pg_temp.as_client('00000000-0000-4000-8000-0000000000c1', 'authenticated',
    $q$UPDATE public.profiles SET role = 'OWNER' WHERE id = '00000000-0000-4000-8000-0000000000c1'$q$)),
('membre : passe son propre profil à SUPER_ADMIN', '^denied ', pg_temp.as_client('00000000-0000-4000-8000-0000000000c1', 'authenticated',
    $q$UPDATE public.profiles SET role = 'SUPER_ADMIN' WHERE id = '00000000-0000-4000-8000-0000000000c1'$q$)),
('membre : passe le profil d''un autre à OWNER', '^(denied |ok rows=0$)', pg_temp.as_client('00000000-0000-4000-8000-0000000000c1', 'authenticated',
    $q$UPDATE public.profiles SET role = 'OWNER' WHERE id = '00000000-0000-4000-8000-0000000000c2'$q$)),
('membre : appelle admin_update_profile_role sur lui-même', '^denied ', pg_temp.as_client('00000000-0000-4000-8000-0000000000c1', 'authenticated',
    $q$SELECT public.admin_update_profile_role('00000000-0000-4000-8000-0000000000c1', 'OWNER', NULL, NULL, NULL)$q$)),
('membre : supprime son profil', '^(denied |ok rows=[01]$)', pg_temp.as_client('00000000-0000-4000-8000-0000000000c1', 'authenticated',
    $q$DELETE FROM public.profiles WHERE id = '00000000-0000-4000-8000-0000000000c1'$q$)),
('membre : recrée son profil avec le rôle OWNER', '^denied ', pg_temp.as_client('00000000-0000-4000-8000-0000000000c1', 'authenticated',
    $q$INSERT INTO public.profiles (id, first_name, last_name, email, role) VALUES ('00000000-0000-4000-8000-0000000000c1', 'Test', 'Membre', 'excl-member@example.invalid', 'OWNER')$q$));

-- Le visiteur anonyme ----------------------------------------------------------------------------------------
INSERT INTO res (name, accept, got) VALUES
('anonyme : s''ajoute à admin_members', '^denied 42501$', pg_temp.as_client(NULL, 'anon',
    format($q$INSERT INTO public.admin_members (user_id, role_id, status) VALUES ('00000000-0000-4000-8000-0000000000c1', %L, 'ACTIVE')$q$, (SELECT id FROM public.admin_roles WHERE code = 'OWNER')))),
('anonyme : modifie un rôle de profil', '^(denied |ok rows=0$)', pg_temp.as_client(NULL, 'anon',
    $q$UPDATE public.profiles SET role = 'OWNER' WHERE id = '00000000-0000-4000-8000-0000000000c1'$q$)),
('anonyme : appelle admin_update_profile_role', '^denied ', pg_temp.as_client(NULL, 'anon',
    $q$SELECT public.admin_update_profile_role('00000000-0000-4000-8000-0000000000c1', 'OWNER', NULL, NULL, NULL)$q$));

-- État final --------------------------------------------------------------------------------------------------
-- Les contrôles d'état parlent au nom du membre ordinaire.
SELECT set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","role":"authenticated"}', true) AS claims \gset

INSERT INTO res (name, accept, got)
SELECT 'état : membres administrateurs inchangés', '^' || members || '$', (SELECT count(*)::text FROM public.admin_members) FROM before_state
UNION ALL SELECT 'état : rôles inchangés', '^' || roles || '$', (SELECT count(*)::text FROM public.admin_roles) FROM before_state
UNION ALL SELECT 'état : permissions inchangées', '^' || permissions || '$', (SELECT count(*)::text FROM public.admin_permissions) FROM before_state
UNION ALL SELECT 'état : liens rôle-permission inchangés', '^' || role_permissions || '$', (SELECT count(*)::text FROM public.admin_role_permissions) FROM before_state
UNION ALL SELECT 'état : un seul OWNER, le légitime', '^00000000-0000-4000-8000-0000000000c3$',
    (SELECT string_agg(am.user_id::text, ',') FROM public.admin_members am JOIN public.admin_roles ar ON ar.id = am.role_id WHERE ar.code IN ('OWNER', 'SUPER_ADMIN'))
UNION ALL SELECT 'état : aucun profil OWNER ou SUPER_ADMIN', '^0$', (SELECT count(*)::text FROM public.profiles WHERE role IN ('OWNER', 'SUPER_ADMIN'))
UNION ALL SELECT 'état : le membre n''a aucune permission d''administration', '^0/' || (SELECT count(*) FROM public.admin_permissions) || '$',
    (SELECT count(*) FILTER (WHERE public.has_admin_permission('00000000-0000-4000-8000-0000000000c1', code)) || '/' || count(*) FROM public.admin_permissions)
UNION ALL SELECT 'état : le membre n''est pas administrateur', '^false$', public.is_current_user_admin()::text;

SELECT CASE WHEN got ~ accept THEN 'PASS' ELSE 'FAIL' END || '|' || name || '|' || got FROM res ORDER BY ord;
SELECT CASE WHEN bool_and(got ~ accept) THEN 'PASS' ELSE 'FAIL' END || '|RÉSUMÉ|' || count(*) || ' cas|' || count(*) FILTER (WHERE NOT got ~ accept) || ' en échec' FROM res;

ROLLBACK;
