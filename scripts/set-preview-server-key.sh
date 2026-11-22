#!/bin/zsh
# Transmet la clé secrète DÉDIÉE preview_server du Trousseau macOS vers la variable SUPABASE_SERVICE_ROLE_KEY du projet Vercel
# lyann-rebuild-preview, scope Preview uniquement, type « sensitive » (illisible après coup). La clé passe par un tube :
# jamais dans une variable shell, un argument de commande, un fichier ou l'écran.
#
# Préalable (une seule fois, vous tapez la clé, rien ne s'affiche) :
#   security add-generic-password -a "$USER" -s lyann-supabase-secret-preview-server -w
#
# Usage : zsh scripts/set-preview-server-key.sh
set -u
setopt pipefail

SERVICE='lyann-supabase-secret-preview-server'
PROJECT='lyann-rebuild-preview'
SCOPE='yoyo-d85d'

cd "${0:A:h}/.." || exit 1

if ! security find-generic-password -s "$SERVICE" >/dev/null 2>&1; then
  echo "REFUS : entrée « $SERVICE » absente du Trousseau (voir l'en-tête du script)."
  exit 1
fi

# Contrôle de forme sans rien afficher : sb_secret_ + 16 caractères au moins, et ce n'est pas la clé support_bootstrap.
if ! security find-generic-password -s "$SERVICE" -w 2>/dev/null | grep -Eq '^sb_secret_[A-Za-z0-9_-]{16,}$'; then
  echo "REFUS : la valeur du Trousseau n'a pas la forme d'une clé secrète sb_secret_… (vide, tronquée ou autre type de clé)."
  exit 1
fi
if security find-generic-password -s 'lyann-supabase-service-role-newprod' -w 2>/dev/null | cmp -s - <(security find-generic-password -s "$SERVICE" -w 2>/dev/null); then
  echo "REFUS : c'est la clé support_bootstrap. Créez une clé dédiée preview_server."
  exit 1
fi

echo "Envoi vers $PROJECT (Preview, sensitive)…"
if security find-generic-password -s "$SERVICE" -w 2>/dev/null \
  | npx --yes vercel@latest env add SUPABASE_SERVICE_ROLE_KEY --environment preview --sensitive --yes --project "$PROJECT" --scope "$SCOPE" >/dev/null 2>&1; then
  npx --yes vercel@latest env ls --project "$PROJECT" --scope "$SCOPE" 2>/dev/null | grep -E '^ *SUPABASE_SERVICE_ROLE_KEY ' | sed -E 's/ +eyJ[^ ]*…? +/ (valeur masquée) /'
  echo "OK : SUPABASE_SERVICE_ROLE_KEY enregistrée. Valeur non affichée."
else
  echo "ÉCHEC : variable non enregistrée (existe-t-elle déjà ? voir : npx vercel env ls --project $PROJECT --scope $SCOPE)."
  exit 1
fi
