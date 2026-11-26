# LYANN V1 — Checklist de lancement (état au 2026-11-20)

Légende : ✅ fait · ⏳ en cours / partiel · ⬜ à faire · 🔒 décision humaine requise. Rien ici n'autorise la Production : **NO-GO** maintenu.

## A. Décisions (🔒)

- ✅ Répartition partielle incluse dans la V1.
- 🔒 Autorisation de répétition annulée de la migration 97, puis de 97b, sur Staging.
- 🔒 Choix du découpage de la branche (`docs/BRANCH_DIFF_REVIEW.md`).
- 🔒 Date et fenêtre d'application des migrations Production ; sauvegarde validée.
- 🔒 Levée du verrou d'exécution Live de la répartition : changement de code dédié (`docs/LIVE_EXECUTION_HARDENING.md` §4). **Pas avant** que tout le reste soit vert.

## B. Stripe Connect et Stripe Live

- ⬜ Compte Stripe en mode Live activé (vérification de l'entreprise terminée).
- ⬜ Clés Live (`sk_live_`, `pk_live_`) uniquement dans le projet Production ; jamais dans Staging.
- ⬜ Point d'accès webhook Live créé, avec les 12 événements listés dans `docs/PRODUCTION_READINESS.md` §4 ; secret posé.
- ⬜ Paramètres Connect Live : type de comptes, pays, capacités `card_payments` et `transfers`, textes d'onboarding.
- ⬜ Au moins un compte Connect Live **complet** côté Lyanneur (onboarding hébergé : virements et paiements activés) pour les essais.
- ⏳ Compte Connect Test A (parcours à rôles inversés) : 13 exigences en attente chez Stripe, onboarding hébergé à faire par un humain.
- ⬜ Règles de frais confirmées : commission au taux de la politique du paiement (3 % historique, 5 % nouveaux devis après activation : docs/FEE_POLICY_V2_5_5.md), frais client non remboursés en répartition (0/100 : tout remboursé).
- ⬜ Première opération Live minimale (montant très faible) uniquement après levée du verrou, avec plafond bas et armement daté.

## C. Tests financiers

- ✅ Calcul de répartition (arrondi moitié supérieure, 0/100, 70/30), exécuteur, idempotence, bail, reprise : 71 tests (`dispute-settlement*.test.js`, verrou Live compris).
- ✅ Stripe Test réel sur Staging : 0/100 et 70/30, double appel, rejeu.
- ✅ Republication d'annonce après annulation (un autre Lyanneur).
- ⏳ Parcours à rôles inversés (Connect Test A requis).
- ⬜ Suite complète sur la branche propre découpée : les 39 fichiers déjà en échec sur `ac60646` (artefacts d'environnement, assertions d'interface périmées, navigateurs Playwright, un fichier qui ne rend pas la main) doivent être triés, corrigés ou écartés explicitement.
- ⬜ Répétition de bout en bout **sur une copie de Production** (migrations 90–106 puis scénario de paiement test) avant application réelle.
- ⬜ Rapprochement Stripe ↔ base après chaque essai (`api/refund-reconciliation.js`).

## D. Migrations

- ⬜ Sauvegarde Production (`scripts/backup-production-database.js`) et contrôle de restauration.
- ⬜ Relevé objet par objet des migrations 46–89 du dépôt absentes de l'historique Production.
- ⬜ Ordre : 90 → 96, 98 → 106, puis 97, puis 97b si autorisée. Un fichier à la fois ; répétition annulée ; vérification des privilèges ; empreintes de données (7 paiements, 7 missions, 13 annonces, 66 profils au 2026-11-20).
- ⬜ Combler les lignes d'historique manquantes sur Staging (94 à 96).
- ⬜ Schéma **avant** code : ne déployer le code qu'une fois les migrations vérifiées.
- ⬜ Plan de retour arrière testé pour chaque migration (fichiers `*_rollback.sql` ; 105 refuse s'il existe un règlement).

## E. Sécurité

- ⬜ **95** appliquée en Production : fonctions internes non appelables par un visiteur (critique).
- ⬜ 90, 91, 94, 96, 99, 100 appliquées et vérifiées (lecture visiteur, écritures directes, politiques).
- ⬜ 97 en dernier, puis 97b : 24 fonctions de métier fermées aux visiteurs ; `is_current_user_admin` et `has_admin_permission` conservées (politiques publiques).
- ⬜ Parcours visiteur après chaque migration : accueil, explorateur, profils publics, Bokantaj.
- ✅ Exécuteur de répartition : droits `disputes.manage` / `finance.refund`, indicateur fermé par défaut, Stripe Test uniquement, refus Production (route + exécuteur), verrou de code Live.
- ⬜ Conseillers Supabase : vue `public_profiles` SECURITY DEFINER, fonctions sans `search_path`, protection des mots de passe compromis.
- ⬜ Liste blanche des administrateurs autorisés à exécuter en Live (préparée, inactive).

## F. Code et déploiement

- ⬜ Branches par lot (A à F de `docs/BRANCH_DIFF_REVIEW.md`), relue(s), poussée(s) sur autorisation.
- ⬜ Exclure `artifacts/`, documents de travail et scripts Staging de la livraison produit.
- ⬜ `vercel.json` : valider la redirection de `/` vers `discover.html` et `maxDuration` avant Production.
- ⬜ Variables Production posées (noms dans `docs/PRODUCTION_READINESS.md` §4) ; `LYANN_DISPUTE_SETTLEMENT_*` absentes.
- ✅ Corrections d'affichage : « Mission annulée (et remboursée) » au lieu de « Devis accepté », pas d'invitation à noter une mission entièrement annulée, sélecteur de dossiers paginé avec filtre « Annulées ».
- ⬜ Vérification visuelle sur Staging des corrections d'affichage (non déployées à ce jour).

## G. Exploitation

- ⬜ Surveillance des webhooks Stripe, du file de règlements en attente (`GET /v1/admin/ops/dispute-settlements/pending`) et des litiges en revue.
- ⬜ Procédure d'incident : fermer l'exécution (retirer l'indicateur, redéployer), passer un règlement en revue manuelle, rapprocher avec Stripe.
- ⬜ Gabarits de messages d'équipe et de support pour litiges et remboursements.
