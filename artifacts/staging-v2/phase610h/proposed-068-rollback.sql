-- Rollback for proposed SQL 068. Safe only before these columns hold live locks.
-- After a confirmed post-transfer execution, dropping lock/executed columns is destructive.

BEGIN;

DROP TRIGGER IF EXISTS trg_prevent_client_post_transfer_lock_write ON public.payments;
DROP FUNCTION IF EXISTS public.prevent_client_post_transfer_lock_write();

DROP POLICY IF EXISTS post_transfer_refund_requests_insert ON public.post_transfer_refund_requests;
CREATE POLICY post_transfer_refund_requests_insert ON public.post_transfer_refund_requests
  FOR INSERT WITH CHECK (
    auth.uid() = requester_id
    AND auth.uid() <> provider_id
    AND status = 'OPEN'
    AND decided_by IS NULL
    AND decided_at IS NULL
    AND provider_response IS NULL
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

DROP INDEX IF EXISTS public.uq_post_transfer_request_execution_operation_id;
DROP INDEX IF EXISTS public.uq_one_unexecuted_approved_post_transfer_request;
DROP INDEX IF EXISTS public.uq_payments_inflight_post_transfer_operation;

ALTER TABLE public.post_transfer_refund_requests DROP CONSTRAINT IF EXISTS chk_post_transfer_request_executed;
ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS chk_payments_one_post_transfer_lock;
ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS chk_payments_refund_lock;
ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS chk_payments_reversal_lock;

ALTER TABLE public.post_transfer_refund_requests
  DROP COLUMN IF EXISTS execution_operation_id;
ALTER TABLE public.post_transfer_refund_requests
  DROP COLUMN IF EXISTS executed_at;

ALTER TABLE public.payments
  DROP COLUMN IF EXISTS refund_lock;
ALTER TABLE public.payments
  DROP COLUMN IF EXISTS reversal_lock;
ALTER TABLE public.payments
  DROP COLUMN IF EXISTS post_transfer_operation_id;

COMMIT;
