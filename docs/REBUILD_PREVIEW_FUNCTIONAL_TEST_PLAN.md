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

## Résultats V2 (Preview `1b3491e`, sans session, navigateur Cursor)

Méthode : chaque page est chargée dans un cadre de même origine, avec un collecteur d'erreurs injecté avant ses scripts
(une première passe sans collecteur valide a été écartée : ses tableaux d'erreurs vides ne prouvaient rien).
Le collecteur refuse tout appel `/v1/*` autre que GET (aucune écriture n'a été émise).

| Page | Résultat | Remarque |
| --- | --- | --- |
| `/` | PASS | redirige vers `/discover` |
| `/discover`, `/how-it-works`, `/about`, `/pricing`, `/results`, `/professional`, `/legal`, `/confidentialite`, `/confirm-signup`, `/auth-callback` | PASS | 0 erreur JS, 0 rejet, 0 ressource 4xx/5xx, 0 lien cassé |
| `/bienvenue` | PASS avec remarque | 3 événements `error` d'images `<img src="">` (lignes 1918, 2026, 2727 de `bienvenue.html`), dans des fenêtres masquées |
| `/feed` | PASS avec remarque | appel anonyme `rpc/lyann_advance_request_lifecycle` → 401 (api-client.js:3248), erreur avalée |
| `/payment-portal`, `/business-admin` | BLOCKED BY DESIGN | verrou affiché (« Publication indisponible ici… ») ; non contourné |
| `/admin` (anonyme) | PASS avec remarque | écran de connexion seul visible ; 8 appels admin partent avant la connexion et reçoivent 401 (voulu côté serveur) |
| `/admin-login` | PASS | formulaire e-mail et mot de passe seulement : aucun compte à mot de passe n'existe, l'OWNER passe par `/admin` (Google) |

Hôtes tiers observés (non prévus au plan) : `api.dicebear.com`, `browser.sentry-cdn.com`, `cdn.jsdelivr.net`, `vercel.live`,
polices Google ; `images.unsplash.com` est référencé par `bienvenue.html` (images paresseuses, non chargées hors écran).
Les ressources Supabase ne visent que `bmbmdnytctdxktwjmmqn`.

Non testés : C5 (compte Google non autorisé) et C6 (inscription par e-mail) restent NON TESTÉS. Les sections admin et les lectures
OWNER restent HUMAN REQUIRED jusqu'à l'exécution de `scripts/browser-owner-check.js` puis de
`scripts/browser-admin-sections-check.js` dans le navigateur du propriétaire.

## Comptes QA : méthode proposée (rien n'est créé)

- Le crochet `hook_before_user_created_owner_only` n'accepte que `provider = google` et l'adresse propriétaire.
  Tout autre événement renvoie 403. Un compte QA par e-mail, même créé par l'API d'administration, passe par ce crochet et serait refusé.
  Le désactiver ou le contourner (insertion directe dans `auth.users`) est interdit. Il faut donc une décision explicite.
- Identification : adresse `qa.<n>@<domaine QA>` et `app_metadata.lyann_qa = true`.
- Suppression (ordre) : conversations liées (`conversations` n'a pas de clé vers `profiles`), objets Storage du compte (sans clé étrangère),
  puis `auth.admin.deleteUser` : `profiles` et ses enfants partent en cascade.
  Bloquants possibles (RESTRICT) : `payments`, `disputes`, `post_transfer_*`, `professional_documents`, `admin_members`, `lyann_agents.linked_profile_id`.
  Les paiements étant bloqués par conception, un compte QA n'en génère aucun ; une vérification SQL de zéro ligne doit précéder la suppression.
- Mot de passe : aléatoire, dans le Trousseau, jamais affiché.
