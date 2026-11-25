# Environnement de test métier LYANN

Deux niveaux. Le premier est local, jetable et déjà utilisable. Le second est hébergé et attend l'autorisation explicite du propriétaire.

## 1. Pile locale (aucune base hébergée)

PostgreSQL 17 jetable + PostgREST (vrai) + Auth de remplacement (Node) + `api/server.js` (vrai) + doublure Stripe (ou Stripe Test réel, voir §3).
Le schéma, les RLS, les RPC, le crochet « Before User Created » et le script d'attribution OWNER (`production-grant-owner.sql`) sont ceux de la production.

Installation (une fois) :

- PostgreSQL 17 : `LYANN_PG_BIN=/chemin/vers/postgresql@17/bin` si les binaires ne sont pas détectés.
- PostgREST ≥ 12 : binaire dans `~/.lyann-qa/bin/postgrest`, ou `LYANN_POSTGREST_BIN=/chemin/postgrest`.
- Playwright (Chromium + WebKit) : `npx playwright install chromium webkit`.

Commandes :

| Besoin | Commande |
| --- | --- |
| Parcours métier, modération, échanges, interface | `node --test tests/qa-local-*.test.js` |
| Garde-fous des scripts hébergés | `node --test tests/qa-hosted-scripts.test.js tests/qa-signup-allowlist-sql.test.js` |
| Pile manuelle (API sur 8787) | `node scripts/qa/local-server.js [--port N]` |

Les tests sont ignorés (et le disent) si PostgreSQL, PostgREST ou Playwright manquent.

### Ce que la pile locale ne prouve pas

- L'Auth locale n'est pas GoTrue : OAuth Google, e-mails de confirmation, Storage et Realtime ne sont **pas** couverts.
- La doublure Stripe n'est pas Stripe : elle prouve la logique LYANN (idempotence, signatures, montants, ordre des webhooks), pas la confirmation d'une banque.
- Les remboursements et annulations avec remboursement sont **désactivés dans le code par conception** : les scénarios H, I, J ne s'exécutent pas tant qu'une décision métier et une autorisation ne les rouvrent pas. Les remboursements faits hors LYANN sont seulement observés (constat d'audit).

## 2. Comptes QA

- Aucun compte QA n'est administrateur. L'attribution OWNER passe exclusivement par `admin_members` (`production-grant-owner.sql`, compte Google du propriétaire).
- Test ADMIN hébergé = le compte OWNER du propriétaire (un seul administrateur est autorisé sur l'hébergé).
- Fenêtre d'inscription : `public.lyann_qa_signup_allowlist` + drapeau `qa_signup_enabled`, fermée par défaut. Le crochet garde son nom (l'URI Auth ne change pas) et sa règle OWNER ; la règle QA n'admet que des adresses listées, non expirées (14 jours maximum), par e-mail ou Google, jamais Apple.
- Les adresses QA ne sont jamais dans le dépôt : invite masquée (`qa-signup-window.sh add`) ou variables d'environnement.
- Retour arrière complet : `production-qa-signup-allowlist-rollback.sql` (empreinte identique à la fonction OWNER-only d'origine).

Scripts (tous en simulation sans `--execute`) :

- `scripts/qa/qa-signup-window.sh status|install|add|open|close|clear|rollback`
- `scripts/qa/create-qa-accounts.js` (API d'administration ; mots de passe aléatoires dans `~/.lyann-qa/credentials.json`, 0600, jamais affichés)
- `scripts/qa/cleanup-qa-accounts.js` (uniquement `account_origin = lyann_qa`)
- `scripts/sql/production-qa-perimeter-report.sql` (lecture seule, avant/après)

Inscription d'un nouvel utilisateur : à tester avec une adresse listée, fenêtre ouverte, **et** `disable_signup` temporairement à `false` (le crochet reste actif et refuse tout le reste). Cette bascule demande une autorisation distincte.

## 3. Stripe Test

- Clés `sk_test_`, `pk_test_`, `whsec_` uniquement. Le préalable `node scripts/qa/stripe-test-preflight.js --env-file ~/.lyann-qa/stripe-test.env` refuse toute clé Live (même sous un autre nom de variable), un drapeau Live, un secret de webhook absent, ou une base interdite. La garde du serveur (`rebuildStripeTestAllowed`) refuse aussi.
- Saisie des clés : `scripts/qa/stripe-test-keys.sh` (invite masquée, fichier 0600, hors dépôt).
- Webhooks locaux sans exposition : `scripts/qa/stripe-listen.sh 8787` (Stripe CLI, mode test).
- Pile manuelle sur Stripe Test réel : `node scripts/qa/local-server.js --stripe test --env-file ~/.lyann-qa/stripe-test.env`.
- Protections vérifiées par les tests : signature obligatoire, déduplication des événements, montant divergent refusé, une seule ligne de paiement et un seul PaymentIntent sous concurrence, succès tardif sans régression (garde `INTENT_NOT_SUCCEEDED`), litige = virement gelé.

## 4. Application native et iPhone

L'application native parle directement à Supabase hébergé (`bmbmdnytctdxktwjmmqn`, verrouillé) et son backend est désactivé. La pile locale ne peut donc pas servir l'iPhone. Pour tester LYANN sur iPhone avec transactions, il faut un backend joignable (Preview protégée ou autre) et des comptes QA hébergés : voir la demande d'autorisation groupée. Aucune exception globale de protection Vercel n'est proposée ; au plus une exception étroite pour la seule route du webhook Stripe Test, sur accord explicite.

Apple Sign-In : à préparer côté Apple/Supabase sans l'activer ; le crochet refuse déjà le fournisseur Apple.

Procédure des actions hébergées (Phase B) : `docs/QA_PHASE_B_PROCEDURE.md`.
