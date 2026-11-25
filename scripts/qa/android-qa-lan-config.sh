#!/bin/zsh
# Autorise le HTTP en clair vers le seul backend QA du réseau local, UNIQUEMENT dans la configuration Android *debug* de la COPIE QA.
#   scripts/qa/android-qa-lan-config.sh apply  <copie-qa> <ip-privée>     écrit android/app/src/debug/{AndroidManifest.xml,res/xml/lyann_qa_network_security.xml}
#   scripts/qa/android-qa-lan-config.sh revert <copie-qa>                  les retire
#   scripts/qa/android-qa-lan-config.sh status <copie-qa>
# Garde-fous : la copie doit être un worktree git balisé par un fichier .lyann-qa-copy (créé à la main, absent du dépôt de référence) ; l'adresse doit être privée ;
# le HTTP en clair est refusé pour toute autre destination (base-config). Rien n'est écrit dans src/main : l'APK release n'est pas concerné.
set -eu
MODE="${1:-}"; ROOT="${2:-}"; HOST="${3:-}"
[ -n "$ROOT" ] && [ -d "$ROOT/android/app/src" ] || { echo "usage : $0 apply|revert|status <copie-qa> [ip]" >&2; exit 2; }
[ -f "$ROOT/.git" ] && [ -f "$ROOT/.lyann-qa-copy" ] || { echo "refusé : $ROOT n'est pas une copie QA balisée (worktree git + fichier .lyann-qa-copy) ; le dépôt de référence n'est jamais modifié" >&2; exit 2; }
DEBUG="$ROOT/android/app/src/debug"; XML="$DEBUG/res/xml/lyann_qa_network_security.xml"; MAN="$DEBUG/AndroidManifest.xml"
case "$MODE" in
  apply)
    [[ "$HOST" =~ '^(10(\.[0-9]{1,3}){3}|192\.168(\.[0-9]{1,3}){2}|172\.(1[6-9]|2[0-9]|3[01])(\.[0-9]{1,3}){2})$' ]] || { echo "refusé : adresse IPv4 privée du réseau local exigée" >&2; exit 2; }
    if [ -e "$MAN" ] && ! grep -q 'lyann_qa_network_security' "$MAN"; then echo "refusé : un AndroidManifest debug existe déjà et n'est pas celui du QA" >&2; exit 2; fi
    mkdir -p "${XML:h}"
    cat > "$XML" <<XMLEOF
<?xml version="1.0" encoding="utf-8"?>
<!-- QA uniquement (debug de la copie) : HTTP en clair vers le backend QA et l'hôte de l'émulateur, rien d'autre. -->
<network-security-config>
    <base-config cleartextTrafficPermitted="false" />
    <domain-config cleartextTrafficPermitted="true">
        <domain includeSubdomains="false">$HOST</domain>
        <domain includeSubdomains="false">10.0.2.2</domain>
    </domain-config>
</network-security-config>
XMLEOF
    cat > "$MAN" <<'MANEOF'
<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    <application android:networkSecurityConfig="@xml/lyann_qa_network_security" />
</manifest>
MANEOF
    echo "appliqué : debug seulement, HTTP en clair limité à $HOST et 10.0.2.2";;
  revert) rm -f "$XML" "$MAN"; rmdir "${XML:h}" "${XML:h:h}" "$DEBUG" 2>/dev/null || true; echo "retiré";;
  status) if [ -e "$XML" ] && [ -e "$MAN" ]; then echo "appliqué"; grep -o '<domain[^>]*>[^<]*' "$XML" | sed 's/<domain[^>]*>//'; else echo "absent"; fi;;
  *) echo "mode inconnu" >&2; exit 2;;
esac
