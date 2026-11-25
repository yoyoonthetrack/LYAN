-- Purge du périmètre QA (comptes marqués account_origin = 'lyann_qa' et tout ce qui en dépend). PRÉPARÉ, NON EXÉCUTÉ sur l'hébergé.
--
--   Simulation (défaut, ne supprime rien, annule tout) :  scripts/new-production-psql.sh -1 -f scripts/sql/production-qa-purge.sql
--   Exécution (autorisation explicite requise)          :  scripts/new-production-psql.sh -1 -v execute=on -f scripts/sql/production-qa-purge.sql
--
-- Principe : on part des comptes QA et on suit les clés étrangères vers les lignes qui en dépendent (annonces, devis, jalons,
-- paiements, conversations…). Ces lignes sont supprimées dans l'ordre que les contraintes permettent. Aucune contrainte n'est
-- désactivée, aucun déclencheur non plus : si un déclencheur ou une contrainte refuse une suppression, TOUT est annulé (transaction).
-- Garde-fous, vérifiés dans la transaction avant validation :
--   * jamais un administrateur, le compte support ni le propriétaire ;
--   * HISTORIQUE FINANCIER : la purge supprime les lignes `payments` du périmètre alors que les objets Stripe Test (PaymentIntent, charge,
--     transfert, compte Connect) subsistent côté Stripe. Elle est donc refusée (exécution seulement) : (a) toujours, si un paiement du
--     périmètre n'est pas soldé (ni FAILED/CANCELLED/REFUNDED, ni SUCCEEDED+TRANSFERRED/REVERSED) ou si un litige / une demande de
--     remboursement après transfert est ouvert ; (b) sinon, tant que -v financial_ack=on n'est pas fourni, ce que fait seulement
--     scripts/qa/purge-qa-perimeter.sh après export du registre (scripts/qa/export-qa-ledger.sh). Jamais de purge automatique ;
--   * toute table dont aucune ligne n'est dans le périmètre garde exactement le même nombre de lignes ;
--   * pour les autres tables, avant - après = lignes du périmètre ;
--   * les comptes (auth.users) supprimés sont exactement ceux du périmètre.
-- Hors périmètre : objets Storage (avatars, pièces jointes) : à retirer par l'API Storage, voir docs/QA_PHASE_B_PROCEDURE.md.

\if :{?execute}
\else
\set execute off
\endif
\if :{?financial_ack}
\else
\set financial_ack off
\endif
SELECT set_config('lyann.qa_purge_execute', :'execute', true), set_config('lyann.qa_financial_ack', :'financial_ack', true);

-- Expression de clé primaire d'une table (les ctid ne sont pas stables : une action ON DELETE SET NULL réécrit les lignes).
CREATE FUNCTION pg_temp.qa_pk(p_tbl regclass, p_alias text) RETURNS text LANGUAGE plpgsql AS $f$
DECLARE v_cols text;
BEGIN
    SELECT string_agg(format('%I.%I', p_alias, a.attname), ', ' ORDER BY k.ord) INTO v_cols
      FROM pg_index i
      CROSS JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS k(attnum, ord)
      JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
     WHERE i.indrelid = p_tbl AND i.indisprimary;
    IF v_cols IS NULL THEN RAISE EXCEPTION 'purge QA refusée : % n''a pas de clé primaire', p_tbl; END IF;
    RETURN format('jsonb_build_array(%s)::text', v_cols);
END
$f$;

DO $purge$
DECLARE
    v_exec     boolean := coalesce(current_setting('lyann.qa_purge_execute', true), 'off') = 'on';
    v_qa       uuid[];
    v_fk       record;
    v_tbl      record;
    v_n        bigint;
    v_changed  boolean;
    v_progress boolean;
    v_left     bigint;
    v_before   jsonb := '{}'::jsonb;
    v_after    jsonb := '{}'::jsonb;
    v_perim    jsonb := '{}'::jsonb;
    v_cond     text;
    v_err      text;
    v_errs     jsonb := '{}'::jsonb;
BEGIN
    SELECT coalesce(array_agg(id), '{}') INTO v_qa FROM auth.users WHERE raw_user_meta_data ->> 'account_origin' = 'lyann_qa';
    IF cardinality(v_qa) = 0 THEN
        RAISE NOTICE 'purge QA : aucun compte QA, rien à faire';
        RETURN;
    END IF;
    IF EXISTS (SELECT 1 FROM public.admin_members WHERE user_id = ANY (v_qa)) THEN
        RAISE EXCEPTION 'purge QA refusée : un compte du périmètre est administrateur';
    END IF;
    IF EXISTS (SELECT 1 FROM auth.users u JOIN public.lyann_runtime_config c ON c.key = 'support_user_id' AND c.value = u.id::text WHERE u.id = ANY (v_qa)) THEN
        RAISE EXCEPTION 'purge QA refusée : le compte support est dans le périmètre';
    END IF;
    IF EXISTS (SELECT 1 FROM auth.users u JOIN public.lyann_runtime_config c ON c.key = 'owner_signup_email' AND lower(c.value) = lower(u.email) WHERE u.id = ANY (v_qa)) THEN
        RAISE EXCEPTION 'purge QA refusée : le propriétaire est dans le périmètre';
    END IF;

    -- Historique financier : voir l'en-tête. Contrôlé aussi en simulation (la simulation signale ce qui bloquerait l'exécution).
    SELECT count(*) INTO v_n FROM public.payments WHERE requester_id = ANY (v_qa) OR provider_id = ANY (v_qa);
    IF v_n > 0 THEN
        IF EXISTS (SELECT 1 FROM public.payments p WHERE (p.requester_id = ANY (v_qa) OR p.provider_id = ANY (v_qa))
                   AND NOT (p.payment_status IN ('FAILED', 'CANCELLED', 'REFUNDED') OR (p.payment_status = 'SUCCEEDED' AND p.transfer_status IN ('TRANSFERRED', 'REVERSED')))) THEN
            RAISE EXCEPTION 'purge QA refusée : % paiement(s) du périmètre, dont au moins un non soldé (fonds en cours, retenus ou litige) : régler côté Stripe Test et Supabase avant toute purge', v_n;
        END IF;
        IF EXISTS (SELECT 1 FROM public.disputes d WHERE d.status NOT IN ('RESOLVED_CLIENT', 'RESOLVED_PROVIDER', 'RESOLVED_PARTIAL', 'CANCELLED') AND (d.requester_id = ANY (v_qa) OR d.provider_id = ANY (v_qa))) THEN
            RAISE EXCEPTION 'purge QA refusée : un litige du périmètre est ouvert';
        END IF;
        IF v_exec AND coalesce(current_setting('lyann.qa_financial_ack', true), 'off') <> 'on' THEN
            RAISE EXCEPTION 'purge QA refusée : % paiement(s) de test dans le périmètre ; la purge les effacerait de Supabase sans toucher à Stripe Test. Exporter le registre (scripts/qa/export-qa-ledger.sh) puis utiliser purge-qa-perimeter.sh --execute --ledger <fichier>', v_n;
        END IF;
        RAISE NOTICE 'historique financier : % paiement(s) de test soldé(s) dans le périmètre (les objets Stripe Test correspondants subsisteront : voir le registre)', v_n;
    END IF;

    CREATE TEMP TABLE _qa_rows (tbl regclass NOT NULL, pk text NOT NULL, PRIMARY KEY (tbl, pk)) ON COMMIT DROP;
    INSERT INTO _qa_rows SELECT 'auth.users'::regclass, jsonb_build_array(id)::text FROM auth.users WHERE id = ANY (v_qa);

    -- Comptage initial de toutes les tables publiques, plus auth.users.
    FOR v_tbl IN SELECT c.oid::regclass AS t FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                  WHERE c.relkind = 'r' AND (n.nspname = 'public' OR c.oid = 'auth.users'::regclass)
    LOOP
        EXECUTE format('SELECT count(*) FROM %s', v_tbl.t) INTO v_n;
        v_before := v_before || jsonb_build_object(v_tbl.t::text, v_n);
    END LOOP;

    -- Fermeture transitive : toute ligne qui référence une ligne du périmètre en fait partie.
    LOOP
        v_changed := false;
        FOR v_fk IN
            SELECT con.conrelid::regclass AS child, con.confrelid::regclass AS parent, con.conkey, con.confkey, con.conrelid AS child_oid, con.confrelid AS parent_oid
              FROM pg_constraint con
              JOIN pg_class cc ON cc.oid = con.conrelid
              JOIN pg_namespace cn ON cn.oid = cc.relnamespace
             WHERE con.contype = 'f' AND cn.nspname = 'public'
               AND con.confrelid IN (SELECT DISTINCT tbl::oid FROM _qa_rows)
        LOOP
            SELECT string_agg(format('c.%I = p.%I', ca.attname, pa.attname), ' AND ' ORDER BY k.ord) INTO v_cond
              FROM unnest(v_fk.conkey, v_fk.confkey) WITH ORDINALITY AS k(cattnum, pattnum, ord)
              JOIN pg_attribute ca ON ca.attrelid = v_fk.child_oid AND ca.attnum = k.cattnum
              JOIN pg_attribute pa ON pa.attrelid = v_fk.parent_oid AND pa.attnum = k.pattnum;
            EXECUTE format(
                'INSERT INTO _qa_rows SELECT %L::regclass, %s FROM %s c JOIN %s p ON %s JOIN _qa_rows r ON r.tbl = %L::regclass AND r.pk = %s ON CONFLICT DO NOTHING',
                v_fk.child, pg_temp.qa_pk(v_fk.child_oid, 'c'), v_fk.child, v_fk.parent, v_cond, v_fk.parent, pg_temp.qa_pk(v_fk.parent_oid, 'p'));
            GET DIAGNOSTICS v_n = ROW_COUNT;
            IF v_n > 0 THEN v_changed := true; END IF;
        END LOOP;
        EXIT WHEN NOT v_changed;
    END LOOP;

    FOR v_tbl IN SELECT tbl, count(*) AS n FROM _qa_rows GROUP BY tbl ORDER BY tbl::text LOOP
        v_perim := v_perim || jsonb_build_object(v_tbl.tbl::text, v_tbl.n);
        RAISE NOTICE 'périmètre % : % ligne(s)', v_tbl.tbl, v_tbl.n;
    END LOOP;

    IF NOT v_exec THEN
        RAISE NOTICE 'SIMULATION : rien n''est supprimé (ajouter -v execute=on après autorisation). Comptes QA : %', cardinality(v_qa);
        RETURN;
    END IF;

    -- Suppression par passes : une table dont une ligne est encore référencée attend le tour suivant.
    LOOP
        v_progress := false;
        v_errs := '{}'::jsonb;
        -- Les comptes passent en dernier : leurs dépendances (messages, paiements…) doivent déjà avoir disparu.
        SELECT count(*) INTO v_left FROM _qa_rows;
        EXIT WHEN v_left = 0;
        FOR v_tbl IN SELECT tbl FROM _qa_rows
                      WHERE tbl <> 'auth.users'::regclass OR NOT EXISTS (SELECT 1 FROM _qa_rows o WHERE o.tbl <> 'auth.users'::regclass)
                      GROUP BY tbl ORDER BY tbl::text LOOP
            BEGIN
                EXECUTE format('DELETE FROM %s c WHERE %s IN (SELECT pk FROM _qa_rows WHERE tbl = %L::regclass)', v_tbl.tbl, pg_temp.qa_pk(v_tbl.tbl, 'c'), v_tbl.tbl);
                GET DIAGNOSTICS v_n = ROW_COUNT;
                -- Sans erreur, la table est quitte : les lignes absentes avaient déjà disparu par cascade.
                v_progress := true;
                DELETE FROM _qa_rows WHERE tbl = v_tbl.tbl;
            EXCEPTION WHEN OTHERS THEN
                GET STACKED DIAGNOSTICS v_err = MESSAGE_TEXT; -- refusée pour l'instant (contrainte, garde) : retentée à la passe suivante
                v_errs := v_errs || jsonb_build_object(v_tbl.tbl::text, v_err);
            END;
        END LOOP;
        IF NOT v_progress THEN
            SELECT jsonb_object_agg(tbl::text, n) INTO v_perim FROM (SELECT tbl, count(*) AS n FROM _qa_rows GROUP BY tbl) z;
            RAISE NOTICE 'restant : %', v_perim;
            RAISE EXCEPTION 'purge QA annulée : suppression bloquée (contrainte ou dépendance hors périmètre) pour % ligne(s) restantes : %', v_left, v_errs::text;
        END IF;
    END LOOP;

    -- Contrôles de cohérence avant validation.
    FOR v_tbl IN SELECT c.oid::regclass AS t FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                  WHERE c.relkind = 'r' AND (n.nspname = 'public' OR c.oid = 'auth.users'::regclass)
    LOOP
        EXECUTE format('SELECT count(*) FROM %s', v_tbl.t) INTO v_n;
        IF (v_before ->> v_tbl.t::text)::bigint - v_n <> coalesce((v_perim ->> v_tbl.t::text)::bigint, 0) THEN
            RAISE EXCEPTION 'purge QA annulée : % a changé de % ligne(s) pour % attendue(s)', v_tbl.t, (v_before ->> v_tbl.t::text)::bigint - v_n, coalesce((v_perim ->> v_tbl.t::text)::bigint, 0);
        END IF;
    END LOOP;
    SELECT count(*) INTO v_n FROM auth.users WHERE id = ANY (v_qa);
    IF v_n <> 0 THEN RAISE EXCEPTION 'purge QA annulée : des comptes du périmètre subsistent'; END IF;
    RAISE NOTICE 'purge QA exécutée : % compte(s) et leurs données supprimés', cardinality(v_qa);
END
$purge$;
