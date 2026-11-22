-- Contrôle après recréation. Lecture seule : lève une erreur si l'état n'est pas celui attendu.
-- Un OWNER actif, le support sur l'identifiant fixe, aucun membre QA, le support hors administration.

DO $verify$
DECLARE
    v_support uuid := 'a1e00000-1ea1-4000-8000-000000000001';
BEGIN
    IF (SELECT count(*) FROM public.admin_members m
          JOIN public.admin_roles r ON r.id = m.role_id
         WHERE r.code = 'OWNER' AND m.status = 'ACTIVE') <> 1 THEN
        RAISE EXCEPTION 'vérification : OWNER actif absent ou dupliqué';
    END IF;
    IF EXISTS (
        SELECT 1 FROM public.admin_members m
          JOIN public.admin_roles r ON r.id = m.role_id
         WHERE r.code LIKE 'qa%'
    ) THEN
        RAISE EXCEPTION 'vérification : un rôle QA est encore membre';
    END IF;
    IF (SELECT value FROM public.lyann_runtime_config WHERE key = 'support_user_id')
         IS DISTINCT FROM v_support::text THEN
        RAISE EXCEPTION 'vérification : support_user_id incorrect';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM auth.users WHERE id = v_support AND email = 'aide@lyann.app'
    ) THEN
        RAISE EXCEPTION 'vérification : aide@lyann.app absent ou identifiant différent';
    END IF;
    IF EXISTS (SELECT 1 FROM public.admin_members WHERE user_id = v_support) THEN
        RAISE EXCEPTION 'vérification : le support ne doit pas être administrateur';
    END IF;
    IF (SELECT count(*) FROM public.admin_members) <> 1 THEN
        RAISE EXCEPTION 'vérification : un membre administratif inattendu est présent';
    END IF;
END
$verify$;
