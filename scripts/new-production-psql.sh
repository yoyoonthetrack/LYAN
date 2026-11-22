#!/bin/zsh
# psql vers la nouvelle Production uniquement (bmbmdnytctdxktwjmmqn), par le pooler en mode session.
# Le mot de passe vient du Trousseau (service lyann-supabase-production, compte postgres) et n'est jamais affiché.
# Usage : scripts/new-production-psql.sh -At -c "SELECT 1"      ou      scripts/new-production-psql.sh -f fichier.sql
# Les options -h, -U, -d et les URI de connexion sont refusées : la cible n'est pas modifiable.
set -eu
REF="bmbmdnytctdxktwjmmqn"
for arg in "$@"; do
  case "$arg" in
    -h*|--host*|-U*|--username*|-d*|--dbname*|postgres://*|postgresql://*|*gzispjfoywklpqatjyop*|*tdktfbtqceldlaeqjtow*)
      echo "refusé : la cible est fixée sur $REF" >&2; exit 2;;
  esac
done
PSQL="${PSQL:-$HOME/hb/Cellar/postgresql@17/17.11_1/bin/psql}"
PGPASSWORD="$(security find-generic-password -s lyann-supabase-production -a postgres -w 2>/dev/null)" || { echo "mot de passe absent du Trousseau (lyann-supabase-production)" >&2; exit 2; }
export PGPASSWORD PGSSLMODE=require PGCONNECT_TIMEOUT=15
exec "$PSQL" -h aws-0-eu-central-1.pooler.supabase.com -p 5432 -U "postgres.$REF" -d postgres -v ON_ERROR_STOP=1 "$@"
