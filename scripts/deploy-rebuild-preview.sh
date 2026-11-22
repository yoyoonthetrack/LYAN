#!/bin/sh
# PRÉPARÉ, NON EXÉCUTÉ. Preview isolée de lyann-rebuild-preview uniquement (nouvelle Production Supabase bmbmdnytctdxktwjmmqn).
# N'utilise jamais --prod ni --environment production, ne touche aucun alias ni domaine, ne vise jamais le projet public (lyan)
# ni celui de Staging. Une Preview reçoit sa propre URL (lyann-rebuild-preview-<id>-yoyo-d85d.vercel.app), n'enregistre aucun cron
# et ne reçoit que les variables du scope Preview du projet. Aucun secret ne passe par ce script : ils vivent dans le projet Vercel.
# Exige son autorisation explicite : LYANN_AUTHORIZE_REBUILD_PREVIEW=1. À sec : LYANN_REBUILD_PREVIEW_DRY_RUN=1
# (construit le paquet, affiche la commande, ne déploie rien).
#
# Ce qui part n'est PAS l'arbre de travail : c'est un paquet exporté d'UN commit avec git archive (scripts/build-rebuild-package.js),
# filtré par config/rebuild-preview-package.json, puis revérifié par le build Vercel (scripts/build-rebuild-preview.js : SHA, empreintes,
# ressources de carte, verrou rebuild). Un fichier non commité ou ignoré ne peut pas partir. Commit à publier : LYANN_PREVIEW_COMMIT (HEAD par défaut).

set -eu

if [ "${LYANN_AUTHORIZE_REBUILD_PREVIEW:-}" != "1" ]; then
  echo "REFUS : Preview rebuild non autorisée. Rien n'a été publié."
  exit 1
fi

node scripts/rebuild-preview-gate.js --check-link
VERCEL_EXPORTS=$(node scripts/rebuild-preview-gate.js --print-env)
eval "$VERCEL_EXPORTS"
node scripts/rebuild-preview-gate.js

RELEASE_SHA=$(git rev-parse --verify "${LYANN_PREVIEW_COMMIT:-HEAD}^{commit}")
if [ "$RELEASE_SHA" != "$(git rev-parse HEAD)" ]; then
  echo "AVERTISSEMENT : le commit à déployer (${RELEASE_SHA}) n'est pas HEAD."
fi

PACKAGE_ROOT="${LYANN_PREVIEW_PACKAGE_DIR:-$(mktemp -d "${TMPDIR:-/tmp}/lyann-rebuild-preview.XXXXXX")}"
SUMMARY=$(node scripts/build-rebuild-package.js --commit "$RELEASE_SHA" --out "$PACKAGE_ROOT")
PACKAGE_SHA=$(printf '%s' "$SUMMARY" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).manifestSha256))')
FILE_COUNT=$(printf '%s' "$SUMMARY" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).fileCount))')
PACKAGE_DIR="$PACKAGE_ROOT/package"
mkdir -p "$PACKAGE_DIR/.vercel"
cp .vercel/project.json "$PACKAGE_DIR/.vercel/project.json"
echo "Paquet : ${FILE_COUNT} fichiers, commit ${RELEASE_SHA}, empreinte ${PACKAGE_SHA}"
echo "Dossier : ${PACKAGE_DIR} (preuves : ${PACKAGE_ROOT}/evidence)"

DEPLOY_CMD="npx vercel deploy --local-config vercel.rebuild-preview.json --project ${VERCEL_PROJECT_ID} --scope ${VERCEL_ORG_ID} --environment preview --yes"
BUILD_FLAGS="--build-env LYANN_VERCEL_CLI_DEPLOY=1 --build-env VERCEL_PROJECT_NAME=lyann-rebuild-preview --build-env LYANN_RELEASE_SHA=${RELEASE_SHA} --env LYANN_RELEASE_SHA=${RELEASE_SHA} --meta lyannReleaseSha=${RELEASE_SHA} --meta lyannPackageSha256=${PACKAGE_SHA}"

if [ "${LYANN_REBUILD_PREVIEW_DRY_RUN:-}" = "1" ]; then
  echo "À SEC ${DEPLOY_CMD} ${BUILD_FLAGS}"
  exit 0
fi

cd "$PACKAGE_DIR"
# shellcheck disable=SC2086
${DEPLOY_CMD} ${BUILD_FLAGS}

echo "Preview protégée par Vercel (401 sans session). Contrôle : /v1/runtime/identity doit renvoyer commit=${RELEASE_SHA}, vercel_env=preview, kind=rebuild, isolation=REBUILD_ISOLATED, supabase_ref=bmbmdnytctdxktwjmmqn."
echo "Empreinte du paquet envoyé : ${PACKAGE_SHA} (${PACKAGE_ROOT}/evidence/package-manifest.sha256)"
echo "Suppression : npx vercel remove <url-de-la-preview> --scope ${VERCEL_ORG_ID}"
