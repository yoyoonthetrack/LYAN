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
    -- pgcrypto est dans le schéma extensions sur un projet Supabase : ne pas dépendre du search_path de la session.
    PERFORM set_config('search_path', 'public, extensions, pg_temp', true);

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

    -- Le bloc ci-dessus ignore volontairement les variantes de schéma, mais l'identité e-mail doit exister.
    IF NOT EXISTS (SELECT 1 FROM auth.identities WHERE user_id = v_id AND provider = 'email') THEN
        RAISE EXCEPTION 'l''identité e-mail du support n''a pas pu être créée';
    END IF;

    -- Le déclencheur on_auth_user_created a déjà créé un profil minimal (is_verified faux) :
    -- le ON CONFLICT doit donc compléter ces champs, pas seulement le rôle.
    -- Aucune bio ici : le déclencheur de modération du profil met toute bio en attente (texte déplacé vers bio_pending,
    -- bio vide) et peut refuser l'écriture quand l'admission publique est fermée. La bio du support se renseigne
    -- ensuite par le circuit de modération normal.
    INSERT INTO public.profiles (id, email, first_name, last_name, role, account_type, is_verified, created_at)
    VALUES (v_id, 'aide@lyann.app', 'Aide', 'LYANN', 'USER', 'real', true, now())
    ON CONFLICT (id) DO UPDATE SET email = 'aide@lyann.app', first_name = 'Aide', last_name = 'LYANN',
        role = 'USER', account_type = 'real', is_verified = true;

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
