-- Isolated local fixture mirroring SQL 067 lock-relevant objects.
-- Not applied on Staging or Production.

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

CREATE TABLE payments (
  id uuid PRIMARY KEY,
  payment_status text NOT NULL CHECK (payment_status IN (
    'CREATED', 'SUCCEEDED', 'REFUNDED', 'PARTIALLY_REFUNDED', 'DISPUTED'
  )),
  transfer_status text NOT NULL CHECK (transfer_status IN (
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
  )),
  stripe_transfer_id text,
  stripe_refund_id text,
  stripe_reversal_id text,
  customer_total_cents bigint NOT NULL DEFAULT 4349,
  provider_net_cents bigint NOT NULL DEFAULT 4074,
  amount_refunded_cents bigint NOT NULL DEFAULT 0,
  provider_net_reversed_cents bigint NOT NULL DEFAULT 0
);

CREATE TABLE payment_adjustments (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  payment_id uuid NOT NULL REFERENCES payments(id),
  operation_id text,
  refund_amount_cents bigint,
  adjusted_provider_net_cents bigint,
  stripe_refund_id text,
  stripe_reversal_id text
);

CREATE UNIQUE INDEX uq_payment_adjustments_operation_id
  ON payment_adjustments (operation_id)
  WHERE operation_id IS NOT NULL;

CREATE UNIQUE INDEX uq_payment_adjustments_stripe_refund_id
  ON payment_adjustments (stripe_refund_id)
  WHERE stripe_refund_id IS NOT NULL
    AND stripe_refund_id NOT LIKE 'pending_re_%';

CREATE UNIQUE INDEX uq_payment_adjustments_stripe_reversal_id
  ON payment_adjustments (stripe_reversal_id)
  WHERE stripe_reversal_id IS NOT NULL
    AND stripe_reversal_id NOT LIKE 'pending_rv_%';

CREATE TABLE post_transfer_refund_requests (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  payment_id uuid NOT NULL REFERENCES payments(id),
  requested_cents bigint NOT NULL CHECK (requested_cents > 0),
  status text NOT NULL DEFAULT 'OPEN' CHECK (status IN (
    'OPEN', 'PROVIDER_REPLIED', 'ADMIN_APPROVED', 'ADMIN_REJECTED', 'CANCELLED'
  ))
);

CREATE UNIQUE INDEX uq_one_open_post_transfer_refund_request
  ON post_transfer_refund_requests (payment_id)
  WHERE status IN ('OPEN', 'PROVIDER_REPLIED');

CREATE TABLE post_transfer_refund_decisions (
  id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
  request_id uuid NOT NULL REFERENCES post_transfer_refund_requests(id),
  payment_id uuid NOT NULL REFERENCES payments(id),
  action text NOT NULL CHECK (action IN (
    'REQUESTED', 'PROVIDER_REPLIED', 'ADMIN_APPROVED', 'ADMIN_REJECTED'
  )),
  operation_id text
);

CREATE UNIQUE INDEX uq_post_transfer_decision_operation_id
  ON post_transfer_refund_decisions (operation_id)
  WHERE operation_id IS NOT NULL;

INSERT INTO payments (id, payment_status, transfer_status, stripe_transfer_id)
VALUES ('11111111-1111-1111-1111-111111111111', 'SUCCEEDED', 'TRANSFERRED', 'tr_local_610h');
