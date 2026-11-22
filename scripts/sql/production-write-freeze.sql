-- Gel réversible des écritures. Ne pas lancer sur Production sans autorisation explicite.
--
-- Activation :
--   psql "$LYANN_PRODUCTION_URL" -v ON_ERROR_STOP=1 -f scripts/sql/production-write-freeze.sql
-- Vérification :
--   psql "$LYANN_PRODUCTION_URL" -v ON_ERROR_STOP=1 -f scripts/sql/production-verify-write-freeze.sql
-- Retour arrière :
--   psql "$LYANN_PRODUCTION_URL" -v ON_ERROR_STOP=1 -f scripts/sql/production-write-unfreeze.sql
--
-- Après un chargement de schéma, dans la MÊME transaction :
--   SET lyann.refreeze = 'on';
--   \i scripts/sql/production-write-freeze.sql
--
-- postgres conserve ses droits. Les rôles API, Storage et Auth ne peuvent plus écrire.
-- Le schéma lyann_freeze survit au remplacement de public et private.
-- Un second gel est refusé tant que le premier n'est pas levé, sauf regel explicite.
-- Le schéma lyann_freeze n'est créé qu'une fois le contrôle des droits passé.

DO $freeze$
DECLARE
    role_name text;
    target text;
    owner_name text;
    is_super boolean;
    tbl record;
    fn record;
    trig record;
    roles text[] := ARRAY['anon', 'authenticated', 'service_role', 'authenticator', 'supabase_storage_admin', 'supabase_auth_admin'];
    schemas text[] := ARRAY['public', 'private', 'storage', 'auth'];
BEGIN
    SET LOCAL search_path = public, private;
    is_super := (SELECT rolsuper FROM pg_roles WHERE rolname = session_user);

    IF current_setting('lyann.refreeze', true) = 'on' THEN
        IF NOT EXISTS (
            SELECT 1
              FROM pg_class c
              JOIN pg_namespace n ON n.oid = c.relnamespace
              CROSS JOIN LATERAL aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) acl
              LEFT JOIN pg_roles r ON r.oid = acl.grantee
             WHERE n.nspname = 'public'
               AND c.relkind IN ('r', 'p')
               AND acl.privilege_type = 'INSERT'
               AND (acl.grantee = 0 OR r.rolname IN ('anon', 'authenticated', 'service_role'))
        ) THEN
            RAISE EXCEPTION 'regel refusé : aucun droit d''écriture applicatif à reprendre';
        END IF;
        IF to_regclass('lyann_freeze.table_grants') IS NULL THEN
            RAISE EXCEPTION 'regel refusé : aucun gel préalable';
        END IF;
        DELETE FROM lyann_freeze.table_grants;
        DELETE FROM lyann_freeze.routine_grants;
        DELETE FROM lyann_freeze.disabled_triggers;
    ELSIF to_regclass('lyann_freeze.table_grants') IS NOT NULL THEN
        IF EXISTS (SELECT 1 FROM lyann_freeze.table_grants)
           OR EXISTS (SELECT 1 FROM lyann_freeze.routine_grants)
           OR EXISTS (SELECT 1 FROM lyann_freeze.disabled_triggers) THEN
            RAISE EXCEPTION 'gel déjà actif : lever le gel avant de le reposer';
        END IF;
    END IF;

    FOR owner_name IN
        SELECT DISTINCT pg_get_userbyid(c.relowner)
          FROM pg_class c
          JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE c.relkind IN ('r', 'p')
           AND n.nspname = ANY (schemas)
        UNION
        SELECT DISTINCT pg_get_userbyid(p.proowner)
          FROM pg_proc p
          JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname IN ('public', 'private')
    LOOP
        IF NOT is_super
           AND owner_name <> session_user
           AND NOT pg_has_role(session_user, owner_name, 'MEMBER') THEN
            RAISE EXCEPTION 'gel impossible : % ne peut pas retirer les droits de %', session_user, owner_name;
        END IF;
    END LOOP;

    CREATE SCHEMA IF NOT EXISTS lyann_freeze;
    CREATE TABLE IF NOT EXISTS lyann_freeze.table_grants (
        schemaname text NOT NULL,
        tablename text NOT NULL,
        grantee text NOT NULL,
        privilege_type text NOT NULL
    );
    CREATE TABLE IF NOT EXISTS lyann_freeze.routine_grants (
        signature text NOT NULL,
        grantee text NOT NULL
    );
    CREATE TABLE IF NOT EXISTS lyann_freeze.disabled_triggers (
        schemaname text NOT NULL,
        relname text NOT NULL,
        tgname text NOT NULL
    );

    INSERT INTO lyann_freeze.table_grants (schemaname, tablename, grantee, privilege_type)
    SELECT n.nspname, c.relname,
           CASE WHEN acl.grantee = 0 THEN 'PUBLIC' ELSE r.rolname END,
           acl.privilege_type
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      CROSS JOIN LATERAL aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) acl
      LEFT JOIN pg_roles r ON r.oid = acl.grantee
     WHERE c.relkind IN ('r', 'p')
       AND n.nspname = ANY (schemas)
       AND acl.privilege_type IN ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')
       AND (acl.grantee = 0 OR r.rolname = ANY (roles));

    INSERT INTO lyann_freeze.routine_grants (signature, grantee)
    SELECT p.oid::regprocedure::text,
           CASE WHEN acl.grantee = 0 THEN 'PUBLIC' ELSE r.rolname END
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      CROSS JOIN LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) acl
      LEFT JOIN pg_roles r ON r.oid = acl.grantee
     WHERE n.nspname IN ('public', 'private')
       AND acl.privilege_type = 'EXECUTE'
       AND (acl.grantee = 0 OR r.rolname = ANY (roles));

    INSERT INTO lyann_freeze.disabled_triggers (schemaname, relname, tgname)
    SELECT n.nspname, c.relname, t.tgname
      FROM pg_trigger t
      JOIN pg_class c ON c.oid = t.tgrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_proc p ON p.oid = t.tgfoid
     WHERE NOT t.tgisinternal
       AND t.tgenabled = 'O'
       AND n.nspname IN ('auth', 'storage')
       AND p.pronamespace = 'public'::regnamespace;

    FOR tbl IN
        SELECT n.nspname AS schemaname, c.relname AS tablename, pg_get_userbyid(c.relowner) AS owner
          FROM pg_class c
          JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE c.relkind IN ('r', 'p')
           AND n.nspname = ANY (schemas)
    LOOP
        IF NOT is_super AND tbl.owner <> session_user THEN
            EXECUTE format('SET ROLE %I', tbl.owner);
        END IF;
        FOREACH role_name IN ARRAY roles || ARRAY['PUBLIC'] LOOP
            IF role_name <> 'PUBLIC' AND NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
                CONTINUE;
            END IF;
            target := CASE WHEN role_name = 'PUBLIC' THEN 'PUBLIC' ELSE quote_ident(role_name) END;
            EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON TABLE %I.%I FROM %s', tbl.schemaname, tbl.tablename, target);
        END LOOP;
        IF NOT is_super AND tbl.owner <> session_user THEN
            EXECUTE 'RESET ROLE';
        END IF;
    END LOOP;

    FOR fn IN
        SELECT p.oid::regprocedure::text AS signature, pg_get_userbyid(p.proowner) AS owner, p.prokind
          FROM pg_proc p
          JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname IN ('public', 'private')
    LOOP
        IF NOT is_super AND fn.owner <> session_user THEN
            EXECUTE format('SET ROLE %I', fn.owner);
        END IF;
        FOREACH role_name IN ARRAY roles || ARRAY['PUBLIC'] LOOP
            IF role_name <> 'PUBLIC' AND NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = role_name) THEN
                CONTINUE;
            END IF;
            target := CASE WHEN role_name = 'PUBLIC' THEN 'PUBLIC' ELSE quote_ident(role_name) END;
            EXECUTE format('REVOKE EXECUTE ON %s %s FROM %s',
                CASE WHEN fn.prokind::text = 'p' THEN 'PROCEDURE' ELSE 'FUNCTION' END,
                fn.signature, target);
        END LOOP;
        IF NOT is_super AND fn.owner <> session_user THEN
            EXECUTE 'RESET ROLE';
        END IF;
    END LOOP;

    FOR trig IN
        SELECT d.schemaname, d.relname, d.tgname, pg_get_userbyid(c.relowner) AS owner
          FROM lyann_freeze.disabled_triggers d
          JOIN pg_namespace n ON n.nspname = d.schemaname
          JOIN pg_class c ON c.relnamespace = n.oid AND c.relname = d.relname
    LOOP
        IF NOT is_super AND trig.owner <> session_user THEN
            EXECUTE format('SET ROLE %I', trig.owner);
        END IF;
        EXECUTE format('ALTER TABLE %I.%I DISABLE TRIGGER %I', trig.schemaname, trig.relname, trig.tgname);
        IF NOT is_super AND trig.owner <> session_user THEN
            EXECUTE 'RESET ROLE';
        END IF;
    END LOOP;
EXCEPTION WHEN OTHERS THEN
    EXECUTE 'RESET ROLE';
    RAISE;
END
$freeze$;
