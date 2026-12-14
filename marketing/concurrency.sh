#!/usr/bin/env bash
# PostgreSQL jetable, socket Unix privé uniquement. Aucune configuration distante.
set -euo pipefail
cd "$(dirname "$0")"
bin=${LYANN_PG_BIN:?PostgreSQL 17 requis}
work=$(mktemp -d /tmp/lyann-mail.XXXXXXXX)
unset PGSERVICE PGSERVICEFILE PGOPTIONS PGHOSTADDR PGHOST PGDATABASE PGUSER PGPASSWORD PGPASSFILE
trap '"$bin/pg_ctl" -D "$work/db" -m immediate stop >/dev/null 2>&1 || true; rm -rf -- "$work"' EXIT
"$bin/initdb" -D "$work/db" -U postgres --auth-local=trust --auth-host=reject -E UTF8 >/dev/null
"$bin/pg_ctl" -D "$work/db" -l "$work/log" -o "-k $work -c listen_addresses=''" -w start
sql() { "$bin/psql" -X -h "$work" -U postgres -d postgres -v ON_ERROR_STOP=1 -Atq "$@"; }
sql -f fixture.sql -f schema.sql
sql <<'SQL'
insert into mail_campaigns(content,days,audience,active) values ('{}',0,'all',true);
insert into auth.users(id,email,email_confirmed_at)
select gen_random_uuid(),'qa'||n||'@example.invalid',clock_timestamp() from generate_series(1,12) n;
insert into profiles(id) select id from auth.users;
insert into mail_preferences(member,consent) select id,true from auth.users;
SQL
claim='select count(*) from public.mail_claim(true,null);'
# La première transaction garde les dix réservations sans les valider.
# La deuxième doit attendre le verrou de contrainte unique.
{
  echo "set role service_role; begin; $claim"
  echo "\\! touch $work/entered"
  echo "\\! while [ ! -f $work/release ]; do sleep .05; done"
  echo 'commit;'
} | sql >"$work/a" &
a=$!
wait_until() {
  for ((i=0;i<200;i++)); do if "$@"; then return; fi; sleep .05; done
  touch "$work/release"
  echo 'Synchronisation des réservations impossible' >&2
  exit 1
}
wait_until test -f "$work/entered"
PGAPPNAME=mail_worker_b sql -c "set role service_role; $claim" >"$work/b" &
b=$!
blocked() { [[ $(sql -c "select count(*) from pg_stat_activity where application_name='mail_worker_b' and wait_event_type='Lock'") == 1 ]]; }
wait_until blocked
touch "$work/release"
wait "$a"
wait "$b"
test "$(cat "$work/a")" = 10
test "$(cat "$work/b")" = 0
test "$(sql -c "set role service_role; $claim")" = 2
test "$(sql -c "set role service_role; $claim")" = 0
test "$(sql -c 'select count(distinct member) from mail_history where simulation')" = 12
test "$(sql -c 'select count(*) from mail_history')" = 12
echo 'PASS : deux sessions concurrentes, 12 membres, 12 réservations simulées, aucun doublon.'
