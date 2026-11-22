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

Ce comportement est voulu (isolation). **Résolu localement** par la cible explicite `rebuild` décrite au §3 ; rien n'est poussé ni déployé. Les applications natives restent branchées sur l'ancienne Production : elles ne sont pas touchées.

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

## 2. Plan d'exécution (version du 22 novembre, après décisions)

Légende : **M** manuel, **A** automatisable par moi, **R** ton accord requis avant que j'agisse. Rien ci-dessous n'est appliqué.

**Principe : les inscriptions publiques sont fermées dès la première session du tableau de bord, et ne s'ouvrent jamais au public.** Le compte support naît par l'API d'administration Auth, qui ne dépend pas de `disable_signup`. Le compte du propriétaire naît par Google, à travers un crochet « Before User Created » qui n'admet que son adresse et que ce fournisseur : fermé par défaut.

| # | Étape | Qui | Prêt |
|---|---|---|---|
| 1 | Google Cloud : sur le client OAuth existant, **ajouter** `https://bmbmdnytctdxktwjmmqn.supabase.co/auth/v1/callback` aux URI autorisées (n'en retirer aucune), puis réutiliser le secret du client s'il est connu ; **seulement s'il ne l'est plus**, ajouter un second secret (jamais remplacer l'ancien) et le noter au Trousseau `lyann-google-oauth-secret-v2` | M | procédure |
| 2 | Tableau de bord du nouveau projet, une seule session : `disable_signup` activé **d'abord**, Google activé (client et secret de l'étape 1), Site URL `http://127.0.0.1:53682`, redirections `http://127.0.0.1:53682/callback`, confirmation d'adresse exigée, mot de passe d'au moins 8 caractères, Apple inactif. Contrôle : `verify-new-production-auth.js --phase locked` | M puis A, **R** | fichier de réglages et vérificateur prêts |
| 3 | Clé `service_role` du nouveau projet (tableau de bord, Project Settings, API) copiée au Trousseau `lyann-supabase-service-role-newprod`. Jamais le jeton personnel | M | procédure |
| 4 | Support : `create-support-account.js` (simulation, puis `--execute`), puis `production-finalize-support-account.sql`, puis `production-verify-support-account.sql` | A, **R** | prêt, testé |
| 5 | Verrou : `production-owner-signup-gate.sql` (avec l'adresse Gmail passée à l'exécution), puis tableau de bord, Authentication, Hooks : activer « Before User Created » sur `public.hook_before_user_created_owner_only`, puis seulement ensuite rouvrir les inscriptions Auth (`disable_signup` à faux), le crochet étant l'unique barrière. Contrôle : `--phase prepare` | A et M, **R** | prêt, testé (19 cas) |
| 6 | Propriétaire : `auth-local-receiver.js --expect-email <gmail>` ; ouvrir l'adresse affichée ; se connecter avec Google. Le récepteur échange le code, établit une session, relit l'identité, contrôle les fournisseurs, révoque la session, et affiche l'identifiant du compte | M | prêt, testé contre un faux serveur Auth |
| 7 | Contrôle indépendant : `production-verify-owner-candidate.sql` (adresse + identifiant du récepteur) | A | prêt, testé |
| 8 | Attribution : `production-grant-owner.sql` (exige l'identifiant du récepteur), puis `production-verify-admin-accounts.sql` et `production-verify-owner-exclusivity.sql` en mode `one` | A, **R** | prêt, testé |
| 9 | Retour à la fermeture : `disable_signup` activé, crochet désactivé, `--phase locked`, puis `production-owner-signup-gate-rollback.sql` | M puis A | prêt, testé |
| 10 | SMTP et modèles : voir ci-dessous. Non bloquant pour 1 à 9 (aucun e-mail n'y est envoyé) ; requis avant tout vrai membre | M | procédure |
| 11 | Projet Vercel isolé et Preview | **R** | code prêt, Vercel non créé |

### Google : réutiliser le client existant

Possible, et c'est le choix recommandé : Google accepte plusieurs URI de redirection par client ; en ajouter une ne modifie pas les anciennes. Les deux projets Supabase partagent alors l'écran de consentement et son état de validation. Le secret du client n'est plus ré-affichable dans la console Google : s'il n'est pas déjà enregistré chez toi, on ajoute un second secret (les deux coexistent), jamais de remplacement. Je n'ai pas pu relever depuis ici quel client l'ancienne Production utilise ni son état : à constater à l'écran à l'étape 1. Le flux natif et web passe par la même URI Supabase, donc aucun client iOS ou Android supplémentaire.

### SMTP et modèles de l'ancienne Production, en lecture seule

Aucun de mes outils ne lit ces valeurs, et le dépôt ne contient aucun modèle. À relever à la main sur l'ancienne Production (tableau de bord, Authentication, Emails), sans rien y modifier : hôte, port, utilisateur, adresse et nom d'expéditeur du SMTP (le mot de passe n'est jamais affiché par Supabase : créer une clé dédiée au nouveau projet chez le fournisseur, Trousseau `lyann-smtp-password-v2`), puis le HTML et l'objet des modèles de confirmation, récupération, changement d'adresse, invitation et lien magique. Le client lit `token_hash`, `token`, `type` et `confirmation_url` : garder `{{ .ConfirmationURL }}` ou `{{ .TokenHash }}`. Les liens utilisent la Site URL ; avant l'ouverture elle reste `127.0.0.1`, jamais `lyann.app`.

### Ce qui peut échouer : STOP, jamais d'ouverture sans crochet

- **Le crochet ne reconnaît pas Google** : la création du propriétaire est refusée, rien n'est créé. **STOP** : les inscriptions restent fermées, le crochet journalise la raison (`owner_signup_gate: refus provider=…`), on diagnostique en lecture seule, et toute correction passe par ton accord. Il n'existe aucun repli qui ouvre les inscriptions sans crochet fonctionnel.
- **L'API d'administration refuse la création quand les inscriptions sont fermées** : STOP également. Le chemin SQL `production-recreate-admin-accounts.sql` reste prêt, mais ne s'emploie qu'avec une autorisation distincte.
- **Le crochet est actif sans sa fonction** : Auth refuse toute création. Fermé par défaut, mais bloquant : désactiver le crochet avant d'appliquer le retour arrière.

Manipulations exactes, champs et commandes : `docs/NEW_PRODUCTION_AUTH_RUNBOOK.md`.

### Quatre corrections du support, vérifiées

| Correction | Chemin API d'administration (recommandé) | Chemin SQL (repli) |
|---|---|---|
| Identité e-mail exigée, plus de `WHEN OTHERS THEN NULL` silencieux | GoTrue la crée ; contrôle 4 de `verify-support-account` | exigée par le seed ; contrôle 4 |
| `is_verified` posé malgré le profil créé par le déclencheur | `production-finalize-support-account.sql` (avant : `false`, après : `true`) | `ON CONFLICT` complété |
| Pas de bio (modération) | aucune bio envoyée ni écrite | aucune bio |
| `pgcrypto` hors `search_path` | sans objet : aucune écriture dans `auth.*` | `search_path` fixé dans le bloc |

## 3. Cible rebuild : ce qui est fait et ce qui reste

**Fait (local, non poussé).** `LYANN_RUNTIME=rebuild` sélectionne explicitement la nouvelle Production ; aucune autre cible ne l'accepte.

- Serveur : `api/runtime-isolation.js` n'admet que `bmbmdnytctdxktwjmmqn`, hors Production Vercel, sans Stripe Live, sans clé de service d'un autre projet, sans origine `lyann.app`. Passerelle `api/index.js` : tout paiement et tout webhook refusés (`REBUILD_PAYMENTS_DISABLED`), administration protégée comme en Production, origines limitées au déploiement lui-même.
- Client : `lyann-runtime-config.js` expose `NEW_PRODUCTION_REF` et `isSchemaV2Lock`. Les 21 portes du schéma V2 (badges de formule, droits, compétences, passerelle média) acceptent Staging et la nouvelle Production. Aucun identifiant de l'ancienne Production n'est remplacé, et sans verrou `lyann.app` garde son comportement. La nouvelle référence n'a jamais de défaut : configuration injectée obligatoire.
- Restent réservés à Staging, volontairement : achats et abonnements, Bokantaj de recette, routes d'affaires, subventions de test Stripe. Sur la cible rebuild, ces routes répondent 403.

**Reste, et exige ton accord.** Créer le projet Vercel (distinct de `lyann-staging-preview` et de `lyan`), ses variables par nom : `LYANN_RUNTIME=rebuild`, `SUPABASE_URL`, `LYANN_SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `LYANN_SUPABASE_LOCK=bmbmdnytctdxktwjmmqn`, `CRON_SECRET` ; ni `LYANN_STAGING_PUBLIC_ORIGIN`, ni clé Stripe Live, ni rien de Staging ou de l'ancienne Production. Puis adapter le script de build et la porte Vercel de Staging à ce nouveau projet, et ajouter son motif d'URL à la liste de redirections. Les builds natifs refusent déjà un verrou autre que Staging : les applications ne sont pas touchées.

## 4. Secrets : où ils vivent

Tous dans le Trousseau, jamais dans le dépôt ni dans un journal : `lyann-supabase-production` (mot de passe de la base, existe), `lyann-google-oauth-secret-v2`, `lyann-apple-signin-key-v2`, `lyann-smtp-password-v2`, `lyann-supabase-service-role-newprod`. Le jeton personnel du fichier `.env.local` de l'ancien projet n'est pas utilisé.

## 5. Calendrier avant le 28 novembre

| Jour | Étapes |
|---|---|
| 23 | étapes 1 à 3 |
| 24 | étapes 4 à 9 (support, propriétaire, OWNER, retour à la fermeture) |
| 25 à 26 | étape 11 : projet Vercel isolé, Preview |
| 27 | essai de la console d'administration, étape 10 (SMTP), Apple si l'ouverture est prévue |
| 28 | revue finale, NO-GO ou GO |

## 6. Contrôles fournis

| Fichier | Rôle |
|---|---|
| `scripts/verify-new-production-auth.js` | réglages Auth publics par phase (`prepare`, `locked`, `public`) ; refuse l'ancienne Production et Staging |
| `scripts/sql/production-verify-support-account.sql` | support : unique, confirmé, hors administration |
| `scripts/sql/production-verify-owner-exclusivity.sql` | structure : qui peut écrire dans l'administration (15 contrôles) |
| `scripts/sql/tests/owner-exclusivity-behavior.sql` | tentatives réelles d'un membre et d'un anonyme (local seulement) |
| `scripts/rehearse-production-schema-load.js` | rejoue tout en local, y compris le support, 9 refus et le succès d'OWNER, et la détection d'une faille |
| `scripts/auth-local-receiver.js` | récepteur loopback PKCE : session, identité relue, fournisseurs, révocation |
| `scripts/create-support-account.js` | support par l'API d'administration Auth, simulation par défaut |
| `scripts/sql/production-finalize-support-account.sql` | profil et lien du support, sans écriture dans `auth.*` |
| `scripts/sql/production-verify-owner-candidate.sql` | contrôle indépendant du compte candidat OWNER |
| `scripts/sql/production-owner-signup-gate.sql` et `-rollback.sql`, `tests/owner-signup-gate-behavior.sql` | crochet « Before User Created » fermé par défaut, son retrait, ses 19 cas |
| `tests/new-production-auth.test.js` | 23 tests : cible rebuild, passerelle, client, récepteur, support, SQL |
