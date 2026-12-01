-- Simulation de libération à J+10. Aucun transfert, aucune mission historique modifiée.
-- L'exécution reste fermée. Le versement manuel existant n'est pas remplacé.

CREATE TABLE IF NOT EXISTS public.lyann_auto_release_settings (
    id boolean PRIMARY KEY DEFAULT true CHECK (id),
    armed_at timestamptz,
    execution_enabled boolean NOT NULL DEFAULT false,
    CHECK (execution_enabled = false),
    CHECK (armed_at IS NULL)
);

INSERT INTO public.lyann_auto_release_settings (id, armed_at, execution_enabled)
VALUES (true, NULL, false)
ON CONFLICT (id) DO NOTHING;

COMMENT ON TABLE public.lyann_auto_release_settings IS
    'Libération automatique désactivée. Les missions déjà déclarées terminées ne sont pas reprises.';

CREATE OR REPLACE FUNCTION public.lyann_auto_release_plan(p_input jsonb)
RETURNS jsonb
LANGUAGE plpgsql
IMMUTABLE
AS $fn$
DECLARE
    v_completed timestamptz := NULLIF(p_input->>'completed_at', '')::timestamptz;
    v_armed timestamptz := NULLIF(p_input->>'armed_at', '')::timestamptz;
    v_release timestamptz;
    v_reasons jsonb := '[]'::jsonb;
    v_status text := upper(COALESCE(p_input->>'milestone_status', ''));
    v_payment text := upper(COALESCE(p_input->>'payment_status', ''));
    v_cancel text := upper(COALESCE(p_input->>'cancellation_status', ''));
    v_mission text := upper(COALESCE(p_input->>'mission_status', ''));
    v_transfer text := upper(COALESCE(p_input->>'transfer_status', ''));
BEGIN
    IF v_completed IS NULL OR v_armed IS NULL OR v_completed < v_armed THEN
        RETURN jsonb_build_object(
            'eligible', false, 'reason', 'not_retroactive',
            'execute', false, 'create_transfer', false,
            'manual_release', 'preserved', 'reminders', '[]'::jsonb
        );
    END IF;
    v_release := ((v_completed AT TIME ZONE 'Europe/Paris') + interval '10 days') AT TIME ZONE 'Europe/Paris';
    IF v_status = 'DISPUTED' OR v_payment = 'DISPUTED' OR COALESCE((p_input->>'charge_disputed')::boolean, false) THEN
        v_reasons := v_reasons || '"dispute"'::jsonb;
    END IF;
    IF v_cancel IN ('REQUESTED', 'ACCEPTED') THEN
        v_reasons := v_reasons || '"cancellation"'::jsonb;
    END IF;
    IF v_mission IN ('DISPUTED', 'CANCELLED', 'CANCELED') THEN
        v_reasons := v_reasons || '"mission"'::jsonb;
    END IF;
    IF jsonb_array_length(v_reasons) > 0 THEN
        RETURN jsonb_build_object(
            'eligible', false, 'reason', 'suspended', 'suspended', v_reasons,
            'execute', false, 'create_transfer', false, 'manual_release', 'preserved',
            'release_at', v_release, 'reminders', '[]'::jsonb,
            'idempotency_key', 'tr_milestone_' || COALESCE(p_input->>'milestone_id', '')
        );
    END IF;
    IF NULLIF(p_input->>'transfer_id', '') IS NOT NULL OR v_transfer = 'TRANSFERRED' THEN
        RETURN jsonb_build_object(
            'eligible', false, 'reason', 'already_transferred',
            'execute', false, 'create_transfer', false, 'manual_release', 'preserved',
            'release_at', v_release, 'reminders', '[]'::jsonb,
            'idempotency_key', 'tr_milestone_' || COALESCE(p_input->>'milestone_id', '')
        );
    END IF;
    IF v_transfer = 'TRANSFER_PROCESSING' THEN
        RETURN jsonb_build_object(
            'eligible', false, 'reason', 'existing_lock',
            'execute', false, 'create_transfer', false, 'manual_release', 'preserved',
            'release_at', v_release, 'reminders', '[]'::jsonb,
            'idempotency_key', 'tr_milestone_' || COALESCE(p_input->>'milestone_id', '')
        );
    END IF;
    RETURN jsonb_build_object(
        'eligible', v_status = 'COMPLETED' AND v_payment = 'SUCCEEDED',
        'reason', CASE WHEN v_status = 'COMPLETED' AND v_payment = 'SUCCEEDED' THEN 'waiting' ELSE 'not_ready' END,
        'execute', false,
        'create_transfer', false,
        'manual_release', 'preserved',
        'release_at', v_release,
        'reminder_j2', ((v_completed AT TIME ZONE 'Europe/Paris') + interval '2 days') AT TIME ZONE 'Europe/Paris',
        'reminder_j8', ((v_completed AT TIME ZONE 'Europe/Paris') + interval '8 days') AT TIME ZONE 'Europe/Paris',
        'idempotency_key', 'tr_milestone_' || COALESCE(p_input->>'milestone_id', ''),
        'mechanism', 'retryMilestoneTransfer'
    );
END
$fn$;

CREATE OR REPLACE FUNCTION public.lyann_my_auto_release_preview()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
    v_armed timestamptz;
BEGIN
    IF auth.uid() IS NULL THEN
        RAISE EXCEPTION 'Non authentifié' USING ERRCODE = '42501';
    END IF;
    SELECT armed_at INTO v_armed FROM public.lyann_auto_release_settings WHERE id = true;
    RETURN jsonb_build_object(
        'execution', false,
        'armed_at', v_armed,
        'missions', COALESCE((
            SELECT jsonb_agg(public.lyann_auto_release_plan(jsonb_build_object(
                'completed_at', m.completed_at,
                'armed_at', v_armed,
                'milestone_status', m.status,
                'cancellation_status', m.cancellation_status,
                'milestone_id', m.id
            )))
              FROM public.milestones m
             WHERE v_armed IS NOT NULL
               AND m.completed_at IS NOT NULL
               AND m.completed_at >= v_armed
        ), '[]'::jsonb)
    );
END
$fn$;

CREATE OR REPLACE FUNCTION public.lyann_execute_auto_release(p_milestone uuid)
RETURNS void
LANGUAGE plpgsql
AS $fn$
BEGIN
    RAISE EXCEPTION 'Libération automatique désactivée' USING ERRCODE = '42501';
END
$fn$;

REVOKE ALL ON public.lyann_auto_release_settings FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lyann_auto_release_plan(jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lyann_execute_auto_release(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lyann_my_auto_release_preview() TO authenticated;
