# Preview Vercel de la nouvelle Production (rebuild)

Cible : une URL de test indépendante de lyann.app, branchée sur Supabase `bmbmdnytctdxktwjmmqn` avec `LYANN_RUNTIME=rebuild`.
NO-GO public maintenu. Rien ci-dessous n'a été exécuté : ni projet Vercel, ni déploiement, ni réglage Auth.

## État au 2026-11-22

- Projet Vercel `lyann-rebuild-preview` créé (équipe `yoyo-d85d`, `prj_vXOq254hfyPOmBhbikTtXzxMqDvd`) : aucun dépôt Git, aucun domaine, aucun cron, protection Vercel active. Lien local `.vercel/project.json` écrit à la main (pas de `vercel link`, qui pourrait connecter un dépôt Git).
- Variables Preview posées (7, publiques) : `LYANN_RUNTIME`, `SUPABASE_URL`, `LYANN_SUPABASE_URL`, `LYANN_E2E_WRITE_PROJECT_REF`, `LYANN_SUPABASE_LOCK`, `SUPABASE_ANON_KEY`, `LYANN_SUPABASE_ANON_KEY`.
- Manque : `SUPABASE_SERVICE_ROLE_KEY` (clé dédiée `preview_server`) : `zsh scripts/set-preview-server-key.sh` après `security add-generic-password -a "$USER" -s lyann-supabase-secret-preview-server -w`.
- Garde de cible et dry-run : validés. Aucun déploiement lancé.
- Google OAuth : ajouter l'URL EXACTE du déploiement (pas de joker) à la liste de redirection Auth, une fois l'URL connue. Chaque déploiement CLI a une nouvelle URL : il faudra ajouter la nouvelle à chaque redéploiement (et retirer l'ancienne).

## Ce que contient le dépôt (prêt, testé, local)

| Élément | Rôle |
| --- | --- |
| `vercel.rebuild-preview.json` | Config du projet `lyann-rebuild-preview` : routage `/v1/*` → `api/index.js`, aucun cron, aucune association Apple, aucun domaine. |
| `config/rebuild-preview-package.json` | Règles du paquet exporté d'UN commit (`git archive`). |
| `scripts/build-rebuild-package.js` | Exporte et vérifie le paquet (`--commit`, `--out`). Ne déploie rien. |
| `scripts/build-rebuild-preview.js` | Build Vercel : environnement, SHA, empreintes, carte, isolation serveur, verrou rebuild de chaque page. |
| `scripts/lib/rebuild-preview-integrity.js` | Contrôles d'environnement et de pages (aucune valeur imprimée). |
| `scripts/rebuild-preview-gate.js` + `config/vercel-rebuild-preview.json` | Garde de cible : seul `lyann-rebuild-preview` passe. `projectId` est vide : tout est refusé tant qu'il n'est pas renseigné. |
| `scripts/deploy-rebuild-preview.sh` | Déploiement Preview uniquement, refusé sans `LYANN_AUTHORIZE_REBUILD_PREVIEW=1`. Jamais `--prod`, alias, domaine ni variable Vercel. |
| `admin.html` / `admin-script.js` | Bouton « Se connecter avec Google » de la console. |

## Identité administrateur

- Le serveur décide : `/v1/admin/*` → `verifyAdminRequest` → `admin_members` ACTIVE (+ `admin_roles`), jamais `profiles.role`.
- Google ne donne aucun droit. Au retour, `runAdminAuthCheck` appelle `/v1/admin/me` ; un compte absent de `admin_members` reçoit 403 et la session est fermée.
- Tests : `tests/rebuild-preview.test.js` (client sans lecture de `profiles`, serveur sans lecture de `profiles.role`).

## Variables d'environnement du projet Vercel (scope Preview uniquement)

À saisir dans le tableau de bord Vercel, jamais dans Git ni dans un script.

| Variable | Valeur | Nature |
| --- | --- | --- |
| `LYANN_RUNTIME` | `rebuild` | texte |
| `SUPABASE_URL` et `LYANN_SUPABASE_URL` | `https://bmbmdnytctdxktwjmmqn.supabase.co` | public |
| `LYANN_E2E_WRITE_PROJECT_REF` et `LYANN_SUPABASE_LOCK` | `bmbmdnytctdxktwjmmqn` | public |
| `SUPABASE_ANON_KEY` et `LYANN_SUPABASE_ANON_KEY` | clé publiable `sb_publishable_…` de la nouvelle Production | public |
| `SUPABASE_SERVICE_ROLE_KEY` | clé `sb_secret_…` DÉDIÉE (nom conseillé `preview-server`), créée par vous | SECRET, « Sensitive » |

Fournies par le script au déploiement : `LYANN_VERCEL_CLI_DEPLOY=1`, `VERCEL_PROJECT_NAME`, `LYANN_RELEASE_SHA`.

À NE PAS définir : `STRIPE_*` (le build refuse toute variable Stripe, sauf l'essai Stripe Test explicite `LYANN_REBUILD_STRIPE_TEST=enabled` décrit dans `docs/INTEGRATION_EXECUTION_PLAN.md`), `PUSH_*`, `*_CRON_SECRET`, `MODERATION_WORKER_SECRET`, `OPENAI_API_KEY`, `LYANN_AI_API_KEY`, `LYANN_REBUILD_PUBLIC_ORIGIN` (l'URL de Preview change à chaque déploiement). Ne pas réutiliser `support_bootstrap`.

## Étapes restantes (chacune demande votre accord distinct)

1. Créer la clé serveur dédiée `preview-server` dans Supabase (Settings → API Keys). Ne pas la copier ici.
2. Créer le projet Vercel `lyann-rebuild-preview` (équipe `yoyo-d85d`), sans dépôt Git connecté, sans domaine ; Preview uniquement. Reporter son identifiant dans `config/vercel-rebuild-preview.json` (`projectId`), puis commit local.
3. Saisir les variables du tableau ci-dessus (scope Preview).
4. Ajouter à la liste de redirection Auth : `https://lyann-rebuild-preview-*-yoyo-d85d.vercel.app/**` (Authentication → URL Configuration). Réglage Auth : accord distinct. Sans cela, la connexion Google revient vers le Site URL local `127.0.0.1:53682`.
5. Lier le dossier : `npx vercel link --project lyann-rebuild-preview --scope yoyo-d85d` (crée `.vercel/project.json`, ignoré par Git).
6. À sec : `LYANN_AUTHORIZE_REBUILD_PREVIEW=1 LYANN_REBUILD_PREVIEW_DRY_RUN=1 sh scripts/deploy-rebuild-preview.sh` (construit le paquet, affiche la commande).
7. Déploiement : `LYANN_AUTHORIZE_REBUILD_PREVIEW=1 sh scripts/deploy-rebuild-preview.sh`.
8. Contrôle d'identité : `/v1/runtime/identity` doit renvoyer `kind=rebuild`, `isolation=REBUILD_ISOLATED`, `supabase_ref=bmbmdnytctdxktwjmmqn`, `commit=<SHA>`. La Preview est protégée par Vercel (401 sans session Vercel).
9. Exécuter le plan de test ci-dessous.

## Plan de test

Compte : OWNER (Google). Inscriptions fermées, Stripe absent. Les refus ci-dessous sont ATTENDUS et ne se contournent pas.

| Domaine | Test | Résultat attendu |
| --- | --- | --- |
| Identité | `/v1/runtime/identity` | rebuild, isolation OK, commit du paquet |
| Connexion | Google depuis la page membre, puis depuis `admin` | session ouverte ; aucune création de compte (hook : 1 seule adresse) |
| Refus | Autre compte Google | refusé par le crochet, aucune ligne dans `auth.users` |
| Administration | `/v1/admin/me` | `is_owner=true`, rôle OWNER, indépendant de `profiles.role` |
| Administration | Sections de la console (lecture) | chargent sans erreur 5xx ; sections sans donnée = vides |
| Navigation | Pages publiques et membre | pas d'erreur console bloquante ; aucune requête vers lyann.app, Staging ni l'ancienne Production |
| Annonces | Lecture publique des listes | liste vide ou conforme à la base ; création bloquée si la page applique le verrou Staging-only |
| Messagerie | Ouverture de l'écran | vide sans erreur ; envoi à deux comptes impossible tant qu'il n'y a qu'un compte |
| Finances | Pages et routes financières | 403 `REBUILD_PAYMENTS_DISABLED` ; webhooks 403 ; routes legacy 410 `LEGACY_ENDPOINT_DISABLED` |
| Auth fermée | `--phase locked` après les tests | 4 PASS |

## Obstacles réellement bloquants

1. Liste de redirection Auth : sans l'URL de Preview, Google ne peut pas revenir (étape 4).
2. Clé serveur dédiée : la fonction ne démarre pas sans `SUPABASE_SERVICE_ROLE_KEY` valable (étape 1).
3. Projet Vercel inexistant : la garde refuse tout (étape 2).

Non bloquants mais limitants :

- Un seul compte connectable (OWNER) : pas de test de messagerie à deux, ni de flux annonce-réponse-mission. Il faudrait des comptes QA (création par l'API admin, accord distinct) ou accepter un périmètre réduit.
- Aucun cron en Preview : modération et notifications différées ne tournent pas.
- Les achats, abonnements et routes métier restent bloqués côté client en rebuild (verrou schema V2) : c'est voulu.
- Une Preview protégée par Vercel nécessite d'être connecté au compte Vercel pour l'ouvrir.

## Amorçage unique du projet (premier déploiement classé Production par Vercel)

Constat du 2026-11-22 : `vercel deploy --environment preview` est refusé sur un projet sans déploiement (« le premier déploiement est assigné à Production »). Aucun déploiement n'a été créé.

Solution retenue, minimale : UN déploiement d'amorçage INERTE, cible Production, sur `lyann-rebuild-preview` uniquement.

- Contenu : `bootstrap/rebuild-preview/` = `index.html` (une phrase) + `vercel.json` (en-têtes `noindex`, `no-store`). Ni fonction, ni build, ni script, ni cron, ni référence Supabase, Stripe ou lyann.app. Aucune variable n'est transmise au déploiement.
- Pourquoi pas l'application : le projet n'a AUCUNE variable en scope Production, et le serveur rebuild reste refusé sur la Production Vercel (`REBUILD_ON_VERCEL_PRODUCTION`). Cette garde n'est pas assouplie.
- Contrôles automatiques avant (`scripts/rebuild-bootstrap-preflight.js`, lecture seule) : projet = celui déclaré, équipe attendue, aucun dépôt Git, aucun cron, protection Vercel active, aucun domaine hors `lyann-rebuild-preview.vercel.app`, 0 déploiement, toutes les variables en scope Preview UNIQUEMENT, aucune Stripe, paquet = 2 fichiers inertes.
- Script : `scripts/deploy-rebuild-bootstrap.sh` (seul usage de `--prod` du dépôt ; refus sans `LYANN_AUTHORIZE_REBUILD_BOOTSTRAP=1` ; arbre propre exigé ; paquet extrait du commit ; à sec : `LYANN_REBUILD_BOOTSTRAP_DRY_RUN=1`).
- Après : le projet a 1 déploiement, les suivants passent par `scripts/deploy-rebuild-preview.sh` (`--environment preview`).

### Résultat de l'amorçage (2026-11-22)

- Déploiement `dpl_HswaffGPUMAUtLhUCxDbXavjBsbX` (cible production, READY, commit `d9e9d73`) ; seul déploiement du projet.
- `https://lyann-rebuild-preview.vercel.app` (domaine par défaut de la Production) répond 200 SANS session : la protection `all_except_custom_domains` ne couvre pas ce domaine Production. Contenu : une phrase inerte, aucune donnée, aucune fonction. L'URL unique du déploiement répond 302 vers l'authentification Vercel.
- Les déploiements Preview de l'application (URL unique, 302/401 sans session) restent protégés. L'application ne tourne jamais sur la Production Vercel (`REBUILD_ON_VERCEL_PRODUCTION`).
- NE PAS utiliser `vercel curl` pour tester : il crée un secret « Protection Bypass for Automation » sur le projet (révoqué ici). Tester avec `curl`, qui doit recevoir 302/401 sans session.

### Premier déploiement Preview de l'application (2026-11-22)

- Déploiement `dpl_7UPj2nFevssrjrdrYMiEK2HVSeXJ`, environnement preview (cible nulle), READY, commit `1b3491e`, empreinte du paquet `e0b7a0cb…`.
- URL unique : `https://lyann-rebuild-preview-jqdjj0rdh-yoyo-d85d.vercel.app` : 302 vers l'authentification Vercel sans session (y compris `/v1/*`).
- `/v1/runtime/identity` (avec session Vercel, navigateur) : `kind=rebuild`, `isolation=REBUILD_ISOLATED`, `supabase_ref=bmbmdnytctdxktwjmmqn`, `vercel_env=preview`, `production=false`, commit identique.
- Routes bloquées : paiements 403 `REBUILD_PAYMENTS_DISABLED` ; routes historiques (`/v1/members`, `/v1/auth/login`, `/v1/payments/create-intent`) 410 ; routes admin sans jeton 401 `ADMIN_AUTH_REQUIRED`.
- Auth à ajouter pour la connexion Google : `https://lyann-rebuild-preview-jqdjj0rdh-yoyo-d85d.vercel.app/` (membre, `redirectTo = origine + '/'`) et `https://lyann-rebuild-preview-jqdjj0rdh-yoyo-d85d.vercel.app/admin` (console, `redirectTo = origine + chemin`). Chaque redéploiement crée une nouvelle URL.

### Déploiement des corrections (2026-11-22)

- Commit `381214d1d83a555c182511fea40c08811f39f75b`, paquet de 408 fichiers, empreinte `6ca506f564667ed2e84bbab2b248417a4800bc3b6801db54f36c7d703fa9451d`.
- URL : `https://lyann-rebuild-preview-5d8zz4gt2-yoyo-d85d.vercel.app` (READY, Preview, protection Vercel, 302 sans session, aucun contournement créé).
- `/v1/runtime/identity` : `kind=rebuild`, `REBUILD_ISOLATED`, `supabase_ref=bmbmdnytctdxktwjmmqn`, `vercel_env=preview`, `commit` = SHA ci-dessus.
- Constats : `/bienvenue` sans image vide ni erreur ; `/feed` sans RPC anonyme ; `/admin` anonyme n'émet que `/v1/runtime/identity` (état UNAUTHENTICATED, connexion affichée, aucune donnée chargée) ; `/admin-login` expose le bouton Google.
- Reste à constater par vous : connexion OWNER (Google depuis `/admin` puis depuis `/admin-login`) avec `scripts/browser-admin-after-login-check.js`. Pré-requis : ajouter cette URL aux redirections Supabase Auth.

### Déploiement du correctif audit (2026-11-22)

- Commit `9a3b599c9f78cdaef3d682cb81542d223adef08c`, 409 fichiers, empreinte `924fcbd24b7c56c8c95c6240051fa4b27ae24c647d66739d8b7f6ba31bc10d0c`.
- URL : `https://lyann-rebuild-preview-450toalso-yoyo-d85d.vercel.app` (READY, Preview, protection Vercel, 302 sans session, aucun contournement).
- Identité serveur : `rebuild`, `REBUILD_ISOLATED`, `bmbmdnytctdxktwjmmqn`, `preview`, commit ci-dessus.
- Fichiers servis : `api-client.js` et `admin-script.js` ne contiennent plus d'insertion dans `audit_logs` ; `POST /v1/admin/session/start` sans jeton : 401 `ADMIN_AUTH_REQUIRED`.
- Reste : redirections Auth pour cette URL, connexion OWNER, `scripts/browser-admin-after-login-check.js`, puis lecture SQL : une seule ligne `ADMIN_SESSION_START` dans `admin_audit_events`.
- Constat à traiter à part : le `POST /v1/admin/kill-switch/global` n'écrit aucune ligne d'audit côté serveur (journal console seulement).

### Correctif audit : CLOS (2026-11-22)

Constaté en conditions réelles sur `lyann-rebuild-preview-450toalso-yoyo-d85d.vercel.app` (commit `9a3b599`) :
- `browser-admin-after-login-check.js` : 8 contrôles sur 8, aucun 401/403/5xx.
- `admin_audit_events` (lecture seule) : 1 ligne au total, 1 `ADMIN_SESSION_START`, `actor_type=ADMIN`, `actor_name=OWNER`, `metadata.role=OWNER`, acteur = cible, acteur présent dans `admin_members` (rôle OWNER, ACTIVE), identifiant de ligne déterministe, user-agent présent, 0 doublon dans la fenêtre de 10 minutes.
- `audit_logs` : 0 ligne (plus aucune insertion navigateur).
- Reste hors périmètre : `POST /v1/admin/kill-switch/global` n'écrit pas de ligne d'audit côté serveur.
