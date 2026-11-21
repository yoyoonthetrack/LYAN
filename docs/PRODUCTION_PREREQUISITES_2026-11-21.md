# Prérequis avant création de la nouvelle Production — état au 2026-11-21

**NO-GO conservé.** Contrôles en lecture seule uniquement ; rien créé ni modifié (Production, Stripe Live, Vercel, DNS, Staging).

| # | Prérequis | État | Bloquant | Qui |
|---|---|---|---|---|
| 1 | Statut iOS/Android sur les stores | Non vérifié : aucun accès fourni (`scripts/store-versions-readonly.js` répond « identifiants manquants ») | Oui pour la stratégie de bascule, pas pour la création | Vous |
| 2 | 2 objets privés `chat-attachments` (propriétaire U02) | Non sauvegardés : aucune clé dans le Trousseau ni l'environnement | Non, sauf si U02 est conservé | Vous |
| 3 | Comptes externes à conserver | Aucune décision reçue (inventaire anonymisé U01–U10 dans `PRODUCTION_REBUILD_PREPARATION.md`) | Oui (conditionne le socle de données) | Vous |
| 4 | Supabase Pro | Organisation encore en plan **free** ; création d'un 3e projet impossible ; coût non devisable avant le passage en Pro | Oui | Vous |
| 5 | Sécurité 97 et 97b | **Ni 97 ni 97b ne sont appliquées sur Staging** (113 fonctions `public` exécutables par `anon`, dont 56 `SECURITY DEFINER`, y compris `accept_proposal_secure`, `create_proposal_secure`, `get_or_create_conversation`). Le « schéma Staging validé » ne les contient donc pas. 97b n'a jamais été répétée. | Oui | Votre autorisation (répétition annulée puis application sur Staging) |
| 6 | Configurations Auth / Storage / Stripe / Vercel | Vercel : inventaire des noms fait (18 secrets Production illisibles, à re-fournir). Auth, Storage, Stripe : à exporter depuis les tableaux de bord (non lisibles par mes outils) | Non pour la création, oui pour la validation | Vous |

## Remarque d'environnement
Le répertoire de travail temporaire `/tmp/lyann-ios-0a4ca2d` a disparu (nettoyage de `/tmp`). Aucune perte : tout est commité sur `fix/audit-e2e-financial-integrity` (`d3c6286`). Un worktree persistant a été recréé dans `~/Developer/lyann-prod-rebuild`. Les sauvegardes (dump, Storage, CSV, inventaire Vercel) sont intactes dans `~/Developer/lyann-releases/backups/`. Les fichiers temporaires de `/tmp/m105` (liste des objets, ancien script de téléchargement) ont disparu ; ils ne sont plus nécessaires.
