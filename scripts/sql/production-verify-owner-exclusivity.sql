-- Exclusivité du rôle OWNER. Lecture seule, utilisable sur la nouvelle Production comme sur un cluster local.
--
--   psql -At -F '|' -f production-verify-owner-exclusivity.sql                       (avant toute attribution)
--   psql -At -F '|' -c "SET lyann.expect_owner = 'one'" -f production-verify-owner-exclusivity.sql   (après)
--
-- Une ligne par contrôle : statut|contrôle|attendu|constaté, puis un résumé.
-- Ce contrôle prouve la structure : qui PEUT écrire dans l'administration. Les tentatives réelles d'un
-- membre ordinaire sont rejouées par tests/owner-exclusivity-behavior.sql, sur une base locale seulement.

WITH
params AS (
    SELECT coalesce(nullif(current_setting('lyann.expect_owner', true), ''), 'none') AS mode
),
owners AS (
    -- membres qui ouvrent toutes les permissions : OWNER ou SUPER_ADMIN, actifs ou non
    SELECT am.user_id
      FROM public.admin_members am
      JOIN public.admin_roles ar ON ar.id = am.role_id
     WHERE ar.code IN ('OWNER', 'SUPER_ADMIN')
),
checks(ord, name, expected, actual) AS (
    -- aucune écriture possible par un client
    SELECT 1, 'tables d''administration sans RLS', '0',
        (SELECT count(*)::text FROM pg_class WHERE relnamespace = 'public'::regnamespace
            AND relname IN ('admin_members', 'admin_roles', 'admin_permissions', 'admin_role_permissions', 'admin_users')
            AND NOT relrowsecurity)
    UNION ALL SELECT 2, 'politiques d''écriture sur admin_members, admin_roles, admin_permissions, admin_role_permissions', '0',
        (SELECT count(*)::text FROM pg_policies WHERE schemaname = 'public'
            AND tablename IN ('admin_members', 'admin_roles', 'admin_permissions', 'admin_role_permissions')
            AND cmd IN ('INSERT', 'UPDATE', 'DELETE', 'ALL'))
    UNION ALL SELECT 3, 'lignes admin_users (sa politique ALL ne s''ouvre que pour un membre déjà actif)', '0',
        (SELECT count(*)::text FROM public.admin_users)
    UNION ALL SELECT 4, 'fonctions qui écrivent dans les tables d''administration', '0',
        (SELECT count(*)::text FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.prokind = 'f'
            AND p.prosrc ~* '(insert\s+into|update|delete\s+from)\s+(public\.)?admin_(members|roles|role_permissions|permissions|users)')
    UNION ALL SELECT 5, 'déclencheurs sur admin_members, admin_roles, admin_role_permissions', '0',
        (SELECT count(*)::text FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
          WHERE NOT t.tgisinternal AND c.relnamespace = 'public'::regnamespace
            AND c.relname IN ('admin_members', 'admin_roles', 'admin_role_permissions'))
    -- les seuls endroits où le code de la base reconnaît OWNER : toute nouvelle fonction déclenche une revue
    UNION ALL SELECT 6, 'fonctions qui citent OWNER ou SUPER_ADMIN',
        'admin_update_profile_role,has_admin_permission,is_current_user_admin,protect_profile_sensitive_columns',
        (SELECT coalesce(string_agg(p.proname, ',' ORDER BY p.proname), '-') FROM pg_proc p
          WHERE p.pronamespace = 'public'::regnamespace AND p.prosrc ~* '''(OWNER|SUPER_ADMIN)''')
    UNION ALL SELECT 7, 'déclencheurs qui protègent profiles.role', '3',
        (SELECT count(*)::text FROM pg_trigger WHERE tgrelid = 'public.profiles'::regclass AND NOT tgisinternal
            AND tgname IN ('tr_protect_profile_sensitive_columns', 'trg_protect_sensitive_profile_columns_insert', 'trg_protect_sensitive_profile_columns_update'))
    UNION ALL SELECT 8, 'profils dont le rôle hérité est OWNER ou SUPER_ADMIN', '0',
        (SELECT count(*)::text FROM public.profiles WHERE role IN ('OWNER', 'SUPER_ADMIN'))
    UNION ALL SELECT 9, 'has_admin_permission : SECURITY DEFINER, search_path fixe', 'true public, pg_temp',
        (SELECT p.prosecdef::text || ' ' || coalesce((SELECT replace(c, 'search_path=', '') FROM unnest(p.proconfig) c WHERE c LIKE 'search_path=%'), '-')
           FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname = 'has_admin_permission')
    -- l'état attendu des membres
    UNION ALL SELECT 20, 'membres administrateurs', CASE (SELECT mode FROM params) WHEN 'one' THEN '1' ELSE '0' END,
        (SELECT count(*)::text FROM public.admin_members)
    UNION ALL SELECT 21, 'membres OWNER ou SUPER_ADMIN', CASE (SELECT mode FROM params) WHEN 'one' THEN '1' ELSE '0' END,
        (SELECT count(*)::text FROM owners)
    UNION ALL SELECT 22, 'membres avec un autre rôle ou inactifs', '0',
        (SELECT count(*)::text FROM public.admin_members am JOIN public.admin_roles ar ON ar.id = am.role_id
          WHERE ar.code <> 'OWNER' OR am.status <> 'ACTIVE')
    UNION ALL SELECT 23, 'OWNER : compte Google confirmé, sans mot de passe ni autre identité', CASE (SELECT mode FROM params) WHEN 'one' THEN '1' ELSE '0' END,
        (SELECT count(*)::text FROM owners o JOIN auth.users u ON u.id = o.user_id
          WHERE u.email_confirmed_at IS NOT NULL AND coalesce(u.raw_app_meta_data ->> 'provider', '') = 'google'
            AND coalesce(u.encrypted_password, '') = ''
            AND EXISTS (SELECT 1 FROM auth.identities i WHERE i.user_id = u.id AND i.provider = 'google')
            AND NOT EXISTS (SELECT 1 FROM auth.identities i WHERE i.user_id = u.id AND i.provider <> 'google'))
    UNION ALL SELECT 24, 'le compte support est administrateur', '0',
        (SELECT count(*)::text FROM public.admin_members
          WHERE user_id = (SELECT nullif(value, '')::uuid FROM public.lyann_runtime_config WHERE key = 'support_user_id'))
    UNION ALL SELECT 25, 'comptes QA ou invalides parmi les membres', '0',
        (SELECT count(*)::text FROM public.admin_members am JOIN auth.users u ON u.id = am.user_id
          WHERE u.email ~* '(^qa[._+-]|lyann\.invalid$|@example\.)')
)
SELECT line FROM (
    SELECT ord, CASE WHEN expected IS NOT DISTINCT FROM actual THEN 'PASS' ELSE 'FAIL' END || '|' || name || '|' || coalesce(expected, '') || '|' || coalesce(actual, 'NULL') AS line
      FROM checks
    UNION ALL
    SELECT 1000, CASE WHEN bool_and(expected IS NOT DISTINCT FROM actual) THEN 'PASS' ELSE 'FAIL' END || '|RÉSUMÉ|' || count(*) || ' contrôles|' || count(*) FILTER (WHERE expected IS DISTINCT FROM actual) || ' en échec'
      FROM checks
) r ORDER BY ord;
