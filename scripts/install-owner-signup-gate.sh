#!/bin/zsh
# Installe le verrou d'inscription Google réservé au propriétaire, sur la nouvelle Production uniquement.
#
#   zsh scripts/install-owner-signup-gate.sh
#
# L'adresse Gmail est saisie au clavier, sans écho (deux fois), puis transmise à psql par l'entrée standard :
# elle n'apparaît ni dans les arguments d'un processus, ni dans l'historique du shell, ni dans un fichier ou un journal local.
# Elle n'est écrite qu'à un seul endroit : lyann_runtime_config.owner_signup_email, dans la base de la nouvelle Production.
# Ce script n'ouvre pas les inscriptions, ne crée aucun compte et n'attribue aucun rôle.
set -eu
set -o pipefail
HERE="${0:A:h}"

if [[ ! -t 0 ]]; then
  echo "refusé : l'adresse se saisit au clavier, un terminal interactif est requis." >&2
  exit 2
fi

addr="" ; again=""
read -rs "addr?Adresse Gmail du propriétaire (saisie masquée) : " ; echo
read -rs "again?Saisissez-la une seconde fois : " ; echo
addr="${${addr:l}//[[:space:]]/}"
again="${${again:l}//[[:space:]]/}"

if [[ -z "$addr" || "$addr" != "$again" ]]; then
  echo "refusé : les deux saisies diffèrent ou sont vides. Rien n'a été modifié." >&2
  unset addr again ; exit 2
fi
if [[ ! "$addr" =~ '^[a-z0-9._+-]+@gmail\.com$' ]]; then
  echo "refusé : une adresse @gmail.com valide est requise. Rien n'a été modifié." >&2
  unset addr again ; exit 2
fi

echo "Installation du verrou sur bmbmdnytctdxktwjmmqn (aucune inscription n'est ouverte par ce script)…"
{
  print -r -- "SET lyann.allow_signup_gate = 'on';"
  print -r -- "SET lyann.owner_email = '${addr}';"
  cat "$HERE/sql/production-owner-signup-gate.sql"
} | "$HERE/new-production-psql.sh" -X -q -f -
unset addr again

echo "Verrou installé. Contrôles :"
"$HERE/new-production-psql.sh" -X -At -F '|' -f "$HERE/sql/production-verify-owner-signup-gate.sql"
