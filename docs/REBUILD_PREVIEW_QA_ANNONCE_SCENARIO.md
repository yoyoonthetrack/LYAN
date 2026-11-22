# Scénario P3 : une seule annonce `[QA]` (PRÉPARÉ, NON EXÉCUTÉ)

Cible : Preview `lyann-rebuild-preview`, base `bmbmdnytctdxktwjmmqn`, compte OWNER. **Aucune annonce n'est publiée sans autorisation distincte.**
Tous les faits ci-dessous viennent d'une lecture seule de la base et du code (aucune écriture).

## État mesuré avant le test

| Élément | Valeur | Conséquence |
| --- | --- | --- |
| `requests` | 0 ligne, 0 titre `[QA]%` | état de départ propre |
| `storage.objects` | 0 | aucune photo ne doit être jointe |
| `profiles` | 2 (OWNER, support) | aucun autre membre à notifier |
| `services` | 0 | le déclencheur de mise en relation ne trouve personne : 0 notification |
| `device_push_tokens` | 0 | aucune notification push possible |
| `notifications` | 1 (existante) | doit rester à 1 |
| `moderation_control.intake_open` | vrai | l'insertion est acceptée (sinon : « Les nouvelles publications sont temporairement suspendues ») |
| Texte `[QA] …` modéré par `lyann_moderate_public_text` | `pending` | l'annonce sera créée en attente |
| Compte OWNER restreint ? | non | pas de blocage `Compte restreint.` |
| Paiement engagé | aucun | clôture et suppression non bloquées par `lyann_block_request_close_when_paid` |

## Données qui seront écrites

Ligne `public.requests` (insertion par le client sous RLS, `requester_id = auth.uid()`) :
- `title` : `[QA] Test fonctionnel Preview, ne pas répondre` (saisi à la main) ; `description` : une phrase neutre précisant « test interne, à supprimer », sans nom, adresse ni téléphone.
- `category` / `taxonomy_id` : choisis dans l'assistant ; `visibility = PUBLIC`, `status = OPEN`, `date_mode = FLEXIBLE`, `price_mode = QUOTE`, `budget` et `budget_max` nuls, `media_urls` vide, `target_user_id` nul.
- `city` / `territory` : ceux de l'assistant (une commune du territoire de l'OWNER).
- Posés par la base : `public_moderation_status = pending` (déclencheur `enforce_request_moderation`), `safety_status`, dates.

Lignes secondaires possibles :
- `request_locations` : 0 ou 1 ligne (`PUT /v1/requests/:id/location`, écrite par le serveur si l'assistant envoie une zone approximative). Suppression en cascade avec l'annonce.
- `moderation_jobs` : 1 ligne `subject_type='request'` (déclencheur `lyann_touch_request_moderation_job`, car l'annonce est `pending`). **Pas de clé étrangère** : elle reste après la suppression de l'annonce et doit être nettoyée à part.
- `content_moderation_queue` : aucune (réservée aux modifications d'annonces déjà approuvées).

## Comportement attendu

1. L'assistant s'ouvre depuis Explorer, « Besoin d'un coup de main ». Les titres suggérés par l'IA (`POST /v1/requests/summary`) sont probablement indisponibles : la Preview n'a aucune clé de fournisseur d'IA, donc **aucune donnée ne part chez un tiers** ; le titre se saisit à la main. Si l'assistant l'exige, c'est un constat, pas un échec à contourner.
2. La publication réussit (statut 201 de `rest/v1/requests`). Le message affiché est à relever tel quel.
3. L'annonce est visible de l'auteur seul (« Mes annonces »), après rechargement aussi. Elle n'apparaît ni dans `discover`, `results` ni `/v1/explorer/requests` pour un visiteur : la lecture publique exige `public_moderation_status = approved`. Comme aucun cron ne tourne en Preview, elle reste `pending`.
4. Aucune notification, aucun e-mail, aucun push. `notifications` reste à 1 ligne.
5. Aucun appel financier. Si un 403 `REBUILD_PAYMENTS_DISABLED` apparaît, c'est un résultat valide.

## Exécution (le moment venu, avec autorisation)

1. Prérequis côté Auth : l'URL Preview exacte (`https://lyann-rebuild-preview-5d8zz4gt2-yoyo-d85d.vercel.app`, avec le chemin de retour utilisé) figure dans les URL de redirection Supabase. Session OWNER dans Chrome.
2. Relevé AVANT par lecture SQL (voir plus bas) : tout à zéro.
3. Dans Chrome, console de la page : collecteur d'erreurs en mode comptage (il liste les écritures `/v1` sans les bloquer). Publier l'annonce en suivant l'assistant, rien d'autre.
   Installation du collecteur (méthode reproductible, sans toucher à l'application) : si le collage dans la console échoue (`typeof window.__qaAnnonceReport` → `undefined`), c'est le plus souvent le blocage du collage de Chrome (il faut d'abord taper `allow pasting` puis Entrée) ou un mauvais contexte JavaScript dans le menu déroulant de la console (choisir `top`). Méthode sans collage console : DevTools > Sources > Snippets > New snippet, coller le fichier dans l'éditeur du snippet, Cmd+Entrée, puis vérifier `typeof window.__qaAnnonceReport` (attendu `function`). Un rechargement complet ou une navigation vers une autre page détruit le collecteur (il faut le relancer) ; l'ouverture de l'assistant et la publication elle-même ne rechargent pas la page, mais le bouton « Aller au Bokantaj » de l'écran de fin (`script.js`, `window.location.assign('results.html?mode=annonces')`) le fait : lancer `__qaAnnonceReport()` AVANT de cliquer dessus.
4. Relevé APRÈS publication : une ligne `requests`, 0 ou 1 `request_locations`, 1 `moderation_jobs`, `notifications` inchangé.
5. Rechargement : l'annonce est encore là (persistance), toujours `pending`, absente de la lecture publique.

## Fermeture et suppression

1. Fermeture par l'interface (`updateRequest`, statut `CLOSED`) si l'écran le propose : l'annonce quitte la liste active. Autorisée par RLS (« Users can update own requests »).
2. Suppression par l'interface (`deleteRequest`, suppression de la ligne avec `requester_id` de l'OWNER). La politique « Users can delete own requests » l'autorise, et le déclencheur de paiement ne s'y oppose pas.
3. La cascade retire `request_locations`, `quotes`, `request_invitations`, `bokantaj_*` liés.
4. Nettoyage résiduel, **sous autorisation distincte** (écriture SQL ciblée par identifiant, jamais par motif large) :
   ```sql
   -- <ID> = identifiant relevé après publication
   DELETE FROM public.moderation_jobs WHERE subject_type = 'request' AND subject_id = '<ID>';
   DELETE FROM public.content_moderation_queue WHERE subject_type = 'request' AND subject_id = '<ID>';
   ```
5. Si la suppression par l'interface échoue : arrêt, constat, puis suppression SQL de la seule ligne `<ID>` (autorisation distincte).

## Vérifications SQL (lecture seule, via `scripts/new-production-psql.sh`)

Avant et après nettoyage, toutes doivent donner 0 (sauf `notifications` : 1) :

```sql
SELECT count(*) FROM public.requests WHERE title LIKE '[QA]%';
SELECT count(*) FROM public.request_locations rl WHERE NOT EXISTS (SELECT 1 FROM public.requests r WHERE r.id = rl.request_id);
SELECT count(*) FROM public.moderation_jobs WHERE subject_type = 'request';
SELECT count(*) FROM public.content_moderation_queue WHERE subject_type = 'request';
SELECT count(*) FROM public.notifications;            -- attendu : 1 (inchangé)
SELECT count(*) FROM public.matching_dispatches;      -- attendu : 0
SELECT count(*) FROM storage.objects;                 -- attendu : 0
SELECT count(*) FROM public.requests;                 -- attendu : 0
```

## Effets secondaires et risques

- Notifications : aucune attendue (0 service, 0 jeton push). Le déclencheur est tolérant aux pannes et n'empêche pas la publication.
- Modération : tâche en file (`moderation_jobs`), non traitée faute de cron ; l'annonce reste invisible du public. Aucun contenu n'est envoyé à un tiers.
- Storage : aucun, car aucune photo n'est jointe.
- Journal d'audit : à relever s'il s'écrit.
- Données personnelles : aucune dans le titre ni la description.

## Arrêt immédiat

Plus d'une ligne créée, écriture vers un autre projet Supabase, notification émise, appel financier hors refus 403, ou fichier dans Storage : arrêt, constat, aucune autre action sans accord.

## Kit d'exécution (préparé, rien d'exécuté)

Outils, tous sans écriture :
- `sh scripts/qa-annonce-snapshot.sh` : relevé SQL en lecture seule (transaction en lecture seule, cible fixe `bmbmdnytctdxktwjmmqn`). Il liste les compteurs du scénario, et pour les annonces dont le titre commence par `[QA]` : identifiant, statuts, modération, absence de photo, auteur administrateur, tâche de modération, zone. Il n'affiche jamais le texte d'une annonce.
- `scripts/browser-annonce-qa-collector.js` : à coller dans la console de votre Chrome avant de publier. Il compte seulement les appels (méthode et chemin masqué des appels du serveur LYANN, chemin et statut des appels Supabase), les erreurs JS et les appels financiers. Il ne bloque rien, ne lit aucun jeton ni corps de requête. `__qaAnnonceReport()` affiche le résumé.

Relevé de départ (lecture seule, 2026-11-22 après le correctif audit) : `requests` 0, `request_locations` 0, `moderation_jobs` (requêtes) 0, `content_moderation_queue` 0, `notifications` 1, `matching_dispatches` 0, `storage.objects` 0, `services` 0, `device_push_tokens` 0, `intake_open` vrai, `audit_logs` 0, `admin_audit_events` : 1 `ADMIN_SESSION_START`.

À constater juste avant l'exécution (non vérifié à ce jour) : catégories actives dans la taxonomie (89 lignes au total) et ville et territoire renseignés sur le profil OWNER, car l'assistant s'appuie dessus.

### Déroulé le jour J (après votre autorisation distincte)

1. Moi : `sh scripts/qa-annonce-snapshot.sh` → relevé AVANT, à comparer au relevé de départ ci-dessus.
2. Vous : Chrome, session OWNER sur l'URL Preview courante, page Explorer. Coller `browser-annonce-qa-collector.js`. Ne pas recharger.
3. Vous : « Besoin d'un coup de main ». Titre saisi : `[QA] Test fonctionnel Preview, ne pas répondre`. Description : « Test interne de la Preview, à supprimer. » Aucune photo, aucune donnée personnelle, prix « sur devis », date flexible. Publier une seule fois. Noter le message affiché, tel quel.
4. Vous : `__qaAnnonceReport()` et me transmettre le résultat. Ne pas fermer l'annonce encore.
5. Moi : relevé APRÈS publication. Attendus : `requests_QA` = 1, `public_moderation_status` = pending, sans photo, auteur administrateur, `moderation_jobs` = 1, `request_locations` = 0 ou 1, `notifications` = 1, `matching_dispatches` = 0, `storage_objects` = 0.
6. Vous : recharger la page. L'annonce est encore visible dans vos annonces (persistance). Relevé de la lecture publique : l'annonce est absente pour un visiteur (je le vérifie sans session depuis la Preview).
7. Vous : fermer puis supprimer l'annonce par l'interface. Moi : relevé après suppression. Attendu : `requests` 0, `request_locations` 0, `moderation_jobs` restant 1 (orphelin, voir ci-dessus).
8. Nettoyage de l'orphelin : seulement avec une autorisation distincte, `DELETE` ciblé par identifiant (voir plus haut), puis relevé final : tout à l'état de départ, `ADMIN_SESSION_START` toujours à 1.

Arrêt immédiat à n'importe quelle étape : plus d'une ligne `requests`, une notification créée, un objet Storage, un appel financier autre qu'un refus 403, une erreur JS bloquante, ou toute écriture vers un autre projet.

Interdits pendant le scénario : aucun compte QA, aucune modification de RLS, du crochet OWNER, des inscriptions Auth ou des protections financières ; aucun déploiement, push ni fusion.
