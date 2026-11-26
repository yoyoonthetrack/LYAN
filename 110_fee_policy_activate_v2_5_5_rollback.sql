-- LYANN — 110 retour arrière de l'ACTIVATION : les nouveaux devis redeviennent v1_3_3.
-- Ne touche PAS aux devis déjà créés en v2_5_5 (leur tarif reste celui qui leur a été présenté) ni à aucun paiement.

BEGIN;

UPDATE public.fee_policy_settings
   SET active_version = 'v1_3_3', updated_at = now(), note = 'Retour à 3 % + 3 % pour les nouveaux devis'
 WHERE singleton;

DO $$
BEGIN
    IF public.lyann_active_fee_policy() IS DISTINCT FROM 'v1_3_3' THEN
        RAISE EXCEPTION 'Retour arrière non effectif.';
    END IF;
END;
$$;

COMMIT;
