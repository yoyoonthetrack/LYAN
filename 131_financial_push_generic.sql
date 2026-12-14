-- LYANN — 131 push générique pour les événements financiers. NE PAS APPLIQUER sans autorisation.
-- Complément séparé du déploiement API. Ne remplace pas lyann_enqueue_push_from_notification.
-- Un second déclencheur n'ajoute que les types absents de la file d'origine.
-- L'index unique (user_id, event_type, entity_id) empêche un second envoi du même événement.
-- Le texte verrouillé ne contient ni montant, ni IBAN, ni nom de paiement.
-- Aucune ligne existante n'est relue pour rattrapage : le déclencheur ne voit que l'INSERT en cours.

BEGIN;

CREATE OR REPLACE FUNCTION public.lyann_enqueue_financial_push()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_body text;
    v_route text;
    v_contact text;
    v_request text;
    v_key text;
    v_pref text;
BEGIN
    IF NEW.user_id IS NULL OR NEW.user_id = public.lyann_support_user_id() THEN
        RETURN NEW;
    END IF;
    IF NEW.type NOT IN (
        'MISSION_PAYMENT_SECURED',
        'MISSION_CANCEL_REQUESTED',
        'MISSION_DISPUTE_OPENED',
        'MISSION_DISPUTE_RECEIVED',
        'MISSION_DISPUTE_RESOLVED_CLIENT',
        'MISSION_DISPUTE_RESOLVED_PROVIDER',
        'MISSION_DISPUTE_RESOLVED_PARTIAL',
        'MISSION_DISPUTE_SETTLEMENT_EXECUTED',
        'MISSION_REFUND_CONFIRMED',
        'MISSION_REFUND_PARTIAL',
        'MISSION_REFUNDED',
        'MISSION_PAYMENT_RELEASED',
        'PAYOUT_BANK_PAID',
        'PAYOUT_BANK_FAILED',
        'MISSION_COMPLETED'
    ) THEN
        RETURN NEW;
    END IF;

    v_pref := CASE
        WHEN NEW.type IN ('MISSION_COMPLETED', 'MISSION_CANCEL_REQUESTED', 'MISSION_DISPUTE_OPENED', 'MISSION_DISPUTE_RECEIVED', 'MISSION_DISPUTE_RESOLVED_CLIENT', 'MISSION_DISPUTE_RESOLVED_PROVIDER', 'MISSION_DISPUTE_RESOLVED_PARTIAL', 'MISSION_DISPUTE_SETTLEMENT_EXECUTED') THEN 'missions'
        ELSE 'payments'
    END;
    IF public.lyann_pref_enabled(NEW.user_id, v_pref) IS NOT TRUE THEN
        RETURN NEW;
    END IF;

    v_body := CASE NEW.type
        WHEN 'MISSION_PAYMENT_SECURED' THEN 'Un paiement est sécurisé.'
        WHEN 'MISSION_CANCEL_REQUESTED' THEN 'Une annulation est à examiner.'
        WHEN 'MISSION_DISPUTE_OPENED' THEN 'Un litige a été ouvert.'
        WHEN 'MISSION_DISPUTE_RECEIVED' THEN 'Un litige a été ouvert.'
        WHEN 'MISSION_DISPUTE_RESOLVED_CLIENT' THEN 'Un litige a été résolu.'
        WHEN 'MISSION_DISPUTE_RESOLVED_PROVIDER' THEN 'Un litige a été résolu.'
        WHEN 'MISSION_DISPUTE_RESOLVED_PARTIAL' THEN 'Un litige a été résolu.'
        WHEN 'MISSION_DISPUTE_SETTLEMENT_EXECUTED' THEN 'Un litige a été résolu.'
        WHEN 'MISSION_REFUND_CONFIRMED' THEN 'Un remboursement est confirmé.'
        WHEN 'MISSION_REFUND_PARTIAL' THEN 'Un remboursement est confirmé.'
        WHEN 'MISSION_REFUNDED' THEN 'Un remboursement est confirmé.'
        WHEN 'MISSION_PAYMENT_RELEASED' THEN 'Une rémunération a été libérée.'
        WHEN 'PAYOUT_BANK_PAID' THEN 'Un virement est confirmé.'
        WHEN 'PAYOUT_BANK_FAILED' THEN 'Un virement est à vérifier.'
        ELSE 'Une mission est terminée.'
    END;

    IF NEW.type IN ('PAYOUT_BANK_PAID', 'PAYOUT_BANK_FAILED') THEN
        v_route := 'finances';
        v_contact := NULL;
        v_request := NULL;
    ELSE
        v_route := 'messages';
        v_contact := NULLIF(split_part(COALESCE(NEW.entity_id, ''), ':', 1), '');
        v_request := NULLIF(split_part(COALESCE(NEW.entity_id, ''), ':', 3), '');
        IF v_contact IS NULL OR v_contact = NEW.user_id::text THEN
            RETURN NEW;
        END IF;
    END IF;

    v_key := 'evt:' || NEW.type || ':' || NEW.user_id::text || ':' || COALESCE(NEW.entity_id, '');

    INSERT INTO public.push_deliveries (
        notification_id, user_id, event_type, entity_id, dedupe_key,
        route, contact_id, request_id, title, body, expires_at
    ) VALUES (
        NEW.id, NEW.user_id, NEW.type, NEW.entity_id, v_key,
        v_route, v_contact, v_request, 'LYANN', v_body, now() + interval '24 hours'
    )
    ON CONFLICT DO NOTHING;

    RETURN NEW;
EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'lyann_enqueue_financial_push: %', SQLERRM;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_lyann_enqueue_financial_push ON public.notifications;
CREATE TRIGGER trg_lyann_enqueue_financial_push
    AFTER INSERT ON public.notifications
    FOR EACH ROW
    EXECUTE FUNCTION public.lyann_enqueue_financial_push();

REVOKE ALL ON FUNCTION public.lyann_enqueue_financial_push() FROM PUBLIC, anon, authenticated;

COMMIT;
