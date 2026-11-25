#!/bin/zsh
# Redirige les webhooks Stripe TEST vers le serveur local (aucune exposition publique, aucun déploiement) avec le Stripe CLI.
#   scripts/qa/stripe-listen.sh [port]      (défaut 8787 : le port de scripts/qa/local-server)
# Le Stripe CLI doit être connecté à un compte en MODE TEST. Le secret whsec_ de la session est écrit (0600) dans
# ~/.lyann-qa/stripe-test.env sans être affiché ; relancez ensuite le serveur local pour qu'il le lise.
set -eu
PORT="${1:-8787}"
case "$PORT" in ''|*[!0-9]*) echo "port invalide" >&2; exit 2;; esac
command -v stripe >/dev/null || { echo "Stripe CLI absent (brew install stripe/stripe-cli/stripe)" >&2; exit 2; }
DIR="$HOME/.lyann-qa"; FILE="$DIR/stripe-test.env"
umask 077; mkdir -p "$DIR"; chmod 700 "$DIR"
SECRET="$(stripe listen --print-secret 2>/dev/null | tr -d '[:space:]')"
case "$SECRET" in whsec_?*) ;; *) echo "secret de webhook illisible : le Stripe CLI est-il connecté (stripe login) ?" >&2; exit 2;; esac
touch "$FILE"; chmod 600 "$FILE"
grep -v '^STRIPE_WEBHOOK_SECRET=' "$FILE" > "$FILE.tmp" || true
echo "STRIPE_WEBHOOK_SECRET=$SECRET" >> "$FILE.tmp"; mv "$FILE.tmp" "$FILE"; chmod 600 "$FILE"
echo "secret de webhook mis à jour dans $FILE (non affiché). Écoute sur http://127.0.0.1:$PORT/v1/payments/webhook — Ctrl-C pour arrêter."
exec stripe listen --forward-to "http://127.0.0.1:$PORT/v1/payments/webhook"
