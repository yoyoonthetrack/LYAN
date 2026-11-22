#!/usr/bin/env node
// Exporte le paquet de la Preview rebuild depuis un commit Git (jamais depuis l'arbre de travail).
//   node scripts/build-rebuild-package.js [--commit <sha|HEAD>] [--out <dir>]
// Affiche un résumé JSON. Ne déploie rien, ne touche aucun projet Vercel.
'use strict';
const path = require('path');
const os = require('os');
const { buildPackage } = require('./lib/staging-package');

const args = process.argv.slice(2);
const option = (name, fallback) => {
    const at = args.indexOf(name);
    return at >= 0 && args[at + 1] ? args[at + 1] : fallback;
};
const repo = path.resolve(__dirname, '..');
const outDir = path.resolve(option('--out', path.join(os.tmpdir(), 'lyann-rebuild-preview-package')));
try {
    const result = buildPackage({
        repo,
        commit: option('--commit', 'HEAD'),
        outDir,
        rulesFile: path.join('config', 'rebuild-preview-package.json'),
        shippedConfigFile: 'vercel.rebuild-preview.json'
    });
    console.log(JSON.stringify({
        commit: result.commit,
        fileCount: result.fileCount,
        manifestSha256: result.manifestSha256,
        packageDir: result.packageDir,
        evidenceDir: result.evidenceDir,
        excludedFromCommit: result.exclusions
    }, null, 2));
} catch (error) {
    console.error(`build-rebuild-package: REFUS : ${error.message}`);
    process.exit(1);
}
