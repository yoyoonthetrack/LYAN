# Nouvelle Production : authentification, compte support et OWNER

État du 22 novembre 2026. Projet `bmbmdnytctdxktwjmmqn`. **Verdict de lancement : NO-GO.** Aucun compte créé, aucun OWNER attribué, aucun réglage Auth modifié, aucune écriture dans le projet pendant cet audit (lectures seules).

Légende des étapes : **A** automatisable par moi, **M** manuel (console externe ou tableau de bord), **R** exige ton autorisation distincte avant que j'agisse.

## 1. Constats de l'audit

### Réglages Auth du nouveau projet (point public `/auth/v1/settings`)

| Réglage | Nouvelle | Ancienne Production | Conséquence |
|---|---|---|---|
| Fournisseur e-mail | actif | actif | rien à faire |
| Google | **inactif** | actif | à activer avant la connexion du propriétaire |
| Apple | **inactif** | actif | plus tard, avant l'ouverture au public |
| Inscriptions | **ouvertes** | ouvertes | à fermer après l'attribution d'OWNER |
| Confirmation d'adresse | exigée | exigée | identique |

Non lisibles par mes outils, donc **à relever dans le tableau de bord de l'ancienne Production** (lecture seule) puis à reproduire : URL du site, liste de redirections, SMTP, modèles d'e-mail, longueur minimale du mot de passe. Aucun outil MCP n'expose ces réglages ; l'API de gestion demande un jeton que tu m'as demandé de ne pas utiliser.

### Ce que le code attend

- E-mail et mot de passe : confirmation vers `/confirm-signup.html`, récupération vers `/index.html?action=reset_password`, natif vers `app.lyann.dom://confirm-signup`. Mot de passe d'au moins 8 caractères imposé par le client.
- Google : web `origine + '/'`, natif `app.lyann.dom://google-auth`, avec `prompt=select_account`.
- Apple : web `https://lyann.app/auth/callback` (ou l'origine courante), natif par `signInWithIdToken` avec l'identifiant de bundle `app.lyann.mobile`.
- Supabase compare une redirection exactement, requête comprise : la liste doit contenir des jokers `/**`.
- Le serveur n'utilise le compte support que par RPC (`lyann_support_user_id`) : il n'a jamais à se connecter.

### Confusion possible avec l'ancienne Production : bloquante

La nouvelle Production n'est citée **nulle part** dans le code livré ; l'ancienne et Staging le sont partout.

| Endroit | Effet sur la nouvelle Production |
|---|---|
| `api-client.js`, `lyann-runtime-config.js` | clé et URL de l'ancienne Production codées en dur ; utilisées sur `lyann.app` et dans les builds natifs sans verrou |
| `api/runtime-isolation.js`, `api/server.js` | une Preview n'accepte que Staging ; la Production n'accepte que l'ancienne. Une autre référence est refusée (`STAGING_POINTS_AT_PRODUCTION`, `PRODUCTION_SUPABASE_UNEXPECTED`) |
| `api-client.js` (5 endroits), `script.js` (11), autres | fonctions du nouveau schéma (badges de formule, droits, compétences, passerelle média) activées **seulement si le verrou vaut Staging**. Sur la nouvelle référence, le client prendrait les chemins de l'ancien schéma, et la passerelle média appellerait `https://lyann.app` |
| `shared-html-build.js`, `api/stripe-policy.js`, `api/*-grant.js` | paquet de recette, politique Stripe et jetons liés à Staging et à l'ancienne Production |

Ce comportement est voulu (isolation), mais il signifie qu'**aucune Preview ni Production ne peut tourner sur la nouvelle référence sans modification du code** (point P0 plus bas). Les applications natives restent branchées sur l'ancienne Production : elles ne sont pas touchées.

### Compte support

Le mécanisme existe (`production-recreate-admin-accounts.sql`). Défauts trouvés en répétition et corrigés :

1. L'identité e-mail était créée avec `WHEN OTHERS THEN NULL` : un échec passait inaperçu. Elle est maintenant exigée.
2. `on_auth_user_created` crée déjà le profil, donc le `ON CONFLICT` ne posait jamais `is_verified`. Corrigé.
3. La bio était mise en attente par la modération du profil (texte déplacé vers `bio_pending`) et peut être refusée si l'admission publique est fermée. Retirée du seed ; à renseigner par le circuit de modération.
4. `pgcrypto` vit dans le schéma `extensions` : le `search_path` est fixé dans le bloc.

Prérequis vérifiés sur le projet réel : `postgres` écrit dans `auth.users` et `auth.identities`, lit `auth.instances`, `pgcrypto` est présent, l'admission publique est ouverte.

### OWNER : qui peut l'obtenir

Il existe **deux notions d'OWNER** : `admin_members` (RBAC réel, lu par `has_admin_permission` et par le serveur) et `profiles.role` (héritage, lu par `admin_update_profile_role` et `protect_profile_sensitive_columns`). L'attribution ne pose que la première ; ne jamais poser la seconde, elle ouvrirait une deuxième voie.

Preuves, sur le projet réel (structure) et en local avec les vrais rôles `authenticated` et `anon` (tentatives) :

- 0 politique d'écriture sur `admin_members`, `admin_roles`, `admin_permissions`, `admin_role_permissions` ; RLS partout ;
- 0 fonction et 0 déclencheur qui écrivent dans ces tables ; le seul chemin d'écriture est `service_role`, et l'API d'équipe refuse `OWNER` et `SUPER_ADMIN` ;
- 16 tentatives d'un membre ordinaire (s'ajouter, promouvoir, rétrograder l'OWNER, créer rôle ou permission, passer son profil à OWNER, appeler `admin_update_profile_role`, supprimer puis recréer son profil avec le rôle OWNER) et 3 d'un anonyme : toutes refusées, état final inchangé, 0 permission pour le membre ;
- une faille introduite volontairement (politique d'insertion ouverte) est détectée par les deux contrôles : le test ne passe pas à vide.

Deux écarts à connaître, sans gravité : l'ancienne table `admin_users` a une politique qui se cite elle-même (toute écriture lève `42P17`, fermé par défaut, hérité de Staging) ; `anon` et `authenticated` gardent des droits DML sur les tables d'administration, que seule la RLS neutralise (même état que Staging). Durcissement possible plus tard : révoquer ces droits, au prix d'une différence avec Staging.

Durcissement de l'attribution (`production-grant-owner.sql`) : le compte doit être né de Google (`provider = google`), adresse confirmée, sans mot de passe, sans autre identité. Sans cela, quelqu'un qui aurait enregistré l'adresse du propriétaire par e-mail et mot de passe avant lui garderait un accès après l'attribution. Neuf refus et un succès sont rejoués en local.

## 2. Plan d'exécution

### Étape 0. Décisions (toi)

1. Adresse Gmail du propriétaire (passée à l'exécution, jamais écrite dans un fichier).
2. Fournisseur SMTP : à relever sur l'ancienne Production, ou à choisir.
3. Nouveau client Google OAuth dédié à la nouvelle Production (recommandé : secrets et rotation isolés) ou ajout d'une URI au client existant.
4. Connexion du propriétaire : **sans Preview** (recommandé, ci-dessous) ou après la Preview.
5. Apple : avant l'ouverture au public seulement (n'est pas nécessaire au propriétaire).

### Étape 1. Google (M)

Console Google Cloud : créer un client OAuth « application Web », URI de redirection autorisée `https://bmbmdnytctdxktwjmmqn.supabase.co/auth/v1/callback`. Enregistrer le secret dans le Trousseau (`lyann-google-oauth-secret-v2`) ; l'identifiant de client n'est pas secret.

### Étape 2. Tableau de bord du nouveau projet (M)

Réglages de la phase `prepare` de `config/new-production-auth.settings.json` : Google activé avec le nouveau client ; Site URL et redirections sur `http://localhost:3000` (aucune adresse `lyann.app`) ; confirmation d'adresse exigée ; mot de passe d'au moins 8 caractères ; SMTP personnalisé ; modèles copiés de l'ancienne Production ; Apple laissé inactif. Je te guide pas à pas si tu veux. Alternative **R** : si tu crées un jeton d'accès dédié à ce seul usage, j'applique le fichier par l'API après un diff en lecture seule.

### Étape 3. Contrôle (A)

`LYANN_NEW_PROD_PUBLISHABLE_KEY=… node scripts/verify-new-production-auth.js --phase prepare`

### Étape 4. Compte support (A, **R**)

Par le pooler en session, comme l'import. Mot de passe aléatoire posé et jamais lu ; aucun mot de passe ni session QA réutilisés.

```
SET lyann.allow_support_seed = 'on';  \i scripts/sql/production-recreate-admin-accounts.sql
```

puis `production-verify-support-account.sql` (lecture seule). Crée 1 compte et 1 profil ; aucune conversation ni message.

### Étape 5. Connexion Google du propriétaire (M)

Sans Preview : le propriétaire ouvre dans son navigateur `https://bmbmdnytctdxktwjmmqn.supabase.co/auth/v1/authorize?provider=google&redirect_to=http://localhost:3000`. Le compte est créé au retour de Google ; la redirection vers localhost échoue sans conséquence (les jetons restent dans la barre d'adresse locale, ne pas les partager). Aucune dépendance à `lyann.app` ni au code.

Ce compte reçoit automatiquement un message de bienvenue du support : **1 conversation, 1 message, 1 notification** apparaissent. C'est attendu ; l'invariant « aucune donnée métier » vaut jusqu'à cette étape.

### Étape 6. Attribution OWNER (A, **R**)

```
SET lyann.allow_owner_grant = 'on';  SET lyann.owner_email = '<gmail du propriétaire>';
\i scripts/sql/production-grant-owner.sql
```

Refuse tout compte qui n'est pas Google seul, sans mot de passe, confirmé, ou s'il existerait déjà un autre membre. Puis :

- `production-verify-admin-accounts.sql` (1 OWNER actif, support hors administration) ;
- `SET lyann.expect_owner = 'one'; \i production-verify-owner-exclusivity.sql` (15 contrôles).

### Étape 7. Fermeture des inscriptions (M)

Phase `locked` : `disable_signup = true`. Contrôle : `node scripts/verify-new-production-auth.js --phase locked`. Le projet n'est alors utilisable que par le propriétaire, ce qui répond à « ne pas ouvrir LYANN au public ».

### Étape 8. Preview isolée (A après P0, **R**)

Voir ci-dessous. Elle sert à tester la console d'administration avec le compte propriétaire.

## 3. Préalables d'une Preview Vercel isolée

**P0, code (A, R)** : introduire une troisième cible explicite plutôt que d'affaiblir les gardes.

1. `api/runtime-isolation.js` et `api/server.js` : liste blanche de cibles par nature (`staging` : Staging, `rebuild` : nouvelle Production), Stripe Live toujours refusé, origine `lyann.app` toujours refusée.
2. Remplacer, dans `api-client.js`, `script.js` et les modules concernés, la condition « verrou = Staging » par une condition de capacité (« schéma V2 ») vraie pour Staging et la nouvelle Production, afin que le client prenne les chemins du nouveau schéma et que la passerelle média pointe vers la Preview et non vers `lyann.app`.
3. `shared-html-build.js` : le paquet de recette verrouille aujourd'hui Staging seulement.
4. `api/stripe-policy.js` : la nouvelle référence doit être explicitement « test seulement » en Preview.
5. Tests à mettre à jour : `tests/staging-v2-isolation.test.js` et ses voisins.

**Vercel (M, R)** : un **nouveau** projet, distinct de `lyann-staging-preview` (dont les variables pointent Staging) et de `lyan` (Production). Aucune variable partagée.

Variables, par nom : `LYANN_RUNTIME`, `SUPABASE_URL`, `LYANN_SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `LYANN_SUPABASE_LOCK` (= `bmbmdnytctdxktwjmmqn`), `CRON_SECRET` (nouveau). Stripe : clés **test** uniquement, `STRIPE_LIVE_ENABLED` absent. Absentes : `APNS_*`, `OPENAI_API_KEY` tant que non nécessaire, tout ce qui touche Staging ou l'ancienne Production. La clé `service_role` se copie à la main depuis le tableau de bord du projet.

**Auth** : ajouter au projet `https://<projet-preview>-*-<équipe>.vercel.app/**` à la liste de redirections (phase `locked`). Protection de déploiement Vercel laissée active.

## 4. Secrets : où ils vivent

Tous dans le Trousseau, jamais dans le dépôt ni dans un journal : `lyann-supabase-production` (mot de passe de la base, existe), `lyann-google-oauth-secret-v2`, `lyann-apple-signin-key-v2`, `lyann-smtp-password-v2`, `lyann-supabase-service-role-newprod`. Le jeton personnel du fichier `.env.local` de l'ancien projet n'est pas utilisé.

## 5. Calendrier avant le 28 novembre

| Jour | Étapes |
|---|---|
| 23 | 0, 1, 2, 3 |
| 24 | 4, 5, 6, 7 |
| 25 à 26 | P0 code, tests, Vercel isolé, Preview |
| 27 | essai de la console d'administration, SMTP, Apple si l'ouverture est prévue |
| 28 | revue finale, NO-GO ou GO |

## 6. Contrôles fournis

| Fichier | Rôle |
|---|---|
| `scripts/verify-new-production-auth.js` | réglages Auth publics par phase (`prepare`, `locked`, `public`) ; refuse l'ancienne Production et Staging |
| `scripts/sql/production-verify-support-account.sql` | support : unique, confirmé, hors administration |
| `scripts/sql/production-verify-owner-exclusivity.sql` | structure : qui peut écrire dans l'administration (15 contrôles) |
| `scripts/sql/tests/owner-exclusivity-behavior.sql` | tentatives réelles d'un membre et d'un anonyme (local seulement) |
| `scripts/rehearse-production-schema-load.js` | rejoue tout en local, y compris le support, 9 refus et le succès d'OWNER, et la détection d'une faille |
