-- LYANN — 109 Message de chat « paiement sécurisé » : pas de notification NEW_MESSAGE (ni push) en doublon
-- Local uniquement. NON APPLIQUÉE sur le projet hébergé : requiert une autorisation explicite.
-- La notification dédiée MISSION_PAYMENT_SECURED est produite par le serveur après confirmation Stripe.
-- Le message de chat envoyé par le client porte metadata.kind = 'payment_secured_notice' : il reste dans le fil,
-- mais ne crée plus de ligne NEW_MESSAGE (donc plus de push dérivé). Ne touche ni aux paiements, ni à Stripe,
-- ni aux notifications existantes (aucun DELETE).

BEGIN;

-- Garde d'ordre : n'écrase que la fonction du schéma 107/108 (empreinte relevée sur le projet QA hébergé), ou refait la 109 (idempotence).
DO $guard$
DECLARE
    v_actual text;
BEGIN
    IF to_regprocedure('public.lyann_notify_on_message()') IS NULL THEN
        RAISE EXCEPTION '109 refusée : public.lyann_notify_on_message() est absente.';
    END IF;
    IF pg_get_functiondef('public.lyann_notify_on_message()'::regprocedure) LIKE '%payment_secured_notice%' THEN
        RETURN; -- déjà appliquée : la ré-application est idempotente
    END IF;
    v_actual := md5(pg_get_functiondef('public.lyann_notify_on_message()'::regprocedure));
    IF v_actual IS DISTINCT FROM '6cfc49d6185212acbf543ca1bc56df0e' THEN
        RAISE EXCEPTION '109 refusée : lyann_notify_on_message() n''est pas dans l''état attendu (empreinte %). Rebaser la migration.', v_actual;
    END IF;
END
$guard$;

CREATE OR REPLACE FUNCTION public.lyann_notify_on_message()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
    v_recipient uuid;
    v_preview text;
BEGIN
    IF NEW.message_type IN (
        'quote_created', 'quote_updated', 'quote_accepted', 'quote_declined',
        'payment_requested', 'payment_secured', 'payment_failed',
        'milestone_created', 'milestone_completed', 'milestone_approved',
        'funds_released', 'mission_started', 'mission_completed', 'mission_cancelled'
    ) THEN
        RETURN NEW;
    END IF;
    IF COALESCE(NEW.metadata->>'kind', '') IN ('payout_ready', 'payment_secured_notice') THEN
        RETURN NEW;
    END IF;
    IF left(btrim(COALESCE(NEW.content, '')), 1) = '{'
       AND NEW.content LIKE '%system_card%' THEN
        RETURN NEW;
    END IF;

    v_preview := left(regexp_replace(COALESCE(NEW.content, ''), '\s+', ' ', 'g'), 140);
    IF v_preview IS NULL OR btrim(v_preview) = '' THEN
        v_preview := 'Nouveau message';
    END IF;

    FOR v_recipient IN
        SELECT cp.user_id
        FROM public.conversation_participants cp
        WHERE cp.conversation_id = NEW.conversation_id
          AND cp.user_id IS DISTINCT FROM NEW.sender_id
          AND cp.user_id IS DISTINCT FROM public.lyann_support_user_id()
    LOOP
        IF public.lyann_pref_enabled(v_recipient, 'messages') THEN
            PERFORM public.lyann_insert_notification(
                v_recipient,
                'NEW_MESSAGE',
                'Nouveau message',
                v_preview,
                'conversation',
                COALESCE(NEW.sender_id::text, NEW.conversation_id::text)
            );
        END IF;
    END LOOP;
    RETURN NEW;
EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'lyann_notify_on_message: %', SQLERRM;
    RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.lyann_notify_on_message() FROM PUBLIC, anon, authenticated;

COMMIT;
