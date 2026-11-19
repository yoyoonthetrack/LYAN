-- Rollback of 103: restore the one-argument functions by re-running 102_refund_milestone_sync_staging.sql
BEGIN;
DROP FUNCTION IF EXISTS public.lyann_refund_reconciliation(boolean, boolean);
DROP FUNCTION IF EXISTS public.lyann_sync_refunded_milestone(uuid, boolean);
DROP FUNCTION IF EXISTS public.lyann_refund_sync_verdict(uuid, boolean);
COMMIT;
-- then run 102_refund_milestone_sync_staging.sql
