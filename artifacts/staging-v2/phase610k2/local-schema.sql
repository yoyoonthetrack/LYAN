-- Isolated 067+068 fixture for 6.10K-2. Not applied on Staging or Production.

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    CREATE ROLE anon NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    CREATE ROLE authenticated NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
    CREATE ROLE service_role NOLOGIN;
  END IF;
END
$$;

CREATE SCHEMA IF NOT EXISTS auth;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql AS $$ SELECT NULL::uuid $$;
CREATE OR REPLACE FUNCTION auth.role() RETURNS text LANGUAGE sql AS $$ SELECT current_setting('request.jwt.claim.role', true) $$;

CREATE TABLE payments (
  id uuid PRIMARY KEY,
  payment_status text NOT NULL CHECK (payment_status IN (
    'CREATED', 'REQUIRES_ACTION', 'PROCESSING', 'SUCCEEDED', 'FAILED', 'CANCELLED',
    'REFUNDED', 'PARTIALLY_REFUNDED', 'DISPUTED'
  )),
  transfer_status text NOT NULL CHECK (transfer_status IN (
    'NOT_STARTED', 'PENDING_VALIDATION', 'TRANSFER_PROCESSING', 'TRANSFERRED',
    'TRANSFER_FAILED', 'REVERSAL_PENDING', 'REVERSAL_PROCESSING', 'REVERSED',
    'PARTIALLY_REVERSED', 'REVERSAL_FAILED'
  )),
  stripe_transfer_id text,
  stripe_refund_id text,
  stripe_reversal_id text,
  post_transfer_operation_id text,
  reversal_lock text CHECK (reversal_lock IS NULL OR reversal_lock = ('pending_rv_' || id::text)),
  refund_lock text CHECK (refund_lock IS NULL OR refund_lock = ('pending_re_after_' || id::text)),
  customer_total_cents bigint NOT NULL DEFAULT 4349,
  customer_fee_cents bigint NOT NULL DEFAULT 149,
  service_amount_cents bigint NOT NULL DEFAULT 4200,
  provider_net_cents bigint NOT NULL DEFAULT 4074,
  amount_refunded_cents bigint NOT NULL DEFAULT 0,
  customer_fee_refunded_cents bigint NOT NULL DEFAULT 0,
  service_refunded_cents bigint NOT NULL DEFAULT 0,
  provider_fee_reversed_cents bigint NOT NULL DEFAULT 0,
  provider_net_reversed_cents bigint NOT NULL DEFAULT 0,
  CHECK (reversal_lock IS NULL OR refund_lock IS NULL),
  CHECK (amount_refunded_cents <= customer_total_cents)
);

CREATE UNIQUE INDEX uq_payments_inflight_post_transfer_operation
  ON payments (post_transfer_operation_id)
  WHERE post_transfer_operation_id IS NOT NULL
    AND (reversal_lock IS NOT NULL OR refund_lock IS NOT NULL);

CREATE TABLE payment_adjustments (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  payment_id uuid NOT NULL REFERENCES payments(id),
  operation_id text,
  refund_amount_cents bigint,
  adjusted_service_amount_cents bigint,
  adjusted_customer_fee_cents bigint,
  adjusted_customer_total_cents bigint,
  adjusted_provider_fee_cents bigint,
  adjusted_provider_net_cents bigint,
  stripe_refund_id text,
  stripe_reversal_id text
);

CREATE UNIQUE INDEX uq_payment_adjustments_operation_id
  ON payment_adjustments (operation_id) WHERE operation_id IS NOT NULL;
CREATE UNIQUE INDEX uq_payment_adjustments_stripe_refund_id
  ON payment_adjustments (stripe_refund_id)
  WHERE stripe_refund_id IS NOT NULL AND stripe_refund_id NOT LIKE 'pending_re_%';
CREATE UNIQUE INDEX uq_payment_adjustments_stripe_reversal_id
  ON payment_adjustments (stripe_reversal_id)
  WHERE stripe_reversal_id IS NOT NULL AND stripe_reversal_id NOT LIKE 'pending_rv_%';

CREATE TABLE post_transfer_refund_requests (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  payment_id uuid NOT NULL REFERENCES payments(id),
  requested_cents bigint NOT NULL DEFAULT 4349,
  status text NOT NULL,
  executed_at timestamptz,
  execution_operation_id text,
  CHECK (
    (executed_at IS NULL AND execution_operation_id IS NULL)
    OR (executed_at IS NOT NULL AND execution_operation_id IS NOT NULL)
  )
);

CREATE UNIQUE INDEX uq_one_unexecuted_approved_post_transfer_request
  ON post_transfer_refund_requests (payment_id)
  WHERE status = 'ADMIN_APPROVED' AND executed_at IS NULL;

CREATE UNIQUE INDEX uq_post_transfer_request_execution_operation_id
  ON post_transfer_refund_requests (execution_operation_id)
  WHERE execution_operation_id IS NOT NULL;

CREATE TABLE post_transfer_refund_decisions (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  request_id uuid NOT NULL REFERENCES post_transfer_refund_requests(id),
  payment_id uuid NOT NULL REFERENCES payments(id),
  action text NOT NULL,
  operation_id text,
  decided_amount_cents bigint,
  created_at timestamptz DEFAULT now()
);

CREATE UNIQUE INDEX uq_post_transfer_decision_operation_id
  ON post_transfer_refund_decisions (operation_id)
  WHERE operation_id IS NOT NULL;

CREATE OR REPLACE FUNCTION prevent_client_post_transfer_lock_write()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public', 'pg_temp' AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND (
       NEW.reversal_lock IS DISTINCT FROM OLD.reversal_lock
       OR NEW.refund_lock IS DISTINCT FROM OLD.refund_lock
       OR NEW.post_transfer_operation_id IS DISTINCT FROM OLD.post_transfer_operation_id
     )
     AND SESSION_USER IN ('authenticated', 'anon')
  THEN
    RAISE EXCEPTION 'Les verrous post-Transfer sont réservés au serveur.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_prevent_client_post_transfer_lock_write
  BEFORE UPDATE ON payments
  FOR EACH ROW EXECUTE FUNCTION prevent_client_post_transfer_lock_write();

INSERT INTO payments (
  id, payment_status, transfer_status, stripe_transfer_id, stripe_reversal_id,
  post_transfer_operation_id, refund_lock
) VALUES (
  '11111111-1111-1111-1111-111111111111',
  'SUCCEEDED', 'REVERSED', 'tr_610k2', 'trr_1', 'op-1',
  'pending_re_after_11111111-1111-1111-1111-111111111111'
);

INSERT INTO payments (
  id, payment_status, transfer_status, stripe_transfer_id, stripe_reversal_id
) VALUES (
  '12222222-2222-2222-2222-222222222222',
  'SUCCEEDED', 'TRANSFERRED', 'tr_other', 'trr_other'
);

INSERT INTO post_transfer_refund_requests (id, payment_id, requested_cents, status)
VALUES (
  '31111111-1111-1111-1111-111111111111',
  '11111111-1111-1111-1111-111111111111',
  4349,
  'ADMIN_APPROVED'
);

INSERT INTO post_transfer_refund_decisions (request_id, payment_id, action, operation_id, decided_amount_cents)
VALUES (
  '31111111-1111-1111-1111-111111111111',
  '11111111-1111-1111-1111-111111111111',
  'ADMIN_APPROVED',
  'op-1',
  4349
);
