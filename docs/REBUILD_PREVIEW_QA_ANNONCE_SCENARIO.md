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
