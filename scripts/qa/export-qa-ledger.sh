#!/bin/zsh
# Registre financier du périmètre QA (nouvelle Production uniquement, LECTURE SEULE) : à exporter AVANT toute purge.
# La purge supprime les lignes `payments` de Supabase mais pas les objets Stripe Test (PaymentIntent, charge, transfert, compte Connect) :
# ce registre garde de quoi les retrouver et les rapprocher dans le tableau de bord Stripe (mode Test).
#   scripts/qa/export-qa-ledger.sh        écrit ~/.lyann-qa/ledger-payments-<horodatage>.csv et ledger-connect-<horodatage>.csv (0600, hors dépôt)
# Aucun secret : identifiants d'objets, montants et états seulement.
set -eu
HERE="${0:A:h}"; ROOT="${HERE:h:h}"
PSQL_SH="$ROOT/scripts/new-production-psql.sh"
DIR="$HOME/.lyann-qa"; mkdir -p "$DIR"; chmod 700 "$DIR"; umask 077
TS="$(date -u +%Y%m%dT%H%M%SZ)"
PAY="$DIR/ledger-payments-$TS.csv"; CON="$DIR/ledger-connect-$TS.csv"
QA="(SELECT id FROM auth.users WHERE raw_user_meta_data ->> 'account_origin' = 'lyann_qa')"
"$PSQL_SH" -q -c "\\copy (SELECT id, created_at, requester_id, provider_id, milestone_id, payment_status, transfer_status, amount_gross_cents, amount_platform_fee_cents, amount_provider_net_cents, amount_refunded_cents, stripe_payment_intent_id, stripe_charge_id, stripe_transfer_id, stripe_refund_id, stripe_reversal_id FROM public.payments WHERE requester_id IN $QA OR provider_id IN $QA ORDER BY created_at) TO '$PAY' CSV HEADER"
"$PSQL_SH" -q -c "\\copy (SELECT * FROM public.lyann_connect_accounts WHERE user_id IN $QA) TO '$CON' CSV HEADER" 2>/dev/null || { echo "(table des comptes Connect : colonne user_id absente ou table vide, voir le fichier payments)" >&2; : > "$CON"; }
chmod 600 "$PAY" "$CON"
N=$(( $(wc -l < "$PAY") - 1 ))
echo "Registre : $N paiement(s) de test -> $PAY"
echo "Comptes Connect de test -> $CON"
echo "À rapprocher dans Stripe (mode Test) : PaymentIntents non réussis à annuler, objets liés aux identifiants ci-dessus."
