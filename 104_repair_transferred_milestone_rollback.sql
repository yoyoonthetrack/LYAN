-- Rollback of 104: removes the function only. Milestones already repaired stay RELEASED (their audit rows stay too).
BEGIN;
DROP FUNCTION IF EXISTS public.lyann_repair_transferred_milestone(uuid, jsonb, text);
COMMIT;
