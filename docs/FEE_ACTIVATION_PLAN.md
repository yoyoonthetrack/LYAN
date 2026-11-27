# Plan d'activation 5 % + 5 % — 10 étapes, irréversibilités, retour arrière

Statut : **préparé, rien n'est appliqué sur un projet hébergé.** Chaque étape marquée « AUTORISATION » attend un accord explicite.
Complète `docs/FEE_POLICY_V2_5_5.md` (modèle, tests, rentabilité) et `docs/legal/CGU_FRAIS_5_5_PROJET.md` (CGU, message).

## 0. État relevé en lecture seule sur le projet QA hébergé (`bmbmdnytctdxktwjmmqn`)

| Élément | Constat |
| --- | --- |
| Tables / colonnes de la 110 (`fee_policies`, `fee_policy_settings`, `*.fee_policy_version`, `lyann_fee_pricing`) | **absentes** : 110 non appliquée |
| Migration 108 (`admin_withdraw_request`) | **appliquée** (fonction présente, empreinte de `enforce_request_moderation` = celle de la 108) |
| `lyann_notify_on_message` | identique (empreinte `6cfc49d6…` pour `pg_get_functiondef`) au schéma d'origine : 109 applicable |
| `lyann_guard_payment_insert`, `lyann_insert_milestone_payment`, `lyann_dispute_settlement_decide`, `lyann_dispute_settlement_record_refund` | identiques au schéma d'origine (empreintes relevées, codées dans les gardes d'ordre de la 110) |
| `create_milestone_payment_secure(uuid)` | fermée aux clients (`authenticated` n'a pas EXECUTE) |
| Données | 1 devis, 3 jalons (180 € FUNDED, 180 € PENDING, 240 € PENDING), 1 paiement `SUCCEEDED / PENDING_VALIDATION`, aucun transfert |
| Paiement QA `847e8d6b…` | 18 000 / 540 / 18 540 / 540 / 17 460 / 1 080 centimes : exactement v1_3_3 |
| `list_migrations` | vide (aucun historique : la base a été chargée d'un bloc) |

Les migrations 109 et 110 contiennent chacune une **garde d'ordre** : elles refusent (sans rien changer) si une fonction qu'elles remplacent
n'est plus dans l'état relevé ci-dessus, et sont idempotentes. Éprouvé sur PostgreSQL 17 réel (`tests/migrations-109-110-local.test.js`).

## 1. Les 10 étapes

| # | Étape | Qui / autorisation | Vérification de sortie | Réversible ? |
| --- | --- | --- | --- | --- |
| 1 | **Sauvegardes et prérequis** : sauvegarde du projet (Supabase), export des définitions des 7 fonctions concernées, relecture des empreintes (section 0), aucun paiement `PENDING`, aucun webhook en attente, version du serveur actuellement déployé relevée | AUTORISATION (lecture hébergée) | empreintes identiques à la section 0 ; compte des lignes inchangé | oui (lecture seule) |
| 2 | **Migration 109** (`109_payment_secured_notice_skip.sql`) : le message de chat « paiement sécurisé » ne crée plus de `NEW_MESSAGE` en doublon de `MISSION_PAYMENT_SECURED` | AUTORISATION (migration hébergée) | un message humain notifie toujours ; un message `payment_secured_notice` ne notifie pas ; aucune notification supprimée | oui : `109_…_rollback.sql` (corps d'origine restauré, historique intact) |
| 3 | **Migration 110 inactive** (`110_fee_policy_versioning.sql`) : politiques immuables, version figée par devis et par paiement, garde-fous SQL ; version active **v1_3_3** | AUTORISATION (migration hébergée) | `scripts/qa/sql/fee-policy-check.sql` : tout `true` ; version active `v1_3_3` ; paiement QA inchangé ; devis QA en `v1_3_3` | oui tant qu'aucune ligne n'est hors `v1_3_3` : `110_…_rollback.sql` (refuse sinon) |
| 4 | **Déployer le code compatible V1/V2** (serveur `api/`, Web). Les anciens chemins financiers sont neutralisés (`server.js` racine, mock Python, routes 503/410) | AUTORISATION (déploiement) | `tests/` verts ; le calcul de contrôle (`fee-policy.js`, sans paiement) donne 185,40 € pour 180 € en V1 | oui (redéploiement de l'ancien code ; compatible avec la 110 inerte, prouvé) |
| 5 | **Tester les anciennes missions** sans créer de paiement : lecture de la mission QA (180/180/240, jalon 1 financé), `fee-policy-check.sql`, tests locaux `tests/qa-mission-v1-preservation.test.js`. Un paiement de jalon 2 en Stripe Test (185,40 €) n'est fait qu'avec autorisation distincte | lecture libre ; paiement : AUTORISATION | jalons 2 et 3 : 185,40 € et 247,20 € ; versements 174,60 € / 232,80 € | oui (lecture) |
| 6 | **Valider puis publier les CGU et informer les utilisateurs** (article « Frais LYANN », message). Date d'effet = date d'activation | validation juridique + AUTORISATION (publication) | `git apply docs/legal/legal-fees-5-5.patch`, relecture, déploiement Web | **non au sens juridique** : un texte publié et un message envoyé ne se « dépublient » pas sans conséquence |
| 7 | **Reconstruire les applications** (`build:mobile` avec le verrou Rebuild, `cap sync`), contrôle SHA et empreinte (`verify-native-bundle.js`), puis soumission aux stores | AUTORISATION (distribution) | bundle identique iOS/Android/Web ; 28/28 contrôles d'isolation | oui avant distribution ; une application distribuée reste chez les utilisateurs |
| 8 | **Activer v2_5_5 pour les nouveaux devis** (`110_fee_policy_activate_v2_5_5.sql`) | AUTORISATION (activation hébergée) | `lyann_active_fee_policy() = 'v2_5_5'` ; aucune ligne existante modifiée | l'activation oui (`…_activate_v2_5_5_rollback.sql`) ; **les devis créés entre-temps restent en v2_5_5** |
| 9 | **Contrôles post-activation** : `fee-policy-check.sql`, un devis neuf (189,00 € pour 180 €), mission QA inchangée, notifications aux bons montants, `stripe-fee-report.js` sur les premiers paiements | lecture libre ; paiement Stripe Test : AUTORISATION | tout `true` ; aucun paiement croisé de version | oui (lecture) |
| 10 | **Surveillance et procédure de retour** (section 3) | exploitation | répartition par version, aucune ligne sans version, montants conformes à leur version, frais Stripe réels | — |

Ordre impératif : migration avant code ; code et applications avant activation ; CGU publiées et utilisateurs informés avant (ou le jour de) l'activation.

## 2. Opérations irréversibles et conséquences

| Opération | Pourquoi irréversible | Conséquence |
| --- | --- | --- |
| Création du premier devis en v2_5_5 | la politique d'un devis est figée à jamais (trigger d'immuabilité) | on ne peut plus rétablir un « 3 % partout » : le retour arrière d'activation ne change que les devis futurs |
| Retour arrière de la migration 110 après création de données v2_5_5 | **refusé volontairement** (garde SQL) | les contrats 5 % et leurs paiements ne sont jamais perdus ni réécrits ; il faut d'abord les terminer ou les migrer par une décision métier |
| Paiement Stripe encaissé en 5 % | l'argent est encaissé avec ce total | un remboursement rend le total (frais compris) mais **Stripe ne restitue pas ses propres frais** |
| Publication des CGU / message aux utilisateurs | acte juridique et de communication | corriger = nouvelle publication, avec préavis |
| Distribution iOS / Android | les binaires restent sur les appareils | l'application s'affiche selon la politique **du devis** (jamais codée en dur) : une ancienne application lit toujours la bonne version tant que le serveur renvoie `fee_policy_version` ; une application antérieure à la version versionnée afficherait 3 % sur un devis 5 % : d'où le blocage serveur du paiement (le montant débité est celui que le serveur confirme) |
| Transfert Stripe créé | un transfert n'est inversé que par une opération distincte et autorisée | `TRANSFER_EXISTS_NEEDS_REVERSAL` dans le plan de remboursement |

## 3. Retour arrière et surveillance

**Avant tout devis v2_5_5** : activation → `110_fee_policy_activate_v2_5_5_rollback.sql` ; migration → `110_fee_policy_versioning_rollback.sql` ; 109 → `109_…_rollback.sql`. Ordre inverse de l'application.

**Après qu'un devis v2_5_5 existe** :
1. `110_fee_policy_activate_v2_5_5_rollback.sql` : les nouveaux devis repassent en v1_3_3 ; les devis v2_5_5 existants **gardent** leur tarif (testé) ; les politiques historiques restent en base.
2. Ne **pas** lancer le retour arrière de la migration 110 (il refuse, à raison).
3. Informer les utilisateurs et rectifier les CGU si nécessaire.
4. Les paiements en cours en v2_5_5 se terminent normalement ; les remboursements suivent les valeurs enregistrées du paiement.

**Surveillance** (lecture seule) :
- `scripts/qa/sql/fee-policy-check.sql` après chaque étape (paiements sans version, croisement de versions, montants non conformes, paiement QA inchangé) ;
- `scripts/qa/stripe-fee-report.js` : frais Stripe réels, commission brute et marge nette par politique et par origine de carte (sans migration) ;
- notifications : aucun `NEW_MESSAGE` en doublon sur les nouveaux paiements ;
- alertes à surveiller : `FEE_POLICY_UNKNOWN`, refus du garde-fou SQL (signe d'un ancien serveur actif), `TRANSFER_EXISTS_NEEDS_REVERSAL`.

## 4. Autorisations à demander (groupées)

1. Lecture hébergée de l'étape 1 et sauvegarde.
2. Migrations 109 puis 110 sur le Supabase hébergé QA (étapes 2 et 3).
3. Déploiement / redémarrage du backend avec le nouveau code (étape 4).
4. Paiements Stripe Test (jalon 2 de la mission QA en V1, premier devis V2) (étapes 5 et 9).
5. Validation juridique, publication des CGU, envoi du message (étape 6).
6. Distribution des builds iOS et Android (étape 7).
7. Activation de v2_5_5 (étape 8).
8. Push, merge et déploiement du code (toutes étapes concernées).

## 5. Points d'attention hors périmètre financier

- **Carillon** : `sounds/lyann-notif.mp3` (Android, iOS) et `ios/App/App/lyann-notif.caf` sont embarqués par défaut ; le test existant rappelle que l'embarquement natif est « conditionné à une décision de licence » : à confirmer avant distribution (`LYANN_BUNDLE_NOTIFICATION_SOUND=0` le retire).
- **Anciens scripts** : plusieurs scripts historiques citent encore l'hôte de l'ancienne Production (`gzispjfoywklpqatjyop`) ; ils ne sont pas appelés par le serveur déployé et n'ont pas été modifiés.
- **Build natif par défaut** : sans verrou explicite, `build_mobile.js` produit une application pointée sur la Production historique (valeur par défaut du client). Un paquet QA doit être construit avec le verrou Rebuild (`LYANN_SUPABASE_LOCK`, `LYANN_E2E_WRITE_PROJECT_REF`, `LYANN_E2E_ALLOW_WRITES=1`, URL et clé « anon », `LYANN_E2E_BASE_URL=http://127.0.0.1:8787`, `LYANN_NATIVE_BACKEND_ORIGIN=<IP du Mac>`) ; le garde du build accepte désormais ce verrou (réseau local seulement) et `verify-native-bundle.js` doit afficher 28/28.
