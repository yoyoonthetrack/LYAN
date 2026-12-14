# LYANN — Passation du chantier Support

Note pour l’agent qui reprend le dépôt. Aucun secret, aucun jeton, aucun mot de passe.
Branche de travail : `ui/finalisation-refonte`. Parent git : `4996c7b`. Ce fichier est dans le commit Support qui suit ce parent. Ne pas fusionner avec `main`. Ne pas déployer. Ne pas générer de build iOS.

## 1. Ce qui est terminé dans ce commit

Réutilisation du système existant. Pas de nouveau moteur, pas de changement financier, pas de changement de navigation.

Application :

- Le bouton Support ouvre la conversation unique dans Messages. Le formulaire de ticket ne s’ouvre plus.
- Depuis un dossier, l’identifiant est transmis (`entity_type`, `entity_id`).
- Une conversation par membre. Plusieurs demandes peuvent partager cette conversation si les dossiers diffèrent.
- Photos, appareil photo, PDF et justificatifs : composer déjà en place. Le back-office peut envoyer une photo ou un PDF dans le même stockage privé `chat-attachments`.

Back-office, rubrique Support :

- Inbox et helpdesk dans `sec-support`. Les contrôles helpdesk exigés par les tests restent en place.
- Recherche par membre, compteurs Nouveau / En cours / En attente / Résolu, messages non lus.
- Réponse au nom de Support LYANN, réponses prédéfinies, notes internes.
- Profil, annonces et dossiers du membre. Montants lus tels qu’ils sont stockés.
- Litiges, annulations et échanges privés : liens vers les outils existants. L’accès à une conversation privée ordinaire garde le motif et le journal.
- Réouverture : une demande résolue ou close repasse en attente quand le membre écrit.
- Pagination par 40, sans l’arrêt à 80 conversations.
- Permission serveur `support.manage` sur les routes de conversation Support. `users.manage` ne suffit plus pour ces routes.

Association :

- `helpdesk_tickets.conversation_id`.
- Un ticket général par conversation, plus un ticket par dossier (`helpdesk_events.action = 'dossier'`).
- L’unicité est appliquée dans l’API. Aucun index SQL nouveau n’a été créé.

Notification :

- La réponse Support est un message ordinaire, sans `message_type`. Le déclencheur existant `NEW_MESSAGE` reste le chemin de notification. Aucun type nouveau.

## 2. Fichiers de ce commit

- `api/support-desk.js` — règles pures : statut, page, choix de ticket, réouverture, pièce jointe, consolidation.
- `api/server.js` — routes Support, contexte en lecture, pièce jointe, permission `support.manage`.
- `api/admin-operations.js` — transition `resolved` → `waiting`, route `POST /v1/me/support/touch`.
- `admin.html`, `admin-script.js`, `admin-style.css` — rubrique Support.
- `app-router.js`, `chat-logic.js` — ouverture directe et lien de dossier.
- `tests/support-desk.test.js`
- `132_support_duplicate_consolidation.sql` — préparé, non appliqué.
- `docs/HANDOFF_SUPPORT_LYANN.md`

## 3. Tests

Commande : `node --test tests/support-desk.test.js tests/admin-operations.test.js`

Résultat au moment du commit : 16 tests, 16 réussites, 0 échec.

Contrôles Support couverts : unicité dossier, réouverture en attente, message sans `message_type`, refus des fichiers dangereux, consolidation sans suppression, pagination au-delà de 80.

## 4. Blocages

- Ce commit n’est pas déployé. `admin.lyann.app` et `https://lyann.app` n’ont pas ces routes.
- La preview locale `http://127.0.0.1:8765/admin.html` sert les fichiers locaux, puis appelle l’API de production. L’inbox peut répondre qu’elle est indisponible.
- TestFlight 32 ne contient pas ces changements client.
- La réception réelle d’une réponse administrateur dans l’application, et la notification sur un téléphone, n’ont pas été constatées.
- Le doublon de conversation reste en base. Le script 132 n’a pas été exécuté. Ne pas supprimer les messages avant validation.
- Le panneau de dossier affiche les états stockés et ouvre les outils de litige et d’annulation. Il ne les remplace pas et n’écrit aucune donnée financière.

## 5. Migrations

Appliquées en production avant ce commit, déjà dans `4996c7b`. Ne pas les réappliquer.

- `130` — déclencheurs de notification manquants. Le déclencheur de transition de mission n’a pas été créé, car l’enregistrement existait déjà.
- `131` — file push financière générique, sans montant, `ON CONFLICT DO NOTHING`.

En attente, dans ce commit, à ne pas appliquer sans autorisation :

- `132_support_duplicate_consolidation.sql` — copie le message manquant dans la conversation la plus récente, conserve l’auteur et la date. Aucun `DELETE`.

Aucune autre migration de ce chantier n’est en attente.

## 6. Production, build 32, paiements

Production web et API, inchangée par ce commit :

- Déploiement `dpl_HuQPR2VWLHAR2RtRAocaY59SK185`, alias `https://lyann.app`.
- Point de retour `dpl_2pDofEmipMeXB9K7UjHbG8zcxocT`.
- Correctifs push déjà en ligne : jeton inactif non réactivé par un jeton plus ancien, échec isolé par ligne, `APNS_UNAVAILABLE`, `FCM_UNAVAILABLE`.
- Le chantier push natif est suspendu. Ne pas le modifier.

Build iOS :

- Version 1.0, build 32, bundle `app.lyann.mobile`.
- Archive envoyée à TestFlight. Signature Release : APNs production.
- Empreinte de ce build : `4996c7b`. Ne pas passer au build 33.

Paiements :

- Aucune modification du moteur financier, de Stripe, des commissions, des remboursements ou des litiges dans ce commit.
- Le panneau Support lit les montants déjà stockés. Les centimes de paiement s’affichent divisés par 100. Les totaux de devis et de mission sont déjà en euros.
- Le paiement public n’est pas activé par ce travail.

## 7. Interdits pour la reprise

- Pas de merge vers `main`, pas de déploiement, pas de build iOS, pas de `DELETE` sur les conversations Support.
- Ne pas toucher le worktree Marketing et E-mails.
- Ne pas modifier les en-têtes validés ni la structure de navigation.
- Accès production en lecture : `scripts/new-production-psql.sh`. Ne pas imprimer le mot de passe ni la clé service.
