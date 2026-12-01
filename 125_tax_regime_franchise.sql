-- Paramétrage fiscal YOYOOTT pour les documents de frais déjà prévus.
-- N'écrit pas dans payments, quotes, missions, ni dans les taux de commission.
-- N'émet aucune facture comptable. La franchise en base n'est pas un taux à 0 %.
-- DAC7 n'est pas modifié.

ALTER TABLE public.lyann_fee_documents
    ADD COLUMN IF NOT EXISTS tax_regime text,
    ADD COLUMN IF NOT EXISTS vat_mention text,
    ADD COLUMN IF NOT EXISTS einvoice_status text NOT NULL DEFAULT 'not_issued';

ALTER TABLE public.lyann_fee_documents
    DROP CONSTRAINT IF EXISTS lyann_fee_documents_tax_regime_check;
ALTER TABLE public.lyann_fee_documents
    ADD CONSTRAINT lyann_fee_documents_tax_regime_check
    CHECK (tax_regime IS NULL OR tax_regime = 'FRANCHISE_EN_BASE');

ALTER TABLE public.lyann_fee_documents
    DROP CONSTRAINT IF EXISTS lyann_fee_documents_franchise_not_zero_check;
ALTER TABLE public.lyann_fee_documents
    ADD CONSTRAINT lyann_fee_documents_franchise_not_zero_check
    CHECK (
        tax_regime IS DISTINCT FROM 'FRANCHISE_EN_BASE'
        OR (vat_rate_ppm IS NULL AND vat_cents IS NULL)
    );

ALTER TABLE public.lyann_fee_documents
    DROP CONSTRAINT IF EXISTS lyann_fee_documents_einvoice_check;
ALTER TABLE public.lyann_fee_documents
    ADD CONSTRAINT lyann_fee_documents_einvoice_check
    CHECK (einvoice_status = 'not_issued');

CREATE TABLE IF NOT EXISTS public.lyann_tax_regimes (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    regime text NOT NULL CHECK (regime = 'FRANCHISE_EN_BASE'),
    effective_from date NOT NULL,
    recorded_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (regime, effective_from)
);

COMMENT ON TABLE public.lyann_tax_regimes IS
    'Régime enregistré à partir d''une date. Les opérations antérieures ne sont pas reconstituées.';

INSERT INTO public.lyann_tax_regimes (regime, effective_from)
SELECT 'FRANCHISE_EN_BASE', DATE '2026-12-01'
WHERE NOT EXISTS (
    SELECT 1 FROM public.lyann_tax_regimes
     WHERE regime = 'FRANCHISE_EN_BASE' AND effective_from = DATE '2026-12-01'
);

CREATE TABLE IF NOT EXISTS public.lyann_fee_turnover_thresholds (
    amount_cents bigint PRIMARY KEY CHECK (amount_cents IN (3000000, 3500000, 3750000, 4125000))
);

INSERT INTO public.lyann_fee_turnover_thresholds (amount_cents)
SELECT amount FROM (VALUES (3000000), (3500000), (3750000), (4125000)) AS seed(amount)
WHERE NOT EXISTS (
    SELECT 1 FROM public.lyann_fee_turnover_thresholds existing WHERE existing.amount_cents = seed.amount
);

COMMENT ON TABLE public.lyann_fee_turnover_thresholds IS
    'Alertes de chiffre d''affaires LYANN seulement. Elles ne couvrent pas les autres activités de YOYOOTT.';

UPDATE public.lyann_vat_settings
   SET note = 'Règle territoriale non confirmée. En attente de validation comptable.'
 WHERE territory IN ('guyane', 'saint-martin')
   AND rate_ppm IS NULL
   AND validated_at IS NULL;

CREATE OR REPLACE FUNCTION public.lyann_guard_tax_regime()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $fn$
BEGIN
    IF TG_OP = 'INSERT' THEN
        RETURN NEW;
    END IF;
    RAISE EXCEPTION 'Un régime enregistré ne se réécrit pas' USING ERRCODE = '42501';
END
$fn$;

DROP TRIGGER IF EXISTS trg_lyann_guard_tax_regime ON public.lyann_tax_regimes;
CREATE TRIGGER trg_lyann_guard_tax_regime
    BEFORE UPDATE OR DELETE ON public.lyann_tax_regimes
    FOR EACH ROW EXECUTE FUNCTION public.lyann_guard_tax_regime();

CREATE OR REPLACE FUNCTION public.lyann_tax_regime_at(p_at timestamptz)
RETURNS text
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $fn$
    SELECT regime
      FROM public.lyann_tax_regimes
     WHERE p_at IS NOT NULL
       AND effective_from <= (p_at AT TIME ZONE 'Europe/Paris')::date
     ORDER BY effective_from DESC
     LIMIT 1;
$fn$;

CREATE OR REPLACE FUNCTION public.lyann_vat_mention(p_at timestamptz, p_regime text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $fn$
    SELECT CASE
        WHEN p_regime IS DISTINCT FROM 'FRANCHISE_EN_BASE' OR p_at IS NULL THEN NULL
        WHEN (p_at AT TIME ZONE 'Europe/Paris')::date <= DATE '2026-12-31'
            THEN 'TVA non applicable, article 293 B du CGI'
        ELSE 'TVA non applicable, article L. 223-3 du CIBS'
    END;
$fn$;

CREATE OR REPLACE FUNCTION public.lyann_fee_vat_for_regime(p_regime text, p_rate_ppm integer)
RETURNS integer
LANGUAGE plpgsql
IMMUTABLE
AS $fn$
BEGIN
    IF p_regime = 'FRANCHISE_EN_BASE' THEN
        IF p_rate_ppm IS NOT NULL THEN
            RAISE EXCEPTION 'La franchise en base n''est pas un taux de TVA' USING ERRCODE = '22023';
        END IF;
        RETURN NULL;
    END IF;
    RETURN p_rate_ppm;
END
$fn$;

CREATE OR REPLACE FUNCTION public.lyann_fee_documents_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $fn$
DECLARE
    v_pay public.payments;
    v_previous bigint;
    v_original public.lyann_fee_documents;
BEGIN
    IF TG_OP <> 'INSERT' THEN
        RAISE EXCEPTION 'Un document émis est immuable. Un remboursement produit un avoir.' USING ERRCODE = '42501';
    END IF;
    IF NEW.stripe_mode IS DISTINCT FROM 'test' OR NEW.accounting_value IS DISTINCT FROM false THEN
        RAISE EXCEPTION 'Émission comptable Live désactivée' USING ERRCODE = '42501';
    END IF;
    IF NEW.einvoice_status IS DISTINCT FROM 'not_issued' THEN
        RAISE EXCEPTION 'Facturation électronique non émise' USING ERRCODE = '42501';
    END IF;
    IF NEW.tax_regime = 'FRANCHISE_EN_BASE' AND (NEW.vat_rate_ppm IS NOT NULL OR NEW.vat_cents IS NOT NULL) THEN
        RAISE EXCEPTION 'La franchise en base n''est pas un taux de TVA' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO v_pay FROM public.payments WHERE id = NEW.payment_id;
    IF NOT FOUND OR v_pay.stripe_funds IS DISTINCT FROM 'test' THEN
        RAISE EXCEPTION 'Seule une transaction Test peut produire un document de test' USING ERRCODE = '42501';
    END IF;
    IF NEW.fee_policy_version IS DISTINCT FROM v_pay.fee_policy_version THEN
        RAISE EXCEPTION 'La version tarifaire doit être celle enregistrée sur la transaction' USING ERRCODE = '42501';
    END IF;
    IF v_pay.payment_status NOT IN ('SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED', 'DISPUTED') THEN
        RAISE EXCEPTION 'Cette transaction n’a pas de document à émettre' USING ERRCODE = '42501';
    END IF;

    IF NEW.kind = 'customer_fee' THEN
        IF NEW.amount_cents IS DISTINCT FROM v_pay.customer_fee_cents
           OR NEW.covered_cents IS DISTINCT FROM v_pay.customer_fee_cents
           OR NEW.billed_user_id IS DISTINCT FROM v_pay.requester_id
           OR NEW.role IS DISTINCT FROM 'requester' THEN
            RAISE EXCEPTION 'Le montant des frais doit être celui enregistré' USING ERRCODE = '42501';
        END IF;
    ELSIF NEW.kind = 'provider_commission' THEN
        IF NEW.amount_cents IS DISTINCT FROM v_pay.provider_fee_cents
           OR NEW.covered_cents IS DISTINCT FROM v_pay.provider_fee_cents
           OR NEW.billed_user_id IS DISTINCT FROM v_pay.provider_id
           OR NEW.role IS DISTINCT FROM 'provider' THEN
            RAISE EXCEPTION 'Le montant de la commission doit être celui enregistré' USING ERRCODE = '42501';
        END IF;
    ELSIF NEW.kind = 'credit_customer_fee' THEN
        SELECT COALESCE(MAX(covered_cents), 0) INTO v_previous
          FROM public.lyann_fee_documents
         WHERE payment_id = NEW.payment_id AND kind = NEW.kind;
        SELECT * INTO v_original FROM public.lyann_fee_documents WHERE id = NEW.original_id;
        IF v_original.payment_id IS DISTINCT FROM NEW.payment_id OR v_original.kind IS DISTINCT FROM 'customer_fee' THEN
            RAISE EXCEPTION 'L’avoir doit viser la facture de frais de la même transaction' USING ERRCODE = '42501';
        END IF;
        IF NEW.covered_cents IS DISTINCT FROM v_pay.customer_fee_refunded_cents
           OR NEW.amount_cents IS DISTINCT FROM (NEW.covered_cents - v_previous)
           OR NEW.billed_user_id IS DISTINCT FROM v_pay.requester_id THEN
            RAISE EXCEPTION 'L’avoir doit reprendre les frais remboursés enregistrés' USING ERRCODE = '42501';
        END IF;
    ELSIF NEW.kind = 'credit_provider_commission' THEN
        SELECT COALESCE(MAX(covered_cents), 0) INTO v_previous
          FROM public.lyann_fee_documents
         WHERE payment_id = NEW.payment_id AND kind = NEW.kind;
        SELECT * INTO v_original FROM public.lyann_fee_documents WHERE id = NEW.original_id;
        IF v_original.payment_id IS DISTINCT FROM NEW.payment_id OR v_original.kind IS DISTINCT FROM 'provider_commission' THEN
            RAISE EXCEPTION 'L’avoir doit viser la facture de commission de la même transaction' USING ERRCODE = '42501';
        END IF;
        IF NEW.covered_cents IS DISTINCT FROM v_pay.provider_fee_reversed_cents
           OR NEW.amount_cents IS DISTINCT FROM (NEW.covered_cents - v_previous)
           OR NEW.billed_user_id IS DISTINCT FROM v_pay.provider_id THEN
            RAISE EXCEPTION 'L’avoir doit reprendre la commission reversée enregistrée' USING ERRCODE = '42501';
        END IF;
    END IF;
    RETURN NEW;
END
$fn$;

CREATE OR REPLACE FUNCTION public.lyann_sync_my_fee_documents()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
    v_uid uuid := auth.uid();
    v_pay public.payments;
    v_created integer := 0;
    v_territory text;
    v_vat integer;
    v_basis text;
    v_regime text;
    v_mention text;
    v_issuer jsonb := jsonb_build_object(
        'name', 'YOYOOTT',
        'legal_form', 'SASU',
        'address', '34 avenue des Champs-Élysées, 75008 Paris, France',
        'siren', '914 471 040',
        'siret', '914 471 040 00016',
        'vat_number', 'FR59 914471040',
        'rcs', 'RCS Paris',
        'mediator', 'CM2C, 49 rue de Ponthieu, 75008 Paris, www.cm2c.net'
    );
    v_original uuid;
    v_original_regime text;
    v_original_mention text;
    v_previous bigint;
    v_delta bigint;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Non authentifié' USING ERRCODE = '42501';
    END IF;

    FOR v_pay IN
        SELECT * FROM public.payments
         WHERE stripe_funds = 'test'
           AND payment_status IN ('SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED', 'DISPUTED')
           AND (requester_id = v_uid OR provider_id = v_uid)
         ORDER BY created_at, id
    LOOP
        v_regime := public.lyann_tax_regime_at(v_pay.created_at);
        v_mention := public.lyann_vat_mention(v_pay.created_at, v_regime);

        IF COALESCE(v_pay.customer_fee_cents, 0) > 0
           AND NOT EXISTS (
               SELECT 1 FROM public.lyann_fee_documents
                WHERE payment_id = v_pay.id AND kind = 'customer_fee'
           ) THEN
            v_territory := NULL;
            v_vat := NULL;
            v_basis := NULL;
            SELECT public.lyann_fee_territory(territory) INTO v_territory
              FROM public.profiles WHERE id = v_pay.requester_id;
            SELECT rate_ppm, basis INTO v_vat, v_basis
              FROM public.lyann_vat_settings
             WHERE territory = v_territory AND validated_at IS NOT NULL;
            v_vat := public.lyann_fee_vat_for_regime(v_regime, CASE WHEN v_basis IS NULL THEN NULL ELSE v_vat END);
            INSERT INTO public.lyann_fee_documents (
                payment_id, billed_user_id, role, kind, stripe_mode, accounting_value, number,
                fee_policy_version, amount_cents, covered_cents, territory, vat_rate_ppm, vat_cents,
                tax_regime, vat_mention, einvoice_status, issuer, label
            ) VALUES (
                v_pay.id, v_pay.requester_id, 'requester', 'customer_fee', 'test', false,
                public.lyann_next_test_fee_document_number(), v_pay.fee_policy_version,
                v_pay.customer_fee_cents, v_pay.customer_fee_cents, v_territory,
                v_vat,
                public.lyann_fee_vat_cents(v_pay.customer_fee_cents, v_vat, v_basis),
                v_regime, v_mention, 'not_issued',
                v_issuer, 'Facture des frais LYANN'
            );
            v_created := v_created + 1;
        END IF;

        IF COALESCE(v_pay.provider_fee_cents, 0) > 0
           AND NOT EXISTS (
               SELECT 1 FROM public.lyann_fee_documents
                WHERE payment_id = v_pay.id AND kind = 'provider_commission'
           ) THEN
            v_territory := NULL;
            v_vat := NULL;
            v_basis := NULL;
            SELECT public.lyann_fee_territory(territory) INTO v_territory
              FROM public.profiles WHERE id = v_pay.provider_id;
            SELECT rate_ppm, basis INTO v_vat, v_basis
              FROM public.lyann_vat_settings
             WHERE territory = v_territory AND validated_at IS NOT NULL;
            v_vat := public.lyann_fee_vat_for_regime(v_regime, CASE WHEN v_basis IS NULL THEN NULL ELSE v_vat END);
            INSERT INTO public.lyann_fee_documents (
                payment_id, billed_user_id, role, kind, stripe_mode, accounting_value, number,
                fee_policy_version, amount_cents, covered_cents, territory, vat_rate_ppm, vat_cents,
                tax_regime, vat_mention, einvoice_status, issuer, label
            ) VALUES (
                v_pay.id, v_pay.provider_id, 'provider', 'provider_commission', 'test', false,
                public.lyann_next_test_fee_document_number(), v_pay.fee_policy_version,
                v_pay.provider_fee_cents, v_pay.provider_fee_cents, v_territory,
                v_vat,
                public.lyann_fee_vat_cents(v_pay.provider_fee_cents, v_vat, v_basis),
                v_regime, v_mention, 'not_issued',
                v_issuer, 'Facture de commission LYANN'
            );
            v_created := v_created + 1;
        END IF;

        IF COALESCE(v_pay.customer_fee_refunded_cents, 0) > 0 THEN
            v_territory := NULL;
            v_original := NULL;
            v_original_regime := NULL;
            v_original_mention := NULL;
            SELECT public.lyann_fee_territory(territory) INTO v_territory
              FROM public.profiles WHERE id = v_pay.requester_id;
            SELECT id, tax_regime, vat_mention INTO v_original, v_original_regime, v_original_mention
              FROM public.lyann_fee_documents
             WHERE payment_id = v_pay.id AND kind = 'customer_fee';
            SELECT COALESCE(MAX(covered_cents), 0) INTO v_previous
              FROM public.lyann_fee_documents
             WHERE payment_id = v_pay.id AND kind = 'credit_customer_fee';
            v_delta := v_pay.customer_fee_refunded_cents - v_previous;
            IF v_original IS NOT NULL AND v_delta > 0 THEN
                INSERT INTO public.lyann_fee_documents (
                    payment_id, billed_user_id, role, kind, stripe_mode, accounting_value, number,
                    fee_policy_version, amount_cents, covered_cents, original_id, territory,
                    tax_regime, vat_mention, einvoice_status, issuer, label
                ) VALUES (
                    v_pay.id, v_pay.requester_id, 'requester', 'credit_customer_fee', 'test', false,
                    public.lyann_next_test_fee_document_number(), v_pay.fee_policy_version,
                    v_delta, v_pay.customer_fee_refunded_cents, v_original, v_territory,
                    v_original_regime, v_original_mention, 'not_issued', v_issuer,
                    'Avoir sur les frais LYANN'
                );
                v_created := v_created + 1;
            END IF;
        END IF;

        IF COALESCE(v_pay.provider_fee_reversed_cents, 0) > 0 THEN
            v_territory := NULL;
            v_original := NULL;
            v_original_regime := NULL;
            v_original_mention := NULL;
            SELECT public.lyann_fee_territory(territory) INTO v_territory
              FROM public.profiles WHERE id = v_pay.provider_id;
            SELECT id, tax_regime, vat_mention INTO v_original, v_original_regime, v_original_mention
              FROM public.lyann_fee_documents
             WHERE payment_id = v_pay.id AND kind = 'provider_commission';
            SELECT COALESCE(MAX(covered_cents), 0) INTO v_previous
              FROM public.lyann_fee_documents
             WHERE payment_id = v_pay.id AND kind = 'credit_provider_commission';
            v_delta := v_pay.provider_fee_reversed_cents - v_previous;
            IF v_original IS NOT NULL AND v_delta > 0 THEN
                INSERT INTO public.lyann_fee_documents (
                    payment_id, billed_user_id, role, kind, stripe_mode, accounting_value, number,
                    fee_policy_version, amount_cents, covered_cents, original_id, territory,
                    tax_regime, vat_mention, einvoice_status, issuer, label
                ) VALUES (
                    v_pay.id, v_pay.provider_id, 'provider', 'credit_provider_commission', 'test', false,
                    public.lyann_next_test_fee_document_number(), v_pay.fee_policy_version,
                    v_delta, v_pay.provider_fee_reversed_cents, v_original, v_territory,
                    v_original_regime, v_original_mention, 'not_issued', v_issuer,
                    'Avoir sur la commission LYANN'
                );
                v_created := v_created + 1;
            END IF;
        END IF;
    END LOOP;

    RETURN jsonb_build_object('created', v_created, 'test_only', true, 'accounting_value', false);
END
$fn$;

CREATE OR REPLACE FUNCTION public.lyann_fee_turnover_alerts(p_year integer)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
    v_live bigint;
    v_test bigint;
    v_unidentified bigint;
BEGIN
    IF p_year < 2023 OR p_year > EXTRACT(YEAR FROM now())::integer + 1 THEN
        RAISE EXCEPTION 'Année indisponible' USING ERRCODE = '22023';
    END IF;
    SELECT
        COALESCE(SUM(net) FILTER (WHERE funds = 'live'), 0),
        COALESCE(SUM(net) FILTER (WHERE funds = 'test'), 0),
        COALESCE(SUM(net) FILTER (WHERE funds = 'unidentified'), 0)
      INTO v_live, v_test, v_unidentified
      FROM (
        SELECT
            CASE
                WHEN stripe_funds = 'live' THEN 'live'
                WHEN stripe_funds = 'test' THEN 'test'
                ELSE 'unidentified'
            END AS funds,
            GREATEST(COALESCE(customer_fee_cents, 0) - COALESCE(customer_fee_refunded_cents, 0), 0)
            + GREATEST(COALESCE(provider_fee_cents, 0) - COALESCE(provider_fee_reversed_cents, 0), 0) AS net
          FROM public.payments
         WHERE payment_status IN ('SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED', 'DISPUTED')
           AND EXTRACT(YEAR FROM created_at AT TIME ZONE 'Europe/Paris')::integer = p_year
      ) rows;
    RETURN jsonb_build_object(
        'year', p_year,
        'scope', 'lyann_fees_and_commissions',
        'covers_other_yoyoott_activities', false,
        'live_cents', v_live,
        'test_cents_excluded', v_test,
        'unidentified_cents_excluded', v_unidentified,
        'thresholds_cents', (
            SELECT COALESCE(jsonb_agg(amount_cents ORDER BY amount_cents), '[]'::jsonb)
              FROM public.lyann_fee_turnover_thresholds
        ),
        'reached_cents', (
            SELECT COALESCE(jsonb_agg(amount_cents ORDER BY amount_cents), '[]'::jsonb)
              FROM public.lyann_fee_turnover_thresholds
             WHERE amount_cents <= v_live
        ),
        'notice', 'Ces alertes portent seulement sur les frais et commissions enregistrés dans LYANN. Elles ne couvrent pas les autres activités de YOYOOTT.'
    );
END
$fn$;

CREATE OR REPLACE FUNCTION public.lyann_fee_einvoice_readiness(p_document uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
    v_doc public.lyann_fee_documents;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Non authentifié' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO v_doc FROM public.lyann_fee_documents WHERE id = p_document;
    IF v_doc.id IS NULL OR v_doc.billed_user_id IS DISTINCT FROM auth.uid() THEN
        RAISE EXCEPTION 'Document introuvable' USING ERRCODE = '42501';
    END IF;
    RETURN jsonb_build_object(
        'ready', false,
        'issued', false,
        'status', 'not_issued',
        'accounting_value', false,
        'tax_regime', v_doc.tax_regime,
        'vat_mention', v_doc.vat_mention,
        'amount_cents', v_doc.amount_cents,
        'seller_siren', v_doc.issuer->>'siren'
    );
END
$fn$;

REVOKE ALL ON public.lyann_tax_regimes FROM PUBLIC, anon;
REVOKE ALL ON public.lyann_fee_turnover_thresholds FROM PUBLIC, anon;
GRANT SELECT ON public.lyann_tax_regimes TO authenticated;
GRANT SELECT ON public.lyann_fee_turnover_thresholds TO authenticated;
REVOKE ALL ON FUNCTION public.lyann_guard_tax_regime() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lyann_fee_turnover_alerts(integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lyann_tax_regime_at(timestamptz) TO authenticated;
GRANT EXECUTE ON FUNCTION public.lyann_vat_mention(timestamptz, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.lyann_fee_vat_for_regime(text, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.lyann_fee_einvoice_readiness(uuid) TO authenticated;
