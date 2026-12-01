-- Essai annulé. Aucune mission historique n'est armée ni versée.
BEGIN;
DO $$
DECLARE
    v_before text;
    v_after text;
    v_payments_before text;
    v_payments_after text;
    v_plan jsonb;
    v_historical integer;
BEGIN
    SELECT md5(string_agg(id::text || '|' || status || '|' || COALESCE(completed_at::text, '') || '|' || COALESCE(cancellation_status, ''), ',' ORDER BY id))
      INTO v_before FROM public.milestones;
    SELECT md5(string_agg(id::text || '|' || payment_status || '|' || COALESCE(transfer_status, '') || '|' || COALESCE(stripe_transfer_id, ''), ',' ORDER BY id))
      INTO v_payments_before FROM public.payments;
    SELECT count(*) INTO v_historical FROM public.milestones WHERE completed_at IS NOT NULL;
    IF v_historical < 1 THEN
        RAISE EXCEPTION 'aucune déclaration de fin historique';
    END IF;
    IF (SELECT armed_at IS NOT NULL OR execution_enabled FROM public.lyann_auto_release_settings WHERE id) THEN
        RAISE EXCEPTION 'la libération automatique est armée';
    END IF;

    v_plan := public.lyann_auto_release_plan(jsonb_build_object(
        'completed_at', '2026-01-15T10:00:00Z',
        'armed_at', '2026-01-01T00:00:00Z',
        'milestone_status', 'COMPLETED',
        'payment_status', 'SUCCEEDED',
        'milestone_id', 'simulation'
    ));
    IF v_plan->>'execute' IS DISTINCT FROM 'false'
       OR v_plan->>'create_transfer' IS DISTINCT FROM 'false'
       OR v_plan->>'manual_release' IS DISTINCT FROM 'preserved'
       OR (v_plan->>'release_at')::timestamptz IS DISTINCT FROM timestamptz '2026-01-25 10:00:00+00'
       OR (v_plan->>'reminder_j2')::timestamptz IS DISTINCT FROM timestamptz '2026-01-17 10:00:00+00'
       OR (v_plan->>'reminder_j8')::timestamptz IS DISTINCT FROM timestamptz '2026-01-23 10:00:00+00'
       OR v_plan->>'idempotency_key' IS DISTINCT FROM 'tr_milestone_simulation' THEN
        RAISE EXCEPTION 'le calendrier de simulation est inexact';
    END IF;
    IF (public.lyann_auto_release_plan(jsonb_build_object(
        'completed_at', '2026-03-28T10:00:00Z', 'armed_at', '2026-01-01T00:00:00Z',
        'milestone_status', 'COMPLETED', 'payment_status', 'SUCCEEDED'
    ))->>'reminder_j2')::timestamptz IS DISTINCT FROM timestamptz '2026-03-30 09:00:00+00' THEN
        RAISE EXCEPTION 'le jour calendaire ne traverse pas le changement d’heure';
    END IF;
    IF public.lyann_auto_release_plan(jsonb_build_object(
        'completed_at', '2025-12-01T10:00:00Z', 'armed_at', '2026-01-01T00:00:00Z'
    ))->>'reason' IS DISTINCT FROM 'not_retroactive' THEN
        RAISE EXCEPTION 'une mission antérieure est devenue éligible';
    END IF;

    FOREACH v_plan IN ARRAY ARRAY[
        jsonb_build_object('payment_status', 'DISPUTED'),
        jsonb_build_object('milestone_status', 'DISPUTED'),
        jsonb_build_object('charge_disputed', true),
        jsonb_build_object('cancellation_status', 'REQUESTED'),
        jsonb_build_object('mission_status', 'CANCELLED')
    ]
    LOOP
        IF public.lyann_auto_release_plan(jsonb_build_object(
            'completed_at', '2026-01-15T10:00:00Z', 'armed_at', '2026-01-01T00:00:00Z',
            'milestone_status', 'COMPLETED', 'payment_status', 'SUCCEEDED'
        ) || v_plan)->>'reason' IS DISTINCT FROM 'suspended'
           OR public.lyann_auto_release_plan(jsonb_build_object(
            'completed_at', '2026-01-15T10:00:00Z', 'armed_at', '2026-01-01T00:00:00Z',
            'milestone_status', 'COMPLETED', 'payment_status', 'SUCCEEDED'
        ) || v_plan)->>'create_transfer' IS DISTINCT FROM 'false' THEN
            RAISE EXCEPTION 'un blocage n’a pas suspendu la libération';
        END IF;
    END LOOP;

    IF public.lyann_auto_release_plan(jsonb_build_object(
        'completed_at', '2026-01-15T10:00:00Z', 'armed_at', '2026-01-01T00:00:00Z',
        'milestone_status', 'COMPLETED', 'payment_status', 'SUCCEEDED', 'transfer_id', 'tr_existing'
    ))->>'reason' IS DISTINCT FROM 'already_transferred' THEN
        RAISE EXCEPTION 'un versement existant peut être recommencé';
    END IF;
    IF public.lyann_auto_release_plan(jsonb_build_object(
        'completed_at', '2026-01-15T10:00:00Z', 'armed_at', '2026-01-01T00:00:00Z',
        'milestone_status', 'COMPLETED', 'payment_status', 'SUCCEEDED', 'transfer_status', 'TRANSFER_PROCESSING'
    ))->>'reason' IS DISTINCT FROM 'existing_lock' THEN
        RAISE EXCEPTION 'un verrou de versement déjà pris n’est pas reconnu';
    END IF;

    BEGIN
        PERFORM public.lyann_execute_auto_release('00000000-0000-0000-0000-000000000000');
        RAISE EXCEPTION 'l’exécution automatique a été acceptée';
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;

    PERFORM set_config('request.jwt.claim.sub', (SELECT id::text FROM public.profiles WHERE account_type = 'real' ORDER BY created_at LIMIT 1), true);
    v_plan := public.lyann_my_auto_release_preview();
    IF v_plan->>'execution' IS DISTINCT FROM 'false'
       OR v_plan->>'armed_at' IS NOT NULL
       OR jsonb_array_length(v_plan->'missions') IS DISTINCT FROM 0 THEN
        RAISE EXCEPTION 'des missions historiques sont reprises';
    END IF;

    SELECT md5(string_agg(id::text || '|' || status || '|' || COALESCE(completed_at::text, '') || '|' || COALESCE(cancellation_status, ''), ',' ORDER BY id))
      INTO v_after FROM public.milestones;
    SELECT md5(string_agg(id::text || '|' || payment_status || '|' || COALESCE(transfer_status, '') || '|' || COALESCE(stripe_transfer_id, ''), ',' ORDER BY id))
      INTO v_payments_after FROM public.payments;
    IF v_before IS DISTINCT FROM v_after OR v_payments_before IS DISTINCT FROM v_payments_after THEN
        RAISE EXCEPTION 'une mission ou un paiement a changé';
    END IF;
END $$;
ROLLBACK;
