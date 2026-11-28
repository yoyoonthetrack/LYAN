-- Liste serveur des bêta-testeurs Stripe Test. Lecture et écriture réservées au rôle service.
-- Un ajout ou un retrait est pris en compte à la requête suivante, sans redéploiement.

CREATE TABLE IF NOT EXISTS public.lyann_stripe_test_beta (
    user_id uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.lyann_stripe_test_beta IS 'Bêta-testeurs autorisés à encaisser en Stripe Test. Aucun argent réel.';

ALTER TABLE public.lyann_stripe_test_beta ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.lyann_stripe_test_beta FROM PUBLIC, anon, authenticated;

INSERT INTO public.lyann_stripe_test_beta (user_id)
SELECT DISTINCT candidate.user_id
FROM (
    SELECT p.requester_id AS user_id
    FROM public.payments p
    WHERE p.stripe_funds = 'test'
    UNION
    SELECT p.provider_id
    FROM public.payments p
    WHERE p.stripe_funds = 'test'
    UNION
    SELECT t.user_id
    FROM public.device_push_tokens t
    WHERE t.active IS TRUE AND t.apns_environment = 'production'
) AS candidate
WHERE candidate.user_id IS NOT NULL
  AND EXISTS (SELECT 1 FROM auth.users u WHERE u.id = candidate.user_id)
ON CONFLICT (user_id) DO NOTHING;
