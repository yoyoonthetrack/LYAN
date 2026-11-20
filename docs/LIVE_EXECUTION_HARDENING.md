# Répartition partielle — durcissement de l'exécution Live (préparé, NON déverrouillé)

Décision du 2026-11-20 : la répartition partielle est incluse dans la V1. **Aucune exécution Live n'est autorisée à ce stade.** Ce document décrit ce qui est en place dans le code, ce qui reste fermé et la procédure future. Aucune variable Live n'a été posée, aucun mouvement Stripe Live n'a eu lieu, la Production n'a pas été touchée.

## 1. État actuel : tout reste fermé

| Cas | Résultat |
| --- | --- |
| Indicateur `LYANN_DISPUTE_SETTLEMENT_EXECUTION` absent (défaut) | `EXECUTION_DISABLED` |
| Clé `sk_test_`, base Staging | ouvert **uniquement** si l'indicateur vaut `1` (inchangé, mode `test`) |
| Clé `sk_test_` + base Production | `PRODUCTION_FORBIDDEN` |
| Clé `sk_live_` ou `STRIPE_LIVE_ENABLED=true`, quelle que soit la base | `STRIPE_TEST_ONLY` |
| Toutes les conditions Live réunies (voir §2) | **toujours fermé** : verrou de code `LIVE_EXECUTION_CODE_UNLOCKED = false` |

Deux verrous indépendants, tous deux à lever pour qu'un mouvement Live soit possible :

1. **Verrou de code** : `LIVE_EXECUTION_CODE_UNLOCKED` dans `api/dispute-settlement.js`. Constante, pas une variable d'environnement : elle ne peut pas être ouverte par un réglage d'hébergement. Un test (`tests/dispute-settlement-live-lock.test.js`) échoue si elle change.
2. **Verrou de route** : `rejectProduction` dans `api/server.js`. Les routes `POST …/settlement` (décision) et `POST …/settlement/execute` refusent toute cible Production (`403 PRODUCTION_FORBIDDEN`) avant même l'exécuteur. Inchangé. Un test vérifie sa présence.

## 2. Conditions Live préparées (`liveExecutionReadiness`)

Cumulatives. Chaque condition manquante est nommée, ce qui rend l'état vérifiable sans rien exécuter.

| Code | Condition |
| --- | --- |
| `CODE_LOCKED` | le verrou de code est levé (aujourd'hui : **non**) |
| `EXECUTION_FLAG_ABSENT` | `LYANN_DISPUTE_SETTLEMENT_EXECUTION=1` |
| `STRIPE_KEY_NOT_LIVE` | clé `sk_live_` |
| `STRIPE_LIVE_NOT_ENABLED` | `STRIPE_LIVE_ENABLED=true` |
| `NOT_PRODUCTION_TARGET` | cible Production (une clé Live sur Staging, ou l'inverse, est refusée) |
| `LIVE_ARM_ABSENT_OR_EXPIRED` | `LYANN_DISPUTE_SETTLEMENT_LIVE_ARMED_UNTIL` : date ISO future, **24 h au plus**. L'ouverture expire d'elle-même, elle ne reste jamais ouverte par oubli |
| `ADMIN_NOT_ALLOWLISTED` | l'administrateur qui exécute figure dans `LYANN_DISPUTE_SETTLEMENT_LIVE_ADMINS` (identifiants séparés par des virgules), en plus du droit `finance.refund` |
| `CEILING_MISSING` | `LYANN_DISPUTE_SETTLEMENT_LIVE_MAX_CENTS` : entier > 0 |

Protections associées, actives seulement en mode Live :

- **Plafond par règlement** : remboursement + versement ne dépassent jamais `LYANN_DISPUTE_SETTLEMENT_LIVE_MAX_CENTS` (`LIVE_CEILING_EXCEEDED`, aucun appel Stripe).
- **Mode de la charge** : la charge Stripe doit être dans le mode de l'exécution. Aujourd'hui une charge `livemode:true` est refusée (`CHARGE_LIVEMODE`) ; en mode Live, c'est l'inverse.
- Le reste de la chaîne est celui déjà validé en Stripe Test : bail de 120 s, clés d'idempotence, remboursement avant versement, compte Connect vérifié avant tout remboursement, plafond du versement, revue manuelle en cas de doute.

Lecture seule pour l'équipe : `GET /v1/admin/ops/dispute-settlements/live-readiness` (droit `finance.refund`) renvoie `code_unlocked`, `ready` et la liste `unmet`. Aucun secret, aucune opération Stripe.

## 3. Ce que le code ne fait volontairement pas

- Il ne lève pas le verrou de code, ne lève pas `rejectProduction`, ne pose aucune variable.
- Il n'ajoute aucun mode « automatique » : une exécution reste une action humaine explicite d'un administrateur autorisé.

## 4. Procédure future (à ne suivre qu'après décision explicite)

1. Pré-requis : checklist `docs/LAUNCH_CHECKLIST.md` entièrement verte (migrations Production, Connect Live, tests).
2. Changement de code **dédié, relu** : `LIVE_EXECUTION_CODE_UNLOCKED = true` et remplacement de `rejectProduction` par un refus uniquement si `liveExecutionReadiness` n'est pas prête. Mettre à jour les tests de verrou dans le même changement.
3. Répétition sur Staging avec une clé de test (le mode `test` reste le chemin de répétition).
4. Armement : poser les cinq variables (indicateur, `STRIPE_LIVE_ENABLED`, administrateurs, plafond **bas** pour le premier essai, date d'expiration < 24 h), redéployer.
5. Premier règlement Live minimal (montant très faible, compte Connect de l'équipe), observation Stripe + base, puis retrait des variables et nouveau déploiement.
