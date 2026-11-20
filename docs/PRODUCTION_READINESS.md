# LYANN — Inventaire de mise en Production (état au 2026-11-20, mis à jour après audit lecture seule)

Rien de ce document n'a été exécuté en Production. La Production a été consultée **en lecture seule** (SELECT sur le catalogue et les tables, aucune écriture). Verdict : **NO-GO**.

Décision du 2026-11-20 : la répartition partielle fait partie de la V1 ; **aucun passage en Production n'est autorisé** à ce stade, aucun mouvement Stripe Live, aucune levée du verrou Production.

## 1. Code

| Élément | Valeur |
| --- | --- |
| Branche | `fix/audit-e2e-financial-integrity`, **jamais poussée**, 463 commits devant `origin/main` (0 en retard) |
| Revue des écarts | `docs/BRANCH_DIFF_REVIEW.md` : ne pas fusionner en bloc, découpage en lots |
| Base de comparaison propre | `ac60646` (avant la répartition partielle) |
| Déploiement Staging | projet `lyann-staging-preview`, alias `staging.lyann.app`, indicateur d'exécution **supprimé** |
| Projets à ne pas confondre | Staging `prj_FHIKUKYa8IwpiitigUma4gTtTF6q` ; ancien hôte `staging-bokantaj.lyann.app` (projet `lyan`) |
| Exécution Live de la répartition | préparée mais **verrouillée dans le code** : `docs/LIVE_EXECUTION_HARDENING.md` |

## 2. Production : état réel (lecture seule, projet `gzispjfoywklpqatjyop`)

| Mesure | Valeur |
| --- | --- |
| Migrations enregistrées | 11, de septembre au 17 octobre 2026 (dernière : `20261017182228 archive_prelaunch_demo_content_20261017`) |
| Migrations 90 à 106 | **aucune appliquée** |
| Fonctions `public` / exécutables par `anon` | 134 / 82 |
| Fonctions SECURITY DEFINER non-déclencheur exécutables par `anon` | 12 |
| Aides internes exécutables par `anon` (migration 95 absente) | `lyann_insert_notification`, `lyann_pair_conversation`, `lyann_ensure_support_welcome` |
| Fonctions `lyann_dispute_settlement_*` | 0 (105 absente) |
| Politique INSERT sur `disputes` | `disputes_insert_policy` encore présente (100 absente) |
| Privilèges par défaut des fonctions `public` | `anon`, `authenticated`, `service_role` : EXECUTE (97 absente) |
| Données | 7 paiements `SUCCEEDED`, 0 litige, missions : 1 `AGREED`, 6 `COMPLETED` |

Écarts critiques, par migration manquante :

| N° | Conséquence en Production | Criticité |
| --- | --- | --- |
| 95 | trois fonctions internes (notification, appariement de conversation, message d'accueil support) appelables par un visiteur non connecté | **critique** |
| 90, 91 | lecture et privilèges des annonces non durcis | élevée |
| 94 | lectures publiques de détails de membres (avis, portfolio, recommandations, profil) non verrouillées | élevée |
| 96 | politique d'insertion sur `conversations` non verrouillée | élevée |
| 99, 100 | garde-fous financiers (plafond de mission, dédoublonnage) absents ; politique d'insertion directe sur `disputes` | élevée |
| 101 à 104 | synchronisation paiement/jalon, annonce terminée après dernière libération, frais, réparation de jalon transféré | élevée (cohérence financière) |
| 105, 106 | répartition partielle | requise pour la V1 |
| 97 | défauts d'exposition des futures fonctions | moyenne |

**Risque d'ordre** : le code de la branche suppose les migrations 90–106. Appliquer le code avant le schéma casse des appels ; appliquer le schéma sans répétition, ordre ni sauvegarde est dangereux. Toujours : sauvegarde (`scripts/backup-production-database.js`), schéma d'abord, un fichier à la fois, répétition annulée avant l'application durable, vérification des privilèges, puis seulement le code.

## 3. Migrations (ordre d'application, retour arrière)

Chaque migration a un fichier `*_staging.sql` et un `*_rollback.sql`, sauf mention contraire. Colonne « Production » : **non appliquée** pour tout 90–106.

| N° | Objet | Staging | Production | Retour arrière | Remarque |
| --- | --- | --- | --- | --- | --- |
| 90 | Durcissement RLS lecture des annonces | appliquée | non | oui | |
| 91 | Privilèges dangereux sur `requests` | appliquée | non | oui | |
| 92 | Localisation des annonces | appliquée | non | oui | |
| 93 | Mises en avant éditoriales | appliquée | non | oui | |
| 94 | Verrou détail membre visiteur | appliquée, **historique absent** | non | oui | `MIGRATION_94_APPLIED_STAGING.md` |
| 95 | Verrou RPC internes | appliquée, **historique absent** | non | oui | `MIGRATION_95_APPLIED_STAGING.md` |
| 96 | Politique INSERT conversations | appliquée, **historique absent** | non | oui | |
| 97 | Privilèges EXECUTE par défaut | **non appliquée, non répétée** | non | oui | `docs/MIGRATION_97_AUDIT.md` ; à passer en dernier |
| 97b | Retrait d'`anon` sur 24 fonctions de métier | **proposition seule** | non | oui | `docs/proposals/97b_existing_function_exposure_PROPOSAL.sql` |
| 98 | URLs médias des annonces | appliquée | non | non | |
| 99 | Plafond de mission, dédoublonnage | historique seul | non | oui | `99_mission_cap_catalog_readonly.sql` est de lecture seule |
| 100 | Verrou d'écriture directe missions/litiges | appliquée | non | oui | |
| 101 | Annonce terminée après dernière libération | appliquée | non | oui | |
| 102 à 104 | Synchronisation paiement/jalon, frais, réparation | appliquées | non | oui | |
| 105 | Répartition partielle d'un litige | appliquée (`20261120135113`) | non | oui, refuse s'il existe un règlement | exige 101 à 104 |
| 106 | 0/100 : mission annulée, annonce conservée en pause | appliquée (`20261120143600`) | non | oui | exige 105 |

Ordre : 90 → 96, 98 → 106, puis 97, puis 97b si autorisée. Les migrations 46 à 89 du dépôt sont des étapes historiques de Staging : leur écart avec Production doit être relevé objet par objet avant tout plan (l'historique de Production n'en contient pas).

## 4. Paramètres et secrets (noms uniquement)

| Variable | Rôle | Production |
| --- | --- | --- |
| `STRIPE_SECRET_KEY` | clé Stripe | clé Live, jamais dans un projet Staging |
| `STRIPE_PUBLISHABLE_KEY` | clé publique | clé Live |
| `STRIPE_WEBHOOK_SECRET` | signature du webhook | secret du point d'accès Live ; événements : `payment_intent.succeeded`, `.processing`, `.requires_action`, `.payment_failed`, `charge.refunded`, `charge.dispute.created`, `.updated`, `.closed`, `transfer.reversed`, `payout.paid`, `payout.failed`, `account.updated` |
| `STRIPE_LIVE_ENABLED` | autorise le mode Live côté serveur | `true` seulement au moment décidé |
| `STRIPE_TEST_AUTO_REFUND` | remboursement automatique en test | **absente** |
| `LYANN_DISPUTE_SETTLEMENT_EXECUTION` | ouvre l'exécuteur de répartition | **absente** |
| `LYANN_DISPUTE_SETTLEMENT_LIVE_ADMINS`, `…_LIVE_MAX_CENTS`, `…_LIVE_ARMED_UNTIL` | liste blanche, plafond, armement daté (préparés, inactifs : verrou de code fermé) | **absentes** |
| `SUPABASE_URL`, clés Supabase | base | projet Production `gzispjfoywklpqatjyop` |
| `LYANN_FREEZE_LEGACY_TAXONOMY_WRITES` | gel des écritures de taxonomie héritée | à décider avec la migration de taxonomie |
| `LYANN_RUNTIME` | identité d'exécution | à confirmer dans `api/runtime-isolation.js` |

Les comptes Connect doivent être des comptes Live complets (virements et paiements activés) : onboarding hébergé par Stripe, non scriptable.

## 5. Preuves disponibles (Staging, Stripe Test)

- 0/100 : remboursement de 3149, aucun transfert, jalon et mission `CANCELLED`, annonce `PAUSED`.
- 70/30 : remboursement de 900, transfert de 2037 lié à la charge, jalon `RELEASED`, mission et annonce `COMPLETED`.
- Double appel simultané : un seul exécute (409 `SETTLEMENT_IN_PROGRESS`). Rejeu : `idempotent:true`, aucune opération Stripe de plus.
- Republication : l'annonce repasse `OPEN`, un autre Lyanneur peut être invité et déposer un devis, l'ancien devis reste `ACCEPTED` (jamais réactivé).
- Accès : un membre ne peut ni écrire dans `payments` ni appeler les fonctions de règlement.
- Verrou Live : 9 tests prouvent que l'exécuteur reste fermé en Live même avec toutes les variables posées.

## 6. Obstacles restants

Voir le rapport de décision et `docs/LAUNCH_CHECKLIST.md`. En résumé : Production en retard de 17 migrations dont des correctifs de sécurité critiques (95) ; exécution Live de la répartition volontairement verrouillée ; branche non poussée ni relue ; parcours à rôles inversés non terminé (Connect Test A) ; aucun essai Live.
