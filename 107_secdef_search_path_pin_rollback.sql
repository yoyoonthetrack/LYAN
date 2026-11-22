-- Retour arrière de 107 : retire le search_path épinglé des quatre fonctions.
-- Remet exactement l'état antérieur (aucun réglage de fonction).

BEGIN;

ALTER FUNCTION public.enforce_simplified_request_safety() RESET search_path;
ALTER FUNCTION public.get_public_profile_pro_status(uuid) RESET search_path;
ALTER FUNCTION public.protect_pro_document_authoritative_fields() RESET search_path;
ALTER FUNCTION public.protect_pro_identity_authoritative_fields() RESET search_path;

COMMIT;
