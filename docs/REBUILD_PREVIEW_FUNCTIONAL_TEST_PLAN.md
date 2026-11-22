# Plan de tests fonctionnels – Preview rebuild

Cible : la Preview de `lyann-rebuild-preview` sur Supabase `bmbmdnytctdxktwjmmqn` (`LYANN_RUNTIME=rebuild`). NO-GO public maintenu.
Méthode : `lyann-functional-testing` (preuve d'exécution obligatoire ; jamais « fonctionne » sur un simple câblage).
Statuts : RUNTIME VERIFIED · STATICALLY WIRED · NOT RUNTIME VERIFIED · BROKEN · HUMAN REQUIRED · ENVIRONMENT REQUIRED · BLOCKED (volontaire).
Non testé = NOT TESTED. Aucun test affaibli ni simulé.

## Règles

- Ne contourne aucune protection : les refus de la colonne « Attendu » sont des résultats VALIDES, pas des échecs.
- Aucune écriture tant qu'elle n'est pas listée ci-dessous et autorisée. Inscriptions fermées, crochet OWNER inchangé, aucun Stripe.
- Compte unique : OWNER (Google). Tout ce qui demande un second compte est ENVIRONMENT REQUIRED jusqu'à décision sur des comptes QA.
- Les vérifications côté navigateur se font dans la console de votre Chrome, sans export de jeton.
- À chaque test, relever : erreurs JS (`pageerror`, `console.error`), requêtes 4xx/5xx, destination rendue.

## Acquis (RUNTIME VERIFIED)

| Réf. | Contrôle | Preuve |
| --- | --- | --- |
| A1 | Identité runtime : kind=rebuild, REBUILD_ISOLATED, ref, commit | `/v1/runtime/identity` |
| A2 | Préview protégée sans session | 302 vers l'authentification Vercel |
| A3 | OWNER reconnu par le serveur (`admin_members`) | `/v1/admin/me` 200, `is_owner` vrai (vérification navigateur) |
| A4 | Paiements bloqués | 403 `REBUILD_PAYMENTS_DISABLED` ×2 |
| A5 | Routes historiques bloquées | 410 `LEGACY_ENDPOINT_DISABLED` |
| A6 | Routes admin refusées sans jeton / faux jeton | 401 |

## Phase 1 – Lecture admin (sans écriture)

Relancer `scripts/browser-owner-check.js` (version corrigée : `/v1/admin/ops` reçoit `?resource=`). Attendu : 200 partout sauf :
- `/v1/admin/ops/finance-reconciliation` : peut répondre 200 (lecture, `dry_run`) ou une erreur serveur si Stripe est absent : à consigner, ne pas « corriger » en activant Stripe.
- Les paiements : 403.

## Phase 2 – Navigation et rendu (OWNER connecté ou non)

Pages servies : `index`, `bienvenue`, `how-it-works`, `about`, `pricing`, `discover`, `feed`, `results`, `professional`, `business-admin`, `payment-portal`, `legal`, `confidentialite`, `confirm-signup`, `auth-callback`, `admin`, `admin-login`.

Pour chacune : ouverture, destination rendue, aucune erreur JS critique, aucune requête vers un autre hôte que la Preview et `bmbmdnytctdxktwjmmqn.supabase.co`, menus et modales de premier niveau. Attendu particulier :
- `payment-portal`, `pricing` (achat, abonnement) : refus ou verrou visible, jamais de paiement.
- `discover` : liste d'annonces vide ou conforme à la base (`/v1/explorer/requests` 200, 0 élément aujourd'hui).

## Phase 3 – Connexion et session

| Réf. | Test | Attendu |
| --- | --- | --- |
| C1 | Connexion Google membre depuis `/` | session ouverte, retour sur `/` |
| C2 | Connexion Google console depuis `/admin` | console ouverte |
| C3 | Rechargement après connexion | session conservée |
| C4 | Déconnexion console puis retour `/admin` | écran de connexion |
| C5 | Autre compte Google | refusé par le crochet, aucune ligne dans `auth.users` |
| C6 | Inscription par email | refusée (inscriptions fermées) |

C5 et C6 sont à faire par vous (compte distinct) : HUMAN REQUIRED ; ne pas ouvrir les inscriptions pour les tester.

## Phase 4 – Console admin (lecture d'abord)

Sections : vue d'ensemble, utilisateurs, demandes, services, missions, messagerie encadrée, devis, finances, litiges, avis, modération, lyanneurs, Bokantaj, agents, taxonomie, flags, territoires, notifications, helpdesk, équipe, RBAC, audit, santé.
Pour chaque section : s'ouvre, aucune erreur 5xx, une section vide s'affiche vide (jamais « 0 » inventé), une erreur de lecture n'est pas présentée comme vide.
Attendu en rebuild : les actions financières (remboursement, transfert, plafond) refusées ou verrouillées ; aucune exécution Stripe.

## Phase 5 – Parcours métier (état actuel : un seul compte)

| Réf. | Parcours | Statut visé |
| --- | --- | --- |
| P1 | Profil OWNER : lecture et modification de son propre profil | à tester (écriture sur son compte seulement, accord préalable) |
| P2 | Explorer → recherche → résultats | lecture seule, base vide aujourd'hui |
| P3 | Publier un besoin (« Besoin d'un coup de main ») | à valider : écriture ; BLOCKED si la page applique le verrou de schéma V2 réservé à Staging |
| P4 | Messagerie : ouverture, liste vide | lecture |
| P5 | Messagerie : envoi, persistance après rechargement | ENVIRONMENT REQUIRED (deux comptes) |
| P6 | Demande → proposition → acceptation → jalons | ENVIRONMENT REQUIRED (deux comptes) ; paiements BLOCKED |
| P7 | Bokantaj | BLOCKED en rebuild (réservé à Staging), à confirmer par le message de la page |
| P8 | Abonnement, achat | BLOCKED (paiement) |

## Obstacles connus (non à contourner)

- Second compte : sans comptes QA, P5 et P6 ne sont pas testables. Décision à prendre : créer des comptes QA par l'API admin (accord distinct, données de test étiquetées) ou accepter ce périmètre.
- Aucun cron en Preview : modération différée et notifications ne tournent pas.
- Chaque redéploiement change l'URL : ajouter la nouvelle URL à Supabase Auth.

## Rapport attendu

TOTAL DES INTERACTIONS · COMPORTEMENTS UNIQUES · RUNTIME VERIFIED · STATICALLY WIRED · NOT RUNTIME VERIFIED · BROKEN · HUMAN REQUIRED · ENVIRONMENT REQUIRED · BLOCKED, avec pour chaque BROKEN : requête, statut, cause racine.
