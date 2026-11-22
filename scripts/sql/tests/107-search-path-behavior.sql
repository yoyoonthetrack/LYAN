-- Test de comportement de la migration 107, à lancer sur une base LOCALE jetable uniquement.
--
-- Il joue les quatre fonctions SECURITY DEFINER dont 107 épingle le search_path, avec des lignes synthétiques,
-- dans une transaction annulée à la fin. Il imprime une ligne `cas|résultat` par cas, sans identifiant,
-- pour que la sortie soit comparable octet pour octet avant et après 107.
--
--   psql -At -f 107-search-path-behavior.sql <base>     (en superutilisateur local)
--
-- L'identité de l'appelant est simulée par request.jwt.claims, que lit auth.uid().
-- Ne jamais lancer ce fichier sur un projet Supabase hébergé.

\set ON_ERROR_STOP on

BEGIN;

CREATE TEMP TABLE res (ord serial, k text, v text);

CREATE FUNCTION pg_temp.as_user(p_uid uuid) RETURNS void LANGUAGE sql AS $$
    SELECT set_config('request.jwt.claims', json_build_object('sub', p_uid::text, 'role', 'authenticated')::text, true)
$$;

-- Joue une instruction et rend 'ok' ou 'ERR sqlstate message'.
CREATE FUNCTION pg_temp.try(p_sql text) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
    EXECUTE p_sql;
    RETURN 'ok';
EXCEPTION WHEN OTHERS THEN
    RETURN 'ERR ' || SQLSTATE || ' ' || left(SQLERRM, 110);
END
$$;

-- Comptes synthétiques : un membre ordinaire, un administrateur.
INSERT INTO auth.users (id, aud, role, email)
VALUES ('00000000-0000-4000-8000-0000000000a1', 'authenticated', 'authenticated', 'behavior-user@example.invalid'),
       ('00000000-0000-4000-8000-0000000000a2', 'authenticated', 'authenticated', 'behavior-admin@example.invalid');

INSERT INTO public.profiles (id, first_name, last_name, email)
VALUES ('00000000-0000-4000-8000-0000000000a1', 'Test', 'Membre', 'behavior-user@example.invalid'),
       ('00000000-0000-4000-8000-0000000000a2', 'Test', 'Admin', 'behavior-admin@example.invalid')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.admin_members (user_id, role_id, status)
SELECT '00000000-0000-4000-8000-0000000000a2', id, 'ACTIVE' FROM public.admin_roles WHERE code = 'OWNER';

-- Le rôle OWNER ouvre-t-il toutes les permissions du catalogue, et un membre ordinaire aucune ?
SELECT pg_temp.as_user('00000000-0000-4000-8000-0000000000a2');
INSERT INTO res (k, v)
SELECT 'c00a OWNER : permissions accordées / catalogue',
       count(*) FILTER (WHERE public.has_admin_permission('00000000-0000-4000-8000-0000000000a2', code)) || '/' || count(*)
  FROM public.admin_permissions;
SELECT pg_temp.as_user('00000000-0000-4000-8000-0000000000a1');
INSERT INTO res (k, v)
SELECT 'c00b membre ordinaire : permissions accordées / catalogue',
       count(*) FILTER (WHERE public.has_admin_permission('00000000-0000-4000-8000-0000000000a1', code)) || '/' || count(*)
  FROM public.admin_permissions;
INSERT INTO res (k, v)
SELECT 'c00c membre ordinaire se fait passer pour OWNER',
       count(*) FILTER (WHERE public.has_admin_permission('00000000-0000-4000-8000-0000000000a2', code)) || '/' || count(*)
  FROM public.admin_permissions;

-- get_public_profile_pro_status ------------------------------------------------------------------------------
INSERT INTO res (k, v) SELECT 'c01 profil pro sans identité', public.get_public_profile_pro_status('00000000-0000-4000-8000-0000000000a1')::text;

INSERT INTO public.professional_identities (user_id, business_name, activity_type, verification_status, is_public_address, business_address)
VALUES ('00000000-0000-4000-8000-0000000000a1', 'Atelier Test', 'INDEPENDENT', 'VERIFIED', true, '1 rue du Test');
INSERT INTO public.user_activity_eligibility (user_id, activity_category, status)
VALUES ('00000000-0000-4000-8000-0000000000a1', 'menage', 'VERIFIED'), ('00000000-0000-4000-8000-0000000000a1', 'jardin', 'PENDING_REVIEW');

INSERT INTO res (k, v) SELECT 'c02 profil pro vérifié', public.get_public_profile_pro_status('00000000-0000-4000-8000-0000000000a1')::text;

SET LOCAL search_path = '';
INSERT INTO res (k, v) SELECT 'c03 profil pro, search_path vide', public.get_public_profile_pro_status('00000000-0000-4000-8000-0000000000a1')::text;
SET LOCAL search_path = pg_temp, public;
INSERT INTO res (k, v) SELECT 'c04 profil pro, pg_temp en premier', public.get_public_profile_pro_status('00000000-0000-4000-8000-0000000000a1')::text;
RESET search_path;

-- protect_pro_identity_authoritative_fields --------------------------------------------------------------------
SELECT pg_temp.as_user('00000000-0000-4000-8000-0000000000a1');
INSERT INTO res (k, v) SELECT 'c10 membre change verification_status', pg_temp.try($q$UPDATE public.professional_identities SET verification_status = 'INCOMPLETE' WHERE user_id = '00000000-0000-4000-8000-0000000000a1'$q$);
INSERT INTO res (k, v) SELECT 'c11 membre change user_id', pg_temp.try($q$UPDATE public.professional_identities SET user_id = '00000000-0000-4000-8000-0000000000a2', business_name = 'Atelier Modifié' WHERE user_id = '00000000-0000-4000-8000-0000000000a1'$q$);
INSERT INTO res (k, v) SELECT 'c12 user_id conservé après c11', (SELECT count(*)::text FROM public.professional_identities WHERE user_id = '00000000-0000-4000-8000-0000000000a1' AND business_name = 'Atelier Modifié');
SELECT pg_temp.as_user('00000000-0000-4000-8000-0000000000a2');
INSERT INTO res (k, v) SELECT 'c13 admin change verification_status', pg_temp.try($q$UPDATE public.professional_identities SET verification_status = 'REJECTED' WHERE user_id = '00000000-0000-4000-8000-0000000000a1'$q$);
INSERT INTO res (k, v) SELECT 'c14 statut après c13', (SELECT verification_status FROM public.professional_identities WHERE user_id = '00000000-0000-4000-8000-0000000000a1');

-- protect_pro_document_authoritative_fields --------------------------------------------------------------------
INSERT INTO public.professional_documents (user_id, document_type, file_path, file_name, file_size, mime_type)
VALUES ('00000000-0000-4000-8000-0000000000a1', 'IDENTITY', 'behavior/a1/doc.pdf', 'doc.pdf', 10, 'application/pdf');
SELECT pg_temp.as_user('00000000-0000-4000-8000-0000000000a1');
INSERT INTO res (k, v) SELECT 'c20 membre modifie son document', pg_temp.try($q$UPDATE public.professional_documents SET status = 'VERIFIED' WHERE user_id = '00000000-0000-4000-8000-0000000000a1'$q$);
SELECT pg_temp.as_user('00000000-0000-4000-8000-0000000000a2');
INSERT INTO res (k, v) SELECT 'c21 admin modifie le document', pg_temp.try($q$UPDATE public.professional_documents SET status = 'VERIFIED' WHERE user_id = '00000000-0000-4000-8000-0000000000a1'$q$);
INSERT INTO res (k, v) SELECT 'c22 statut après c21', (SELECT status FROM public.professional_documents WHERE user_id = '00000000-0000-4000-8000-0000000000a1');

-- enforce_simplified_request_safety ----------------------------------------------------------------------------
SELECT pg_temp.as_user('00000000-0000-4000-8000-0000000000a1');
INSERT INTO res (k, v) SELECT 'c30 membre crée une annonce PROHIBITED', pg_temp.try($q$INSERT INTO public.requests (id, title, description, requester_id, safety_status) VALUES ('00000000-0000-4000-8000-0000000000b1', 'Test interdit', 'x', '00000000-0000-4000-8000-0000000000a1', 'PROHIBITED')$q$);
INSERT INTO res (k, v) SELECT 'c31 résultat c30', coalesce((SELECT safety_status || '/' || status FROM public.requests WHERE id = '00000000-0000-4000-8000-0000000000b1'), 'absente');
INSERT INTO res (k, v) SELECT 'c32 membre crée une annonce avec un statut usurpé', pg_temp.try($q$INSERT INTO public.requests (id, title, description, requester_id, safety_status) VALUES ('00000000-0000-4000-8000-0000000000b2', 'Test usurpé', 'x', '00000000-0000-4000-8000-0000000000a1', 'REVIEW')$q$);
INSERT INTO res (k, v) SELECT 'c33 résultat c32', coalesce((SELECT safety_status FROM public.requests WHERE id = '00000000-0000-4000-8000-0000000000b2'), 'absente');
INSERT INTO res (k, v) SELECT 'c34 membre modifie safety_status', pg_temp.try($q$UPDATE public.requests SET safety_status = 'PROHIBITED' WHERE id = '00000000-0000-4000-8000-0000000000b2'$q$);
SELECT pg_temp.as_user('00000000-0000-4000-8000-0000000000a2');
INSERT INTO res (k, v) SELECT 'c35 admin modifie safety_status', pg_temp.try($q$UPDATE public.requests SET safety_status = 'PROHIBITED' WHERE id = '00000000-0000-4000-8000-0000000000b2'$q$);
INSERT INTO res (k, v) SELECT 'c36 résultat c35', coalesce((SELECT safety_status || '/' || status FROM public.requests WHERE id = '00000000-0000-4000-8000-0000000000b2'), 'absente');

SELECT k || '|' || v FROM res ORDER BY ord;

ROLLBACK;
