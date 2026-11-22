-- Contrôle de conformité de la nouvelle Production LYANN après chargement du schéma. Lecture seule.
--
--   psql -At -F '|' -f production-verify-new-production.sql
-- Une ligne par contrôle : statut|contrôle|attendu|constaté. Le dernier enregistrement résume (PASS ou FAIL).
-- Les valeurs attendues viennent de Staging, mesurées sur la sauvegarde du 22 novembre 2026.
-- Ce contrôle prouve les invariants de sécurité. Pour l'identité exacte avec Staging, comparer aussi
-- les empreintes produites par production-schema-fingerprint.sql.

WITH
fn AS (
    SELECT p.oid, p.prosecdef, pg_get_function_result(p.oid) AS res, p.proname
      FROM pg_proc p
     WHERE p.pronamespace = 'public'::regnamespace
       AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
),
tbl AS (
    SELECT c.oid, c.relname, c.relrowsecurity
      FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p')
),
ref(tbl, n) AS (
    VALUES ('admin_permissions', 20), ('admin_roles', 9), ('admin_role_permissions', 37),
           ('lyann_taxonomy_group', 40), ('lyann_taxonomy_node', 528), ('lyann_taxonomy_node_family', 14),
           ('lyann_taxonomy_term', 6934), ('lyann_taxonomy_legacy_map', 227), ('lyann_taxonomy_legacy_projection', 382),
           ('lyann_taxonomy', 89), ('lyann_taxonomy_ambiguous_term', 33), ('lyann_taxonomy_release', 1),
           ('system_settings', 2), ('feature_flags', 6), ('moderation_control', 1), ('lyann_entitlement_rollout', 1)
),
counts AS (
    SELECT t.relname, (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from public.%I', t.relname), false, true, '')))[1]::text::bigint AS c
      FROM tbl t
),
checks(ord, name, expected, actual) AS (
    -- structure
    SELECT 1, 'tables public', '115', (SELECT count(*)::text FROM tbl)
    UNION ALL SELECT 2, 'tables public sans RLS', '0', (SELECT count(*)::text FROM tbl WHERE NOT relrowsecurity)
    UNION ALL SELECT 3, 'vues public', 'lyann_taxonomy_v2_flat,public_profiles',
        (SELECT string_agg(relname, ',' ORDER BY relname) FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'v')
    UNION ALL SELECT 4, 'fonctions public', '186', (SELECT count(*)::text FROM fn)
    UNION ALL SELECT 5, 'politiques public', '143', (SELECT count(*)::text FROM pg_policies WHERE schemaname = 'public')
    UNION ALL SELECT 6, 'politiques storage', '23', (SELECT count(*)::text FROM pg_policies WHERE schemaname = 'storage')
    UNION ALL SELECT 7, 'politiques realtime', '2', (SELECT count(*)::text FROM pg_policies WHERE schemaname = 'realtime')
    UNION ALL SELECT 8, 'déclencheurs croisés auth/storage vers public', '4',
        (SELECT count(*)::text FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
          WHERE NOT t.tgisinternal AND c.relnamespace IN ('auth'::regnamespace, 'storage'::regnamespace)
            AND t.tgfoid IN (SELECT oid FROM pg_proc WHERE pronamespace = 'public'::regnamespace))
    UNION ALL SELECT 9, 'déclencheur on_auth_user_created', '1',
        (SELECT count(*)::text FROM pg_trigger WHERE tgname = 'on_auth_user_created' AND tgrelid = 'auth.users'::regclass AND NOT tgisinternal)
    UNION ALL SELECT 10, 'buckets', '13', (SELECT count(*)::text FROM storage.buckets)
    UNION ALL SELECT 11, 'buckets publics', 'avatars,bokantaj-media,editorial-highlights,portfolio_images,request-photos',
        (SELECT string_agg(id, ',' ORDER BY id) FROM storage.buckets WHERE public)
    UNION ALL SELECT 12, 'Realtime : tables publiées', 'messages,notifications',
        (SELECT string_agg(tablename, ',' ORDER BY tablename) FROM pg_publication_tables WHERE pubname = 'supabase_realtime')
    UNION ALL SELECT 13, 'extensions dans public', 'pg_trgm,unaccent',
        (SELECT string_agg(extname, ',' ORDER BY extname) FROM pg_extension WHERE extname IN ('pg_trgm', 'unaccent') AND extnamespace = 'public'::regnamespace)
    -- privilèges (migrations 91, 95, 97, 97b, 100)
    UNION ALL SELECT 20, 'fonctions public exécutables par anon', '54',
        (SELECT count(*)::text FROM fn WHERE has_function_privilege('anon', oid, 'EXECUTE'))
    UNION ALL SELECT 21, 'fonctions public exécutables par authenticated', '105',
        (SELECT count(*)::text FROM fn WHERE has_function_privilege('authenticated', oid, 'EXECUTE'))
    UNION ALL SELECT 22, 'fonctions public réservées à service_role', '80',
        (SELECT count(*)::text FROM fn WHERE has_function_privilege('service_role', oid, 'EXECUTE')
            AND NOT has_function_privilege('anon', oid, 'EXECUTE') AND NOT has_function_privilege('authenticated', oid, 'EXECUTE'))
    UNION ALL SELECT 23, 'tables public écrites par anon', '52',
        (SELECT count(*)::text FROM tbl WHERE has_table_privilege('anon', oid, 'INSERT') OR has_table_privilege('anon', oid, 'UPDATE') OR has_table_privilege('anon', oid, 'DELETE'))
    UNION ALL SELECT 24, 'tables public sans aucun droit pour anon', '51',
        (SELECT count(*)::text FROM tbl WHERE NOT (has_table_privilege('anon', oid, 'SELECT') OR has_table_privilege('anon', oid, 'INSERT') OR has_table_privilege('anon', oid, 'UPDATE') OR has_table_privilege('anon', oid, 'DELETE')))
    UNION ALL SELECT 25, 'RPC financières exécutables par anon', '0',
        (SELECT count(*)::text FROM fn WHERE has_function_privilege('anon', oid, 'EXECUTE') AND res <> 'trigger'
            AND proname ~ '(refund|payout|transfer|settle|dispute_settlement|milestone_transfer|payment)')
    UNION ALL SELECT 26, 'droits par défaut postgres/public sur les fonctions', 'postgres=X/postgres,service_role=X/postgres',
        (SELECT string_agg(x::text, ',' ORDER BY x::text COLLATE "C") FROM pg_default_acl, unnest(defaclacl) x WHERE pg_get_userbyid(defaclrole) = 'postgres' AND defaclnamespace = 'public'::regnamespace AND defaclobjtype = 'f')
    UNION ALL SELECT 27, 'droits par défaut globaux postgres sur les fonctions (PUBLIC retiré)', 'postgres=X/postgres',
        (SELECT string_agg(x::text, ',' ORDER BY x::text COLLATE "C") FROM pg_default_acl, unnest(defaclacl) x WHERE pg_get_userbyid(defaclrole) = 'postgres' AND defaclnamespace = 0 AND defaclobjtype = 'f')
    -- migration 107 : toute fonction SECURITY DEFINER a un search_path fixe
    UNION ALL SELECT 28, 'fonctions SECURITY DEFINER sans search_path fixe', '0',
        (SELECT count(*)::text FROM fn JOIN pg_proc p USING (oid)
          WHERE p.prosecdef AND NOT EXISTS (SELECT 1 FROM unnest(coalesce(p.proconfig, '{}'::text[])) c WHERE c LIKE 'search_path=%'))
    UNION ALL SELECT 29, 'fonctions corrigées par 107, search_path = public, pg_temp', '4',
        (SELECT count(*)::text FROM pg_proc WHERE pronamespace = 'public'::regnamespace
            AND proname IN ('enforce_simplified_request_safety', 'get_public_profile_pro_status', 'protect_pro_document_authoritative_fields', 'protect_pro_identity_authoritative_fields')
            AND prosecdef AND proconfig @> ARRAY['search_path=public, pg_temp'])
    -- aucune donnée QA ni métier
    UNION ALL SELECT 30, 'auth.users', '0', (SELECT count(*)::text FROM auth.users)
    UNION ALL SELECT 31, 'auth.identities', '0', (SELECT count(*)::text FROM auth.identities)
    UNION ALL SELECT 32, 'storage.objects', '0', (SELECT count(*)::text FROM storage.objects)
    UNION ALL SELECT 33, 'lignes dans les tables hors référentiel', '0',
        (SELECT coalesce(sum(c), 0)::text FROM counts WHERE relname NOT IN (SELECT tbl FROM ref))
    UNION ALL SELECT 34, 'tables hors référentiel non vides', '-',
        (SELECT coalesce(string_agg(relname || '=' || c, ',' ORDER BY relname), '-') FROM counts WHERE c > 0 AND relname NOT IN (SELECT tbl FROM ref))
    UNION ALL SELECT 35, 'profiles', '0', (SELECT c::text FROM counts WHERE relname = 'profiles')
    UNION ALL SELECT 36, 'admin_members', '0', (SELECT c::text FROM counts WHERE relname = 'admin_members')
    -- référentiel
    UNION ALL SELECT 40 + row_number() OVER (ORDER BY ref.tbl), 'référentiel ' || ref.tbl, ref.n::text, counts.c::text
      FROM ref JOIN counts ON counts.relname = ref.tbl
    UNION ALL SELECT 70, 'rôle OWNER présent, unique', '1', (SELECT count(*)::text FROM public.admin_roles WHERE code = 'OWNER')
    UNION ALL SELECT 71, 'rôles QA', '0', (SELECT count(*)::text FROM public.admin_roles WHERE code ILIKE 'qa%' OR name ILIKE 'qa %')
    UNION ALL SELECT 72, 'permissions du rôle OWNER', '19',
        (SELECT count(*)::text FROM public.admin_role_permissions rp JOIN public.admin_roles r ON r.id = rp.role_id WHERE r.code = 'OWNER')
    UNION ALL SELECT 73, 'kill switch des agents', 'false|System Initialized',
        (SELECT (value ->> 'suspended') || '|' || (value ->> 'reason') FROM public.system_settings WHERE key = 'agents_global_kill_switch')
    UNION ALL SELECT 74, 'plafond de prestation (EUR)', '1000',
        (SELECT value::text FROM public.system_settings WHERE key = 'mission_prestation_cap_eur')
    UNION ALL SELECT 75, 'drapeau stripe_payments (console seulement, les verrous Live sont côté serveur)', 'true',
        (SELECT enabled::text FROM public.feature_flags WHERE key = 'stripe_payments')
    UNION ALL SELECT 76, 'drapeau ai_bots_automation (désactivé au lancement)', 'false',
        (SELECT enabled::text FROM public.feature_flags WHERE key = 'ai_bots_automation')
    UNION ALL SELECT 77, 'aucun membre administrateur, donc OWNER attribué à personne', '0',
        (SELECT count(*)::text FROM public.admin_members)
)
SELECT line FROM (
    SELECT ord, CASE WHEN expected IS NOT DISTINCT FROM actual THEN 'PASS' ELSE 'FAIL' END || '|' || name || '|' || coalesce(expected, '') || '|' || coalesce(actual, 'NULL') AS line
      FROM checks
    UNION ALL
    SELECT 1000, CASE WHEN bool_and(expected IS NOT DISTINCT FROM actual) THEN 'PASS' ELSE 'FAIL' END || '|RÉSUMÉ|' || count(*) || ' contrôles|' || count(*) FILTER (WHERE expected IS DISTINCT FROM actual) || ' en échec'
      FROM checks
) r ORDER BY ord;
