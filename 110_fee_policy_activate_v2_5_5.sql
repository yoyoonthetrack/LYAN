-- LYANN — 110 ACTIVATION du tarif v2_5_5 (5 % + 5 %) pour les NOUVEAUX devis.
-- NE PAS EXÉCUTER sans autorisation explicite. Préalables : migration 110 appliquée ET code serveur / applications
-- déployés avec fee-policy.js. N'affecte aucun devis ni paiement existant : seuls les devis créés APRÈS cet acte
-- portent v2_5_5. Un devis SENT existant reste en v1_3_3 (le Lyanneur peut le retirer et en émettre un nouveau).

BEGIN;

DO $$
BEGIN
    IF to_regclass('public.fee_policy_settings') IS NULL THEN
        RAISE EXCEPTION 'Migration 110 absente : activation refusée.';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.fee_policies WHERE version = 'v2_5_5' AND customer_percent = 5 AND provider_percent = 5 AND customer_minimum_cents = 149) THEN
        RAISE EXCEPTION 'La politique v2_5_5 attendue (5 / 5 / 149) est absente ou différente : activation refusée.';
    END IF;
END;
$$;

UPDATE public.fee_policy_settings
   SET active_version = 'v2_5_5', updated_at = now(), note = 'Activation 5 % + 5 % pour les nouveaux devis'
 WHERE singleton;

-- Contrôle : une seule ligne, version active attendue.
DO $$
BEGIN
    IF public.lyann_active_fee_policy() IS DISTINCT FROM 'v2_5_5' THEN
        RAISE EXCEPTION 'Activation non effective.';
    END IF;
END;
$$;

COMMIT;
