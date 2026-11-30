-- Factures des frais et commissions LYANN.
-- Lit uniquement les centimes déjà enregistrés sur payments.
-- N'écrit jamais dans payments, quotes, missions, ni dans le moteur de frais.
-- Une transaction Test ne peut pas produire de facture comptable.
-- L'émission Live est refusée. Aucun taux de TVA n'est fixé ici.

CREATE TABLE public.lyann_vat_settings (
    territory text PRIMARY KEY,
    rate_ppm integer,
    basis text,
    validated_at timestamptz,
    note text NOT NULL DEFAULT 'Taux non fixé. En attente de validation par l’expert-comptable.',
    CHECK (territory IN ('guadeloupe', 'martinique', 'guyane', 'reunion', 'saint-martin')),
    CHECK (basis IS NULL OR basis IN ('included', 'excluded')),
    CHECK (
        (rate_ppm IS NULL AND validated_at IS NULL AND basis IS NULL)
        OR (rate_ppm IS NOT NULL AND rate_ppm >= 0 AND rate_ppm <= 1000000 AND validated_at IS NOT NULL AND basis IN ('included', 'excluded'))
    )
);

INSERT INTO public.lyann_vat_settings (territory)
VALUES ('guadeloupe'), ('martinique'), ('guyane'), ('reunion'), ('saint-martin');

CREATE TABLE public.lyann_fee_document_counters (
    stripe_mode text PRIMARY KEY CHECK (stripe_mode IN ('test', 'live')),
    last_number bigint NOT NULL CHECK (last_number >= 0)
);

INSERT INTO public.lyann_fee_document_counters (stripe_mode, last_number)
VALUES ('test', 0), ('live', 0);

CREATE TABLE public.lyann_fee_documents (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    payment_id uuid NOT NULL REFERENCES public.payments (id),
    billed_user_id uuid NOT NULL,
    role text NOT NULL CHECK (role IN ('requester', 'provider')),
    kind text NOT NULL CHECK (kind IN ('customer_fee', 'provider_commission', 'credit_customer_fee', 'credit_provider_commission')),
    stripe_mode text NOT NULL CHECK (stripe_mode = 'test'),
    accounting_value boolean NOT NULL CHECK (accounting_value = false),
    number text NOT NULL UNIQUE CHECK (number ~ '^LYANN-TEST-[0-9]{4}-[0-9]{6}$'),
    fee_policy_version text NOT NULL,
    amount_cents bigint NOT NULL CHECK (amount_cents > 0),
    covered_cents bigint NOT NULL CHECK (covered_cents > 0),
    original_id uuid REFERENCES public.lyann_fee_documents (id),
    territory text,
    vat_rate_ppm integer,
    vat_cents bigint,
    issuer jsonb NOT NULL,
    label text NOT NULL,
    notice text NOT NULL DEFAULT 'DOCUMENT DE TEST — SANS VALEUR COMPTABLE',
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (
        (kind IN ('credit_customer_fee', 'credit_provider_commission') AND original_id IS NOT NULL)
        OR (kind IN ('customer_fee', 'provider_commission') AND original_id IS NULL)
    ),
    CHECK (
        (vat_rate_ppm IS NULL AND vat_cents IS NULL)
        OR (vat_rate_ppm IS NOT NULL AND vat_cents IS NOT NULL AND vat_cents >= 0)
    ),
    UNIQUE (payment_id, kind, covered_cents)
);

CREATE INDEX lyann_fee_documents_billed_idx ON public.lyann_fee_documents (billed_user_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.lyann_fee_territory(p_value text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_temp
AS $fn$
    SELECT CASE
        WHEN lower(btrim(COALESCE(p_value, ''))) IN ('guadeloupe', 'guadeloupe (971)', '971') THEN 'guadeloupe'
        WHEN lower(btrim(COALESCE(p_value, ''))) IN ('martinique', 'martinique (972)', '972') THEN 'martinique'
        WHEN lower(btrim(COALESCE(p_value, ''))) IN ('guyane', 'guyane (973)', 'guyane française', '973') THEN 'guyane'
        WHEN lower(btrim(COALESCE(p_value, ''))) IN ('reunion', 'la réunion', 'la reunion', 'réunion', '974') THEN 'reunion'
        WHEN lower(btrim(COALESCE(p_value, ''))) IN ('saint-martin', 'saint martin', '978') THEN 'saint-martin'
        ELSE NULL
    END;
$fn$;

CREATE OR REPLACE FUNCTION public.lyann_fee_vat_cents(p_amount bigint, p_rate_ppm integer, p_basis text)
RETURNS bigint
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $fn$
BEGIN
    IF p_amount IS NULL OR p_amount <= 0 OR p_rate_ppm IS NULL OR p_basis IS NULL THEN
        RETURN NULL;
    END IF;
    IF p_basis = 'excluded' THEN
        RETURN ((p_amount * p_rate_ppm) + 500000) / 1000000;
    END IF;
    IF p_basis = 'included' THEN
        RETURN p_amount - (((p_amount * 1000000) + ((1000000 + p_rate_ppm) / 2)) / (1000000 + p_rate_ppm));
    END IF;
    RETURN NULL;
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

DROP TRIGGER IF EXISTS trg_lyann_fee_documents_guard ON public.lyann_fee_documents;
CREATE TRIGGER trg_lyann_fee_documents_guard
    BEFORE INSERT OR UPDATE OR DELETE ON public.lyann_fee_documents
    FOR EACH ROW EXECUTE FUNCTION public.lyann_fee_documents_guard();

CREATE OR REPLACE FUNCTION public.lyann_next_test_fee_document_number()
RETURNS text
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $fn$
DECLARE
    v_number bigint;
BEGIN
    UPDATE public.lyann_fee_document_counters
       SET last_number = last_number + 1
     WHERE stripe_mode = 'test'
     RETURNING last_number INTO v_number;
    IF v_number IS NULL THEN
        RAISE EXCEPTION 'Numérotation de test indisponible' USING ERRCODE = '42501';
    END IF;
    RETURN 'LYANN-TEST-' || to_char(now(), 'YYYY') || '-' || lpad(v_number::text, 6, '0');
END
$fn$;

CREATE OR REPLACE FUNCTION public.lyann_issue_live_fee_documents()
RETURNS void
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $fn$
BEGIN
    RAISE EXCEPTION 'Émission comptable Live désactivée' USING ERRCODE = '42501';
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
    v_issuer jsonb := jsonb_build_object(
        'name', 'YOYOOTT',
        'legal_form', 'SASU',
        'address', '34 avenue des Champs-Élysées, 75008 Paris, France',
        'siren', '914 471 040',
        'siret', '914 471 040 00016',
        'vat_number', 'FR59 914471040',
        'rcs', 'RCS Paris'
    );
    v_original uuid;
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
            INSERT INTO public.lyann_fee_documents (
                payment_id, billed_user_id, role, kind, stripe_mode, accounting_value, number,
                fee_policy_version, amount_cents, covered_cents, territory, vat_rate_ppm, vat_cents, issuer, label
            ) VALUES (
                v_pay.id, v_pay.requester_id, 'requester', 'customer_fee', 'test', false,
                public.lyann_next_test_fee_document_number(), v_pay.fee_policy_version,
                v_pay.customer_fee_cents, v_pay.customer_fee_cents, v_territory,
                CASE WHEN v_basis IS NULL THEN NULL ELSE v_vat END,
                public.lyann_fee_vat_cents(v_pay.customer_fee_cents, CASE WHEN v_basis IS NULL THEN NULL ELSE v_vat END, v_basis),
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
            INSERT INTO public.lyann_fee_documents (
                payment_id, billed_user_id, role, kind, stripe_mode, accounting_value, number,
                fee_policy_version, amount_cents, covered_cents, territory, vat_rate_ppm, vat_cents, issuer, label
            ) VALUES (
                v_pay.id, v_pay.provider_id, 'provider', 'provider_commission', 'test', false,
                public.lyann_next_test_fee_document_number(), v_pay.fee_policy_version,
                v_pay.provider_fee_cents, v_pay.provider_fee_cents, v_territory,
                CASE WHEN v_basis IS NULL THEN NULL ELSE v_vat END,
                public.lyann_fee_vat_cents(v_pay.provider_fee_cents, CASE WHEN v_basis IS NULL THEN NULL ELSE v_vat END, v_basis),
                v_issuer, 'Facture de commission LYANN'
            );
            v_created := v_created + 1;
        END IF;

        IF COALESCE(v_pay.customer_fee_refunded_cents, 0) > 0 THEN
            v_territory := NULL;
            v_original := NULL;
            SELECT public.lyann_fee_territory(territory) INTO v_territory
              FROM public.profiles WHERE id = v_pay.requester_id;
            SELECT id INTO v_original FROM public.lyann_fee_documents
             WHERE payment_id = v_pay.id AND kind = 'customer_fee';
            SELECT COALESCE(MAX(covered_cents), 0) INTO v_previous
              FROM public.lyann_fee_documents
             WHERE payment_id = v_pay.id AND kind = 'credit_customer_fee';
            v_delta := v_pay.customer_fee_refunded_cents - v_previous;
            IF v_original IS NOT NULL AND v_delta > 0 THEN
                INSERT INTO public.lyann_fee_documents (
                    payment_id, billed_user_id, role, kind, stripe_mode, accounting_value, number,
                    fee_policy_version, amount_cents, covered_cents, original_id, territory, issuer, label
                ) VALUES (
                    v_pay.id, v_pay.requester_id, 'requester', 'credit_customer_fee', 'test', false,
                    public.lyann_next_test_fee_document_number(), v_pay.fee_policy_version,
                    v_delta, v_pay.customer_fee_refunded_cents, v_original, v_territory, v_issuer,
                    'Avoir sur les frais LYANN'
                );
                v_created := v_created + 1;
            END IF;
        END IF;

        IF COALESCE(v_pay.provider_fee_reversed_cents, 0) > 0 THEN
            v_territory := NULL;
            v_original := NULL;
            SELECT public.lyann_fee_territory(territory) INTO v_territory
              FROM public.profiles WHERE id = v_pay.provider_id;
            SELECT id INTO v_original FROM public.lyann_fee_documents
             WHERE payment_id = v_pay.id AND kind = 'provider_commission';
            SELECT COALESCE(MAX(covered_cents), 0) INTO v_previous
              FROM public.lyann_fee_documents
             WHERE payment_id = v_pay.id AND kind = 'credit_provider_commission';
            v_delta := v_pay.provider_fee_reversed_cents - v_previous;
            IF v_original IS NOT NULL AND v_delta > 0 THEN
                INSERT INTO public.lyann_fee_documents (
                    payment_id, billed_user_id, role, kind, stripe_mode, accounting_value, number,
                    fee_policy_version, amount_cents, covered_cents, original_id, territory, issuer, label
                ) VALUES (
                    v_pay.id, v_pay.provider_id, 'provider', 'credit_provider_commission', 'test', false,
                    public.lyann_next_test_fee_document_number(), v_pay.fee_policy_version,
                    v_delta, v_pay.provider_fee_reversed_cents, v_original, v_territory, v_issuer,
                    'Avoir sur la commission LYANN'
                );
                v_created := v_created + 1;
            END IF;
        END IF;
    END LOOP;

    RETURN jsonb_build_object('created', v_created, 'test_only', true, 'accounting_value', false);
END
$fn$;

ALTER TABLE public.lyann_vat_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lyann_fee_document_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lyann_fee_documents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lyann_fee_documents FORCE ROW LEVEL SECURITY;

REVOKE ALL ON public.lyann_vat_settings FROM PUBLIC, anon;
REVOKE ALL ON public.lyann_fee_document_counters FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.lyann_fee_documents FROM PUBLIC, anon;
GRANT SELECT ON public.lyann_vat_settings TO authenticated;
GRANT SELECT ON public.lyann_fee_documents TO authenticated;

DROP POLICY IF EXISTS lyann_vat_settings_read ON public.lyann_vat_settings;
CREATE POLICY lyann_vat_settings_read ON public.lyann_vat_settings
    FOR SELECT TO authenticated USING (true);

DROP POLICY IF EXISTS lyann_fee_documents_read ON public.lyann_fee_documents;
CREATE POLICY lyann_fee_documents_read ON public.lyann_fee_documents
    FOR SELECT TO authenticated USING (billed_user_id = auth.uid());

REVOKE ALL ON FUNCTION public.lyann_sync_my_fee_documents() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lyann_sync_my_fee_documents() TO authenticated;
REVOKE ALL ON FUNCTION public.lyann_issue_live_fee_documents() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lyann_issue_live_fee_documents() TO authenticated;
REVOKE ALL ON FUNCTION public.lyann_next_test_fee_document_number() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lyann_fee_documents_guard() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lyann_fee_territory(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.lyann_fee_vat_cents(bigint, integer, text) TO authenticated;
