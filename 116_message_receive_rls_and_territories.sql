-- LYANN — 116 réception des messages et territoires retirés.
-- Ne supprime aucune ligne. Remplace des politiques et une fonction, et refuse
-- seulement les NOUVELLES écritures Mayotte ou France métropolitaine.
-- Un compte qui a déjà ce territoire le conserve tant que la valeur ne change pas.

BEGIN;

CREATE OR REPLACE FUNCTION public.is_current_user_conversation_participant(
  _conversation_id uuid
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
SET row_security = off
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.conversation_participants
    WHERE conversation_id = _conversation_id
      AND user_id = auth.uid()
  );
$$;

REVOKE ALL ON FUNCTION public.is_current_user_conversation_participant(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_current_user_conversation_participant(uuid) TO authenticated, service_role;

-- Politiques héritées qui relisent conversation_participants sous RLS et
-- renvoient 42P17 : l'expéditeur peut écrire, le destinataire ne peut plus lire.
DROP POLICY IF EXISTS "Users can view participants" ON public.conversation_participants;
DROP POLICY IF EXISTS "Users can view their conversations" ON public.conversations;
DROP POLICY IF EXISTS "Participants can send messages" ON public.messages;
DROP POLICY IF EXISTS "Participants can view messages" ON public.messages;
DROP POLICY IF EXISTS "Users can join conversations" ON public.conversation_participants;

DROP POLICY IF EXISTS "Participants can read messages" ON public.messages;
CREATE POLICY "Participants can read messages"
ON public.messages FOR SELECT
USING (
    CASE
        WHEN COALESCE(auth.role(), '') IS DISTINCT FROM 'authenticated' THEN false
        ELSE public.is_current_user_conversation_participant(conversation_id)
            OR public.is_current_user_admin()
    END
);

DROP POLICY IF EXISTS "Participants can insert messages" ON public.messages;
CREATE POLICY "Participants can insert messages"
ON public.messages FOR INSERT
WITH CHECK (
    auth.uid() = sender_id
    AND public.is_current_user_conversation_participant(conversation_id)
);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'messages'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.messages;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.lyann_territory_write_retired(value text)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT value IS NOT NULL
    AND btrim(value) <> ''
    AND (
      lower(value) LIKE '%mayotte%'
      OR lower(value) LIKE '%métropolitaine%'
      OR lower(value) LIKE '%metropolitaine%'
      OR value ~ '\(976\)'
    );
$$;

CREATE OR REPLACE FUNCTION public.lyann_refuse_retired_profile_territory()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.territory IS NOT DISTINCT FROM OLD.territory THEN
    RETURN NEW;
  END IF;
  IF public.lyann_territory_write_retired(NEW.territory) THEN
    RAISE EXCEPTION 'LYANN_TERRITORY_RETIRED' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'profiles' AND column_name = 'territory'
  ) THEN
    DROP TRIGGER IF EXISTS lyann_refuse_retired_profile_territory ON public.profiles;
    CREATE TRIGGER lyann_refuse_retired_profile_territory
      BEFORE INSERT OR UPDATE OF territory ON public.profiles
      FOR EACH ROW
      EXECUTE FUNCTION public.lyann_refuse_retired_profile_territory();
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.lyann_refuse_retired_request_location()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  current_value text;
  previous_value text;
BEGIN
  current_value := NEW.location;
  IF TG_OP = 'UPDATE' THEN
    previous_value := OLD.location;
    IF current_value IS NOT DISTINCT FROM previous_value THEN
      RETURN NEW;
    END IF;
  END IF;
  IF public.lyann_territory_write_retired(current_value) THEN
    RAISE EXCEPTION 'LYANN_TERRITORY_RETIRED' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'requests' AND column_name = 'location'
  ) THEN
    DROP TRIGGER IF EXISTS lyann_refuse_retired_request_location ON public.requests;
    CREATE TRIGGER lyann_refuse_retired_request_location
      BEFORE INSERT OR UPDATE OF location ON public.requests
      FOR EACH ROW
      EXECUTE FUNCTION public.lyann_refuse_retired_request_location();
  END IF;
END $$;

COMMIT;
