-- Finalise le compte support APRÈS sa création par l'API d'administration Auth (scripts/create-support-account.js).
-- Chemin recommandé : GoTrue crée lui-même l'utilisateur et son identité e-mail ; ce fichier ne touche à aucune table auth.
-- Il complète seulement le profil public et le lien lyann_runtime_config.support_user_id.
--   psql -c "SET lyann.allow_support_finalize = 'on'" -f ce fichier
-- Refus : sans drapeau, compte absent ou avec un autre identifiant, compte non confirmé, support déjà administrateur.
-- Aucune bio : le déclencheur de modération du profil la mettrait en attente et peut refuser l'écriture.

DO $finalize$
DECLARE
    v_id uuid := 'a1e00000-1ea1-4000-8000-000000000001';
BEGIN
    IF current_setting('lyann.allow_support_finalize', true) IS DISTINCT FROM 'on' THEN
        RAISE EXCEPTION 'finalisation du support refusée sans lyann.allow_support_finalize=on';
    END IF;
    IF (SELECT count(*) FROM auth.users WHERE lower(email) = 'aide@lyann.app') <> 1
       OR NOT EXISTS (SELECT 1 FROM auth.users WHERE id = v_id AND lower(email) = 'aide@lyann.app' AND email_confirmed_at IS NOT NULL) THEN
        RAISE EXCEPTION 'support : le compte créé par l''API d''administration est absent, non confirmé ou n''a pas l''identifiant attendu';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM auth.identities WHERE user_id = v_id AND provider = 'email') THEN
        RAISE EXCEPTION 'support : identité e-mail absente';
    END IF;
    IF EXISTS (SELECT 1 FROM public.admin_members WHERE user_id = v_id) THEN
        RAISE EXCEPTION 'le support ne doit pas être membre administrateur';
    END IF;

    -- Le déclencheur on_auth_user_created a déjà créé un profil minimal (is_verified faux).
    INSERT INTO public.profiles (id, email, first_name, last_name, role, account_type, is_verified, created_at)
    VALUES (v_id, 'aide@lyann.app', 'Aide', 'LYANN', 'USER', 'real', true, now())
    ON CONFLICT (id) DO UPDATE SET email = 'aide@lyann.app', first_name = 'Aide', last_name = 'LYANN',
        role = 'USER', account_type = 'real', is_verified = true;

    INSERT INTO public.lyann_runtime_config (key, value)
    VALUES ('support_user_id', v_id::text)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
END
$finalize$;
