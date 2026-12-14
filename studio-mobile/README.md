# LYANN Studio mobile

Prototype autonome sur données synthétiques. Depuis ce dossier, lancer `node build.cjs --preview` puis ouvrir la page /tmp/LYANN-Studio-Mobile.html. Le même contenu est généré sous www/index.html pour la future coque Capacitor. Les tests `node check.cjs` utilisent un DOM simulé. La feuille de thème vient du projet Studio parent.

Les données, statuts de lecture et brouillons sont en mémoire. Le volume des missions terminées est la somme des montants fictifs des prestations sur sept jours. Il ne représente pas les recettes de LYANN. Le panneau Marketing présente uniquement les quatre modèles. La cloche affiche les conversations non lues et les litiges fictifs. Les trois thèmes sont accessibles dans Plus.

Le nom d’application et l’identifiant app.lyann.studio sont proposés et non enregistrés. Aucun projet natif ni certificat n’a été créé. Ne pas distribuer ce prototype comme application administrative. L'intégration réelle devra réutiliser les permissions vérifiées sur serveur, valider le périmètre du Support avec Cursor et prévoir la gestion de session, le verrouillage, la biométrie, les notifications administratives et l’audit. Aucune clé privilégiée sur le terminal.
