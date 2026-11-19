-- Rollback of migration 100 — restores the captured policies and grants exactly. Staging only.
-- Captured before the change: missions and disputes granted DELETE, INSERT, REFERENCES, SELECT, TRIGGER, TRUNCATE, UPDATE to anon and authenticated.
BEGIN;

DROP POLICY IF EXISTS "Involved parties can update missions" ON public.missions;
DROP POLICY IF EXISTS "Users can create missions" ON public.missions;
DROP POLICY IF EXISTS disputes_insert_policy ON public.disputes;

CREATE POLICY "Involved parties can update missions" ON public.missions FOR UPDATE TO public
    USING ((auth.uid() = requester_id) OR (auth.uid() = helper_id));
CREATE POLICY "Users can create missions" ON public.missions FOR INSERT TO public
    WITH CHECK ((auth.uid() = requester_id) OR (auth.uid() = helper_id));
CREATE POLICY disputes_insert_policy ON public.disputes FOR INSERT TO public
    WITH CHECK ((auth.uid() = requester_id) OR (auth.role() = 'service_role'::text));

GRANT INSERT, UPDATE, DELETE, TRUNCATE ON public.missions TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE, TRUNCATE ON public.disputes TO anon, authenticated;

COMMIT;
