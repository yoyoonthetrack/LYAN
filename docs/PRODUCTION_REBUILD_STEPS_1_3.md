# Reconstruction Production (Option A) — Étapes 1 à 3

Date : 2026-11-20. Statut : **NO-GO conservé**. Aucune ressource Production, Stripe Live, domaine ou branche distante modifiée.
Ce document ne contient aucun secret ni adresse e-mail. Les détails nominatifs sont dans des fichiers locaux 0600 hors Git.

## Étape 1 — Sauvegarde (terminée, sauf un point)

| Élément | Résultat | Emplacement (hors Git, 0600) |
|---|---|---|
| Base PostgreSQL (`pg_dump -Fc`) | OK, 948 990 octets, 1283 entrées, 124 tables de données | `~/Developer/lyann-releases/backups/production-20261120-1714.dump` (+ `.sha256`) |
| SHA-256 du dump | `1f208978e7ba197f2d678bf10e8cad40ac513da966bc1b2e549e6211f669d656` | idem |
| Test de restauration | OK sur PostgreSQL 17 local jetable : 63 tables, comptages identiques à Production sur les 31 tables non vides ; seules 4 erreurs attendues (schéma `extensions` existant, `supabase_vault` indisponible, `vault.secrets`) | cluster temporaire supprimé |
| Storage public | 53/55 objets, taille et SHA-256 vérifiés | `production-storage-20261120-1714/MANIFEST.json` |
| Storage privé `chat-attachments` | **2 objets non sauvegardés** (clé service-role nécessaire) | — |
| Inventaire Vercel (projet `lyan`) | noms, cibles, types, dates ; valeurs uniquement pour les variables `plain` courtes | `vercel-lyan-inventory-20261120-1714.json` |
| 10 comptes externes | liste complète | `external-accounts-20261120-1714.csv` |
| 7 paiements | liste complète | `payments-20261120-1714.csv` |

### Limites de la sauvegarde (à connaître)
- `pg_dump` ne couvre pas : fichiers Storage, réglages Auth du tableau de bord (providers, URLs, SMTP, modèles, JWT, politique de mot de passe), Vault, variables Vercel, Stripe. ACL non sauvegardées (`--no-acl`) : elles viennent du schéma Staging.
- **Vercel** : les 18 variables Production sont de type `sensitive` (écriture seule). Leurs valeurs ne sont pas récupérables ni par CLI ni par API. Elles doivent être re-fournies depuis les sources d'origine (Stripe, Apple APNs, OpenAI, Supabase, génération de nouveaux secrets internes). **Ne jamais écraser une variable sensible Production sans avoir la valeur d'origine** ; celles que nous ne changeons pas (Stripe) restent en place.
- Les anciens déploiements Vercel gardent leur propre copie des variables : un rollback Vercel ne dépend donc pas de ces valeurs.

### Méthode de restauration documentée
1. Vérifier `shasum -a 256` du dump contre le `.sha256`.
2. PostgreSQL 17 jetable (`initdb`, socket Unix seulement, pas de TCP), créer les rôles Supabase (`anon`, `authenticated`, `service_role`, `authenticator`, `supabase_admin`, `supabase_auth_admin`, `supabase_storage_admin`, `dashboard_user`), base vide, puis `pg_restore --no-owner --no-acl`.
3. Erreurs attendues uniquement : schéma `extensions` existant, `supabase_vault` indisponible, `vault.secrets` manquante.
4. Comparer les comptages avec l'inventaire. Supprimer le cluster après usage (contient des données personnelles).
5. Restauration d'un fichier Storage : ré-envoi de l'objet du manifeste vers le même bucket/chemin.

### 10 comptes externes (masqués ; détail dans le CSV)
| # | Fournisseur | Créé | Dernière connexion | Demandes | Missions (client/pro) | Paiements | Messages | Connect |
|---|---|---|---|---|---|---|---|---|
| 1 | e-mail | 2026-09-04 | 2026-11-10 | 4 | 3 / 1 | 4 | 25 | test |
| 2 | e-mail | 2026-09-06 | 2026-10-25 | 3 | 2 / 5 | 7 | 67 | test + **live** |
| 3 | Google | 2026-09-09 | 2026-10-10 | 1 | 1 / 0 | 1 | 5 | — |
| 4 | e-mail | 2026-09-22 | 2026-09-25 | 3 | 0 / 1 | 1 | 18 | test |
| 5 | e-mail | 2026-09-25 | 2026-10-12 | 0 | 0 / 0 | 0 | 5 | — |
| 6 | Google | 2026-10-10 | 2026-10-10 | 1 | 1 / 0 | 1 | 6 | — |
| 7 | Google | 2026-10-14 | 2026-10-14 | 0 | 0 / 0 | 0 | 0 | — |
| 8 | e-mail | 2026-10-20 | 2026-10-22 | 1 | 0 / 0 | 0 | 1 | — |
| 9 | e-mail | 2026-10-20 | 2026-10-20 | 0 | 0 / 0 | 0 | 4 | — |
| 10 | Apple (relais) | 2026-10-23 | 2026-10-23 | 0 | 0 / 0 | 0 | 0 | — |

Aucun n'a de profil pro. La nature réelle de ces comptes (testeurs, proches, vrais utilisateurs) est à confirmer par vous à partir du CSV. Seul le compte 2 possède un compte Connect Live (aucun paiement Live associé).

### 7 paiements
Tous `livemode=false` selon les événements webhook Stripe (donc **Stripe Test, aucun argent réel**), total 1 465,79 EUR, 7 PaymentIntent distincts.
6 sont `TRANSFERRED` (missions terminées). **1 est `SUCCEEDED` / `PENDING_VALIDATION`** (154,50 EUR, mission `AGREED`, client = compte 2, pro = compte 4) : fonds de test retenus, rien à régler en réel.

## Étape 2 — Préparation de la nouvelle Production (rien n'est créé)

### 2.1 Prérequis et coût
- L'organisation Supabase est sur le plan **Free** : maximum 2 projets actifs (Production + Staging déjà actifs). Créer un 3e projet est impossible sans passer l'organisation en **Pro** (ou mettre Staging en pause, déconseillé). L'outil de coût renvoie 0 car il ne tient pas compte de ce plafond.
- Coût indicatif à confirmer sur la page de facturation Supabase : Pro ≈ 25 USD/mois (inclut un crédit calcul d'environ 10 USD couvrant un projet Micro) + environ 10 USD/mois par projet Micro supplémentaire (Staging compris). Ordre de grandeur : **35 à 45 USD/mois**.
- Le passage Pro apporte aussi : sauvegardes quotidiennes managées, protection contre les mots de passe compromis (Auth), pas de mise en pause automatique. À activer de toute façon pour une vraie Production.
- Région à garder : `eu-central-1` (identique à l'actuelle, donnée UE). À noter : les fonctions Vercel sont en `iad1` (USA Est) alors que la base est en Europe : latence évitable, à corriger par `regions: ["fra1"]` dans `vercel.json` lors de la bascule (décision à valider, non bloquante).
- Accès nécessaires de votre part : mot de passe base du nouveau projet (je le stocke dans le Trousseau macOS), clé service-role du nouveau projet, clés/secrets d'origine pour les 18 secrets Vercel si on crée un nouveau projet Vercel (inutile si on garde le projet `lyan`).

### 2.2 Corrections de sécurité encore nécessaires
- Le schéma Staging inclut déjà les durcissements 90 à 97 et 99 à 106. À rejouer **après** le socle : la proposition `97b_existing_function_exposure_PROPOSAL.sql` (exposition de fonctions existantes), à valider séparément.
- Exclure du socle les objets réservés aux tests Staging (fonctions et données QA) : liste obtenue par la comparaison d'empreinte (`scripts/sql/schema-fingerprint.sql`) ; à relire avant création.
- Auth : protection mots de passe compromis (Pro), confirmation e-mail active, URLs de redirection limitées à `lyann.app`, `admin.lyann.app` et au schéma natif `app.lyann.mobile`, durée JWT identique à l'actuelle.
- Relancer les conseillers sécurité/performance Supabase sur le nouveau projet avant toute bascule.

### 2.3 Stratégie pour les comptes externes (décision requise)
- **Option 1 (recommandée si ce sont des testeurs/proches) — ne rien migrer** : ils se réinscrivent. Base réellement propre, aucune dépendance au Stripe Test (aucun lien Connect ni paiement).
- Option 2 — migrer uniquement `auth.users`/`auth.identities` + profils des comptes à conserver (hachages de mots de passe conservés ; Google/Apple restent liés au même `sub`) sans leurs missions/paiements Test. Possible sur liste blanche, mais ces comptes portent des profils/identifiants Connect Test : à nettoyer.
- Dans les deux cas : le compte 2 a un compte Connect Live, son onboarding Stripe Live **n'est pas touché** (compte rattaché à la plateforme Stripe, pas à Supabase) mais le lien en base serait perdu s'il n'est pas migré. À vérifier avec vous avant de décider.
- Les sessions actuelles seront invalidées (nouveau secret JWT) : tout le monde se reconnecte.

### 2.4 Identifiant du nouveau projet (référence codée en dur)
L'ancienne référence `gzispjfoywklpqatjyop` est codée en dur à plusieurs endroits : `api-client.js` (`LYANN_PRODUCTION_SUPABASE_REF` / `_URL`), `lyann-runtime-config.js` (URL **et clé anon publique** Production), `shared-html-build.js`, garde-fous serveur (`isProductionSupabaseTarget`, `rejectPaymentWritesOnProductionFromDev`, `PRODUCTION_SUPABASE_REF` du règlement de litige), verrous de build/runtime, tests.
Plan : un seul commit après validation du nouveau projet : nouvelle réf = « Production », ancienne réf ajoutée à la liste « interdite pour Staging ». Avant ce commit, le nouveau projet est validé comme un environnement injecté (variables Vercel Preview + clés Stripe Test), donc sans toucher les garde-fous.

### 2.5 Configurations à recréer
- **Auth** : providers e-mail, Google (nouvelle URI de rappel `https://<nouvelle-réf>.supabase.co/auth/v1/callback` à ajouter dans Google Cloud), Apple (même chose dans l'identifiant de service Apple), SMTP, modèles d'e-mails, URL du site, URLs de redirection, politique de mots de passe. Capture d'écran/export manuel de l'ancien projet avant la bascule.
- **Storage** : 13 buckets (limites et types MIME), 23 politiques `storage.objects`, déclencheurs Storage ; ré-import des 53 objets publics du manifeste si pertinent (avatars/médias liés à des comptes non migrés : probablement inutile).
- **Realtime** : publication `supabase_realtime` (messages, notifications).
- **Données de référence** (liste blanche) : taxonomie, rôles/permissions admin, feature flags, réglages système, modération, déploiement des droits ; recréer l'utilisateur support (identifiant fixe) et l'OWNER admin.
- **Stripe (Live inchangé)** : l'endpoint webhook Live pointe vers `lyann.app` (Vercel), pas vers Supabase : aucune modification. Clés Live non touchées.
- **Vercel (projet `lyan`)** : variables à changer au moment de la bascule : URL Supabase, clé anon, clé service-role, mot de passe/URL de base, références Supabase. Manquantes à ajouter côté Production : `LYANN_CUSTOMER_FEE_REFUND`, `APNS_BUNDLE_ID`, `PUSH_AUTOMATIC_ENABLED`. À ne pas copier depuis Staging : `LYANN_RUNTIME=staging`, `STRIPE_TEST_AUTO_REFUND`, `PUSH_QA_*`, `LYANN_E2E_*`, `LYANN_STAGING_PUBLIC_ORIGIN`.
- **Point critique Vercel** : le projet `lyan` est relié à GitHub (dépôt `LYAN`, branche de production `main`). **Toute fusion/poussée sur `main` déploie automatiquement vers lyann.app.** Pendant la reconstruction : rien sur `main` ; la nouvelle référence se valide sur une branche/Preview ; la bascule finale est un déploiement volontaire.

### 2.6 Procédure de test (nouveau projet, avant bascule)
1. Créer le projet, appliquer le socle (schéma Staging + compléments), puis le contrôle d'empreinte : écart nul ou écart expliqué ligne par ligne.
2. Preview Vercel dédié (clés Stripe Test, nouvelle base) : inscription e-mail, Google, Apple ; création de demande ; devis ; paiement Stripe Test ; validation ; transfert ; messagerie temps réel ; envoi de pièce jointe ; notifications push ; accès administrateur.
3. Tests RLS négatifs (anonyme, utilisateur A vs B, rôle `service_role` hors serveur).
4. Conseillers Supabase sécurité/performance sans alerte critique.
5. Suite de tests du dépôt avec la nouvelle réf (après le commit de constante, sur branche).
6. Seulement ensuite : demande de GO explicite pour la bascule.

### 2.7 Retour arrière
- Ancien projet Supabase conservé intact et non modifié au moins 30 jours (en lecture seule logicielle côté Vercel après bascule).
- Retour : remettre les anciennes variables Supabase (URL/anon/service-role récupérables depuis l'ancien projet) et/ou rollback du déploiement Vercel (les anciens déploiements gardent leurs variables), puis annuler le commit de constante.
- Données créées sur le nouveau projet pendant la fenêtre : à exporter avant retour.
- Fenêtre de bascule recommandée : creux d'activité ; gel des écritures (mode maintenance) pendant la bascule.

## Étape 3 — Applications natives

Constats (lecture seule) :
- `capacitor.config.json` : `webDir: www`, aucun `server.url`. L'appli embarque donc le code web dans le binaire.
- L'**URL Supabase Production et sa clé anon publique sont codées en dur** dans `api-client.js` et `lyann-runtime-config.js`, donc embarquées. Les appels vers le backend (`backendOrigin`) passent par `https://lyann.app` : ils suivront la bascule Vercel, mais **les appels directs à Supabase (auth, temps réel, Storage, lectures) iront toujours vers l'ancien projet**.
- Builds publiés dans `~/Developer/lyann-releases` : iOS 1.0 (10, 11), Android 1.0 (11 à 14). Tous (IPA/APK vérifiés) contiennent la référence Production actuelle. Le projet iOS courant est à `CURRENT_PROJECT_VERSION = 15`.
- Le mécanisme de version minimale (`app-version-policy.js`, endpoint `/v1/app/version-policy`) est **inerte et absent de tous les binaires existants** : aucun build déjà publié ne peut être forcé à mettre à jour.

Conséquences :
- Après bascule, tout utilisateur d'un build existant resterait branché sur l'ancienne base : inscriptions et messages iraient sur l'ancien projet, invisibles du nouveau.
- **À reconstruire** : un nouveau build iOS et un nouveau build Android (nouvelle URL + nouvelle clé anon, avec le client de politique de version embarqué pour les futures migrations). La bascule web ne doit avoir lieu qu'une fois ces builds approuvés et publiés dans les stores, ou accepter l'indisponibilité temporaire des anciens builds.
- Les builds de test (TestFlight/APK internes) devront aussi être remplacés.
- Connexion Google/Apple natives : les identifiants OAuth (iOS/Android) restent valides, mais la nouvelle URI de rappel Supabase doit être déclarée (cf. 2.5).

Décision utile : quels builds sont actuellement **publiés publiquement** dans l'App Store et Google Play (et lesquels seulement en test) ?

## Décisions attendues
1. Confirmer le passage de l'organisation Supabase en Pro (coût indicatif 35–45 USD/mois) avant toute création.
2. Comptes externes : ne rien migrer (recommandé) ou liste blanche ?
3. Bascule web : après publication des nouveaux builds natifs, ou plus tôt avec les anciens builds temporairement déconnectés ?
4. Fournir une voie autorisée pour sauvegarder les 2 objets privés `chat-attachments` (clé service-role de l'ancien projet) ou accepter de les perdre.
5. Région Vercel `fra1` (non bloquant).
