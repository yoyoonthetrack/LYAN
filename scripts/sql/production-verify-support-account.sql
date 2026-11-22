-- Contrôle du compte support aide@lyann.app. Lecture seule.
--
--   psql -At -F '|' -f production-verify-support-account.sql
-- Une ligne par contrôle : statut|contrôle|attendu|constaté, puis un résumé.
-- Le support n'a pas besoin de se connecter : le serveur écrit en son nom par RPC. Il n'est jamais administrateur.

WITH
support AS (SELECT 'a1e00000-1ea1-4000-8000-000000000001'::uuid AS id),
checks(ord, name, expected, actual) AS (
    SELECT 1, 'comptes aide@lyann.app', '1', (SELECT count(*)::text FROM auth.users WHERE lower(email) = 'aide@lyann.app')
    UNION ALL SELECT 2, 'identifiant stable', 'true', (SELECT EXISTS (SELECT 1 FROM auth.users u, support s WHERE u.id = s.id AND lower(u.email) = 'aide@lyann.app')::text)
    UNION ALL SELECT 3, 'adresse confirmée', 'true', (SELECT (u.email_confirmed_at IS NOT NULL)::text FROM auth.users u, support s WHERE u.id = s.id)
    UNION ALL SELECT 4, 'identité e-mail présente', '1', (SELECT count(*)::text FROM auth.identities i, support s WHERE i.user_id = s.id AND i.provider = 'email')
    UNION ALL SELECT 5, 'mot de passe aléatoire posé (jamais communiqué)', 'true', (SELECT (coalesce(u.encrypted_password, '') <> '')::text FROM auth.users u, support s WHERE u.id = s.id)
    UNION ALL SELECT 6, 'profil : rôle USER, compte réel, vérifié', 'USER|real|true',
        (SELECT p.role || '|' || p.account_type || '|' || p.is_verified::text FROM public.profiles p, support s WHERE p.id = s.id)
    UNION ALL SELECT 7, 'lyann_runtime_config.support_user_id', 'a1e00000-1ea1-4000-8000-000000000001',
        (SELECT value FROM public.lyann_runtime_config WHERE key = 'support_user_id')
    UNION ALL SELECT 8, 'lyann_support_user_id() renvoie le support', 'a1e00000-1ea1-4000-8000-000000000001', (SELECT public.lyann_support_user_id()::text)
    UNION ALL SELECT 9, 'le support est membre administrateur', '0', (SELECT count(*)::text FROM public.admin_members m, support s WHERE m.user_id = s.id)
)
SELECT line FROM (
    SELECT ord, CASE WHEN expected IS NOT DISTINCT FROM actual THEN 'PASS' ELSE 'FAIL' END || '|' || name || '|' || coalesce(expected, '') || '|' || coalesce(actual, 'NULL') AS line
      FROM checks
    UNION ALL
    SELECT 1000, CASE WHEN bool_and(expected IS NOT DISTINCT FROM actual) THEN 'PASS' ELSE 'FAIL' END || '|RÉSUMÉ|' || count(*) || ' contrôles|' || count(*) FILTER (WHERE expected IS DISTINCT FROM actual) || ' en échec'
      FROM checks
) r ORDER BY ord;
