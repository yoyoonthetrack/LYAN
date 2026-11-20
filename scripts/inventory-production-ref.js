'use strict';
/*
 * Inventaire LECTURE SEULE des endroits où une référence de projet Supabase est codée en dur, classés par traitement à prévoir
 * lors de la bascule vers un nouveau projet Production. Ne modifie aucun fichier.
 *
 * Usage : node scripts/inventory-production-ref.js [--ref <réf>] [--json]
 * Par défaut : la référence de l'ancienne Production.
 *
 * Classes :
 *   RUNTIME   code livré aux utilisateurs ou exécuté en Production : doit pointer vers le NOUVEAU projet.
 *   GUARD     garde-fou "interdit hors Production" : la nouvelle réf devient Production ET l'ancienne reste interdite à Staging.
 *   OPS       script d'exploitation Production (sauvegarde, bascule de modération...) : à repointer vers le nouveau projet.
 *   STAGING   script/test Staging qui cite l'ancienne réf comme "à refuser" : à conserver tel quel.
 *   TEST      test unitaire qui utilise la réf comme valeur de référence : à ajuster avec la nouvelle réf.
 *   SQL/DOC   historique et documentation : ne pas modifier.
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const refIdx = process.argv.indexOf('--ref');
const REF = refIdx >= 0 ? process.argv[refIdx + 1] : 'gzispjfoywklpqatjyop';

const RUNTIME = new Set(['api-client.js', 'lyann-runtime-config.js', 'shared-html-build.js', 'payout-account.js', 'api/server.js']);
const GUARD = new Set(['scripts/staging-v2-guard.js', 'scripts/vercel-target-gate.js', 'scripts/lib/package-integrity.js', 'scripts/runtime-ownership-audit.js', 'scripts/verify-staging-release.js']);
const OPS = new Set(['scripts/backup-production-database.js', 'scripts/production-moderation-cutover.js', 'scripts/seed-maison-profiles.js']);

function classify(file) {
    if (RUNTIME.has(file)) return 'RUNTIME';
    if (GUARD.has(file)) return 'GUARD';
    if (OPS.has(file)) return 'OPS';
    if (/^(artifacts|docs)\//.test(file) || /\.md$/.test(file) || /\.sql$/.test(file)) return 'SQL/DOC';
    if (/^tests\//.test(file) || /^test_/.test(file)) return 'TEST';
    return 'STAGING';
}

function anonKeysForRef(text) {
    const found = [];
    for (const m of text.matchAll(/eyJ[A-Za-z0-9_-]{10,}\.([A-Za-z0-9_-]{10,})\.[A-Za-z0-9_-]{10,}/g)) {
        try {
            const p = JSON.parse(Buffer.from(m[1], 'base64url').toString('utf8'));
            if (p.ref === REF) found.push(p.role || 'unknown');
        } catch (_) { /* ignore */ }
    }
    return found;
}

const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0').filter(Boolean)
    .filter((f) => !/^(ios\/App\/App\/public|android\/app\/src\/main\/assets\/public|www|node_modules|ios\/App\/Pods)\//.test(f))
    .filter((f) => !/\.(png|jpg|jpeg|webp|gif|mp4|ico|caf|zip|dump)$/i.test(f));

const rows = [];
for (const f of files) {
    let text;
    try { text = fs.readFileSync(path.join(root, f), 'utf8'); } catch (_) { continue; }
    const refs = text.split(REF).length - 1;
    const keys = anonKeysForRef(text);
    if (refs || keys.length) rows.push({ file: f, class: classify(f), refs, embeddedKeys: keys });
}

const byClass = {};
for (const r of rows) (byClass[r.class] = byClass[r.class] || []).push(r);

if (process.argv.includes('--json')) {
    console.log(JSON.stringify({ ref: REF, byClass }, null, 2));
} else {
    console.log(`Référence : ${REF}  (lecture seule, aucun fichier modifié)`);
    for (const cls of ['RUNTIME', 'GUARD', 'OPS', 'TEST', 'STAGING', 'SQL/DOC']) {
        const list = byClass[cls] || [];
        console.log(`\n[${cls}] ${list.length} fichier(s)`);
        if (cls === 'RUNTIME' || cls === 'GUARD' || cls === 'OPS') {
            for (const r of list) console.log(`  ${r.file}  réf x${r.refs}${r.embeddedKeys.length ? '  clé JWT intégrée (' + r.embeddedKeys.join(',') + ')' : ''}`);
        }
    }
}
