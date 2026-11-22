# Transmission — reconstruction Production sur place

22 novembre 2026, fin de préparation. **NO-GO.** Aucun gel, aucune suppression, aucune migration et aucune modification n'ont été appliqués à Production. Staging, Stripe, Vercel et DNS n'ont pas été touchés. Rien n'a été poussé ni fusionné.

Ce document est le point de reprise. Il prévaut sur les sections plus anciennes de `docs/PRODUCTION_INPLACE_REBUILD_PLAN.md`.

## Identité

- Production : projet `LYANN.APP`, ref `gzispjfoywklpqatjyop`, région `eu-central-1`, plan Free. Connexion qui fonctionne : pooler `aws-0-eu-central-1.pooler.supabase.com`, port 5432, base `postgres`, utilisateur `postgres.gzispjfoywklpqatjyop`. L'hôte direct est IPv6 seul et injoignable depuis cette machine. Mot de passe : trousseau macOS, service `lyann-supabase-direct`, compte `postgres`. Ne pas l'imprimer.
- Staging : ref `tdktfbtqceldlaeqjtow`, pooler `aws-1-eu-central-1.pooler.supabase.com`. Ne pas écrire dessus. Le pooler `aws-0` ne connaît pas ce tenant.
- Branche de travail : `release/production-inplace-rebuild`, dépôt local `/Users/mac/Developer/lyann-prod-rebuild`. Parent validé : `c7f625fa2467abe487f16e5c7891f02864805ea0`. Pas de remote de suivi. `main` ne doit pas recevoir cette branche.
- Le dossier Cursor `~/Developer/lyann-subscriptions` est une autre copie. Ne pas mélanger les deux.

## Sauvegardes

Dossier hors Git, mode `0600` : `~/Developer/lyann-releases/backups/inplace-20261122/`.

- `production-before.dump`, 948 990 octets. Le fichier `.sha256` à côté correspond au contenu relu le 22 novembre au soir. La table des matières contient les données de `auth.users`, `public.payments` et `storage.objects`. Format `--no-acl` : ce n'est pas la source du schéma.
- `staging-schema.sql` et `staging-complements.sql`, chacun avec son `.sha256` correspondant au contenu relu le même soir.
- `private-chat-attachments/MANIFEST.json` couvre les deux objets privés. Le JPEG de 1 381 008 octets et le PDF de 51 521 octets sont dans ce dossier. L'identité du JPEG a été établie par l'eTag Production, pas par le nom ni la taille seuls.
- Les 53 fichiers publics restent dans `~/Developer/lyann-releases/backups/production-storage-20261120-1714/`. Ne pas réécrire ce manifeste historique.
- Le dump du 20 novembre est l'archive précédente. Le filet de retour arrière du jour est celui du 22 novembre.

## Export Staging et migrations 97/97b

97 et 97b sont appliquées sur Staging seulement, le 22 novembre 2026. L'historique Production s'arrête à `20261017182228`. On ne rejoue pas la liste des migrations sur Production : la reconstruction remplace le schéma.

L'export de schéma garde les ACL. Il contient le retrait global de `EXECUTE` pour `PUBLIC`, les droits par défaut de `postgres` sur les fonctions de `public` sans `anon` ni `authenticated`, et les 24 RPC métier de 97b accordées à `authenticated` et `service_role`, pas à `anon`. Les extensions `pg_trgm` et `unaccent` sont ajoutées par le script d'export. Les compléments recréent 4 déclencheurs croisés, suppriment toutes les politiques Storage avant d'en créer 23, ajoutent les buckets `editorial-highlights`, `lyann-pro-private` et `request-photos`, et publient `notifications` en Realtime.

La répétition locale du schéma a correspondu à Staging, sauf l'ACL par défaut du schéma `storage` et le texte d'ACL des fonctions d'extension. Ces deux écarts ne sont pas le schéma applicatif.

## Scripts

Lecture seule, une phase par invocation, dans `scripts/production-inplace-rebuild.js` :

- `--preflight`, `--backup`, `--export-schema`, `--postcheck`
- `--postcheck` exige 97 sur Production et échouerait aujourd'hui. Ne pas le lancer avant le remplacement.

Destructif, non autorisé, une phase à la fois, avec `LYANN_REBUILD_AUTHORIZATION=RECONSTRUIRE-PRODUCTION-SUR-PLACE` et le `--confirm-...` de la phase :

- `--replace-public-schema`
- `--delete-auth-accounts --keep-none`
- `--delete-storage-objects`, refusé sans `LYANN_PRIVATE_STORAGE_MANIFEST`
- `--restore`, seulement `public`, après contrôle SHA-256

Une clé `sk_live_` ou `rk_live_` bloque même la lecture. Aucune phase ne se lance sans argument.

Gel, testé sur un PostgreSQL 17 local jetable, jamais sur Supabase :

- `scripts/sql/production-write-freeze.sql`
- `scripts/sql/production-write-unfreeze.sql`
- `scripts/sql/production-verify-write-freeze.sql`
- `scripts/sql/production-recreate-admin-accounts.sql`
- `scripts/sql/production-grant-owner.sql`
- `scripts/sql/production-verify-admin-accounts.sql`

Le schéma `lyann_freeze` n'est créé qu'après le contrôle des droits. Un refus ne laisse pas de schéma. `postgres` n'est pas dans la liste des rôles privés de droits.

## Revue du gel

Le gel retire `INSERT`, `UPDATE`, `DELETE` et `TRUNCATE` à `anon`, `authenticated`, `service_role`, `authenticator`, `PUBLIC`, `supabase_storage_admin` et `supabase_auth_admin` sur `public`, `private`, `storage` et `auth`. Il retire `EXECUTE` sur toutes les fonctions de `public` et `private`. Il désactive les déclencheurs de `auth` et `storage` qui appellent une fonction de `public`, dont `on_auth_user_created`.

Pourquoi ces trois rôles ne se traitent pas comme les rôles API :

- `service_role` ignore les politiques RLS, pas l'absence de `GRANT`. Retirer ses droits arrête les écritures PostgREST, les webhooks Stripe et les tâches Vercel qui passent par la clé service. Le test local l'a montré : `INSERT` refusé, `SELECT` conservé.
- `supabase_storage_admin` possède `storage.objects`. L'API Storage écrit avec ce rôle. Retirer les droits d'`anon` ne l'arrête pas. Il faut retirer les droits du propriétaire, ce que seul le propriétaire ou un superuser peut faire.
- `supabase_auth_admin` possède `auth.users`. GoTrue crée les comptes avec ce rôle. Le déclencheur `handle_new_user` est `SECURITY DEFINER` : il insère le profil en tant que `postgres` et traverse un simple retrait de droits sur `public.profiles`. Le gel désactive donc le déclencheur et retire `EXECUTE`.
- Les 35 fonctions `pg_trgm` et `unaccent` de Production appartiennent à `supabase_admin`. Le contrôle du gel refuse aussi ce propriétaire, parce que le script ne peut pas retirer `EXECUTE` sur une fonction qu'il ne possède pas.

Preuve locale, base jetable supprimée ensuite : un rôle non membre est refusé sans changement de droit ; un rôle non superuser membre des propriétaires gèle et restaure les écritures de `service_role`, du propriétaire Storage et du propriétaire Auth ; `postgres` continue d'écrire.

## Privilèges réels de Supabase hébergé

Lecture seule du 22 novembre au soir, projet `gzispjfoywklpqatjyop`, session `postgres`. Aucun `GRANT`, aucun `REVOKE`, aucun gel.

- `postgres` : `rolsuper = false`, `rolbypassrls = true`. Il n'est membre ni de `supabase_storage_admin`, ni de `supabase_auth_admin`, ni de `supabase_admin`.
- `supabase_admin` est le seul superuser.
- `auth` : 27 tables, propriétaire `supabase_auth_admin`. `storage` : 10 tables, propriétaire `supabase_storage_admin`. `public` : 63 tables, propriétaire `postgres`. `private` : 1 table, propriétaire `postgres`.
- Fonctions `public` : 99 à `postgres`, 35 à `supabase_admin` (`pg_trgm`, `unaccent`).
- `postgres` possède déjà `INSERT`, `UPDATE`, `DELETE` et `TRUNCATE` sur `auth.users`, `auth.identities`, `storage.objects` et `storage.buckets`. Il peut donc exécuter plus tard la suppression des comptes, la suppression des lignes Storage et l'insertion du support. Posséder ces droits ne lui permet pas de les retirer aux autres rôles.

Conséquence : `production-write-freeze.sql`, lancé tel quel avec le rôle disponible, lève `gel impossible` et n'enlève aucun droit. L'activation et la levée ne sont pas exécutables sur l'hébergé avec cette session. Le gel n'a pas été lancé pour le constater : le catalogue suffit, et le script est écrit pour s'arrêter avant la première révocation.

## Restauration si une suppression a déjà eu lieu

`--restore` ne restaure que le schéma `public`, après comparaison SHA-256, avec `--no-owner --no-acl --clean --if-exists`. Il ne restaure pas les lignes `auth.users`. Il ne restaure pas les octets Storage. Il ne restaure pas les politiques, buckets et publications qui vivent dans `staging-complements.sql`.

Ordre de retour si le remplacement de schéma a commencé et a échoué :

1. S'arrêter. Ne pas enchaîner la suppression des comptes ni celle de Storage.
2. Vérifier le SHA-256 de `production-before.dump`.
3. `--restore` avec l'autorisation et `--confirm-restore`. Preuve attendue : les tables `public` du dump sont revenues, `auth.users` est encore à 69, `storage.objects` est encore à 55.
4. Relire les quatre déclencheurs croisés. Le dump `--no-acl` ne remet pas les droits d'exécution de 97/97b : Production n'avait pas ces droits avant l'opération.

Si `auth.users` a déjà été vidé, `--restore` ne remet pas les comptes. Le dump contient ces lignes, et `postgres` a le droit d'insérer dans `auth.users`, mais aucune commande du script ne le fait. Ne pas lancer `--delete-auth-accounts` tant que cette restauration n'a pas été répétée sur une base locale jetable.

`DELETE FROM storage.objects` ne supprime pas les octets chez le fournisseur. Remettre les lignes du dump rattache le catalogue aux octets encore présents. Les deux fichiers privés sont aussi sur disque si les octets ont disparu. Cette remise de catalogue n'est pas une phase du script.

## Webhooks Stripe

Le point d'entrée réel est `api/server.js`. Il vérifie la signature, puis écrit avec `service_role` dans `stripe_webhook_events` et dans les tables de paiement. Un échec d'enregistrement répond `500`. Stripe rejoue un `500` pendant plusieurs jours. Si l'événement est accepté et qu'aucun paiement correspondant n'existe, le traitement s'arrête et répond `200` : l'événement est acquitté sans recréer le paiement.

`STRIPE_PAYMENTS_INTAKE=closed` ferme les nouveaux paiements et laisse `webhooksOpen` à vrai. Il n'y a pas d'interrupteur applicatif qui met les webhooks en attente. Désactiver l'endpoint dans Stripe, ou changer Vercel, est hors périmètre et n'a pas été fait.

Sans gel de `service_role`, les webhooks continuent d'écrire pendant la fenêtre. Le gel qui les arrêterait n'est pas activable avec le rôle actuel. Il n'existe donc pas, aujourd'hui, de mise en attente exécutable.

## Comptes

Support, script `production-recreate-admin-accounts.sql`, drapeau `lyann.allow_support_seed=on`. Identifiant fixe `a1e00000-1ea1-4000-8000-000000000001`, e-mail `aide@lyann.app`, profil `USER` / `real`, mot de passe bcrypt aléatoire, identité e-mail, clé `support_user_id`. Aucune ligne `admin_members`. Les colonnes obligatoires sans défaut de l'Auth hébergé sont couvertes : `auth.users.id`, et pour `auth.identities` les colonnes `provider_id`, `user_id`, `identity_data`, `provider`. `crypt`, `gen_salt` et `gen_random_bytes` sont dans le schéma `extensions`, présent dans le `search_path` de `postgres`. La contrainte de profil exportée autorise `USER`. Cette insertion peut être faite par `postgres` sans édition manuelle des lignes. Elle n'a pas été exécutée.

OWNER, script `production-grant-owner.sql`, seulement après la levée du gel et une connexion Google réelle. L'adresse est fournie à l'exécution, doit être un unique compte `@gmail.com` avec une identité `google` et un profil. Le script refuse le support, `lyann.invalid` et un préfixe `qa`. Il attribue le rôle dont le `code` est `OWNER`. `has_admin_permission` renvoie vrai pour tout droit quand ce membre est `ACTIVE`.

Le blocage est la ligne de rôle. `admin_roles.name` est `NOT NULL` dans l'export, et l'export de schéma ne copie aucune ligne. Après le remplacement, la table est vide. Le script d'attribution s'arrête avec `rôle OWNER absent du schéma`. Il ne crée pas cette ligne. La recréation de l'OWNER n'est donc pas possible sans une donnée qui n'est ni dans l'export ni dans le script. Aucun compte QA n'est repris.

## Procédure séquentielle

Chaque étape s'arrête si sa preuve manque. L'étape 0 échoue avec les privilèges actuels : les suivantes restent interdites.

0. Gel. Commande : `psql` sur le pooler Production, `-v ON_ERROR_STOP=1 -f scripts/sql/production-write-freeze.sql`, puis le script de vérification. Preuve : le script de vérification se termine sans erreur. Arrêt actuel : `gel impossible`, aucun droit retiré. Ne pas contourner le contrôle.
1. Préflight lecture seule. Preuve : 69 comptes, 55 objets, 2 privés, export 97/97b inchangé, projet `gzispjfoywklpqatjyop`.
2. Dump frais et SHA-256. Preuve : table des matières contient `auth.users`, `public.payments`, `storage.objects`.
3. Remplacement du schéma, dans une seule autorisation, puis regel dans la même transaction que le chargement. Preuve : 97/97b présentes, 4 déclencheurs, 23 politiques, 3 buckets, Realtime `messages` et `notifications`, et le gel de nouveau vérifié avant le `COMMIT`. Le script de reconstruction actuel ne fait pas ce regel : ne pas l'utiliser seul.
4. Suppression des 69 comptes, `--keep-none`. Preuve : `auth.users` ne contient plus ces comptes. Ne pas lancer cette étape tant que la restauration des lignes `auth.users` n'a pas été répétée localement.
5. Support, avec le drapeau, pendant que `postgres` peut écrire. Preuve : l'identifiant fixe, l'e-mail, le profil `USER`, la clé `support_user_id`, zéro ligne admin pour ce compte.
6. Levée du gel. Preuve : les droits copiés sont revenus et la copie est vide. Connexion Google de l'OWNER. Attribution, puis `production-verify-admin-accounts.sql`. Preuve : un seul membre, rôle `OWNER` actif, zéro rôle `qa%`. Arrêt actuel : la ligne `OWNER` n'est pas créée par les scripts.
7. Suppression des lignes `storage.objects` avec le manifeste privé. Preuve : 0 ligne, octets non supprimés par cette commande.
8. Postcheck. Preuve : 97/97b, déclencheurs, buckets, Realtime, deux comptes attendus, zéro objet Storage.

Retour arrière de l'étape 3 : `--restore` du dump du jour, limité à `public`, puis relecture des comptes et des objets. Ne pas continuer après un restore partiel.

## Verdict

**NO-GO.**

Le gel local est enregistré et ne s'exécute pas avec les privilèges hébergés. La mise en attente des webhooks Stripe n'existe pas sans ce gel, ni sans toucher Stripe ou Vercel. La restauration des comptes et des fichiers n'est pas couverte par `--restore`. Le support peut être inséré par script. L'OWNER non, tant que la ligne de rôle manque. Aucune phase destructive n'est autorisée.
