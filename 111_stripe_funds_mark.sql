-- Marque serveur des encaissements fictifs. NULL = pas encore encaissé.
-- Seuls postgres, service_role et supabase_admin peuvent poser test ou live.

ALTER TABLE public.missions ADD COLUMN IF NOT EXISTS stripe_funds text;
ALTER TABLE public.payments ADD COLUMN IF NOT EXISTS stripe_funds text;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'missions_stripe_funds_check'
          AND conrelid = 'public.missions'::regclass
    ) THEN
        ALTER TABLE public.missions
            ADD CONSTRAINT missions_stripe_funds_check
            CHECK (stripe_funds IS NULL OR stripe_funds = ANY (ARRAY['test', 'live']));
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conname = 'payments_stripe_funds_check'
          AND conrelid = 'public.payments'::regclass
    ) THEN
        ALTER TABLE public.payments
            ADD CONSTRAINT payments_stripe_funds_check
            CHECK (stripe_funds IS NULL OR stripe_funds = ANY (ARRAY['test', 'live']));
    END IF;
END $$;

COMMENT ON COLUMN public.missions.stripe_funds IS 'test = aucun argent réel. live = argent réel. NULL = pas encore encaissé.';
COMMENT ON COLUMN public.payments.stripe_funds IS 'test = aucun argent réel. live = argent réel. NULL = pas encore encaissé.';

CREATE OR REPLACE FUNCTION public.lyann_guard_stripe_funds()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
    IF TG_OP = 'UPDATE' AND NEW.stripe_funds IS NOT DISTINCT FROM OLD.stripe_funds THEN
        RETURN NEW;
    END IF;
    IF NEW.stripe_funds IS NULL THEN
        RETURN NEW;
    END IF;
    IF current_user NOT IN ('postgres', 'service_role', 'supabase_admin') THEN
        RAISE EXCEPTION 'Marque de paiement réservée au serveur.' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS lyann_guard_stripe_funds_missions ON public.missions;
CREATE TRIGGER lyann_guard_stripe_funds_missions
    BEFORE INSERT OR UPDATE OF stripe_funds ON public.missions
    FOR EACH ROW EXECUTE FUNCTION public.lyann_guard_stripe_funds();

DROP TRIGGER IF EXISTS lyann_guard_stripe_funds_payments ON public.payments;
CREATE TRIGGER lyann_guard_stripe_funds_payments
    BEFORE INSERT OR UPDATE OF stripe_funds ON public.payments
    FOR EACH ROW EXECUTE FUNCTION public.lyann_guard_stripe_funds();

REVOKE ALL ON FUNCTION public.lyann_guard_stripe_funds() FROM PUBLIC;
