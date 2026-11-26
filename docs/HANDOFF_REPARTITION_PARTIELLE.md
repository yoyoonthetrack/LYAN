# LYANN — Transmission technique : répartition partielle des fonds d'un litige

Document destiné à une nouvelle conversation Cursor. Il ne contient aucun secret, aucun e-mail QA ni mot de passe.
Rédigé au démarrage de la mission « implémentation ciblée de la répartition partielle ». La section 9 est mise à jour au fil de l'avancement.

## 1. Périmètre et règles non négociables

- Seul répertoire de travail produit : `/tmp/lyann-ios-0a4ca2d`, branche `fix/audit-e2e-financial-integrity`.
  L'arbre principal `/Users/mac/Developer/lyann-subscriptions` ne se modifie pas.
- Staging uniquement : Supabase `tdktfbtqceldlaeqjtow`, Vercel `lyann-staging-preview` (`prj_FHIKUKYa8IwpiitigUma4gTtTF6q`), Stripe en mode Test.
- Production interdite : Supabase `gzispjfoywklpqatjyop`, Vercel `lyan` (`prj_avTkY4HCjHZSdd9ZvRj1JPSQSAfM`), `lyann.app`, Keychain `lyann-supabase-direct` / `postgres`. Aucun déploiement public.
- Aucun push ni merge sans autorisation explicite. Verdict global maintenu : NO-GO.
- Ne jamais afficher de secret, d'e-mail QA ni de mot de passe (`/tmp/lyann-qa-a.json`, `.env.staging-v2`).
- Ne pas contourner hCaptcha ni une règle de sécurité. Ne pas inventer de règle métier. Ne jamais forcer un statut en SQL. Aucun nouveau transfert pour réparer des données.
- Toute opération Stripe du nouvel exécuteur reste désactivée par défaut jusqu'à validation explicite.
- Libération standard et remboursement standard restent inchangés.
- Dossiers à ne pas perturber : mission `5e6cab29-9117-4a56-8ced-da10345ad4b2`, dossiers payés `005775ba-7be7-4386-905e-c40526cf9edf` et `79e3a9b2-bbfd-400d-b64d-656633957e4c`, devis Service `4defef01-9a6a-4f2c-acc5-40939237d4d3`, mission AGREED `0860e69d-57fc-4aba-a96f-dcd37593a56c` (demande `c38367df`, jalon `bc96c5f1` : protégé), devis vivants.
- Ne jamais committer : le harnais Swift `ios/App/LyannSmokeUITests/LyannSmokeUITests.swift` (branche locale `qa/ios-smoke-harness-local`), `www/`, `ios/App/App/public`, `android/app/src/main/assets/public`, `.env*`, `artifacts/p45-staging/`.
- Vocabulaire « Lyanneur » conservé, salutation « Bienvenue sur LYANN », pas de `max-width: 6.6rem`, calcul de frais 20 + 1,49 = 21,49.
- Rapports en français.

## 2. Décisions validées (V1 de la répartition)

1. Les frais client de 1,49 € sont conservés sur une répartition intermédiaire. Ils sont remboursés en totalité à 0/100 (sous réserve de conformité contractuelle).
2. Commission LYANN sur la part brute attribuée au Lyanneur, au taux de la politique tarifaire du paiement (3 % pour v1_3_3, 5 % pour v2_5_5 : voir docs/FEE_POLICY_V2_5_5.md).
3. Un administrateur autorisé peut décider ET exécuter, avec confirmation explicite, justification obligatoire, contrôle des droits et journal d'audit.
4. 0/100 réutilise le mécanisme de remboursement intégral existant (même clé d'idempotence Stripe, même réservation `pending_re_<paymentId>`, même synchronisation webhook et déclencheur SQL).
5. Pourcentages entiers 0 à 100, pas de curseur : choix rapides plus saisie libre.
6. Exclusivement la fiche de litige existante du back-office (`sec-disputes`). Aucun nouveau module, aucune nouvelle page, aucune refonte.
7. 100/0 passe par l'action existante « Libérer Lyanneur » (`resolve_provider`), sans exécuteur.

## 3. Calcul retenu

`S` = montant du service, `p` = part du Lyanneur en pourcentage entier, arrondi « half up » au centime.

- brut Lyanneur = `halfUp(S × p / 100)`
- commission = `halfUp(brut × 3 / 100)`
- versement = brut − commission
- remboursement = `S − brut`, plus les frais client uniquement si `p = 0`
- conservé LYANN = frais client (si `p > 0`) + commission
- invariant : remboursé + versé + conservé = total payé par le client

Exemple S = 20,00 €, frais 1,49 €, total 21,49 € (centimes) :

| Répartition | Versé | Remboursé | Conservé | Total |
|---|---|---|---|---|
| 100/0 | 1940 | 0 | 209 | 2149 |
| 70/30 | 1358 | 600 | 191 | 2149 |
| 50/50 | 970 | 1000 | 179 | 2149 |
| 30/70 | 582 | 1400 | 167 | 2149 |
| 0/100 | 0 | 2149 | 0 | 2149 |

## 4. État du dépôt

- Branche `fix/audit-e2e-financial-integrity`, HEAD au démarrage de la mission : `ac60646`. Rien n'est poussé.
- Staging déployé à `ac60646`.
- Commits de la phase précédente : `aa1fb44` (plan de remboursement en lecture seule + complément après remboursement partiel), `d60d025` (liste des remboursements Stripe dans le webhook `charge.refunded`), `ac60646` (dossier « Annulé »).
- Arbre propre, hors `artifacts/p45-staging/` (non suivi, à ne jamais committer).
- La branche UI `ui/native-layout-and-messaging` n'est pas déployée et ne s'intègre pas automatiquement à la branche financière.

## 5. État des migrations (Staging)

Appliquées : 100 (verrouillage écritures directes missions/litiges), 101 (inscrite sous le nom `request_completion_after_final_release`), 102, 103, 104. 99 est inscrite en historique seulement.
À traiter séparément (hors mission) : lignes d'historique des migrations 94 à 96, répétition et autorisation de la 97.
Migration 105 (`105_dispute_settlement_staging.sql` + rollback) : à écrire dans cette mission. À répéter dans un bloc `DO` annulé, puis à appliquer sur Staging uniquement avec l'autorisation explicite de Yoann.

## 6. Mécanismes existants à connaître

- Remboursement : réservation `payments.stripe_refund_id = 'pending_re_<paymentId>'`. Déclencheur `trg_lyann_payment_refund_sync` (102/103) : le jalon passe à CANCELLED seulement sur remboursement total confirmé, sans preuve de transfert, sans litige ouvert, jalon non RELEASED.
- Fonctions : `lyann_refund_sync_verdict`, `lyann_sync_refunded_milestone`, `lyann_refund_reconciliation` (réservation périmée après 15 min), `lyann_repair_transferred_milestone`.
- Routes admin : `GET /v1/admin/ops/finance-reconciliation` (simulation) et `POST …/run` ; bureau d'annulations sous `/v1/admin/ops/cancellations`.
- `POST /v1/payments/refund-untransferred` reste `EXECUTION_DISABLED`. Variable `LYANN_CUSTOMER_FEE_REFUND` : `refund`, `retain` ou absente (total strict ; absente sur le déploiement).
- Libération standard (`api/server.js`, fonction de libération et route `/v1/milestones/release-payment`) : transfert toujours égal à `provider_net_cents`, clé `transferIdempotencyKey(milestone.id)`, refus si remboursement ou litige Stripe (`fundedChargeTransferDecision`). Ne pas modifier.
- Litiges : `api/admin-ops-desk.js`, route `POST /v1/admin/ops/disputes/:id/decide` (actions `keep_frozen`, `under_review`, `resolve_client`, `resolve_provider`, `resolve_partial`, aucune ne touche Stripe). Interface : `admin-script.js`, rendu `sec-disputes` et `window.adminDecideDispute`.
- Notifications : `notifyDealParty` (`api/server.js`), textes dans `api/deal-notification-copy.js`. Unicité par (utilisateur, type, entité) : un type par événement.
- Enregistrement de routes : `registerCancellationDesk(app, {...})` à `api/server.js` vers la ligne 2145.
- Complétion de demande : migration 101 (`lyann_request_money_settled`). Le déclencheur `trg_request_completed_on_release` échoue (22000) si un jalon RELEASED porte un paiement PARTIALLY_REFUNDED : la migration 105 prévoit une exception limitée à un litige réglé.
- Grand livre `payments` : `amount_refunded_cents`, `service_refunded_cents`, `customer_fee_refunded_cents`, `provider_fee_reversed_cents`, `provider_net_reversed_cents`, `refund_lock`, `reversal_lock`. Aides : `persistedRefundLedger`, `recoverableProviderNetCents`, `postTransferConsistency` (`api/stripe-policy.js`).

## 7. Preuves des tests déjà obtenues

- Remboursements réels (Stripe Test) : paiements `baeb8e05`, `1a51c80b`, `cd8c0fc0` réconciliés ; `76184b32` et `6429df43` synchronisés par le vrai webhook ; tous REFUNDED / CANCELLED avec montants exacts.
- Test Stripe Test isolé de la répartition : 18/18 PASS. Remboursement partiel puis transfert avec `source_transaction` possible ; conservation exacte des montants ; frais Stripe (93 centimes) jamais remboursés ; risque de second transfert sur petites parts à couvrir par la liste des transferts avant création.
- Parcours deux utilisateurs iOS + Android validés ; back-office rejeu 23/23 ; smoke 6/6.
- Suite complète (`node --test tests/*.test.js`, environ 20 min) : 1265 tests, 89 échecs préexistants et sans lien (fixtures post-transfert manquantes, tests UI). Lancer des suites ciblées.
- Tests ajoutés à la phase précédente : `tests/refund-plan.test.js` (18), `tests/dossier-cancelled-label.test.js`.

## 8. Procédures et outils

- Construction `www` : `cd /tmp/lyann-ios-0a4ca2d && unset GIT_DIR GIT_WORK_TREE && set -a && . ./.env.staging-v2 && set +a && unset STRIPE_SECRET_KEY SUPABASE_SERVICE_ROLE_KEY STRIPE_WEBHOOK_SECRET && export LYANN_RUNTIME=staging LYANN_SUPABASE_LOCK=tdktfbtqceldlaeqjtow LYANN_STAGING_PUBLIC_ORIGIN=https://staging.lyann.app && node build_mobile.js`, puis `npx cap sync ios|android`.
- Déploiement Staging : `unset VERCEL_PROJECT_ID VERCEL_ORG_ID VERCEL_PROJECT_NAME VERCEL_ENV GIT_DIR GIT_WORK_TREE && LYANN_AUTHORIZE_STAGING_DEPLOY=1 sh scripts/deploy-staging.sh` (6 à 7 min, déploie l'ARBRE DE TRAVAIL : committer d'abord, ne pas changer de branche). Retour arrière : `npx vercel rollback --local-config vercel.staging.json --project prj_FHIKUKYa8IwpiitigUma4gTtTF6q --scope team_Q2iI3QsUHFqSNkD3pjjg5d58`.
- Supabase MCP (`plugin-supabase-supabase`, projet Staging uniquement) : `execute_sql`, `apply_migration` (sans BEGIN/COMMIT). Preuves annulées : bloc `DO` terminé par `RAISE EXCEPTION 'RESULT%', … USING ERRCODE='ZZ001'`.
- macOS : pas de `timeout` (utiliser `perl -e 'alarm N; exec @ARGV'`). Les tâches `&` meurent à la fin de l'appel Shell (utiliser `block_until_ms: 0`).
- Outillage de test : `/tmp/qa-lib.cjs`, `/tmp/audit-refund-real.cjs`, `/tmp/split-stripe-test.cjs`, scripts Android WebView (`/tmp/wv.cjs`, etc.), simulateur iOS `9281CEB1-E36D-4654-91E0-3AA741F8AD10`.

## 9. Avancement de la mission

Ordre imposé : calculs, protections et tests d'abord ; ensuite seulement migration 105 et interface minimale.

| Étape | État |
|---|---|
| Document de transmission | fait (ce document, commit `ffec103`) |
| Module de calcul, protections, exécuteur reprenable (indicateur fermé par défaut) | fait : `api/dispute-settlement.js`, `tests/dispute-settlement.test.js` (45 tests), doublures dans `tests/helpers/dispute-settlement-fakes.js` |
| Migration 105 + rollback + répétition annulée | fait : `105_dispute_settlement_staging.sql`, `105_dispute_settlement_rollback.sql`, `docs/MIGRATION_105_REHEARSAL.md`. APPLIQUÉE à Staging le 2026-11-20 (version `20261120135113`) après autorisation explicite |
| Routes (aperçu, décision, exécution, liste à reprendre), audit, notifications | fait : enregistrées depuis `api/server.js`, `tests/dispute-settlement-routes.test.js` |
| Interface minimale dans la fiche de litige existante | fait : `admin-script.js` (`adminSettleDispute`, `adminExecuteSettlement`) |
| Réconciliation après interruption | fait : `GET /v1/admin/ops/dispute-settlements/pending`, clé `dispute_settlements` dans la simulation `finance-reconciliation`, reprise par la route d'exécution |
| Non-régression paiements / remboursements | suites ciblées : seuls 3 échecs, identiques sur le commit `ac60646` (tests de contenu UI sans lien) |
| Application de la migration | fait (Staging uniquement) |
| Déploiement Staging, indicateur d'exécution fermé | fait : commit `c2b5cb1` déployé le 2026-11-20, `LYANN_DISPUTE_SETTLEMENT_EXECUTION` absent des variables Vercel Staging |
| Essai bout en bout Stripe Test via l'exécuteur | à faire après validation explicite de Yoann |

Pour ouvrir l'exécution sur Staging : appliquer la migration 105, déployer, puis définir `LYANN_DISPUTE_SETTLEMENT_EXECUTION=1` sur le projet Vercel de Staging (clé Stripe de test uniquement). Tant que l'indicateur est absent, la décision s'enregistre et l'exécution répond `EXECUTION_DISABLED` sans aucun appel Stripe.

## 10. État après déploiement (2026-11-20)

- Code déployé sur Staging : `c2b5cb1` (le serveur annonce ce commit ; `admin-script.js` servi est identique au fichier du commit).
- Contrôles HTTP en administrateur : aperçus 70/50/30/0/100 exacts, refus de pourcentage invalide, de confirmation absente, de justification vide, de 100 (libération standard) et de seconde décision ; exécution refusée `EXECUTION_DISABLED` sans appel Stripe.
- Deux décisions enregistrées pour la suite (statut `PLANNED`, paiements toujours `DISPUTED`, aucun identifiant de remboursement ni de transfert) : litige `2c29fcc3` (70/30 : remboursement 9,00 €, versement 20,37 €, conservé 2,12 €) et litige `c80622bd` (0/100 : remboursement 31,49 €).
- Pour le test Stripe Test réel : (1) validation explicite de Yoann ; (2) définir `LYANN_DISPUTE_SETTLEMENT_EXECUTION=1` sur le projet Staging et redéployer ; (3) exécuter d'abord 0/100 (`c80622bd`), puis 70/30 (`2c29fcc3`) depuis la fiche de litige ; (4) vérifier dans Stripe Test un remboursement et, pour 70/30, un transfert `source_transaction` de 20,37 € ; (5) refermer l'indicateur.

## 11. Test Stripe Test réel, Staging, 2026-11-20 (migration 106 appliquée)

Indicateur `LYANN_DISPUTE_SETTLEMENT_EXECUTION=1` ouvert temporairement sur le projet Staging (`lyann-staging-preview`), puis supprimé et redéployé (vérifié : aperçu `EXECUTION_DISABLED`, exécution 409 `stripe_called:false`).

- 0/100, litige `c80622bd` : remboursement `re_3UdctULqYzmscXLu2LvtDVcA` de 3149 (charge 3149, `refunded:true`), aucun transfert ; paiement `REFUNDED`, jalon et mission `CANCELLED`, annonce `PAUSED` (conservée, `auto_close_at` vide), litige `DONE`.
- 70/30, litige `2c29fcc3` : remboursement `re_3UdecOLqYzmscXLu2Y6YddNR` de 900 puis transfert `tr_3UdecOLqYzmscXLu2ZhJA1HW` de 2037 (`source_transaction` = charge) ; paiement `PARTIALLY_REFUNDED` / `TRANSFERRED`, jalon `RELEASED`, mission et annonce `COMPLETED`, litige `DONE`.
- Double appel simultané sur le 70/30 : un seul exécute, l'autre reçoit 409 `SETTLEMENT_IN_PROGRESS`. Rejeu des deux : `idempotent:true`, aucune opération Stripe supplémentaire (1 remboursement, au plus 1 transfert par charge).
- Webhooks `charge.refunded` traités, aucune notification de remboursement en doublon, aucun constat de remboursement externe. Bail d'exécution libéré, aucun règlement à reprendre.
- Non rejouée en réel : la reprise après interruption (couverte par les tests unitaires).
