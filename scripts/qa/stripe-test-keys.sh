#!/bin/zsh
# Enregistre les clés Stripe TEST dans ~/.lyann-qa/stripe-test.env (0600) par invite masquée. Rien n'est affiché ni versionné.
# Refuse toute clé qui n'est pas sk_test_ / pk_test_ / whsec_. Le secret de webhook local s'obtient avec :
#   stripe listen --print-secret      (scripts/qa/stripe-listen.sh le fait pour vous)
set -eu
DIR="$HOME/.lyann-qa"; FILE="$DIR/stripe-test.env"
umask 077; mkdir -p "$DIR"; chmod 700 "$DIR"
printf "STRIPE_SECRET_KEY (sk_test_…, masquée) : "; read -rs SK; echo
printf "STRIPE_PUBLISHABLE_KEY (pk_test_…, masquée) : "; read -rs PK; echo
case "$SK" in sk_test_?*) ;; *) echo "refusé : ce n'est pas une clé sk_test_" >&2; exit 2;; esac
case "$PK" in pk_test_?*) ;; *) echo "refusé : ce n'est pas une clé pk_test_" >&2; exit 2;; esac
# Les deux clés doivent appartenir au même compte (l'identifiant du compte est dans la clé : « 51 » + acct_ sans « acct_1 »).
[[ "$SK" == sk_test_51* && "$PK" == pk_test_51* && ${#SK} -ge 40 && ${#PK} -ge 40 ]] || { echo "refusé : format de clé inattendu (sk_test_51… / pk_test_51… attendus)" >&2; exit 2; }
SKID="${SK#sk_test_51}"; PKID="${PK#pk_test_51}"
[ "${SKID[1,15]}" = "${PKID[1,15]}" ] || { echo "refusé : la clé publiable n'est pas du même compte Stripe que la clé secrète" >&2; exit 2; }
case "$SKID" in U1RkJLqYzmscXLu*) echo "refusé : ces clés sont celles du compte historique (ancien Staging) ; utilisez un sandbox QA distinct" >&2; exit 2;; esac
WH="${STRIPE_WEBHOOK_SECRET:-}"
if [ -z "$WH" ]; then printf "STRIPE_WEBHOOK_SECRET (whsec_…, masqué ; vide = à compléter par stripe-listen.sh) : "; read -rs WH; echo; fi
[ -z "$WH" ] || case "$WH" in whsec_?*) ;; *) echo "refusé : ce n'est pas un whsec_" >&2; exit 2;; esac
{
  echo "LYANN_REBUILD_STRIPE_TEST=enabled"
  echo "STRIPE_SECRET_KEY=$SK"
  echo "STRIPE_PUBLISHABLE_KEY=$PK"
  [ -z "$WH" ] || echo "STRIPE_WEBHOOK_SECRET=$WH"
} > "$FILE"
chmod 600 "$FILE"
echo "écrit : $FILE (0600). Vérification : node scripts/qa/stripe-test-verify.js --env-file $FILE (compte indépendant, profil CLI lyann-qa, webhooks)"
