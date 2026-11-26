-- LECTURE SEULE — contrôle de la politique tarifaire versionnée (migration 110).
-- À lancer APRÈS la migration 110, avant et après l'activation de v2_5_5. Aucune écriture : uniquement des SELECT.
-- Chaque ligne « check » doit afficher ok = true. Toute ligne à false est un blocage d'activation.

-- 1. Politiques présentes et inchangées
SELECT 'politiques semées' AS check,
       (SELECT count(*) FROM public.fee_policies
         WHERE (version, customer_percent, provider_percent, customer_minimum_cents) IN (('v1_3_3', 3, 3, 149), ('v2_5_5', 5, 5, 149))) = 2 AS ok;

-- 2. Version active (informatif : v1_3_3 avant activation, v2_5_5 après)
SELECT 'version active' AS check, active_version AS valeur FROM public.fee_policy_settings;

-- 3. Aucune ligne sans version, aucune version inconnue
SELECT 'devis sans version' AS check, count(*) = 0 AS ok FROM public.quotes WHERE fee_policy_version IS NULL;
SELECT 'paiements sans version' AS check, count(*) = 0 AS ok FROM public.payments WHERE fee_policy_version IS NULL;

-- 4. Répartition par version (informatif)
SELECT 'devis par version' AS check, fee_policy_version, count(*) AS n FROM public.quotes GROUP BY 2 ORDER BY 2;
SELECT 'paiements par version' AS check, fee_policy_version, count(*) AS n FROM public.payments GROUP BY 2 ORDER BY 2;

-- 5. Chaque paiement porte la version de son devis
SELECT 'paiement = version du devis' AS check, count(*) = 0 AS ok
FROM public.payments p
JOIN public.milestones m ON m.id = p.milestone_id
JOIN public.quotes q ON q.id = m.quote_id
WHERE p.fee_policy_version IS DISTINCT FROM q.fee_policy_version;

-- 6. Chaque paiement enregistré respecte les montants de SA version (aucun recalcul rétroactif détecté)
SELECT 'montants conformes à la version' AS check, count(*) = 0 AS ok
FROM public.payments p
CROSS JOIN LATERAL public.lyann_fee_pricing(p.service_amount_cents::bigint, p.fee_policy_version) f
WHERE p.service_amount_cents IS NOT NULL
  AND (p.customer_fee_cents <> f.customer_fee OR p.provider_fee_cents <> f.provider_fee
       OR p.customer_total_cents <> f.customer_total OR p.provider_net_cents <> f.provider_net
       OR p.lyann_revenue_cents <> f.revenue);

-- 7. Mission QA déjà financée (paiement 847e8d6b…) : doit rester en v1_3_3, au centime près
SELECT 'paiement QA financé inchangé' AS check,
       count(*) = 1 AS ok
FROM public.payments p
WHERE p.id = '847e8d6b-cb68-4681-8460-05f7c8e1311c'
  AND p.fee_policy_version = 'v1_3_3'
  AND p.service_amount_cents = 18000 AND p.customer_fee_cents = 540 AND p.customer_total_cents = 18540
  AND p.provider_fee_cents = 540 AND p.provider_net_cents = 17460 AND p.lyann_revenue_cents = 1080;

-- 8. Devis de la mission QA : toujours v1_3_3 (même après activation, révision ou avenant)
SELECT 'devis QA en v1_3_3' AS check, count(*) = 1 AS ok
FROM public.quotes q
WHERE q.id = (SELECT m.quote_id FROM public.milestones m WHERE m.id = '8056a1f8-0a29-4078-b0c7-89aeabf53bd0')
  AND q.fee_policy_version = 'v1_3_3';

-- 9. Garde-fous en place
SELECT 'déclencheurs d''immutabilité' AS check,
       (SELECT count(*) FROM pg_trigger WHERE tgname IN ('trg_quotes_fee_policy_immutable', 'trg_payments_fee_policy_immutable', 'trg_quote_fee_policy_on_insert') AND NOT tgisinternal) = 3 AS ok;
SELECT 'ancienne RPC de paiement fermée aux clients' AS check,
       NOT has_function_privilege('authenticated', 'public.create_milestone_payment_secure(uuid)', 'EXECUTE') AS ok;
