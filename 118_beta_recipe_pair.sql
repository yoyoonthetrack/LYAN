-- LYANN — 118 deux comptes bêta de recette peuvent travailler ensemble.
-- L'exclusion des comptes lyann_qa (lyann_is_recipe_account) n'est pas modifiée.
-- Un compte lyann_beta_recipe reste un utilisateur ordinaire pour l'autre compte
-- du même marquage. Un membre réel ne le voit pas dans l'annuaire ni dans les
-- annonces publiques, et aucune prestation ne peut mélanger les deux populations.
-- Le contrôle des territoires retirés reçoit un search_path figé. Ses droits
-- d'exécution ne sont pas élargis.

BEGIN;

ALTER FUNCTION public.lyann_territory_write_retired(text) SET search_path = pg_catalog;

ALTER FUNCTION public.lyann_refuse_retired_profile_territory() SET search_path = public, pg_temp;
ALTER FUNCTION public.lyann_refuse_retired_request_location() SET search_path = public, pg_temp;

REVOKE ALL ON FUNCTION public.lyann_territory_write_retired(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lyann_refuse_retired_profile_territory() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lyann_refuse_retired_request_location() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.lyann_is_beta_recipe_account(target uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = auth, public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM auth.users AS u
    WHERE u.id = target
      AND COALESCE(u.raw_user_meta_data->>'account_origin', '') = 'lyann_beta_recipe'
  );
$$;

CREATE OR REPLACE FUNCTION public.lyann_beta_recipe_visible_to_caller(owner uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = auth, public, pg_temp
AS $$
  SELECT NOT public.lyann_is_beta_recipe_account(owner)
    OR public.lyann_is_beta_recipe_account(auth.uid())
    OR owner IS NOT DISTINCT FROM auth.uid()
    OR COALESCE(public.is_current_user_admin(), false);
$$;

CREATE OR REPLACE FUNCTION public.lyann_refuse_mixed_beta_recipe_pair(left_id uuid, right_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = auth, public, pg_temp
AS $$
BEGIN
  IF left_id IS NULL OR right_id IS NULL OR left_id = right_id THEN
    RETURN;
  END IF;
  IF public.lyann_is_beta_recipe_account(left_id) IS DISTINCT FROM public.lyann_is_beta_recipe_account(right_id) THEN
    RAISE EXCEPTION 'LYANN_BETA_RECIPE_ISOLATED' USING ERRCODE = '42501';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.lyann_is_beta_recipe_account(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.lyann_beta_recipe_visible_to_caller(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.lyann_refuse_mixed_beta_recipe_pair(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lyann_is_beta_recipe_account(uuid) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.lyann_beta_recipe_visible_to_caller(uuid) TO anon, authenticated, service_role;

CREATE OR REPLACE VIEW public.public_profiles AS
 SELECT p.id,
    p.first_name,
    p.last_name,
    p.avatar_url,
    p.territory,
    p.city,
        CASE
            WHEN CURRENT_USER = 'anon'::name THEN NULL::text
            ELSE p.bio
        END AS bio,
    p.is_pro,
    p.professional_status,
    p.created_at,
    COALESCE(p.is_verified, false) AS is_verified,
    COALESCE(p.is_pro, false) AND COALESCE(p.kyc_verified, false) AS is_pro_verified,
    r.average_rating,
    COALESCE(r.reviews_count, 0::bigint) AS reviews_count
   FROM profiles p
     LEFT JOIN LATERAL ( SELECT round(avg(reviews.rating), 1) AS average_rating,
            count(*) AS reviews_count
           FROM reviews
          WHERE reviews.target_id = p.id AND reviews.rating IS NOT NULL) r ON true
  WHERE NOT public.lyann_is_recipe_account(p.id)
    AND public.lyann_beta_recipe_visible_to_caller(p.id);

DROP POLICY IF EXISTS "Services are viewable by everyone" ON public.services;
CREATE POLICY "Services are viewable by everyone"
    ON public.services
    FOR SELECT
    USING (
        NOT public.lyann_is_recipe_account(owner_id)
        AND public.lyann_beta_recipe_visible_to_caller(owner_id)
    );

DROP POLICY IF EXISTS "Requests readable by authorized members" ON public.requests;
CREATE POLICY "Requests readable by authorized members"
    ON public.requests
    FOR SELECT
    USING (
        (
            requester_id = (SELECT auth.uid())
            AND public_moderation_status IS DISTINCT FROM 'rejected'
        )
        OR (SELECT public.is_current_user_admin())
        OR (
            public_moderation_status = 'approved'
            AND (
                (
                    visibility = 'PUBLIC'
                    AND status = 'OPEN'
                    AND safety_status = 'SAFE'
                    AND target_user_id IS NULL
                    AND classification_status = ANY (ARRAY['CLASSIFIED'::text, 'UNCLASSIFIED'::text])
                    AND NOT public.lyann_is_recipe_account(requester_id)
                    AND public.lyann_beta_recipe_visible_to_caller(requester_id)
                )
                OR (
                    safety_status IS DISTINCT FROM 'PROHIBITED'
                    AND (
                        target_user_id = (SELECT auth.uid())
                        OR public.lyann_request_participant_access(id)
                    )
                )
            )
        )
    );

CREATE OR REPLACE FUNCTION public.lyann_guard_beta_recipe_quote()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = auth, public, pg_temp
AS $$
BEGIN
  PERFORM public.lyann_refuse_mixed_beta_recipe_pair(NEW.requester_id, NEW.provider_id);
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.lyann_guard_beta_recipe_mission()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = auth, public, pg_temp
AS $$
BEGIN
  PERFORM public.lyann_refuse_mixed_beta_recipe_pair(NEW.requester_id, NEW.helper_id);
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.lyann_guard_beta_recipe_payment()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = auth, public, pg_temp
AS $$
BEGIN
  PERFORM public.lyann_refuse_mixed_beta_recipe_pair(NEW.requester_id, NEW.provider_id);
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.lyann_guard_beta_recipe_invitation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = auth, public, pg_temp
AS $$
BEGIN
  PERFORM public.lyann_refuse_mixed_beta_recipe_pair(NEW.requester_id, NEW.recipient_id);
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.lyann_guard_beta_recipe_request_target()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = auth, public, pg_temp
AS $$
BEGIN
  PERFORM public.lyann_refuse_mixed_beta_recipe_pair(NEW.requester_id, NEW.target_user_id);
  RETURN NEW;
END;
$$;

CREATE OR REPLACE FUNCTION public.lyann_guard_beta_recipe_conversation()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = auth, public, pg_temp
AS $$
DECLARE
  beta_count integer;
  other_count integer;
BEGIN
  SELECT
    count(*) FILTER (WHERE public.lyann_is_beta_recipe_account(user_id)),
    count(*) FILTER (WHERE NOT public.lyann_is_beta_recipe_account(user_id))
  INTO beta_count, other_count
  FROM (
    SELECT user_id FROM public.conversation_participants WHERE conversation_id = NEW.conversation_id
    UNION
    SELECT NEW.user_id
  ) members;
  IF beta_count > 0 AND other_count > 0 THEN
    RAISE EXCEPTION 'LYANN_BETA_RECIPE_ISOLATED' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.lyann_guard_beta_recipe_quote() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lyann_guard_beta_recipe_mission() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lyann_guard_beta_recipe_payment() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lyann_guard_beta_recipe_invitation() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lyann_guard_beta_recipe_request_target() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lyann_guard_beta_recipe_conversation() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS lyann_guard_beta_recipe_quote ON public.quotes;
CREATE TRIGGER lyann_guard_beta_recipe_quote
  BEFORE INSERT OR UPDATE OF requester_id, provider_id ON public.quotes
  FOR EACH ROW EXECUTE FUNCTION public.lyann_guard_beta_recipe_quote();

DROP TRIGGER IF EXISTS lyann_guard_beta_recipe_mission ON public.missions;
CREATE TRIGGER lyann_guard_beta_recipe_mission
  BEFORE INSERT OR UPDATE OF requester_id, helper_id ON public.missions
  FOR EACH ROW EXECUTE FUNCTION public.lyann_guard_beta_recipe_mission();

DROP TRIGGER IF EXISTS lyann_guard_beta_recipe_payment ON public.payments;
CREATE TRIGGER lyann_guard_beta_recipe_payment
  BEFORE INSERT OR UPDATE OF requester_id, provider_id ON public.payments
  FOR EACH ROW EXECUTE FUNCTION public.lyann_guard_beta_recipe_payment();

DROP TRIGGER IF EXISTS lyann_guard_beta_recipe_invitation ON public.request_invitations;
CREATE TRIGGER lyann_guard_beta_recipe_invitation
  BEFORE INSERT OR UPDATE OF requester_id, recipient_id ON public.request_invitations
  FOR EACH ROW EXECUTE FUNCTION public.lyann_guard_beta_recipe_invitation();

DROP TRIGGER IF EXISTS lyann_guard_beta_recipe_request_target ON public.requests;
CREATE TRIGGER lyann_guard_beta_recipe_request_target
  BEFORE INSERT OR UPDATE OF requester_id, target_user_id ON public.requests
  FOR EACH ROW EXECUTE FUNCTION public.lyann_guard_beta_recipe_request_target();

DROP TRIGGER IF EXISTS lyann_guard_beta_recipe_conversation ON public.conversation_participants;
CREATE TRIGGER lyann_guard_beta_recipe_conversation
  BEFORE INSERT OR UPDATE OF user_id ON public.conversation_participants
  FOR EACH ROW EXECUTE FUNCTION public.lyann_guard_beta_recipe_conversation();

COMMIT;
