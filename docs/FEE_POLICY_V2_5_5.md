# Politique tarifaire versionnée — nouveau modèle 5 % + 5 % (v2_5_5)

Statut : **préparé en local, rien d'appliqué sur Supabase hébergé, rien d'activé, rien de déployé.** NO-GO public maintenu.

## 1. Décision

| | Demandeur | Lyanneur | LYANN (brut, avant frais Stripe) |
|---|---|---|---|
| v1_3_3 (historique) | 3 % (min. 1,49 € par jalon) | 3 % | 6 % |
| v2_5_5 (nouveaux devis après activation) | 5 % (min. 1,49 € par jalon) | 5 % | 10 % |

Prestation de 180 € : v1 → 5,40 € / 185,40 € / 5,40 € / 174,60 € / 10,80 € ; v2 → **9,00 € / 189,00 € / 9,00 € / 171,00 € / 18,00 €**.
Arrondi : centime le plus proche, moitié vers le haut, en entiers `(centimes × pourcentage + 50) / 100`, jalon par jalon.

## 2. Audit des références au taux (Phase 1)

| Lieu | État avant | État maintenant |
|---|---|---|
| `api/stripe-policy.js` (`calculateMilestonePricing`) | 3 %, minimum 149 en dur | délègue à `fee-policy.js`, reçoit la version du devis |
| `api/server.js` (`create-milestone-intent`) | taux implicite | lit `quote.fee_policy_version`, refuse (409 `FEE_POLICY_UNKNOWN`) une version inconnue, copie la version dans le paiement |
| `api/dispute-settlement.js` | `COMMISSION_PERCENT = 3` | taux de la politique du **paiement** ; refuse une version inconnue |
| SQL `lyann_guard_payment_insert`, `lyann_insert_milestone_payment` | `* 3 + 50`, `GREATEST(…,149)` | `lyann_fee_pricing(montant, version)` ; version du paiement = version du devis, sinon refus |
| SQL `lyann_dispute_settlement_decide` / `record_refund` | 3 % en dur | `lyann_fee_provider_percent(version du paiement)` |
| SQL `create_milestone_payment_secure(uuid)` (ancienne RPC, 3 %, sans minimum) | exécutable | fermée aux clients (déjà bloquée par le garde-fou) |
| `finance-policy-ui.js`, `chat-logic.js` (prévisions, dossier, acceptation) | 3 % / 149 en dur | `fee-policy.js` + `quote.fee_policy_version` ; vue demandeur ≠ vue Lyanneur |
| 11 pages HTML (libellé « Frais de protection LYANN : … ») | « 3 % » codé dans le texte | règle injectée depuis la version (`#coLyannFeeRule`) |
| `admin.html`, `admin-script.js` | « 3 % » | taux lu dans le plan de règlement |
| `api/commission-reconciliation.js`, `scripts/qa/payment-reconciliation.js` | 3 % | politique lue sur la ligne de paiement |
| `legal.html` (CGU, article « Frais LYANN ») | 3 % | **inchangé volontairement** (texte juridique, voir §8) |
| Applications iOS / Android | copie des fichiers racine (`build_mobile.js`) | `fee-policy.js` embarqué automatiquement ; **rebuild + `cap sync` requis avant diffusion** |
| `server.js` racine (`PLATFORM_COMMISSION_RATE` 0,035, route `create-intent` dépréciée, destination charge) | legacy | **non modifié** : exclu des bundles natifs ; à confirmer qu'il n'est plus démarré en production (`package.json` → `start`) |
| `payment-script.js` (maquette 3,0 % + 4,90 €), `api/server_python.py` (3 %), `test_e2e_real_browser.py`, `scripts/finance-staging-e2e.js` (attend 3 % sur 60 €) | maquettes / outils | **non modifiés** ; `finance-staging-e2e.js` doit être ajusté avant tout rejeu après activation |

Représentations du taux repérées : pourcentage (3), centimes (`* 3 + 50`), libellés (« 3 % »), constantes (`COMMISSION_PERCENT`, `PLATFORM_COMMISSION_RATE`), copies de formule SQL. Il n'en reste qu'une source : **`fee-policy.js`** côté code, **`fee_policies`** côté base, comparées par un test.

## 3. Source de vérité et gel par contrat (Phases 1 et 3)

* `fee_policies` : versions immuables (déclencheur) `v1_3_3` (3/3/149) et `v2_5_5` (5/5/149). On ajoute une version, on n'en modifie jamais.
* `fee_policy_settings.active_version` : version donnée aux **nouveaux** devis. Vaut `v1_3_3` après la migration (migration inerte).
* `quotes.fee_policy_version` : fixée à la création par un déclencheur `BEFORE INSERT` (le client ne choisit rien), **immuable** ensuite.
* `payments.fee_policy_version` : copiée du devis à la création du paiement, immuable. Le garde-fou SQL refuse un paiement dont la version ou les centimes ne correspondent pas à ceux du devis.
* Révision d'un devis envoyé, avenant : modifient la même ligne de devis → la version **ne change pas** (un devis présenté à 3 % n'est jamais re-tarifé à 5 % sans nouveau devis).
* Ligne sans version = `v1_3_3`. Version inconnue = refus, jamais de devinette.
* Paiements déjà créés (PaymentIntent, centimes, net transférable, remboursements, litiges) : jamais recalculés ; les prévisions d'interface ne s'appliquent qu'aux jalons non payés, avec la version du devis.
* Mission QA financée (600 €, jalon 1 : `847e8d6b-cb68-4681-8460-05f7c8e1311c`, 18 000 / 540 / 18 540 / 540 / 17 460 / 1 080) : reste `v1_3_3` ; contrôlée par `scripts/qa/sql/fee-policy-check.sql`. Ses jalons 2 (180 €) et 3 (240 €) seront payés à 185,40 € et 247,20 € même après activation (prouvé sur PostgreSQL réel avec une mission équivalente).

## 4. Fichiers préparés (aucun appliqué en hébergé)

| Fichier | Rôle |
|---|---|
| `110_fee_policy_versioning.sql` | tables, colonnes (défaut `v1_3_3`), déclencheurs, fonctions policy-aware, fermeture de l'ancienne RPC. Inerte. Idempotente (rejouable). |
| `110_fee_policy_versioning_rollback.sql` | retour complet ; **refuse** s'il existe un devis/paiement ≠ `v1_3_3` ; restaure les 4 fonctions d'origine. L'ACL de `create_milestone_payment_secure` n'est pas ré-ouverte (état d'origine : aucune ouverture explicite). |
| `110_fee_policy_activate_v2_5_5.sql` | bascule `active_version` vers `v2_5_5` (préconditions : migration présente, politique 5/5/149 présente). N'écrit sur aucun devis ni paiement. |
| `110_fee_policy_activate_v2_5_5_rollback.sql` | remet `v1_3_3` ; les devis déjà créés en `v2_5_5` **gardent** leur tarif (contrat présenté). |
| `scripts/qa/sql/fee-policy-check.sql` | contrôles en lecture seule avant/après chaque étape. |
| `scripts/qa/fee-policy-simulation.js` | simulation de rentabilité (§6). |

## 5. Tests (Phase 5) — tous exécutés en local

* `tests/fee-policy.test.js` : règles pures (180 €, minimum 1,49 €, 0,01 € à 2 000 € × 2 versions, parité serveur/interface/règles de 0,01 € à 1 500 €, jalons multiples, litiges 0/100 et 70/30, registre = graines SQL, pas de taux en dur, rapprochement, aperçu Lyanneur, simulation).
* `tests/fee-policy-v2-journey.test.js` : **PostgreSQL 17 réel + PostgREST + `api/server.js` + doublure Stripe** — parité SQL/serveur sur 400 000 calculs ; avant activation 3 % + 3 % ; activation sans toucher l'existant ; nouvelle prestation 180 € (18 900 centimes = montant du PaymentIntent) ; mission historique de 600 € (jalons 2 et 3 en 3 %) ; devis envoyé avant activation puis révisé = 3 % ; mission neuve de 600 € = 189 + 189 + 252 ; minimum de 1,49 € ; avenant ; immuabilité ; garde-fou SQL ; version inconnue refusée ; litiges 0/100 et 70/30 (décision SQL, exécution du remboursement) pour les deux versions ; double clic, webhooks rejoués ; script de contrôle ; retour arrière d'activation.
* `tests/fee-policy-rollback.test.js` : retour arrière de la migration, serveur actuel compatible **sans** migration (185,40 € pour 180 €), réapplication idempotente.
* `tests/migrations-109-110-local.test.js` : migrations 109 et 110 sur PostgreSQL 17 réel — comportement, idempotence, retours arrière fidèles, ordre, gardes d'ordre sur les empreintes du schéma hébergé, privilèges, RLS, cycle de vie après activation.
* `tests/qa-mission-v1-preservation.test.js` : mission QA de 600 € (180/180/240, jalon 1 financé) intégralement en 3 % + 3 % après activation (paiement inchangé, 185,40 € / 247,20 €, versements 174,60 € / 232,80 €, notifications, plan de remboursement, activation annulée puis rejouée).
* `tests/qa-local-ui-fee-display.test.js` : interface réelle Chromium + WebKit, Demandeur et Lyanneur, devis historique 185,40 € / devis récent 189,00 €.
* `tests/stripe-fee-report.test.js` : suivi des frais Stripe réels en lecture seule.
* Non couverts (nécessitent une autorisation) : paiements Stripe Test réels, transferts, remboursements, litiges Stripe réels sur l'hébergé.

## 6. Rentabilité (Phase 6) — SIMULATION, pas des transactions

`node scripts/qa/fee-policy-simulation.js` (option `--connect-cents <n>` pour un coût Connect par jalon, `--json`). Commission brute LYANN par prestation :

| Prestation | 3 % + 3 % | 5 % + 5 % | Écart |
|---:|---:|---:|---:|
| 10 € | 1,79 € (minimum) | 1,99 € (minimum) | +0,20 € |
| 20 € | 2,09 € (minimum) | 2,49 € (minimum) | +0,40 € |
| 50 € | 3,00 € | 5,00 € | +2,00 € |
| 100 € | 6,00 € | 10,00 € | +4,00 € |
| 180 € | 10,80 € | 18,00 € | +7,20 € |
| 500 € | 30,00 € | 50,00 € | +20,00 € |
| 1 000 € | 60,00 € | 100,00 € | +40,00 € |

Marge après frais Stripe pour 180 € : frais **observés** 6,09 € (carte de test US, sandbox) → 4,71 € en 3 %+3 %, ≈ 11,79 € en 5 %+5 % (taux observé extrapolé). Avec l'hypothèse d'une carte européenne (1,5 % + 0,25 €, **non vérifiée**) : 7,77 € → 14,91 €. Le script détaille les trois hypothèses et chaque montant. Limites : frais Stripe réels du compte non confirmés ; frais Connect (comptes actifs, virements) non inclus par défaut ; un remboursement ne restitue pas les frais Stripe déjà prélevés ; sous ~20 € le minimum de 1,49 € domine et l'écart 5 %/3 % reste faible.

## 7. Adaptations Web / iOS / Android (Phase 4)

* Demandeur : Prestation / Frais de protection LYANN (taux de la version) / Total à payer ; bouton de paiement avec total confirmé par le serveur. Les frais ne sont jamais présentés comme une prime d'assurance (test).
* Lyanneur : Prestation / Commission LYANN / Net prévu après commission ; aperçu en direct dans « Proposer un prix » (taux = `lyann_active_fee_policy()` ; rien n'est affiché si la politique est inconnue).
* Finances : lignes lues dans les paiements enregistrés (jamais recalculées) ; commissions brute / demandeur / Lyanneur distinctes.
* Natif : mêmes fichiers (copiés par `build_mobile.js`, vérifié : `fee-policy.js` présent dans `www/`, `ios/.../public/`, `android/.../public/`). Aucun code natif à modifier. Rebuild + `npx cap sync` nécessaires.

## 8. Plan d'activation sans rupture

> Version détaillée en 10 étapes, avec opérations irréversibles, retour arrière après création de devis V2 et autorisations groupées : **`docs/FEE_ACTIVATION_PLAN.md`** (fait foi). Texte juridique et message utilisateurs : `docs/legal/CGU_FRAIS_5_5_PROJET.md`.

Ordre impératif (chaque étape est réversible indépendamment) :

1. **Migration 110** sur l'hébergé (inerte). Vérifier : `fee-policy-check.sql` tout `true` ; flux existants intacts (le serveur actuel fonctionne avant ET après la migration, prouvé).
2. **Déploiement serveur + Web** (code lisant `fee_policy_version`) puis **builds iOS/Android** (rebuild, `cap sync`, nouvelle version). Tant que la version active reste `v1_3_3`, rien ne change pour personne. Vérifier à nouveau.
3. **Texte juridique** : publier la nouvelle rédaction de l'article « Frais LYANN » des CGU **et** informer les utilisateurs avant l'activation (validation juridique requise ; non modifié ici). Proposition : « Pour les devis acceptés à partir du [date], les frais de protection du Demandeur sont de 5 % du prix du paiement par étape (minimum 1,49 €) et la commission du Lyanneur de 5 % du même prix. Les devis acceptés avant cette date restent soumis à 3 % + 3 %. » (exemples : 100 € → 105,00 € / 95,00 € ; 180 € → 189,00 € / 171,00 €).
4. **Activation** : `110_fee_policy_activate_v2_5_5.sql`, puis `fee-policy-check.sql`. Les devis créés **à partir de cet instant** sont en v2_5_5. Si un ancien serveur restait actif, il ne pourrait pas encaisser un devis 5 % au taux de 3 % : le garde-fou SQL refuse le paiement (testé), il n'y a pas de sous-facturation silencieuse.
5. Surveillance : répartition par version, aucune ligne sans version, paiements conformes à leur version.

Retour arrière : activation → `…_activate_v2_5_5_rollback.sql` (les devis 5 % existants gardent leur tarif) ; migration → `…versioning_rollback.sql` (refus tant qu'une ligne n'est pas en v1_3_3 : on ne perd jamais un contrat 5 %).

Variables de configuration : aucune côté serveur (la version active est en base). Dépendances : migration avant code ; code avant activation.

## 9. Autorisations nécessaires (rien n'a été fait sans elles)

1. Migration 109 (déjà demandée) et **migration 110** sur le Supabase hébergé QA.
2. Redémarrage / déploiement du backend avec le nouveau code.
3. **Activation** de `v2_5_5` sur un environnement hébergé.
4. Tout paiement Stripe Test, libération, transfert, remboursement ou litige de validation.
5. Tout changement des règles de remboursement (aucun n'a été fait).
6. Validation juridique du nouvel article « Frais LYANN » + information des utilisateurs.
7. Push, déploiement, publication Web, builds et diffusion iOS/Android.
