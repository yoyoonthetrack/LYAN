-- Rollback for 6.10Y hardened SQL 071. Do not apply on Production from this file.

BEGIN;

DROP FUNCTION IF EXISTS public.post_transfer_lock_step_secure(text, uuid, text, text, text, uuid, boolean);
DROP FUNCTION IF EXISTS public.post_transfer_lock_step_secure(text, uuid, text, text, text);

COMMIT;
