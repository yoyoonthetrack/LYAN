# Revue des écarts : `fix/audit-e2e-financial-integrity` ↔ `origin/main` (2026-11-20)

Lecture seule : rien n'a été fusionné, poussé ni déployé. Recommandation : **ne pas fusionner la branche en bloc.**

## 1. Chiffres

| Mesure | Valeur |
| --- | --- |
| Commits devant `origin/main` | 463 (période du 2026-10-09 au 2026-11-20) |
| Commits de `origin/main` absents de la branche | 0 (la branche contient tout `origin/main` ; fusion « fast-forward » possible, mais non souhaitable) |
| Fichiers modifiés | 902 (+289 635 / −18 021 lignes) |
| Fusions internes de branches | plusieurs (centre d'administration, modération, helpdesk, carte Bokantaj, cartes enregistrées, stabilisation d'architecture) : la branche est un empilement de plusieurs chantiers |
| Migrations ajoutées | 62 fichiers d'application (n° 46 à 106) et leurs retours arrière |
| Secrets dans le diff | aucun (balayage `sk_live_`, `whsec_`, `rk_live_`, JWT, `sb_secret_` : seulement des valeurs factices dans des tests) |

Répartition des fichiers : tests 238 · racine (interface, scripts navigateur, HTML) 231 · scripts 97 · docs 93 · artefacts 90 · assets 67 · `api` 46 · vendor 12 · iOS 12 · config 7 · Android 4 · CI 4.

## 2. Catégories

### 2.1 Financier (risque le plus élevé)

- `api/stripe-policy.js` (+2 811 lignes), `api/server.js` (+4 721 lignes, tous domaines confondus).
- Chaîne de remboursement et de versement : `api/post-transfer-*.js` (11 fichiers), `api/pre-transfer-refund-grant.js`, `api/refund-plan.js`, `api/refund-reconciliation.js`.
- Répartition partielle : `api/dispute-settlement.js`, extraits de `api/server.js` (routes, webhook `charge.refunded`), `admin-script.js`, migrations 105/106.
- Cartes enregistrées et abonnements : `api/saved-cards.js`, `api/store-routes.js`, `api/store-verification.js`.
- Migrations financières : 53, 55, 68–69 (comptes Connect par mode), 87–89, 99, 100, 101–106.
- Tests : `dispute-settlement*`, `stripe-*`, `refund-*`, `post-transfer-*`, `payment-*`.

### 2.2 Sécurité

- Migrations 56, 57, 66, 67 (RLS publiques), 70–74 (modération, médias privés), 90–97 (lecture des annonces, privilèges, RPC internes, conversations, privilèges par défaut), 100 (écritures directes missions/litiges).
- `api/runtime-isolation.js` (identité d'exécution Staging/Production), modération (`api/content-moderation*.js`, `api/moderation-worker.js`), suppression de compte (`api/account-deletion.js`), contrôles d'accès administrateur (`api/admin-*.js`).

### 2.3 Interface

- `chat-logic.js` (+8 678), `script.js` (+5 781), `admin-script.js` (+3 138), `api-client.js`, `explorer-ui.js`, `quote-payment-eligibility.js`, `messaging-*.js`, `mission-*.js`, nouvelles surfaces (carte Bokantaj, besoins, mises en avant éditoriales, onboarding), 21 pages HTML.
- **Changement visible à l'accueil** : `vercel.json` redirige `/` et `/index.html` vers `discover.html`, ajoute `/bienvenue`, `/discover`, l'en-tête de `apple-app-site-association`, `maxDuration: 60` pour `api/index.js`.

### 2.4 Migrations

62 fichiers, dont une partie est historique (Staging uniquement). Production n'a que 11 migrations enregistrées (septembre – 17 octobre 2026). Voir `docs/PRODUCTION_READINESS.md` pour l'écart migration par migration.

### 2.5 Hors périmètre produit (à ne pas livrer avec les correctifs financiers)

- 90 fichiers `artifacts/` suivis par git (captures, planches) et 93 documents de travail ;
- 97 scripts, dont 38 liés à Staging ; 4 workflows CI ; applications iOS/Android (12 + 4 fichiers) ;
- `package.json` / `package-lock.json` modifiés (dépendances), `config/*` (Staging).

## 3. Risques d'une fusion en bloc

1. **Relecture impossible** : 902 fichiers, 463 commits, plusieurs chantiers indépendants.
2. **Code avant schéma** : le code de la branche suppose les migrations 90–106 ; Production n'en a aucune. Déployer le code d'abord casse des fonctions appelées par l'application ; appliquer les migrations d'abord sans le code est plus sûr, mais pas sans ordre ni répétition.
3. **Verrou de répartition** : le code refuse déjà toute exécution Live ; fusionner n'ouvre aucun mouvement d'argent, mais ouvre les routes d'administration si la migration 105 est appliquée (voir `docs/LIVE_EXECUTION_HARDENING.md`).
4. **Accueil et routes** : la redirection de `/` change l'expérience de tous les visiteurs.

## 4. Découpage recommandé (propositions, rien d'exécuté)

| Lot | Contenu | Ordre | Pré-requis |
| --- | --- | --- | --- |
| A | Sécurité base : migrations 90–96, puis 97, puis 97b (si autorisée) | 1 | sauvegarde Production, répétition annulée, vérification des privilèges (`docs/MIGRATION_97_AUDIT.md`) |
| B | Intégrité financière : migrations 99–104, `stripe-policy.js`, remboursements, webhooks | 2 | lot A ; tests financiers verts ; Stripe Test de bout en bout |
| C | Répartition partielle : migrations 105/106, `dispute-settlement.js`, routes, interface admin | 3 | lot B ; exécution **fermée** en Production (état actuel du code) |
| D | Corrections d'affichage de cette itération (libellés, notation, sélecteur) | indépendant | tests ciblés |
| E | Autres chantiers (carte, modération, helpdesk, éditorial, onboarding, mobile) | séparés, un par PR | relecture propre à chaque chantier |
| F | Hygiène : `artifacts/`, documents de travail, scripts Staging | hors PR produit | à exclure ou archiver |

Méthode : une branche par lot créée depuis `origin/main`, avec cherry-pick des commits concernés ou diff ciblé par chemins ; chaque lot porte ses tests. Un lot n'est livré que si la suite de tests qui le concerne est verte (hors les 39 fichiers déjà en échec sur la base `ac60646`, voir rapport) et si le lot précédent est en place.

## 5. Ce qui n'a pas été vérifié

- Aucune relecture ligne à ligne des 902 fichiers : l'analyse est par chemins, métriques et fichiers sensibles.
- Aucun test d'intégration Live ; Production consultée en lecture seule uniquement.
