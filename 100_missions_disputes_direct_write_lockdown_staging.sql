-- LYANN Migration 100 — close direct client writes on public.missions and public.disputes.
-- PREPARED, NOT APPLIED. Staging only (tdktfbtqceldlaeqjtow). Needs its own authorization. Never Production without a separate, explicit decision.
-- Rollback: 100_missions_disputes_direct_write_lockdown_rollback.sql
--
-- Finding (E2E audit, Staging, 2026-11-19), reproduced with two real member sessions through PostgREST:
--   public.missions  "Involved parties can update missions"  FOR UPDATE USING (auth.uid() = requester_id OR auth.uid() = helper_id)   (schema.sql, never removed)
--   public.missions  "Users can create missions"             FOR INSERT WITH CHECK (auth.uid() = requester_id OR auth.uid() = helper_id)
--   public.disputes  disputes_insert_policy                  FOR INSERT WITH CHECK ((auth.uid() = requester_id) OR (auth.role() = 'service_role'))
-- Consequences observed:
--   * the requester or the Lyanneur sets missions.status = 'CANCELLED' on a mission whose payment is secured: this bypasses cancel_mission_secure
--     (migration 87 guard) and stops work, validation and transfers (missionBlocksMoneyStep), leaving the funds waiting for an operator;
--   * either party sets missions.status = 'COMPLETED' while the milestone and the payment are DISPUTED; the status trigger then writes a
--     mission_completed timeline event and a MISSION_COMPLETED notification to the other party (forged business event);
--   * a member inserts a mission directly with status COMPLETED;
--   * a requester inserts a complete OPEN dispute row on their own mission and it enters the back-office queue without any payment freeze.
-- missions.helper_id is already protected by a trigger (P0001); that guard is not touched.
--
-- Legitimate writers are unaffected. Every function that writes to missions or disputes is SECURITY DEFINER owned by postgres (bypassrls):
-- accept_proposal_secure, accept_request_quote, cancel_mission_secure, lyann_mark_request_completed_on_release, mark_milestone_done_secure,
-- start_mission_secure, validate_milestone_secure. The API server uses the service_role client (api/server.js: missions insert, disputes insert
-- in /v1/milestones/raise-dispute). No web, iOS or Android client code writes to these two tables; they only SELECT.
--
-- Scope: two policies on missions, one policy on disputes, and the matching write grants for anon and authenticated.
-- SELECT policies and SELECT grants are kept. No data, function or trigger is touched.

BEGIN;

DO $pre$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'missions'
                   AND policyname = 'Involved parties can update missions' AND cmd = 'UPDATE') THEN
        RAISE EXCEPTION 'migration 100: policy "Involved parties can update missions" not found as expected';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'missions'
                   AND policyname = 'Users can create missions' AND cmd = 'INSERT') THEN
        RAISE EXCEPTION 'migration 100: policy "Users can create missions" not found as expected';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'disputes'
                   AND policyname = 'disputes_insert_policy' AND cmd = 'INSERT') THEN
        RAISE EXCEPTION 'migration 100: policy disputes_insert_policy not found as expected';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'missions' AND cmd = 'SELECT')
       OR NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'disputes' AND cmd = 'SELECT') THEN
        RAISE EXCEPTION 'migration 100: a SELECT policy is missing; refusing to continue';
    END IF;
    IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.missions'::regclass)
       OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.disputes'::regclass) THEN
        RAISE EXCEPTION 'migration 100: RLS is disabled on missions or disputes';
    END IF;
END
$pre$;

DROP POLICY "Involved parties can update missions" ON public.missions;
DROP POLICY "Users can create missions" ON public.missions;
DROP POLICY disputes_insert_policy ON public.disputes;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.missions FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.disputes FROM anon, authenticated;

DO $post$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename IN ('missions', 'disputes')
               AND cmd IN ('INSERT', 'UPDATE', 'DELETE', 'ALL')
               AND (roles && ARRAY['public', 'anon', 'authenticated']::name[])) THEN
        RAISE EXCEPTION 'migration 100: a client write policy still exists on missions or disputes';
    END IF;
    IF has_table_privilege('authenticated', 'public.missions', 'UPDATE')
       OR has_table_privilege('authenticated', 'public.missions', 'INSERT')
       OR has_table_privilege('anon', 'public.missions', 'UPDATE')
       OR has_table_privilege('authenticated', 'public.disputes', 'INSERT')
       OR has_table_privilege('anon', 'public.disputes', 'INSERT') THEN
        RAISE EXCEPTION 'migration 100: a client write grant still exists on missions or disputes';
    END IF;
    IF NOT has_table_privilege('authenticated', 'public.missions', 'SELECT')
       OR NOT has_table_privilege('authenticated', 'public.disputes', 'SELECT') THEN
        RAISE EXCEPTION 'migration 100: SELECT was removed from authenticated';
    END IF;
END
$post$;

COMMIT;
