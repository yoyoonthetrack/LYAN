-- LYANN — 117 le contrôle des territoires retirés doit s'exécuter pour l'auteur.
-- Les fonctions de 116 appellent lyann_territory_write_retired(), dont l'exécution
-- n'est pas accordée aux membres. Sans SECURITY DEFINER, publier une annonce
-- échoue avec « permission denied » avant même le contrôle. La règle ne change pas :
-- seules Mayotte et la France métropolitaine sont refusées.

BEGIN;

CREATE OR REPLACE FUNCTION public.lyann_refuse_retired_profile_territory()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.territory IS NOT DISTINCT FROM OLD.territory THEN
    RETURN NEW;
  END IF;
  IF public.lyann_territory_write_retired(NEW.territory) THEN
    RAISE EXCEPTION 'LYANN_TERRITORY_RETIRED' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.lyann_refuse_retired_request_location()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  current_value text;
  previous_value text;
BEGIN
  current_value := NEW.location;
  IF TG_OP = 'UPDATE' THEN
    previous_value := OLD.location;
    IF current_value IS NOT DISTINCT FROM previous_value THEN
      RETURN NEW;
    END IF;
  END IF;
  IF public.lyann_territory_write_retired(current_value) THEN
    RAISE EXCEPTION 'LYANN_TERRITORY_RETIRED' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.lyann_refuse_retired_profile_territory() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.lyann_refuse_retired_request_location() FROM PUBLIC;

COMMIT;
