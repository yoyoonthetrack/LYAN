# Remise à zéro de la Production actuelle — plan minimal

2026-11-22. Projet conservé : `gzispjfoywklpqatjyop`. Plan Free conservé. **NO-GO. Rien n'a été supprimé, réinitialisé ni migré.** Staging, Stripe, Vercel et DNS non touchés.

Les applications ne sont pas publiques (confirmé). La bascule ne concerne que des testeurs.

## Faisabilité

Oui, sans toucher aux schémas gérés. On ne supprime pas `auth`, `storage`, `realtime`, `vault`, `extensions`. On remplace le schéma applicatif.

Constat (lecture seule, ce jour) :

- Trois déclencheurs applicatifs sortent de `public` : `auth.users → public.handle_new_user`, et deux sur `storage.objects` (`record_public_media_release`, `lyann_refuse_new_public_media`). Ils doivent être retirés avant `DROP SCHEMA public`, puis recréés. Les déclencheurs internes de `storage` restent.
- Les 20 politiques Storage ne référencent pas `public`. Un `DROP SCHEMA public` ne les met donc pas à jour : il faut les remplacer explicitement (Staging en a 23).
- Realtime Production ne publie que `public.messages`. Staging publie aussi `public.notifications`.
- Buckets : Production 10, Staging 13. À ajouter : `editorial-highlights`, `lyann-pro-private`, `request-photos`.
- Résidu absent de Staging : schéma `lyann_prelaunch_archive_20261017` (12 tables d'archive du 17 octobre). À supprimer pendant l'opération, il est dans le dump.
- `private.timeline_write_tokens` existe des deux côtés : à recopier depuis Staging, pas à abandonner.
- Inchangés, et c'est le but : URL du projet, clé anon, secret JWT, providers Auth, URL de redirection, clés API, variables Vercel, endpoint Stripe.

## Trois suppressions distinctes

Ce sont trois opérations indépendantes. Aucune n'est lancée.

**1. Schéma applicatif `public`.** Remplacer les tables, fonctions, politiques RLS, vues et droits des schémas `public` et `private`, plus le schéma d'archive `lyann_prelaunch_archive_20261017`. L'export recrée `public` et `private`. Cela efface les annonces, messages, missions, paiements enregistrés et profils. Cela ne supprime pas les comptes de connexion, ni les fichiers, ni les réglages Auth. Les schémas `auth`, `storage`, `realtime`, `vault` et `extensions` restent.

**2. Comptes `auth.users`.** Décision séparée. Supprimer un compte retire sa connexion, ses identités (`auth.identities` : e-mail, Google, Apple) et ses sessions. Le profil dans `public` ne suffit pas à connecter quelqu'un, et l'inverse non plus. Liste blanche : comptes à conserver, recréés ou laissés en place. « Aucun » : les testeurs se réinscrivent. Le secret JWT ne change pas, donc les applications gardent la même clé anon. Les jetons déjà émis meurent avec le compte.

**3. Objets Storage.** Les fichiers vivent dans `storage.objects`, pas dans `public`. Vider `public` les laisse orphelins. Les supprimer est une troisième décision. À conserver : rien, si aucun compte n'est repris. À supprimer : les 55 fichiers actuels, dont 53 sont sauvegardés. Les 2 fichiers privés `chat-attachments` du 13 octobre (PDF 51 521 o, JPEG 1 381 008 o, propriétaire U02) ne sont pas sauvegardés : les copier avant, ou les abandonner par écrit. Les buckets eux-mêmes (les contenants et leurs limites) sont des réglages, pas des données : on les aligne sur Staging, on ne les vide pas pour les recréer sans raison.

Conservé dans tous les cas : réglages Auth du tableau de bord, clés API, secret JWT, Vercel, Stripe, DNS. Le compte Connect Live de U02 reste chez Stripe ; seul le lien enregistré en base disparaît si son compte ou son profil est retiré. Vault : 0 secret.

Irrécupérable aujourd'hui : les 2 fichiers privés ci-dessus. Les 53 fichiers publics sont sauvegardés.

## Sauvegarde

- `production-20261120-1714.dump` : SHA-256 vérifié ce jour. Comptages Production identiques au jour du dump (69, 73, 55, 7). Le dump décrit donc encore la base.
- Restauration prouvée le 20 novembre sur un PostgreSQL local (comptages égaux, 4 erreurs attendues). Non rejouée ce jour.
- Le dump ne contient pas les octets des fichiers, ni les réglages du tableau de bord Auth, ni les ACL (`--no-acl`). Les octets publics sont à côté, avec manifeste.
- Un nouveau dump est obligatoire le jour de l'opération, même si rien n'a bougé.

## Procédure (aucune étape n'est lancée)

1. Staging : 97 et 97b sont appliquées (2026-11-22). Le futur export de schéma les contient. Elles ne sont pas en Production.
2. Empreinte Staging (`scripts/sql/schema-fingerprint.sql`), puis export de schéma seul : `public`, `private`, politiques et buckets Storage, publication Realtime, déclencheur `on_auth_user_created`, droits. Aucune donnée QA.
3. Fenêtre : nouveau dump, sauvegarde des 2 fichiers privés ou abandon explicite, testeurs prévenus.
4. Production, dans une transaction préparée et relue : retirer les 3 déclencheurs croisés, supprimer l'archive, remplacer `public`, reposer politiques, buckets et Realtime, recréer les déclencheurs, vider les comptes hors liste blanche et les fichiers. Puis empreinte comparée à Staging, écart nul ou expliqué.
5. Tests avant réouverture : inscription, RLS (propriétaire, participant, tiers), Storage, Realtime, annonces, messagerie, back-office. Les parcours financiers restent ceux déjà validés sur Staging.
6. Réouverture aux testeurs seulement après accord séparé, avec le code de la branche de release déployé. Les garde-fous financiers ne sont pas modifiés : `LIVE_EXECUTION_CODE_UNLOCKED` reste faux, et toute écriture de paiement vers ce projet est refusée hors du runtime Vercel Production.

Limite de test : un Preview ne peut pas encaisser un paiement de test sur ce projet. Le garde-fou `rejectPaymentWritesOnProductionFromDev` l'interdit. Un essai de paiement sur la base reconstruite exige un runtime Vercel Production avec des clés Stripe Test, le temps de la fenêtre, puis le retour aux clés Live avant toute réouverture. Cette bascule de clés n'est pas faite ici.

## Applications

Pas de reconstruction obligatoire pour l'identifiant. Les builds testeurs gardent la même URL, la même clé anon et le schéma `app.lyann.dom`. Aucun changement de constante `gzispjfoywklpqatjyop`.

Reconstruction quand même recommandée avant de les réinviter : les binaires d'octobre embarquent l'ancien code web, et le schéma Staging (jusqu'à 106) n'est pas garanti compatible. Comme il n'y a pas d'utilisateurs publics, on remplace les builds en distribution interne, sans attente de revue. `lyann.app` doit recevoir le même code au même moment : changer le schéma avant le code casse le site.

## Retour arrière

Possible tant qu'aucun paiement Live n'existe sur la base reconstruite. La base est petite : restauration en minutes, pas en heures.

1. Arrêter les écritures.
2. Restaurer le dump pris juste avant l'opération (schéma `public`, données `auth`, métadonnées Storage).
3. Renvoyer les 53 fichiers publics si leurs octets ont été supprimés.
4. Recréer les 3 déclencheurs croisés.

Les 2 fichiers privés ne reviennent pas s'ils ont été supprimés sans copie. Dès le premier paiement Live, on ne restaure plus : la base et Stripe divergeraient. On corrige en avant. Il n'y a pas de PITR sur le plan Free : le dump est le seul filet.

## Comparaison avec « supprimer le projet, en créer un autre en Free »

Les deux évitent Pro. Supprimer puis recréer donne une base neuve, mais un nouvel identifiant, une nouvelle clé anon, et oblige à ressaisir Google, Apple, SMTP et les URL de redirection, puis à reconstruire les applications. La suppression est irréversible. La remise à zéro sur place garde l'identifiant et les réglages, et concentre le risque sur une opération chirurgicale de l'unique Production.

## Risques

- Plan Free : pas de sauvegarde managée. Un échec au milieu coupe l'API jusqu'à la restauration.
- Oublier l'archive, les politiques Storage, les 3 buckets ou `notifications` laisse une Production différente de Staging.
- 97 et 97b sont faites sur Staging. Le jour de la remise à zéro, l'export doit être repris après cette date, sinon la Production recopierait l'ancien schéma.
- Les builds d'octobre peuvent échouer sur le nouveau schéma tant qu'ils ne sont pas remplacés.
- U02 perd le lien Connect en base. Le compte Stripe, lui, reste.

## Script prêt, non lancé

`scripts/production-inplace-rebuild.js`. Une invocation = une phase. Sans phase, aucune connexion. Les gardes sont testés par `tests/production-inplace-rebuild.test.js`.

1. `--preflight` lit Staging et Production. Staging doit porter 97 et 97b, sinon arrêt.
2. `--backup` écrit un dump frais hors dépôt et vérifie son SHA-256 et sa table des matières (`payments`, `auth.users`, `storage.objects`).
3. `--export-schema` exporte le schéma `public` et `private` de Staging **avec les droits**. L'export est refusé s'il accorde encore ces fonctions à `anon` ou s'il n'accorde pas les futures fonctions à `service_role`.
4. `--replace-public-schema` est la seule phase qui retire le schéma applicatif. Elle exige le schéma exporté et le fichier de compléments, relus avant toute écriture : déclencheurs croisés (`on_auth_user_created`, `trg_record_public_media_release`, `trg_refuse_new_public_media`, `trg_block_restricted_storage`), politiques Storage après suppression des politiques déjà présentes, buckets manquants et publication Realtime. Elle ne contient aucun `DELETE` sur `auth.users` ni sur `storage.objects`. Elle s'arrête si le chargement, les compléments ou le contrôle 97/97b échoue, et affiche la commande de restauration sans l'exécuter. Cette phase n'est pas autorisée.
5. `--delete-auth-accounts` est une phase séparée (`--keep-none` ou `--keep-file`).
6. `--delete-storage-objects` est une phase séparée. Elle retire les lignes de `storage.objects`, pas les octets chez le fournisseur, et elle est refusée tant que les 2 fichiers privés ne sont pas couverts ou explicitement abandonnés.
7. La restauration est en quatre volets, jamais lancés ensemble :
   - **Schéma `public`** : `pg_restore --schema=public` du dump frais, après SHA-256. C'est le seul volet codé dans `--restore`.
   - **Comptes Auth** : les lignes `auth.users` et `auth.identities` sont dans le dump, mais les restaurer est une phase distincte, non codée comme exécution automatique. Le secret JWT et les providers du tableau de bord ne sont pas dans le dump : ils restent en place parce que le projet n'est pas recréé.
   - **Fichiers Storage** : le dump contient les métadonnées `storage.objects`, pas les octets. Les 53 fichiers publics se renvoient depuis `production-storage-20261120-1714`. Les 2 fichiers privés ne reviennent que s'ils ont été copiés avant.
   - **Configurations** : clés API, secret JWT, URL de redirection, SMTP, providers, variables Vercel et endpoint Stripe ne sont pas dans le dump et ne sont pas modifiés par ces phases.

Phrase exigée pour 4 à 7 : `LYANN_REBUILD_AUTHORIZATION=RECONSTRUIRE-PRODUCTION-SUR-PLACE`, plus le drapeau `--confirm-...` de la phase. Une clé `sk_live_` dans l'environnement bloque aussi la lecture.

## Prérequis encore ouverts

1. 97 et 97b : faites sur Staging. L'export du jour doit prouver qu'il les contient.
2. Liste des comptes à conserver, ou « aucun ».
3. Copie des 2 fichiers privés, ou abandon écrit.
4. Export réel du schéma Staging, puis contrôle du fichier de compléments (politiques, buckets `editorial-highlights`, `lyann-pro-private`, `request-photos`, publication `notifications`). Le générateur est écrit ; il n'a pas encore été exécuté sur Staging.
5. Accord explicite, le jour même, phase par phase, après le dump frais.
6. Branche `release/production-inplace-rebuild`, déployée seulement sur accord séparé. Pas de fusion vers `main`.
