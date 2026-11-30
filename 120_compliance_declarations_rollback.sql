-- Retire les déclarations de majorité et de statut juridique. Ne modifie aucun paiement ni aucune mission.

DROP TRIGGER IF EXISTS trg_lyann_require_declared_legal_status ON public.quotes;
DROP TRIGGER IF EXISTS trg_lyann_apply_signup_adult ON public.profiles;
DROP TRIGGER IF EXISTS trg_lyann_guard_compliance_declarations ON public.profiles;

DROP FUNCTION IF EXISTS public.lyann_require_declared_legal_status();
DROP FUNCTION IF EXISTS public.lyann_save_declared_professional_identity(text, text, text, text, text, text);
DROP FUNCTION IF EXISTS public.lyann_read_my_professional_identity();
DROP FUNCTION IF EXISTS public.lyann_declare_legal_status(text);
DROP FUNCTION IF EXISTS public.lyann_declare_adult();
DROP FUNCTION IF EXISTS public.lyann_apply_signup_adult();
DROP FUNCTION IF EXISTS public.lyann_guard_compliance_declarations();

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
  WHERE NOT public.lyann_is_recipe_account(p.id)
    AND public.lyann_beta_recipe_visible_to_caller(p.id);

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_legal_status_check;
ALTER TABLE public.profiles
  DROP COLUMN IF EXISTS legal_status_declared_at,
  DROP COLUMN IF EXISTS legal_status,
  DROP COLUMN IF EXISTS adult_declared_at;
