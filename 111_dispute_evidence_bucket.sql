-- LYANN — 111 Bucket privé dispute-evidence
-- LOCAL UNIQUEMENT. NON APPLIQUÉE sur un projet hébergé : la création du bucket exige une autorisation explicite.
--
-- Ne réutilise pas report-evidence. Le bucket reste privé (public = false) : aucune URL publique.
-- Chemin imposé : {dispute_id}/{uploader_id}/{fichier_uuid}.{ext}
-- Lecture : les deux parties de CE litige, ou un administrateur disputes.read / disputes.manage.
-- Écriture et suppression : seulement la partie dont l'identifiant est dans le chemin, et seulement sur son propre litige.
-- Aucune politique UPDATE. Un tiers ne lit ni ne modifie les pièces d'un autre litige.

BEGIN;

INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
    'dispute-evidence',
    'dispute-evidence',
    false,
    8388608,
    ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf']::text[]
)
ON CONFLICT (id) DO UPDATE SET
    public = false,
    file_size_limit = EXCLUDED.file_size_limit,
    allowed_mime_types = EXCLUDED.allowed_mime_types;

CREATE OR REPLACE FUNCTION public.lyann_dispute_evidence_bucket_private()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'public', 'pg_temp'
AS $$
BEGIN
    IF NEW.id = 'dispute-evidence' AND COALESCE(NEW.public, false) THEN
        RAISE EXCEPTION 'dispute-evidence reste privé' USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_dispute_evidence_bucket_private ON storage.buckets;
CREATE TRIGGER trg_dispute_evidence_bucket_private
    BEFORE INSERT OR UPDATE ON storage.buckets
    FOR EACH ROW EXECUTE FUNCTION public.lyann_dispute_evidence_bucket_private();

CREATE OR REPLACE FUNCTION public.dispute_evidence_party(p_dispute_id uuid, p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
    SELECT p_dispute_id IS NOT NULL
       AND p_user_id IS NOT NULL
       AND EXISTS (
            SELECT 1
            FROM public.disputes d
            WHERE d.id = p_dispute_id
              AND (d.requester_id = p_user_id OR d.provider_id = p_user_id)
       );
$$;

CREATE OR REPLACE FUNCTION public.dispute_evidence_admin(p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
    SELECT p_user_id IS NOT NULL
       AND (
            public.has_admin_permission(p_user_id, 'disputes.read')
            OR public.has_admin_permission(p_user_id, 'disputes.manage')
       );
$$;

CREATE OR REPLACE FUNCTION public.dispute_evidence_path_parts(object_name text)
RETURNS TABLE(dispute_id uuid, uploader_id uuid, ext text)
LANGUAGE plpgsql
STABLE
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
    parts text[];
BEGIN
    IF object_name IS NULL OR object_name LIKE '/%' OR object_name LIKE '%..%' OR object_name LIKE '%\%' THEN
        RETURN;
    END IF;
    parts := string_to_array(object_name, '/');
    IF array_length(parts, 1) IS DISTINCT FROM 3 THEN
        RETURN;
    END IF;
    IF parts[1] !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        RETURN;
    END IF;
    IF parts[2] !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
        RETURN;
    END IF;
    IF parts[3] !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|jpeg|png|webp|pdf)$' THEN
        RETURN;
    END IF;
    dispute_id := parts[1]::uuid;
    uploader_id := parts[2]::uuid;
    ext := lower(split_part(parts[3], '.', 2));
    RETURN NEXT;
END;
$$;

CREATE OR REPLACE FUNCTION public.dispute_evidence_path_ok(object_name text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
    part record;
    uid uuid := auth.uid();
BEGIN
    IF uid IS NULL THEN
        RETURN false;
    END IF;
    SELECT * INTO part FROM public.dispute_evidence_path_parts(object_name);
    IF NOT FOUND OR part.dispute_id IS NULL OR part.uploader_id IS DISTINCT FROM uid THEN
        RETURN false;
    END IF;
    RETURN public.dispute_evidence_party(part.dispute_id, uid);
END;
$$;

CREATE OR REPLACE FUNCTION public.dispute_evidence_can_read(object_name text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
    part record;
    uid uuid := auth.uid();
BEGIN
    IF uid IS NULL THEN
        RETURN false;
    END IF;
    SELECT * INTO part FROM public.dispute_evidence_path_parts(object_name);
    IF NOT FOUND OR part.dispute_id IS NULL THEN
        RETURN false;
    END IF;
    IF public.dispute_evidence_admin(uid) AND EXISTS (SELECT 1 FROM public.disputes d WHERE d.id = part.dispute_id) THEN
        RETURN true;
    END IF;
    RETURN public.dispute_evidence_party(part.dispute_id, uid);
END;
$$;

DROP POLICY IF EXISTS dispute_evidence_storage_insert ON storage.objects;
CREATE POLICY dispute_evidence_storage_insert ON storage.objects
    AS PERMISSIVE FOR INSERT TO authenticated
    WITH CHECK ((bucket_id = 'dispute-evidence'::text) AND public.dispute_evidence_path_ok(name));

DROP POLICY IF EXISTS dispute_evidence_storage_select ON storage.objects;
CREATE POLICY dispute_evidence_storage_select ON storage.objects
    AS PERMISSIVE FOR SELECT TO authenticated
    USING ((bucket_id = 'dispute-evidence'::text) AND public.dispute_evidence_can_read(name));

DROP POLICY IF EXISTS dispute_evidence_storage_delete ON storage.objects;
CREATE POLICY dispute_evidence_storage_delete ON storage.objects
    AS PERMISSIVE FOR DELETE TO authenticated
    USING ((bucket_id = 'dispute-evidence'::text) AND public.dispute_evidence_path_ok(name));

GRANT SELECT, INSERT, DELETE ON TABLE storage.objects TO authenticated;
GRANT SELECT ON TABLE storage.buckets TO authenticated;

DROP POLICY IF EXISTS dispute_evidence_admin_select ON public.dispute_evidence;
CREATE POLICY dispute_evidence_admin_select ON public.dispute_evidence
    AS PERMISSIVE FOR SELECT TO authenticated
    USING (
        public.dispute_evidence_admin((SELECT auth.uid()))
    );

CREATE OR REPLACE FUNCTION public.dispute_evidence_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
    part record;
    existing integer;
BEGIN
    IF NEW.file_size_bytes IS NULL OR NEW.file_size_bytes <= 0 OR NEW.file_size_bytes > 8388608 THEN
        RAISE EXCEPTION 'DISPUTE_EVIDENCE_SIZE' USING ERRCODE = '22023';
    END IF;
    IF NEW.file_type NOT IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf') THEN
        RAISE EXCEPTION 'DISPUTE_EVIDENCE_TYPE' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO part FROM public.dispute_evidence_path_parts(NEW.file_path);
    IF NOT FOUND
       OR part.dispute_id IS NULL
       OR part.dispute_id IS DISTINCT FROM NEW.dispute_id
       OR part.uploader_id IS DISTINCT FROM NEW.uploaded_by THEN
        RAISE EXCEPTION 'DISPUTE_EVIDENCE_PATH' USING ERRCODE = '22023';
    END IF;
    IF COALESCE(auth.role(), '') IS DISTINCT FROM 'service_role' AND NEW.uploaded_by IS DISTINCT FROM auth.uid() THEN
        RAISE EXCEPTION 'DISPUTE_EVIDENCE_FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF NOT public.dispute_evidence_party(NEW.dispute_id, NEW.uploaded_by) THEN
        RAISE EXCEPTION 'DISPUTE_EVIDENCE_FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('lyann-dispute-evidence:' || NEW.dispute_id::text, 0));
    SELECT count(*) INTO existing FROM public.dispute_evidence WHERE dispute_id = NEW.dispute_id;
    IF existing >= 4 THEN
        RAISE EXCEPTION 'DISPUTE_EVIDENCE_LIMIT' USING ERRCODE = '22023';
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_dispute_evidence_guard ON public.dispute_evidence;
CREATE TRIGGER trg_dispute_evidence_guard
    BEFORE INSERT ON public.dispute_evidence
    FOR EACH ROW EXECUTE FUNCTION public.dispute_evidence_guard();

CREATE OR REPLACE FUNCTION public.lyann_record_dispute_evidence(
    p_actor uuid,
    p_dispute_id uuid,
    p_path text,
    p_file_type text,
    p_file_size integer,
    p_content_base64 text
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
    part record;
    v_id uuid;
BEGIN
    IF COALESCE(auth.role(), '') IS DISTINCT FROM 'service_role' THEN
        RAISE EXCEPTION 'DISPUTE_EVIDENCE_FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    IF p_file_size IS NULL OR p_file_size <= 0 OR p_file_size > 8388608 THEN
        RAISE EXCEPTION 'DISPUTE_EVIDENCE_SIZE' USING ERRCODE = '22023';
    END IF;
    IF p_file_type NOT IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf') THEN
        RAISE EXCEPTION 'DISPUTE_EVIDENCE_TYPE' USING ERRCODE = '22023';
    END IF;
    IF p_content_base64 IS NULL OR length(p_content_base64) = 0 THEN
        RAISE EXCEPTION 'DISPUTE_EVIDENCE_SIZE' USING ERRCODE = '22023';
    END IF;
    SELECT * INTO part FROM public.dispute_evidence_path_parts(p_path);
    IF NOT FOUND
       OR part.dispute_id IS NULL
       OR part.dispute_id IS DISTINCT FROM p_dispute_id
       OR part.uploader_id IS DISTINCT FROM p_actor THEN
        RAISE EXCEPTION 'DISPUTE_EVIDENCE_PATH' USING ERRCODE = '22023';
    END IF;
    IF NOT public.dispute_evidence_party(p_dispute_id, p_actor) THEN
        RAISE EXCEPTION 'DISPUTE_EVIDENCE_FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended('lyann-dispute-evidence:' || p_dispute_id::text, 0));
    IF (SELECT count(*) FROM public.dispute_evidence WHERE dispute_id = p_dispute_id) >= 4 THEN
        RAISE EXCEPTION 'DISPUTE_EVIDENCE_LIMIT' USING ERRCODE = '22023';
    END IF;
    INSERT INTO storage.objects (bucket_id, name, owner, metadata)
    VALUES (
        'dispute-evidence',
        p_path,
        p_actor,
        jsonb_build_object('mime', p_file_type, 'size', p_file_size, 'content_base64', p_content_base64)
    );
    INSERT INTO public.dispute_evidence (dispute_id, uploaded_by, file_path, file_type, file_size_bytes)
    VALUES (p_dispute_id, p_actor, p_path, p_file_type, p_file_size)
    RETURNING id INTO v_id;
    RETURN v_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.lyann_read_dispute_evidence(p_dispute_id uuid, p_evidence_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $$
DECLARE
    row public.dispute_evidence%ROWTYPE;
    part record;
    payload text;
BEGIN
    IF COALESCE(auth.role(), '') IS DISTINCT FROM 'service_role' THEN
        RAISE EXCEPTION 'DISPUTE_EVIDENCE_FORBIDDEN' USING ERRCODE = '42501';
    END IF;
    SELECT * INTO row FROM public.dispute_evidence WHERE id = p_evidence_id;
    IF row.id IS NULL OR row.dispute_id IS DISTINCT FROM p_dispute_id THEN
        RETURN NULL;
    END IF;
    SELECT * INTO part FROM public.dispute_evidence_path_parts(row.file_path);
    IF NOT FOUND OR part.dispute_id IS NULL OR part.dispute_id IS DISTINCT FROM p_dispute_id THEN
        RETURN NULL;
    END IF;
    SELECT metadata->>'content_base64' INTO payload
    FROM storage.objects
    WHERE bucket_id = 'dispute-evidence' AND name = row.file_path
    ORDER BY created_at DESC
    LIMIT 1;
    RETURN jsonb_build_object('file_type', row.file_type, 'content_base64', payload);
END;
$$;

GRANT EXECUTE ON FUNCTION public.dispute_evidence_path_ok(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.dispute_evidence_can_read(text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.dispute_evidence_admin(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.lyann_record_dispute_evidence(uuid, uuid, text, text, integer, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.lyann_read_dispute_evidence(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lyann_record_dispute_evidence(uuid, uuid, text, text, integer, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.lyann_read_dispute_evidence(uuid, uuid) TO service_role;

COMMIT;
