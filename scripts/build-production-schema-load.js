#!/usr/bin/env node
'use strict';

/*
 * Assemble le fichier unique qui charge le schéma LYANN dans un projet Supabase NEUF.
 * Ne se connecte à aucune base et n'exécute rien : il produit un fichier SQL et son empreinte.
 *
 * Entrées (toutes vérifiées par leur empreinte SHA-256 quand un fichier .sha256 existe) :
 *   - staging-schema.sql          export pg_dump du schéma Staging sécurisé (97/97b incluses)
 *   - staging-complements.sql     déclencheurs croisés, politiques et buckets Storage, publication Realtime
 *   - scripts/sql/production-schema-prelude.sql
 *   - scripts/sql/production-realtime-policies.sql
 *   - 107_secdef_search_path_pin_staging.sql (correctif de sécurité, appliqué après le schéma)
 *   - données de référence (optionnel, --reference)
 *
 * Transformations appliquées à l'export, chacune avec un nombre attendu de lignes :
 *   - retrait des méta-commandes psql \restrict et \unrestrict (le chargement peut passer par un client sans psql)
 *   - retrait de `CREATE SCHEMA public;` (le schéma existe déjà dans un projet neuf)
 *   - retrait des `ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin ...` (réservés à la plateforme, déjà en place)
 *
 * Usage : node scripts/build-production-schema-load.js --export-dir <dossier> --out <dossier hors dépôt> [--reference <fichier.sql>]
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const SQL_DIR = path.join(ROOT, 'scripts', 'sql');

function sha256(text) {
    return crypto.createHash('sha256').update(text).digest('hex');
}

function arg(argv, name) {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
}

function insideRepo(dir) {
    const rel = path.relative(ROOT, path.resolve(dir));
    return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function readVerified(file) {
    const text = fs.readFileSync(file, 'utf8');
    const sidecar = file + '.sha256';
    if (fs.existsSync(sidecar)) {
        const expected = fs.readFileSync(sidecar, 'utf8').trim().split(/\s+/)[0];
        if (expected !== sha256(text)) throw new Error('empreinte différente pour ' + file);
    }
    return text;
}

function dropLines(text, predicate, expected, label) {
    const kept = [];
    let removed = 0;
    for (const line of text.split('\n')) {
        if (predicate(line)) removed += 1;
        else kept.push(line);
    }
    if (removed !== expected) throw new Error(label + ' : ' + removed + ' lignes retirées, ' + expected + ' attendues');
    return kept.join('\n');
}

function transformExport(sql) {
    let out = dropLines(sql, (l) => /^\\(un)?restrict(\s|$)/.test(l), 2, 'méta-commandes \\restrict');
    out = dropLines(out, (l) => l === 'CREATE SCHEMA public;', 1, 'CREATE SCHEMA public');
    out = dropLines(out, (l) => l.startsWith('ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin '), 12, 'droits par défaut supabase_admin');
    if (/^\\/m.test(out)) throw new Error('méta-commande psql restante dans l\'export');
    return out;
}

// La migration 107 porte sa propre transaction. Dans le fichier de chargement elle est déjà couverte par la
// transaction unique : on retire son BEGIN et son COMMIT, sinon le COMMIT fermerait le chargement trop tôt.
function stripOwnTransaction(sql) {
    let out = dropLines(sql, (l) => l.trim() === 'BEGIN;', 1, 'BEGIN de la migration 107');
    out = dropLines(out, (l) => l.trim() === 'COMMIT;', 1, 'COMMIT de la migration 107');
    return out;
}

function assemble(parts) {
    const section = (title, body) => '-- ===== ' + title + ' =====\n' + body.trim() + '\n';
    return [
        '-- Chargement du schéma LYANN dans un projet Supabase neuf. Généré, ne pas éditer.',
        'BEGIN;',
        section('1. prélude : garde et droits par défaut', parts.prelude),
        section('2. schéma exporté de Staging', parts.schema),
        'SET search_path TO public, extensions;',
        section('3. compléments : déclencheurs croisés, politiques et buckets Storage, publication Realtime', parts.complements),
        section('4. politiques Realtime', parts.realtime),
        section('4b. correctif 107 : search_path des fonctions SECURITY DEFINER', parts.patch107),
        parts.reference ? section('5. données de référence', parts.reference) : '-- 5. données de référence : non incluses',
        'COMMIT;',
        ''
    ].join('\n');
}

function build({ exportDir, outDir, referenceFile }) {
    if (!exportDir || !outDir) throw new Error('--export-dir et --out sont obligatoires');
    if (insideRepo(outDir)) throw new Error('le dossier de sortie ne doit pas être dans le dépôt');
    const parts = {
        prelude: fs.readFileSync(path.join(SQL_DIR, 'production-schema-prelude.sql'), 'utf8'),
        schema: transformExport(readVerified(path.join(exportDir, 'staging-schema.sql'))),
        complements: readVerified(path.join(exportDir, 'staging-complements.sql')),
        realtime: fs.readFileSync(path.join(SQL_DIR, 'production-realtime-policies.sql'), 'utf8'),
        patch107: stripOwnTransaction(fs.readFileSync(path.join(ROOT, '107_secdef_search_path_pin_staging.sql'), 'utf8')),
        reference: referenceFile ? fs.readFileSync(referenceFile, 'utf8') : ''
    };
    const sql = assemble(parts);
    fs.mkdirSync(outDir, { recursive: true, mode: 0o700 });
    const file = path.join(outDir, 'production-schema-load.sql');
    fs.writeFileSync(file, sql, { mode: 0o600 });
    const digest = sha256(sql);
    fs.writeFileSync(file + '.sha256', digest + '  production-schema-load.sql\n', { mode: 0o600 });
    return { file, sha256: digest, bytes: Buffer.byteLength(sql), lines: sql.split('\n').length };
}

function main(argv = process.argv.slice(2)) {
    try {
        const result = build({
            exportDir: arg(argv, '--export-dir'),
            outDir: arg(argv, '--out'),
            referenceFile: arg(argv, '--reference')
        });
        console.log(JSON.stringify(result, null, 2));
        return 0;
    } catch (error) {
        console.error('ERREUR : ' + error.message);
        return 1;
    }
}

module.exports = { transformExport, stripOwnTransaction, assemble, build, dropLines, insideRepo };
if (require.main === module) process.exitCode = main();
