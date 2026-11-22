-- Support uniquement. postgres peut l'exécuter pendant le gel : il insère lui-même le profil.
-- Identifiant stable de la migration 39 : a1e00000-1ea1-4000-8000-000000000001.
-- Mot de passe aléatoire, jamais recopié. Aucun rôle admin, aucun compte QA.
-- Activation : psql -c "SET lyann.allow_support_seed = 'on'" -f ce fichier
-- L'OWNER est un fichier séparé, après la levée du gel et la connexion Google.

-- 1. Support. Le lien utile est lyann_runtime_config.support_user_id.
DO $support$
DECLARE
    v_id uuid := 'a1e00000-1ea1-4000-8000-000000000001';
    v_instance uuid;
BEGIN
    IF current_setting('lyann.allow_support_seed', true) IS DISTINCT FROM 'on' THEN
        RAISE EXCEPTION 'création du support refusée sans lyann.allow_support_seed=on';
    END IF;

    SELECT id INTO v_instance FROM auth.instances LIMIT 1;
    IF v_instance IS NULL THEN
        v_instance := '00000000-0000-0000-0000-000000000000'::uuid;
    END IF;

    IF EXISTS (SELECT 1 FROM auth.users WHERE email = 'aide@lyann.app' AND id <> v_id) THEN
        RAISE EXCEPTION 'aide@lyann.app existe déjà avec un autre identifiant';
    END IF;

    INSERT INTO auth.users (
        instance_id, id, aud, role, email, encrypted_password,
        email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
        created_at, updated_at, confirmation_token, email_change,
        email_change_token_new, recovery_token
    ) VALUES (
        v_instance, v_id, 'authenticated', 'authenticated', 'aide@lyann.app',
        crypt(encode(gen_random_bytes(24), 'hex'), gen_salt('bf')),
        now(),
        '{"provider":"email","providers":["email"]}'::jsonb,
        '{"first_name":"Aide","last_name":"LYANN","account_origin":"lyann_support"}'::jsonb,
        now(), now(), '', '', '', ''
    ) ON CONFLICT (id) DO NOTHING;

    BEGIN
        INSERT INTO auth.identities (
            id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at, provider_id
        ) VALUES (
            gen_random_uuid(), v_id,
            jsonb_build_object('sub', v_id::text, 'email', 'aide@lyann.app'),
            'email', now(), now(), now(), v_id::text
        );
    EXCEPTION WHEN unique_violation THEN
        NULL;
    WHEN undefined_column THEN
        BEGIN
            INSERT INTO auth.identities (id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
            VALUES (
                gen_random_uuid(), v_id,
                jsonb_build_object('sub', v_id::text, 'email', 'aide@lyann.app'),
                'email', now(), now(), now()
            );
        EXCEPTION WHEN OTHERS THEN
            NULL;
        END;
    WHEN OTHERS THEN
        NULL;
    END;

    INSERT INTO public.profiles (id, email, first_name, last_name, role, account_type, is_verified, bio, created_at)
    VALUES (v_id, 'aide@lyann.app', 'Aide', 'LYANN', 'USER', 'real', true,
            'Équipe LYANN — écrivez-nous ici si vous avez besoin d''aide.', now())
    ON CONFLICT (id) DO UPDATE SET email = 'aide@lyann.app', role = 'USER', account_type = 'real';

    INSERT INTO public.lyann_runtime_config (key, value)
    VALUES ('support_user_id', v_id::text)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();

    IF EXISTS (
        SELECT 1 FROM public.admin_members m
        JOIN public.admin_roles r ON r.id = m.role_id
        WHERE m.user_id = v_id
    ) THEN
        RAISE EXCEPTION 'le support ne doit pas être membre administrateur';
    END IF;
END
$support$;
