-- Acceptation des CGU : version et horodatage écrits seulement par lyann_accept_current_cgu.
-- Un membre ne peut pas modifier ces colonnes. Aucun consentement marketing n'est enregistré ici.

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS cgu_version text,
  ADD COLUMN IF NOT EXISTS cgu_accepted_at timestamptz;

CREATE OR REPLACE FUNCTION public.lyann_guard_cgu_acceptance()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $fn$
BEGIN
    IF current_setting('lyann.cgu_record', true) IS DISTINCT FROM 'on' THEN
        IF TG_OP = 'INSERT' THEN
            NEW.cgu_version := NULL;
            NEW.cgu_accepted_at := NULL;
        ELSIF NEW.cgu_version IS DISTINCT FROM OLD.cgu_version
           OR NEW.cgu_accepted_at IS DISTINCT FROM OLD.cgu_accepted_at THEN
            RAISE EXCEPTION 'Modification of protected profile fields is not allowed' USING ERRCODE = '42501';
        END IF;
    END IF;
    RETURN NEW;
END
$fn$;

DROP TRIGGER IF EXISTS trg_lyann_guard_cgu_acceptance ON public.profiles;
CREATE TRIGGER trg_lyann_guard_cgu_acceptance
    BEFORE INSERT OR UPDATE ON public.profiles
    FOR EACH ROW EXECUTE FUNCTION public.lyann_guard_cgu_acceptance();

CREATE OR REPLACE FUNCTION public.lyann_accept_current_cgu()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
    v_uid uuid := auth.uid();
    v_version constant text := '1.0';
    v_at timestamptz;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Non authentifié' USING ERRCODE = '42501';
    END IF;
    PERFORM set_config('lyann.cgu_record', 'on', true);
    UPDATE public.profiles
       SET cgu_version = v_version,
           cgu_accepted_at = COALESCE(cgu_accepted_at, now())
     WHERE id = v_uid
       AND cgu_version IS DISTINCT FROM v_version;
    SELECT cgu_accepted_at INTO v_at FROM public.profiles WHERE id = v_uid;
    RETURN jsonb_build_object('version', v_version, 'accepted_at', v_at);
END
$fn$;

REVOKE ALL ON FUNCTION public.lyann_guard_cgu_acceptance() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lyann_accept_current_cgu() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lyann_accept_current_cgu() TO authenticated;
