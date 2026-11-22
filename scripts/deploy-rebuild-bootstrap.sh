#!/bin/sh
# PRÉPARÉ, NON EXÉCUTÉ. Déploiement d'amorçage UNIQUE du projet isolé lyann-rebuild-preview.
#
# Pourquoi : Vercel classe le premier déploiement d'un projet vide en Production, même avec --environment preview.
# Ce déploiement est INERTE : une page statique + des en-têtes (bootstrap/rebuild-preview). Aucune variable n'est transmise
# (ni --env, ni --build-env), le projet n'a aucune variable en scope Production, aucune fonction, aucun build, aucun cron.
# L'application rebuild n'est pas déployée ici : elle reste refusée sur la Production Vercel par assertHostedIsolation.
#
# Seul script du dépôt qui utilise --prod, et seulement pour CE projet (garde de cible + contrôle de l'état distant ci-dessous).
# Jamais d'alias, de domaine, de variable Vercel, de projet public (lyan) ni de Staging.
# Exige : LYANN_AUTHORIZE_REBUILD_BOOTSTRAP=1. À sec : LYANN_REBUILD_BOOTSTRAP_DRY_RUN=1 (tous les contrôles, aucun déploiement).
set -eu

if [ "${LYANN_AUTHORIZE_REBUILD_BOOTSTRAP:-}" != "1" ]; then
  echo "REFUS : amorçage non autorisé. Rien n'a été publié."
  exit 1
fi

node scripts/rebuild-preview-gate.js --check-link
VERCEL_EXPORTS=$(node scripts/rebuild-preview-gate.js --print-env)
eval "$VERCEL_EXPORTS"
node scripts/rebuild-preview-gate.js

if [ -n "$(git status --porcelain)" ]; then
  echo "REFUS : arbre Git non propre."
  exit 1
fi
RELEASE_SHA=$(git rev-parse --verify HEAD)

WORK=$(mktemp -d "${TMPDIR:-/tmp}/lyann-rebuild-bootstrap.XXXXXX")
# Le paquet vient du commit (git archive), jamais de l'arbre de travail.
git archive --format=tar HEAD bootstrap/rebuild-preview | tar -x -C "$WORK"
PACKAGE_DIR="$WORK/bootstrap/rebuild-preview"

# Paquet inerte ET projet distant dans l'état attendu (vide, isolé, protégé, sans domaine, variables Preview uniquement).
node scripts/rebuild-bootstrap-preflight.js "$PACKAGE_DIR"

mkdir -p "$PACKAGE_DIR/.vercel"
cp .vercel/project.json "$PACKAGE_DIR/.vercel/project.json"
echo "Paquet d'amorçage : $(ls "$PACKAGE_DIR" | wc -l | tr -d ' ') fichiers, commit ${RELEASE_SHA}, dossier ${PACKAGE_DIR}"

DEPLOY_CMD="npx vercel deploy --prod --project ${VERCEL_PROJECT_ID} --scope ${VERCEL_ORG_ID} --yes --meta lyannBootstrap=1 --meta lyannReleaseSha=${RELEASE_SHA}"

if [ "${LYANN_REBUILD_BOOTSTRAP_DRY_RUN:-}" = "1" ]; then
  echo "À SEC ${DEPLOY_CMD}"
  exit 0
fi

cd "$PACKAGE_DIR"
# shellcheck disable=SC2086
${DEPLOY_CMD}

echo "Amorçage terminé. Contrôles : le projet a 1 déploiement, la page répond 401 sans session Vercel, aucun domaine ajouté."
echo "Ensuite, déploiements Preview : LYANN_AUTHORIZE_REBUILD_PREVIEW=1 sh scripts/deploy-rebuild-preview.sh"
