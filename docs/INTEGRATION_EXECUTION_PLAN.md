# Intégration réelle : plan d'exécution et autorisations

Branche `integration/lyann-finalisation`. NO-GO public maintenu. Rien ici n'a été exécuté sur une base hébergée, sur Vercel ou sur Stripe.

## Ce qui est déjà prouvé en local (sans autorisation)

| Domaine | Preuve | Fichier |
| --- | --- | --- |
| Annonce : publication en attente, approbation, retrait administrateur, réapprobation, visibilité liste/carte, RLS de l'auteur | PostgreSQL 17 jetable chargé avec le schéma réel de la nouvelle Production | `tests/request-admin-withdrawal-sql.test.js` |
| Devis, jalons, avenants, plafond 1 000 €, frais, un seul paiement actif par jalon, verrou de devis, remboursements, litiges | idem | `tests/finance-real-schema-sql.test.js`, `tests/payment-amendment-lock.test.js`, `tests/post-transfer-*.test.js` |
| Versement Lyanneur en attente (compte Connect incomplet) : succès côté client, jalon `COMPLETED`, relance possible | tests de contrat serveur + client | `tests/release-pending-and-mission-scope.test.js` |
| Messagerie ↔ devis ↔ paiement : mission rattachée à l'annonce, contexte de devis par mission | idem | `tests/release-pending-and-mission-scope.test.js` |
| Worker de modération : route, authentification Bearer, cron, repli sans clé OpenAI (jamais publié) | route réelle + faux client service | `tests/moderation-worker-cron.test.js` |
| Porte Stripe Test sur la cible rebuild (fermée par défaut) | passerelle réelle | `tests/rebuild-stripe-test-optin.test.js`, `tests/rebuild-preview.test.js` |

Reproduire sur un clone propre : `npm ci && npm test && npm run test:unit` (PostgreSQL 17 en binaire, Chromium Playwright ; CI : `.github/workflows/unit-tests.yml`).

## Ce qui ne peut PAS être prouvé en local

- Stripe réel (PaymentIntent, Connect, webhooks signés, remboursements) : aucune clé Stripe n'est disponible ici ; aucune validation Stripe n'est revendiquée.
- Supabase hébergé : Auth, RLS sous vrai JWT, Storage, hook « Before User Created ».
- Rendu iPhone et Web sur la cible déployée.

## Migration 108

`108_request_admin_withdrawal.sql` (retour arrière : `108_request_admin_withdrawal_rollback.sql`). La nouvelle Production n'a pas d'historique de migrations (chargée depuis `production-schema-load.sql`) : 108 est le premier numéro libre. Une garde au début de la migration compare l'empreinte de `enforce_request_moderation()` à l'état attendu et s'arrête sans rien modifier si une autre migration l'a changée. Sans 108 déployée, le serveur répond 409 avec un message explicite au lieu d'un faux succès.

## Porte Stripe Test (cible rebuild)

Par défaut, `/v1/payments/*` et les webhooks répondent 403 `REBUILD_PAYMENTS_DISABLED`. Pour un essai, définir (scope Preview du projet `lyann-rebuild-preview` uniquement) :

- `LYANN_REBUILD_STRIPE_TEST=enabled` (seule valeur acceptée) ;
- `STRIPE_SECRET_KEY` (`sk_test_…`), `STRIPE_PUBLISHABLE_KEY` (`pk_test_…`), `STRIPE_WEBHOOK_SECRET` (`whsec_…`) ;
- `STRIPE_LIVE_ENABLED` absent ou `false`.

Le build refuse tout autre cas (clé Live, clé de test manquante, webhook absent), la passerelle aussi, et le webhook exige une signature. Retirer `LYANN_REBUILD_STRIPE_TEST` referme tout.

## Worker de modération et cron

- Vercel n'exécute les crons que sur les déploiements de **production** : le projet Preview ne déclare aucun cron et n'en exécuterait aucun. `vercel.json` (projet de production) déclare `/v1/internal/moderation/run` toutes les minutes : un rythme à la minute exige un plan Vercel Pro.
- La route accepte GET et POST avec `Authorization: Bearer <CRON_SECRET>` (envoyé par Vercel quand `CRON_SECRET` existe) ou `<MODERATION_WORKER_SECRET>`. Aucun secret configuré : tout est refusé.
- Sans `OPENAI_API_KEY`, aucune annonce n'est publiée par le worker : elle reste `pending`. L'approbation manuelle passe par la console propriétaire.
- Pour la Preview : déclenchement manuel par `POST /v1/admin/ops/moderation/run-once` depuis la console administrateur (permission `moderation.manage`), sans secret de worker. Alternative : un déclencheur externe (planificateur) appelant la route du worker avec `MODERATION_WORKER_SECRET`.

## Plan d'exécution et autorisations (à accorder en bloc)

| # | Autorisation | Contenu exact | Dépend de |
| --- | --- | --- | --- |
| A | Lecture seule hébergée | Contrôle du catalogue : empreinte de `enforce_request_moderation()` = valeur de la garde ; absence de `admin_withdraw_request` | rien |
| B | Migration 108 sur `bmbmdnytctdxktwjmmqn` | Appliquer `108_request_admin_withdrawal.sql` (transaction unique, garde d'ordre, retour arrière fourni) | A |
| C | Redéploiement Preview `lyann-rebuild-preview` | `LYANN_AUTHORIZE_REBUILD_PREVIEW=1 sh scripts/deploy-rebuild-preview.sh` depuis le SHA final ; ajouter l'URL exacte à la liste de redirection Auth | B |
| D | Comptes synthétiques hébergés | 2 comptes `…@example.invalid`-like créés par vous (ou autorisation de créer 2 comptes QA via un chemin compatible avec le hook OWNER-only) : A = demandeur, B = Lyanneur | C |
| E | Annonces / modération | Approuver via la console propriétaire l'annonce de test (jamais `3a11a22e…`) ; tester retrait et réapprobation | B, C, D |
| F | Stripe Test | Clés test isolées + `LYANN_REBUILD_STRIPE_TEST=enabled` (scope Preview) ; compte Connect de test pour B ; endpoint de webhook de test vers `<URL Preview>/v1/webhooks/stripe` avec les événements : `payment_intent.succeeded`, `payment_intent.payment_failed`, `payment_intent.processing`, `payment_intent.requires_action`, `charge.refunded`, `charge.dispute.created|updated|closed`, `transfer.reversed`, `account.updated` | C, D |
| G | Worker | `OPENAI_API_KEY` + `MODERATION_WORKER_SECRET` en Preview (ou rester en approbation manuelle) | C |
| H | iPhone | Nouvelle build iOS sur la Preview (clé et URL de la cible), Auth `app.lyann.dom://google-auth` à autoriser | C |

### Parcours de test une fois A à F accordés

1. Publier (compte A) → statut « en attente » ; approuver (console) → visible en liste et carte pour le compte B ; retirer → disparaît partout, y compris pour A ; réapprouver.
2. Message A → B, devis de B (jalons ≤ total, > 0 €), acceptation par A ; avenant : devis gelé hors avenant.
3. Paiement du jalon (carte test `4242 4242 4242 4242` ; refus `4000 0000 0000 9995` ; 3-D Secure `4000 0027 6000 3184`) ; webhook reçu, statut `SUCCEEDED`.
4. Travail livré, validation par A ; compte Connect de B incomplet → « Validation enregistrée », statut `VERSEMENT_LYANNEUR_EN_ATTENTE` ; Connect complété → relance, `TRANSFERRED`.
5. Remboursement partiel puis total, litige simulé (`charge.dispute.created`), notifications associées.

### Point bloquant à décider pour F

La Preview est protégée par Vercel (Deployment Protection) : Stripe ne peut pas livrer un webhook sur une URL protégée sans exception. Options (décision de votre part ; aucune n'est faite) : (1) désactiver la protection du seul projet `lyann-rebuild-preview` pendant l'essai ; (2) utiliser le secret « Protection Bypass for Automation » (écarté jusqu'ici) ; (3) tester les webhooks en local avec la CLI Stripe contre un serveur lancé sur votre Mac avec les mêmes variables. Sans l'une d'elles, les étapes 3 à 5 ne peuvent pas être confirmées.
