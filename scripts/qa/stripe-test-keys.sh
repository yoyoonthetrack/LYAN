#!/bin/bash
# Enregistre les clés Stripe TEST dans ~/.lyann-qa/stripe-test.env (0600) par invite masquée. Rien n'est affiché ni versionné.
# Compatible Bash 3.2 (macOS) et zsh : pas de tranche zsh « [1,15] », seulement ${var:offset:longueur}.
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
[ "${SKID:0:15}" = "${PKID:0:15}" ] || { echo "refusé : la clé publiable n'est pas du même compte Stripe que la clé secrète" >&2; exit 2; }
case "$SKID" in U1RkJLqYzmscXLu*) echo "refusé : ces clés sont celles du compte historique (ancien Staging) ; utilisez un sandbox QA distinct" >&2; exit 2;; esac
# Les clés doivent aussi être celles du compte auquel le profil Stripe CLI « lyann-qa » est connecté (lecture seule, aucune valeur affichée).
EXPECTED="${LYANN_QA_EXPECTED_ACCOUNT:-}"
if [ -z "$EXPECTED" ] && command -v stripe >/dev/null 2>&1; then
  EXPECTED="$(stripe get /v1/account -p "${LYANN_STRIPE_CLI_PROFILE:-lyann-qa}" 2>/dev/null | sed -n 's/.*"id": *"\(acct_[A-Za-z0-9]*\)".*/\1/p' | head -1)"
fi
case "$EXPECTED" in
  acct_1U1RkJLqYzmscXLu) echo "refusé : le profil Stripe CLI vise le compte historique" >&2; exit 2;;
  acct_1?*) [ "${SKID:0:15}" = "${EXPECTED#acct_1}" ] || { echo "refusé : ces clés ne sont pas celles du sandbox du profil lyann-qa ($EXPECTED)" >&2; exit 2; };;
  *) echo "avertissement : identité du profil lyann-qa non lisible ; la concordance sera contrôlée par stripe-test-verify.js" >&2;;
esac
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
