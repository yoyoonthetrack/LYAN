#!/bin/bash
# Redirige les webhooks Stripe TEST vers le serveur local (aucune exposition publique, aucun déploiement) avec le Stripe CLI.
#   scripts/qa/stripe-listen.sh [port] [hôte]   (défaut 8787 ; hôte = l'adresse --bind du backend, par défaut l'adresse Wi-Fi de ce Mac)
# Le Stripe CLI doit être connecté à un compte en MODE TEST. Le secret whsec_ de la session est écrit (0600) dans
# ~/.lyann-qa/stripe-test.env sans être affiché ; relancez ensuite le serveur local pour qu'il le lise.
set -eu
PORT="${1:-8787}"
case "$PORT" in ''|*[!0-9]*) echo "port invalide" >&2; exit 2;; esac
HOST="${2:-$(ipconfig getifaddr en0 2>/dev/null || echo 127.0.0.1)}"
HOST_RE='^(127\.0\.0\.1|10(\.[0-9]{1,3}){3}|192\.168(\.[0-9]{1,3}){2}|172\.(1[6-9]|2[0-9]|3[01])(\.[0-9]{1,3}){2})$'
[[ "$HOST" =~ $HOST_RE ]] || { echo "hôte refusé : adresse IPv4 locale ou privée seulement" >&2; exit 2; }
command -v stripe >/dev/null || { echo "Stripe CLI absent (brew install stripe/stripe-cli/stripe)" >&2; exit 2; }
# Profil du Stripe CLI DÉDIÉ au sandbox QA (créé par : stripe login -p lyann-qa). Le profil par défaut (ancien sandbox LYANN) n'est jamais utilisé.
PROFILE="${LYANN_STRIPE_CLI_PROFILE:-lyann-qa}"
ACCT="$(stripe get /v1/account -p "$PROFILE" 2>/dev/null | sed -n 's/.*"id": *"\(acct_[A-Za-z0-9]*\)".*/\1/p' | head -1)"
[ -n "$ACCT" ] || { echo "profil « $PROFILE » du Stripe CLI absent ou déconnecté : stripe login -p $PROFILE (dans le sandbox QA)" >&2; exit 2; }
case "$ACCT" in acct_1U1RkJLqYzmscXLu) echo "refusé : le profil « $PROFILE » vise le compte historique (ancien Staging) ; un sandbox QA distinct est exigé" >&2; exit 2;; esac
DIR="$HOME/.lyann-qa"; FILE="$DIR/stripe-test.env"
umask 077; mkdir -p "$DIR"; chmod 700 "$DIR"
SECRET="$(stripe listen --print-secret -p "$PROFILE" 2>/dev/null | tr -d '[:space:]')"
case "$SECRET" in whsec_?*) ;; *) echo "secret de webhook illisible : le Stripe CLI est-il connecté (stripe login) ?" >&2; exit 2;; esac
touch "$FILE"; chmod 600 "$FILE"
grep -v '^STRIPE_WEBHOOK_SECRET=' "$FILE" > "$FILE.tmp" || true
echo "STRIPE_WEBHOOK_SECRET=$SECRET" >> "$FILE.tmp"; mv "$FILE.tmp" "$FILE"; chmod 600 "$FILE"
echo "secret de webhook mis à jour dans $FILE (non affiché). Écoute sur http://$HOST:$PORT/v1/payments/webhook — Ctrl-C pour arrêter."
exec stripe listen -p "$PROFILE" --forward-to "http://$HOST:$PORT/v1/payments/webhook"
