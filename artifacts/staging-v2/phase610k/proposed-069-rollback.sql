-- Rollback for proposed SQL 069. Destructive of the RPC only.
-- Does not touch payments, adjustments, or SQL 067/068 columns.

BEGIN;

DROP FUNCTION IF EXISTS public.confirm_post_transfer_refund_secure(
    uuid, uuid, text, text, text, bigint, bigint, bigint, bigint, bigint
);

COMMIT;
