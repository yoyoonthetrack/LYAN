-- Rattache le compte OWNER après la levée du gel et une connexion Google réelle.
-- L'adresse n'est pas écrite dans le fichier : elle est fournie à l'exécution.
--   psql -c "SET lyann.allow_owner_grant = 'on'" -c "SET lyann.owner_email = 'adresse@gmail.com'" \
--        -c "SET lyann.owner_user_id = '<identifiant relu par scripts/auth-local-receiver.js>'" -f ce fichier
-- Avant : production-verify-owner-candidate.sql (lecture seule). L'identifiant est exigé : il lie la preuve de connexion
-- relue auprès de Supabase au compte trouvé en base, pour qu'aucun autre compte ne puisse être attribué par erreur.
-- Refus : support, domaine lyann.invalid, préfixe qa, absence de profil, identité non Google,
-- rôle autre que OWNER, ou plus d'un membre administratif.

DO $owner$
DECLARE
    v_email text := lower(btrim(current_setting('lyann.owner_email', true)));
    v_user uuid;
    v_expected uuid := nullif(btrim(current_setting('lyann.owner_user_id', true)), '')::uuid;
    v_role uuid;
    v_count integer;
BEGIN
    IF current_setting('lyann.allow_owner_grant', true) IS DISTINCT FROM 'on' THEN
        RAISE EXCEPTION 'attribution OWNER refusée sans lyann.allow_owner_grant=on';
    END IF;
    IF v_email IS NULL OR v_email !~ '^[^@[:space:]]+@gmail\.com$' THEN
        RAISE EXCEPTION 'OWNER refusé : une adresse Gmail explicite est requise';
    END IF;
    IF v_email = 'aide@lyann.app' OR v_email ~ 'lyann\.invalid$' OR v_email ~ '^qa[._+-]' THEN
        RAISE EXCEPTION 'OWNER refusé : compte support ou compte QA';
    END IF;

    SELECT count(*) INTO v_count FROM auth.users WHERE lower(email) = v_email;
    IF v_count <> 1 THEN
        RAISE EXCEPTION 'OWNER refusé : la connexion Google doit avoir créé exactement un compte';
    END IF;
    SELECT id INTO v_user FROM auth.users WHERE lower(email) = v_email;

    IF NOT EXISTS (
        SELECT 1 FROM auth.identities WHERE user_id = v_user AND provider = 'google'
    ) THEN
        RAISE EXCEPTION 'OWNER refusé : identité Google absente';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = v_user) THEN
        RAISE EXCEPTION 'OWNER refusé : profil absent';
    END IF;

    -- Le compte doit être né de la connexion Google, et de rien d'autre. Sinon quelqu'un a pu enregistrer
    -- l'adresse du propriétaire par e-mail et mot de passe avant lui, et garder un accès après l'attribution.
    IF NOT EXISTS (
        SELECT 1 FROM auth.users
         WHERE id = v_user AND email_confirmed_at IS NOT NULL
           AND coalesce(raw_app_meta_data ->> 'provider', '') = 'google'
    ) THEN
        RAISE EXCEPTION 'OWNER refusé : le compte n''a pas été créé par Google ou son adresse n''est pas confirmée';
    END IF;
    IF EXISTS (SELECT 1 FROM auth.identities WHERE user_id = v_user AND provider <> 'google') THEN
        RAISE EXCEPTION 'OWNER refusé : une identité autre que Google est rattachée au compte';
    END IF;
    IF EXISTS (SELECT 1 FROM auth.users WHERE id = v_user AND coalesce(encrypted_password, '') <> '') THEN
        RAISE EXCEPTION 'OWNER refusé : un mot de passe existe déjà sur le compte';
    END IF;
    IF v_expected IS NULL OR v_expected <> v_user THEN
        RAISE EXCEPTION 'OWNER refusé : l''identifiant vérifié par le récepteur est absent ou ne correspond pas au compte';
    END IF;
    SELECT id INTO v_role FROM public.admin_roles WHERE code = 'OWNER';
    IF v_role IS NULL THEN
        RAISE EXCEPTION 'rôle OWNER absent du schéma';
    END IF;

    INSERT INTO public.admin_members (user_id, role_id, status)
    VALUES (v_user, v_role, 'ACTIVE')
    ON CONFLICT (user_id) DO UPDATE
        SET role_id = EXCLUDED.role_id, status = 'ACTIVE', updated_at = now();

    IF (SELECT count(*) FROM public.admin_members) <> 1
       OR EXISTS (
            SELECT 1
              FROM public.admin_members m
              JOIN public.admin_roles r ON r.id = m.role_id
             WHERE r.code <> 'OWNER' OR m.status <> 'ACTIVE' OR m.user_id <> v_user
       ) THEN
        RAISE EXCEPTION 'vérification OWNER échouée';
    END IF;
END
$owner$;
