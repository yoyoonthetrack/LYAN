-- PROPOSAL ONLY — rollback companion for 067. Do not apply in this phase.
-- Safe only if no row uses REVERSAL_PENDING or PARTIALLY_REVERSED.

BEGIN;

DROP POLICY IF EXISTS post_transfer_refund_decisions_select ON public.post_transfer_refund_decisions;
DROP POLICY IF EXISTS post_transfer_refund_requests_insert ON public.post_transfer_refund_requests;
DROP POLICY IF EXISTS post_transfer_refund_requests_select ON public.post_transfer_refund_requests;

DROP TABLE IF EXISTS public.post_transfer_refund_decisions;
DROP TABLE IF EXISTS public.post_transfer_refund_requests;

DROP INDEX IF EXISTS public.uq_payment_adjustments_stripe_reversal_id;
DROP INDEX IF EXISTS public.uq_payment_adjustments_stripe_refund_id;
DROP INDEX IF EXISTS public.uq_payment_adjustments_operation_id;

ALTER TABLE public.payment_adjustments
  DROP COLUMN IF EXISTS operation_id;

ALTER TABLE public.payments
  DROP COLUMN IF EXISTS stripe_reversal_id;

ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS chk_payments_transfer_status;
ALTER TABLE public.payments
  ADD CONSTRAINT chk_payments_transfer_status
  CHECK (transfer_status IN (
    'NOT_STARTED',
    'PENDING_VALIDATION',
    'TRANSFER_PROCESSING',
    'TRANSFERRED',
    'TRANSFER_FAILED',
    'REVERSAL_PROCESSING',
    'REVERSED',
    'REVERSAL_FAILED'
  ));

COMMIT;
