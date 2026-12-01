-- Simulation d’annulation et de rétractation avant démarrage.
-- Aucune écriture dans payments, milestones, quotes ou Stripe.
-- Le client ne choisit pas l’horodatage.

CREATE TABLE IF NOT EXISTS public.lyann_cancellation_declarations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    payment_id uuid NOT NULL REFERENCES public.payments (id),
    actor_id uuid NOT NULL REFERENCES public.profiles (id),
    kind text NOT NULL,
    contract_kind text NOT NULL,
    snapshot jsonb NOT NULL,
    declared_at timestamptz NOT NULL DEFAULT now(),
    CHECK (kind IN ('ordinary_before_start', 'legal_withdrawal', 'early_execution')),
    CHECK (contract_kind IN ('peer', 'professional_consumer', 'professional_requester', 'unspecified'))
);

COMMENT ON TABLE public.lyann_cancellation_declarations IS
    'Preuve horodatée d’une demande. Ne déclenche aucun remboursement.';

REVOKE ALL ON public.lyann_cancellation_declarations FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.lyann_cancellation_declarations TO authenticated;

CREATE OR REPLACE FUNCTION public.lyann_guard_cancellation_declaration()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $fn$
BEGIN
    IF TG_OP = 'INSERT' AND current_setting('lyann.cancellation_record', true) IS DISTINCT FROM 'on' THEN
        RAISE EXCEPTION 'Enregistrement direct refusé' USING ERRCODE = '42501';
    END IF;
    IF TG_OP <> 'INSERT' THEN
        RAISE EXCEPTION 'Une déclaration conservée ne se modifie pas' USING ERRCODE = '42501';
    END IF;
    IF NEW.declared_at IS NULL THEN
        NEW.declared_at := now();
    END IF;
    RETURN NEW;
END
$fn$;

DROP TRIGGER IF EXISTS trg_lyann_guard_cancellation_declaration ON public.lyann_cancellation_declarations;
CREATE TRIGGER trg_lyann_guard_cancellation_declaration
    BEFORE INSERT OR UPDATE OR DELETE ON public.lyann_cancellation_declarations
    FOR EACH ROW EXECUTE FUNCTION public.lyann_guard_cancellation_declaration();

CREATE OR REPLACE FUNCTION public.lyann_cancellation_contract(p_provider text, p_requester text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $fn$
    SELECT CASE
        WHEN p_provider IN ('individual', 'professional') AND p_requester IN ('individual', 'professional') THEN
            CASE
                WHEN p_provider = 'individual' AND p_requester = 'individual' THEN 'peer'
                WHEN p_provider = 'professional' AND p_requester = 'individual' THEN 'professional_consumer'
                ELSE 'professional_requester'
            END
        ELSE 'unspecified'
    END;
$fn$;

CREATE OR REPLACE FUNCTION public.lyann_simulate_cancellation(p_payment uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
    v_uid uuid := auth.uid();
    v_payment public.payments;
    v_status text;
    v_provider text;
    v_requester text;
    v_contract text;
    v_started boolean;
    v_consistent boolean;
    v_service bigint;
    v_fee bigint;
    v_total bigint;
    v_refunded_total bigint;
    v_refunded_fee bigint;
    v_remaining_service bigint;
    v_remaining_fee bigint;
    v_remaining_total bigint;
    v_early timestamptz;
    v_ordinary jsonb;
    v_withdrawal jsonb;
BEGIN
    IF v_uid IS NULL THEN
        RAISE EXCEPTION 'Non authentifié' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO v_payment FROM public.payments WHERE id = p_payment;
    IF v_payment.id IS NULL OR v_uid NOT IN (v_payment.requester_id, v_payment.provider_id) THEN
        RAISE EXCEPTION 'Paiement introuvable' USING ERRCODE = '42501';
    END IF;
    SELECT status INTO v_status FROM public.milestones WHERE id = v_payment.milestone_id;
    SELECT legal_status INTO v_provider FROM public.profiles WHERE id = v_payment.provider_id;
    SELECT legal_status INTO v_requester FROM public.profiles WHERE id = v_payment.requester_id;
    v_contract := public.lyann_cancellation_contract(v_provider, v_requester);
    SELECT max(declared_at) INTO v_early
      FROM public.lyann_cancellation_declarations
     WHERE payment_id = p_payment AND kind = 'early_execution';
    v_started := upper(COALESCE(v_status, '')) NOT IN ('FUNDED', 'PENDING');
    IF v_started THEN
        RETURN jsonb_build_object(
            'regime', 'existing_after_start',
            'executed', false,
            'stripe_refund', false,
            'contract', v_contract,
            'intermediation', 'lyann',
            'milestone_status', v_status,
            'simulated_refund_cents', NULL,
            'automatic_refund', false,
            'early_execution_at', v_early,
            'prorata', false
        );
    END IF;
    v_service := v_payment.service_amount_cents;
    v_fee := v_payment.customer_fee_cents;
    v_total := v_payment.customer_total_cents;
    v_refunded_total := COALESCE(v_payment.amount_refunded_cents, 0);
    v_refunded_fee := COALESCE(v_payment.customer_fee_refunded_cents, 0);
    v_consistent := v_service IS NOT NULL AND v_fee IS NOT NULL AND v_total IS NOT NULL
        AND v_service >= 0 AND v_fee >= 0 AND v_total >= 0
        AND v_refunded_total >= 0 AND v_refunded_fee >= 0
        AND v_total = v_service + v_fee
        AND v_refunded_fee <= v_fee
        AND v_refunded_total >= v_refunded_fee
        AND v_refunded_total <= v_total;
    IF NOT v_consistent THEN
        RETURN jsonb_build_object(
            'regime', 'before_start', 'executed', false, 'stripe_refund', false,
            'contract', v_contract, 'intermediation', 'lyann', 'milestone_status', v_status,
            'consistent', false, 'early_execution_at', v_early, 'prorata', false,
            'fee_decision', 'not_recorded', 'decided_refund_cents', NULL, 'automatic_refund', false,
            'ordinary', jsonb_build_object('applies_when', 'fee_retention_authorized', 'simulated_refund_cents', NULL),
            'legal_withdrawal', jsonb_build_object('applies_when', 'fee_refund_mandatory', 'simulated_refund_cents', NULL, 'prorata', false)
        );
    END IF;
    v_remaining_service := v_service - (v_refunded_total - v_refunded_fee);
    v_remaining_fee := v_fee - v_refunded_fee;
    v_remaining_total := v_total - v_refunded_total;
    v_ordinary := jsonb_build_object(
        'applies_when', 'fee_retention_authorized',
        'service_refund_cents', v_remaining_service,
        'fees_retained_cents', v_remaining_fee,
        'fee_refund_cents', 0,
        'simulated_refund_cents', v_remaining_service
    );
    v_withdrawal := jsonb_build_object(
        'applies_when', 'fee_refund_mandatory',
        'service_refund_cents', v_remaining_service,
        'fee_refund_cents', v_remaining_fee,
        'simulated_refund_cents', v_remaining_total,
        'early_execution', v_early IS NOT NULL,
        'prorata', false
    );
    RETURN jsonb_build_object(
        'regime', 'before_start',
        'executed', false,
        'stripe_refund', false,
        'automatic_refund', false,
        'contract', v_contract,
        'intermediation', 'lyann',
        'milestone_status', v_status,
        'consistent', true,
        'fee_decision', 'not_recorded',
        'decided_refund_cents', NULL,
        'early_execution_at', v_early,
        'prorata', false,
        'ordinary', v_ordinary,
        'legal_withdrawal', v_withdrawal
    );
END
$fn$;

CREATE OR REPLACE FUNCTION public.lyann_record_cancellation_declaration(p_payment uuid, p_kind text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
    v_uid uuid := auth.uid();
    v_snapshot jsonb;
    v_id uuid;
    v_at timestamptz;
BEGIN
    IF p_kind NOT IN ('ordinary_before_start', 'legal_withdrawal', 'early_execution') THEN
        RAISE EXCEPTION 'Demande inconnue' USING ERRCODE = '22023';
    END IF;
    v_snapshot := public.lyann_simulate_cancellation(p_payment);
    IF v_snapshot->>'regime' IS DISTINCT FROM 'before_start' THEN
        RAISE EXCEPTION 'Après le démarrage, la demande déjà prévue s’applique' USING ERRCODE = '42501';
    END IF;
    IF v_snapshot->>'automatic_refund' IS DISTINCT FROM 'false'
       OR v_snapshot->>'stripe_refund' IS DISTINCT FROM 'false' THEN
        RAISE EXCEPTION 'Un remboursement automatique est interdit' USING ERRCODE = '42501';
    END IF;
    PERFORM set_config('lyann.cancellation_record', 'on', true);
    INSERT INTO public.lyann_cancellation_declarations (payment_id, actor_id, kind, contract_kind, snapshot)
    VALUES (p_payment, v_uid, p_kind, v_snapshot->>'contract', v_snapshot)
    RETURNING id, declared_at INTO v_id, v_at;
    PERFORM set_config('lyann.cancellation_record', 'off', true);
    RETURN jsonb_build_object(
        'id', v_id,
        'declared_at', v_at,
        'kind', p_kind,
        'executed', false,
        'stripe_refund', false,
        'snapshot', v_snapshot
    );
END
$fn$;

CREATE OR REPLACE FUNCTION public.lyann_my_cancellation_preview()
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
    RETURN COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
            'payment_id', p.id,
            'title', COALESCE(m.title, 'Prestation'),
            'milestone_status', m.status,
            'simulation', public.lyann_simulate_cancellation(p.id)
        ) ORDER BY p.created_at DESC)
          FROM (
            SELECT id, created_at
              FROM public.payments
             WHERE requester_id = v_uid
               AND payment_status = 'SUCCEEDED'
               AND EXISTS (
                   SELECT 1 FROM public.milestones milestone
                    WHERE milestone.id = payments.milestone_id
                      AND milestone.status IN ('FUNDED', 'PENDING')
               )
             ORDER BY created_at DESC
             LIMIT 5
          ) picked
          JOIN public.payments p ON p.id = picked.id
          LEFT JOIN public.milestones m ON m.id = p.milestone_id
    ), '[]'::jsonb);
END
$fn$;

ALTER TABLE public.lyann_cancellation_declarations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lyann_cancellation_declarations FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS lyann_cancellation_declarations_select ON public.lyann_cancellation_declarations;
CREATE POLICY lyann_cancellation_declarations_select
    ON public.lyann_cancellation_declarations
    FOR SELECT TO authenticated
    USING (
        actor_id = auth.uid()
        OR EXISTS (
            SELECT 1 FROM public.payments p
             WHERE p.id = payment_id
               AND auth.uid() IN (p.requester_id, p.provider_id)
        )
    );

REVOKE ALL ON FUNCTION public.lyann_guard_cancellation_declaration() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lyann_simulate_cancellation(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.lyann_record_cancellation_declaration(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.lyann_my_cancellation_preview() TO authenticated;
GRANT EXECUTE ON FUNCTION public.lyann_cancellation_contract(text, text) TO authenticated;
