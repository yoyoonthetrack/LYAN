-- Essai annulé. Aucun remboursement, aucune mission modifiée.
BEGIN;
DO $$
DECLARE
    v_payment uuid;
    v_requester uuid;
    v_provider uuid;
    v_other uuid;
    v_service bigint;
    v_fee bigint;
    v_total bigint;
    v_before text;
    v_after text;
    v_profiles_before text;
    v_profiles_after text;
    v_result jsonb;
    v_record jsonb;
    v_seen integer;
BEGIN
    SELECT md5(string_agg(id::text || '|' || payment_status || '|' || COALESCE(amount_refunded_cents, 0)::text || '|' || COALESCE(customer_fee_refunded_cents, 0)::text, ',' ORDER BY id))
      INTO v_before FROM public.payments;
    SELECT md5(string_agg(id::text || '|' || status || '|' || COALESCE(cancellation_status, ''), ',' ORDER BY id))
      INTO v_profiles_before FROM public.milestones;

    SELECT p.id, p.requester_id, p.provider_id, p.service_amount_cents, p.customer_fee_cents, p.customer_total_cents
      INTO v_payment, v_requester, v_provider, v_service, v_fee, v_total
      FROM public.payments p
      JOIN public.milestones m ON m.id = p.milestone_id
     WHERE p.stripe_funds = 'test'
       AND p.payment_status = 'SUCCEEDED'
       AND m.status = 'FUNDED'
       AND p.customer_total_cents = p.service_amount_cents + p.customer_fee_cents
     ORDER BY p.created_at
     LIMIT 1;
    IF v_payment IS NULL THEN
        RAISE EXCEPTION 'aucun paiement test avant démarrage';
    END IF;

    PERFORM set_config('lyann.compliance_record', 'on', true);
    UPDATE public.profiles
       SET legal_status = 'individual', legal_status_declared_at = COALESCE(legal_status_declared_at, now())
     WHERE id IN (v_requester, v_provider);

    PERFORM set_config('request.jwt.claim.sub', v_requester::text, true);
    v_result := public.lyann_simulate_cancellation(v_payment);
    IF v_result->>'executed' IS DISTINCT FROM 'false'
       OR v_result->>'stripe_refund' IS DISTINCT FROM 'false'
       OR v_result->>'automatic_refund' IS DISTINCT FROM 'false'
       OR v_result->>'regime' IS DISTINCT FROM 'before_start'
       OR v_result->>'contract' IS DISTINCT FROM 'peer'
       OR v_result->>'fee_decision' IS DISTINCT FROM 'not_recorded'
       OR v_result->>'decided_refund_cents' IS NOT NULL
       OR v_result->'ordinary'->>'applies_when' IS DISTINCT FROM 'fee_retention_authorized'
       OR (v_result->'ordinary'->>'simulated_refund_cents')::bigint IS DISTINCT FROM v_service
       OR (v_result->'ordinary'->>'fee_refund_cents')::bigint IS DISTINCT FROM 0
       OR (v_result->'ordinary'->>'fees_retained_cents')::bigint IS DISTINCT FROM v_fee
       OR v_result->'legal_withdrawal'->>'applies_when' IS DISTINCT FROM 'fee_refund_mandatory'
       OR (v_result->'legal_withdrawal'->>'simulated_refund_cents')::bigint IS DISTINCT FROM v_total
       OR (v_result->'legal_withdrawal'->>'fee_refund_cents')::bigint IS DISTINCT FROM v_fee
       OR v_result->'legal_withdrawal'->>'prorata' IS DISTINCT FROM 'false' THEN
        RAISE EXCEPTION 'la simulation entre particuliers est inexacte';
    END IF;

    UPDATE public.profiles SET legal_status = 'professional' WHERE id = v_provider;
    v_record := public.lyann_simulate_cancellation(v_payment);
    IF v_record->>'contract' IS DISTINCT FROM 'professional_consumer'
       OR v_record->>'fee_decision' IS DISTINCT FROM 'not_recorded'
       OR v_record->'ordinary'->>'simulated_refund_cents' IS DISTINCT FROM v_result->'ordinary'->>'simulated_refund_cents'
       OR v_record->'legal_withdrawal'->>'simulated_refund_cents' IS DISTINCT FROM v_result->'legal_withdrawal'->>'simulated_refund_cents'
       OR v_record->'ordinary'->>'fees_retained_cents' IS DISTINCT FROM v_result->'ordinary'->>'fees_retained_cents' THEN
        RAISE EXCEPTION 'le statut des parties a décidé du remboursement des frais';
    END IF;

    v_record := public.lyann_record_cancellation_declaration(v_payment, 'early_execution');
    IF v_record->>'declared_at' IS NULL OR v_record->>'stripe_refund' IS DISTINCT FROM 'false' THEN
        RAISE EXCEPTION 'la demande anticipée n’est pas horodatée';
    END IF;
    v_result := public.lyann_simulate_cancellation(v_payment);
    IF v_result->'legal_withdrawal'->>'early_execution' IS DISTINCT FROM 'true'
       OR v_result->'legal_withdrawal'->>'prorata' IS DISTINCT FROM 'false'
       OR (v_result->'ordinary'->>'simulated_refund_cents')::bigint IS DISTINCT FROM v_service
       OR v_result->>'decided_refund_cents' IS NOT NULL
       OR v_result->>'automatic_refund' IS DISTINCT FROM 'false' THEN
        RAISE EXCEPTION 'l’exécution anticipée a modifié le calcul';
    END IF;
    v_record := public.lyann_record_cancellation_declaration(v_payment, 'ordinary_before_start');
    IF v_record->>'stripe_refund' IS DISTINCT FROM 'false' OR v_record->'snapshot'->>'decided_refund_cents' IS NOT NULL THEN
        RAISE EXCEPTION 'l’annulation ordinaire a décidé un remboursement';
    END IF;
    v_record := public.lyann_record_cancellation_declaration(v_payment, 'legal_withdrawal');
    IF v_record->>'stripe_refund' IS DISTINCT FROM 'false' OR v_record->'snapshot'->'legal_withdrawal'->>'applies_when' IS DISTINCT FROM 'fee_refund_mandatory' THEN
        RAISE EXCEPTION 'la rétractation a décidé un remboursement';
    END IF;

    SELECT id INTO v_other FROM public.profiles
     WHERE id IS DISTINCT FROM v_requester AND id IS DISTINCT FROM v_provider AND account_type = 'real'
     ORDER BY created_at LIMIT 1;
    IF v_other IS NOT NULL THEN
        PERFORM set_config('request.jwt.claim.sub', v_other::text, true);
        BEGIN
            PERFORM public.lyann_simulate_cancellation(v_payment);
            RAISE EXCEPTION 'un tiers lit la simulation';
        EXCEPTION WHEN insufficient_privilege THEN
            NULL;
        END;
    END IF;

    PERFORM set_config('request.jwt.claim.sub', v_requester::text, true);
    SELECT count(*) INTO v_seen FROM public.lyann_cancellation_declarations WHERE payment_id = v_payment;
    IF v_seen <> 3 THEN
        RAISE EXCEPTION 'le demandeur ne retrouve pas sa déclaration';
    END IF;
    v_result := public.lyann_my_cancellation_preview();
    IF jsonb_typeof(v_result) IS DISTINCT FROM 'array' THEN
        RAISE EXCEPTION 'la liste de simulation est indisponible';
    END IF;
    IF v_other IS NOT NULL THEN
        PERFORM set_config('request.jwt.claim.sub', v_other::text, true);
    END IF;

    SELECT md5(string_agg(id::text || '|' || payment_status || '|' || COALESCE(amount_refunded_cents, 0)::text || '|' || COALESCE(customer_fee_refunded_cents, 0)::text, ',' ORDER BY id))
      INTO v_after FROM public.payments;
    SELECT md5(string_agg(id::text || '|' || status || '|' || COALESCE(cancellation_status, ''), ',' ORDER BY id))
      INTO v_profiles_after FROM public.milestones;
    IF v_before IS DISTINCT FROM v_after OR v_profiles_before IS DISTINCT FROM v_profiles_after THEN
        RAISE EXCEPTION 'un paiement ou une mission a changé';
    END IF;
END $$;

SET LOCAL ROLE authenticated;
DO $$
DECLARE
    v_seen integer;
BEGIN
    SELECT count(*) INTO v_seen FROM public.lyann_cancellation_declarations;
    IF v_seen <> 0 THEN
        RAISE EXCEPTION 'un tiers lit la déclaration';
    END IF;
    BEGIN
        INSERT INTO public.lyann_cancellation_declarations (payment_id, actor_id, kind, contract_kind, snapshot)
        SELECT id, requester_id, 'early_execution', 'peer', '{}'::jsonb FROM public.payments LIMIT 1;
        RAISE EXCEPTION 'une déclaration directe a été acceptée';
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;
END $$;
ROLLBACK;
