# Migration 105 — répartition partielle d'un litige : répétition annulée sur Staging

Statut : migration APPLIQUÉE sur Staging le 2026-11-20 (version `20261120135113`, nom `105_dispute_settlement_staging`), après autorisation explicite de Yoann. Rien n'est appliqué en Production. Fichiers : `105_dispute_settlement_staging.sql` et `105_dispute_settlement_rollback.sql`.
Cible : Staging `tdktfbtqceldlaeqjtow` uniquement. Production interdite.

## Ce que la migration ajoute

- `disputes` : `provider_share_pct` (0 à 99), montants décidés (`settlement_total_cents`, `settlement_refund_cents`, `settlement_release_cents`, `settlement_retained_cents`), `settlement_status` (`PLANNED`, `REFUND_DONE`, `DONE`, `REVIEW`), identifiants de remboursement et de transfert, auteur et date de décision et d'exécution.
  Contrainte : remboursé + versé + conservé = total. Index unique : un seul règlement par paiement.
- `dispute_settlement_runtime` : bail d'exécution (jeton, porteur, échéance), numéro d'essai du transfert, dernière erreur. RLS active, aucun droit pour `anon` et `authenticated`.
- Neuf fonctions `SECURITY DEFINER` réservées à `service_role` : `decide`, `claim`, `release`, `reserve_refund`, `unreserve_refund`, `record_refund`, `bump_attempt`, `review`, `record_transfer`, plus deux aides internes (`log`, `claim_ok`). Chaque écriture vérifie le jeton de bail (valide et non expiré), rejoue sans effet double et écrit l'audit (`dispute_events` + `admin_audit_events`) dans la même transaction.
- `lyann_request_money_settled` (migration 101) : un jalon RELEASED dont le paiement est `PARTIALLY_REFUNDED` compte comme livré uniquement si un règlement `DONE` porte exactement le transfert enregistré.
- Aucune opération Stripe dans le SQL.

## Point découvert pendant la répétition

Un premier essai a échoué : la fin de demande (garde de la migration 88/101) refusait le passage du jalon à RELEASED parce que le règlement n'était pas encore `DONE` au moment de la mise à jour. `record_transfer` passe désormais le litige à `DONE` avant le jalon. Le second essai a validé l'ordre.

Autre fait vérifié dans le code existant : la synchronisation 102/103 ne traite pas un jalon `DISPUTED` (état inattendu, verdict `review`). Pour 0/100, `record_refund` annule donc le jalon lui-même, dans la même transaction.

## Méthode

Script unique envoyé par `execute_sql` : migration (sans BEGIN/COMMIT) puis bloc `DO` de scénarios sur quatre litiges QA existants (paiements gelés), terminé par `RAISE EXCEPTION 'RESULT…' USING ERRCODE='ZZ001'`. Tout est annulé : aucune ligne, colonne ni fonction n'a été créée sur Staging.

## Résultats (second essai)

| Contrôle | Résultat |
|---|---|
| Pourcentage 100, note vide, plan différent du calcul de la base | `INVALID_PERCENT`, `NOTE_REQUIRED`, `PLAN_MISMATCH` |
| 70/30 sur un service de 33,00 € (total 34,49 €) | décidé : remboursement 9,90 €, versement 22,41 €, conservé 2,18 € ; litige `RESOLVED_PARTIAL`, règlement `PLANNED` |
| Seconde décision sur le même litige | `ALREADY_DECIDED` |
| Deux exécutants | un seul obtient le bail, l'autre `SETTLEMENT_IN_PROGRESS` |
| Mauvais jeton, mauvais montant, identifiant de remboursement invalide, transfert avant remboursement | `CLAIM_LOST`, `AMOUNT_MISMATCH`, `INVALID_REFUND_ID`, `SETTLEMENT_STATE` |
| Remboursement enregistré, puis rejoué | `REFUND_DONE`, puis `idempotent` |
| Grand livre après remboursement | `PARTIALLY_REFUNDED`, 990 remboursés, service remboursé 990, frais client remboursés 0, commission non prélevée 30, net non versé 960 |
| Transfert : mauvais montant, identifiant invalide | `AMOUNT_MISMATCH`, `INVALID_TRANSFER_ID` |
| Transfert enregistré, puis rejoué | `DONE`, puis `idempotent` |
| État final | paiement `TRANSFERRED`, jalon `RELEASED`, demande `COMPLETED`, `lyann_request_money_settled` vrai, verdict de synchronisation `partial` |
| Nouvelle prise de bail après `DONE` | `ALREADY_DONE` |
| Audit | 3 événements de litige et 3 événements d'audit (décision, remboursement, transfert) |
| 0/100 sur 33,49 € | `DONE` en une écriture, paiement `REFUNDED`, frais client remboursés 149, jalon `CANCELLED`, verdict `in_sync` |
| Bail expiré | écriture refusée (`CLAIM_LOST`), reprise par un nouveau bail, ancien jeton toujours refusé, dernière erreur conservée |
| Revue manuelle | règlement `REVIEW`, prise de bail refusée (`REVIEW_REQUIRED`) |
| Droits | `authenticated` et `anon` sans accès aux fonctions ni à la table runtime, `service_role` autorisé |

## Application

À faire seulement après autorisation explicite de Yoann : `apply_migration` sur Staging, puis relecture des fonctions et des droits. Le rollback refuse de s'exécuter tant qu'un règlement existe.

## Ajout avant application : 0/100

Après remboursement intégral confirmé, `record_refund` passe aussi la mission et l'annonce à `CANCELLED` quand toutes les étapes du devis retenu sont annulées. Sinon l'annonce restait `IN_PROGRESS` et la mission `AGREED`. Les gardes de fin de demande (88/101) acceptent ce passage car le paiement est `REFUNDED` et le jalon `CANCELLED` (aucun argent engagé). Les répartitions partielles ne passent pas par cette branche.

## Vérifications après application (Staging)

- 11 fonctions `lyann_dispute_settlement_*` : `SECURITY DEFINER`, `search_path = public, pg_temp`, `EXECUTE` pour `service_role` seulement (`anon` et `authenticated` : refusé).
- Table `dispute_settlement_runtime` : RLS active, aucune politique, droits `service_role` et `postgres` seulement.
- Contrainte `chk_disputes_settlement` et index unique `uq_disputes_one_settlement_per_payment` présents.
- Aucune ligne modifiée : empreintes des tables `payments`, `milestones` et des colonnes d'origine de `disputes` identiques avant et après (49 litiges, aucun règlement).
- `lyann_request_money_settled` : droits inchangés (anon refusé, authenticated et service_role autorisés).
- Scénarios fonctionnels rejoués sur les fonctions réelles dans une transaction annulée : tous conformes, dont 0/100 (mission `AGREED` vers `CANCELLED`, annonce `IN_PROGRESS` vers `CANCELLED`, aucune notification créée par la base).

## Migration 106 (2026-11-20) : 0/100 conserve l'annonce

Décision de Yoann : après remboursement intégral confirmé, les jalons et la mission passent à `CANCELLED`, l'annonce n'est ni supprimée ni annulée ni rouverte automatiquement. `106_dispute_settlement_full_refund_keeps_request_staging.sql` remplace `record_refund` : une annonce `IN_PROGRESS` ou `ASSIGNED` passe à `PAUSED` (état déjà utilisé après acceptation d'un devis, `auto_close_at` vide donc aucune fermeture automatique). Une annonce `OPEN`, `PAUSED` ou `CLOSED` n'est pas modifiée. Le demandeur la republie avec le sélecteur d'état existant (`OPEN`). Appliquée sur Staging, vérifiée dans une transaction annulée : mission `AGREED` vers `CANCELLED`, annonce `IN_PROGRESS` vers `PAUSED`, republication `OPEN` possible, créneau d'invitation de la mission libéré. Le devis reste `ACCEPTED`, comme après un remboursement standard : le même Lyanneur ne peut pas déposer un nouveau devis sur la même invitation (index `idx_quotes_one_active_per_invitation`) ; les autres Lyanneurs le peuvent. Retour arrière : `106_..._rollback.sql`.
