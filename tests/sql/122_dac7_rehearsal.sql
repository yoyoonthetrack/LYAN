-- Essai DAC7 annulé. Aucune écriture durable, aucun envoi.
BEGIN;
DO $$
DECLARE
    v_user uuid;
    v_other uuid;
    v_year integer;
    v_statement jsonb;
    v_preview jsonb;
    v_saved jsonb;
    v_before text;
    v_after text;
    v_tax text := 'DAC7TEST97531';
BEGIN
    SELECT md5(string_agg(id::text || '|' || payment_status || '|' || coalesce(stripe_funds, '') || '|' || provider_net_cents::text || '|' || provider_fee_cents::text, ',' ORDER BY id))
      INTO v_before FROM public.payments;
    SELECT p.provider_id, EXTRACT(YEAR FROM p.created_at)::integer
      INTO v_user, v_year
      FROM public.payments p
      JOIN public.profiles pr ON pr.id = p.provider_id
     WHERE p.stripe_funds = 'test'
       AND p.payment_status = 'SUCCEEDED'
       AND COALESCE(pr.account_type, 'real') = 'real'
     ORDER BY p.created_at
     LIMIT 1;
    IF v_user IS NULL THEN
        RAISE EXCEPTION 'aucun paiement test';
    END IF;
    PERFORM set_config('request.jwt.claim.sub', v_user::text, true);
    v_statement := public.lyann_my_activity_statement(v_year);
    IF (v_statement->>'transmitted')::boolean IS DISTINCT FROM false THEN
        RAISE EXCEPTION 'le relevé est marqué transmis';
    END IF;
    IF COALESCE((v_statement->'test'->>'activities')::integer, 0) < 1 THEN
        RAISE EXCEPTION 'les opérations de test sont absentes du relevé';
    END IF;
    IF COALESCE((v_statement->'real'->>'activities')::integer, 0) <> 0 THEN
        RAISE EXCEPTION 'une opération Live est entrée dans le relevé de test';
    END IF;
    IF v_statement::text LIKE '%' || v_tax || '%' THEN
        RAISE EXCEPTION 'le relevé contient un identifiant fiscal';
    END IF;

    v_preview := public.lyann_build_dac7_preview(v_year);
    IF v_preview->>'transmission' IS DISTINCT FROM 'disabled' THEN
        RAISE EXCEPTION 'la transmission n’est pas fermée';
    END IF;
    IF COALESCE((v_preview->>'sellers')::integer, 0) <> 0 THEN
        RAISE EXCEPTION 'un vendeur Live a été déclaré';
    END IF;
    IF COALESCE((v_preview->>'excluded_test_payments')::integer, 0) < 1 THEN
        RAISE EXCEPTION 'les paiements Test ne sont pas exclus';
    END IF;
    IF v_preview->>'message_type_indic' IS DISTINCT FROM 'DPI403' THEN
        RAISE EXCEPTION 'une déclaration avec vendeurs a été produite';
    END IF;
    IF position('ReportableSeller' IN v_preview->>'xml') > 0 THEN
        RAISE EXCEPTION 'le fichier contient un vendeur';
    END IF;
    IF position('LYANN-NOT-TRANSMITTED-' IN v_preview->>'xml') = 0
       OR position('PersonalServices' IN v_preview->>'xml') > 0 THEN
        RAISE EXCEPTION 'le fichier administratif n’est pas un modèle vide';
    END IF;
    IF position(v_tax IN v_preview->>'xml') > 0 THEN
        RAISE EXCEPTION 'le fichier contient l’identifiant d’essai';
    END IF;

    BEGIN
        PERFORM public.lyann_transmit_dac7(v_year);
        RAISE EXCEPTION 'la transmission a été acceptée';
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;

    v_saved := public.lyann_save_my_dac7_profile(NULL, NULL, NULL, NULL, v_tax);
    IF position(v_tax IN v_saved::text) > 0 THEN
        RAISE EXCEPTION 'le numéro fiscal complet est renvoyé';
    END IF;
    IF v_saved->>'tax_id_last2' IS DISTINCT FROM right(v_tax, 2) THEN
        RAISE EXCEPTION 'le masque du numéro fiscal est inexact';
    END IF;

    SELECT id INTO v_other FROM public.profiles
     WHERE id IS DISTINCT FROM v_user AND account_type = 'real'
     ORDER BY created_at LIMIT 1;
    IF v_other IS NOT NULL THEN
        PERFORM set_config('request.jwt.claim.sub', v_other::text, true);
        v_saved := public.lyann_read_my_dac7_profile();
        IF position(v_tax IN v_saved::text) > 0 THEN
            RAISE EXCEPTION 'un autre membre reçoit le numéro fiscal';
        END IF;
    END IF;

    IF jsonb_typeof(v_statement->'test'->'taxes_cents') IS DISTINCT FROM 'null' THEN
        RAISE EXCEPTION 'une taxe inconnue est assimilée à une taxe nulle';
    END IF;

    PERFORM set_config('lyann.dac7_rehearsal', 'on', true);
    v_preview := public.lyann_rehearse_dac7_export(2026, jsonb_build_array(
        jsonb_build_object(
            'first_name', 'Aude', 'last_name', 'Essai', 'tax_id', 'FR000000000',
            'street', '1 rue Essai', 'postal_code', '97122', 'city', 'Baie-Mahault',
            'birth_date', '1990-04-02',
            'q1', jsonb_build_object('net', 10050, 'fee', 500, 'tax', 0, 'n', 1),
            'q2', jsonb_build_object('net', 20000, 'fee', 1000, 'tax', 250, 'n', 2),
            'q3', jsonb_build_object('net', 0, 'fee', 0, 'tax', 0, 'n', 0),
            'q4', jsonb_build_object('net', 0, 'fee', 0, 'tax', 0, 'n', 0)
        ),
        jsonb_build_object(
            'first_name', 'Inconnu', 'last_name', 'Taxe', 'tax_id', 'FR111111111',
            'street', '2 rue Essai', 'postal_code', '97200', 'city', 'Fort-de-France',
            'birth_date', '1991-01-01',
            'q1', jsonb_build_object('net', 5000, 'fee', 250, 'n', 1),
            'q2', jsonb_build_object('net', 0, 'fee', 0, 'tax', 0, 'n', 0),
            'q3', jsonb_build_object('net', 0, 'fee', 0, 'tax', 0, 'n', 0),
            'q4', jsonb_build_object('net', 0, 'fee', 0, 'tax', 0, 'n', 0)
        )
    ));
    IF v_preview->>'transmission' IS DISTINCT FROM 'disabled'
       OR (v_preview->>'sellers')::integer IS DISTINCT FROM 1
       OR (v_preview->>'tax_unknown')::integer IS DISTINCT FROM 1
       OR v_preview->>'message_type_indic' IS DISTINCT FROM 'DPI401' THEN
        RAISE EXCEPTION 'l’export synthétique n’a pas le bon décompte';
    END IF;
    IF position('<dpi:ConsQ1 currCode="EUR">101</dpi:ConsQ1>' IN v_preview->>'xml') = 0
       OR position('<dpi:FeesQ1 currCode="EUR">5</dpi:FeesQ1>' IN v_preview->>'xml') = 0
       OR position('<dpi:TaxesQ1 currCode="EUR">0</dpi:TaxesQ1>' IN v_preview->>'xml') = 0
       OR position('<dpi:ConsQ2 currCode="EUR">200</dpi:ConsQ2>' IN v_preview->>'xml') = 0
       OR position('<dpi:FeesQ2 currCode="EUR">10</dpi:FeesQ2>' IN v_preview->>'xml') = 0
       OR position('<dpi:TaxesQ2 currCode="EUR">3</dpi:TaxesQ2>' IN v_preview->>'xml') = 0
       OR position('<dpi:NumbQ1>1</dpi:NumbQ1>' IN v_preview->>'xml') = 0
       OR position('<dpi:NumbQ2>2</dpi:NumbQ2>' IN v_preview->>'xml') = 0
       OR position('PersonalServices' IN v_preview->>'xml') = 0
       OR position('LYANN-NOT-TRANSMITTED-' IN v_preview->>'xml') = 0 THEN
        RAISE EXCEPTION 'les montants trimestriels ou le schéma XML sont inexacts';
    END IF;
    IF position('Inconnu' IN v_preview->>'xml') > 0 OR position('FR111111111' IN v_preview->>'xml') > 0 THEN
        RAISE EXCEPTION 'un vendeur à taxe inconnue est entré dans le fichier';
    END IF;

    SELECT md5(string_agg(id::text || '|' || payment_status || '|' || coalesce(stripe_funds, '') || '|' || provider_net_cents::text || '|' || provider_fee_cents::text, ',' ORDER BY id))
      INTO v_after FROM public.payments;
    IF v_before IS DISTINCT FROM v_after THEN
        RAISE EXCEPTION 'un paiement a été modifié';
    END IF;
END $$;

SET LOCAL ROLE authenticated;
DO $$
BEGIN
    BEGIN
        PERFORM count(*) FROM public.lyann_dac7_identities;
        RAISE EXCEPTION 'la table fiscale est lisible directement';
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;
    BEGIN
        PERFORM public.lyann_build_dac7_preview(2026);
        RAISE EXCEPTION 'un membre peut construire le fichier administratif';
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;
    BEGIN
        PERFORM public.lyann_rehearse_dac7_export(2026, '[]'::jsonb);
        RAISE EXCEPTION 'un membre peut lancer la répétition fiscale';
    EXCEPTION WHEN insufficient_privilege THEN
        NULL;
    END;
END $$;
ROLLBACK;
