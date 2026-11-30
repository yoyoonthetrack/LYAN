-- Déclarations de majorité et de statut juridique.
-- N'écrit aucun statut sur les comptes existants. Ne touche pas aux paiements, devis, missions ni CGU.

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS adult_declared_at timestamptz,
  ADD COLUMN IF NOT EXISTS legal_status text,
  ADD COLUMN IF NOT EXISTS legal_status_declared_at timestamptz;

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_legal_status_check;
ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_legal_status_check
  CHECK (legal_status IS NULL OR legal_status IN ('individual', 'professional'));

CREATE OR REPLACE FUNCTION public.lyann_guard_compliance_declarations()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $fn$
BEGIN
    IF current_setting('lyann.compliance_record', true) IS DISTINCT FROM 'on' THEN
        IF TG_OP = 'INSERT' THEN
            NEW.adult_declared_at := NULL;
            NEW.legal_status := NULL;
            NEW.legal_status_declared_at := NULL;
        ELSIF NEW.adult_declared_at IS DISTINCT FROM OLD.adult_declared_at
           OR NEW.legal_status IS DISTINCT FROM OLD.legal_status
           OR NEW.legal_status_declared_at IS DISTINCT FROM OLD.legal_status_declared_at THEN
            RAISE EXCEPTION 'Modification of protected profile fields is not allowed' USING ERRCODE = '42501';
        END IF;
    END IF;
    RETURN NEW;
END
$fn$;

DROP TRIGGER IF EXISTS trg_lyann_guard_compliance_declarations ON public.profiles;
CREATE TRIGGER trg_lyann_guard_compliance_declarations
    BEFORE INSERT OR UPDATE ON public.profiles
    FOR EACH ROW EXECUTE FUNCTION public.lyann_guard_compliance_declarations();

CREATE OR REPLACE FUNCTION public.lyann_apply_signup_adult()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, auth, pg_temp
AS $fn$
BEGIN
    IF NEW.adult_declared_at IS NOT NULL THEN
        RETURN NULL;
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM auth.users
        WHERE id = NEW.id
          AND raw_user_meta_data->>'adult_declared' = 'true'
    ) THEN
        RETURN NULL;
    END IF;
    PERFORM set_config('lyann.compliance_record', 'on', true);
    UPDATE public.profiles
       SET adult_declared_at = now()
     WHERE id = NEW.id
       AND adult_declared_at IS NULL;
    RETURN NULL;
END
$fn$;

DROP TRIGGER IF EXISTS trg_lyann_apply_signup_adult ON public.profiles;
CREATE TRIGGER trg_lyann_apply_signup_adult
    AFTER INSERT ON public.profiles
    FOR EACH ROW EXECUTE FUNCTION public.lyann_apply_signup_adult();

CREATE OR REPLACE FUNCTION public.lyann_declare_adult()
RETURNS timestamptz
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
    v_uid uuid := auth.uid();
    v_at timestamptz;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Non authentifié' USING ERRCODE = '42501';
    END IF;
    PERFORM set_config('lyann.compliance_record', 'on', true);
    UPDATE public.profiles
       SET adult_declared_at = COALESCE(adult_declared_at, now())
     WHERE id = v_uid;
    SELECT adult_declared_at INTO v_at FROM public.profiles WHERE id = v_uid;
    RETURN v_at;
END
$fn$;

CREATE OR REPLACE FUNCTION public.lyann_declare_legal_status(p_status text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
    v_uid uuid := auth.uid();
    v_status text := lower(btrim(COALESCE(p_status, '')));
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Non authentifié' USING ERRCODE = '42501';
    END IF;
    IF v_status NOT IN ('individual', 'professional') THEN
        RAISE EXCEPTION 'Statut juridique inconnu' USING ERRCODE = '22023';
    END IF;
    PERFORM set_config('lyann.compliance_record', 'on', true);
    UPDATE public.profiles
       SET legal_status = v_status,
           legal_status_declared_at = now()
     WHERE id = v_uid;
    RETURN v_status;
END
$fn$;

CREATE OR REPLACE FUNCTION public.lyann_read_my_professional_identity()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
    v_uid uuid := auth.uid();
    v_row public.lyann_pro_dossiers;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Non authentifié' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO v_row FROM public.lyann_pro_dossiers WHERE user_id = v_uid;
    IF NOT FOUND THEN
        RETURN NULL;
    END IF;
    RETURN jsonb_build_object(
        'identity', v_row.identity,
        'status', v_row.status,
        'version', v_row.version,
        'locked', v_row.status IN ('submitted', 'approved', 'suspended')
    );
END
$fn$;

CREATE OR REPLACE FUNCTION public.lyann_save_declared_professional_identity(
    p_legal_name text,
    p_business_name text,
    p_siret text,
    p_address text,
    p_representative text,
    p_activity text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
    v_uid uuid := auth.uid();
    v_status text;
    v_identity jsonb;
    v_row public.lyann_pro_dossiers;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Non authentifié' USING ERRCODE = '42501';
    END IF;
    SELECT legal_status INTO v_status FROM public.profiles WHERE id = v_uid;
    IF v_status IS DISTINCT FROM 'professional' THEN
        RAISE EXCEPTION 'Ces informations sont réservées à un statut professionnel déclaré.' USING ERRCODE = '42501';
    END IF;
    IF p_legal_name IS NULL OR length(btrim(p_legal_name)) = 0 OR length(btrim(p_legal_name)) > 160
       OR p_business_name IS NULL OR length(btrim(p_business_name)) = 0 OR length(btrim(p_business_name)) > 160
       OR p_address IS NULL OR length(btrim(p_address)) = 0 OR length(btrim(p_address)) > 300
       OR p_representative IS NULL OR length(btrim(p_representative)) = 0 OR length(btrim(p_representative)) > 160
       OR p_siret IS NULL OR p_siret !~ '^[0-9]{14}$'
       OR p_activity NOT IN ('general', 'construction', 'regulated') THEN
        RAISE EXCEPTION 'Informations légales incomplètes.' USING ERRCODE = '22023';
    END IF;
    v_identity := jsonb_build_object(
        'legal_name', btrim(p_legal_name),
        'business_name', btrim(p_business_name),
        'siret', p_siret,
        'address', btrim(p_address),
        'representative', btrim(p_representative),
        'activity', p_activity
    );
    SELECT * INTO v_row FROM public.lyann_pro_dossiers WHERE user_id = v_uid;
    IF FOUND AND v_row.status IN ('submitted', 'approved', 'suspended') THEN
        RAISE EXCEPTION 'Le dossier est en examen. Les informations légales restent celles déjà transmises.' USING ERRCODE = '42501';
    END IF;
    IF NOT FOUND THEN
        INSERT INTO public.lyann_pro_dossiers (user_id, identity, status)
        VALUES (v_uid, v_identity, 'draft')
        RETURNING * INTO v_row;
    ELSE
        UPDATE public.lyann_pro_dossiers
           SET identity = v_identity,
               version = version + 1,
               updated_at = now()
         WHERE user_id = v_uid
           AND version = v_row.version
        RETURNING * INTO v_row;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'Le dossier a changé. Rechargez-le.' USING ERRCODE = '40001';
        END IF;
    END IF;
    RETURN jsonb_build_object(
        'identity', v_row.identity,
        'status', v_row.status,
        'version', v_row.version,
        'locked', false
    );
END
$fn$;

CREATE OR REPLACE FUNCTION public.lyann_require_declared_legal_status()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
    v_status text;
BEGIN
    IF auth.uid() IS NULL THEN
        RETURN NEW;
    END IF;
    SELECT legal_status INTO v_status FROM public.profiles WHERE id = NEW.provider_id;
    IF v_status IS NULL OR v_status NOT IN ('individual', 'professional') THEN
        RAISE EXCEPTION 'Déclarez votre statut de particulier ou de professionnel avant de proposer une prestation.'
            USING ERRCODE = '42501', HINT = 'legal_status_required';
    END IF;
    RETURN NEW;
END
$fn$;

DROP TRIGGER IF EXISTS trg_lyann_require_declared_legal_status ON public.quotes;
CREATE TRIGGER trg_lyann_require_declared_legal_status
    BEFORE INSERT ON public.quotes
    FOR EACH ROW EXECUTE FUNCTION public.lyann_require_declared_legal_status();

CREATE OR REPLACE VIEW public.public_profiles AS
 SELECT p.id,
    p.first_name,
    p.last_name,
    p.avatar_url,
    p.territory,
    p.city,
        CASE
            WHEN CURRENT_USER = 'anon'::name THEN NULL::text
            ELSE p.bio
        END AS bio,
    p.is_pro,
    p.professional_status,
    p.created_at,
    COALESCE(p.is_verified, false) AS is_verified,
    COALESCE(p.is_pro, false) AND COALESCE(p.kyc_verified, false) AS is_pro_verified,
    r.average_rating,
    COALESCE(r.reviews_count, 0::bigint) AS reviews_count,
    p.legal_status
   FROM profiles p
     LEFT JOIN LATERAL ( SELECT round(avg(reviews.rating), 1) AS average_rating,
            count(*) AS reviews_count
           FROM reviews
          WHERE reviews.target_id = p.id AND reviews.rating IS NOT NULL) r ON true
  WHERE NOT public.lyann_is_recipe_account(p.id)
    AND public.lyann_beta_recipe_visible_to_caller(p.id);

REVOKE ALL ON FUNCTION public.lyann_guard_compliance_declarations() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lyann_apply_signup_adult() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lyann_require_declared_legal_status() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lyann_declare_adult() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.lyann_declare_legal_status(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.lyann_read_my_professional_identity() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.lyann_save_declared_professional_identity(text, text, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lyann_declare_adult() TO authenticated;
GRANT EXECUTE ON FUNCTION public.lyann_declare_legal_status(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.lyann_read_my_professional_identity() TO authenticated;
GRANT EXECUTE ON FUNCTION public.lyann_save_declared_professional_identity(text, text, text, text, text, text) TO authenticated;
