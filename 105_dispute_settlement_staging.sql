-- LYANN Migration 105 — répartition partielle des fonds d'un litige (back-office, fiche de litige existante).
-- Status: applied on Staging only (tdktfbtqceldlaeqjtow) on 2026-11-20, version 20261120135113. Never applied to Production.
--
-- Besoin : un administrateur autorisé décide, depuis la fiche de litige, quelle part (pourcentage entier 0 à 99)
-- revient au Lyanneur et quelle part est remboursée au demandeur. 100/0 reste la libération standard.
--
-- Contenu :
--   1. disputes : colonnes de décision (part, montants, statut du règlement, identifiants Stripe) ; contrainte
--      remboursé + versé + conservé = total ; un seul règlement par paiement.
--   2. dispute_settlement_runtime : bail d'exécution, numéro d'essai du transfert, dernière erreur. Table sans
--      politique RLS : réservée au serveur (service_role) et aux fonctions SECURITY DEFINER ci-dessous.
--   3. Fonctions transactionnelles (service_role uniquement) : decide, claim, release, reserve_refund,
--      unreserve_refund, record_refund, bump_attempt, review, record_transfer. Chaque écriture vérifie le jeton de
--      bail, rejoue sans effet double et écrit l'audit dans la même transaction.
--   4. lyann_request_money_settled : un jalon RELEASED dont le paiement est PARTIALLY_REFUNDED est « livré » seulement
--      si un règlement de litige DONE porte exactement le transfert enregistré. Sans cela, la fin de demande (migration
--      101) refuserait la libération du solde. Aucune autre règle de la migration 101 ne change.
-- Aucune opération Stripe ici. Les remboursements et transferts restent fermés côté serveur tant que
-- LYANN_DISPUTE_SETTLEMENT_EXECUTION n'est pas "1".
-- 0/100 : record_refund annule le jalon (un jalon en litige est DISPUTED, état que la synchronisation 102/103 ne traite pas),
--         puis, si toutes les étapes du devis retenu sont annulées, passe la mission et l'annonce à CANCELLED
--         (elles ne restent pas « en cours »). Les répartitions partielles ne touchent pas ce chemin.
-- Rollback: 105_dispute_settlement_rollback.sql
BEGIN;

ALTER TABLE public.disputes
    ADD COLUMN IF NOT EXISTS provider_share_pct smallint,
    ADD COLUMN IF NOT EXISTS settlement_total_cents bigint,
    ADD COLUMN IF NOT EXISTS settlement_refund_cents bigint,
    ADD COLUMN IF NOT EXISTS settlement_release_cents bigint,
    ADD COLUMN IF NOT EXISTS settlement_retained_cents bigint,
    ADD COLUMN IF NOT EXISTS settlement_status text,
    ADD COLUMN IF NOT EXISTS settlement_decided_by uuid,
    ADD COLUMN IF NOT EXISTS settlement_decided_at timestamptz,
    ADD COLUMN IF NOT EXISTS settlement_refund_id text,
    ADD COLUMN IF NOT EXISTS settlement_transfer_id text,
    ADD COLUMN IF NOT EXISTS settlement_executed_at timestamptz;

ALTER TABLE public.disputes DROP CONSTRAINT IF EXISTS chk_disputes_settlement;
ALTER TABLE public.disputes ADD CONSTRAINT chk_disputes_settlement CHECK (
    settlement_status IS NULL
    OR (
        settlement_status IN ('PLANNED', 'REFUND_DONE', 'DONE', 'REVIEW')
        AND provider_share_pct BETWEEN 0 AND 99
        AND settlement_total_cents > 0
        AND settlement_refund_cents >= 0
        AND settlement_release_cents >= 0
        AND settlement_retained_cents >= 0
        AND settlement_refund_cents + settlement_release_cents + settlement_retained_cents = settlement_total_cents
    )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_disputes_one_settlement_per_payment
    ON public.disputes (payment_id)
    WHERE settlement_status IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.dispute_settlement_runtime (
    dispute_id uuid PRIMARY KEY REFERENCES public.disputes(id) ON DELETE CASCADE,
    claim_token uuid,
    claimed_by uuid,
    claimed_until timestamptz,
    transfer_attempt integer NOT NULL DEFAULT 1 CHECK (transfer_attempt >= 1),
    last_error text,
    updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.dispute_settlement_runtime ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.dispute_settlement_runtime FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.dispute_settlement_runtime TO service_role;

-- Audit interne : jamais exposé.
CREATE OR REPLACE FUNCTION public.lyann_dispute_settlement_log(p_dispute_id uuid, p_admin uuid, p_action text, p_meta jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
    INSERT INTO public.dispute_events (dispute_id, actor_id, event_type, metadata)
    VALUES (p_dispute_id, p_admin, p_action, COALESCE(p_meta, '{}'::jsonb));
    INSERT INTO public.admin_audit_events (actor_type, actor_id, actor_name, action, module_name, target_type, target_id, metadata, created_at)
    VALUES ('ADMIN', p_admin,
            COALESCE((SELECT NULLIF(btrim(email), '') FROM public.profiles WHERE id = p_admin), 'Admin'),
            p_action, 'Litiges', 'dispute', p_dispute_id::text, COALESCE(p_meta, '{}'::jsonb), now());
END;
$function$;
REVOKE ALL ON FUNCTION public.lyann_dispute_settlement_log(uuid, uuid, text, jsonb) FROM PUBLIC, anon, authenticated;

-- 1. Décision : enregistrée avant toute exécution, recalculée côté base.
CREATE OR REPLACE FUNCTION public.lyann_dispute_settlement_decide(
    p_dispute_id uuid, p_admin uuid, p_pct integer, p_note text, p_plan jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    d public.disputes%ROWTYPE;
    p public.payments%ROWTYPE;
    v_gross bigint;
    v_comm bigint;
    v_transfer bigint;
    v_refund bigint;
    v_retained bigint;
BEGIN
    IF p_pct IS NULL OR p_pct < 0 OR p_pct > 99 THEN
        RETURN jsonb_build_object('ok', false, 'http', 400, 'code', 'INVALID_PERCENT');
    END IF;
    IF COALESCE(btrim(p_note), '') = '' THEN
        RETURN jsonb_build_object('ok', false, 'http', 400, 'code', 'NOTE_REQUIRED');
    END IF;
    SELECT * INTO d FROM public.disputes WHERE id = p_dispute_id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'http', 404, 'code', 'DISPUTE_NOT_FOUND'); END IF;
    IF d.settlement_status IS NOT NULL THEN
        RETURN jsonb_build_object('ok', false, 'http', 409, 'code', 'ALREADY_DECIDED');
    END IF;
    IF upper(COALESCE(d.status, '')) IN ('RESOLVED_PROVIDER', 'CANCELLED', 'RESOLVED_REFUND', 'RESOLVED_PAYOUT', 'CLOSED') THEN
        RETURN jsonb_build_object('ok', false, 'http', 409, 'code', 'DISPUTE_CLOSED');
    END IF;
    SELECT * INTO p FROM public.payments WHERE id = d.payment_id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'http', 404, 'code', 'PAYMENT_NOT_FOUND'); END IF;
    IF p.payment_status IS DISTINCT FROM 'DISPUTED' THEN
        RETURN jsonb_build_object('ok', false, 'http', 409, 'code', 'PAYMENT_STATE');
    END IF;
    IF p.stripe_transfer_id IS NOT NULL
       OR COALESCE(p.transfer_status, '') IN ('TRANSFERRED', 'TRANSFER_PROCESSING', 'REVERSAL_PROCESSING', 'REVERSED', 'PARTIALLY_REVERSED', 'REVERSAL_FAILED') THEN
        RETURN jsonb_build_object('ok', false, 'http', 409, 'code', 'TRANSFER_EXISTS');
    END IF;
    IF p.stripe_refund_id IS NOT NULL OR COALESCE(p.amount_refunded_cents, 0) > 0 THEN
        RETURN jsonb_build_object('ok', false, 'http', 409, 'code', 'REFUND_EXISTS');
    END IF;

    v_gross := (p.service_amount_cents * p_pct + 50) / 100;
    v_comm := (v_gross * 3 + 50) / 100;
    v_transfer := v_gross - v_comm;
    IF p_pct = 0 THEN
        v_refund := p.customer_total_cents;
        v_retained := 0;
    ELSE
        v_refund := p.service_amount_cents - v_gross;
        v_retained := p.customer_fee_cents + v_comm;
        IF v_transfer <= 0 THEN RETURN jsonb_build_object('ok', false, 'http', 409, 'code', 'SHARE_TOO_SMALL'); END IF;
        IF v_refund <= 0 THEN RETURN jsonb_build_object('ok', false, 'http', 409, 'code', 'REFUND_TOO_SMALL'); END IF;
    END IF;
    IF v_refund + v_transfer + v_retained <> p.customer_total_cents
       OR (p_plan->>'total_cents')::bigint IS DISTINCT FROM p.customer_total_cents
       OR (p_plan->>'refund_cents')::bigint IS DISTINCT FROM v_refund
       OR (p_plan->>'transfer_cents')::bigint IS DISTINCT FROM v_transfer
       OR (p_plan->>'retained_cents')::bigint IS DISTINCT FROM v_retained THEN
        RETURN jsonb_build_object('ok', false, 'http', 409, 'code', 'PLAN_MISMATCH');
    END IF;

    UPDATE public.disputes SET
        status = CASE WHEN p_pct = 0 THEN 'RESOLVED_CLIENT' ELSE 'RESOLVED_PARTIAL' END,
        resolution_type = CASE WHEN p_pct = 0 THEN 'FULL_REFUND' ELSE 'PARTIAL_SETTLEMENT' END,
        resolution_note = btrim(p_note),
        resolved_at = COALESCE(resolved_at, now()),
        resolved_by = COALESCE(resolved_by, p_admin),
        provider_share_pct = p_pct,
        settlement_total_cents = p.customer_total_cents,
        settlement_refund_cents = v_refund,
        settlement_release_cents = v_transfer,
        settlement_retained_cents = v_retained,
        settlement_status = 'PLANNED',
        settlement_decided_by = p_admin,
        settlement_decided_at = now(),
        updated_at = now()
    WHERE id = d.id;
    INSERT INTO public.dispute_settlement_runtime (dispute_id) VALUES (d.id) ON CONFLICT (dispute_id) DO NOTHING;
    PERFORM public.lyann_dispute_settlement_log(d.id, p_admin, 'DISPUTE_SETTLEMENT_DECIDED', jsonb_build_object(
        'provider_share_pct', p_pct, 'refund_cents', v_refund, 'release_cents', v_transfer, 'retained_cents', v_retained,
        'total_cents', p.customer_total_cents, 'note', btrim(p_note), 'stripe_execution', false));
    RETURN jsonb_build_object('ok', true, 'status', 'PLANNED');
END;
$function$;

-- 2. Bail d'exécution : un seul exécutant à la fois (deux administrateurs, double clic).
CREATE OR REPLACE FUNCTION public.lyann_dispute_settlement_claim(p_dispute_id uuid, p_admin uuid, p_lease_seconds integer DEFAULT 120)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    d public.disputes%ROWTYPE;
    rt public.dispute_settlement_runtime%ROWTYPE;
    v_token uuid := gen_random_uuid();
BEGIN
    SELECT * INTO d FROM public.disputes WHERE id = p_dispute_id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'code', 'DISPUTE_NOT_FOUND'); END IF;
    IF d.settlement_status IS NULL THEN RETURN jsonb_build_object('ok', false, 'code', 'NO_DECISION'); END IF;
    IF d.settlement_status = 'DONE' THEN RETURN jsonb_build_object('ok', false, 'code', 'ALREADY_DONE'); END IF;
    IF d.settlement_status = 'REVIEW' THEN RETURN jsonb_build_object('ok', false, 'code', 'REVIEW_REQUIRED'); END IF;
    INSERT INTO public.dispute_settlement_runtime (dispute_id) VALUES (d.id) ON CONFLICT (dispute_id) DO NOTHING;
    SELECT * INTO rt FROM public.dispute_settlement_runtime WHERE dispute_id = d.id FOR UPDATE;
    IF rt.claimed_until IS NOT NULL AND rt.claimed_until > now() THEN
        RETURN jsonb_build_object('ok', false, 'code', 'SETTLEMENT_IN_PROGRESS');
    END IF;
    UPDATE public.dispute_settlement_runtime
       SET claim_token = v_token, claimed_by = p_admin,
           claimed_until = now() + make_interval(secs => GREATEST(LEAST(COALESCE(p_lease_seconds, 120), 600), 15)),
           updated_at = now()
     WHERE dispute_id = d.id;
    RETURN jsonb_build_object('ok', true, 'token', v_token, 'attempt', rt.transfer_attempt, 'status', d.settlement_status);
END;
$function$;

CREATE OR REPLACE FUNCTION public.lyann_dispute_settlement_release(p_dispute_id uuid, p_token uuid, p_error text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
    UPDATE public.dispute_settlement_runtime
       SET claim_token = NULL, claimed_until = NULL, last_error = p_error, updated_at = now()
     WHERE dispute_id = p_dispute_id AND claim_token = p_token;
    RETURN jsonb_build_object('ok', true);
END;
$function$;

-- Vérifie le bail et verrouille litige + paiement. Renvoie NULL si le bail est valide.
CREATE OR REPLACE FUNCTION public.lyann_dispute_settlement_claim_ok(p_dispute_id uuid, p_token uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
    SELECT EXISTS (
        SELECT 1 FROM public.dispute_settlement_runtime
         WHERE dispute_id = p_dispute_id AND claim_token = p_token AND p_token IS NOT NULL
           AND claimed_until IS NOT NULL AND claimed_until > now());
$function$;
REVOKE ALL ON FUNCTION public.lyann_dispute_settlement_claim_ok(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- 3. Réservation du remboursement : même marqueur pending_re_<paymentId> que le remboursement standard.
CREATE OR REPLACE FUNCTION public.lyann_dispute_settlement_reserve_refund(p_dispute_id uuid, p_token uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    d public.disputes%ROWTYPE;
    p public.payments%ROWTYPE;
BEGIN
    SELECT * INTO d FROM public.disputes WHERE id = p_dispute_id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'code', 'DISPUTE_NOT_FOUND'); END IF;
    IF NOT public.lyann_dispute_settlement_claim_ok(p_dispute_id, p_token) THEN
        RETURN jsonb_build_object('ok', false, 'code', 'CLAIM_LOST');
    END IF;
    IF d.settlement_status IS DISTINCT FROM 'PLANNED' THEN
        RETURN jsonb_build_object('ok', false, 'code', 'SETTLEMENT_STATE');
    END IF;
    SELECT * INTO p FROM public.payments WHERE id = d.payment_id FOR UPDATE;
    IF p.payment_status = 'DISPUTED' AND p.stripe_refund_id IS NULL AND p.stripe_transfer_id IS NULL
       AND COALESCE(p.amount_refunded_cents, 0) = 0 THEN
        UPDATE public.payments SET stripe_refund_id = 'pending_re_' || p.id::text WHERE id = p.id;
        RETURN jsonb_build_object('ok', true);
    END IF;
    IF p.stripe_refund_id = 'pending_re_' || p.id::text THEN
        RETURN jsonb_build_object('ok', true, 'resumed', true);
    END IF;
    RETURN jsonb_build_object('ok', false, 'code', 'CONCURRENCY_LOCK_FAILED');
END;
$function$;

CREATE OR REPLACE FUNCTION public.lyann_dispute_settlement_unreserve_refund(p_dispute_id uuid, p_token uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    d public.disputes%ROWTYPE;
BEGIN
    SELECT * INTO d FROM public.disputes WHERE id = p_dispute_id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'code', 'DISPUTE_NOT_FOUND'); END IF;
    IF NOT public.lyann_dispute_settlement_claim_ok(p_dispute_id, p_token) THEN
        RETURN jsonb_build_object('ok', false, 'code', 'CLAIM_LOST');
    END IF;
    UPDATE public.payments SET stripe_refund_id = NULL
     WHERE id = d.payment_id AND payment_status = 'DISPUTED' AND stripe_refund_id = 'pending_re_' || d.payment_id::text;
    RETURN jsonb_build_object('ok', true);
END;
$function$;

-- 4. Remboursement confirmé par Stripe : grand livre, statut du paiement, litige et audit dans la même transaction.
CREATE OR REPLACE FUNCTION public.lyann_dispute_settlement_record_refund(
    p_dispute_id uuid, p_token uuid, p_refund_id text, p_amount_cents bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    d public.disputes%ROWTYPE;
    p public.payments%ROWTYPE;
    rt public.dispute_settlement_runtime%ROWTYPE;
    v_full boolean;
    v_gross bigint;
    v_comm bigint;
    v_pct integer;
    v_quote uuid;
    v_request uuid;
    v_mission uuid;
BEGIN
    SELECT * INTO d FROM public.disputes WHERE id = p_dispute_id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'code', 'DISPUTE_NOT_FOUND'); END IF;
    IF d.settlement_status IN ('REFUND_DONE', 'DONE') AND d.settlement_refund_id = p_refund_id THEN
        RETURN jsonb_build_object('ok', true, 'idempotent', true);
    END IF;
    IF NOT public.lyann_dispute_settlement_claim_ok(p_dispute_id, p_token) THEN
        RETURN jsonb_build_object('ok', false, 'code', 'CLAIM_LOST');
    END IF;
    IF d.settlement_status IS DISTINCT FROM 'PLANNED' THEN
        RETURN jsonb_build_object('ok', false, 'code', 'SETTLEMENT_STATE');
    END IF;
    IF p_refund_id IS NULL OR p_refund_id !~ '^re_' THEN
        RETURN jsonb_build_object('ok', false, 'code', 'INVALID_REFUND_ID');
    END IF;
    IF p_amount_cents IS DISTINCT FROM d.settlement_refund_cents THEN
        RETURN jsonb_build_object('ok', false, 'code', 'AMOUNT_MISMATCH');
    END IF;
    SELECT * INTO p FROM public.payments WHERE id = d.payment_id FOR UPDATE;
    IF NOT FOUND OR p.payment_status NOT IN ('DISPUTED', 'PARTIALLY_REFUNDED', 'REFUNDED')
       OR p.stripe_transfer_id IS NOT NULL
       OR COALESCE(p.transfer_status, '') IN ('TRANSFERRED', 'TRANSFER_PROCESSING', 'REVERSAL_PROCESSING', 'REVERSED', 'PARTIALLY_REVERSED', 'REVERSAL_FAILED')
       OR NOT (p.stripe_refund_id IS NULL OR p.stripe_refund_id = 'pending_re_' || p.id::text OR p.stripe_refund_id = p_refund_id)
       OR COALESCE(p.amount_refunded_cents, 0) NOT IN (0, p_amount_cents) THEN
        RETURN jsonb_build_object('ok', false, 'code', 'PAYMENT_STATE');
    END IF;

    v_pct := d.provider_share_pct;
    v_full := (p_amount_cents = p.customer_total_cents);
    v_gross := (p.service_amount_cents * v_pct + 50) / 100;
    v_comm := (v_gross * 3 + 50) / 100;

    UPDATE public.payments SET
        payment_status = CASE WHEN v_full THEN 'REFUNDED' ELSE 'PARTIALLY_REFUNDED' END,
        stripe_refund_id = p_refund_id,
        amount_refunded_cents = p_amount_cents,
        service_refunded_cents = CASE WHEN v_full THEN p.service_amount_cents ELSE p.service_amount_cents - v_gross END,
        customer_fee_refunded_cents = CASE WHEN v_full THEN p.customer_fee_cents ELSE 0 END,
        provider_fee_reversed_cents = CASE WHEN v_full THEN p.provider_fee_cents ELSE p.provider_fee_cents - v_comm END,
        provider_net_reversed_cents = CASE WHEN v_full THEN p.provider_net_cents ELSE p.provider_net_cents - d.settlement_release_cents END
    WHERE id = p.id;

    IF v_full THEN
        UPDATE public.milestones SET status = 'CANCELLED', updated_at = now()
         WHERE id = d.milestone_id AND status IN ('DISPUTED', 'FUNDED', 'IN_PROGRESS', 'COMPLETED');
        UPDATE public.disputes SET settlement_status = 'DONE', settlement_refund_id = p_refund_id,
               settlement_executed_at = now(), updated_at = now() WHERE id = d.id;
        -- Remboursement intégral confirmé : quand toutes les étapes du devis retenu sont annulées, la mission et
        -- l'annonce ne restent pas « en cours ». Les gardes de la migration 88/101 refusent l'annulation d'une annonce
        -- qui garde de l'argent engagé : ici le paiement est REFUNDED et le jalon CANCELLED, donc elles passent.
        SELECT q.id, COALESCE(q.request_id, ms.related_request_id), q.mission_id
          INTO v_quote, v_request, v_mission
          FROM public.milestones m
          JOIN public.quotes q ON q.id = m.quote_id
          LEFT JOIN public.missions ms ON ms.id = q.mission_id
         WHERE m.id = d.milestone_id;
        IF v_quote IS NOT NULL
           AND NOT EXISTS (SELECT 1 FROM public.milestones WHERE quote_id = v_quote AND status <> 'CANCELLED') THEN
            UPDATE public.missions SET status = 'CANCELLED', updated_at = now()
             WHERE id = v_mission AND status IN ('AGREED', 'PAYMENT_PENDING', 'IN_PROGRESS');
            UPDATE public.requests SET status = 'CANCELLED', auto_close_at = NULL, updated_at = now()
             WHERE id = v_request AND status IN ('OPEN', 'PAUSED', 'ASSIGNED', 'IN_PROGRESS');
        END IF;
    ELSE
        UPDATE public.disputes SET settlement_status = 'REFUND_DONE', settlement_refund_id = p_refund_id, updated_at = now()
         WHERE id = d.id;
    END IF;
    SELECT * INTO rt FROM public.dispute_settlement_runtime WHERE dispute_id = d.id;
    PERFORM public.lyann_dispute_settlement_log(d.id, rt.claimed_by,
        CASE WHEN v_full THEN 'DISPUTE_SETTLEMENT_REFUNDED_FULL' ELSE 'DISPUTE_SETTLEMENT_REFUNDED' END,
        jsonb_build_object('refund_id', p_refund_id, 'refund_cents', p_amount_cents, 'provider_share_pct', v_pct));
    RETURN jsonb_build_object('ok', true, 'status', CASE WHEN v_full THEN 'DONE' ELSE 'REFUND_DONE' END);
END;
$function$;

CREATE OR REPLACE FUNCTION public.lyann_dispute_settlement_bump_attempt(p_dispute_id uuid, p_token uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
    IF NOT public.lyann_dispute_settlement_claim_ok(p_dispute_id, p_token) THEN
        RETURN jsonb_build_object('ok', false, 'code', 'CLAIM_LOST');
    END IF;
    UPDATE public.dispute_settlement_runtime SET transfer_attempt = transfer_attempt + 1, updated_at = now()
     WHERE dispute_id = p_dispute_id;
    RETURN jsonb_build_object('ok', true);
END;
$function$;

CREATE OR REPLACE FUNCTION public.lyann_dispute_settlement_review(p_dispute_id uuid, p_token uuid, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    d public.disputes%ROWTYPE;
    rt public.dispute_settlement_runtime%ROWTYPE;
BEGIN
    SELECT * INTO d FROM public.disputes WHERE id = p_dispute_id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'code', 'DISPUTE_NOT_FOUND'); END IF;
    IF NOT public.lyann_dispute_settlement_claim_ok(p_dispute_id, p_token) THEN
        RETURN jsonb_build_object('ok', false, 'code', 'CLAIM_LOST');
    END IF;
    IF d.settlement_status = 'DONE' THEN RETURN jsonb_build_object('ok', false, 'code', 'ALREADY_DONE'); END IF;
    SELECT * INTO rt FROM public.dispute_settlement_runtime WHERE dispute_id = d.id;
    UPDATE public.disputes SET settlement_status = 'REVIEW', updated_at = now() WHERE id = d.id;
    UPDATE public.dispute_settlement_runtime
       SET claim_token = NULL, claimed_until = NULL, last_error = left(COALESCE(p_reason, 'REVIEW'), 120), updated_at = now()
     WHERE dispute_id = d.id;
    PERFORM public.lyann_dispute_settlement_log(d.id, rt.claimed_by, 'DISPUTE_SETTLEMENT_REVIEW',
        jsonb_build_object('reason', p_reason, 'previous_status', d.settlement_status));
    RETURN jsonb_build_object('ok', true, 'status', 'REVIEW');
END;
$function$;

-- 5. Transfert confirmé : paiement, jalon RELEASED, litige DONE et audit dans la même transaction.
CREATE OR REPLACE FUNCTION public.lyann_dispute_settlement_record_transfer(
    p_dispute_id uuid, p_token uuid, p_transfer_id text, p_amount_cents bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
    d public.disputes%ROWTYPE;
    p public.payments%ROWTYPE;
    rt public.dispute_settlement_runtime%ROWTYPE;
BEGIN
    SELECT * INTO d FROM public.disputes WHERE id = p_dispute_id FOR UPDATE;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'code', 'DISPUTE_NOT_FOUND'); END IF;
    IF d.settlement_status = 'DONE' AND d.settlement_transfer_id = p_transfer_id THEN
        RETURN jsonb_build_object('ok', true, 'idempotent', true);
    END IF;
    IF NOT public.lyann_dispute_settlement_claim_ok(p_dispute_id, p_token) THEN
        RETURN jsonb_build_object('ok', false, 'code', 'CLAIM_LOST');
    END IF;
    IF d.settlement_status IS DISTINCT FROM 'REFUND_DONE' THEN
        RETURN jsonb_build_object('ok', false, 'code', 'SETTLEMENT_STATE');
    END IF;
    IF p_transfer_id IS NULL OR p_transfer_id !~ '^tr_' THEN
        RETURN jsonb_build_object('ok', false, 'code', 'INVALID_TRANSFER_ID');
    END IF;
    IF p_amount_cents IS DISTINCT FROM d.settlement_release_cents OR d.settlement_release_cents > (
        SELECT provider_net_cents FROM public.payments WHERE id = d.payment_id) THEN
        RETURN jsonb_build_object('ok', false, 'code', 'AMOUNT_MISMATCH');
    END IF;
    SELECT * INTO p FROM public.payments WHERE id = d.payment_id FOR UPDATE;
    IF NOT FOUND OR p.payment_status IS DISTINCT FROM 'PARTIALLY_REFUNDED'
       OR p.stripe_refund_id IS DISTINCT FROM d.settlement_refund_id
       OR COALESCE(p.amount_refunded_cents, 0) IS DISTINCT FROM d.settlement_refund_cents
       OR NOT (p.stripe_transfer_id IS NULL OR p.stripe_transfer_id = p_transfer_id) THEN
        RETURN jsonb_build_object('ok', false, 'code', 'PAYMENT_STATE');
    END IF;

    UPDATE public.payments SET stripe_transfer_id = p_transfer_id, transfer_status = 'TRANSFERRED', released_at = now()
     WHERE id = p.id;
    -- Le litige passe DONE avant le jalon : la fin de demande (migration 101) lit ce règlement.
    UPDATE public.disputes SET settlement_status = 'DONE', settlement_transfer_id = p_transfer_id,
           settlement_executed_at = now(), updated_at = now() WHERE id = d.id;
    UPDATE public.milestones SET status = 'RELEASED', updated_at = now()
     WHERE id = d.milestone_id AND status IN ('DISPUTED', 'COMPLETED', 'VALIDATED', 'RELEASED');
    SELECT * INTO rt FROM public.dispute_settlement_runtime WHERE dispute_id = d.id;
    PERFORM public.lyann_dispute_settlement_log(d.id, rt.claimed_by, 'DISPUTE_SETTLEMENT_TRANSFERRED',
        jsonb_build_object('transfer_id', p_transfer_id, 'release_cents', p_amount_cents,
                           'refund_id', d.settlement_refund_id, 'provider_share_pct', d.provider_share_pct));
    RETURN jsonb_build_object('ok', true, 'status', 'DONE');
END;
$function$;

DO $grants$
DECLARE
    f text;
BEGIN
    FOREACH f IN ARRAY ARRAY[
        'lyann_dispute_settlement_decide(uuid, uuid, integer, text, jsonb)',
        'lyann_dispute_settlement_claim(uuid, uuid, integer)',
        'lyann_dispute_settlement_release(uuid, uuid, text)',
        'lyann_dispute_settlement_reserve_refund(uuid, uuid)',
        'lyann_dispute_settlement_unreserve_refund(uuid, uuid)',
        'lyann_dispute_settlement_record_refund(uuid, uuid, text, bigint)',
        'lyann_dispute_settlement_bump_attempt(uuid, uuid)',
        'lyann_dispute_settlement_review(uuid, uuid, text)',
        'lyann_dispute_settlement_record_transfer(uuid, uuid, text, bigint)'
    ] LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon, authenticated', f);
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO service_role', f);
    END LOOP;
END
$grants$;

-- 6. Fin de demande (migration 101) : exception limitée à un règlement de litige exécuté.
CREATE OR REPLACE FUNCTION public.lyann_request_money_settled(p_request_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
    WITH accepted AS (
        SELECT m.id, m.status
          FROM public.quotes q
          JOIN public.milestones m ON m.quote_id = q.id
         WHERE q.request_id = p_request_id
           AND q.status = 'ACCEPTED'
    ),
    held AS (
        SELECT p.milestone_id, p.payment_status, p.transfer_status, p.stripe_transfer_id,
               (p.payment_status = 'PARTIALLY_REFUNDED'
                AND p.transfer_status = 'TRANSFERRED'
                AND p.stripe_transfer_id IS NOT NULL
                AND EXISTS (SELECT 1 FROM public.disputes d
                             WHERE d.payment_id = p.id
                               AND d.settlement_status = 'DONE'
                               AND d.settlement_transfer_id = p.stripe_transfer_id)) AS settled
          FROM public.payments p
          JOIN public.milestones m ON m.id = p.milestone_id
          JOIN public.quotes q ON q.id = m.quote_id
         WHERE q.request_id = p_request_id
           AND p.payment_status IN ('SUCCEEDED', 'REQUIRES_ACTION', 'PROCESSING', 'DISPUTED', 'PARTIALLY_REFUNDED')
    ),
    delivered AS (
        SELECT h.milestone_id
          FROM held h
         WHERE (h.payment_status = 'SUCCEEDED' OR h.settled)
           AND h.transfer_status = 'TRANSFERRED'
           AND h.stripe_transfer_id IS NOT NULL
    )
    SELECT
        EXISTS (
            SELECT 1 FROM accepted a
             WHERE a.status = 'RELEASED'
               AND a.id IN (SELECT milestone_id FROM delivered)
        )
        AND NOT EXISTS (
            SELECT 1 FROM accepted a WHERE a.status NOT IN ('RELEASED', 'CANCELLED')
        )
        AND NOT EXISTS (
            SELECT 1 FROM accepted a
             WHERE a.status = 'RELEASED'
               AND (
                   a.id NOT IN (SELECT milestone_id FROM delivered)
                   OR EXISTS (
                       SELECT 1 FROM held h
                        WHERE h.milestone_id = a.id
                          AND NOT ((h.payment_status = 'SUCCEEDED' OR h.settled)
                                   AND h.transfer_status = 'TRANSFERRED'
                                   AND h.stripe_transfer_id IS NOT NULL)
                   )
               )
        )
        AND NOT EXISTS (
            SELECT 1 FROM accepted a
             WHERE a.status = 'CANCELLED'
               AND EXISTS (SELECT 1 FROM held h WHERE h.milestone_id = a.id)
        )
        AND NOT EXISTS (
            SELECT 1 FROM held h WHERE h.milestone_id NOT IN (SELECT id FROM accepted)
        );
$function$;

REVOKE ALL ON FUNCTION public.lyann_request_money_settled(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.lyann_request_money_settled(uuid) TO authenticated, service_role;

DO $$
BEGIN
    IF to_regprocedure('public.lyann_dispute_settlement_record_transfer(uuid, uuid, text, bigint)') IS NULL THEN
        RAISE EXCEPTION 'Migration 105: record_transfer missing';
    END IF;
    IF has_function_privilege('authenticated', 'public.lyann_dispute_settlement_decide(uuid, uuid, integer, text, jsonb)', 'EXECUTE')
       OR has_function_privilege('anon', 'public.lyann_dispute_settlement_record_refund(uuid, uuid, text, bigint)', 'EXECUTE') THEN
        RAISE EXCEPTION 'Migration 105: settlement functions must be service_role only';
    END IF;
    IF has_table_privilege('authenticated', 'public.dispute_settlement_runtime', 'SELECT') THEN
        RAISE EXCEPTION 'Migration 105: runtime table must not be readable by authenticated';
    END IF;
END
$$;

COMMIT;
