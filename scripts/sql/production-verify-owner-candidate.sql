-- Vérification INDÉPENDANTE du compte candidat OWNER, avant production-grant-owner.sql. Lecture seule.
--   psql -At -F '|' -c "SET lyann.owner_email = 'adresse@gmail.com'" -c "SET lyann.owner_user_id = '<identifiant du récepteur>'" \
--        -f production-verify-owner-candidate.sql
-- Croise ce que Supabase a répondu au récepteur (identifiant) avec ce que la base contient (comptes, identités, fournisseurs).
-- Une ligne par contrôle : statut|contrôle|attendu|constaté, puis un résumé.

WITH
params AS (
    SELECT lower(btrim(coalesce(current_setting('lyann.owner_email', true), ''))) AS email,
           nullif(btrim(coalesce(current_setting('lyann.owner_user_id', true), '')), '') AS uid
),
cand AS (SELECT u.* FROM auth.users u, params p WHERE lower(u.email) = p.email),
checks(ord, name, expected, actual) AS (
    SELECT 1, 'adresse Gmail explicite', 'true', (SELECT (email ~ '^[^@[:space:]]+@gmail\.com$' AND email !~ '^qa[._+-]')::text FROM params)
    UNION ALL SELECT 2, 'comptes portant cette adresse', '1', (SELECT count(*)::text FROM cand)
    UNION ALL SELECT 3, 'identifiant du récepteur = compte en base', 'true', (SELECT coalesce((SELECT (c.id::text = p.uid)::text FROM cand c, params p), 'false'))
    UNION ALL SELECT 4, 'adresse confirmée', 'true', (SELECT coalesce((SELECT (email_confirmed_at IS NOT NULL)::text FROM cand), 'false'))
    UNION ALL SELECT 5, 'compte créé par Google', 'google', (SELECT coalesce((SELECT raw_app_meta_data ->> 'provider' FROM cand), '-'))
    UNION ALL SELECT 6, 'fournisseurs déclarés', 'google', (SELECT coalesce((SELECT string_agg(v, ',' ORDER BY v) FROM cand, jsonb_array_elements_text(cand.raw_app_meta_data -> 'providers') v), '-'))
    UNION ALL SELECT 7, 'identités rattachées', 'google', (SELECT coalesce((SELECT string_agg(i.provider, ',' ORDER BY i.provider) FROM auth.identities i JOIN cand c ON c.id = i.user_id), '-'))
    UNION ALL SELECT 8, 'aucun mot de passe', 'true', (SELECT coalesce((SELECT (coalesce(encrypted_password, '') = '')::text FROM cand), 'false'))
    UNION ALL SELECT 9, 'profil présent, rôle USER', 'USER', (SELECT coalesce((SELECT p.role FROM public.profiles p JOIN cand c ON c.id = p.id), '-'))
    UNION ALL SELECT 10, 'ce n''est pas le compte support', 'true', (SELECT coalesce((SELECT (c.id::text <> coalesce((SELECT value FROM public.lyann_runtime_config WHERE key = 'support_user_id'), '') AND lower(c.email) <> 'aide@lyann.app')::text FROM cand c), 'false'))
    UNION ALL SELECT 11, 'aucun membre administrateur existant', '0', (SELECT count(*)::text FROM public.admin_members)
    UNION ALL SELECT 12, 'comptes au total (support + propriétaire)', '2', (SELECT count(*)::text FROM auth.users)
)
SELECT line FROM (
    SELECT ord, CASE WHEN expected IS NOT DISTINCT FROM actual THEN 'PASS' ELSE 'FAIL' END || '|' || name || '|' || coalesce(expected, '') || '|' || coalesce(actual, 'NULL') AS line
      FROM checks
    UNION ALL
    SELECT 1000, CASE WHEN bool_and(expected IS NOT DISTINCT FROM actual) THEN 'PASS' ELSE 'FAIL' END || '|RÉSUMÉ|' || count(*) || ' contrôles|' || count(*) FILTER (WHERE expected IS DISTINCT FROM actual) || ' en échec'
      FROM checks
) r ORDER BY ord;
