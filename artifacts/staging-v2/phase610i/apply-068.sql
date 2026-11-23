-- LYANN SQL 068 — proposed only. Do not apply without a later authorization.
-- Staging V2 candidate. Never apply on Production from this file.
-- Compatible with applied SQL 067. Does not rewrite historical payment amounts.

BEGIN;

ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS post_transfer_operation_id text;

ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS reversal_lock text;

ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS refund_lock text;

COMMENT ON COLUMN public.payments.post_transfer_operation_id IS
  'Holder of the current in-flight post-transfer operation. Survives process restart.';
COMMENT ON COLUMN public.payments.reversal_lock IS
  'pending_rv_<payment_id> while a reversal is reserved. Never store a confirmed trr_ here.';
COMMENT ON COLUMN public.payments.refund_lock IS
  'pending_re_after_<payment_id> while a post-transfer refund is reserved. Never store a confirmed re_ here.';

ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS chk_payments_reversal_lock;
ALTER TABLE public.payments
  ADD CONSTRAINT chk_payments_reversal_lock
  CHECK (reversal_lock IS NULL OR reversal_lock = ('pending_rv_' || id::text));

ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS chk_payments_refund_lock;
ALTER TABLE public.payments
  ADD CONSTRAINT chk_payments_refund_lock
  CHECK (refund_lock IS NULL OR refund_lock = ('pending_re_after_' || id::text));

ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS chk_payments_one_post_transfer_lock;
ALTER TABLE public.payments
  ADD CONSTRAINT chk_payments_one_post_transfer_lock
  CHECK (reversal_lock IS NULL OR refund_lock IS NULL);

CREATE UNIQUE INDEX IF NOT EXISTS uq_payments_inflight_post_transfer_operation
  ON public.payments (post_transfer_operation_id)
  WHERE post_transfer_operation_id IS NOT NULL
    AND (reversal_lock IS NOT NULL OR refund_lock IS NOT NULL);

ALTER TABLE public.post_transfer_refund_requests
  ADD COLUMN IF NOT EXISTS executed_at timestamptz;

ALTER TABLE public.post_transfer_refund_requests
  ADD COLUMN IF NOT EXISTS execution_operation_id text;

ALTER TABLE public.post_transfer_refund_requests DROP CONSTRAINT IF EXISTS chk_post_transfer_request_executed;
ALTER TABLE public.post_transfer_refund_requests
  ADD CONSTRAINT chk_post_transfer_request_executed
  CHECK (
    (executed_at IS NULL AND execution_operation_id IS NULL)
    OR (executed_at IS NOT NULL AND execution_operation_id IS NOT NULL)
  );

CREATE UNIQUE INDEX IF NOT EXISTS uq_one_unexecuted_approved_post_transfer_request
  ON public.post_transfer_refund_requests (payment_id)
  WHERE status = 'ADMIN_APPROVED'
    AND executed_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_post_transfer_request_execution_operation_id
  ON public.post_transfer_refund_requests (execution_operation_id)
  WHERE execution_operation_id IS NOT NULL;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER ON TABLE public.payments FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.payments TO authenticated;
GRANT ALL ON TABLE public.payments TO service_role;

REVOKE UPDATE, DELETE, TRUNCATE, TRIGGER ON TABLE public.post_transfer_refund_requests FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON TABLE public.post_transfer_refund_requests TO authenticated;
GRANT ALL ON TABLE public.post_transfer_refund_requests TO service_role;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE, TRIGGER ON TABLE public.payment_adjustments FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.payment_adjustments TO authenticated;
GRANT ALL ON TABLE public.payment_adjustments TO service_role;

DROP POLICY IF EXISTS post_transfer_refund_requests_insert ON public.post_transfer_refund_requests;
CREATE POLICY post_transfer_refund_requests_insert ON public.post_transfer_refund_requests
  FOR INSERT WITH CHECK (
    auth.uid() = requester_id
    AND auth.uid() <> provider_id
    AND status = 'OPEN'
    AND decided_by IS NULL
    AND decided_at IS NULL
    AND provider_response IS NULL
    AND executed_at IS NULL
    AND execution_operation_id IS NULL
    AND EXISTS (
      SELECT 1
      FROM public.payments p
      WHERE p.id = payment_id
        AND p.requester_id = auth.uid()
        AND p.provider_id = post_transfer_refund_requests.provider_id
        AND p.milestone_id = post_transfer_refund_requests.milestone_id
        AND (
          p.transfer_status IN ('TRANSFERRED', 'REVERSAL_PROCESSING', 'REVERSED', 'PARTIALLY_REVERSED', 'REVERSAL_FAILED')
          OR p.stripe_transfer_id IS NOT NULL
        )
    )
  );

CREATE OR REPLACE FUNCTION public.prevent_client_post_transfer_lock_write()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  IF TG_OP = 'UPDATE'
     AND (
       NEW.reversal_lock IS DISTINCT FROM OLD.reversal_lock
       OR NEW.refund_lock IS DISTINCT FROM OLD.refund_lock
       OR NEW.post_transfer_operation_id IS DISTINCT FROM OLD.post_transfer_operation_id
     )
     AND COALESCE(auth.role(), '') IN ('authenticated', 'anon')
  THEN
    RAISE EXCEPTION 'Les verrous post-Transfer sont réservés au serveur.'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_prevent_client_post_transfer_lock_write ON public.payments;
CREATE TRIGGER trg_prevent_client_post_transfer_lock_write
  BEFORE UPDATE ON public.payments
  FOR EACH ROW
  EXECUTE FUNCTION public.prevent_client_post_transfer_lock_write();

REVOKE ALL ON FUNCTION public.prevent_client_post_transfer_lock_write() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.prevent_client_post_transfer_lock_write() TO service_role;

COMMIT;
