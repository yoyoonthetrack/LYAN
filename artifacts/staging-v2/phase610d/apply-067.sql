-- PHASE 6.10D — applied copy of proposed-067-corrected.sql
-- plus REVOKE ALL FROM authenticated before least-privilege GRANT.
-- Staging V2 only. Do not apply on Production.

BEGIN;

ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS stripe_reversal_id text;

COMMENT ON COLUMN public.payments.stripe_reversal_id IS
  'Latest Stripe transfer reversal id, or pending_rv_<payment_id>. Never treat pending_rv_ as confirmed.';

ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS chk_payments_transfer_status;
ALTER TABLE public.payments
  ADD CONSTRAINT chk_payments_transfer_status
  CHECK (transfer_status IN (
    'NOT_STARTED',
    'PENDING_VALIDATION',
    'TRANSFER_PROCESSING',
    'TRANSFERRED',
    'TRANSFER_FAILED',
    'REVERSAL_PENDING',
    'REVERSAL_PROCESSING',
    'REVERSED',
    'PARTIALLY_REVERSED',
    'REVERSAL_FAILED'
  ));

ALTER TABLE public.payment_adjustments
  ADD COLUMN IF NOT EXISTS operation_id text;

COMMENT ON COLUMN public.payment_adjustments.operation_id IS
  'Stable post-transfer operation id. Required for new ledger rows. Not payment_id+amount.';

CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_adjustments_operation_id
  ON public.payment_adjustments (operation_id)
  WHERE operation_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_adjustments_stripe_refund_id
  ON public.payment_adjustments (stripe_refund_id)
  WHERE stripe_refund_id IS NOT NULL
    AND stripe_refund_id NOT LIKE 'pending_re_%';

CREATE UNIQUE INDEX IF NOT EXISTS uq_payment_adjustments_stripe_reversal_id
  ON public.payment_adjustments (stripe_reversal_id)
  WHERE stripe_reversal_id IS NOT NULL
    AND stripe_reversal_id NOT LIKE 'pending_rv_%';

CREATE TABLE IF NOT EXISTS public.post_transfer_refund_requests (
    id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
    payment_id uuid NOT NULL REFERENCES public.payments(id) ON DELETE RESTRICT,
    milestone_id uuid NOT NULL REFERENCES public.milestones(id) ON DELETE RESTRICT,
    requester_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
    provider_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
    requested_cents bigint NOT NULL CHECK (requested_cents > 0),
    reason text,
    status text NOT NULL DEFAULT 'OPEN'
      CHECK (status IN ('OPEN', 'PROVIDER_REPLIED', 'ADMIN_APPROVED', 'ADMIN_REJECTED', 'CANCELLED')),
    provider_response text CHECK (provider_response IS NULL OR provider_response IN ('accept', 'decline')),
    decided_by uuid NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
    decided_at timestamptz NULL,
    created_at timestamptz DEFAULT timezone('utc'::text, now()),
    updated_at timestamptz DEFAULT timezone('utc'::text, now())
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_one_open_post_transfer_refund_request
  ON public.post_transfer_refund_requests (payment_id)
  WHERE status IN ('OPEN', 'PROVIDER_REPLIED');

CREATE TABLE IF NOT EXISTS public.post_transfer_refund_decisions (
    id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
    request_id uuid NOT NULL REFERENCES public.post_transfer_refund_requests(id) ON DELETE RESTRICT,
    payment_id uuid NOT NULL REFERENCES public.payments(id) ON DELETE RESTRICT,
    actor_id uuid NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
    action text NOT NULL CHECK (action IN (
      'REQUESTED', 'PROVIDER_REPLIED', 'ADMIN_APPROVED', 'ADMIN_REJECTED'
    )),
    operation_id text,
    reason text,
    requested_cents bigint,
    decided_amount_cents bigint,
    created_at timestamptz DEFAULT timezone('utc'::text, now())
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_post_transfer_decision_operation_id
  ON public.post_transfer_refund_decisions (operation_id)
  WHERE operation_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_post_transfer_refund_requests_payment_id
  ON public.post_transfer_refund_requests (payment_id);
CREATE INDEX IF NOT EXISTS idx_post_transfer_refund_decisions_request_id
  ON public.post_transfer_refund_decisions (request_id);

ALTER TABLE public.post_transfer_refund_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.post_transfer_refund_decisions ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.post_transfer_refund_requests FROM PUBLIC, anon, authenticated;
REVOKE ALL ON TABLE public.post_transfer_refund_decisions FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON TABLE public.post_transfer_refund_requests TO authenticated;
GRANT SELECT ON TABLE public.post_transfer_refund_decisions TO authenticated;
GRANT ALL ON TABLE public.post_transfer_refund_requests TO service_role;
GRANT ALL ON TABLE public.post_transfer_refund_decisions TO service_role;

DROP POLICY IF EXISTS post_transfer_refund_requests_select ON public.post_transfer_refund_requests;
CREATE POLICY post_transfer_refund_requests_select ON public.post_transfer_refund_requests
  FOR SELECT USING (
    auth.uid() = requester_id
    OR auth.uid() = provider_id
    OR auth.role() = 'service_role'
  );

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

DROP POLICY IF EXISTS post_transfer_refund_decisions_select ON public.post_transfer_refund_decisions;
CREATE POLICY post_transfer_refund_decisions_select ON public.post_transfer_refund_decisions
  FOR SELECT USING (
    EXISTS (
      SELECT 1 FROM public.post_transfer_refund_requests r
      WHERE r.id = post_transfer_refund_decisions.request_id
        AND (r.requester_id = auth.uid() OR r.provider_id = auth.uid())
    )
    OR auth.role() = 'service_role'
  );

COMMIT;
