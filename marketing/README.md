# Marketing LYANN

Livraison locale. Aucun planificateur installé. Les quatre modèles sont proposés par le navigateur et enregistrés individuellement, inactifs. Un modèle disparaît de la liste des suggestions quand le même délai et le même public existent. Le bouton Créer permet de personnaliser une autre campagne.

## Installation sur une instance de recette isolée

1. Vérifier la présence des tables profiles, services, lyann_connect_accounts, auth.users et de la fonction public.lyann_is_recipe_account(uuid) (migration 113). Examiner puis appliquer une seule fois schema.sql en propriétaire sur cette instance après autorisation. Le script ne crée aucun déclencheur sur les tables existantes. Ne jamais exposer mail_due aux utilisateurs. La vue contient les adresses et jetons.
2. Utiliser le serveur Express existant avec les paramètres Supabase de recette exclusivement. Définir MAIL_MODE=dry-run et un MAIL_CRON_SECRET aléatoire côté serveur. Laisser toutes les autres variables MAIL_* absentes. Ne jamais publier de secret dans le client ou les logs.
3. Ouvrir Admin → Marketing & E-mails avec users.manage. Enregistrer et activer les modèles en simulation. Tester les deux largeurs et le test simulé. Dans Découvrir → Réglages, un membre confirmé peut donner ou retirer son accord. L'accord v1 est commun aux quatre campagnes, distinct des notifications opérationnelles. Seul le dernier choix horodaté est conservé. Renouveler la version si le texte change.
4. Pour automatiser la simulation, activer pg_cron et pg_net sur la recette après validation. Enregistrer dans Vault mail_run_url (URL HTTPS de recette finissant par /v1/internal/marketing/run) et mail_run_secret (même valeur que MAIL_CRON_SECRET). Restreindre les accès à Vault et aux tables de requêtes de pg_net. Exemple à examiner séparément.

```sql
select cron.schedule('lyann-mail-dry','*/5 * * * *',$job$
 select net.http_post(
   url := (select decrypted_secret from vault.decrypted_secrets where name='mail_run_url'),
   headers := jsonb_build_object('Content-Type','application/json','Authorization',
      'Bearer '||(select decrypted_secret from vault.decrypted_secrets where name='mail_run_secret')),
   body := '{}'::jsonb, timeout_milliseconds := 55000);
$job$);
```

Arrêt par SELECT cron.unschedule('lyann-mail-dry') puis désactivation des campagnes. Pour retirer l’intégration, enlever les inclusions et les points d’entrée dans admin.html, discover.html et api/server.js. Conserver les préférences et l’historique pour éviter toute réinscription ou réémission involontaire.

## Recette et limites

- Exécuter `node --test marketing/mail.test.js` et `node scripts/admin-zero-dead-controls-audit.js`. Vérifier séparément le rendu des photos WebP et du logo dans les clients mail ciblés. Les liens et images des messages visent lyann.app. Le bouton de versement ouvre Découvrir avec instructions dans le texte.
- Sur données synthétiques, vérifier refus anon/authenticated sur tables, vue et RPC. Lancer simultanément deux POST du cron. Attendre une seule ligne par campagne, membre et mode. Désactiver ou retirer le consentement entre réservation et relecture pour obtenir skipped. Les états reserved persistants et error nécessitent examen manuel. Aucun rejeu automatique après réponse ambiguë.
- J0 exige un accord dans l’heure suivant la confirmation. J3, J5 et J10 utilisent des périodes de 24 h puis une fenêtre d’une heure. Aucun rattrapage après expiration. Chaque modification ou activation exclut les confirmations antérieures, y compris les rappels encore en attente. Les comptes suspendus dans Auth, de recette et non réels sont exclus.
- J3/J10 exigent un service actif. Sans compte associé, le profil est éligible. En simulation, tout compte lié est ignoré. En réel, seul un compte lié avec exigences échues et transferts inactifs est relancé après lecture Connect. Les états inconnus sont exclus. Aucun appel à la route financière qui annonce la disponibilité.
- Le retrait est proposé par lien avec confirmation POST ou en un clic via List-Unsubscribe. Masquer les chemins contenant des jetons dans les journaux. Vérifier en recette le passage de ces requêtes dans les middlewares. Définir avant ouverture la conservation des données, les mentions éditeur et la gestion des rebonds et plaintes.
- Le passage au réel exige une décision séparée. Les verrous sont MAIL_MODE=live, MAIL_FROM vérifié, MAIL_RESEND_KEY, MAIL_START en ISO UTC fixé à la bascule et une sauvegarde active en mode réel. MAIL_TEST=enabled autorise alors les tests vers le seul administrateur connecté. Stopper les workers avant toute bascule. Un envoi déjà transmis ne peut être rappelé.
- Statistiques sur les 100 derniers traitements. accepted signifie accepté par Resend. Un seul statut fournisseur est interrogé par cycle réel, jusqu’à un état terminal. Les plaintes tardives après livraison ne sont pas suivies. Prévoir des webhooks signés et une liste de suppression avant montée en charge. Les erreurs sont génériques pour éviter toute fuite.
- À cinq minutes, 288 appels serveur par jour, dix réservations au maximum par appel. Surveiller les délais Vercel et la saturation de la fenêtre. Jusqu’à quatre messages par inscription éligible pour les modèles initiaux, hors tests et campagnes ajoutées. Coût marginal selon les quotas Supabase, Vercel et Resend. Aucune dépendance payante ajoutée.

## Studio marketing et ciblage territorial

Lancer `node marketing/demo.cjs` pour recréer la page autonome dans /tmp/LYANN-Marketing.html. Ouvrir cette page avec le suffixe #studio. Le jeu de 240 profils est inventé. Tout reste en mémoire et la simulation ne déclenche aucun cron. Les aperçus push et internes sont de simples maquettes, sans envoi ni lecture des jetons. Les photos personnalisées sont recompressées dans le navigateur, intégrées au contenu et destinées à une pièce jointe CID. Tester la compatibilité des clients mail avant ouverture et surveiller la taille des listes de campagnes.

Dans Audience, les territoires de profils sélectionnés forment une union. Les autres critères sont cumulatifs. Mission locale exige un seul territoire de profil. Le territoire des missions terminées est celui de requests.territory via related_request_id. Sans annonce liée ou code reconnu, une mission ne satisfait aucun filtre géographique précis. Le raccourci ne crée ni ne restreint la visibilité d'une annonce. Son bouton pointe vers la liste des annonces. Une audience enregistrée contient les critères et jamais les adresses. Chaque campagne copie les critères puis réévalue les membres à chaque passage.

Pour la recette, vérifier la disponibilité de restriction_status, is_agent, is_pro, territory, services.active/is_active et des statuts COMPLETED dans le schéma cible. La fonction mail_members est réservée à service_role, avec chemin de recherche vide et lecture de auth.users. Contrôler ses droits et ses performances sur la base de recette. Le compteur exclut les profils sans accord et précède la vérification Connect. Les résultats à sept jours sont indicatifs et ne constituent ni un chiffre d'affaires ni une attribution certaine.

Deux parcours supplémentaires sont réservés à la simulation et nécessitent une confirmation explicite pour les comptes existants. La campagne ponctuelle utilise le fuseau du navigateur et stocke un instant UTC, avec fenêtre de traitement d'une heure. Le parcours de fin de mission exige une mission créée après activation et observée terminée, une fois par prestataire et par campagne. Le schéma ne donne pas de date de clôture fiable. Les campagnes programmées doivent être dupliquées pour renouveler l'envoi aux mêmes membres. Avec dix réservations toutes les cinq minutes, le plafond théorique de la fenêtre est d'environ 120 traitements, toutes campagnes confondues. Aucun envoi massif réel avant adaptation de la file, gestion des suppressions, validation des consentements et tests en charge.

## Recette locale reproductible

`node --test marketing/*.test.js` exécute les tests sans réseau. Avec @electric-sql/pglite 0.3.16 disponible dans NODE_PATH, lancer `node marketing/recipe.cjs`. Ce dernier crée uniquement une base en mémoire avec des tables minimales fictives et la ferme à la fin. Les rôles et la fonction de détection des comptes de recette sont simulés. Les réservations lancées ensemble sont sérialisées par PGlite. Compléter sur un PostgreSQL de recette par deux sessions simultanées, puis vérifier la route PostgREST, les droits et le rendu dans un navigateur.

### Verrou de recette
La simulation est imposée sur toute installation locale, Preview ou Staging, même avec des variables d’envoi présentes. La levée future du verrou exige cumulativement une autorisation distincte, le contexte Vercel de production, un runtime explicitement déclaré en production, la cible Supabase de production attendue et les conditions du chapitre précédent. Toute autre combinaison reste en simulation. Les tests de transport utilisent une doublure sans réseau.

Une nouvelle campagne est toujours enregistrée inactive. Les requêtes sans critères explicites sont rejetées pour éviter un élargissement involontaire à tous les territoires. Les estimations de l’audience « versement » précèdent la vérification du compte. La simulation ignore les comptes déjà reliés sans interroger Stripe.
