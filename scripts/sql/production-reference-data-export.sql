-- Générateur des données de référence de la nouvelle Production LYANN. Lecture seule.
--
-- À lancer sur une copie de Staging (ou sur Staging réactivé) :
--   psql -At -f production-reference-data-export.sql > production-reference-data.sql
-- Le résultat est un script SQL d'INSERT, un par table, dans l'ordre des dépendances.
--
-- Ce qui est repris : la taxonomie, les rôles et permissions d'administration, les réglages système,
-- les drapeaux de fonctionnalité et deux interrupteurs singleton.
-- Ce qui n'est JAMAIS repris : comptes, profils, admin_members, annonces, devis, missions, paiements,
-- conversations, notifications, agents, journaux, contenus éditoriaux.
-- Exclusions explicites : tout rôle d'administration dont le code ou le nom commence par QA.
-- Valeurs réécrites : agents_global_kill_switch reprend sa valeur d'initialisation d'origine,
-- sans le texte "QA V3.2 restore", avec une date fixe pour que le fichier produit soit reproductible.
-- Drapeau ai_bots_automation : désactivé pour le lancement. stripe_payments reste activé : c'est un drapeau de
-- console, il ne commande aucun verrou serveur.
--
-- Les lignes sont reconstruites avec jsonb_populate_recordset, ce qui garde exactement les types
-- et ne dépend pas de l'ordre des colonnes. Un contrôle refuse la sortie si le JSON contient la balise de citation.

\set ON_ERROR_STOP on

CREATE TEMP TABLE _ref_roles ON COMMIT PRESERVE ROWS AS
SELECT * FROM public.admin_roles
 WHERE code NOT ILIKE 'qa%' AND name NOT ILIKE 'qa %' AND coalesce(slug, '') NOT ILIKE 'qa%' AND coalesce(description, '') NOT ILIKE '%QA%';

CREATE TEMP TABLE _ref_out (ord integer, line text);

CREATE FUNCTION pg_temp.ref_insert(p_table regclass, p_rows jsonb) RETURNS text
LANGUAGE plpgsql AS $f$
DECLARE
    v_name text;
BEGIN
    SELECT quote_ident(n.nspname) || '.' || quote_ident(c.relname) INTO v_name
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace WHERE c.oid = p_table;
    IF p_rows IS NULL OR jsonb_array_length(p_rows) = 0 THEN
        RETURN '-- ' || v_name || ' : aucune ligne';
    END IF;
    IF position('$lyann_ref$' IN p_rows::text) > 0 THEN
        RAISE EXCEPTION 'la balise de citation apparaît dans les données de %', v_name;
    END IF;
    RETURN format('INSERT INTO %s OVERRIDING SYSTEM VALUE SELECT * FROM jsonb_populate_recordset(NULL::%s, $lyann_ref$%s$lyann_ref$::jsonb);',
                  v_name, v_name, p_rows::text);
END
$f$;

INSERT INTO _ref_out
SELECT 10, pg_temp.ref_insert('public.admin_permissions', (SELECT jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text COLLATE "C") FROM public.admin_permissions t))
UNION ALL SELECT 20, pg_temp.ref_insert('public.admin_roles', (SELECT jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text COLLATE "C") FROM _ref_roles t))
UNION ALL SELECT 30, pg_temp.ref_insert('public.admin_role_permissions', (SELECT jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text COLLATE "C") FROM public.admin_role_permissions t WHERE t.role_id IN (SELECT id FROM _ref_roles)))
UNION ALL SELECT 40, pg_temp.ref_insert('public.lyann_taxonomy_group', (SELECT jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text COLLATE "C") FROM public.lyann_taxonomy_group t))
UNION ALL SELECT 41, pg_temp.ref_insert('public.lyann_taxonomy_node', (SELECT jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text COLLATE "C") FROM public.lyann_taxonomy_node t))
UNION ALL SELECT 42, pg_temp.ref_insert('public.lyann_taxonomy_node_family', (SELECT jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text COLLATE "C") FROM public.lyann_taxonomy_node_family t))
UNION ALL SELECT 43, pg_temp.ref_insert('public.lyann_taxonomy_term', (SELECT jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text COLLATE "C") FROM public.lyann_taxonomy_term t))
UNION ALL SELECT 44, pg_temp.ref_insert('public.lyann_taxonomy_legacy_map', (SELECT jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text COLLATE "C") FROM public.lyann_taxonomy_legacy_map t))
UNION ALL SELECT 45, pg_temp.ref_insert('public.lyann_taxonomy_legacy_projection', (SELECT jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text COLLATE "C") FROM public.lyann_taxonomy_legacy_projection t))
UNION ALL SELECT 46, pg_temp.ref_insert('public.lyann_taxonomy', (SELECT jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text COLLATE "C") FROM public.lyann_taxonomy t))
UNION ALL SELECT 47, pg_temp.ref_insert('public.lyann_taxonomy_ambiguous_term', (SELECT jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text COLLATE "C") FROM public.lyann_taxonomy_ambiguous_term t))
UNION ALL SELECT 48, pg_temp.ref_insert('public.lyann_taxonomy_release', (SELECT jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text COLLATE "C") FROM public.lyann_taxonomy_release t))
UNION ALL SELECT 50, pg_temp.ref_insert('public.system_settings', (
    SELECT jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text COLLATE "C") FROM (
        SELECT key, value, NULL::uuid AS updated_by, updated_at FROM public.system_settings WHERE key = 'mission_prestation_cap_eur'
        UNION ALL
        SELECT 'agents_global_kill_switch', jsonb_build_object('suspended', false, 'reason', 'System Initialized'), NULL::uuid, timestamptz '2026-11-22 00:00:00+00'
    ) t))
UNION ALL SELECT 51, pg_temp.ref_insert('public.feature_flags', (SELECT jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text COLLATE "C") FROM (SELECT id, key, name, description, CASE WHEN key = 'ai_bots_automation' THEN false ELSE enabled END AS enabled, target_audience, allowed_territories, rollout_percentage, NULL::uuid AS updated_by, updated_at FROM public.feature_flags) t))
UNION ALL SELECT 52, pg_temp.ref_insert('public.moderation_control', (SELECT jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text COLLATE "C") FROM public.moderation_control t))
UNION ALL SELECT 53, pg_temp.ref_insert('public.lyann_entitlement_rollout', (SELECT jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text COLLATE "C") FROM public.lyann_entitlement_rollout t))
-- colonnes d'identité GENERATED ALWAYS : on resynchronise leurs séquences sur les lignes insérées
UNION ALL SELECT 60, 'SELECT setval(pg_get_serial_sequence(''public.lyann_taxonomy_term'', ''id''), (SELECT coalesce(max(id), 1) FROM public.lyann_taxonomy_term), (SELECT count(*) > 0 FROM public.lyann_taxonomy_term));'
UNION ALL SELECT 61, 'SELECT setval(pg_get_serial_sequence(''public.lyann_taxonomy_legacy_map'', ''id''), (SELECT coalesce(max(id), 1) FROM public.lyann_taxonomy_legacy_map), (SELECT count(*) > 0 FROM public.lyann_taxonomy_legacy_map));';

SELECT '-- Données de référence LYANN : taxonomie, rôles et permissions, réglages. Généré, ne pas éditer.';
SELECT line FROM _ref_out ORDER BY ord;
