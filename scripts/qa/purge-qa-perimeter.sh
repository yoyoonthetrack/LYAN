#!/bin/zsh
# Purge du périmètre QA sur la nouvelle Production (comptes account_origin = lyann_qa et leurs dépendances). Voir scripts/sql/production-qa-purge.sql.
#   scripts/qa/purge-qa-perimeter.sh                                simulation (lecture : liste ce qui serait supprimé, ne supprime rien)
#   scripts/qa/purge-qa-perimeter.sh --execute [--ledger FICHIER]   suppression, en UNE transaction, après autorisation explicite
# JAMAIS lancé automatiquement. S'il existe des paiements de test dans le périmètre, --ledger est obligatoire : c'est le registre écrit par
# scripts/qa/export-qa-ledger.sh (0600, comptant exactement les paiements actuels). La purge refuse toujours un paiement non soldé.
# Les objets Storage éventuels (avatars, pièces jointes des comptes QA) et les objets Stripe Test ne sont pas dans la base : à traiter séparément.
set -eu
HERE="${0:A:h}"; ROOT="${HERE:h:h}"
PSQL_SH="$ROOT/scripts/new-production-psql.sh"
if [ "${1:-}" = "--execute" ]; then
  LEDGER=""; [ "${2:-}" = "--ledger" ] && LEDGER="${3:-}"
  QA="(SELECT id FROM auth.users WHERE raw_user_meta_data ->> 'account_origin' = 'lyann_qa')"
  NOW_PAY="$("$PSQL_SH" -At -c "SELECT count(*) FROM public.payments WHERE requester_id IN $QA OR provider_id IN $QA")"
  ACK=""
  if [ "$NOW_PAY" != "0" ]; then
    [ -n "$LEDGER" ] && [ -f "$LEDGER" ] || { echo "refusé : $NOW_PAY paiement(s) de test. Exporter d'abord : scripts/qa/export-qa-ledger.sh, puis --execute --ledger <fichier>." >&2; exit 2; }
    [ "$(stat -f '%Lp' "$LEDGER")" = "600" ] || { echo "refusé : $LEDGER doit être en 0600" >&2; exit 2; }
    head -1 "$LEDGER" | grep -q '^id,created_at,requester_id,provider_id' || { echo "refusé : $LEDGER n'est pas un registre exporté" >&2; exit 2; }
    LINES=$(( $(wc -l < "$LEDGER") - 1 ))
    [ "$LINES" = "$NOW_PAY" ] || { echo "refusé : le registre compte $LINES paiement(s), la base en compte $NOW_PAY. Ré-exporter." >&2; exit 2; }
    ACK="on"
  fi
  echo "EXÉCUTION de la purge QA sur bmbmdnytctdxktwjmmqn (transaction unique, annulée au moindre écart de comptage)."
  if [ -n "$ACK" ]; then "$PSQL_SH" -1 -v execute=on -v financial_ack=on -f "$ROOT/scripts/sql/production-qa-purge.sql"
  else "$PSQL_SH" -1 -v execute=on -f "$ROOT/scripts/sql/production-qa-purge.sql"; fi
else
  "$PSQL_SH" -1 -f "$ROOT/scripts/sql/production-qa-purge.sql"
fi
