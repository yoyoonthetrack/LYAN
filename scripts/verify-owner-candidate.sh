#!/bin/zsh
# Contrôle INDÉPENDANT du compte candidat OWNER, sur la nouvelle Production uniquement. Lecture seule : aucune attribution.
#
#   LYANN_NEW_PROD_PUBLISHABLE_KEY=<clé publiable> zsh scripts/verify-owner-candidate.sh <identifiant du récepteur>
#
# L'adresse Gmail est saisie au clavier, sans écho (deux fois), puis transmise à psql par l'entrée standard :
# ni argument de processus, ni historique du shell, ni fichier, ni journal local. Les contrôles n'affichent jamais l'adresse.
# Le script enchaîne avec --phase locked (les inscriptions doivent rester fermées) et s'arrête en code 1 au moindre FAIL.
set -eu
set -o pipefail
HERE="${0:A:h}"

uid="${1:-}"
if [[ ! "$uid" =~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' ]]; then
  echo "usage : LYANN_NEW_PROD_PUBLISHABLE_KEY=... zsh scripts/verify-owner-candidate.sh <identifiant du récepteur (UUID)>" >&2
  exit 2
fi
if [[ -z "${LYANN_NEW_PROD_PUBLISHABLE_KEY:-}" ]]; then
  echo "refusé : LYANN_NEW_PROD_PUBLISHABLE_KEY est requis (clé publiable, pour le contrôle des inscriptions)." >&2
  exit 2
fi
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
  echo "refusé : les deux saisies diffèrent ou sont vides. Rien n'a été lu en base." >&2
  unset addr again ; exit 2
fi
if [[ ! "$addr" =~ '^[a-z0-9._+-]+@gmail\.com$' ]]; then
  echo "refusé : une adresse @gmail.com valide est requise. Rien n'a été lu en base." >&2
  unset addr again ; exit 2
fi

echo "== Contrôle du candidat (bmbmdnytctdxktwjmmqn, lecture seule)"
candidate="$({
  print -r -- "SET lyann.owner_email = '${addr}';"
  print -r -- "SET lyann.owner_user_id = '${uid}';"
  cat "$HERE/sql/production-verify-owner-candidate.sql"
} | "$HERE/new-production-psql.sh" -X -q -At -F '|' -f -)"
unset addr again
print -r -- "$candidate"

echo "== Inscriptions (doivent rester fermées)"
locked="$(node "$HERE/verify-new-production-auth.js" --phase locked)" || true
print -r -- "$locked"

if print -r -- "$candidate"$'\n'"$locked" | grep -q '^FAIL|'; then
  echo "ARRÊT : au moins un contrôle est en échec. Rien n'est attribué." >&2
  exit 1
fi
if ! print -r -- "$candidate" | grep -q '^PASS|RÉSUMÉ|'; then
  echo "ARRÊT : résumé absent. Rien n'est attribué." >&2
  exit 1
fi
echo "Tous les contrôles sont PASS. Aucune attribution n'a été faite."
