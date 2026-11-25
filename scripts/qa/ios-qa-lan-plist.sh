#!/bin/zsh
# Autorise, POUR UN BUILD iOS QA SEULEMENT, l'accès HTTP au réseau local (backend de test du Mac). Réversible.
#   scripts/qa/ios-qa-lan-plist.sh status|apply|revert
# apply : ajoute NSAppTransportSecurity > NSAllowsLocalNetworking = true (réseau local uniquement, pas d'ouverture générale) et la
#         description de la permission « Réseau local » ; sauvegarde l'original dans /tmp. revert : restaure l'original (git checkout).
# Le Info.plist versionné ne doit JAMAIS contenir ces clés : un test le vérifie (tests/qa-hosted-scripts.test.js).
set -eu
HERE="${0:A:h}"; ROOT="${HERE:h:h}"
PLIST="$ROOT/ios/App/App/Info.plist"
PB=/usr/libexec/PlistBuddy
case "${1:-status}" in
  status)
    if $PB -c "Print :NSAppTransportSecurity:NSAllowsLocalNetworking" "$PLIST" >/dev/null 2>&1; then echo "LAN QA : ACTIVE (build QA seulement, à restaurer)"; else echo "LAN QA : absente (état versionné)"; fi;;
  apply)
    cp "$PLIST" "/tmp/lyann-Info.plist.orig"
    $PB -c "Add :NSAppTransportSecurity:NSAllowsLocalNetworking bool true" "$PLIST"
    $PB -c "Add :NSLocalNetworkUsageDescription string LYANN QA : joindre le serveur de test du Mac sur le réseau local." "$PLIST"
    echo "appliqué (original sauvegardé dans /tmp/lyann-Info.plist.orig). Penser à : scripts/qa/ios-qa-lan-plist.sh revert";;
  revert)
    git -C "$ROOT" checkout -- ios/App/App/Info.plist
    echo "restauré depuis git";;
  *) echo "usage : status|apply|revert" >&2; exit 2;;
esac
