-- Contrôle du gel. Lecture seule : lève une erreur tant qu'une écriture applicative reste possible.
-- postgres doit conserver l'insertion. Les déclencheurs Auth et Storage qui appellent public sont arrêtés.

DO $verify$
DECLARE
    v_open integer;
    v_triggers integer;
BEGIN
    IF to_regclass('lyann_freeze.table_grants') IS NULL THEN
        RAISE EXCEPTION 'vérification : aucun gel enregistré';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM lyann_freeze.table_grants)
       AND NOT EXISTS (SELECT 1 FROM lyann_freeze.routine_grants) THEN
        RAISE EXCEPTION 'vérification : aucun gel enregistré';
    END IF;

    SELECT count(*) INTO v_open
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_roles roles ON roles.rolname IN ('anon', 'authenticated', 'service_role', 'authenticator')
     WHERE n.nspname IN ('public', 'private')
       AND c.relkind IN ('r', 'p')
       AND has_table_privilege(roles.oid, c.oid, 'INSERT');
    IF v_open <> 0 THEN
        RAISE EXCEPTION 'vérification : % écriture(s) applicative(s) encore ouverte(s)', v_open;
    END IF;

    SELECT count(*) INTO v_open
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'storage'
       AND c.relkind IN ('r', 'p')
       AND (
            has_table_privilege('supabase_storage_admin', c.oid, 'INSERT')
         OR has_table_privilege('authenticated', c.oid, 'INSERT')
         OR has_table_privilege('service_role', c.oid, 'INSERT')
       );
    IF v_open <> 0 THEN
        RAISE EXCEPTION 'vérification : Storage peut encore écrire';
    END IF;

    IF has_table_privilege('supabase_auth_admin', 'auth.users', 'INSERT')
       OR has_table_privilege('anon', 'auth.users', 'INSERT')
       OR has_table_privilege('authenticated', 'auth.users', 'INSERT') THEN
        RAISE EXCEPTION 'vérification : Auth peut encore créer un compte';
    END IF;

    SELECT count(*) INTO v_open
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname IN ('public', 'private')
       AND (
            has_function_privilege('anon', p.oid, 'EXECUTE')
         OR has_function_privilege('authenticated', p.oid, 'EXECUTE')
         OR has_function_privilege('service_role', p.oid, 'EXECUTE')
         OR has_function_privilege('public', p.oid, 'EXECUTE')
       );
    IF v_open <> 0 THEN
        RAISE EXCEPTION 'vérification : une fonction public ou private reste exécutable';
    END IF;

    SELECT count(*) INTO v_triggers
      FROM pg_trigger t
      JOIN pg_class c ON c.oid = t.tgrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_proc p ON p.oid = t.tgfoid
     WHERE NOT t.tgisinternal
       AND t.tgenabled <> 'D'
       AND n.nspname IN ('auth', 'storage')
       AND p.pronamespace = 'public'::regnamespace;
    IF v_triggers <> 0 THEN
        RAISE EXCEPTION 'vérification : un déclencheur d''écriture est encore actif';
    END IF;

    IF NOT has_table_privilege('postgres', 'public.profiles', 'INSERT')
       AND NOT EXISTS (
            SELECT 1 FROM pg_class c
              JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
               AND has_table_privilege('postgres', c.oid, 'INSERT')
       ) THEN
        RAISE EXCEPTION 'vérification : postgres ne peut plus écrire, la reconstruction est bloquée';
    END IF;
END
$verify$;
