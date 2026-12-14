-- LYANN — consolidation du doublon Support. NE PAS APPLIQUER sans validation.
-- Copie le message manquant dans la conversation la plus récente du membre.
-- Conserve l’auteur et la date d’origine. Ne supprime aucune conversation ni aucun message.

BEGIN;

WITH support AS (
    SELECT NULLIF(value, '')::uuid AS id
    FROM public.lyann_runtime_config
    WHERE key = 'support_user_id'
),
threads AS (
    SELECT cp1.conversation_id, cp2.user_id AS member_id
    FROM public.conversation_participants cp1
    JOIN support s ON s.id = cp1.user_id
    JOIN public.conversation_participants cp2
      ON cp2.conversation_id = cp1.conversation_id
     AND cp2.user_id <> s.id
    WHERE (
        SELECT count(*) FROM public.conversation_participants cp3
        WHERE cp3.conversation_id = cp1.conversation_id
    ) = 2
),
dupes AS (
    SELECT member_id FROM threads GROUP BY member_id HAVING count(*) = 2
),
ranked AS (
    SELECT t.member_id, t.conversation_id,
           COALESCE((SELECT max(m.created_at) FROM public.messages m WHERE m.conversation_id = t.conversation_id), '-infinity'::timestamptz) AS latest,
           row_number() OVER (
               PARTITION BY t.member_id
               ORDER BY COALESCE((SELECT max(m.created_at) FROM public.messages m WHERE m.conversation_id = t.conversation_id), '-infinity'::timestamptz) DESC,
                        t.conversation_id
           ) AS rank
    FROM threads t
    JOIN dupes d ON d.member_id = t.member_id
)
INSERT INTO public.messages (conversation_id, sender_id, content, created_at, is_read)
SELECT keep.conversation_id, source.sender_id, source.content, source.created_at, true
FROM ranked keep
JOIN ranked other ON other.member_id = keep.member_id AND other.rank = 2
JOIN public.messages source ON source.conversation_id = other.conversation_id
WHERE keep.rank = 1
  AND NOT EXISTS (
      SELECT 1 FROM public.messages already
      WHERE already.conversation_id = keep.conversation_id
        AND already.sender_id = source.sender_id
        AND already.content = source.content
        AND already.created_at = source.created_at
  );

COMMIT;
