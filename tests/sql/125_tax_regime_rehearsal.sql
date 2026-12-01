-- Essai annulé. Aucune facture nouvelle, aucun paiement modifié.
BEGIN;
DO $$
DECLARE
    v_before text;
    v_after text;
    v_docs integer;
    v_docs_after integer;
    v_alerts jsonb;
    v_live bigint;
BEGIN
    SELECT count(*) INTO v_docs FROM public.lyann_fee_documents;
    SELECT md5(string_agg(id::text || '|' || payment_status || '|' || COALESCE(customer_fee_cents, 0)::text || '|' || COALESCE(provider_fee_cents, 0)::text, ',' ORDER BY id))
      INTO v_before FROM public.payments;

    IF public.lyann_tax_regime_at('2026-11-30 12:00:00+00') IS NOT NULL THEN
        RAISE EXCEPTION 'une opération antérieure a reçu le régime';
    END IF;
    IF public.lyann_tax_regime_at('2026-12-01 12:00:00+00') IS DISTINCT FROM 'FRANCHISE_EN_BASE'
       OR public.lyann_vat_mention('2026-12-15 12:00:00+00', 'FRANCHISE_EN_BASE') IS DISTINCT FROM 'TVA non applicable, article 293 B du CGI'
       OR public.lyann_vat_mention('2027-01-01 00:30:00+00', 'FRANCHISE_EN_BASE') IS DISTINCT FROM 'TVA non applicable, article L. 223-3 du CIBS' THEN
        RAISE EXCEPTION 'la mention fiscale ne suit pas la date de l’opération';
    END IF;
    IF public.lyann_vat_mention('2026-12-15 12:00:00+00', NULL) IS NOT NULL THEN
        RAISE EXCEPTION 'une mention a été inventée sans régime';
    END IF;

    INSERT INTO public.lyann_tax_regimes (regime, effective_from)
    VALUES ('FRANCHISE_EN_BASE', DATE '2027-03-01');
    IF public.lyann_tax_regime_at('2026-12-20 12:00:00+00') IS DISTINCT FROM 'FRANCHISE_EN_BASE'
       OR public.lyann_vat_mention('2026-12-20 12:00:00+00', public.lyann_tax_regime_at('2026-12-20 12:00:00+00'))
          IS DISTINCT FROM 'TVA non applicable, article 293 B du CGI' THEN
        RAISE EXCEPTION 'un régime postérieur a réécrit une opération antérieure';
    END IF;
    BEGIN
        UPDATE public.lyann_tax_regimes SET effective_from = DATE '2020-01-01' WHERE effective_from = DATE '2026-12-01';
        RAISE EXCEPTION 'un régime passé a été réécrit';
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;

    BEGIN
        PERFORM public.lyann_fee_vat_for_regime('FRANCHISE_EN_BASE', 0);
        RAISE EXCEPTION 'la franchise a été acceptée comme un taux nul';
    EXCEPTION WHEN invalid_parameter_value THEN
        NULL;
    END;
    IF public.lyann_fee_vat_for_regime('FRANCHISE_EN_BASE', NULL) IS NOT NULL THEN
        RAISE EXCEPTION 'la franchise a produit un taux';
    END IF;

    IF EXISTS (
        SELECT 1 FROM public.lyann_vat_settings
         WHERE territory IN ('guyane', 'saint-martin')
           AND (rate_ppm IS NOT NULL OR validated_at IS NOT NULL)
    ) THEN
        RAISE EXCEPTION 'une règle territoriale non confirmée a été validée';
    END IF;

    v_alerts := public.lyann_fee_turnover_alerts(2026);
    SELECT COALESCE(SUM(
        GREATEST(COALESCE(customer_fee_cents, 0) - COALESCE(customer_fee_refunded_cents, 0), 0)
        + GREATEST(COALESCE(provider_fee_cents, 0) - COALESCE(provider_fee_reversed_cents, 0), 0)
    ), 0) INTO v_live
      FROM public.payments
     WHERE stripe_funds = 'live'
       AND payment_status IN ('SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED', 'DISPUTED')
       AND EXTRACT(YEAR FROM created_at AT TIME ZONE 'Europe/Paris')::integer = 2026;
    IF (v_alerts->>'covers_other_yoyoott_activities')::boolean IS DISTINCT FROM false
       OR (v_alerts->>'live_cents')::bigint IS DISTINCT FROM v_live
       OR (v_alerts->>'test_cents_excluded')::bigint < 0
       OR v_alerts->'thresholds_cents' <> '[3000000, 3500000, 3750000, 4125000]'::jsonb
       OR position('autres activités de YOYOOTT' IN v_alerts->>'notice') = 0 THEN
        RAISE EXCEPTION 'les alertes de chiffre d''affaires sont inexactes';
    END IF;

    SELECT count(*) INTO v_docs_after FROM public.lyann_fee_documents;
    SELECT md5(string_agg(id::text || '|' || payment_status || '|' || COALESCE(customer_fee_cents, 0)::text || '|' || COALESCE(provider_fee_cents, 0)::text, ',' ORDER BY id))
      INTO v_after FROM public.payments;
    IF v_docs IS DISTINCT FROM v_docs_after OR v_before IS DISTINCT FROM v_after THEN
        RAISE EXCEPTION 'un document ou un paiement a changé';
    END IF;
END $$;
ROLLBACK;
