-- Empreinte de conformité du schéma LYANN. Lecture seule.
--
-- Sortie : une ligne par objet, `categorie|identité|empreinte`.
-- Usage :
--   psql -At -F '|' -f production-schema-fingerprint.sql  > <cible>.fp
--   psql -At -F '|' -f production-schema-fingerprint.sql  > <référence>.fp
--   diff <référence>.fp <cible>.fp
-- Le tri utilise COLLATE "C" pour que deux bases de collation différente donnent le même ordre.
-- Aucune donnée métier n'est lue : seuls le catalogue et la configuration des buckets le sont.
-- Les empreintes sont des md5 de définitions, jamais de contenu utilisateur.
-- Deux réglages rendent l'empreinte comparable entre un cluster local et un projet Supabase hébergé :
--   - le search_path est fixé, car pg_get_expr qualifie ou non `extensions.` selon le search_path de la session ;
--   - les éléments d'une liste d'ACL sont triés, car l'ordre d'une liste de droits n'a pas de sens.
SET search_path = public;

WITH
nsp AS (
    SELECT oid, nspname FROM pg_namespace WHERE nspname IN ('public', 'private')
),
rel AS (
    SELECT c.oid, n.nspname, c.relname, c.relkind, c.relrowsecurity, c.relforcerowsecurity,
           pg_get_userbyid(c.relowner) AS owner, c.relacl, c.reloptions
      FROM pg_class c JOIN nsp n ON n.oid = c.relnamespace
     WHERE c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
       AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = c.oid AND d.deptype = 'e')
),
fn AS (
    SELECT p.oid, n.nspname, p.oid::regprocedure::text AS sig, p.prosrc, p.prosecdef, p.proconfig, p.proacl,
           pg_get_userbyid(p.proowner) AS owner, p.provolatile, p.proleakproof, p.prokind
      FROM pg_proc p JOIN nsp n ON n.oid = p.pronamespace
     WHERE NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
),
rows_all AS (
    SELECT 'table' AS cat, nspname || '.' || relname AS key,
           concat_ws(';', relkind::text, relrowsecurity, relforcerowsecurity, owner, coalesce(relacl::text, '-'), coalesce(reloptions::text, '-')) AS detail
      FROM rel
    UNION ALL
    SELECT 'column', r.nspname || '.' || r.relname || '.' || a.attname,
           concat_ws(';', format_type(a.atttypid, a.atttypmod), a.attnotnull, coalesce(pg_get_expr(d.adbin, d.adrelid), '-'), a.attgenerated::text, a.attidentity::text, coalesce(a.attacl::text, '-'))
      FROM rel r
      JOIN pg_attribute a ON a.attrelid = r.oid AND a.attnum > 0 AND NOT a.attisdropped
      LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
    UNION ALL
    SELECT 'constraint', r.nspname || '.' || r.relname || '.' || c.conname, pg_get_constraintdef(c.oid)
      FROM rel r JOIN pg_constraint c ON c.conrelid = r.oid
    UNION ALL
    SELECT 'index', r.nspname || '.' || i.relname, pg_get_indexdef(i.oid)
      FROM rel r JOIN pg_index x ON x.indrelid = r.oid JOIN pg_class i ON i.oid = x.indexrelid
    UNION ALL
    SELECT 'function', sig,
           concat_ws(';', md5(prosrc), prosecdef, coalesce(proconfig::text, '-'), coalesce(proacl::text, '-'), owner, provolatile::text, proleakproof, prokind::text)
      FROM fn
    UNION ALL
    SELECT 'trigger', t.tgrelid::regclass::text || '.' || t.tgname, pg_get_triggerdef(t.oid)
      FROM pg_trigger t
      JOIN pg_class c ON c.oid = t.tgrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE NOT t.tgisinternal
       AND (n.nspname IN ('public', 'private')
            OR (n.nspname IN ('auth', 'storage', 'realtime')
                AND t.tgfoid IN (SELECT p.oid FROM pg_proc p WHERE p.pronamespace IN ('public'::regnamespace, 'private'::regnamespace))))
    UNION ALL
    SELECT 'policy', schemaname || '.' || tablename || '.' || policyname,
           concat_ws(';', permissive, cmd, roles::text, coalesce(qual, '-'), coalesce(with_check, '-'))
      FROM pg_policies WHERE schemaname IN ('public', 'private', 'storage', 'realtime', 'auth')
    UNION ALL
    SELECT 'view', r.nspname || '.' || r.relname, md5(pg_get_viewdef(r.oid))
      FROM rel r WHERE r.relkind IN ('v', 'm')
    UNION ALL
    SELECT 'type', n.nspname || '.' || t.typname,
           concat_ws(';', t.typtype::text, coalesce((SELECT string_agg(e.enumlabel, ',' ORDER BY e.enumsortorder) FROM pg_enum e WHERE e.enumtypid = t.oid), '-'))
      FROM pg_type t JOIN nsp n ON n.oid = t.typnamespace
     WHERE t.typtype IN ('e', 'd', 'c') AND NOT EXISTS (SELECT 1 FROM pg_class c WHERE c.reltype = t.oid AND c.relkind <> 'c')
    UNION ALL
    SELECT 'schema', n.nspname, concat_ws(';', pg_get_userbyid(n.nspowner), coalesce(n.nspacl::text, '-'))
      FROM pg_namespace n WHERE n.nspname IN ('public', 'private')
    UNION ALL
    SELECT 'default_acl', pg_get_userbyid(d.defaclrole) || '/' || coalesce(d.defaclnamespace::regnamespace::text, '*') || '/' || d.defaclobjtype::text,
           (SELECT string_agg(x::text, ',' ORDER BY x::text COLLATE "C") FROM unnest(d.defaclacl) x)
      FROM pg_default_acl d WHERE pg_get_userbyid(d.defaclrole) = 'postgres'
    UNION ALL
    SELECT 'extension_public', e.extname, e.extnamespace::regnamespace::text
      FROM pg_extension e WHERE e.extname IN ('pg_trgm', 'unaccent')
    UNION ALL
    SELECT 'publication', pt.pubname || '.' || pt.schemaname || '.' || pt.tablename, '-'
      FROM pg_publication_tables pt
     WHERE pt.pubname = 'supabase_realtime'
    UNION ALL
    SELECT 'bucket', b.id, concat_ws(';', b.public, coalesce(b.file_size_limit::text, '-'), coalesce(b.allowed_mime_types::text, '-'))
      FROM storage.buckets b
)
SELECT cat || '|' || key || '|' || md5(detail)
  FROM rows_all
 ORDER BY cat COLLATE "C", key COLLATE "C";
