#!/bin/zsh
# Fenêtre d'inscription QA sur la nouvelle Production (bmbmdnytctdxktwjmmqn) — UNIQUEMENT après autorisation explicite.
# Toute écriture exige --execute ; sans lui, le script décrit ce qu'il ferait et ne se connecte pas.
# Les adresses QA sont saisies à l'invite (masquée à l'écran) : elles ne figurent jamais dans le dépôt ni dans la ligne de commande.
#
#   scripts/qa/qa-signup-window.sh status                    lecture seule : crochet, drapeau, liste (adresses masquées)
#   scripts/qa/qa-signup-window.sh install  --execute        applique production-qa-signup-allowlist.sql (table + crochet étendu, fermé)
#   scripts/qa/qa-signup-window.sh add [--days N] --execute  ajoute UNE adresse (invite masquée), validité 1..14 jours
#   scripts/qa/qa-signup-window.sh open     --execute        qa_signup_enabled = on
#   scripts/qa/qa-signup-window.sh close    --execute        qa_signup_enabled = off
#   scripts/qa/qa-signup-window.sh clear    --execute        vide la liste
#   scripts/qa/qa-signup-window.sh rollback --execute        restaure le crochet OWNER-only d'origine et retire table + drapeau
set -eu
HERE="${0:A:h}"
ROOT="${HERE:h:h}"
PSQL_SH="$ROOT/scripts/new-production-psql.sh"
cmd="${1:-status}"; shift || true
EXECUTE=0; DAYS=3
while [ $# -gt 0 ]; do
  case "$1" in
    --execute) EXECUTE=1;;
    --days) shift; DAYS="${1:-}";;
    *) echo "option inconnue : $1" >&2; exit 2;;
  esac; shift
done
case "$DAYS" in ''|*[!0-9]*) echo "--days doit être un entier" >&2; exit 2;; esac
[ "$DAYS" -ge 1 ] && [ "$DAYS" -le 14 ] || { echo "--days entre 1 et 14" >&2; exit 2; }

need_execute() {
  if [ "$EXECUTE" -ne 1 ]; then echo "[simulation] $1 — rien n'est exécuté (ajouter --execute après autorisation)."; exit 0; fi
}
sql() { "$PSQL_SH" -At -c "$1"; }

case "$cmd" in
  status)
    "$PSQL_SH" -At <<'SQL'
SELECT 'hook_md5=' || md5(pg_get_functiondef('public.hook_before_user_created_owner_only(jsonb)'::regprocedure));
SELECT 'qa_flag=' || coalesce((SELECT value FROM public.lyann_runtime_config WHERE key='qa_signup_enabled'), '(absent)');
SELECT 'owner_email_configured=' || ((SELECT value FROM public.lyann_runtime_config WHERE key='owner_signup_email') IS NOT NULL);
SELECT 'allowlist_table=' || (to_regclass('public.lyann_qa_signup_allowlist') IS NOT NULL);
SQL
    if [ "$(sql "SELECT to_regclass('public.lyann_qa_signup_allowlist') IS NOT NULL")" = "t" ]; then
      "$PSQL_SH" -At -c "SELECT 'allowlist ' || label || ' ' || left(email,2) || '***@' || split_part(email,'@',2) || ' expire ' || expires_at FROM public.lyann_qa_signup_allowlist ORDER BY created_at"
    fi;;
  install)
    need_execute "appliquerait scripts/sql/production-qa-signup-allowlist.sql sur bmbmdnytctdxktwjmmqn (crochet étendu, fenêtre fermée)"
    "$PSQL_SH" -1 -f "$ROOT/scripts/sql/production-qa-signup-allowlist.sql"
    sql "SELECT 'qa_flag=' || coalesce((SELECT value FROM public.lyann_runtime_config WHERE key='qa_signup_enabled'),'(absent)')";;
  add)
    need_execute "ajouterait une adresse QA (invite masquée) valable ${DAYS} jour(s)"
    printf "Adresse QA (masquée) : "; read -rs addr; echo
    addr="$(printf '%s' "$addr" | tr '[:upper:]' '[:lower:]' | tr -d '[:space:]')"
    case "$addr" in *[!a-z0-9._+@-]*|'') echo "adresse refusée (caractères non admis)" >&2; exit 2;; esac
    printf '%s' "$addr" | grep -Eq '^[a-z0-9._+-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$' || { echo "format d'adresse invalide" >&2; exit 2; }
    printf "INSERT INTO public.lyann_qa_signup_allowlist(email,label,expires_at) VALUES ('%s','qa', now() + interval '%s days') ON CONFLICT (email) DO UPDATE SET expires_at = EXCLUDED.expires_at;\n" "$addr" "$DAYS" | "$PSQL_SH" -q -f -
    echo "adresse ajoutée (${addr:0:2}***@${addr#*@}), validité ${DAYS} jour(s)";;
  open)
    need_execute "positionnerait qa_signup_enabled = on"
    sql "INSERT INTO public.lyann_runtime_config(key,value) VALUES ('qa_signup_enabled','on') ON CONFLICT (key) DO UPDATE SET value='on'; SELECT 'qa_flag=on'";;
  close)
    need_execute "positionnerait qa_signup_enabled = off"
    sql "INSERT INTO public.lyann_runtime_config(key,value) VALUES ('qa_signup_enabled','off') ON CONFLICT (key) DO UPDATE SET value='off'; SELECT 'qa_flag=off'";;
  clear)
    need_execute "viderait public.lyann_qa_signup_allowlist"
    sql "DELETE FROM public.lyann_qa_signup_allowlist; SELECT 'allowlist_rows=' || count(*) FROM public.lyann_qa_signup_allowlist";;
  rollback)
    need_execute "appliquerait production-qa-signup-allowlist-rollback.sql (retour au crochet OWNER-only d'origine)"
    "$PSQL_SH" -1 -f "$ROOT/scripts/sql/production-qa-signup-allowlist-rollback.sql"
    sql "SELECT 'hook_md5=' || md5(pg_get_functiondef('public.hook_before_user_created_owner_only(jsonb)'::regprocedure))";;
  *) echo "commande inconnue : $cmd" >&2; exit 2;;
esac
