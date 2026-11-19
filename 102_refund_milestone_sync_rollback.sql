-- Rollback of migration 102 (Staging only). Milestones already CANCELLED by the trigger stay CANCELLED.
BEGIN;
DROP TRIGGER IF EXISTS trg_lyann_payment_refund_sync ON public.payments;
DROP FUNCTION IF EXISTS public.lyann_refund_reconciliation(boolean);
DROP FUNCTION IF EXISTS public.lyann_payment_refund_sync_trg();
DROP FUNCTION IF EXISTS public.lyann_sync_refunded_milestone(uuid);
DROP FUNCTION IF EXISTS public.lyann_refund_sync_verdict(uuid);
ALTER TABLE public.milestones DROP COLUMN IF EXISTS cancellation_reason;
COMMIT;
