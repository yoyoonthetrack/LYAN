#!/usr/bin/env node
// Étape de build Vercel de la Preview rebuild UNIQUEMENT (vercel.rebuild-preview.json -> lyann-rebuild-preview).
// Ni la Production publique (scripts/build-web.js), ni Staging (scripts/build-staging-preview.js) ne passent par ici.
//
// Ordre voulu : vérifier le paquet AVANT de réécrire le HTML sur place.
//   1. l'environnement est celui d'une Preview rebuild, cohérent (refus bruyant, aucune valeur imprimée)
//   2. le dossier est exactement le paquet exporté du commit annoncé (LYANN_RELEASE_SHA)
//   3. les ressources de la carte correspondent à leurs empreintes
//   4. build HTML, puis chaque page est revérifiée (verrou rebuild présent, aucune référence Production ou Staging, aucune clé serveur)
const path = require('path');
const integrity = require('./lib/rebuild-preview-integrity');

const root = path.resolve(__dirname, '..');
const fail = (message) => { console.error(`build-rebuild-preview: REFUS : ${message}`); process.exit(1); };

if (!process.env.VERCEL) fail('ce build ne tourne que sur Vercel (VERCEL=1).');

const envProblems = integrity.rebuildPreviewEnvProblems(process.env);
if (envProblems.length) fail(`configuration rebuild incohérente :\n  - ${envProblems.join('\n  - ')}`);

// Même garde que celle du serveur au démarrage : si elle refuse ici, la fonction refuserait aussi toute requête.
const isolation = require('../api/runtime-isolation').assertHostedIsolation(process.env);
if (!isolation.ok) fail(`isolation d'exécution refusée : ${isolation.code}`);

let info;
try {
    info = integrity.verifyPackage(root, process.env.LYANN_RELEASE_SHA);
} catch (error) {
    fail(error.message);
}
console.log(`build-rebuild-preview: paquet ${info.commit} (${info.fileCount} fichiers, empreinte ${info.manifestSha256.slice(0, 12)}…)`);

try {
    console.log(`build-rebuild-preview: ${integrity.verifyMapAssets(root)} ressources de carte vérifiées`);
} catch (error) {
    fail(error.message);
}

const fs = require('fs');
const { buildHtmlFile } = require('../shared-html-build');
const pages = fs.readdirSync(root).filter((file) => file.endsWith('.html'));
for (const page of pages) buildHtmlFile(path.join(root, page));

const built = integrity.builtHtmlProblems(root);
if (built.problems.length) fail(`pages construites invalides :\n  - ${built.problems.join('\n  - ')}`);
console.log(`build-rebuild-preview: ${pages.length} pages construites, ${built.checked} verrouillées sur Supabase ${integrity.REBUILD_REF}`);
