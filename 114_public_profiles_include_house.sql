-- Les profils maison (account_type = seed) restent identifiés à part des membres
-- réels et des comptes de recette. Ils apparaissent dans l'annuaire public,
-- comme les annonces qu'ils publient. Les comptes de recette restent exclus.
CREATE OR REPLACE VIEW public.public_profiles AS
 SELECT p.id,
    p.first_name,
    p.last_name,
    p.avatar_url,
    p.territory,
    p.city,
        CASE
            WHEN CURRENT_USER = 'anon'::name THEN NULL::text
            ELSE p.bio
        END AS bio,
    p.is_pro,
    p.professional_status,
    p.created_at,
    COALESCE(p.is_verified, false) AS is_verified,
    COALESCE(p.is_pro, false) AND COALESCE(p.kyc_verified, false) AS is_pro_verified,
    r.average_rating,
    COALESCE(r.reviews_count, 0::bigint) AS reviews_count
   FROM profiles p
     LEFT JOIN LATERAL ( SELECT round(avg(reviews.rating), 1) AS average_rating,
            count(*) AS reviews_count
           FROM reviews
          WHERE reviews.target_id = p.id AND reviews.rating IS NOT NULL) r ON true
  WHERE NOT public.lyann_is_recipe_account(p.id);
