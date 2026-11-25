-- Périmètre QA sur la nouvelle Production : LECTURE SEULE (aucune écriture). À lancer avant et après une campagne :
--   scripts/new-production-psql.sh -f scripts/sql/production-qa-perimeter-report.sql
-- Le périmètre = comptes dont l'adresse est (ou a été) dans la liste blanche QA OU dont les métadonnées portent account_origin = 'lyann_qa'.
-- Les adresses restent masquées. Rien ici ne touche à une annonce, un compte ou un paiement : c'est un constat.

WITH qa AS (
    SELECT u.id, u.email
      FROM auth.users u
     WHERE u.raw_user_meta_data ->> 'account_origin' = 'lyann_qa'
        OR (to_regclass('public.lyann_qa_signup_allowlist') IS NOT NULL
            AND lower(u.email) IN (SELECT a.email FROM public.lyann_qa_signup_allowlist a))
)
SELECT 'qa_users' AS item, count(*)::text AS value FROM qa
UNION ALL SELECT 'qa_users_admin_members (doit être 0)', count(*)::text FROM public.admin_members m JOIN qa ON qa.id = m.user_id
UNION ALL SELECT 'qa_requests', count(*)::text FROM public.requests r JOIN qa ON qa.id = r.requester_id
UNION ALL SELECT 'qa_requests_publiques_approuvées', count(*)::text FROM public.requests r JOIN qa ON qa.id = r.requester_id WHERE r.visibility = 'PUBLIC' AND r.status = 'OPEN'
UNION ALL SELECT 'qa_payments (bloquent la suppression du compte)', count(*)::text FROM public.payments p WHERE p.requester_id IN (SELECT id FROM qa) OR p.provider_id IN (SELECT id FROM qa)
UNION ALL SELECT 'qa_disputes (bloquent la suppression)', count(*)::text FROM public.disputes d WHERE d.initiator_id IN (SELECT id FROM qa) OR d.requester_id IN (SELECT id FROM qa) OR d.provider_id IN (SELECT id FROM qa)
UNION ALL SELECT 'comptes_hors_périmètre', count(*)::text FROM auth.users u WHERE u.id NOT IN (SELECT id FROM qa)
UNION ALL SELECT 'requests_hors_périmètre', count(*)::text FROM public.requests r WHERE r.requester_id NOT IN (SELECT id FROM qa);
