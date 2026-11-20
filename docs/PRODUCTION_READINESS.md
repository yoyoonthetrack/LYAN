# LYANN — Inventaire de mise en Production (état au 2026-11-20)

Rien de ce document n'a été exécuté en Production. Production non consultée : l'état Production des migrations est **inconnu** et doit être relevé avant toute décision. Verdict actuel : **NO-GO** tant que les obstacles de la section 5 ne sont pas levés.

## 1. Code

| Élément | Valeur |
| --- | --- |
| Branche | `fix/audit-e2e-financial-integrity`, **jamais poussée** (aucune branche distante), 461 commits devant `origin/main` |
| Dernier commit | voir `git log -1` (commits financiers récents : `c1ae0d0`, `5871e87`, `c2b5cb1`, `ce4557a`) |
| Base de comparaison propre | `ac60646` (avant la répartition partielle) |
| Déploiement Staging actuel | projet `lyann-staging-preview`, alias `staging.lyann.app`, indicateur d'exécution **supprimé** |
| Projets à ne pas confondre | Staging `prj_FHIKUKYa8IwpiitigUma4gTtTF6q` ; ancien hôte `staging-bokantaj.lyann.app` (projet `lyan`) |

À faire avant Production : pousser la branche, ouvrir une PR relue, découper si besoin (la répartition partielle est autonome : `api/dispute-settlement.js`, extraits de `api/server.js`, `admin-script.js`, migrations 105/106, tests `dispute-settlement*.test.js`).

## 2. Migrations (ordre d'application, retour arrière)

Chaque migration a un fichier `*_staging.sql` et un `*_rollback.sql`, sauf mention contraire.

| N° | Objet | Staging | Retour arrière | Remarque |
| --- | --- | --- | --- | --- |
| 90 | Durcissement RLS lecture des annonces | appliquée | oui | |
| 91 | Privilèges dangereux sur `requests` | appliquée | oui | |
| 92 | Localisation des annonces | appliquée | oui | |
| 93 | Mises en avant éditoriales | appliquée | oui | |
| 94 | Verrou détail membre visiteur | appliquée, **ligne d'historique absente** | oui | `MIGRATION_94_APPLIED_STAGING.md` |
| 95 | Verrou RPC internes | appliquée, **ligne d'historique absente** | oui | `MIGRATION_95_APPLIED_STAGING.md` |
| 96 | Politique INSERT conversations | appliquée (une seule politique INSERT restante, vérifié), **ligne d'historique absente** | oui | |
| 97 | Privilèges EXECUTE par défaut | **non appliquée, non répétée** | oui | `MIGRATION_96_97_PREPARED.md`. Les fonctions futures restent exécutables par `anon` et `authenticated` par défaut |
| 98 | URLs médias des annonces | appliquée (`request_media_urls_staging`) | non | |
| 99 | Plafond de mission, dédoublonnage des notifications | historique seul | oui | `99_mission_cap_catalog_readonly.sql` est de lecture seule |
| 100 | Verrou d'écriture directe missions/litiges | appliquée | oui | |
| 101 | Annonce terminée après dernière libération | appliquée | oui | |
| 102 à 104 | Synchronisation paiement/jalon, frais, réparation d'un jalon transféré | appliquées | oui | |
| 105 | Répartition partielle d'un litige | appliquée (`20261120135113`) | oui, refuse s'il existe un règlement | exige 101 à 104 |
| 106 | 0/100 : mission annulée, annonce conservée en pause | appliquée (`20261120143600`) | oui | exige 105 |

Règles : appliquer dans l'ordre numérique, une à la fois, avec sauvegarde (`scripts/backup-production-database.js`), répétition annulée avant application durable, vérification des privilèges (`service_role` seul pour les fonctions `lyann_dispute_settlement_*`) et des empreintes de données.

## 3. Paramètres et secrets (noms uniquement)

| Variable | Rôle | Production |
| --- | --- | --- |
| `STRIPE_SECRET_KEY` | clé Stripe | clé Live, jamais dans un projet Staging |
| `STRIPE_PUBLISHABLE_KEY` | clé publique | clé Live |
| `STRIPE_WEBHOOK_SECRET` | signature du webhook | secret du point d'accès Live ; événements traités par le serveur : `payment_intent.succeeded`, `.processing`, `.requires_action`, `.payment_failed`, `charge.refunded`, `charge.dispute.created`, `.updated`, `.closed`, `transfer.reversed`, `payout.paid`, `payout.failed`, `account.updated` |
| `STRIPE_LIVE_ENABLED` | autorise le mode Live côté serveur | `true` seulement au moment décidé |
| `STRIPE_TEST_AUTO_REFUND` | remboursement automatique en test | **absente** |
| `LYANN_DISPUTE_SETTLEMENT_EXECUTION` | ouvre l'exécuteur de répartition | **absente** (voir obstacle 1) |
| `SUPABASE_URL`, clés Supabase | base | projet Production `gzispjfoywklpqatjyop` |
| `LYANN_FREEZE_LEGACY_TAXONOMY_WRITES` | gel des écritures de taxonomie héritée | à décider avec la migration de taxonomie |
| `LYANN_RUNTIME` | identité d'exécution (`staging` sur Staging ; valeur Production à confirmer dans `api/runtime-isolation.js`) | à confirmer |

Les comptes Connect doivent être des comptes Live complets (virements et paiements activés). Ils ne se créent pas par script : onboarding hébergé par Stripe.

## 4. Preuves disponibles (Staging, Stripe Test)

- 0/100 : remboursement de 3149, aucun transfert, jalon et mission `CANCELLED`, annonce `PAUSED`.
- 70/30 : remboursement de 900, transfert de 2037 lié à la charge, jalon `RELEASED`, mission et annonce `COMPLETED`.
- Double appel simultané : un seul exécute (409 `SETTLEMENT_IN_PROGRESS`). Rejeu : `idempotent:true`, aucune opération Stripe de plus.
- Republication : l'annonce repasse `OPEN` par le contrôle existant, un autre Lyanneur peut être invité et déposer un devis, l'ancien devis reste `ACCEPTED` (jamais réactivé). Le même Lyanneur ne peut pas redéposer sur la même invitation (index existant `idx_quotes_one_active_per_invitation`).
- Accès : un membre ne peut ni écrire dans `payments` ni appeler les fonctions de règlement ; `anon` est refusé par les fonctions métier signalées par les conseillers de sécurité.

## 5. Obstacles réels à la mise en Production

1. **La répartition partielle ne peut pas s'exécuter en Production.** L'exécuteur refuse toute clé non `sk_test_`, tout `STRIPE_LIVE_ENABLED=true` et la base Production (`PRODUCTION_FORBIDDEN`). Décision à prendre : livrer sans la répartition (ne pas appliquer 105/106 ni exposer les boutons) ou lever ce verrou par un changement dédié, répété puis validé sur des opérations Live minimales.
2. **Branche non poussée, non relue** (461 commits).
3. **État Production des migrations 90 à 106 inconnu**, dont 94 à 97 (durcissements de sécurité). 97 n'est pas répétée.
4. **Parcours à rôles inversés non terminé** : le compte Connect Test A n'est pas opérationnel (13 exigences en attente chez Stripe, virements inactifs). Action humaine requise (onboarding hébergé).
5. **Aucun test de bout en bout en Live**, aucun virement Live réel observé.

Hors blocage (suivi) : lignes d'historique manquantes pour 94 à 96 ; conseillers Supabase (vue `public_profiles` en SECURITY DEFINER, 56 fonctions SECURITY DEFINER exécutables par `anon` mais refusées en pratique, 15 fonctions sans `search_path`, protection des mots de passe compromis désactivée) ; 37 fichiers de tests historiquement en échec (voir rapport) ; libellé « Devis accepté » conservé sur un dossier annulé ; invite de notation affichée après un remboursement intégral.
