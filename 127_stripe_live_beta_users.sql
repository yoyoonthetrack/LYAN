-- Liste serveur des comptes autorisés pour la recette Stripe Live.
-- Distincte de lyann_stripe_test_beta. Vide à la création : aucun compte n'est repris du Test.
-- Lecture et écriture réservées au rôle service.

CREATE TABLE IF NOT EXISTS public.lyann_stripe_live_beta (
    user_id uuid PRIMARY KEY REFERENCES auth.users (id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.lyann_stripe_live_beta IS 'Comptes autorisés pour une recette Stripe Live plafonnée. Aucune ouverture publique.';

ALTER TABLE public.lyann_stripe_live_beta ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.lyann_stripe_live_beta FROM PUBLIC, anon, authenticated;
