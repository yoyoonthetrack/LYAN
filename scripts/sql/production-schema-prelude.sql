-- Prélude du chargement du schéma LYANN dans un projet Supabase NEUF.
-- À exécuter en tant que `postgres`, dans la même transaction que le schéma exporté.
--
-- Pourquoi ce prélude existe :
--   1. Le projet neuf accorde par défaut aux rôles anon, authenticated et service_role tous les droits sur les
--      tables, fonctions et séquences que `postgres` crée dans `public`.
--   2. L'export pg_dump émet ses GRANT en fin de fichier et ne retire jamais un droit déjà présent.
--      Sans ce prélude, anon garderait EXECUTE sur les 186 fonctions et l'écriture sur les 117 tables,
--      ce qui annule les verrouillages des migrations 91, 95, 97, 97b et 100.
--   3. On retire donc les droits par défaut avant la création des objets. Chaque GRANT de l'export
--      reconstruit ensuite exactement les droits de Staging, et les ALTER DEFAULT PRIVILEGES de fin
--      d'export remettent les droits par défaut de Staging.
--
-- Garde : le script refuse de s'exécuter si la cible n'est pas un projet vide.

DO $guard$
DECLARE
    v_tables integer;
    v_users bigint;
    v_objects bigint;
BEGIN
    IF current_user <> 'postgres' THEN
        RAISE EXCEPTION 'prélude refusé : le rôle courant est %, il faut postgres', current_user;
    END IF;

    SELECT count(*) INTO v_tables
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname IN ('public', 'private')
       AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f');
    IF v_tables <> 0 THEN
        RAISE EXCEPTION 'prélude refusé : public et private contiennent déjà % objets', v_tables;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_proc WHERE pronamespace IN ('public'::regnamespace) AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = pg_proc.oid AND d.deptype = 'e')) THEN
        RAISE EXCEPTION 'prélude refusé : public contient déjà des fonctions';
    END IF;

    SELECT count(*) INTO v_users FROM auth.users;
    IF v_users <> 0 THEN
        RAISE EXCEPTION 'prélude refusé : auth.users contient % comptes', v_users;
    END IF;

    SELECT count(*) INTO v_objects FROM storage.objects;
    IF v_objects <> 0 THEN
        RAISE EXCEPTION 'prélude refusé : storage.objects contient % fichiers', v_objects;
    END IF;

    IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname IN ('storage', 'realtime')) THEN
        RAISE EXCEPTION 'prélude refusé : des politiques Storage ou Realtime existent déjà';
    END IF;
END
$guard$;

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated, service_role;

-- Le droit EXECUTE de PUBLIC n'est volontairement pas retiré ici : Staging l'a conservé sur 45 fonctions de
-- déclencheur et d'aide, et l'export retire PUBLIC fonction par fonction là où Staging l'a retiré.
-- Le retrait global de PUBLIC (migration 97) est rejoué en fin d'export.
