# Préparation de la nouvelle Production — informations manquantes

Date : 2026-11-20. **NO-GO conservé.** Rien n'a été créé, modifié ou supprimé en Production, Stripe Live, Vercel, DNS ou sur une branche distante.
Complète `PRODUCTION_REBUILD_PLAN.md` et `PRODUCTION_REBUILD_STEPS_1_3.md`. Aucun secret ni adresse e-mail ci-dessous.

## 1. Les 2 objets Storage privés manquants

Constat (lecture SQL sur l'ancienne Production) : bucket `chat-attachments`, 2 objets du 2026-10-13 (un PDF de 51 521 octets, une image JPEG de 1 381 008 octets), **propriétaire : le compte externe U02**. La conversation référencée n'existe plus dans `conversations`. Ils n'ont d'utilité que si U02 est conservé (voir §2).

Accès autorisé préparé : `scripts/backup-private-storage.js` (lecture seule : liste + GET, aucun SQL, aucune écriture).
- La clé service-role est lue dans la variable `LYANN_OLD_SERVICE_ROLE_KEY` (session de terminal) ou dans le Trousseau macOS (service `lyann-old-production-service-role`, compte `service_role`). Jamais en argument, jamais affichée.
- Le script refuse toute clé qui n'est pas une `service_role` de l'ancien projet, refuse tout autre bucket, écrit hors dépôt en 0600, produit un manifeste SHA-256.
- À faire par vous (une fois) : copier la clé depuis le tableau de bord Supabase (Réglages > API) puis `security add-generic-password -s lyann-old-production-service-role -a service_role -w` (la valeur est demandée de façon interactive). Ensuite : `node scripts/backup-private-storage.js --dry-run`, puis sans option. Après usage : supprimer l'entrée du Trousseau.
- Alternative sans clé : télécharger les 2 fichiers depuis le tableau de bord Supabase (Storage > `chat-attachments`) ; je calcule ensuite leurs SHA-256 et les compare aux tailles ci-dessus.
- Statut : **script prêt, non exécuté** (aucune clé fournie, je n'en ai pas cherché).

## 2. Inventaire anonymisé des 10 comptes externes

Pseudonymes `Uxx` = numéro de ligne du CSV local `external-accounts-20261120-1714.csv` (trié par date de création) ; l'identité réelle n'est que dans ce fichier local 0600. Dates en UTC. Tous ont `account_type = real`, rôle `USER`, e-mail confirmé, aucun profil pro ni KYC validé, tous avec un Connect « PENDING » ou sans compte. Aucun jeton de notification Android n'existe (voir §4).

| Pseudo | Auth | Créé | Dernier accès | Profil (nom/tél/ville/bio) | Conversations | Paiements | Missions | Appareils iOS (APNs) | Fichiers | Priorité indicative |
|---|---|---|---|---|---|---|---|---|---|---|
| U01 | e-mail | 09-04 | 11-10 | oui/non/non/non | 4 | 4 (Test) | 3 client, 1 pro | production + sandbox | 1 | Forte : actif récemment |
| U02 | e-mail | 09-06 | 10-24 | oui/oui/oui/oui | 12 | 7 (Test) | 2 client, 5 pro | production + sandbox | 6 | Forte : le plus actif, Connect Test **et Live** |
| U03 | Google | 09-09 | 10-10 | oui/non/non/non | 2 | 1 (Test) | 1 client | — | 0 | Moyenne |
| U04 | e-mail | 09-22 | 09-25 | oui/oui/oui/oui | 8 | 1 (Test) | 1 pro | sandbox | 3 | Moyenne : inactif depuis septembre |
| U05 | e-mail | 09-25 | 10-12 | oui/non/non/non | 4 | 0 | 0 | — | 0 | Faible |
| U06 | Google | 10-09 | 10-09 | oui/non/non/non | 2 | 1 (Test) | 1 client | — | 0 | Faible |
| U07 | Google | 10-14 | 10-14 | oui/oui/oui/oui | 1 | 0 | 0 | — | 1 | Moyenne : profil complet, 8 favoris |
| U08 | e-mail | 10-19 | 10-22 | oui/non/oui/oui | 1 | 0 | 0 | production | 0 | Moyenne : appareil de production |
| U09 | e-mail | 10-20 | 10-20 | oui/non/oui/non | 2 | 0 | 0 | — | 0 | Faible |
| U10 | Apple | 10-23 | 10-23 | oui/non/non/non | 2 | 0 | 0 | — | 0 | Faible |

Lecture :
- **Aucun compte ne porte d'argent réel** : les 7 paiements sont Stripe Test. Conserver un compte ne conserve que son identité, pas son historique de missions.
- Seul U02 a un compte Connect Live ; l'onboarding Stripe vit chez Stripe, indépendant de Supabase. Si U02 n'est pas migré, le lien en base disparaît (il se recrée à la prochaine connexion Stripe).
- Si vous choisissez de migrer : seulement `auth.users`, `auth.identities` et la ligne de profil (hachages conservés, liens Google/Apple conservés), **sans** missions, paiements, conversations, favoris, ni jetons de notification (ils référencent l'ancien identifiant d'appareil).
- À trancher par vous : conservés = ____ ; abandonnés = ____. Rien n'est supprimé en attendant.

## 3. Nouveau projet Supabase Pro — ce qui est prêt, ce qui n'est pas lancé

Validé : la préparation. Non lancé : toute création payante.
- Vous : passer l'organisation `yoyoonthetrack's Org` en Pro (Billing du tableau de bord). Cette étape n'existe pas dans les outils dont je dispose.
- Je pourrai ensuite : relancer le calcul de coût (`get_cost`), vous afficher le montant, attendre votre accord explicite, puis créer le projet (`create_project`) avec : nom `lyann-production`, région `eu-central-1`, même organisation. Je ne crée rien avant ce feu vert.
- Après création : attendre `ACTIVE_HEALTHY`, relever URL, clé publique (anon/publishable). La clé service-role et le mot de passe de base sont à récupérer par vous dans le tableau de bord (Réglages > API et > Base de données > réinitialiser le mot de passe), puis à ranger dans le Trousseau ; je ne les lis jamais depuis un fichier ou un journal.
- Socle à appliquer : dump du schéma `public` de Staging avec ACL + compléments listés dans `PRODUCTION_REBUILD_PLAN.md` (déclencheur `on_auth_user_created`, buckets, politiques Storage, publication Realtime) + données de référence en liste blanche + utilisateur support + OWNER admin, puis contrôle d'empreinte `scripts/sql/schema-fingerprint.sql` (écart nul attendu).
- Rien ne pointe vers ce projet tant qu'il n'est pas validé.

## 4. Versions réellement distribuées : ce qui est établi, ce qui ne l'est pas

**Non vérifiable depuis ce poste** : App Store Connect, TestFlight et Google Play Console exigent une session ou une clé de votre compte (aucune clé API Apple ou Google n'est présente ici, aucun outil de publication installé). Je n'ai pas piloté votre navigateur ni votre session.

Indices locaux, sans valeur de preuve :
- Les IPA `ios-1.0-10` (build 10) et `ios-1.0-11` (build 11), générés les 20 et 21 octobre, sont signés avec un profil **App Store** (aucun appareil enregistré, APNs `production`) et pointent par défaut vers la Production actuelle. Ils sont donc **éligibles** à TestFlight ou à l'App Store, sans qu'on sache s'ils y ont été envoyés. Les TestFlight 1.0 (12) et 1.0 (13) cités dans `rc-final-go-no-go.md` sont des builds **Staging** (backend `staging.lyann.app`).
- Android : quatre AAB `release` (1.0-11 à 1.0-14, 21 octobre). Aucune trace locale d'envoi à Google Play ; un autre AAB (backend Staging, `versionCode` 1) était noté « signé, non envoyé » dans `rc-final-go-no-go.md`.
- Base Production : seuls des appareils **iOS** se sont enregistrés pour les notifications (8 jetons : 5 en APNs production, 3 en sandbox, du 2026-10-19 au 2026-11-01 ; 3 comptes externes ont un jeton de production). **Aucun appareil Android**. Cela suggère un usage très restreint, pas une distribution publique prouvée.

Accès à fournir pour une vérification exacte (lecture seule), au choix :
1. `scripts/store-versions-readonly.js` (prêt, testé uniquement sans identifiants) avec :
   - Apple : clé API App Store Connect au rôle le plus faible (Développeur suffit pour lire) -> `LYANN_ASC_KEY_ID`, `LYANN_ASC_ISSUER_ID`, `LYANN_ASC_KEY_FILE` (chemin du .p8 hors dépôt, supprimable ensuite).
   - Google : compte de service avec la seule permission « Afficher les informations de l'application » -> `LYANN_PLAY_SA_FILE`.
   Sortie : versions App Store et leur état (en vente, en révision...), builds TestFlight (état interne/externe, expiration), groupes bêta (lien public activé ou non, nombre de testeurs, sans e-mail), pistes Google Play (production, ouvert, fermé, interne, codes de version, état). Aucun envoi, aucune modification ; Google exige d'ouvrir puis de supprimer une « edit » temporaire.
2. Ou : vous collez ici trois captures/exports : App Store Connect > Distribution > état de la version ; TestFlight > Builds + Groupes (lien public) ; Play Console > Versions > Production / Test ouvert / Test fermé / Test interne.

Règle de décision (la vôtre) : si **aucune version n'est « Prête à la vente » / en piste Production**, et que le TestFlight n'a pas de lien public, les anciens builds peuvent être remplacés ; la bascule web n'a alors pas besoin d'attendre l'approbation des stores (builds de test installés directement) et l'étape 3 se simplifie fortement.

## 5. Configurations iOS et Android pour le futur identifiant Supabase

Les applications actuellement distribuées ne sont pas touchées. Constats lecture seule :
- **Les fichiers natifs ne contiennent aucune référence Supabase** : `Info.plist` (schéma d'URL `app.lyann.dom`), `AndroidManifest.xml` (même schéma), entitlements, `capacitor.config.json` (appId `app.lyann.mobile`, aucun `server.url`). Il n'y a **rien à changer dans les projets Xcode et Android** pour la nouvelle référence, hors numéros de version.
- La référence vit uniquement dans le **code web embarqué** (`www`, copié dans `ios/App/App/public` et `android/.../assets/public`) : 5 fichiers d'exécution (`api-client.js`, `lyann-runtime-config.js` avec l'URL et la clé anon publique, `shared-html-build.js`, `payout-account.js`, `api/server.js`), 5 garde-fous, 3 scripts d'exploitation. Inventaire exact et classement : `node scripts/inventory-production-ref.js` (lecture seule ; 33 tests, 30 scripts Staging et 21 fichiers SQL/doc sont aussi classés).
- Plan de modification, **à faire une seule fois, sur une branche locale de préparation, jamais sur `main`**, une fois la nouvelle référence connue et le projet validé :
  1. RUNTIME : nouvelle URL, nouvelle réf, nouvelle clé anon (publique) dans les 5 fichiers.
  2. GUARD : la nouvelle réf devient « Production » ; l'ancienne réf est ajoutée à la liste interdite pour Staging.
  3. OPS : repointer sauvegarde et scripts de bascule sur le nouveau projet.
  4. TEST : ajuster les valeurs de référence ; STAGING, SQL, docs : inchangés.
  5. Numéros de version : iOS `CURRENT_PROJECT_VERSION` doit dépasser le dernier build envoyé à App Store Connect (le projet est à 15 ; à confirmer par la vérification §4) ; Android `versionCode` strictement supérieur au plus haut code déjà envoyé à Google Play (le fichier `build.gradle` indique 1 alors que les AAB sont nommés 1.0-11 à 1.0-14 : à confirmer).
  6. Reconstruire : `node build_mobile.js`, puis `npx cap sync`, puis archive iOS et AAB Android signés.
- Vérification d'un build : `www/lyann-native-build.json` (empreinte) + recherche de l'ancienne réf dans l'IPA/APK/AAB (aucun résultat attendu hors liste « interdite »).
- Côté fournisseurs d'identité (hors code, à préparer avec la nouvelle réf) : Google Cloud : ajouter `https://<nouvelle-réf>.supabase.co/auth/v1/callback` aux URI de redirection autorisées ; Apple (identifiant de service) : ajouter ce même domaine et cette URL de retour ; Supabase Auth : URL du site `https://lyann.app`, redirections `https://lyann.app/**`, `https://admin.lyann.app/**`, `app.lyann.dom://**`.
- Point ouvert : un **build de validation natif** contre le nouveau projet, avant qu'il devienne « Production » dans le code, n'est pas possible avec l'injection actuelle (elle n'accepte que des origines Staging). Deux options : (a) valider d'abord le web (Preview Vercel) puis construire directement les builds finaux sur la branche de préparation et les tester en distribution interne ; (b) ajouter une origine de validation autorisée (par exemple un sous-domaine dédié, ce qui touche le DNS : à votre accord). Je recommande (a).

## Ce dont j'ai besoin pour avancer
1. La vérification des stores (§4, option 1 ou 2).
2. La liste des comptes à conserver (§2).
3. Le passage en Pro (§3) puis votre feu vert écrit sur le coût.
4. La clé de l'ancien projet pour les 2 objets privés (§1), ou leur téléchargement manuel, ou leur abandon.
