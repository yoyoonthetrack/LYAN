-- Annule 111 sur une base où elle a été appliquée. Ne supprime pas les lignes dispute_evidence.
-- Le bucket n'est retiré que s'il ne contient plus aucun objet.

BEGIN;

DROP POLICY IF EXISTS dispute_evidence_storage_insert ON storage.objects;
DROP POLICY IF EXISTS dispute_evidence_storage_select ON storage.objects;
DROP POLICY IF EXISTS dispute_evidence_storage_delete ON storage.objects;
DROP POLICY IF EXISTS dispute_evidence_admin_select ON public.dispute_evidence;

DROP TRIGGER IF EXISTS trg_dispute_evidence_guard ON public.dispute_evidence;
DROP TRIGGER IF EXISTS trg_dispute_evidence_bucket_private ON storage.buckets;

DROP FUNCTION IF EXISTS public.lyann_read_dispute_evidence(uuid, uuid);
DROP FUNCTION IF EXISTS public.lyann_record_dispute_evidence(uuid, uuid, text, text, integer, text);
DROP FUNCTION IF EXISTS public.dispute_evidence_guard();
DROP FUNCTION IF EXISTS public.dispute_evidence_can_read(text);
DROP FUNCTION IF EXISTS public.dispute_evidence_path_ok(text);
DROP FUNCTION IF EXISTS public.dispute_evidence_path_parts(text);
DROP FUNCTION IF EXISTS public.dispute_evidence_admin(uuid);
DROP FUNCTION IF EXISTS public.dispute_evidence_party(uuid, uuid);
DROP FUNCTION IF EXISTS public.lyann_dispute_evidence_bucket_private();

DELETE FROM storage.buckets b
WHERE b.id = 'dispute-evidence'
  AND NOT EXISTS (SELECT 1 FROM storage.objects o WHERE o.bucket_id = 'dispute-evidence');

COMMIT;
