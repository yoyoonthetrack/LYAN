# Reconstruction propre de Production à partir de Staging — étude et plan (2026-11-20)

**Statut : étude en lecture seule. Aucune ressource Production n'a été modifiée, supprimée, recréée ni sauvegardée par ce travail. Stripe Live non touché.** Chaque étape destructive ci-dessous attend ta validation explicite.

## 0. Verdict

Faisable, et plus sûr que le rattrapage des migrations : l'écart de schéma est trop grand (§3) et l'historique de migrations ne reflète pas la réalité (des objets existent sans ligne d'historique). Méthode recommandée : **nouveau projet Supabase « Production », construit depuis une empreinte du schéma de Staging validé**, ancienne Production conservée intacte comme filet de sécurité, bascule Vercel par variables d'environnement. Deux contraintes à lever avant : le **plan Supabase gratuit** (2 projets maximum, aucune sauvegarde gérée) et l'**identifiant de projet Production codé en dur** dans le code (§5).

## 1. Inventaire Production (lecture seule, projet `gzispjfoywklpqatjyop`, 27 Mo)

| Élément | Constat |
| --- | --- |
| Comptes Auth | 69 : 59 internes (`lyann.app` 56, `lyann.internal` 3) et **10 externes** (gmail 9, relais Apple 1 ; fournisseurs : e-mail 65, Google 3, Apple 1) créés du 2026-09-04 au 2026-10-23 ; dernière connexion le 2026-11-10 |
| Activité des 10 comptes externes | 6 ont déposé des annonces, 5 ont des missions, 5 des paiements, 8 des messages, 4 connectés ces 30 derniers jours |
| Annonces / devis / missions | 13 annonces (2 `OPEN`, 11 `CLOSED`), 8 devis, 7 missions (1 `AGREED`, 6 `COMPLETED`), 0 litige |
| Paiements | 7, du 2026-10-07 au 2026-10-13, 1 465,79 € au total, 6 `TRANSFERRED` et 1 en attente de validation |
| Stripe côté base | comptes Connect : 3 `test`, **1 `live`** (externe, créé le 2026-10-19, statut `PENDING`) ; 43 événements webhook stockés, tous `livemode:false` ou événements v2 sans indicateur ; **aucun** des 7 paiements n'a d'événement associé |
| Storage | 10 buckets, 55 objets, environ 11 Mo : avatars 45 (dont 1 d'un compte externe), bokantaj-media 7, chat-attachments 2, portfolio 1 |
| Données de référence | taxonomie héritée (89), rôles et permissions d'administration (7 / 18 / 34), 1 propriétaire (`OWNER`), utilisateur de support (`support_user_id` dans `lyann_runtime_config`) |
| Edge Functions, cron | aucune Edge Function ; pas de `pg_cron` ; Vault non utilisé côté Staging (0 secret) |
| Appareils | 8 jetons de notification (réinscrits au prochain lancement de l'application) |

**Éléments potentiellement réels ou irremplaçables** (à confirmer par toi) :
1. Les 10 comptes externes : mots de passe (hachés), identités Google/Apple (l'e-mail relais Apple n'est pas recréable), avatar/portfolio/annonces de ces personnes.
2. Le compte Connect **Live** : l'objet vit chez Stripe, seul le lien base ↔ compte serait perdu (à relier ou refaire).
3. Les 7 paiements : tout indique du Stripe **Test** (les trois comptes Connect `test` sont les prestataires, aucun événement Live), mais la base ne le prouve pas. **Vérification demandée dans le tableau de bord Stripe, mode Live, onglet Paiements (consultation seule).** Si l'un d'eux est réel, il faut conserver un export comptable et traiter les remboursements avant toute purge.
4. Le propriétaire (`OWNER`) et l'utilisateur de support : à recréer (ID de support fixe `a1e00000-1ea1-4000-8000-000000000001`).

Tout le reste (59 comptes internes, messages, notifications, annonces fictives, événements Stripe Test) est remplaçable.

## 2. Sauvegarde et restauration

| Point | État |
| --- | --- |
| Plan Supabase (organisation) | **gratuit** : pas de sauvegarde gérée, pas de PITR, mise en pause par inactivité. Pour un lancement : plan Pro (sauvegardes quotidiennes, PITR en option) |
| Script existant | `scripts/backup-production-database.js` : `pg_dump -Fc` en lecture seule, puis contrôle de lisibilité ; écrit hors dépôt dans `~/Developer/lyann-releases/backups/` |
| Sauvegardes présentes | `production-20261020.dump`, `…20261029-0546.dump`, `…20261030-0735.dump` (environ 0,9 Mo chacune) ; deux fichiers vides à ignorer. La plus récente (30 oct.) précède les dernières connexions du 10 nov. ; le contenu applicatif n'a pas changé depuis le 23 oct. |
| Ce que le dump ne couvre pas | fichiers Storage, réglages Auth du tableau de bord (fournisseurs, SMTP, modèles, URL de redirection, JWT), Vault, variables Vercel, Stripe |
| Restauration vérifiée | uniquement vers un PostgreSQL local temporaire (jamais vers Staging ni Production) ; `supabase_vault` absent en local |

Avant toute opération (lecture seule sur Production, à autoriser) : nouveau dump daté + contrôle `pg_restore --list` + restauration dans un PostgreSQL local + empreinte SHA-256 ; téléchargement des 55 objets Storage (liste et hachages) ; export des réglages Auth et Storage (captures) ; export des **noms et valeurs** de variables Vercel dans le stockage de secrets existant (`lyann-releases/secrets`) ; export CSV chiffré des 10 comptes externes et des 7 paiements (archive).

## 3. Méthode pour reproduire le schéma de Staging

Écart mesuré par l'empreinte `scripts/sql/schema-fingerprint.sql` (exécutée en lecture seule sur les deux projets) :

| Catégorie | Staging | Production |
| --- | --- | --- |
| Tables + vues | 117 | 64 |
| Colonnes | 1 166 | 638 |
| Fonctions (hors extensions) | 186 | 99 |
| Politiques (public + storage) | 166 | 120 |
| Déclencheurs (public + auth) | 82 | 39 |
| Buckets | 13 | 10 |
| Identiques | privilèges par défaut, extensions | |

L'historique de migrations de Staging ne permet pas de rejouer : 94 à 96 absentes de l'historique, 97 non appliquée, 99 « historique seul », anciennes migrations à ordre non rejouable.

**Méthode retenue : empreinte du catalogue, pas de rejeu.**

1. Geler Staging (aucune migration pendant l'opération).
2. `pg_dump --schema-only --no-owner` du schéma `public` de Staging, **avec** les privilèges (pas de `--no-acl`) : tables, contraintes, index, vues, fonctions, déclencheurs, RLS, politiques, `GRANT`.
3. Compléments hors `public`, que `pg_dump` du schéma `public` **ne contient pas** : déclencheur `on_auth_user_created` sur `auth.users` ; buckets Storage (13, avec limites et types MIME) ; 23 politiques sur `storage.objects` et déclencheurs de médias privés ; appartenance des tables `messages` et `notifications` à la publication Realtime. Script dédié, relu, écrit à partir du catalogue de Staging.
4. Données de référence seulement (liste blanche, dump données seules) : `lyann_taxonomy_*` (term 6 934, node 528, group 40, ambiguous_term 33, node_family 14, legacy_map 227, legacy_projection 382, release 1) et `lyann_taxonomy`, `admin_roles` (10), `admin_permissions` (20), `admin_role_permissions` (38), `feature_flags` (6), `system_settings` (2), `moderation_control`, `lyann_entitlement_rollout`. **Aucune** autre table.
5. Créer par l'API d'administration Auth : l'utilisateur de support (ID fixe), le propriétaire, puis `lyann_runtime_config.support_user_id` et `admin_members`.
6. Inscrire une migration de base unique (`baseline_from_staging_YYYYMMDD`) dans l'historique du nouveau projet ; toute migration ultérieure part de là.
7. Contrôle de conformité (§6) et purge de contrôle : après validation, toutes les tables d'utilisateurs sont vides, seules les tables de la liste blanche contiennent des lignes.

Aucune dépendance à des données de Staging dans le schéma : balayage des fonctions, politiques et valeurs par défaut (UUID, `staging`, `sk_test`, `acct_`, référence du projet) = **aucune occurrence**.

## 4. Options comparées

| Option | Avantages | Inconvénients |
| --- | --- | --- |
| **A. Nouveau projet (recommandée)** | Ancienne Production intacte et lisible ; retour arrière immédiat ; aucun effacement ; sauvegardes gérées possibles dès le départ | Plan Pro nécessaire (limite de 2 projets) ; nouvelles clés et URL ; ID de projet à remplacer dans le code ; nouveaux IDs d'utilisateurs ; rebuild des applications natives si des builds visent la Production |
| B. Remise à zéro sur place | Même URL, mêmes clés, même configuration Auth ; pas de surcoût | Destructif et sans retour hors dump ; purge de `auth.users` délicate ; pas d'essai à blanc sur la vraie cible |
| C. Rattrapage des migrations 90–106 | Aucune ressource nouvelle | Écart de 53 tables et 87 fonctions, historique incohérent, ordre fragile : **déconseillé** |

## 5. Dépendances à l'identifiant de projet (point bloquant pour A)

Le projet `gzispjfoywklpqatjyop` sert de définition de « Production » dans le code. Un nouveau projet ne serait **pas reconnu comme Production** : les garde-fous (écritures de paiement refusées hors Vercel Production, verrou de l'exécuteur de répartition, isolation d'exécution, verrous de construction) se désactiveraient ou se tromperaient. Fichiers : `api/server.js`, `api/dispute-settlement.js`, `api/editorial-run.js`, `api-client.js`, `lyann-runtime-config.js`, `shared-html-build.js`, `payout-account.js`, `bokantaj-video-policy.js`, `config/vercel-staging-allowlist.json`, plusieurs scripts, et des tests (`runtime-isolation`, `staging-v2-isolation`, `native-build-identity`…).

Changement requis : une constante unique pour la référence Production, la **nouvelle** référence déclarée Production, l'**ancienne** conservée en liste d'interdits pour Staging, tests mis à jour. À faire **après** la validation du nouveau projet (voir §7, étape 5), pas avant.

## 6. Contrôle de conformité Staging ↔ Production reconstruite

`scripts/sql/schema-fingerprint.sql` (lecture seule) : une ligne par catégorie (tables, colonnes, contraintes, index, politiques, fonctions avec empreinte du corps et ACL, déclencheurs, déclencheurs de stockage, vues, droits de table, RLS, buckets, privilèges par défaut, publication Realtime, extensions). Les deux environnements doivent donner les mêmes empreintes ; sinon, liste détaillée de la catégorie (instruction dans le fichier) et `diff`.

Écarts **attendus** (autorisés, à lister explicitement) : contenu de `lyann_runtime_config` (support user), lignes d'administration, `lyann_connect_accounts`, toute donnée ; référence du projet ; versions d'extensions et déclencheurs gérés par la plateforme selon la version de Postgres (Staging 17.11, Production actuelle 17.6). Tout autre écart = non-conformité bloquante.

Second contrôle, comportemental : parcours visiteur (accueil, explorateur, profils publics, Bokantaj), parcours membre connecté, refus `anon` des fonctions de métier, absence de lecture croisée entre membres.

## 7. Étapes

0. **Décisions** (§9) et passage au plan Pro.
1. **Sauvegardes** (§2), restauration locale vérifiée, archive des 10 comptes et des 7 paiements. *Lecture seule.*
2. **Construire le nouveau projet** (région `eu-central-1`) : schéma, compléments, référence, support et propriétaire (§3). *Aucun trafic.*
3. **Valider** : empreintes, parcours, avec un déploiement de prévisualisation Vercel pointant sur le nouveau projet, clés **Stripe Test** uniquement. À ce stade le projet n'est pas encore « Production » pour le code, donc les paiements Test sont possibles.
4. **Purger les données de validation** du nouveau projet (script à liste blanche, comptage avant/après), reprise des empreintes.
5. **Version de code** : constantes de référence (§5), verrous, tests ; revue ; pas de fusion sans validation.
6. **Variables Vercel (projet `lyan`)** : nouvelles `SUPABASE_URL`, clés anon et service ; ajouter celles qui manquent à la Production et dont le code a besoin (`LYANN_CUSTOMER_FEE_REFUND`, `APNS_BUNDLE_ID`, `PUSH_AUTOMATIC_ENABLED` à décider, `LYANN_SUPABASE_URL` / clé anon si le code les lit en Production) ; **ne pas** poser celles de Staging (`LYANN_RUNTIME=staging`, `STRIPE_TEST_AUTO_REFUND`, `LYANN_E2E_*`, `PUSH_QA_*`, `LYANN_STAGING_PUBLIC_ORIGIN`). Valeurs actuelles sauvegardées avant.
7. **Bascule** (fenêtre courte, pas encore de public) : déploiement Production Vercel avec les nouvelles variables, tests de fumée en lecture seule, vérification des webhooks (§8).
8. **Après bascule** : ancien projet conservé 30 jours en lecture seule puis dernier dump et mise hors service sur ta décision.

## 8. Configuration par environnement

| Domaine | Différence à reproduire ou à ne pas copier |
| --- | --- |
| Supabase Auth | à recréer à la main dans le nouveau projet (non lisibles par les outils) : fournisseurs Google et Apple (mêmes identifiants client que la Production actuelle, sinon les comptes liés ne se reconnectent pas), URL du site et redirections (`lyann.app`, schéma de l'application), SMTP et modèles d'e-mails, durée de vie du JWT, politique de mots de passe (protection contre les mots de passe compromis, aujourd'hui désactivée), limites de débit, confirmation d'e-mail |
| Storage | 13 buckets, limites et types MIME ; politiques ; les objets ne sont pas importés (aucun fichier réel hors éventuels comptes confirmés réels) |
| Realtime | publication `supabase_realtime` : `messages`, `notifications` |
| Secrets Vercel (Production `lyan`) | présents : `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_EVENT_DESTINATION_SECRET`, `STRIPE_PAYMENTS_INTAKE`, `STRIPE_LIVE_ENABLED`, `APNS_*`, `CRON_SECRET`, `MODERATION_WORKER_SECRET`, `OPENAI_API_KEY`, `LYANN_AI_API_KEY`, `SUPABASE_*`. Valeurs **non lues** ; nature Test/Live à confirmer par toi. Absents mais lus par le code : voir étape 6 |
| Webhooks et Stripe | le point d'accès Live pointe sur `lyann.app` : l'adresse ne change pas, donc le secret reste valable ; **aucune modification Stripe**. À vérifier côté Stripe (consultation) : événements abonnés = ceux listés dans `docs/PRODUCTION_READINESS.md` §4, et destination v2. Le lien du compte Connect Live (1) est à rétablir après la bascule |
| Applications natives | les builds iOS/Android embarquent l'URL du projet : si des builds visent la Production, ils doivent être refaits pour le nouveau projet (aucun public à ce jour) |

## 9. Risques et décisions

| Risque | Parade |
| --- | --- |
| Perte de comptes réels (hachés, identités Apple/Google) | classification des 10 comptes par toi ; migration individuelle optionnelle (`auth.users`, `auth.identities`, `profiles`) pour ceux à garder |
| Paiement réel pris pour du Test | vérification Stripe Live avant tout (§1) |
| Garde-fous Production désactivés par un nouvel ID | §5 : constante unique, ancien ID en liste d'interdits, tests |
| Objets hors `public` oubliés (déclencheur Auth, Storage) | script dédié + empreintes `triggers`, `storage_triggers`, `policies`, `storage_buckets` |
| Fonctions de test exécutables en Production (`lyann_set_entitlement_test`, `lyann_issue_test_invoice`, tables `lyann_entitlement_test_*`) | actuellement inaccessibles à `anon` et `authenticated` sur Staging ; à surveiller dans l'empreinte, indicateurs de test absents de Vercel Production |
| Configuration Auth oubliée | liste §8 cochée avant la bascule |
| Plan gratuit : projet en pause, pas de sauvegarde | passage Pro avant tout |
| Fenêtre de bascule | pas de public ; variables Vercel remplacées en une fois |

**Retour arrière.**
- *Avant la bascule* : rien à défaire en Production ; supprimer le nouveau projet ou le laisser.
- *Après la bascule, avant toute donnée réelle* : Vercel « rollback » vers le déploiement précédent (les variables d'un déploiement sont figées avec lui, il pointe donc sur l'ancien Supabase, resté intact) ; remettre les variables sauvegardées ; l'ancienne Production n'a jamais été modifiée. Les données écrites dans le nouveau projet entre-temps sont perdues (acceptable avant lancement).
- *Après des paiements Live* : pas de retour arrière de base ; correction en avant uniquement.
- Critères d'arrêt : une empreinte non conforme, un parcours en échec, un webhook Live non reçu.

**Décisions attendues de toi**
1. Option A (nouveau projet, plan Pro) ou B (sur place) ?
2. Lesquels des 10 comptes externes sont réels et à conserver ? (les autres sont traités comme des comptes de test)
3. Confirmation Stripe Live que les 7 paiements sont des paiements Test.
4. Autorisation de lancer le dump Production en lecture seule + téléchargement Storage + export Vercel (étape 1).
5. Des builds natifs ciblent-ils la Production actuelle ?
