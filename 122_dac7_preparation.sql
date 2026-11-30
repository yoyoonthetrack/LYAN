-- Préparation DAC7. Ne lit que les centimes déjà enregistrés.
-- N'écrit pas dans payments. N'émet aucune déclaration.
-- Les transactions Test, les profils fictifs et les paiements au mode inconnu
-- restent hors du fichier administratif.

CREATE TABLE IF NOT EXISTS public.lyann_dac7_identities (
    user_id uuid PRIMARY KEY REFERENCES public.profiles (id),
    birth_date date,
    birth_city text,
    residence_country char(2) NOT NULL DEFAULT 'FR',
    street text,
    postal_code text,
    tax_id text,
    tax_country char(2) NOT NULL DEFAULT 'FR',
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK (residence_country ~ '^[A-Z]{2}$'),
    CHECK (tax_country ~ '^[A-Z]{2}$'),
    CHECK (tax_id IS NULL OR tax_id ~ '^[A-Za-z0-9]{2,40}$'),
    CHECK (birth_date IS NULL OR (birth_date <= (CURRENT_DATE - INTERVAL '18 years') AND birth_date >= DATE '1900-01-01')),
    CHECK (street IS NULL OR char_length(street) <= 200),
    CHECK (postal_code IS NULL OR postal_code ~ '^[A-Za-z0-9 -]{2,12}$'),
    CHECK (birth_city IS NULL OR char_length(birth_city) BETWEEN 1 AND 80)
);

COMMENT ON COLUMN public.lyann_dac7_identities.tax_id IS
    'Numéro fiscal du membre. Réservé à son relevé et au fichier administratif non transmis.';

DROP FUNCTION IF EXISTS public.lyann_dac7_euros(bigint);
CREATE OR REPLACE FUNCTION public.lyann_dac7_euros(p_cents numeric)
RETURNS bigint
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $fn$
    SELECT CASE WHEN p_cents IS NULL THEN NULL ELSE ((trunc(p_cents)::bigint + 50) / 100) END;
$fn$;

CREATE OR REPLACE FUNCTION public.lyann_xml_escape(p_value text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $fn$
    SELECT replace(replace(replace(replace(COALESCE(p_value, ''), '&', '&amp;'), '<', '&lt;'), '>', '&gt;'), '"', '&quot;');
$fn$;

CREATE OR REPLACE FUNCTION public.lyann_read_my_dac7_profile()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
    v_uid uuid := auth.uid();
    v_profile public.profiles;
    v_identity public.lyann_dac7_identities;
    v_dossier jsonb;
    v_siret text;
    v_address text;
    v_missing text[] := ARRAY[]::text[];
    v_professional boolean;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Non authentifié' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO v_profile FROM public.profiles WHERE id = v_uid;
    SELECT * INTO v_identity FROM public.lyann_dac7_identities WHERE user_id = v_uid;
    SELECT identity INTO v_dossier FROM public.lyann_pro_dossiers WHERE user_id = v_uid;
    v_siret := NULLIF(v_dossier->>'siret', '');
    v_address := NULLIF(v_dossier->>'address', '');
    v_professional := v_profile.legal_status = 'professional';
    IF v_professional AND v_siret IS NULL THEN
        v_missing := array_append(v_missing, 'legal_identity');
    END IF;
    IF NOT v_professional AND v_identity.birth_date IS NULL THEN
        v_missing := array_append(v_missing, 'birth_date');
    END IF;
    IF NOT v_professional AND v_identity.tax_id IS NULL THEN
        v_missing := array_append(v_missing, 'tax_id');
    END IF;
    IF v_identity.street IS NULL AND v_address IS NULL THEN
        v_missing := array_append(v_missing, 'street');
    END IF;
    IF v_identity.postal_code IS NULL AND v_address IS NULL THEN
        v_missing := array_append(v_missing, 'postal_code');
    END IF;
    RETURN jsonb_build_object(
        'legal_status', v_profile.legal_status,
        'known_name', NULLIF(btrim(COALESCE(v_profile.first_name, '') || ' ' || COALESCE(v_profile.last_name, '')), ''),
        'known_city', NULLIF(v_profile.city, ''),
        'known_siret', v_siret IS NOT NULL,
        'known_address', v_address IS NOT NULL OR v_identity.street IS NOT NULL,
        'connect_present', EXISTS (
            SELECT 1 FROM public.lyann_connect_accounts
             WHERE user_id = v_uid AND stripe_mode IN ('test', 'live')
        ),
        'birth_date', v_identity.birth_date,
        'birth_city', v_identity.birth_city,
        'street', v_identity.street,
        'postal_code', v_identity.postal_code,
        'tax_id_present', v_identity.tax_id IS NOT NULL OR v_siret IS NOT NULL,
        'tax_id_last2', CASE WHEN v_identity.tax_id IS NULL THEN NULL ELSE right(v_identity.tax_id, 2) END,
        'missing', to_jsonb(v_missing)
    );
END
$fn$;

CREATE OR REPLACE FUNCTION public.lyann_save_my_dac7_profile(
    p_birth_date date,
    p_birth_city text,
    p_street text,
    p_postal_code text,
    p_tax_id text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
    v_uid uuid := auth.uid();
    v_tax text := NULLIF(regexp_replace(COALESCE(p_tax_id, ''), '\s', '', 'g'), '');
    v_street text := NULLIF(btrim(COALESCE(p_street, '')), '');
    v_city text := NULLIF(btrim(COALESCE(p_birth_city, '')), '');
    v_postal text := NULLIF(btrim(COALESCE(p_postal_code, '')), '');
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Non authentifié' USING ERRCODE = '42501';
    END IF;
    IF v_tax IS NOT NULL AND v_tax !~ '^[A-Za-z0-9]{2,40}$' THEN
        RAISE EXCEPTION 'Le numéro fiscal n’a pas été reconnu.' USING ERRCODE = '22023';
    END IF;
    IF p_birth_date IS NOT NULL AND (p_birth_date > (CURRENT_DATE - INTERVAL '18 years') OR p_birth_date < DATE '1900-01-01') THEN
        RAISE EXCEPTION 'La date de naissance n’a pas été reconnue.' USING ERRCODE = '22023';
    END IF;
    INSERT INTO public.lyann_dac7_identities (user_id, birth_date, birth_city, street, postal_code, tax_id)
    VALUES (v_uid, p_birth_date, v_city, v_street, v_postal, v_tax)
    ON CONFLICT (user_id) DO UPDATE
       SET birth_date = COALESCE(EXCLUDED.birth_date, lyann_dac7_identities.birth_date),
           birth_city = COALESCE(EXCLUDED.birth_city, lyann_dac7_identities.birth_city),
           street = COALESCE(EXCLUDED.street, lyann_dac7_identities.street),
           postal_code = COALESCE(EXCLUDED.postal_code, lyann_dac7_identities.postal_code),
           tax_id = COALESCE(EXCLUDED.tax_id, lyann_dac7_identities.tax_id),
           updated_at = now();
    RETURN public.lyann_read_my_dac7_profile();
END
$fn$;

CREATE OR REPLACE FUNCTION public.lyann_activity_quarters(p_user uuid, p_year integer, p_scope text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
BEGIN
    RETURN (
    WITH source AS (
        SELECT
            EXTRACT(QUARTER FROM p.created_at)::integer AS quarter,
            p.provider_net_cents - COALESCE(p.provider_net_reversed_cents, 0) AS net_cents,
            p.provider_fee_cents - COALESCE(p.provider_fee_reversed_cents, 0) AS fee_cents,
            CASE
                WHEN COALESCE(pr.account_type, 'real') IN ('seed', 'system') THEN 'fictional'
                WHEN p.stripe_funds = 'live' THEN 'real'
                WHEN p.stripe_funds = 'test' THEN 'test'
                ELSE 'unidentified'
            END AS scope
          FROM public.payments p
          JOIN public.profiles pr ON pr.id = p.provider_id
         WHERE p.provider_id = p_user
           AND EXTRACT(YEAR FROM p.created_at)::integer = p_year
           AND p.payment_status IN ('SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED', 'DISPUTED')
    ),
    kept AS (
        SELECT * FROM source
         WHERE scope = p_scope
           AND net_cents >= 0
           AND fee_cents >= 0
    )
    SELECT jsonb_build_object(
        'consideration_cents', COALESCE(SUM(net_cents), 0),
        'fees_cents', COALESCE(SUM(fee_cents), 0),
        'taxes_cents', NULL,
        'activities', COUNT(*)::integer,
        'q1', public.lyann_quarter_totals(p_user, p_year, p_scope, 1),
        'q2', public.lyann_quarter_totals(p_user, p_year, p_scope, 2),
        'q3', public.lyann_quarter_totals(p_user, p_year, p_scope, 3),
        'q4', public.lyann_quarter_totals(p_user, p_year, p_scope, 4),
        'exceptions', (
            SELECT COUNT(*) FROM source
             WHERE scope = p_scope AND (net_cents < 0 OR fee_cents < 0)
        )
    )
    FROM kept
    );
END
$fn$;

CREATE OR REPLACE FUNCTION public.lyann_quarter_totals(p_user uuid, p_year integer, p_scope text, p_quarter integer)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
    WITH source AS (
        SELECT
            EXTRACT(QUARTER FROM p.created_at)::integer AS quarter,
            p.provider_net_cents - COALESCE(p.provider_net_reversed_cents, 0) AS net_cents,
            p.provider_fee_cents - COALESCE(p.provider_fee_reversed_cents, 0) AS fee_cents,
            CASE
                WHEN COALESCE(pr.account_type, 'real') IN ('seed', 'system') THEN 'fictional'
                WHEN p.stripe_funds = 'live' THEN 'real'
                WHEN p.stripe_funds = 'test' THEN 'test'
                ELSE 'unidentified'
            END AS scope
          FROM public.payments p
          JOIN public.profiles pr ON pr.id = p.provider_id
         WHERE p.provider_id = p_user
           AND EXTRACT(YEAR FROM p.created_at)::integer = p_year
           AND p.payment_status IN ('SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED', 'DISPUTED')
    ),
    kept AS (
        SELECT * FROM source
         WHERE scope = p_scope
           AND quarter = p_quarter
           AND net_cents >= 0
           AND fee_cents >= 0
    )
    SELECT jsonb_build_object(
        'consideration_cents', COALESCE(SUM(net_cents), 0),
        'fees_cents', COALESCE(SUM(fee_cents), 0),
        'taxes_cents', NULL,
        'activities', COUNT(*)::integer,
        'consideration_euros', public.lyann_dac7_euros(COALESCE(SUM(net_cents), 0)),
        'fees_euros', public.lyann_dac7_euros(COALESCE(SUM(fee_cents), 0))
    )
    FROM kept;
$fn$;

CREATE OR REPLACE FUNCTION public.lyann_my_activity_statement(p_year integer)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
    v_uid uuid := auth.uid();
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Non authentifié' USING ERRCODE = '42501';
    END IF;
    IF p_year < 2023 OR p_year > EXTRACT(YEAR FROM now())::integer + 1 THEN
        RAISE EXCEPTION 'Année indisponible' USING ERRCODE = '22023';
    END IF;
    RETURN jsonb_build_object(
        'year', p_year,
        'transmitted', false,
        'real', public.lyann_activity_quarters(v_uid, p_year, 'real'),
        'test', public.lyann_activity_quarters(v_uid, p_year, 'test'),
        'unidentified', public.lyann_activity_quarters(v_uid, p_year, 'unidentified'),
        'fictional', public.lyann_activity_quarters(v_uid, p_year, 'fictional')
    );
END
$fn$;

CREATE OR REPLACE FUNCTION public.lyann_transmit_dac7(p_year integer)
RETURNS void
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $fn$
BEGIN
    RAISE EXCEPTION 'Transmission d’une déclaration réelle désactivée' USING ERRCODE = '42501';
END
$fn$;

DROP FUNCTION IF EXISTS public.lyann_dac7_seller_xml(uuid, integer, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint);

CREATE OR REPLACE FUNCTION public.lyann_dac7_activity_xml(
    p_q1_net numeric, p_q1_fee numeric, p_q1_tax numeric, p_q1_n bigint,
    p_q2_net numeric, p_q2_fee numeric, p_q2_tax numeric, p_q2_n bigint,
    p_q3_net numeric, p_q3_fee numeric, p_q3_tax numeric, p_q3_n bigint,
    p_q4_net numeric, p_q4_fee numeric, p_q4_tax numeric, p_q4_n bigint
)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $fn$
    SELECT CASE
        WHEN p_q1_tax IS NULL OR p_q2_tax IS NULL OR p_q3_tax IS NULL OR p_q4_tax IS NULL THEN NULL
        ELSE
            '<dpi:RelevantActivities><dpi:PersonalServices>'
            || '<dpi:Consideration>'
            || '<dpi:ConsQ1 currCode="EUR">' || public.lyann_dac7_euros(p_q1_net) || '</dpi:ConsQ1>'
            || '<dpi:ConsQ2 currCode="EUR">' || public.lyann_dac7_euros(p_q2_net) || '</dpi:ConsQ2>'
            || '<dpi:ConsQ3 currCode="EUR">' || public.lyann_dac7_euros(p_q3_net) || '</dpi:ConsQ3>'
            || '<dpi:ConsQ4 currCode="EUR">' || public.lyann_dac7_euros(p_q4_net) || '</dpi:ConsQ4>'
            || '</dpi:Consideration><dpi:NumberOfActivities>'
            || '<dpi:NumbQ1>' || p_q1_n || '</dpi:NumbQ1><dpi:NumbQ2>' || p_q2_n || '</dpi:NumbQ2>'
            || '<dpi:NumbQ3>' || p_q3_n || '</dpi:NumbQ3><dpi:NumbQ4>' || p_q4_n || '</dpi:NumbQ4>'
            || '</dpi:NumberOfActivities><dpi:Fees>'
            || '<dpi:FeesQ1 currCode="EUR">' || public.lyann_dac7_euros(p_q1_fee) || '</dpi:FeesQ1>'
            || '<dpi:FeesQ2 currCode="EUR">' || public.lyann_dac7_euros(p_q2_fee) || '</dpi:FeesQ2>'
            || '<dpi:FeesQ3 currCode="EUR">' || public.lyann_dac7_euros(p_q3_fee) || '</dpi:FeesQ3>'
            || '<dpi:FeesQ4 currCode="EUR">' || public.lyann_dac7_euros(p_q4_fee) || '</dpi:FeesQ4>'
            || '</dpi:Fees><dpi:Taxes>'
            || '<dpi:TaxesQ1 currCode="EUR">' || public.lyann_dac7_euros(p_q1_tax) || '</dpi:TaxesQ1>'
            || '<dpi:TaxesQ2 currCode="EUR">' || public.lyann_dac7_euros(p_q2_tax) || '</dpi:TaxesQ2>'
            || '<dpi:TaxesQ3 currCode="EUR">' || public.lyann_dac7_euros(p_q3_tax) || '</dpi:TaxesQ3>'
            || '<dpi:TaxesQ4 currCode="EUR">' || public.lyann_dac7_euros(p_q4_tax) || '</dpi:TaxesQ4>'
            || '</dpi:Taxes></dpi:PersonalServices></dpi:RelevantActivities>'
    END;
$fn$;

CREATE OR REPLACE FUNCTION public.lyann_dac7_seller_xml(
    p_user uuid,
    p_year integer,
    p_q1_net bigint, p_q1_fee bigint, p_q1_n bigint,
    p_q2_net bigint, p_q2_fee bigint, p_q2_n bigint,
    p_q3_net bigint, p_q3_fee bigint, p_q3_n bigint,
    p_q4_net bigint, p_q4_fee bigint, p_q4_n bigint
)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
    v_profile public.profiles;
    v_identity public.lyann_dac7_identities;
    v_dossier jsonb;
    v_siret text;
    v_address text;
    v_legal_name text;
    v_street text;
    v_city text;
    v_postal text;
    v_identity_xml text;
    v_money text;
BEGIN
    SELECT * INTO v_profile FROM public.profiles WHERE id = p_user;
    SELECT * INTO v_identity FROM public.lyann_dac7_identities WHERE user_id = p_user;
    SELECT identity INTO v_dossier FROM public.lyann_pro_dossiers WHERE user_id = p_user;
    v_siret := NULLIF(v_dossier->>'siret', '');
    v_address := NULLIF(v_dossier->>'address', '');
    v_legal_name := NULLIF(v_dossier->>'legal_name', '');
    v_street := COALESCE(v_identity.street, v_address);
    v_city := NULLIF(v_profile.city, '');
    v_postal := v_identity.postal_code;

    IF v_profile.legal_status = 'professional' THEN
        IF v_legal_name IS NULL OR v_siret !~ '^[0-9]{14}$' OR v_street IS NULL OR v_city IS NULL THEN
            RETURN NULL;
        END IF;
        v_identity_xml :=
            '<dpi:EntitySeller><dpi:Standard><dpi:EntSellerID>'
            || '<dpi:ResCountryCode>FR</dpi:ResCountryCode>'
            || '<dpi:TIN issuedBy="FR">' || substring(v_siret, 1, 9) || '</dpi:TIN>'
            || '<dpi:IN issuedBy="FR" INType="BRN">' || v_siret || '</dpi:IN>'
            || '<dpi:Name>' || public.lyann_xml_escape(v_legal_name) || '</dpi:Name>'
            || '<dpi:Address legalAddressType="OECD302"><dpi:CountryCode>FR</dpi:CountryCode><dpi:AddressFix>'
            || '<dpi:Street>' || public.lyann_xml_escape(v_street) || '</dpi:Street>'
            || CASE WHEN v_postal IS NULL THEN '' ELSE '<dpi:PostCode>' || public.lyann_xml_escape(v_postal) || '</dpi:PostCode>' END
            || '<dpi:City>' || public.lyann_xml_escape(v_city) || '</dpi:City>'
            || '</dpi:AddressFix></dpi:Address></dpi:EntSellerID></dpi:Standard></dpi:EntitySeller>';
    ELSIF v_profile.legal_status = 'individual' THEN
        IF NULLIF(btrim(COALESCE(v_profile.first_name, '')), '') IS NULL
           OR NULLIF(btrim(COALESCE(v_profile.last_name, '')), '') IS NULL
           OR v_street IS NULL OR v_city IS NULL OR v_identity.birth_date IS NULL
           OR (v_identity.tax_id IS NULL AND NULLIF(v_identity.birth_city, '') IS NULL) THEN
            RETURN NULL;
        END IF;
        v_identity_xml :=
            '<dpi:IndividualSeller><dpi:Standard><dpi:IndSellerID>'
            || '<dpi:ResCountryCode>FR</dpi:ResCountryCode>'
            || CASE WHEN v_identity.tax_id IS NULL THEN ''
                    ELSE '<dpi:TIN issuedBy="' || v_identity.tax_country || '">' || public.lyann_xml_escape(v_identity.tax_id) || '</dpi:TIN>' END
            || '<dpi:Name nameType="OECD202"><dpi:FirstName>' || public.lyann_xml_escape(v_profile.first_name) || '</dpi:FirstName>'
            || '<dpi:LastName>' || public.lyann_xml_escape(v_profile.last_name) || '</dpi:LastName></dpi:Name>'
            || '<dpi:Address legalAddressType="OECD301"><dpi:CountryCode>FR</dpi:CountryCode><dpi:AddressFix>'
            || '<dpi:Street>' || public.lyann_xml_escape(v_street) || '</dpi:Street>'
            || CASE WHEN v_postal IS NULL THEN '' ELSE '<dpi:PostCode>' || public.lyann_xml_escape(v_postal) || '</dpi:PostCode>' END
            || '<dpi:City>' || public.lyann_xml_escape(v_city) || '</dpi:City>'
            || '</dpi:AddressFix></dpi:Address><dpi:BirthInfo><dpi:BirthDate>' || to_char(v_identity.birth_date, 'YYYY-MM-DD') || '</dpi:BirthDate>'
            || CASE WHEN v_identity.tax_id IS NOT NULL OR NULLIF(v_identity.birth_city, '') IS NULL THEN ''
                    ELSE '<dpi:BirthPlace><dpi:City>' || public.lyann_xml_escape(v_identity.birth_city) || '</dpi:City><dpi:CountryInfo><dpi:CountryCode>FR</dpi:CountryCode></dpi:CountryInfo></dpi:BirthPlace>' END
            || '</dpi:BirthInfo></dpi:IndSellerID></dpi:Standard></dpi:IndividualSeller>';
    ELSE
        RETURN NULL;
    END IF;

    v_money := public.lyann_dac7_activity_xml(
        p_q1_net, p_q1_fee, NULL, p_q1_n,
        p_q2_net, p_q2_fee, NULL, p_q2_n,
        p_q3_net, p_q3_fee, NULL, p_q3_n,
        p_q4_net, p_q4_fee, NULL, p_q4_n
    );
    IF v_money IS NULL THEN
        RETURN 'TAX_UNKNOWN';
    END IF;

    RETURN '<dpi:ReportableSeller><dpi:Identity>' || v_identity_xml || '</dpi:Identity>'
        || v_money
        || '<dpi:DocSpec><stf:DocTypeIndic>OECD1</stf:DocTypeIndic><stf:DocRefId>LYANN-'
        || p_year || '-' || p_user || '</stf:DocRefId></dpi:DocSpec></dpi:ReportableSeller>';
END
$fn$;

CREATE OR REPLACE FUNCTION public.lyann_build_dac7_preview(p_year integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
    v_seller record;
    v_sellers text := '';
        v_block text;
        v_count integer := 0;
        v_incomplete integer := 0;
        v_tax_unknown integer := 0;
    v_control integer := 0;
    v_test integer := 0;
    v_unknown integer := 0;
    v_fictional integer := 0;
    v_xml text;
    v_indic text;
    v_siren text := '914471040';
BEGIN
    IF p_year < 2023 OR p_year > EXTRACT(YEAR FROM now())::integer THEN
        RAISE EXCEPTION 'Année indisponible' USING ERRCODE = '22023';
    END IF;
    SELECT COUNT(*) INTO v_test FROM public.payments
     WHERE stripe_funds = 'test' AND EXTRACT(YEAR FROM created_at)::integer = p_year
       AND payment_status IN ('SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED', 'DISPUTED');
    SELECT COUNT(*) INTO v_unknown FROM public.payments
     WHERE stripe_funds IS NULL AND EXTRACT(YEAR FROM created_at)::integer = p_year
       AND payment_status IN ('SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED', 'DISPUTED');
    SELECT COUNT(*) INTO v_fictional
      FROM public.payments p
      JOIN public.profiles pr ON pr.id = p.provider_id
     WHERE COALESCE(pr.account_type, 'real') IN ('seed', 'system')
       AND EXTRACT(YEAR FROM p.created_at)::integer = p_year
       AND p.payment_status IN ('SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED', 'DISPUTED');

    FOR v_seller IN
        WITH source AS (
            SELECT
                p.provider_id,
                EXTRACT(QUARTER FROM p.created_at)::integer AS quarter,
                p.provider_net_cents - COALESCE(p.provider_net_reversed_cents, 0) AS net_cents,
                p.provider_fee_cents - COALESCE(p.provider_fee_reversed_cents, 0) AS fee_cents
              FROM public.payments p
              JOIN public.profiles pr ON pr.id = p.provider_id
             WHERE p.stripe_funds = 'live'
               AND COALESCE(pr.account_type, 'real') = 'real'
               AND EXTRACT(YEAR FROM p.created_at)::integer = p_year
               AND p.payment_status IN ('SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED', 'DISPUTED')
        )
        SELECT provider_id,
               COALESCE(SUM(net_cents) FILTER (WHERE quarter = 1 AND net_cents >= 0 AND fee_cents >= 0), 0) AS q1_net,
               COALESCE(SUM(fee_cents) FILTER (WHERE quarter = 1 AND net_cents >= 0 AND fee_cents >= 0), 0) AS q1_fee,
               COUNT(*) FILTER (WHERE quarter = 1 AND net_cents >= 0 AND fee_cents >= 0) AS q1_n,
               COALESCE(SUM(net_cents) FILTER (WHERE quarter = 2 AND net_cents >= 0 AND fee_cents >= 0), 0) AS q2_net,
               COALESCE(SUM(fee_cents) FILTER (WHERE quarter = 2 AND net_cents >= 0 AND fee_cents >= 0), 0) AS q2_fee,
               COUNT(*) FILTER (WHERE quarter = 2 AND net_cents >= 0 AND fee_cents >= 0) AS q2_n,
               COALESCE(SUM(net_cents) FILTER (WHERE quarter = 3 AND net_cents >= 0 AND fee_cents >= 0), 0) AS q3_net,
               COALESCE(SUM(fee_cents) FILTER (WHERE quarter = 3 AND net_cents >= 0 AND fee_cents >= 0), 0) AS q3_fee,
               COUNT(*) FILTER (WHERE quarter = 3 AND net_cents >= 0 AND fee_cents >= 0) AS q3_n,
               COALESCE(SUM(net_cents) FILTER (WHERE quarter = 4 AND net_cents >= 0 AND fee_cents >= 0), 0) AS q4_net,
               COALESCE(SUM(fee_cents) FILTER (WHERE quarter = 4 AND net_cents >= 0 AND fee_cents >= 0), 0) AS q4_fee,
               COUNT(*) FILTER (WHERE quarter = 4 AND net_cents >= 0 AND fee_cents >= 0) AS q4_n,
               COUNT(*) FILTER (WHERE net_cents < 0 OR fee_cents < 0) AS bad
          FROM source
         GROUP BY provider_id
    LOOP
        IF v_seller.bad > 0
           OR public.lyann_dac7_euros(v_seller.q1_fee) > public.lyann_dac7_euros(v_seller.q1_net)
           OR public.lyann_dac7_euros(v_seller.q2_fee) > public.lyann_dac7_euros(v_seller.q2_net)
           OR public.lyann_dac7_euros(v_seller.q3_fee) > public.lyann_dac7_euros(v_seller.q3_net)
           OR public.lyann_dac7_euros(v_seller.q4_fee) > public.lyann_dac7_euros(v_seller.q4_net) THEN
            v_control := v_control + 1;
            CONTINUE;
        END IF;
        v_block := public.lyann_dac7_seller_xml(
            v_seller.provider_id, p_year,
            v_seller.q1_net, v_seller.q1_fee, v_seller.q1_n,
            v_seller.q2_net, v_seller.q2_fee, v_seller.q2_n,
            v_seller.q3_net, v_seller.q3_fee, v_seller.q3_n,
            v_seller.q4_net, v_seller.q4_fee, v_seller.q4_n
        );
        IF v_block IS NULL THEN
            v_incomplete := v_incomplete + 1;
        ELSIF v_block = 'TAX_UNKNOWN' THEN
            v_tax_unknown := v_tax_unknown + 1;
        ELSE
            v_sellers := v_sellers || v_block;
            v_count := v_count + 1;
        END IF;
    END LOOP;

    v_indic := CASE WHEN v_count = 0 THEN 'DPI403' ELSE 'DPI401' END;
    v_xml := '<?xml version="1.0" encoding="UTF-8"?>' || E'\n'
        || '<!-- LYANN : fichier préparé, non transmis. Ne pas déposer. -->' || E'\n'
        || '<dpi:DPI_OECD xmlns:dpi="urn:oecd:ties:dpi" xmlns:stf="urn:oecd:ties:dpistf" version="1.0">'
        || '<dpi:MessageSpec>'
        || '<dpi:TransmittingCountry>FR</dpi:TransmittingCountry>'
        || '<dpi:ReceivingCountry>FR</dpi:ReceivingCountry>'
        || '<dpi:MessageType>DPI</dpi:MessageType>'
        || '<dpi:MessageRefId>LYANN-NOT-TRANSMITTED-' || p_year || '</dpi:MessageRefId>'
        || '<dpi:MessageTypeIndic>' || v_indic || '</dpi:MessageTypeIndic>'
        || '<dpi:ReportingPeriod>' || p_year || '-12-31</dpi:ReportingPeriod>'
        || '<dpi:Timestamp>' || to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS') || '</dpi:Timestamp>'
        || '</dpi:MessageSpec><dpi:DPIBody><dpi:PlatformOperator>'
        || '<dpi:ResCountryCode>FR</dpi:ResCountryCode>'
        || '<dpi:TIN issuedBy="FR">' || v_siren || '</dpi:TIN>'
        || '<dpi:IN issuedBy="FR" INType="BRN">' || v_siren || '</dpi:IN>'
        || '<dpi:VAT>FR59914471040</dpi:VAT>'
        || '<dpi:Name>YOYOOTT SASU</dpi:Name>'
        || '<dpi:PlatformBusinessName>LYANN</dpi:PlatformBusinessName>'
        || '<dpi:Address legalAddressType="OECD304"><dpi:CountryCode>FR</dpi:CountryCode><dpi:AddressFix>'
        || '<dpi:Street>34 avenue des Champs-Élysées</dpi:Street><dpi:PostCode>75008</dpi:PostCode><dpi:City>Paris</dpi:City>'
        || '</dpi:AddressFix></dpi:Address>'
        || '<dpi:Nexus>RPONEX1</dpi:Nexus><dpi:AssumedReporting>false</dpi:AssumedReporting>'
        || '<dpi:DocSpec><stf:DocTypeIndic>OECD1</stf:DocTypeIndic><stf:DocRefId>LYANN-' || p_year || '-OPERATOR</stf:DocRefId></dpi:DocSpec>'
        || '</dpi:PlatformOperator>' || v_sellers || '</dpi:DPIBody></dpi:DPI_OECD>';

    RETURN jsonb_build_object(
        'year', p_year,
        'transmission', 'disabled',
        'file_name', NULL,
        'message_type_indic', v_indic,
        'sellers', v_count,
        'excluded_test_payments', v_test,
        'excluded_unidentified_payments', v_unknown,
        'excluded_fictional_payments', v_fictional,
        'identity_incomplete', v_incomplete,
        'tax_unknown', v_tax_unknown,
        'control_exceptions', v_control,
        'xml', v_xml
    );
END
$fn$;

CREATE OR REPLACE FUNCTION public.lyann_rehearse_dac7_export(p_year integer, p_sellers jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $fn$
DECLARE
    v_row jsonb;
    v_block text;
    v_sellers text := '';
    v_count integer := 0;
    v_unknown integer := 0;
    v_xml text;
    v_indic text;
BEGIN
    IF current_setting('lyann.dac7_rehearsal', true) IS DISTINCT FROM 'on' THEN
        RAISE EXCEPTION 'Répétition DAC7 désactivée' USING ERRCODE = '42501';
    END IF;
    FOR v_row IN SELECT value FROM jsonb_array_elements(COALESCE(p_sellers, '[]'::jsonb))
    LOOP
        v_block := public.lyann_dac7_activity_xml(
            (v_row->'q1'->>'net')::numeric, (v_row->'q1'->>'fee')::numeric, (v_row->'q1'->>'tax')::numeric, COALESCE((v_row->'q1'->>'n')::bigint, 0),
            (v_row->'q2'->>'net')::numeric, (v_row->'q2'->>'fee')::numeric, (v_row->'q2'->>'tax')::numeric, COALESCE((v_row->'q2'->>'n')::bigint, 0),
            (v_row->'q3'->>'net')::numeric, (v_row->'q3'->>'fee')::numeric, (v_row->'q3'->>'tax')::numeric, COALESCE((v_row->'q3'->>'n')::bigint, 0),
            (v_row->'q4'->>'net')::numeric, (v_row->'q4'->>'fee')::numeric, (v_row->'q4'->>'tax')::numeric, COALESCE((v_row->'q4'->>'n')::bigint, 0)
        );
        IF v_block IS NULL THEN
            v_unknown := v_unknown + 1;
            CONTINUE;
        END IF;
        v_sellers := v_sellers
            || '<dpi:ReportableSeller><dpi:Identity><dpi:IndividualSeller><dpi:Standard><dpi:IndSellerID>'
            || '<dpi:ResCountryCode>FR</dpi:ResCountryCode>'
            || '<dpi:TIN issuedBy="FR">' || public.lyann_xml_escape(v_row->>'tax_id') || '</dpi:TIN>'
            || '<dpi:Name nameType="OECD202"><dpi:FirstName>' || public.lyann_xml_escape(v_row->>'first_name') || '</dpi:FirstName>'
            || '<dpi:LastName>' || public.lyann_xml_escape(v_row->>'last_name') || '</dpi:LastName></dpi:Name>'
            || '<dpi:Address legalAddressType="OECD301"><dpi:CountryCode>FR</dpi:CountryCode><dpi:AddressFix>'
            || '<dpi:Street>' || public.lyann_xml_escape(v_row->>'street') || '</dpi:Street>'
            || '<dpi:PostCode>' || public.lyann_xml_escape(v_row->>'postal_code') || '</dpi:PostCode>'
            || '<dpi:City>' || public.lyann_xml_escape(v_row->>'city') || '</dpi:City>'
            || '</dpi:AddressFix></dpi:Address><dpi:BirthInfo><dpi:BirthDate>' || public.lyann_xml_escape(v_row->>'birth_date') || '</dpi:BirthDate>'
            || '</dpi:BirthInfo></dpi:IndSellerID></dpi:Standard></dpi:IndividualSeller></dpi:Identity>'
            || v_block
            || '<dpi:DocSpec><stf:DocTypeIndic>OECD1</stf:DocTypeIndic><stf:DocRefId>LYANN-REHEARSAL-'
            || p_year || '-' || v_count || '</stf:DocRefId></dpi:DocSpec></dpi:ReportableSeller>';
        v_count := v_count + 1;
    END LOOP;
    v_indic := CASE WHEN v_count = 0 THEN 'DPI403' ELSE 'DPI401' END;
    v_xml := '<?xml version="1.0" encoding="UTF-8"?>' || E'\n'
        || '<!-- LYANN : répétition isolée, non transmise. Ne pas déposer. -->' || E'\n'
        || '<dpi:DPI_OECD xmlns:dpi="urn:oecd:ties:dpi" xmlns:stf="urn:oecd:ties:dpistf" version="1.0">'
        || '<dpi:MessageSpec><dpi:TransmittingCountry>FR</dpi:TransmittingCountry><dpi:ReceivingCountry>FR</dpi:ReceivingCountry>'
        || '<dpi:MessageType>DPI</dpi:MessageType><dpi:MessageRefId>LYANN-NOT-TRANSMITTED-' || p_year || '</dpi:MessageRefId>'
        || '<dpi:MessageTypeIndic>' || v_indic || '</dpi:MessageTypeIndic>'
        || '<dpi:ReportingPeriod>' || p_year || '-12-31</dpi:ReportingPeriod></dpi:MessageSpec>'
        || '<dpi:DPIBody><dpi:PlatformOperator><dpi:ResCountryCode>FR</dpi:ResCountryCode>'
        || '<dpi:TIN issuedBy="FR">914471040</dpi:TIN><dpi:Name>YOYOOTT</dpi:Name>'
        || '</dpi:PlatformOperator>' || v_sellers || '</dpi:DPIBody></dpi:DPI_OECD>';
    RETURN jsonb_build_object(
        'year', p_year,
        'transmission', 'disabled',
        'sellers', v_count,
        'tax_unknown', v_unknown,
        'message_type_indic', v_indic,
        'xml', v_xml
    );
END
$fn$;

ALTER TABLE public.lyann_dac7_identities ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lyann_dac7_identities FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.lyann_dac7_identities FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lyann_build_dac7_preview(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lyann_transmit_dac7(integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lyann_dac7_seller_xml(uuid, integer, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint, bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lyann_dac7_activity_xml(numeric, numeric, numeric, bigint, numeric, numeric, numeric, bigint, numeric, numeric, numeric, bigint, numeric, numeric, numeric, bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lyann_rehearse_dac7_export(integer, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lyann_activity_quarters(uuid, integer, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lyann_quarter_totals(uuid, integer, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lyann_read_my_dac7_profile() TO authenticated;
GRANT EXECUTE ON FUNCTION public.lyann_save_my_dac7_profile(date, text, text, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.lyann_my_activity_statement(integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.lyann_dac7_euros(numeric) TO authenticated;

