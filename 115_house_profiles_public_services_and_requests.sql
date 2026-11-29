-- Les profils maison sont du contenu de démonstration public.
-- Leurs services et leurs annonces ouvertes deviennent lisibles comme ceux
-- des membres, dans l'annuaire, la carte et les annonces.
-- Les comptes de recette restent exclus. Les écritures ne changent pas.
DROP POLICY IF EXISTS "Services are viewable by everyone" ON public.services;
CREATE POLICY "Services are viewable by everyone"
    ON public.services
    FOR SELECT
    USING (NOT public.lyann_is_recipe_account(owner_id));

DROP POLICY IF EXISTS "Requests readable by authorized members" ON public.requests;
CREATE POLICY "Requests readable by authorized members"
    ON public.requests
    FOR SELECT
    USING (
        (
            requester_id = (SELECT auth.uid())
            AND public_moderation_status IS DISTINCT FROM 'rejected'
        )
        OR (SELECT public.is_current_user_admin())
        OR (
            public_moderation_status = 'approved'
            AND (
                (
                    visibility = 'PUBLIC'
                    AND status = 'OPEN'
                    AND safety_status = 'SAFE'
                    AND target_user_id IS NULL
                    AND classification_status = ANY (ARRAY['CLASSIFIED', 'UNCLASSIFIED'])
                    AND NOT public.lyann_is_recipe_account(requester_id)
                )
                OR (
                    safety_status IS DISTINCT FROM 'PROHIBITED'
                    AND (
                        target_user_id = (SELECT auth.uid())
                        OR public.lyann_request_participant_access(id)
                    )
                )
            )
        )
    );

COMMENT ON POLICY "Requests readable by authorized members" ON public.requests IS
    'Annonces publiques ouvertes, y compris les profils maison. Auteur, admin, destinataire et participants. Les comptes de recette restent exclus.';
