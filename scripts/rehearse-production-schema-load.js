#!/usr/bin/env node
'use strict';

/*
 * Répétition locale COMPLÈTE du chargement du schéma LYANN dans un projet Supabase neuf.
 * Ne se connecte à aucun projet Supabase : tout se passe dans un PostgreSQL 17 jetable, créé puis supprimé ici.
 *
 * Étapes :
 *   1. démarre un cluster local jetable, avec les rôles et l'état mesurés sur un projet Supabase neuf
 *   2. restaure la sauvegarde de Staging dans une base de référence, applique la migration 107 sur une copie
 *   3. génère les données de référence, construit le fichier de chargement, vérifie qu'il est reproductible
 *   4. charge le fichier sur une copie vierge, comme `postgres`, en une seule transaction
 *   5. compare l'empreinte du résultat à celle de Staging + 107
 *   6. lance le contrôle de conformité, y compris les accès anon et les fonctions financières
 *   7. prouve que l'import brut sans correction échoue au même contrôle
 *   8. prouve les gardes : cible non vide, mauvais rôle
 *   9. compare le comportement des fonctions corrigées par 107 avant et après
 *  10. supprime le cluster
 *
 * Usage :
 *   node scripts/rehearse-production-schema-load.js --pg-bin <dossier bin de PostgreSQL 17> \
 *        --dump <staging-full.dump> --export-dir <dossier de l'export de schéma> --out <dossier hors dépôt> [--keep]
 *
 * Sortie : un JSON de résultats, code de sortie 0 seulement si tout est PASS.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const loader = require('./build-production-schema-load');

const ROOT = path.resolve(__dirname, '..');
const SQL_DIR = path.join(ROOT, 'scripts', 'sql');
const PORT = '54344';

const KNOWN_BASE_RESTORE_ERROR = /supabase_realtime_messages_publication/;
const KNOWN_FULL_RESTORE_ERROR = /vault|pgbouncer|supabase_vault/i;
const EXCLUDED_BASE_TRIGGERS = /on_auth_user_created|trg_block_restricted_storage|trg_record_public_media_release|trg_refuse_new_public_media/;

const ROLES_SQL = `
CREATE ROLE anon NOLOGIN NOINHERIT;
CREATE ROLE authenticated NOLOGIN NOINHERIT;
CREATE ROLE service_role NOLOGIN NOINHERIT BYPASSRLS;
CREATE ROLE authenticator NOINHERIT LOGIN;
CREATE ROLE dashboard_user NOLOGIN CREATEROLE;
CREATE ROLE pgbouncer LOGIN;
CREATE ROLE supabase_auth_admin LOGIN CREATEROLE;
CREATE ROLE supabase_storage_admin LOGIN CREATEROLE;
CREATE ROLE supabase_realtime_admin NOLOGIN;
CREATE ROLE postgres LOGIN CREATEROLE BYPASSRLS;
GRANT anon, authenticated, service_role, authenticator TO postgres;
GRANT anon, authenticated, service_role TO authenticator;
-- Équivalent local de supautils.policy_grants et drop_trigger_grants, mesurés sur le projet neuf :
-- postgres peut créer des politiques et des déclencheurs sur les tables des schémas de plateforme.
GRANT supabase_storage_admin, supabase_auth_admin, supabase_realtime_admin TO postgres;
CREATE DATABASE fresh OWNER postgres;
`;

const BASELINE_BEFORE_RESTORE_SQL = `
CREATE SCHEMA extensions AUTHORIZATION postgres;
GRANT USAGE ON SCHEMA extensions TO anon, authenticated, service_role, dashboard_user;
CREATE EXTENSION pgcrypto SCHEMA extensions;
CREATE EXTENSION "uuid-ossp" SCHEMA extensions;
CREATE SCHEMA vault AUTHORIZATION supabase_admin;
GRANT USAGE ON SCHEMA vault TO postgres, service_role;
GRANT USAGE ON SCHEMA public TO postgres, anon, authenticated, service_role;
`;

// Droits par défaut mesurés sur le projet neuf (postgres et supabase_admin dans public, postgres dans storage).
const BASELINE_AFTER_RESTORE_SQL = `
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO postgres, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO postgres, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO postgres, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON TABLES TO postgres, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON FUNCTIONS TO postgres, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON SEQUENCES TO postgres, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA storage GRANT ALL ON TABLES TO postgres, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA storage GRANT ALL ON FUNCTIONS TO postgres, anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA storage GRANT ALL ON SEQUENCES TO postgres, anon, authenticated, service_role;
ALTER ROLE postgres SET search_path TO "$user", public, extensions;
ALTER ROLE anon SET search_path TO "$user", public, extensions;
ALTER ROLE authenticated SET search_path TO "$user", public, extensions;
ALTER ROLE service_role SET search_path TO "$user", public, extensions;
CREATE PUBLICATION supabase_realtime;
ALTER PUBLICATION supabase_realtime OWNER TO postgres;
`;

function arg(argv, name) {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
}

function main(argv = process.argv.slice(2)) {
    const pgBin = arg(argv, '--pg-bin');
    const dump = arg(argv, '--dump');
    const exportDir = arg(argv, '--export-dir');
    const outDir = arg(argv, '--out');
    const keep = argv.includes('--keep');
    if (!pgBin || !dump || !exportDir || !outDir) {
        console.error('Usage : --pg-bin <bin> --dump <staging-full.dump> --export-dir <dossier> --out <dossier hors dépôt> [--keep]');
        return 2;
    }
    if (loader.insideRepo(outDir)) {
        console.error('ERREUR : le dossier de sortie ne doit pas être dans le dépôt');
        return 2;
    }

    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'lyann-rehearsal-'));
    fs.chmodSync(work, 0o700);
    const dataDir = path.join(work, 'data');
    const results = [];
    let failed = false;
    const step = (name, ok, detail) => {
        results.push({ step: name, status: ok ? 'PASS' : 'FAIL', detail });
        if (!ok) failed = true;
    };

    const bin = (name) => path.join(pgBin, name);
    const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 1 << 28, input: opts.input, env: { ...process.env, PGCONNECT_TIMEOUT: '10' } });
    const psql = (db, user, sqlOrFile, { file = false, tuples = true, stop = true } = {}) => {
        const args = ['-h', work, '-p', PORT, '-U', user, '-d', db, '-X', '-q'];
        if (stop) args.push('-v', 'ON_ERROR_STOP=1');
        if (tuples) args.push('-At', '-F', '|');
        // Le SQL en ligne passe par l'entrée standard : psql -c l'enveloppe dans une seule transaction.
        if (file) { args.push('-f', sqlOrFile); return run(bin('psql'), args); }
        args.push('-f', '-');
        return run(bin('psql'), args, { input: sqlOrFile });
    };
    const must = (result, what) => {
        if (result.status !== 0) throw new Error(what + ' : ' + (result.stderr || result.stdout).slice(0, 600));
        return result.stdout;
    };
    const lines = (text) => text.split('\n').map((l) => l.trim()).filter(Boolean);
    const fingerprint = (db) => must(psql(db, 'supabase_admin', path.join(SQL_DIR, 'production-schema-fingerprint.sql'), { file: true }), 'empreinte ' + db);
    const createDbFrom = (name, template) => must(psql('postgres', 'supabase_admin', 'DROP DATABASE IF EXISTS ' + name + '; CREATE DATABASE ' + name + ' TEMPLATE ' + template + ' OWNER postgres;', { tuples: false }), 'création ' + name);
    const verify = (db) => lines(must(psql(db, 'supabase_admin', path.join(SQL_DIR, 'production-verify-new-production.sql'), { file: true }), 'contrôle ' + db));

    try {
        fs.mkdirSync(outDir, { recursive: true, mode: 0o700 });

        // 1. cluster jetable
        must(run(bin('initdb'), ['-D', dataDir, '-U', 'supabase_admin', '--auth=trust', '-E', 'UTF8']), 'initdb');
        must(run(bin('pg_ctl'), ['-D', dataDir, '-o', `-p ${PORT} -k ${work} -c listen_addresses=''`, '-l', path.join(work, 'log.txt'), '-w', 'start']), 'démarrage');
        must(psql('postgres', 'supabase_admin', ROLES_SQL, { tuples: false }), 'rôles');
        must(psql('fresh', 'supabase_admin', BASELINE_BEFORE_RESTORE_SQL, { tuples: false }), 'socle avant restauration');

        // socle Auth, Storage et Realtime : structure seulement, sans politiques ni déclencheurs qui appellent public
        const toc = must(run(bin('pg_restore'), ['-l', dump]), 'table des matières');
        const baseToc = toc.split('\n')
            .filter((l) => l && !l.startsWith(';') && / (auth|storage|realtime) /.test(l) && !/TABLE DATA/.test(l) && !/ POLICY /.test(l) && !EXCLUDED_BASE_TRIGGERS.test(l))
            .join('\n') + '\n';
        const tocFile = path.join(work, 'toc-base.txt');
        fs.writeFileSync(tocFile, baseToc);
        const baseRestore = run(bin('pg_restore'), ['-U', 'supabase_admin', '-h', work, '-p', PORT, '-d', 'fresh', '-L', tocFile, dump]);
        const baseErrors = lines(baseRestore.stderr).filter((l) => /^pg_restore: error:/.test(l) && !KNOWN_BASE_RESTORE_ERROR.test(l));
        must(psql('fresh', 'supabase_admin', BASELINE_AFTER_RESTORE_SQL, { tuples: false }), 'socle après restauration');
        const baseline = lines(must(psql('fresh', 'supabase_admin', "SELECT (SELECT count(*) FROM pg_proc WHERE pronamespace='auth'::regnamespace) || '/' || (SELECT count(*) FROM pg_proc WHERE pronamespace='storage'::regnamespace) || '/' || (SELECT count(*) FROM pg_proc WHERE pronamespace='realtime'::regnamespace) || '/' || (SELECT count(*) FROM pg_class WHERE relnamespace='public'::regnamespace)"), 'mesure du socle'))[0];
        step('1. socle projet neuf (fonctions auth/storage/realtime, objets public)', baseErrors.length === 0 && baseline === '4/24/19/0', baseline + (baseErrors.length ? ' ; erreurs : ' + baseErrors.join(' | ') : ''));

        // 2. référence Staging, puis Staging + 107
        must(psql('postgres', 'supabase_admin', 'CREATE DATABASE staging_ref OWNER postgres', { tuples: false }), 'base de référence');
        const fullRestore = run(bin('pg_restore'), ['-U', 'supabase_admin', '-h', work, '-p', PORT, '-d', 'staging_ref', dump]);
        const fullErrors = lines(fullRestore.stderr).filter((l) => /^pg_restore: error:/.test(l) && !KNOWN_FULL_RESTORE_ERROR.test(l));
        step('2a. restauration de la référence Staging (seules erreurs admises : Vault, pgbouncer)', fullErrors.length === 0, fullErrors.length ? fullErrors.slice(0, 3).join(' | ') : 'ok');
        const stagingFp = fingerprint('staging_ref');
        createDbFrom('staging_ref107', 'staging_ref');
        must(psql('staging_ref107', 'supabase_admin', path.join(ROOT, '107_secdef_search_path_pin_staging.sql'), { file: true, tuples: false }), 'migration 107 sur la copie de Staging');
        const expectedFp = fingerprint('staging_ref107');
        const fpDiff = diffLines(stagingFp, expectedFp);
        step('2b. 107 ne change que les 4 fonctions visées, et seulement leur réglage', fpDiff.removed.length === 4 && fpDiff.added.length === 4 && sameKeys(fpDiff), `${fpDiff.removed.length} lignes modifiées : ${fpDiff.removed.map((l) => l.split('|')[1]).join(', ')}`);
        fs.writeFileSync(path.join(outDir, 'staging-schema.fingerprint'), stagingFp, { mode: 0o600 });
        fs.writeFileSync(path.join(outDir, 'expected-new-production.fingerprint'), expectedFp, { mode: 0o600 });

        // 3. données de référence et fichier de chargement
        const reference = must(psql('staging_ref', 'supabase_admin', path.join(SQL_DIR, 'production-reference-data-export.sql'), { file: true }), 'génération des données de référence');
        const referenceFile = path.join(outDir, 'production-reference-data.sql');
        fs.writeFileSync(referenceFile, reference, { mode: 0o600 });
        const built = loader.build({ exportDir, outDir, referenceFile });
        const second = loader.build({ exportDir, outDir: path.join(work, 'second'), referenceFile });
        step('3. fichier de chargement reproductible (deux constructions, même SHA-256)', built.sha256 === second.sha256, built.sha256);

        // 4. chargement sur une copie vierge, comme postgres
        createDbFrom('run_full', 'fresh');
        const load = psql('run_full', 'postgres', built.file, { file: true, tuples: false });
        step('4. chargement en une transaction, sans erreur', load.status === 0, load.status === 0 ? 'ok' : (load.stderr || '').slice(0, 400));

        // 5. empreinte
        const resultFp = fingerprint('run_full');
        const resultDiff = diffLines(expectedFp, resultFp);
        step('5. empreinte du résultat identique à Staging + 107', resultDiff.removed.length === 0 && resultDiff.added.length === 0, `${resultFp.split('\n').filter(Boolean).length} lignes` + (resultDiff.removed.length ? ' ; écarts : ' + resultDiff.removed.slice(0, 3).join(' / ') : ''));

        // 6. contrôle de conformité
        const checks = verify('run_full');
        const failures = checks.filter((l) => l.startsWith('FAIL'));
        const summary = checks.find((l) => l.includes('|RÉSUMÉ|')) || '';
        step('6. contrôle de conformité (accès anon, fonctions financières, référentiel, aucune donnée métier)', failures.length === 0 && summary.startsWith('PASS'), summary.replace(/^PASS\|RÉSUMÉ\|/, '') + (failures.length ? ' ; ' + failures.join(' / ') : ''));

        // 7. import brut : le contrôle doit le refuser
        createDbFrom('run_raw', 'fresh');
        const rawSchema = fs.readFileSync(path.join(exportDir, 'staging-schema.sql'), 'utf8');
        const rawFile = path.join(work, 'raw.sql');
        fs.writeFileSync(rawFile, loader.transformExport(rawSchema) + '\nSET search_path TO public, extensions;\n' + fs.readFileSync(path.join(exportDir, 'staging-complements.sql'), 'utf8'));
        psql('run_raw', 'postgres', rawFile, { file: true, tuples: false, stop: false });
        const rawChecks = verify('run_raw').filter((l) => l.startsWith('FAIL'));
        const rawNames = rawChecks.map((l) => l.split('|')[1]);
        step('7. l\'import sans prélude est refusé (exécutions anon, RPC financières)', rawNames.some((n) => /exécutables par anon/.test(n)) && rawNames.some((n) => /RPC financières/.test(n)), rawChecks.length + ' contrôles en échec sans prélude');

        // 8. gardes
        const again = psql('run_full', 'postgres', built.file, { file: true, tuples: false });
        const wrongRole = psql('fresh', 'supabase_admin', built.file, { file: true, tuples: false });
        step('8. gardes : cible non vide refusée, mauvais rôle refusé', again.status !== 0 && /prélude refusé/.test(again.stderr) && wrongRole.status !== 0 && /il faut postgres/.test(wrongRole.stderr), 'ok');

        // 9. comportement avant et après 107
        const behavior = path.join(SQL_DIR, 'tests', '107-search-path-behavior.sql');
        const before = lines(must(psql('staging_ref', 'supabase_admin', behavior, { file: true }), 'comportement avant 107'));
        const after = lines(must(psql('staging_ref107', 'supabase_admin', behavior, { file: true }), 'comportement après 107'));
        const onTarget = lines(must(psql('run_full', 'supabase_admin', behavior, { file: true }), 'comportement sur le résultat'));
        step('9. comportement des 4 fonctions identique avant et après 107, et sur le résultat', before.length >= 20 && JSON.stringify(before) === JSON.stringify(after) && JSON.stringify(after) === JSON.stringify(onTarget), before.length + ' cas comparés');
        fs.writeFileSync(path.join(outDir, 'behavior-107.txt'), after.join('\n') + '\n', { mode: 0o600 });

        results.push({ step: 'fichier à importer', status: 'INFO', detail: built.file + '  sha256=' + built.sha256 + '  octets=' + built.bytes });
    } catch (error) {
        step('exécution', false, error.message);
    } finally {
        run(bin('pg_ctl'), ['-D', dataDir, 'stop', '-m', 'immediate']);
        if (!keep) fs.rmSync(work, { recursive: true, force: true });
        results.push({ step: 'cluster local supprimé', status: keep ? 'INFO' : (fs.existsSync(work) ? 'FAIL' : 'PASS'), detail: keep ? work : 'ok' });
    }

    console.log(JSON.stringify(results, null, 2));
    return failed ? 1 : 0;
}

function diffLines(a, b) {
    const A = new Set(a.split('\n').filter(Boolean));
    const B = new Set(b.split('\n').filter(Boolean));
    return { removed: [...A].filter((l) => !B.has(l)), added: [...B].filter((l) => !A.has(l)) };
}

function sameKeys(diff) {
    const key = (l) => l.split('|').slice(0, 2).join('|');
    const r = diff.removed.map(key).sort();
    const a = diff.added.map(key).sort();
    return JSON.stringify(r) === JSON.stringify(a) && r.every((k) => k.startsWith('function|'));
}

module.exports = { diffLines, sameKeys };
if (require.main === module) process.exitCode = main();
