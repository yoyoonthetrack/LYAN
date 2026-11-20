# Audit de la migration 97 (privilèges EXECUTE par défaut) — Staging, lecture seule

Rien n'a été appliqué. Staging `tdktfbtqceldlaeqjtow`, 2026-11-20. Production non concernée.

## 1. Ce que fait la migration 97

Deux instructions de privilèges **par défaut** (`ALTER DEFAULT PRIVILEGES`) pour le rôle `postgres` : retirer EXECUTE à `anon` et `authenticated` dans le schéma `public`, et à `PUBLIC` globalement. Un troisième bloc, tolérant, traite les défauts de `supabase_admin` dans `public`. Elle ne modifie **aucune fonction existante** : l'ACL d'une fonction est stockée sur la fonction.

Effet : une fonction créée plus tard par `postgres` est exécutable par `postgres` et `service_role` seulement. Un `GRANT EXECUTE` explicite devient nécessaire pour toute fonction appelée par l'application.

## 2. Constat sur Staging (catalogue)

| Mesure | Valeur |
| --- | --- |
| Défaut `public`, fonctions, propriétaire `postgres` | `anon`, `authenticated`, `service_role` : EXECUTE (97 **non appliquée**) |
| Défaut `public`, fonctions, propriétaire `supabase_admin` | idem |
| Fonctions dans `public` | 221 |
| … dont EXECUTE accordé à `PUBLIC` | 80 |
| … dont exécutables par `anon` | 113 |
| … dont SECURITY DEFINER, non-déclencheur, exécutables par `anon` | 29 |
| Fonctions `lyann_dispute_settlement_*` (105) | ACL `{postgres, service_role}` seulement : correct |

Les 29 fonctions SECURITY DEFINER exposées à `anon` se décomposent ainsi :

- 24 fonctions de métier qui exigent une session (`auth.uid()`), appelées par l'application : candidates au durcissement (voir §4) ;
- 2 aides de politiques RLS : `is_current_user_admin()` (16 politiques) et `has_admin_permission(uuid, text)` (31 politiques), dont plusieurs pour le rôle `public` ;
- 3 fonctions sans `auth.uid()` : `lyann_is_service_role`, `lyann_public_badges`, `lyann_support_user_id` (à revoir séparément).

## 3. Risques de 97 appliquée telle quelle

| Risque | Gravité | Détail / parade |
| --- | --- | --- |
| Une fonction créée plus tard sans `GRANT` devient muette pour l'application | moyenne | Les migrations 90 à 106 contiennent leurs `GRANT` explicites : 97 peut passer **en dernier**. Toute migration future doit déclarer ses `GRANT` |
| Aide de politique RLS créée plus tard, sans `GRANT` à `anon` | élevée si oubliée | Une politique est évaluée avec les droits de l'appelant : sans EXECUTE, la lecture publique échoue (« permission denied for function »). Tester un parcours visiteur après chaque migration |
| L'instruction globale `FROM PUBLIC` touche aussi les futures fonctions créées par `postgres` dans d'autres schémas (extensions) | faible | Les schémas gérés par Supabase gardent leurs défauts propres (observés : `extensions`, `storage`, `graphql*`, `realtime`, `auth`) ; à confirmer par la répétition |
| Défauts de `supabase_admin` non modifiables par `postgres` | faible | Le bloc tolérant le consigne sans échouer ; vérifier le message à la répétition |
| 97 seule ne réduit pas l'exposition existante | information | 113 fonctions restent exécutables par `anon` : d'où la proposition 97b |

**Répétition (BEGIN … ROLLBACK) : non exécutée.** Elle exige de créer une fonction et de modifier des défauts, même annulés ; une règle d'audit en lecture seule l'a bloquée. Elle demande une autorisation explicite « répétition annulée sur Staging ».

## 4. Durcissement minimal compatible : proposition 97b (non appliquée)

Fichier : `docs/proposals/97b_existing_function_exposure_PROPOSAL.sql` (hors racine, aucun script ne le charge).

- **Retire `PUBLIC` et `anon`, redonne `authenticated` et `service_role`** sur 24 fonctions de métier : invitations, devis, propositions, jalons, missions, conversations, cycle de vie des annonces, support, changement de rôle administrateur.
- Vérifié en lecture seule : aucune n'est utilisée par une politique RLS, une vue ou un déclencheur ; l'application les appelle toutes connectée ; seule `get_or_create_conversation` est appelée par d'autres fonctions (SECURITY DEFINER, droits du propriétaire).
- **Exclues** : `is_current_user_admin` et `has_admin_permission` (les retirer casserait les lectures publiques des politiques `public`), les fonctions de déclencheur, l'extension `pg_trgm`/`unaccent`, les utilitaires purs.
- Transaction unique ; une signature introuvable fait tout échouer ; retour arrière = `GRANT EXECUTE … TO anon`.
- Contrôles prévus : 0 fonction du périmètre exécutable par `anon`, 24 pour `authenticated`/`service_role`, lectures publiques OK sous `SET LOCAL ROLE anon`.

## 5. Ordre recommandé, sans rien appliquer

1. Autorisation de répétition annulée de 97 sur Staging, puis de 97b.
2. Parcours connectés et visiteur après répétition.
3. Staging : 97 puis 97b, sur autorisation distincte.
4. Production : seulement après 90–106 (voir `docs/PRODUCTION_READINESS.md`), puis 97, puis 97b.

Hors périmètre (suivi) : 3 fonctions sans `auth.uid()` ci-dessus, 15 fonctions sans `search_path` fixé, vue `public_profiles` SECURITY DEFINER, protection des mots de passe compromis désactivée (conseillers Supabase).
