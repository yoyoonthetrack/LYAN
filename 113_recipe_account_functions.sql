-- LYANN — prérequis Staging : comptes de recette.
-- Définitions relevées en lecture seule sur la nouvelle Production (bmbmdnytctdxktwjmmqn) le 2026-12-01.
-- Aucun identifiant, aucun e-mail, aucune ligne d'utilisateur : seul le critère account_origin = lyann_qa.
-- Dépendance : auth.users. Appelées par 114, 115, 118, 120 et par api/public-explorer-requests.js.
-- Signature, SECURITY DEFINER, search_path et droits reproduits tels quels.
-- Réservé à Staging. La session doit contenir :
--   SET lyann.confirm_project = 'tdktfbtqceldlaeqjtow';

BEGIN;

DO $$
BEGIN
    IF current_setting('lyann.confirm_project', true) IS DISTINCT FROM 'tdktfbtqceldlaeqjtow' THEN
        RAISE EXCEPTION 'Refus : réservé au projet Staging tdktfbtqceldlaeqjtow.';
    END IF;
END
$$;

CREATE OR REPLACE FUNCTION public.lyann_is_recipe_account(target uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = auth, public
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM auth.users AS u
        WHERE u.id = target
          AND COALESCE(u.raw_user_meta_data->>'account_origin', '') = 'lyann_qa'
    );
$$;

CREATE OR REPLACE FUNCTION public.lyann_recipe_account_ids()
RETURNS TABLE (id uuid)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = auth, public
AS $$
    SELECT u.id
    FROM auth.users AS u
    WHERE COALESCE(u.raw_user_meta_data->>'account_origin', '') = 'lyann_qa';
$$;

REVOKE ALL ON FUNCTION public.lyann_is_recipe_account(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.lyann_is_recipe_account(uuid) TO anon, authenticated, service_role;

REVOKE ALL ON FUNCTION public.lyann_recipe_account_ids() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lyann_recipe_account_ids() TO service_role;

COMMIT;
