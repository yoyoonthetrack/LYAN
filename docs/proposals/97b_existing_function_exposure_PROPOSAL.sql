-- LYANN 97b — PROPOSITION, NON APPLIQUÉE, NON RÉPÉTÉE. Staging uniquement (tdktfbtqceldlaeqjtow).
-- Rien ici n'a été exécuté. Ce fichier est volontairement hors de la racine : aucun script de migration ne le ramasse.
--
-- Objet : retirer l'accès du rôle `anon` (visiteurs non connectés) à 24 fonctions de métier qui exigent une session
-- (`auth.uid()`), tout en gardant `authenticated` et `service_role`. La migration 97 ne règle que les fonctions FUTURES ;
-- elle ne touche aucune fonction existante. Cette proposition traite les fonctions EXISTANTES, au plus juste.
--
-- Pourquoi `FROM PUBLIC, anon` : une fonction reçoit EXECUTE pour PUBLIC par défaut ; retirer `anon` seul est sans effet
-- tant que PUBLIC reste. On retire donc PUBLIC et anon, puis on redonne explicitement `authenticated` et `service_role`.
--
-- Périmètre calculé en lecture seule sur Staging (catalogue + recherche dans le code) :
--   - 24 fonctions SECURITY DEFINER appelées par l'application (`.rpc(...)`), toutes protégées par `auth.uid()` ;
--   - aucune n'est utilisée par une politique RLS, une vue ou un déclencheur ;
--   - appelées par d'autres fonctions : seule get_or_create_conversation (appelants SECURITY DEFINER, exécutés avec les droits du propriétaire).
--
-- EXCLUES volontairement (les retirer casserait des lectures légitimes) :
--   - public.is_current_user_admin() : utilisée par 16 politiques dont plusieurs pour le rôle `public` (posts et commentaires
--     Bokantaj « visibles par tous », profiles, requests, conversations, messages). Une politique est évaluée avec les droits
--     de l'appelant : sans EXECUTE pour anon, ces lectures publiques échoueraient (« permission denied for function »).
--   - public.has_admin_permission(uuid, text) : utilisée par 31 politiques (taxonomie, documents pro, activité…), dont `public`.
--   - lyann_milestone_timeline(), lyann_payment_timeline() : fonctions de déclencheur (le droit est vérifié à la création du
--     déclencheur, pas à l'exécution) ; aucun gain à les modifier.
--   - Fonctions pg_trgm / unaccent / gin_* / gtrgm_* / similarity* : extension, volontairement publiques.
--   - Fonctions de déclencheur et utilitaires purs (enforce_*, protect_*, lyann_taxonomy_*, lyann_media_from_urls…) : sans effet de
--     sécurité exploitable via RPC ; à traiter, si souhaité, dans une proposition séparée.
--
-- Avant d'appliquer (autorisation distincte requise) :
--   1. répétition annulée sur Staging (BEGIN … ROLLBACK) avec les requêtes de contrôle ci-dessous ;
--   2. exécuter les parcours connectés (invitation, devis, litige, notification) et un parcours visiteur (accueil, explorateur,
--      profils publics, Bokantaj) ;
--   3. Production : jamais avant que les migrations 90 à 106 y soient appliquées dans l'ordre, puis 97, puis cette 97b.

BEGIN;

DO $apply$
DECLARE
    fn text;
    fns text[] := ARRAY[
        'public.accept_proposal_secure(uuid)',
        'public.accept_request_invitation(uuid)',
        'public.admin_update_profile_role(uuid, text, text, boolean, boolean)',
        'public.bind_conversation_request(uuid, uuid, text)',
        'public.create_proposal_secure(uuid, text, integer, jsonb)',
        'public.decline_request_invitation(uuid)',
        'public.get_conversation_proposals(uuid)',
        'public.get_conversation_request_context_secure(uuid)',
        'public.get_mission_details_secure(uuid)',
        'public.get_or_create_conversation(uuid)',
        'public.initiate_lyann_help_conversation(uuid)',
        'public.lyann_advance_request_lifecycle()',
        'public.lyann_apply_request_lifecycle(uuid, text)',
        'public.lyann_open_support_conversation()',
        'public.mark_milestone_done_secure(uuid, text, jsonb)',
        'public.open_direct_conversation(uuid)',
        'public.prepare_direct_offer(uuid)',
        'public.reject_proposal_secure(uuid)',
        'public.reject_request_quote(uuid)',
        'public.respond_to_visit(uuid, text)',
        'public.send_request_invitations(uuid, uuid[])',
        'public.start_mission_secure(uuid)',
        'public.validate_milestone_secure(uuid)',
        'public.withdraw_proposal_secure(uuid)'
    ];
BEGIN
    FOREACH fn IN ARRAY fns LOOP
        -- Une signature qui n'existe pas fait échouer toute la transaction : on n'applique jamais un périmètre approximatif.
        IF to_regprocedure(fn) IS NULL THEN
            RAISE EXCEPTION '97b: fonction introuvable %', fn;
        END IF;
        EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon', fn);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated, service_role', fn);
    END LOOP;
END
$apply$;

-- Contrôle 1 : plus aucune de ces fonctions n'est exécutable par anon (attendu : 0 ligne).
-- SELECT p.oid::regprocedure FROM pg_proc p WHERE p.oid = ANY (ARRAY[ ...mêmes signatures... ]::regprocedure[])
--    AND has_function_privilege('anon', p.oid, 'EXECUTE');
-- Contrôle 2 : authenticated et service_role gardent l'accès (attendu : 24 lignes pour chacun).
-- Contrôle 3 : les lectures publiques passent encore sous le rôle anon :
--   SET LOCAL ROLE anon; SELECT count(*) FROM public.bokantaj_posts; SELECT count(*) FROM public.profiles; RESET ROLE;

COMMIT;

-- Retour arrière (même périmètre) :
--   GRANT EXECUTE ON FUNCTION <chaque signature ci-dessus> TO anon;
--   (PUBLIC n'a pas besoin d'être rétabli : il n'accordait rien de plus que anon pour l'API.)
