# Chargement du schéma dans la nouvelle Production

État : préparé et répété en local. **Rien n'a été chargé dans la nouvelle Production** (`bmbmdnytctdxktwjmmqn`). Verdict : NO-GO jusqu'à décision explicite.

## Ce que contient le fichier à importer

`production-schema-load.sql`, produit par `scripts/build-production-schema-load.js`, une seule transaction, dans cet ordre :

1. **Prélude** (`scripts/sql/production-schema-prelude.sql`) : refuse toute cible qui n'est pas un projet vierge, puis retire les droits par défaut `anon`, `authenticated`, `service_role` du rôle `postgres` dans `public`. Sans lui, un projet Supabase neuf laisse `anon` exécuter 186 fonctions dont 25 financières, contre 54 sur Staging.
2. Schéma exporté de Staging (sans `CREATE SCHEMA public` ni les `ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin`, que le rôle `postgres` n'a pas le droit d'exécuter).
3. Compléments : déclencheurs Auth/Storage, politiques et buckets Storage, publication Realtime.
4. Politiques Realtime.
5. **Correctif 107** (`107_secdef_search_path_pin_staging.sql`, sans son BEGIN/COMMIT).
6. Données de référence (rôles et permissions d'administration, taxonomie, réglages, drapeaux). Aucun compte, aucune annonce, mission, message, paiement, aucun objet Storage.

## Décisions de lancement appliquées aux données de référence

- `stripe_payments` : reste activé. C'est un drapeau de console. Les verrous des opérations financières Live sont côté serveur (`STRIPE_LIVE_ENABLED`, `liveBlocked` dans `api/server.js`) et ne lisent aucun drapeau de la base. Ils ne sont pas modifiés.
- `ai_bots_automation` : désactivé.
- `agents_global_kill_switch` : valeur d'initialisation `System Initialized`, date fixe pour que le fichier soit reproductible.
- Rôle `OWNER` : présent une fois, attribué à personne (`admin_members` vide). `has_admin_permission` et le serveur traitent `OWNER` et `SUPER_ADMIN` comme super-administrateurs, quelle que soit la liste de `admin_role_permissions`. Cette liste ne porte que 19 des 20 permissions (absente : `partnerships.manage`) ; sans effet, la matrice de l'interface d'administration compte aussi `OWNER` comme accordé.

## Migration 107 : fonctions SECURITY DEFINER sans `search_path` fixe

Quatre fonctions n'avaient pas de `search_path` fixe : `enforce_simplified_request_safety()`, `get_public_profile_pro_status(uuid)`, `protect_pro_document_authoritative_fields()`, `protect_pro_identity_authoritative_fields()`.

`ALTER FUNCTION … SET search_path = public, pg_temp` : le corps, le propriétaire, les droits et la volatilité ne changent pas. Tous les objets de leurs corps sont déjà qualifiés `public.`, les seules références non qualifiées sont des fonctions intégrées de `pg_catalog`. Preuves rejouables :

- empreinte du catalogue : seules ces 4 lignes diffèrent entre Staging et Staging + 107, et seulement par `proconfig` ;
- `scripts/sql/tests/107-search-path-behavior.sql` : 22 cas (profil pro, identité, document, sécurité des annonces, permissions OWNER) à sortie identique avant et après 107, y compris avec un `search_path` vide.

### Synchroniser Staging plus tard

Staging est en pause, il n'a pas été touché. Au moment de le réactiver :

```
psql "$STAGING_DB_URL" -v ON_ERROR_STOP=1 -f 107_secdef_search_path_pin_staging.sql
```

La migration vérifie ses préconditions et échoue si une fonction SECURITY DEFINER de `public` reste sans `search_path`. Retour arrière : `107_secdef_search_path_pin_rollback.sql` (`RESET search_path`).

## Répéter en local

```
node scripts/rehearse-production-schema-load.js --pg-bin <bin PostgreSQL 17> \
  --dump <staging-full.dump> --export-dir <dossier de l'export de schéma> --out <dossier hors dépôt>
```

Le script crée un cluster jetable, joue les vérifications (socle, référence, 107, reproductibilité, chargement, empreinte, conformité, refus de l'import brut, gardes, comportement) et supprime le cluster. Il ne se connecte à aucun projet Supabase. La copie de Staging qu'il restaure contient des données personnelles : ne pas utiliser `--keep` hors diagnostic, supprimer ensuite.

## Ce que la répétition locale ne prouve pas

- Le DDL soumis à `supautils` sur le projet hébergé (rôles réservés, extensions privilégiées) est émulé par des attributions de rôles, pas identique.
- Les déclencheurs `protect_*` de `storage.buckets` peuvent refuser l'insertion des 13 buckets. La transaction serait alors annulée entièrement ; repli : créer les buckets par l'API Storage.
- Les réglages Auth du tableau de bord ne sont pas dans la base.
- Le chargement exige le mot de passe de la base de la nouvelle Production, qui n'existe pas encore (Keychain suggéré : `lyann-supabase-production`).
