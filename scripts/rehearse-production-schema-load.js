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

// Sur le projet hébergé, postgres peut écrire dans auth.users et auth.identities (mesuré : INSERT = true).
const BASELINE_AUTH_ACCESS_SQL = `
GRANT USAGE ON SCHEMA auth TO postgres;
GRANT ALL ON TABLE auth.users, auth.identities TO postgres;
GRANT SELECT ON TABLE auth.instances TO postgres;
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
        must(psql('fresh', 'supabase_admin', BASELINE_AFTER_RESTORE_SQL + BASELINE_AUTH_ACCESS_SQL, { tuples: false }), 'socle après restauration');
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

        // 10. exclusivité d'OWNER : contrôle de structure, tentatives réelles, et preuve que le test détecte une faille
        const exclusivity = path.join(SQL_DIR, 'production-verify-owner-exclusivity.sql');
        const structural = lines(must(psql('run_full', 'supabase_admin', exclusivity, { file: true }), 'exclusivité (structure)'));
        const structuralFails = structural.filter((l) => l.startsWith('FAIL'));
        createDbFrom('run_excl', 'run_full');
        const attempts = lines(must(psql('run_excl', 'supabase_admin', path.join(SQL_DIR, 'tests', 'owner-exclusivity-behavior.sql'), { file: true }), 'exclusivité (tentatives)'));
        const attemptFails = attempts.filter((l) => l.startsWith('FAIL'));
        const attemptSummary = attempts.find((l) => l.includes('|RÉSUMÉ|')) || '';
        step('10. exclusivité d\'OWNER : structure, puis tentatives d\'un membre et d\'un anonyme', structuralFails.length === 0 && attemptFails.length === 0 && attemptSummary.startsWith('PASS'),
            (structural.find((l) => l.includes('|RÉSUMÉ|')) || '').replace(/^\w+\|RÉSUMÉ\|/, 'structure : ') + ' ; ' + attemptSummary.replace(/^\w+\|RÉSUMÉ\|/, 'tentatives : ') + (attemptFails.length ? ' ; ' + attemptFails.join(' / ') : ''));

        // 11. le test doit échouer si une faille existe : une politique d'écriture ouverte sur admin_members
        createDbFrom('run_hole', 'run_full');
        must(psql('run_hole', 'supabase_admin', 'CREATE POLICY rogue_insert ON public.admin_members FOR INSERT TO authenticated WITH CHECK (true);', { tuples: false }), 'faille volontaire');
        const holeAttempts = lines(must(psql('run_hole', 'supabase_admin', path.join(SQL_DIR, 'tests', 'owner-exclusivity-behavior.sql'), { file: true }), 'tentatives sur la faille'));
        const holeStructural = lines(must(psql('run_hole', 'supabase_admin', exclusivity, { file: true }), 'structure sur la faille'));
        step('11. une faille volontaire est détectée par les deux contrôles', holeAttempts.some((l) => l.startsWith('FAIL|membre : s\'ajoute à admin_members comme OWNER'))
            && holeStructural.some((l) => l.startsWith('FAIL|politiques d\'écriture')), 'tentatives et structure en échec comme attendu');

        // 12. compte support, puis attribution OWNER, sur une copie jetable
        createDbFrom('run_admin', 'run_full');
        const SUPPORT_ID = 'a1e00000-1ea1-4000-8000-000000000001';
        const seedFile = path.join(SQL_DIR, 'production-recreate-admin-accounts.sql');
        const ownerFile = path.join(SQL_DIR, 'production-grant-owner.sql');
        const runWith = (settings, file, user = 'postgres') => psql('run_admin', user, Object.entries(settings).map(([k, v]) => `SET ${k} = '${v}';`).join('\n') + '\n\\i ' + file + '\n', { tuples: false });
        const supportRefused = runWith({}, seedFile);
        const supportCreated = runWith({ 'lyann.allow_support_seed': 'on' }, seedFile);
        const supportAgain = runWith({ 'lyann.allow_support_seed': 'on' }, seedFile);
        const supportState = lines(must(psql('run_admin', 'supabase_admin', `SELECT (SELECT count(*) FROM auth.users WHERE email = 'aide@lyann.app') || '|' || (SELECT count(*) FROM auth.identities WHERE user_id = '${SUPPORT_ID}' AND provider = 'email') || '|' || (SELECT is_verified::text FROM public.profiles WHERE id = '${SUPPORT_ID}') || '|' || (SELECT value FROM public.lyann_runtime_config WHERE key = 'support_user_id') || '|' || (SELECT count(*) FROM public.admin_members) || '|' || (SELECT (coalesce(encrypted_password, '') <> '')::text FROM auth.users WHERE id = '${SUPPORT_ID}') || '|' || (SELECT count(*) FROM public.conversations) || '|' || (SELECT count(*) FROM public.messages) || '|' || (SELECT count(*) FROM public.notifications)`), 'état du support'))[0];
        const supportChecks = lines(must(psql('run_admin', 'supabase_admin', path.join(SQL_DIR, 'production-verify-support-account.sql'), { file: true }), 'contrôle du support'));
        const supportFails = supportChecks.filter((l) => l.startsWith('FAIL'));
        step('12a. compte support : refusé sans drapeau, créé, idempotent, hors administration, mot de passe inconnu, aucune conversation ni message',
            supportRefused.status !== 0 && /sans lyann\.allow_support_seed/.test(supportRefused.stderr) && supportCreated.status === 0 && supportAgain.status === 0
                && supportState === `1|1|true|${SUPPORT_ID}|0|true|0|0|0` && supportFails.length === 0,
            (supportChecks.find((l) => l.includes('|RÉSUMÉ|')) || '').replace(/^\w+\|RÉSUMÉ\|/, 'contrôle support : ') + ' ; ' + (supportState || (supportCreated.stderr || '').slice(0, 300)) + (supportFails.length ? ' ; ' + supportFails.join(' / ') : ''));

        const mkUser = (n, email, { provider = 'google', password = false, extraEmailIdentity = false, confirmed = true } = {}) => {
            const id = `00000000-0000-4000-8000-00000000d0${String(n).padStart(2, '0')}`;
            return `INSERT INTO auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
VALUES ('00000000-0000-0000-0000-000000000000', '${id}', 'authenticated', 'authenticated', '${email}', ${password ? "'$2a$10$abcdefghijklmnopqrstuuABCDEFGHIJKLMNOPQRSTUVWXYZ012'" : "''"}, ${confirmed ? 'now()' : 'NULL'},
        '{"provider":"${provider}","providers":["${provider}"]}', '{"first_name":"Test"}', now(), now());
INSERT INTO auth.identities (id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at)
VALUES (gen_random_uuid(), '${id}', jsonb_build_object('sub', '${id}', 'email', '${email}'), '${provider}', '${id}', now(), now(), now());
${extraEmailIdentity ? `INSERT INTO auth.identities (id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at)
VALUES (gen_random_uuid(), '${id}', jsonb_build_object('sub', '${id}', 'email', '${email}'), 'email', '${id}', now(), now(), now());` : ''}`;
        };
        must(psql('run_admin', 'supabase_admin', [
            mkUser(1, 'pre.hijack@gmail.com', { provider: 'email', password: true }),
            mkUser(2, 'pw.google@gmail.com', { password: true }),
            mkUser(3, 'dual@gmail.com', { extraEmailIdentity: true }),
            mkUser(4, 'unconfirmed@gmail.com', { confirmed: false }),
            mkUser(5, 'real.owner@gmail.com'),
            mkUser(6, 'second.owner@gmail.com')
        ].join('\n'), { tuples: false }), 'comptes de test OWNER');
        // Effet d'une inscription réelle sur les données métier : message de bienvenue du support (6 comptes créés ci-dessus).
        const welcome = lines(must(psql('run_admin', 'supabase_admin', "SELECT (SELECT count(*) FROM public.conversations) || '/' || (SELECT count(*) FROM public.messages) || '/' || (SELECT count(*) FROM public.notifications) || '/' || (SELECT count(*) FROM public.profiles)"), 'effet des inscriptions'))[0];

        const refusals = [
            ['sans drapeau', { 'lyann.owner_email': 'real.owner@gmail.com' }, /sans lyann\.allow_owner_grant/],
            ['adresse non Gmail', { 'lyann.allow_owner_grant': 'on', 'lyann.owner_email': 'someone@example.com' }, /Gmail explicite/],
            ['compte support', { 'lyann.allow_owner_grant': 'on', 'lyann.owner_email': 'aide@lyann.app' }, /Gmail explicite|support/],
            ['compte QA', { 'lyann.allow_owner_grant': 'on', 'lyann.owner_email': 'qa.test@gmail.com' }, /support ou compte QA/],
            ['aucun compte', { 'lyann.allow_owner_grant': 'on', 'lyann.owner_email': 'nobody@gmail.com' }, /exactement un compte/],
            ['adresse pré-enregistrée par e-mail et mot de passe', { 'lyann.allow_owner_grant': 'on', 'lyann.owner_email': 'pre.hijack@gmail.com' }, /identité Google absente/],
            ['compte Google avec mot de passe', { 'lyann.allow_owner_grant': 'on', 'lyann.owner_email': 'pw.google@gmail.com' }, /mot de passe/],
            ['compte Google avec une identité e-mail en plus', { 'lyann.allow_owner_grant': 'on', 'lyann.owner_email': 'dual@gmail.com' }, /autre que Google/],
            ['compte Google non confirmé', { 'lyann.allow_owner_grant': 'on', 'lyann.owner_email': 'unconfirmed@gmail.com' }, /confirmée|Google/]
        ];
        const refusalResults = refusals.map(([label, settings, pattern]) => {
            const r = runWith(settings, ownerFile);
            return { label, ok: r.status !== 0 && pattern.test(r.stderr) };
        });
        const stillNone = lines(must(psql('run_admin', 'supabase_admin', 'SELECT count(*) FROM public.admin_members'), 'membres après refus'))[0];
        step('12b. attribution OWNER : 9 refus attendus, aucun membre créé', refusalResults.every((r) => r.ok) && stillNone === '0',
            refusalResults.map((r) => (r.ok ? 'ok' : 'ÉCHEC : ' + r.label)).join(', ') + ' ; membres = ' + stillNone + ' ; après 6 inscriptions, conversations/messages/notifications/profils = ' + welcome);

        // L'identifiant relu par le récepteur doit correspondre au compte : absent ou différent, l'attribution est refusée.
        const idOf = (n) => `00000000-0000-4000-8000-00000000d0${String(n).padStart(2, '0')}`;
        const noId = runWith({ 'lyann.allow_owner_grant': 'on', 'lyann.owner_email': 'real.owner@gmail.com' }, ownerFile);
        const wrongId = runWith({ 'lyann.allow_owner_grant': 'on', 'lyann.owner_email': 'real.owner@gmail.com', 'lyann.owner_user_id': idOf(6) }, ownerFile);
        const membersAfterIdRefusals = lines(must(psql('run_admin', 'supabase_admin', 'SELECT count(*) FROM public.admin_members'), 'membres après refus d\'identifiant'))[0];
        // Le contrôle indépendant voit le piège : compte pré-enregistré par e-mail et mot de passe.
        const candHijack = lines(must(psql('run_admin', 'supabase_admin', `SET lyann.owner_email = 'pre.hijack@gmail.com';\nSET lyann.owner_user_id = '${idOf(1)}';\n\\i ` + path.join(SQL_DIR, 'production-verify-owner-candidate.sql') + '\n'), 'candidat piégé'));
        const candGood = lines(must(psql('run_admin', 'supabase_admin', `SET lyann.owner_email = 'real.owner@gmail.com';\nSET lyann.owner_user_id = '${idOf(5)}';\n\\i ` + path.join(SQL_DIR, 'production-verify-owner-candidate.sql') + '\n'), 'candidat sain'));
        const candGoodFails = candGood.filter((l) => l.startsWith('FAIL') && !l.includes('|RÉSUMÉ|')).map((l) => l.split('|')[1]);
        const granted = runWith({ 'lyann.allow_owner_grant': 'on', 'lyann.owner_email': 'real.owner@gmail.com', 'lyann.owner_user_id': idOf(5) }, ownerFile);
        const secondOwner = runWith({ 'lyann.allow_owner_grant': 'on', 'lyann.owner_email': 'second.owner@gmail.com', 'lyann.owner_user_id': idOf(6) }, ownerFile);
        const adminVerify = psql('run_admin', 'supabase_admin', path.join(SQL_DIR, 'production-verify-admin-accounts.sql'), { file: true, tuples: false });
        const afterGrant = lines(must(psql('run_admin', 'supabase_admin', "SET lyann.expect_owner = 'one';\n\\i " + exclusivity + '\n'), 'exclusivité après attribution'));
        const afterFails = afterGrant.filter((l) => l.startsWith('FAIL'));
        const ownerCount = lines(must(psql('run_admin', 'supabase_admin', "SELECT count(*) FROM public.admin_members am JOIN public.admin_roles ar ON ar.id = am.role_id WHERE ar.code = 'OWNER' AND am.status = 'ACTIVE'"), 'comptage OWNER'))[0];
        step('12b2. identifiant du récepteur exigé et vérifié ; le contrôle indépendant voit le compte piégé',
            noId.status !== 0 && /identifiant vérifié par le récepteur/.test(noId.stderr) && wrongId.status !== 0 && /identifiant vérifié par le récepteur/.test(wrongId.stderr) && membersAfterIdRefusals === '0'
                && candHijack.some((l) => l.startsWith('FAIL|compte créé par Google')) && candHijack.some((l) => l.startsWith('FAIL|identités rattachées')) && candHijack.some((l) => l.startsWith('FAIL|aucun mot de passe'))
                && candGood.some((l) => l.startsWith('PASS|identifiant du récepteur = compte en base')) && candGoodFails.length === 1 && candGoodFails[0] === 'comptes au total (support + propriétaire)',
            `sans identifiant refusé, mauvais identifiant refusé, 0 membre ; candidat piégé : échecs sur fournisseur, identités, mot de passe ; candidat sain : seul échec attendu = ${candGoodFails.join(',') || 'aucun'} (ce jeu d'essai contient 8 comptes)`);

        step('12c. OWNER attribué une seule fois, un second est refusé, contrôles de compte et d\'exclusivité PASS',
            granted.status === 0 && secondOwner.status !== 0 && /vérification OWNER échouée/.test(secondOwner.stderr) && adminVerify.status === 0 && afterFails.length === 0 && ownerCount === '1',
            `OWNER = ${ownerCount} ; second refusé = ${secondOwner.status !== 0} ; ` + (afterFails.length ? afterFails.join(' / ') : (afterGrant.find((l) => l.includes('|RÉSUMÉ|')) || '').replace(/^\w+\|RÉSUMÉ\|/, '')));

        // 13. chemin recommandé du support : GoTrue crée l'utilisateur et l'identité (simulés ici), le SQL finalise le profil
        createDbFrom('run_final', 'run_full');
        const finalize = (settings) => psql('run_final', 'postgres', Object.entries(settings).map(([k, v]) => `SET ${k} = '${v}';`).join('\n') + '\n\\i ' + path.join(SQL_DIR, 'production-finalize-support-account.sql') + '\n', { tuples: false });
        const finalizeEarly = finalize({ 'lyann.allow_support_finalize': 'on' });
        must(psql('run_final', 'supabase_admin', `INSERT INTO auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
VALUES ('00000000-0000-0000-0000-000000000000', '${SUPPORT_ID}', 'authenticated', 'authenticated', 'aide@lyann.app', '$2a$10$abcdefghijklmnopqrstuuABCDEFGHIJKLMNOPQRSTUVWXYZ012', now(), '{"provider":"email","providers":["email"]}', '{"first_name":"Aide","last_name":"LYANN"}', now(), now());
INSERT INTO auth.identities (id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at)
VALUES (gen_random_uuid(), '${SUPPORT_ID}', jsonb_build_object('sub', '${SUPPORT_ID}', 'email', 'aide@lyann.app'), 'email', '${SUPPORT_ID}', now(), now(), now());`, { tuples: false }), 'support créé comme GoTrue');
        const beforeFinalize = lines(must(psql('run_final', 'supabase_admin', `SELECT is_verified::text FROM public.profiles WHERE id = '${SUPPORT_ID}'`), 'profil avant finalisation'))[0];
        const finalizeRefused = finalize({});
        const finalizeDone = finalize({ 'lyann.allow_support_finalize': 'on' });
        const finalizeAgain = finalize({ 'lyann.allow_support_finalize': 'on' });
        const finalChecks = lines(must(psql('run_final', 'supabase_admin', path.join(SQL_DIR, 'production-verify-support-account.sql'), { file: true }), 'contrôle du support finalisé'));
        step('13. support créé par l\'API d\'administration : finalisation SQL refusée sans compte ni drapeau, profil complété, idempotente, 0 échec',
            finalizeEarly.status !== 0 && /absent, non confirmé/.test(finalizeEarly.stderr) && beforeFinalize === 'false' && finalizeRefused.status !== 0 && /sans lyann\.allow_support_finalize/.test(finalizeRefused.stderr)
                && finalizeDone.status === 0 && finalizeAgain.status === 0 && finalChecks.every((l) => !l.startsWith('FAIL')),
            `is_verified avant = ${beforeFinalize} ; ` + (finalChecks.find((l) => l.includes('|RÉSUMÉ|')) || '').replace(/^\w+\|RÉSUMÉ\|/, 'contrôle support : '));

        // 14. verrou d'inscription : seul le propriétaire, par Google, peut créer un compte
        createDbFrom('run_gate', 'run_full');
        const gateFile = path.join(SQL_DIR, 'production-owner-signup-gate.sql');
        const gateRun = (settings) => psql('run_gate', 'postgres', Object.entries(settings).map(([k, v]) => `SET ${k} = '${v}';`).join('\n') + '\n\\i ' + gateFile + '\n', { tuples: false });
        const gateRefusedFlag = gateRun({ 'lyann.owner_email': 'real.owner@gmail.com' });
        const gateRefusedMail = gateRun({ 'lyann.allow_signup_gate': 'on', 'lyann.owner_email': 'someone@example.com' });
        const gateApplied = gateRun({ 'lyann.allow_signup_gate': 'on', 'lyann.owner_email': 'real.owner@gmail.com' });
        const gateCases = lines(must(psql('run_gate', 'supabase_admin', path.join(SQL_DIR, 'tests', 'owner-signup-gate-behavior.sql'), { file: true }), 'comportement du verrou'));
        const gateFails = gateCases.filter((l) => l.startsWith('FAIL'));
        // Contrôle hébergé (14b) : même fichier que celui exécuté sur la nouvelle Production, en tant que postgres, sans afficher l'adresse.
        const verifyGateFile = path.join(SQL_DIR, 'production-verify-owner-signup-gate.sql');
        const hostedGateRun = psql('run_gate', 'postgres', verifyGateFile, { file: true });
        const hostedGateLines = hostedGateRun.status === 0 ? lines(hostedGateRun.stdout) : [];
        const hostedGateFails = hostedGateLines.filter((l) => l.startsWith('FAIL'));
        step('14b. contrôle hébergé du verrou : droits, refus, fermé par défaut, configuration intacte, adresse jamais affichée',
            hostedGateRun.status === 0 && hostedGateLines.some((l) => l.includes('|RÉSUMÉ|')) && hostedGateFails.length === 0
                && !hostedGateLines.join('\n').includes('real.owner'),
            (hostedGateLines.find((l) => l.includes('|RÉSUMÉ|')) || hostedGateRun.stderr || '').replace(/^\w+\|RÉSUMÉ\|/, '') + (hostedGateFails.length ? ' ; ' + hostedGateFails.join(' / ') : ''));
        const gateConformity = verify('run_gate');
        // Le contrôle des 54 points compte les fonctions et les lignes de configuration : le verrou y ajoute des écarts connus,
        // et rien d'autre. Après retrait, il doit redevenir 54 sur 54.
        const gateConformityFails = gateConformity.filter((l) => l.startsWith('FAIL') && !l.includes('|RÉSUMÉ|')).map((l) => l.split('|')[1]);
        const KNOWN_GATE_DEVIATIONS = ['fonctions public', 'fonctions public réservées à service_role', 'lignes dans les tables hors référentiel', 'tables hors référentiel non vides'];
        const unexpectedGateDeviations = gateConformityFails.filter((name) => !KNOWN_GATE_DEVIATIONS.includes(name));
        const gateRollback = psql('run_gate', 'postgres', path.join(SQL_DIR, 'production-owner-signup-gate-rollback.sql'), { file: true, tuples: false });
        const afterGateRollback = verify('run_gate');
        const afterGateRollbackFails = afterGateRollback.filter((l) => l.startsWith('FAIL'));
        const gateGone = lines(must(psql('run_gate', 'supabase_admin', "SELECT (SELECT count(*) FROM pg_proc WHERE proname = 'hook_before_user_created_owner_only') || '|' || (SELECT count(*) FROM public.lyann_runtime_config WHERE key = 'owner_signup_email')"), 'retour arrière du verrou'))[0];
        step('14. verrou d\'inscription : refusé sans drapeau ni Gmail, 19 cas du crochet, seuls écarts de conformité connus, retour arrière complet et 54 sur 54',
            gateRefusedFlag.status !== 0 && gateRefusedMail.status !== 0 && gateApplied.status === 0 && gateFails.length === 0 && gateCases.length >= 20
                && unexpectedGateDeviations.length === 0 && gateRollback.status === 0 && gateGone === '0|0' && afterGateRollbackFails.length === 0,
            (gateCases.find((l) => l.includes('|RÉSUMÉ|')) || '').replace(/^\w+\|RÉSUMÉ\|/, 'crochet : ') + ' ; écarts de conformité avec le verrou : ' + (gateConformityFails.join(' / ') || 'aucun') + (unexpectedGateDeviations.length ? ' ; INATTENDUS : ' + unexpectedGateDeviations.join(' / ') : '') + ' ; après retour arrière : ' + (afterGateRollback.find((l) => l.includes('RÉSUMÉ')) || '').replace(/^\w+\|RÉSUMÉ\|/, '') + ' ; ' + gateGone + (gateFails.length ? ' ; ' + gateFails.join(' / ') : ''));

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
