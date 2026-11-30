BEGIN;
DO $$
DECLARE
    v_user uuid;
    v_payment uuid;
    v_before text;
    v_after text;
    v_created integer;
    v_second integer;
    v_bad integer;
BEGIN
    SELECT md5(string_agg(
        id::text || '|' || payment_status || '|' || coalesce(stripe_funds, '') || '|' ||
        customer_fee_cents::text || '|' || provider_fee_cents::text || '|' ||
        coalesce(customer_fee_refunded_cents, 0)::text || '|' || coalesce(provider_fee_reversed_cents, 0)::text || '|' ||
        fee_policy_version || '|' || coalesce(updated_at::text, ''),
        ',' ORDER BY id
    )) INTO v_before FROM public.payments;

    SELECT requester_id, id INTO v_user, v_payment
      FROM public.payments
     WHERE stripe_funds = 'test'
       AND payment_status = 'SUCCEEDED'
       AND customer_fee_cents > 0
       AND provider_fee_cents > 0
     ORDER BY created_at, id
     LIMIT 1;
    IF v_user IS NULL THEN
        RAISE EXCEPTION 'aucun paiement test';
    END IF;

    PERFORM set_config('request.jwt.claim.sub', v_user::text, true);
    v_created := (public.lyann_sync_my_fee_documents()->>'created')::integer;
    IF v_created < 2 THEN
        RAISE EXCEPTION 'facture de frais et facture de commission attendues';
    END IF;
    v_second := (public.lyann_sync_my_fee_documents()->>'created')::integer;
    IF v_second <> 0 THEN
        RAISE EXCEPTION 'un second passage a créé un doublon';
    END IF;

    SELECT count(*) INTO v_bad
      FROM public.lyann_fee_documents d
      JOIN public.payments p ON p.id = d.payment_id
     WHERE d.accounting_value
        OR d.stripe_mode IS DISTINCT FROM 'test'
        OR p.stripe_funds IS DISTINCT FROM 'test'
        OR d.number NOT LIKE 'LYANN-TEST-%'
        OR d.fee_policy_version IS DISTINCT FROM p.fee_policy_version
        OR d.vat_rate_ppm IS NOT NULL
        OR d.vat_cents IS NOT NULL
        OR (d.kind = 'customer_fee' AND d.amount_cents IS DISTINCT FROM p.customer_fee_cents)
        OR (d.kind = 'provider_commission' AND d.amount_cents IS DISTINCT FROM p.provider_fee_cents);
    IF v_bad <> 0 THEN
        RAISE EXCEPTION 'document non conforme';
    END IF;

    IF (SELECT count(DISTINCT number) FROM public.lyann_fee_documents) <> (SELECT count(*) FROM public.lyann_fee_documents) THEN
        RAISE EXCEPTION 'numéro en double';
    END IF;
    IF (SELECT count(*) FROM public.lyann_fee_documents WHERE kind = 'customer_fee' AND payment_id = v_payment) <> 1 THEN
        RAISE EXCEPTION 'facture de frais absente';
    END IF;
    IF (SELECT count(*) FROM public.lyann_fee_documents WHERE kind = 'provider_commission' AND payment_id = v_payment) <> 1 THEN
        RAISE EXCEPTION 'facture de commission absente';
    END IF;
    IF EXISTS (
        SELECT 1 FROM public.lyann_vat_settings
         WHERE rate_ppm IS NOT NULL OR validated_at IS NOT NULL OR basis IS NOT NULL
    ) THEN
        RAISE EXCEPTION 'un taux de TVA a été fixé';
    END IF;
    IF public.lyann_fee_vat_cents(1000, NULL, NULL) IS NOT NULL
       OR public.lyann_fee_vat_cents(1000, 85000, NULL) IS NOT NULL THEN
        RAISE EXCEPTION 'la TVA est calculée sans paramètre validé';
    END IF;

    BEGIN
        PERFORM public.lyann_issue_live_fee_documents();
        RAISE EXCEPTION 'émission live acceptée';
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;

    BEGIN
        INSERT INTO public.lyann_fee_documents (
            payment_id, billed_user_id, role, kind, stripe_mode, accounting_value, number,
            fee_policy_version, amount_cents, covered_cents, issuer, label
        )
        SELECT id, requester_id, 'requester', 'customer_fee', 'test', true, 'LYANN-TEST-2026-999999',
               fee_policy_version, customer_fee_cents, customer_fee_cents, '{}'::jsonb, 'Interdit'
          FROM public.payments WHERE id = v_payment;
        RAISE EXCEPTION 'facture comptable de test acceptée';
    EXCEPTION WHEN check_violation OR insufficient_privilege THEN
        NULL;
    END;

    SELECT md5(string_agg(
        id::text || '|' || payment_status || '|' || coalesce(stripe_funds, '') || '|' ||
        customer_fee_cents::text || '|' || provider_fee_cents::text || '|' ||
        coalesce(customer_fee_refunded_cents, 0)::text || '|' || coalesce(provider_fee_reversed_cents, 0)::text || '|' ||
        fee_policy_version || '|' || coalesce(updated_at::text, ''),
        ',' ORDER BY id
    )) INTO v_after FROM public.payments;
    IF v_before IS DISTINCT FROM v_after THEN
        RAISE EXCEPTION 'un paiement a été modifié';
    END IF;
END $$;
ROLLBACK;
