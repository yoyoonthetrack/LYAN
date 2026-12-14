-- LYANN — 130 notifications manquantes. NE PAS APPLIQUER sans autorisation.
-- Ajoute des producteurs pour les événements qui n'ont pas encore de ligne dédiée.
-- Déclencheurs sur les nouvelles écritures seulement. Aucun UPDATE, aucun DELETE,
-- aucun rattrapage des lignes déjà présentes.
-- Les accords amiables restent couverts par MISSION_CANCEL_REQUESTED / ACCEPTED / REFUSED,
-- déjà insérés par l'API après l'état confirmé. Ce fichier n'en crée pas un second.
-- Si la migration 99 est déjà active, lyann_record_mission_transition produit déjà
-- MISSION_STARTED et MISSION_COMPLETED : ce fichier ne les recrée pas.

BEGIN;

CREATE OR REPLACE FUNCTION public.lyann_notify_quote_declined()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF TG_OP <> 'UPDATE'
       OR NEW.status IS NOT DISTINCT FROM OLD.status
       OR NEW.status <> 'REJECTED'
       OR NEW.provider_id IS NULL
       OR NEW.provider_id = NEW.requester_id THEN
        RETURN NEW;
    END IF;
    IF public.lyann_pref_enabled(NEW.provider_id, 'missions') IS NOT TRUE THEN
        RETURN NEW;
    END IF;
    PERFORM public.lyann_insert_notification(
        NEW.provider_id,
        'QUOTE_DECLINED',
        'Devis refusé',
        'Le devis a été refusé.',
        'quote',
        NEW.requester_id::text || ':' || NEW.id::text || COALESCE(':' || NEW.request_id::text, '')
    );
    RETURN NEW;
EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'lyann_notify_quote_declined: %', SQLERRM;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_lyann_notify_quote_declined ON public.quotes;
CREATE TRIGGER trg_lyann_notify_quote_declined
    AFTER UPDATE OF status ON public.quotes
    FOR EACH ROW
    EXECUTE FUNCTION public.lyann_notify_quote_declined();

CREATE OR REPLACE FUNCTION public.lyann_notify_payment_requested()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_recipient uuid;
BEGIN
    IF NEW.message_type IS DISTINCT FROM 'payment_requested' OR NEW.sender_id IS NULL THEN
        RETURN NEW;
    END IF;
    FOR v_recipient IN
        SELECT cp.user_id
        FROM public.conversation_participants cp
        WHERE cp.conversation_id = NEW.conversation_id
          AND cp.user_id IS DISTINCT FROM NEW.sender_id
          AND cp.user_id IS DISTINCT FROM public.lyann_support_user_id()
    LOOP
        IF public.lyann_pref_enabled(v_recipient, 'payments') IS TRUE THEN
            PERFORM public.lyann_insert_notification(
                v_recipient,
                'PAYMENT_REQUESTED',
                'Paiement demandé',
                'Un paiement est demandé. Le détail est dans le dossier.',
                'milestone',
                NEW.sender_id::text || COALESCE(':' || NULLIF(NEW.entity_id::text, ''), '')
            );
        END IF;
    END LOOP;
    RETURN NEW;
EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'lyann_notify_payment_requested: %', SQLERRM;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_lyann_notify_payment_requested ON public.messages;
CREATE TRIGGER trg_lyann_notify_payment_requested
    AFTER INSERT ON public.messages
    FOR EACH ROW
    EXECUTE FUNCTION public.lyann_notify_payment_requested();

CREATE OR REPLACE FUNCTION public.lyann_notify_review_invite()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_user uuid;
    v_other uuid;
BEGIN
    IF TG_OP <> 'UPDATE'
       OR NEW.status IS NOT DISTINCT FROM OLD.status
       OR NEW.status <> 'COMPLETED' THEN
        RETURN NEW;
    END IF;
    FOREACH v_user IN ARRAY ARRAY[NEW.requester_id, NEW.helper_id]
    LOOP
        IF v_user IS NULL OR v_user = public.lyann_support_user_id() THEN
            CONTINUE;
        END IF;
        IF public.lyann_pref_enabled(v_user, 'missions') IS NOT TRUE THEN
            CONTINUE;
        END IF;
        v_other := CASE WHEN v_user = NEW.requester_id THEN NEW.helper_id ELSE NEW.requester_id END;
        IF v_other IS NULL OR v_other = v_user THEN
            CONTINUE;
        END IF;
        PERFORM public.lyann_insert_notification(
            v_user,
            'REVIEW_REQUEST',
            'Avis à laisser',
            'La mission est terminée. Vous pouvez laisser un avis.',
            'mission',
            v_other::text || ':' || NEW.id::text
        );
    END LOOP;
    RETURN NEW;
EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'lyann_notify_review_invite: %', SQLERRM;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_lyann_notify_review_invite ON public.missions;
CREATE TRIGGER trg_lyann_notify_review_invite
    AFTER UPDATE OF status ON public.missions
    FOR EACH ROW
    EXECUTE FUNCTION public.lyann_notify_review_invite();

CREATE OR REPLACE FUNCTION public.lyann_notify_review_received()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NEW.target_id IS NULL OR NEW.target_id = NEW.author_id THEN
        RETURN NEW;
    END IF;
    IF NEW.target_id = public.lyann_support_user_id() THEN
        RETURN NEW;
    END IF;
    IF public.lyann_pref_enabled(NEW.target_id, 'news') IS NOT TRUE THEN
        RETURN NEW;
    END IF;
    PERFORM public.lyann_insert_notification(
        NEW.target_id,
        'REVIEW_RECEIVED',
        'Nouvel avis',
        'Vous avez reçu un avis.',
        'review',
        NEW.author_id::text || COALESCE(':' || NEW.mission_id::text, '')
    );
    RETURN NEW;
EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'lyann_notify_review_received: %', SQLERRM;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_lyann_notify_review_received ON public.reviews;
CREATE TRIGGER trg_lyann_notify_review_received
    AFTER INSERT ON public.reviews
    FOR EACH ROW
    EXECUTE FUNCTION public.lyann_notify_review_received();

CREATE OR REPLACE FUNCTION public.lyann_notify_request_published()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF TG_OP <> 'INSERT' OR NEW.status IS DISTINCT FROM 'OPEN' OR NEW.requester_id IS NULL THEN
        RETURN NEW;
    END IF;
    IF NEW.requester_id = public.lyann_support_user_id() THEN
        RETURN NEW;
    END IF;
    IF public.lyann_pref_enabled(NEW.requester_id, 'news') IS NOT TRUE THEN
        RETURN NEW;
    END IF;
    PERFORM public.lyann_insert_notification(
        NEW.requester_id,
        'REQUEST_PUBLISHED',
        'Annonce publiée',
        'Votre annonce est publiée.',
        'request',
        NEW.id::text
    );
    RETURN NEW;
EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'lyann_notify_request_published: %', SQLERRM;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_lyann_notify_request_published ON public.requests;
CREATE TRIGGER trg_lyann_notify_request_published
    AFTER INSERT ON public.requests
    FOR EACH ROW
    EXECUTE FUNCTION public.lyann_notify_request_published();

-- La fonction existe toujours, mais le déclencheur n'est posé que si 99 n'en a pas déjà un.
CREATE OR REPLACE FUNCTION public.lyann_notify_mission_transition()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_type text;
    v_title text;
    v_body text;
    v_recipient uuid;
    v_actor uuid;
BEGIN
    IF TG_OP <> 'UPDATE' OR NEW.status IS NOT DISTINCT FROM OLD.status THEN
        RETURN NEW;
    END IF;
    IF OLD.status = 'AGREED' AND NEW.status = 'IN_PROGRESS' THEN
        v_type := 'MISSION_STARTED';
        v_title := 'Prestation commencée';
        v_body := 'La prestation a commencé.';
        v_actor := NEW.helper_id;
        v_recipient := NEW.requester_id;
    ELSIF NEW.status = 'COMPLETED' AND OLD.status IS DISTINCT FROM 'COMPLETED' THEN
        v_type := 'MISSION_COMPLETED';
        v_title := 'Mission terminée';
        v_body := 'La mission est terminée.';
        v_actor := NEW.requester_id;
        v_recipient := NEW.helper_id;
    ELSE
        RETURN NEW;
    END IF;
    IF v_recipient IS NULL OR v_recipient = v_actor OR v_recipient = public.lyann_support_user_id() THEN
        RETURN NEW;
    END IF;
    IF public.lyann_pref_enabled(v_recipient, 'missions') IS NOT TRUE THEN
        RETURN NEW;
    END IF;
    PERFORM public.lyann_insert_notification(
        v_recipient, v_type, v_title, v_body, 'mission',
        v_actor::text || ':' || NEW.id::text
    );
    RETURN NEW;
EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'lyann_notify_mission_transition: %', SQLERRM;
    RETURN NEW;
END;
$$;

DO $mission$
BEGIN
    IF to_regprocedure('public.lyann_record_mission_transition()') IS NOT NULL THEN
        RAISE NOTICE '130: MISSION_STARTED et MISSION_COMPLETED déjà produits, aucun second déclencheur.';
        RETURN;
    END IF;
    EXECUTE 'DROP TRIGGER IF EXISTS trg_lyann_notify_mission_transition ON public.missions';
    EXECUTE 'CREATE TRIGGER trg_lyann_notify_mission_transition AFTER UPDATE OF status ON public.missions FOR EACH ROW EXECUTE FUNCTION public.lyann_notify_mission_transition()';
END
$mission$;

REVOKE ALL ON FUNCTION public.lyann_notify_quote_declined() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lyann_notify_payment_requested() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lyann_notify_review_invite() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lyann_notify_review_received() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lyann_notify_request_published() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lyann_notify_mission_transition() FROM PUBLIC, anon, authenticated;

COMMIT;
