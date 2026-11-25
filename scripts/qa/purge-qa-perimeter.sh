#!/bin/zsh
# Purge du périmètre QA sur la nouvelle Production (comptes account_origin = lyann_qa et leurs dépendances). Voir scripts/sql/production-qa-purge.sql.
#   scripts/qa/purge-qa-perimeter.sh              simulation (lecture : liste ce qui serait supprimé, ne supprime rien)
#   scripts/qa/purge-qa-perimeter.sh --execute    suppression, en UNE transaction, après autorisation explicite
# Les objets Storage éventuels (avatars, pièces jointes des comptes QA) ne sont pas dans la base : à retirer séparément.
set -eu
HERE="${0:A:h}"; ROOT="${HERE:h:h}"
PSQL_SH="$ROOT/scripts/new-production-psql.sh"
if [ "${1:-}" = "--execute" ]; then
  echo "EXÉCUTION de la purge QA sur bmbmdnytctdxktwjmmqn (transaction unique, annulée au moindre écart de comptage)."
  "$PSQL_SH" -1 -v execute=on -f "$ROOT/scripts/sql/production-qa-purge.sql"
else
  "$PSQL_SH" -1 -f "$ROOT/scripts/sql/production-qa-purge.sql"
fi
