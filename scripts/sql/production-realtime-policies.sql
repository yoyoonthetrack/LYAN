-- Politiques Realtime de LYANN (canaux de diffusion du chat).
-- Elles vivent sur `realtime.messages`, un schéma géré par Supabase, donc l'export de schéma `public`
-- et les compléments Storage ne les portaient pas. Extraites de Staging.
-- À appliquer après la création des fonctions `public`, en tant que `postgres`.

DROP POLICY IF EXISTS lyann_chat_fanout_insert ON realtime.messages;
CREATE POLICY lyann_chat_fanout_insert ON realtime.messages AS PERMISSIVE FOR INSERT TO authenticated
    WITH CHECK (((extension = 'broadcast'::text) AND public.is_current_user_conversation_participant(public.lyann_chat_fanout_conversation_id())));

DROP POLICY IF EXISTS lyann_chat_fanout_select ON realtime.messages;
CREATE POLICY lyann_chat_fanout_select ON realtime.messages AS PERMISSIVE FOR SELECT TO authenticated
    USING (((extension = 'broadcast'::text) AND public.is_current_user_conversation_participant(public.lyann_chat_fanout_conversation_id())));
