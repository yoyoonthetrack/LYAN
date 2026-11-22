-- Retire le verrou d'inscription. Désactiver d'abord le crochet dans le tableau de bord, sinon Auth appellerait une
-- fonction absente et refuserait toute création de compte (fermé par défaut, sans danger mais bloquant).
DROP FUNCTION IF EXISTS public.hook_before_user_created_owner_only(jsonb);
DELETE FROM public.lyann_runtime_config WHERE key = 'owner_signup_email';
