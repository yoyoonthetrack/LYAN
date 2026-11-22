-- Levé du gel. Repose exactement les droits enregistrés, puis réactive les déclencheurs.
--   psql "$LYANN_PRODUCTION_URL" -v ON_ERROR_STOP=1 -f scripts/sql/production-write-unfreeze.sql
-- Refus s'il n'y a pas de gel actif. postgres doit être superuser ou membre des propriétaires.

DO $thaw$
DECLARE
    grant_row record;
    trig record;
    target text;
    is_super boolean;
    owner_name text;
BEGIN
    SET LOCAL search_path = public, private;
    is_super := (SELECT rolsuper FROM pg_roles WHERE rolname = session_user);

    IF to_regclass('lyann_freeze.table_grants') IS NULL THEN
        RAISE EXCEPTION 'aucun gel actif à lever';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM lyann_freeze.table_grants)
       AND NOT EXISTS (SELECT 1 FROM lyann_freeze.routine_grants)
       AND NOT EXISTS (SELECT 1 FROM lyann_freeze.disabled_triggers) THEN
        RAISE EXCEPTION 'aucun gel actif à lever';
    END IF;

    FOR grant_row IN
        SELECT DISTINCT g.schemaname, g.tablename, g.grantee, g.privilege_type, pg_get_userbyid(c.relowner) AS owner
          FROM lyann_freeze.table_grants g
          JOIN pg_namespace n ON n.nspname = g.schemaname
          JOIN pg_class c ON c.relnamespace = n.oid AND c.relname = g.tablename
    LOOP
        IF NOT is_super AND grant_row.owner <> session_user THEN
            IF NOT pg_has_role(session_user, grant_row.owner, 'MEMBER') THEN
                RAISE EXCEPTION 'levé impossible : % ne peut pas rendre les droits de %.%', session_user, grant_row.schemaname, grant_row.tablename;
            END IF;
            EXECUTE format('SET ROLE %I', grant_row.owner);
        END IF;
        target := CASE WHEN grant_row.grantee = 'PUBLIC' THEN 'PUBLIC' ELSE quote_ident(grant_row.grantee) END;
        EXECUTE format('GRANT %s ON TABLE %I.%I TO %s', grant_row.privilege_type, grant_row.schemaname, grant_row.tablename, target);
        IF NOT is_super AND grant_row.owner <> session_user THEN
            EXECUTE 'RESET ROLE';
        END IF;
    END LOOP;

    FOR grant_row IN
        SELECT DISTINCT g.signature, g.grantee, pg_get_userbyid(p.proowner) AS owner, p.prokind
          FROM lyann_freeze.routine_grants g
          JOIN pg_proc p ON p.oid::regprocedure::text = g.signature
    LOOP
        IF NOT is_super AND grant_row.owner <> session_user THEN
            IF NOT pg_has_role(session_user, grant_row.owner, 'MEMBER') THEN
                RAISE EXCEPTION 'levé impossible : % ne peut pas rendre l''exécution de %', session_user, grant_row.signature;
            END IF;
            EXECUTE format('SET ROLE %I', grant_row.owner);
        END IF;
        target := CASE WHEN grant_row.grantee = 'PUBLIC' THEN 'PUBLIC' ELSE quote_ident(grant_row.grantee) END;
        EXECUTE format('GRANT EXECUTE ON %s %s TO %s',
            CASE WHEN grant_row.prokind::text = 'p' THEN 'PROCEDURE' ELSE 'FUNCTION' END,
            grant_row.signature, target);
        IF NOT is_super AND grant_row.owner <> session_user THEN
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
        EXECUTE format('ALTER TABLE %I.%I ENABLE TRIGGER %I', trig.schemaname, trig.relname, trig.tgname);
        IF NOT is_super AND trig.owner <> session_user THEN
            EXECUTE 'RESET ROLE';
        END IF;
    END LOOP;

    DELETE FROM lyann_freeze.table_grants;
    DELETE FROM lyann_freeze.routine_grants;
    DELETE FROM lyann_freeze.disabled_triggers;
EXCEPTION WHEN OTHERS THEN
    EXECUTE 'RESET ROLE';
    RAISE;
END
$thaw$;
