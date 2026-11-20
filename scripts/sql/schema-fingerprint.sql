-- LYANN : empreinte de schéma, LECTURE SEULE (SELECT uniquement). À exécuter à l'identique sur Staging et sur la Production reconstruite.
-- Sortie : une ligne par catégorie (nombre d'objets + empreinte md5). Deux environnements conformes donnent les mêmes lignes.
-- Pour trouver l'écart d'une catégorie qui diffère : remplacer le SELECT final par
--     SELECT cat, item FROM objs WHERE cat = '<catégorie>' ORDER BY item;
-- puis comparer les deux listes (diff). Les écarts attendus propres à chaque environnement sont listés dans
-- docs/PRODUCTION_REBUILD_PLAN.md (§6) ; tout autre écart est une non-conformité.
-- Volontairement exclu : les données (lignes), les identifiants de projet, les secrets, les versions d'extension.

WITH objs(cat, item) AS (
    SELECT 'tables', table_name || ':' || table_type
      FROM information_schema.tables WHERE table_schema = 'public'
    UNION ALL
    SELECT 'columns', table_name || '.' || column_name || ':' || data_type || ':' || is_nullable || ':' || coalesce(column_default, '')
      FROM information_schema.columns WHERE table_schema = 'public'
    UNION ALL
    SELECT 'constraints', c.conrelid::regclass::text || ':' || c.conname || ':' || pg_get_constraintdef(c.oid)
      FROM pg_constraint c JOIN pg_namespace n ON n.oid = c.connamespace WHERE n.nspname = 'public'
    UNION ALL
    SELECT 'indexes', tablename || ':' || indexname || ':' || indexdef
      FROM pg_indexes WHERE schemaname = 'public'
    UNION ALL
    SELECT 'policies', tablename || ':' || policyname || ':' || cmd || ':' || array_to_string(roles, ',') || ':' ||
           coalesce(qual, '') || ':' || coalesce(with_check, '')
      FROM pg_policies WHERE schemaname IN ('public', 'storage')
    UNION ALL
    SELECT 'functions', p.proname || '(' || pg_get_function_identity_arguments(p.oid) || '):' || p.prosecdef || ':' ||
           coalesce(array_to_string(p.proconfig, ','), '') || ':' || md5(p.prosrc) || ':' || coalesce(p.proacl::text, 'default')
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.prokind IN ('f', 'p')
       AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e') -- hors fonctions d'extensions
    UNION ALL
    SELECT 'triggers', c.relnamespace::regnamespace::text || '.' || c.relname || ':' || t.tgname || ':' || pg_get_triggerdef(t.oid)
      FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
     WHERE NOT t.tgisinternal AND c.relnamespace::regnamespace::text IN ('public', 'auth')
    UNION ALL
    SELECT 'storage_triggers', c.relname || ':' || t.tgname
      FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
     WHERE NOT t.tgisinternal AND c.relnamespace::regnamespace::text = 'storage'
    UNION ALL
    SELECT 'views', schemaname || '.' || viewname || ':' || md5(definition)
      FROM pg_views WHERE schemaname = 'public'
    UNION ALL
    SELECT 'table_grants', table_name || ':' || grantee || ':' || privilege_type
      FROM information_schema.role_table_grants
     WHERE table_schema = 'public' AND grantee IN ('anon', 'authenticated', 'service_role', 'PUBLIC')
    UNION ALL
    SELECT 'rls_enabled', c.relname || ':' || c.relrowsecurity || ':' || c.relforcerowsecurity
      FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
    UNION ALL
    SELECT 'storage_buckets', id || ':' || public || ':' || coalesce(file_size_limit::text, '-') || ':' ||
           coalesce(array_to_string(allowed_mime_types, ','), '-')
      FROM storage.buckets
    UNION ALL
    SELECT 'default_acl', pg_get_userbyid(defaclrole) || ':' || coalesce(defaclnamespace::regnamespace::text, '(global)') || ':' ||
           defaclobjtype::text || ':' || defaclacl::text
      FROM pg_default_acl
     WHERE defaclnamespace = 'public'::regnamespace OR defaclnamespace = 0
    UNION ALL
    SELECT 'publications', pubname || ':' || tablename
      FROM pg_publication_tables WHERE pubname = 'supabase_realtime'
    UNION ALL
    SELECT 'extensions', extname FROM pg_extension
)
SELECT cat AS categorie, count(*) AS objets, md5(string_agg(item, E'\n' ORDER BY item)) AS empreinte
  FROM objs
 GROUP BY cat
 ORDER BY cat;
