-- LYANN SQL 070 — proposed only. Do not apply in phase 6.10T.
-- Staging V2 candidate. Never apply on Production from this file.
-- Does not rewrite historical payments. Compatible with applied SQL 067/068/069.
-- Purpose: reject non-id Charge values (6.10Q latest_charge expanded object).

BEGIN;

ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS chk_payments_stripe_charge_id_shape;
ALTER TABLE public.payments
  ADD CONSTRAINT chk_payments_stripe_charge_id_shape
  CHECK (
    stripe_charge_id IS NULL
    OR stripe_charge_id LIKE 'ch\_%' ESCAPE '\'
    OR stripe_charge_id LIKE 'py\_%' ESCAPE '\'
  );

COMMENT ON CONSTRAINT chk_payments_stripe_charge_id_shape ON public.payments IS
  'Charge ids must be Stripe ch_ or py_ identifiers, never a serialized Charge object.';

COMMIT;
