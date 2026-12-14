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
