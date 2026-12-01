-- Retour arrière du prérequis Staging 113_recipe_account_functions.
-- Refusé si une vue, une politique ou une autre fonction en dépend encore.
-- Même verrou de projet : SET lyann.confirm_project = 'tdktfbtqceldlaeqjtow';

BEGIN;

DO $$
DECLARE
    v_dependents text;
BEGIN
    IF current_setting('lyann.confirm_project', true) IS DISTINCT FROM 'tdktfbtqceldlaeqjtow' THEN
        RAISE EXCEPTION 'Refus : réservé au projet Staging tdktfbtqceldlaeqjtow.';
    END IF;
    SELECT string_agg(DISTINCT dep.classid::regclass::text || ' ' || dep.objid::text, ', ')
      INTO v_dependents
      FROM pg_proc p
      JOIN pg_depend dep ON dep.refobjid = p.oid AND dep.deptype = 'n'
     WHERE p.pronamespace = 'public'::regnamespace
       AND p.proname IN ('lyann_is_recipe_account', 'lyann_recipe_account_ids');
    IF v_dependents IS NOT NULL THEN
        RAISE EXCEPTION 'Retour arrière refusé : des objets en dépendent (%).', v_dependents;
    END IF;
END
$$;

DROP FUNCTION IF EXISTS public.lyann_recipe_account_ids();
DROP FUNCTION IF EXISTS public.lyann_is_recipe_account(uuid);

COMMIT;
