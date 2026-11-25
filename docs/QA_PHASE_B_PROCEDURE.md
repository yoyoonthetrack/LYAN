# Phase B — procédure groupée des actions hébergées (QA, Stripe Test)

Cible hébergée unique : nouvelle Production `bmbmdnytctdxktwjmmqn`. Hors de portée : ancienne Production, Staging, DNS, `lyann.app`.
## Statut d'exécution (25 nov. 2026, après autorisation)

| Étape | Statut |
| --- | --- |
| 0. Contrôles en lecture seule | fait |
| 1. Migration 108 | **appliquée** : empreinte `692bace0…`, `admin_withdraw_request` présente (droits `postgres` et `service_role`), 2 annonces toujours `pending`, aucune donnée touchée |
| 2a. Comptes QA par l'API d'administration, crochet intact | **faite** : 2 comptes (`qa.demandeur@example.test`, `qa.lyanneur@example.test`, adresses synthétiques non distribuables), confirmés, profils `USER`, aucun administrateur ; connexion par mot de passe vérifiée ; l'empreinte du crochet reste `89a1a6db…`, `disable_signup` reste `true` |
| 2b. Fenêtre QA restreinte | **non utilisée** : la création par l'API d'administration n'est pas passée par le refus du crochet (sans modification) |
| 3. Backend de test et Stripe Test | prêt, **non lancé** : attend les clés `sk_test_` / `pk_test_` |
| 4. Build iOS | **construit** (copie isolée `/Users/mac/Developer/lyann-ios-qa`, simulateur compilé), installation sur l'iPhone à lancer depuis Xcode |

Le reste du document décrit la procédure et le retour arrière de chaque étape.


## 0. Constat hébergé (lecture seule, 25 nov. 2026)

| Contrôle | Résultat |
| --- | --- |
| Auth publics (`verify-new-production-auth.js --phase locked`) | PASS : e-mail + Google ; `disable_signup=true` ; confirmation e-mail exigée ; SAML faux |
| Empreinte du crochet `hook_before_user_created_owner_only` | `89a1a6dbb18dd186ef35e280494196fd` (= état OWNER-only d'origine, = cible du retour arrière) |
| `public.lyann_qa_signup_allowlist`, drapeau `qa_signup_enabled` | absents (rien d'installé) |
| `enforce_request_moderation()` | empreinte `02f1cd7fb3a5cc605511ed4b9ea4d518` (= attendue par 108), déclencheur actif, `SECURITY DEFINER`, propriétaire `postgres` |
| `admin_withdraw_request(uuid)` | absente (108 non appliquée) |
| Dépendances de 108 | `lyann_is_service_role`, `lyann_public_intake_open`, `lyann_moderate_public_text`, `content_moderation_queue` : présentes |
| Données | 2 comptes (OWNER Google, support), 1 administrateur, 2 annonces (`3a11a22e…`, `c02361df…`) toutes deux `pending`, 1 conversation, 0 paiement |
| Catalogue | 115 tables publiques, toutes avec RLS ; extensions : pg_stat_statements, pg_trgm, pgcrypto, plpgsql, supabase_vault, unaccent, uuid-ossp |
| Scripts QA, lecture seule | rapport de périmètre : 0 compte QA, 2 comptes et 2 annonces hors périmètre ; `cleanup-qa-accounts.js` en simulation : 0 cible |
| Preview Vercel | non lisible depuis ici (pas de CLI Vercel ni de jeton, jamais récupéré). Aucun changement Vercel n'est nécessaire dans cette procédure |

## 1. Migration 108 (retrait d'une annonce approuvée par un administrateur)

- Environnement : `bmbmdnytctdxktwjmmqn`. Commande : `scripts/new-production-psql.sh -1 -f 108_request_admin_withdrawal.sql` (transaction unique).
- SQL exact : la garde `DO` (s'arrête sans rien changer si l'empreinte de `enforce_request_moderation()` n'est pas `02f1cd7f…` ou si `admin_withdraw_request` existe), puis `CREATE OR REPLACE FUNCTION public.enforce_request_moderation()` (seule la branche de retrait change), `CREATE OR REPLACE FUNCTION public.admin_withdraw_request(uuid)`, `REVOKE ALL … FROM PUBLIC, anon, authenticated`, `GRANT EXECUTE … TO service_role`.
- Données touchées : aucune (aucun `INSERT`/`UPDATE`/`DELETE` ; les 2 annonces restent `pending`).
- Retour arrière : `scripts/new-production-psql.sh -1 -f 108_request_admin_withdrawal_rollback.sql`. Prouvé sur base réelle : l'empreinte redevient `02f1cd7f…` et la fonction disparaît.
- Contrôles après : empreinte de `enforce_request_moderation()` = `692bace096cc7a997e1e1b8cc81940b1` ; `to_regprocedure('public.admin_withdraw_request(uuid)')` non nul ; droits d'exécution : `service_role` seul ; 2 annonces toujours `pending`.
- Risque : faible (deux fonctions, tests sur schéma réel : 35 passent).

## 2. Comptes QA (demandeur et Lyanneur), sans privilège administrateur

Identification : métadonnées `account_origin = lyann_qa` (posées à la création), seul critère de l'ensemble des scripts de nettoyage.

**2a. Tentative sans toucher au crochet (aucune modification Auth).**
`LYANN_QA_REQUESTER_EMAIL=… LYANN_QA_PROVIDER_EMAIL=… node scripts/qa/create-qa-accounts.js --execute`
(API d'administration Auth ; adresses fournies à l'exécution ; mots de passe aléatoires dans `~/.lyann-qa/credentials.json` en 0600 ; `email_confirm: true` ; aucun `app_metadata`.)

- Données créées : 2 lignes `auth.users`, 2 identités e-mail, 2 `profiles` (déclencheur `handle_new_user`, rôle `USER`).
- Si le crochet bloque aussi la création par l'API d'administration : Auth répond 403 « Les inscriptions ne sont pas ouvertes », **rien n'est créé**, le script le signale (`REFUSED_403`). On passe alors à 2b.

**2b. Seulement si 2a est refusée, et sur ton autorisation séparée** (fenêtre QA restreinte, fermée par défaut).
1. `scripts/qa/qa-signup-window.sh install --execute` : applique `production-qa-signup-allowlist.sql` (garde d'empreinte `89a1a6db…`, sinon arrêt) : crée `public.lyann_qa_signup_allowlist` (RLS, aucun droit client), le déclencheur de garde (refuse l'adresse OWNER et tout administrateur), remplace la fonction du crochet **sous le même nom** (l'URI Auth ne change pas ; le crochet n'est ni désactivé ni reconfiguré).
2. `qa-signup-window.sh add --execute` deux fois (invite masquée, validité 3 jours par défaut, 14 maximum).
3. `qa-signup-window.sh open --execute` : `qa_signup_enabled = on`.
4. Relancer 2a. Puis **immédiatement** `qa-signup-window.sh close --execute` et `clear --execute`. La connexion par mot de passe ne repasse pas par ce crochet.
- `disable_signup` reste `true` ; aucune inscription publique ; le propriétaire garde son chemin Google. Seules deux adresses nommées, non expirées, par e-mail ou Google, sont admises pendant la fenêtre.
- Retour arrière complet : `qa-signup-window.sh rollback --execute` (restaure la fonction d'origine, empreinte `89a1a6db…`, retire table et drapeau).

Test d'inscription d'un nouvel utilisateur (formulaire) : exige `disable_signup=false` temporaire, donc **hors de cette procédure** ; demande distincte si tu le veux.

## 3. Stripe Test et backend de test (local)

Pourquoi local : la Preview Vercel est protégée et l'application ne doit embarquer aucun contournement. Un backend sur le Mac, joint par l'iPhone sur le même Wi-Fi, n'exige ni déploiement ni changement Vercel ni secret hébergé.

- Backend : `node scripts/qa/hosted-qa-server.js --env-file ~/.lyann-qa/stripe-test.env --bind <IP privée du Mac> --execute`. Mode `rebuild` de la nouvelle Production uniquement ; la clé de service vient du Trousseau (jamais affichée, jamais dans un bundle) ; aucune clé IA, aucun secret de worker (le worker de modération reste inactif) ; refuse `0.0.0.0` et toute adresse publique.
- Webhooks : `scripts/qa/stripe-listen.sh 8787` (Stripe CLI en mode test, aucune exposition publique). Éprouvé ici : des événements **signés par Stripe** (`stripe trigger payment_intent.succeeded`) sont reçus par l'API locale et acceptés (200). Signature obligatoire, déduplication par identifiant d'événement, verrou transactionnel et clé d'idempotence par paiement : couverts par les tests.
- Conditions d'activation de Stripe Test (toutes requises, sinon `403 REBUILD_PAYMENTS_DISABLED`) : `LYANN_REBUILD_STRIPE_TEST=enabled`, `sk_test_`, `pk_test_`, `whsec_`, `STRIPE_LIVE_ENABLED` absent, aucune clé Live nulle part (`stripe-test-preflight.js`).
- **Ce qu'il me faut de toi** : les clés `sk_test_` et `pk_test_` de ton environnement de test (le Stripe CLI n'a qu'une clé restreinte). Saisie masquée : `scripts/qa/stripe-test-keys.sh`.
- Données créées côté Stripe : objets de test (PaymentIntents, comptes Connect Express de test). Ils ne se suppriment pas depuis LYANN ; ils vivent dans ton bac à sable.

## 4. iPhone

- Un nouveau build iOS de validation est nécessaire (autorisation distincte) : l'application doit viser le backend local. `scripts/qa/ios-qa-lan-plist.sh apply` ajoute, pour ce build seulement, `NSAllowsLocalNetworking` (réseau local uniquement) et la description de la permission « Réseau local ». `revert` restaure l'original ; un test vérifie que le fichier versionné ne les contient jamais.
- Build : `LYANN_MOBILE_BUILD=1 LYANN_E2E_BASE_URL=http://127.0.0.1:8787 LYANN_NATIVE_BACKEND_ORIGIN=<IP du Mac> …` (Bundle ID `app.lyann.mobile`, schéma `app.lyann.dom`, Supabase verrouillé sur `bmbmdnytctdxktwjmmqn` inchangés). Installation sur ton iPhone par Xcode, pas de distribution.

## 5. Modération manuelle

Publication → `pending` → décision par ton compte OWNER (centre de modération ; aucun worker). Les 2 annonces existantes ne sont jamais décidées : approuve **uniquement** les annonces préfixées « [QA] ». Le retrait après approbation exige la migration 108.

## 6. Retour arrière et nettoyage

1. Arrêter le backend local ; retirer `~/.lyann-qa/stripe-test.env` ; révoquer les clés de test si tu le souhaites.
2. Fenêtre QA (si installée) : `close`, `clear`, puis `rollback`.
3. Données QA : `scripts/qa/purge-qa-perimeter.sh` (simulation, lecture seule) puis `--execute` : supprime en une transaction les comptes `lyann_qa` et leurs dépendances (annonces, devis, jalons, paiements de test, conversations, notifications), annulée au moindre écart de comptage, refuse tout administrateur, le support et le propriétaire. Prouvé sur base réelle locale : après un parcours payé, seuls les comptes QA et leurs dépendances disparaissent ; les autres lignes sont identiques. Une suppression directe de compte est volontairement bloquée par les protections dès qu'il y a eu des messages ou un paiement.
4. Storage : objets éventuels des comptes QA (avatars, pièces jointes) à retirer par l'API Storage ; non couverts par la purge.
5. Migration 108 : conservable (utile à la modération) ou retour arrière ci-dessus.

## 7. Risques résiduels

- La création par l'API d'administration passe peut-être par le crochet : seule la tentative 2a le dira (sans effet si refusée).
- Le serveur local détient la clé de service de la future Production pendant les tests et écoute sur le réseau local : réseau de confiance seulement, arrêt dès la fin ; liaison refusée hors adresses privées.
- Pendant les tests, la future Production contient des lignes QA et des paiements de test jusqu'à la purge ; la purge supprime aussi ces lignes de paiement de test.
- Remboursements, annulations avec remboursement et litiges réels (H, I, J, K) restent désactivés par conception : à décider séparément.
- Notifications : seules les notifications dans l'application sont testées ; les notifications push restent coupées (aucune variable `PUSH_*`).
- OAuth Google côté iPhone et e-mails de confirmation : validés seulement sur l'hébergé, pendant ton passage.
- Android : bloqué (pas de JDK).

## Préflight avant les tests iPhone (backend local, annonces, historique financier)

- **Backend** : `scripts/qa/hosted-qa-server.js` lance `scripts/qa/gateway-entry.js` = la passerelle `api/index.js` devant l'application (jamais `api/server.js` seul).
  Seules les routes `/v1/*` répondent (pas de statique), origines : `capacitor://localhost`/`ionic://localhost` (opt-in `LYANN_REBUILD_NATIVE_ORIGINS=enabled`) et rien d'autre ;
  écritures `/v1/admin/**` refusées sauf décision de modération d'une annonce d'auteur QA hors liste protégée ; webhook signé exigé ; routes historiques 410 ; journal sans secret.
- **Annonces** : `node scripts/qa/qa-requests.js list` (identifiants exacts + auteurs) ; `approve|reject <id> [--execute]` seulement pour un auteur QA, annonce postérieure au compte, hors liste protégée
  (`3a11a22e-…`, `c02361df-…` jamais modifiables, même titrées « [QA] »).
- **Historique financier** : aucune purge automatique. `scripts/qa/export-qa-ledger.sh` (registre 0600 hors dépôt) puis `scripts/qa/purge-qa-perimeter.sh --execute --ledger <fichier>`.
  La purge refuse toujours un paiement non soldé ou un litige ouvert ; les objets Stripe Test (PaymentIntent, charge, transfert, compte Connect) subsistent : à rapprocher avec le registre.
