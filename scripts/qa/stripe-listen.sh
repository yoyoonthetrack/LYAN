#!/bin/zsh
# Redirige les webhooks Stripe TEST vers le serveur local (aucune exposition publique, aucun déploiement) avec le Stripe CLI.
#   scripts/qa/stripe-listen.sh [port] [hôte]   (défaut 8787 ; hôte = l'adresse --bind du backend, par défaut l'adresse Wi-Fi de ce Mac)
# Le Stripe CLI doit être connecté à un compte en MODE TEST. Le secret whsec_ de la session est écrit (0600) dans
# ~/.lyann-qa/stripe-test.env sans être affiché ; relancez ensuite le serveur local pour qu'il le lise.
set -eu
PORT="${1:-8787}"
case "$PORT" in ''|*[!0-9]*) echo "port invalide" >&2; exit 2;; esac
HOST="${2:-$(ipconfig getifaddr en0 2>/dev/null || echo 127.0.0.1)}"
[[ "$HOST" =~ '^(127\.0\.0\.1|10(\.[0-9]{1,3}){3}|192\.168(\.[0-9]{1,3}){2}|172\.(1[6-9]|2[0-9]|3[01])(\.[0-9]{1,3}){2})$' ]] || { echo "hôte refusé : adresse IPv4 locale ou privée seulement" >&2; exit 2; }
command -v stripe >/dev/null || { echo "Stripe CLI absent (brew install stripe/stripe-cli/stripe)" >&2; exit 2; }
DIR="$HOME/.lyann-qa"; FILE="$DIR/stripe-test.env"
umask 077; mkdir -p "$DIR"; chmod 700 "$DIR"
SECRET="$(stripe listen --print-secret 2>/dev/null | tr -d '[:space:]')"
case "$SECRET" in whsec_?*) ;; *) echo "secret de webhook illisible : le Stripe CLI est-il connecté (stripe login) ?" >&2; exit 2;; esac
touch "$FILE"; chmod 600 "$FILE"
grep -v '^STRIPE_WEBHOOK_SECRET=' "$FILE" > "$FILE.tmp" || true
echo "STRIPE_WEBHOOK_SECRET=$SECRET" >> "$FILE.tmp"; mv "$FILE.tmp" "$FILE"; chmod 600 "$FILE"
echo "secret de webhook mis à jour dans $FILE (non affiché). Écoute sur http://$HOST:$PORT/v1/payments/webhook — Ctrl-C pour arrêter."
exec stripe listen --forward-to "http://$HOST:$PORT/v1/payments/webhook"
