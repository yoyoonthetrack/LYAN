-- Essai isolé des avoirs et des droits. Tout est annulé.
-- Ne change pas le statut du paiement, n'écrit aucun identifiant Stripe, n'appelle aucun remboursement.
BEGIN;

DO $$
DECLARE
    v_id uuid;
    v_requester uuid;
    v_provider uuid;
    v_other uuid;
    v_fee bigint;
    v_comm bigint;
    v_partial bigint;
    v_comm_partial bigint;
    v_status text;
    v_refund_id text;
    v_created integer;
    v_credit_amount bigint;
    v_credit_count integer;
    v_invoice_amount bigint;
BEGIN
    SELECT p.id, p.requester_id, p.provider_id, p.customer_fee_cents, p.provider_fee_cents, p.payment_status, p.stripe_refund_id
      INTO v_id, v_requester, v_provider, v_fee, v_comm, v_status, v_refund_id
      FROM public.payments p
     WHERE p.stripe_funds = 'test'
       AND p.payment_status = 'SUCCEEDED'
       AND p.customer_fee_cents > 1
       AND p.provider_fee_cents > 1
       AND COALESCE(p.customer_fee_refunded_cents, 0) = 0
       AND COALESCE(p.provider_fee_reversed_cents, 0) = 0
     ORDER BY p.created_at, p.id
     LIMIT 1;
    IF v_id IS NULL THEN
        RAISE EXCEPTION 'aucun paiement test isolé';
    END IF;

    v_partial := v_fee / 2;
    v_comm_partial := v_comm / 2;
    UPDATE public.payments
       SET customer_fee_refunded_cents = v_partial,
           provider_fee_reversed_cents = v_comm_partial
     WHERE id = v_id
       AND payment_status = 'SUCCEEDED'
       AND stripe_funds = 'test'
       AND stripe_refund_id IS NOT DISTINCT FROM v_refund_id;

    PERFORM set_config('request.jwt.claim.sub', v_requester::text, true);
    v_created := (public.lyann_sync_my_fee_documents()->>'created')::integer;
    IF v_created < 1 THEN
        RAISE EXCEPTION 'aucun avoir créé';
    END IF;

    SELECT amount_cents, covered_cents INTO v_credit_amount, v_credit_count
      FROM public.lyann_fee_documents
     WHERE payment_id = v_id AND kind = 'credit_customer_fee';
    IF v_credit_amount IS DISTINCT FROM v_partial OR v_credit_count IS DISTINCT FROM v_partial THEN
        RAISE EXCEPTION 'l’avoir de frais ne reprend pas le montant enregistré';
    END IF;
    SELECT amount_cents INTO v_credit_amount
      FROM public.lyann_fee_documents
     WHERE payment_id = v_id AND kind = 'credit_provider_commission';
    IF v_credit_amount IS DISTINCT FROM v_comm_partial THEN
        RAISE EXCEPTION 'l’avoir de commission ne reprend pas le montant enregistré';
    END IF;
    SELECT amount_cents INTO v_invoice_amount
      FROM public.lyann_fee_documents
     WHERE payment_id = v_id AND kind = 'customer_fee';
    IF v_invoice_amount IS DISTINCT FROM v_fee THEN
        RAISE EXCEPTION 'la facture de frais a été réduite';
    END IF;
    IF (SELECT payment_status FROM public.payments WHERE id = v_id) IS DISTINCT FROM 'SUCCEEDED' THEN
        RAISE EXCEPTION 'le statut du paiement a changé';
    END IF;
    IF (SELECT stripe_refund_id FROM public.payments WHERE id = v_id) IS DISTINCT FROM v_refund_id THEN
        RAISE EXCEPTION 'un remboursement Stripe a été inscrit';
    END IF;

    IF (public.lyann_sync_my_fee_documents()->>'created')::integer <> 0 THEN
        RAISE EXCEPTION 'le second passage a créé un doublon';
    END IF;

    UPDATE public.payments
       SET customer_fee_refunded_cents = v_fee
     WHERE id = v_id
       AND payment_status = 'SUCCEEDED'
       AND stripe_funds = 'test';
    PERFORM public.lyann_sync_my_fee_documents();
    SELECT count(*), COALESCE(SUM(amount_cents), 0)
      INTO v_credit_count, v_credit_amount
      FROM public.lyann_fee_documents
     WHERE payment_id = v_id AND kind = 'credit_customer_fee';
    IF v_credit_count IS DISTINCT FROM 2 OR v_credit_amount IS DISTINCT FROM v_fee THEN
        RAISE EXCEPTION 'le complément d’avoir est inexact';
    END IF;
    IF (SELECT count(*) FROM public.lyann_fee_documents WHERE payment_id = v_id AND kind = 'customer_fee') <> 1 THEN
        RAISE EXCEPTION 'la facture de frais a été dupliquée';
    END IF;

    SELECT id INTO v_other
      FROM public.profiles
     WHERE account_type = 'real'
       AND id IS DISTINCT FROM v_requester
       AND id IS DISTINCT FROM v_provider
     ORDER BY created_at
     LIMIT 1;
    PERFORM set_config('lyann.rehearsal_requester', v_requester::text, true);
    PERFORM set_config('lyann.rehearsal_provider', v_provider::text, true);
    IF v_other IS NOT NULL THEN
        PERFORM set_config('lyann.rehearsal_other', v_other::text, true);
    END IF;
END $$;

SET LOCAL ROLE authenticated;
DO $$ BEGIN PERFORM set_config('request.jwt.claim.sub', current_setting('lyann.rehearsal_requester'), true); END $$;
DO $$
DECLARE
    v_requester uuid := current_setting('lyann.rehearsal_requester')::uuid;
    v_provider uuid := current_setting('lyann.rehearsal_provider')::uuid;
    v_visible integer;
    v_foreign integer;
BEGIN
    IF current_user IS DISTINCT FROM 'authenticated' THEN
        RAISE EXCEPTION 'le rôle authentifié n’est pas actif';
    END IF;
    SELECT count(*) INTO v_visible FROM public.lyann_fee_documents;
    SELECT count(*) INTO v_foreign FROM public.lyann_fee_documents WHERE billed_user_id IS DISTINCT FROM v_requester;
    IF v_foreign <> 0 THEN
        RAISE EXCEPTION 'un document d’un autre membre est visible';
    END IF;
    IF v_requester IS DISTINCT FROM v_provider AND v_visible = 0 THEN
        RAISE EXCEPTION 'le demandeur ne voit pas ses documents';
    END IF;
    BEGIN
        INSERT INTO public.lyann_fee_documents (
            payment_id, billed_user_id, role, kind, stripe_mode, accounting_value, number,
            fee_policy_version, amount_cents, covered_cents, issuer, label
        ) VALUES (
            gen_random_uuid(), v_requester, 'requester', 'customer_fee', 'test', false,
            'LYANN-TEST-2026-999998', 'v2_5_5', 1, 1, '{}'::jsonb, 'Interdit'
        );
        RAISE EXCEPTION 'insertion directe acceptée';
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;
END $$;

SET LOCAL ROLE authenticated;
DO $$ BEGIN
    PERFORM set_config(
        'request.jwt.claim.sub',
        COALESCE(NULLIF(current_setting('lyann.rehearsal_other', true), ''), '00000000-0000-0000-0000-000000000000'),
        true
    );
END $$;
DO $$
BEGIN
    IF NULLIF(current_setting('lyann.rehearsal_other', true), '') IS NULL THEN
        RETURN;
    END IF;
    IF (SELECT count(*) FROM public.lyann_fee_documents) <> 0 THEN
        RAISE EXCEPTION 'un tiers voit les factures';
    END IF;
END $$;

RESET ROLE;
SET LOCAL ROLE anon;
DO $$
BEGIN
    BEGIN
        PERFORM count(*) FROM public.lyann_fee_documents;
        RAISE EXCEPTION 'un visiteur lit les factures';
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;
END $$;
ROLLBACK;
