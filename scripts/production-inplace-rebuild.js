'use strict';
/*
 * Reconstruction sur place de la Production gzispjfoywklpqatjyop, plan Free.
 * Par défaut : n'ouvre aucune connexion. Une invocation = une phase.
 * Stripe, Vercel et le DNS ne sont pas concernés. Aucun paiement n'est créé.
 *
 * Lecture seule : --preflight | --backup | --export-schema | --postcheck
 * Destructif, une phase à la fois, avec LYANN_REBUILD_AUTHORIZATION=RECONSTRUIRE-PRODUCTION-SUR-PLACE :
 *   --replace-public-schema --confirm-replace-public-schema --schema <export.sql>
 *   --delete-auth-accounts  --confirm-delete-auth-accounts (--keep-none | --keep-file <csv>)
 *   --delete-storage-objects --confirm-delete-storage-objects
 *   --restore --confirm-restore --dump <fichier.dump>
 * Mots de passe : LYANN_STAGING_DB_PASSWORD, LYANN_PRODUCTION_DB_PASSWORD. Jamais affichés.
 * Une anomalie arrête avant la phase suivante et affiche la commande de restauration. Elle ne la lance pas.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const PRODUCTION_REF = 'gzispjfoywklpqatjyop';
const STAGING_REF = 'tdktfbtqceldlaeqjtow';
const AUTHORIZATION = 'RECONSTRUIRE-PRODUCTION-SUR-PLACE';
const HOST = 'aws-0-eu-central-1.pooler.supabase.com';
const ROOT = path.resolve(__dirname, '..');
const FUNCTIONS_97B = [
    'public.accept_proposal_secure(uuid)', 'public.accept_request_invitation(uuid)',
    'public.admin_update_profile_role(uuid, text, text, boolean, boolean)',
    'public.bind_conversation_request(uuid, uuid, text)', 'public.create_proposal_secure(uuid, text, integer, jsonb)',
    'public.decline_request_invitation(uuid)', 'public.get_conversation_proposals(uuid)',
    'public.get_conversation_request_context_secure(uuid)', 'public.get_mission_details_secure(uuid)',
    'public.get_or_create_conversation(uuid)', 'public.initiate_lyann_help_conversation(uuid)',
    'public.lyann_advance_request_lifecycle()', 'public.lyann_apply_request_lifecycle(uuid, text)',
    'public.lyann_open_support_conversation()', 'public.mark_milestone_done_secure(uuid, text, jsonb)',
    'public.open_direct_conversation(uuid)', 'public.prepare_direct_offer(uuid)',
    'public.reject_proposal_secure(uuid)', 'public.reject_request_quote(uuid)',
    'public.respond_to_visit(uuid, text)', 'public.send_request_invitations(uuid, uuid[])',
    'public.start_mission_secure(uuid)', 'public.validate_milestone_secure(uuid)',
    'public.withdraw_proposal_secure(uuid)'
];
const GATE_97_SQL = `
SELECT (SELECT d.defaclacl::text FROM pg_default_acl d
         WHERE d.defaclrole = 'postgres'::regrole AND d.defaclnamespace = 'public'::regnamespace AND d.defaclobjtype = 'f') AS public_default,
       (SELECT count(*) FROM unnest(ARRAY[${FUNCTIONS_97B.map((sig) => "'" + sig + "'").join(',')}]::text[]) s
         WHERE NOT has_function_privilege('anon', s::regprocedure, 'EXECUTE')
           AND has_function_privilege('authenticated', s::regprocedure, 'EXECUTE')
           AND has_function_privilege('service_role', s::regprocedure, 'EXECUTE')) AS ready
`;

function arg(argv, name) {
    const i = argv.indexOf(name);
    return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : '';
}

function phasesOf(argv) {
    return [
        ['--preflight', 'preflight'], ['--backup', 'backup'], ['--export-schema', 'export-schema'],
        ['--postcheck', 'postcheck'], ['--replace-public-schema', 'replace-public-schema'],
        ['--delete-auth-accounts', 'delete-auth-accounts'], ['--delete-storage-objects', 'delete-storage-objects'],
        ['--restore', 'restore']
    ].filter(([flag]) => argv.includes(flag)).map(([, name]) => name);
}

function decide(argv, env) {
    const phases = phasesOf(argv);
    if (phases.length === 0) return { ok: true, code: 0, action: 'usage' };
    if (phases.length > 1) return { ok: false, code: 2, action: 'refuse', reason: 'une seule phase par invocation' };
    const phase = phases[0];
    if (String(env.STRIPE_SECRET_KEY || '').startsWith('sk_live_') || String(env.STRIPE_SECRET_KEY || '').startsWith('rk_live_')) {
        return { ok: false, code: 2, action: 'refuse', phase, reason: 'clé Stripe Live présente' };
    }
    if (['preflight', 'backup', 'export-schema', 'postcheck'].includes(phase)) return { ok: true, code: 0, action: phase, phase };
    if (env.LYANN_REBUILD_AUTHORIZATION !== AUTHORIZATION) return { ok: false, code: 2, action: 'refuse', phase, reason: 'autorisation absente' };
    const confirm = {
        'replace-public-schema': '--confirm-replace-public-schema',
        'delete-auth-accounts': '--confirm-delete-auth-accounts',
        'delete-storage-objects': '--confirm-delete-storage-objects',
        restore: '--confirm-restore'
    }[phase];
    if (!argv.includes(confirm)) return { ok: false, code: 2, action: 'refuse', phase, reason: 'confirmation de phase absente' };
    if (phase === 'delete-auth-accounts' && argv.includes('--keep-none') === Boolean(arg(argv, '--keep-file'))) {
        return { ok: false, code: 2, action: 'refuse', phase, reason: 'indiquer --keep-none ou --keep-file, pas les deux' };
    }
    if (phase === 'delete-storage-objects' && !argv.includes('--accept-unbacked-private-storage') && !env.LYANN_PRIVATE_STORAGE_MANIFEST) {
        return { ok: false, code: 2, action: 'refuse', phase, reason: 'fichiers privés non couverts' };
    }
    if (phase === 'restore' && !arg(argv, '--dump')) return { ok: false, code: 2, action: 'refuse', phase, reason: 'dump de restauration absent' };
    if (phase === 'replace-public-schema' && (!arg(argv, '--schema') || !arg(argv, '--complements'))) {
        return { ok: false, code: 2, action: 'refuse', phase, reason: 'export de schéma ou compléments de déclencheurs absents' };
    }
    return { ok: true, code: 0, action: phase, phase };
}

function schemaSqlIncludes97(sql) {
    const text = String(sql);
    const defaults = text.split('\n').filter((line) => line.includes('ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public') && line.includes('FUNCTIONS'));
    const grantsVisitor = defaults.some((line) => /\banon\b/.test(line) || /\bauthenticated\b/.test(line));
    const grantsService = defaults.some((line) => line.includes('service_role'));
    const covered = FUNCTIONS_97B.every((sig) => text.includes(sig));
    const anonGrant = FUNCTIONS_97B.some((sig) => new RegExp('GRANT (EXECUTE|ALL) ON FUNCTION ' + sig.replace(/[()]/g, '\\$&') + ' TO [^;]*\\banon\\b').test(text));
    return Boolean(grantsService && !grantsVisitor && covered && !anonGrant);
}

const REQUIRED_TRIGGERS = ['on_auth_user_created', 'trg_record_public_media_release', 'trg_refuse_new_public_media'];

function complementsReady(sql) {
    return REQUIRED_TRIGGERS.every((name) => String(sql).includes('CREATE TRIGGER ' + name));
}

function publicSchemaResetSql() {
    return [
        'DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;',
        'DROP TRIGGER IF EXISTS trg_record_public_media_release ON storage.objects;',
        'DROP TRIGGER IF EXISTS trg_refuse_new_public_media ON storage.objects;',
        'DROP SCHEMA IF EXISTS lyann_prelaunch_archive_20261017 CASCADE;',
        'DROP SCHEMA IF EXISTS public CASCADE;',
        'CREATE SCHEMA public;',
        'GRANT USAGE ON SCHEMA public TO postgres, anon, authenticated, service_role;'
    ].join('\n');
}

function phaseTouches(phase) {
    return {
        'replace-public-schema': { publicSchema: true, authUsers: false, storageObjects: false },
        'delete-auth-accounts': { publicSchema: false, authUsers: true, storageObjects: false },
        'delete-storage-objects': { publicSchema: false, authUsers: false, storageObjects: true }
    }[phase] || { publicSchema: false, authUsers: false, storageObjects: false };
}

function bin(name) {
    const home = os.homedir();
    const guesses = [
        process.env.LYANN_PG_BIN && path.join(process.env.LYANN_PG_BIN, name),
        path.join(home, 'hb/Cellar/postgresql@17/17.11_1/bin', name),
        '/opt/homebrew/opt/postgresql@17/bin/' + name
    ].filter(Boolean);
    return guesses.find((guess) => fs.existsSync(guess)) || name;
}

function outsideRepo(dir) {
    const resolved = path.resolve(dir);
    return resolved !== ROOT && !resolved.startsWith(ROOT + path.sep);
}

function workDir() {
    const dir = process.env.LYANN_REBUILD_DIR || path.join(os.homedir(), 'Developer/lyann-releases/backups', 'inplace-' + new Date().toISOString().replace(/[-:]/g, '').slice(0, 15));
    if (!outsideRepo(dir)) throw new Error('le dossier de travail doit être hors du dépôt');
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    return dir;
}

function psql(ref, password, sql) {
    const result = spawnSync(bin('psql'), [
        '-h', HOST, '-p', '5432', '-U', 'postgres.' + ref, '-d', 'postgres',
        '-v', 'ON_ERROR_STOP=1', '-X', '-q', '-t', '-A', '-c', sql
    ], { env: { ...process.env, PGPASSWORD: password, PGSSLMODE: 'require' }, encoding: 'utf8' });
    if (result.status !== 0) throw new Error('psql a échoué sur ' + ref);
    return (result.stdout || '').trim();
}

function assert97(ref, password) {
    const raw = psql(ref, password, GATE_97_SQL);
    const [defaults, ready] = raw.split('|');
    if (!defaults || defaults.includes('anon=') || defaults.includes('authenticated=')) throw new Error('migration 97 absente sur ' + ref);
    if (Number(ready) !== FUNCTIONS_97B.length) throw new Error('migration 97b incomplète sur ' + ref + ' (' + ready + ')');
}

function dump(ref, password, args, file) {
    const result = spawnSync(bin('pg_dump'), [
        '-h', HOST, '-p', '5432', '-U', 'postgres.' + ref, '-d', 'postgres', ...args, '-f', file
    ], { env: { ...process.env, PGPASSWORD: password, PGSSLMODE: 'require' }, encoding: 'utf8' });
    if (result.status !== 0) throw new Error('pg_dump a échoué sur ' + ref);
    fs.chmodSync(file, 0o600);
}

function sha256(file) {
    const hash = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    fs.writeFileSync(file + '.sha256', hash + '  ' + path.basename(file) + '\n', { mode: 0o600 });
    return hash;
}

function stop(message, dumpFile) {
    console.error('ARRÊT : ' + message);
    if (dumpFile) console.error('Restauration manuelle : node scripts/production-inplace-rebuild.js --restore --confirm-restore --dump ' + dumpFile);
    return { ok: false, code: 4, reason: message };
}

function run(decision, argv, env) {
    const productionPassword = env.LYANN_PRODUCTION_DB_PASSWORD || '';
    const stagingPassword = env.LYANN_STAGING_DB_PASSWORD || '';
    if (decision.phase === 'preflight' || decision.phase === 'export-schema' || decision.phase === 'postcheck') {
        if (!stagingPassword) return stop('LYANN_STAGING_DB_PASSWORD absent');
    }
    if (decision.phase !== 'export-schema' && !productionPassword) return stop('LYANN_PRODUCTION_DB_PASSWORD absent');
    if (decision.phase === 'preflight') {
        assert97(STAGING_REF, stagingPassword);
        const users = psql(PRODUCTION_REF, productionPassword, 'SELECT count(*) FROM auth.users');
        const objects = psql(PRODUCTION_REF, productionPassword, "SELECT count(*) FROM storage.objects WHERE bucket_id = 'chat-attachments'");
        console.log(JSON.stringify({ ok: true, phase: 'preflight', staging97: true, productionUsers: Number(users), privateChatAttachments: Number(objects), writes: false }));
        return { ok: true, code: 0 };
    }
    if (decision.phase === 'backup') {
        const file = path.join(workDir(), 'production-before.dump');
        dump(PRODUCTION_REF, productionPassword, ['-Fc', '--no-owner', '--no-acl'], file);
        const hash = sha256(file);
        const list = spawnSync(bin('pg_restore'), ['--list', file], { encoding: 'utf8' });
        const toc = list.stdout || '';
        if (list.status !== 0 || !toc.includes('TABLE DATA public payments') || !toc.includes('TABLE DATA auth users') || !toc.includes('TABLE DATA storage objects')) {
            return stop('sauvegarde illisible', file);
        }
        console.log(JSON.stringify({ ok: true, phase: 'backup', file, sha256: hash, writes: false }));
        return { ok: true, code: 0 };
    }
    if (decision.phase === 'export-schema') {
        assert97(STAGING_REF, stagingPassword);
        const file = path.join(workDir(), 'staging-schema.sql');
        dump(STAGING_REF, stagingPassword, ['--schema-only', '--schema=public', '--schema=private', '--no-owner'], file);
        const sql = fs.readFileSync(file, 'utf8');
        if (!schemaSqlIncludes97(sql)) return stop('l\'export Staging ne contient pas 97 et 97b');
        const triggers = psql(STAGING_REF, stagingPassword, "SELECT pg_get_triggerdef(t.oid) || ';' FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid WHERE NOT t.tgisinternal AND t.tgname IN ('on_auth_user_created', 'trg_record_public_media_release', 'trg_refuse_new_public_media')");
        const complements = path.join(path.dirname(file), 'staging-triggers.sql');
        fs.writeFileSync(complements, triggers + '\n', { mode: 0o600 });
        if (!complementsReady(triggers)) return stop('les trois déclencheurs croisés sont absents de Staging');
        sha256(file);
        console.log(JSON.stringify({ ok: true, phase: 'export-schema', file, migration97: true, migration97b: true, writes: false }));
        return { ok: true, code: 0 };
    }
    if (decision.phase === 'postcheck') {
        assert97(PRODUCTION_REF, productionPassword);
        console.log(JSON.stringify({ ok: true, phase: 'postcheck', migration97: true, migration97b: true, writes: false }));
        return { ok: true, code: 0 };
    }
    if (decision.phase === 'replace-public-schema') {
        const schemaFile = arg(argv, '--schema');
        const complements = arg(argv, '--complements');
        const backupFile = arg(argv, '--backup');
        if (!schemaSqlIncludes97(fs.readFileSync(schemaFile, 'utf8'))) return stop('schéma refusé : 97 ou 97b manquant', backupFile);
        if (!complementsReady(fs.readFileSync(complements, 'utf8'))) return stop('déclencheurs croisés absents : arrêt avant toute écriture', backupFile);
        const reset = spawnSync(bin('psql'), ['-h', HOST, '-p', '5432', '-U', 'postgres.' + PRODUCTION_REF, '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-c', publicSchemaResetSql()], {
            env: { ...process.env, PGPASSWORD: productionPassword, PGSSLMODE: 'require' }, encoding: 'utf8'
        });
        if (reset.status !== 0) return stop('remplacement du schéma public interrompu', backupFile);
        const load = spawnSync(bin('psql'), ['-h', HOST, '-p', '5432', '-U', 'postgres.' + PRODUCTION_REF, '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-f', schemaFile], {
            env: { ...process.env, PGPASSWORD: productionPassword, PGSSLMODE: 'require' }, encoding: 'utf8'
        });
        if (load.status !== 0) return stop('chargement du schéma Staging interrompu', backupFile);
        const triggers = spawnSync(bin('psql'), ['-h', HOST, '-p', '5432', '-U', 'postgres.' + PRODUCTION_REF, '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', '-f', complements], {
            env: { ...process.env, PGPASSWORD: productionPassword, PGSSLMODE: 'require' }, encoding: 'utf8'
        });
        if (triggers.status !== 0) return stop('recréation des déclencheurs interrompue', backupFile);
        try { assert97(PRODUCTION_REF, productionPassword); } catch (error) { return stop(error.message, backupFile); }
        console.log(JSON.stringify({ ok: true, phase: 'replace-public-schema', authUsersDeleted: false, storageObjectsDeleted: false }));
        return { ok: true, code: 0 };
    }
    if (decision.phase === 'delete-auth-accounts') {
        let sql = 'DELETE FROM auth.users';
        if (!argv.includes('--keep-none')) {
            const ids = fs.readFileSync(arg(argv, '--keep-file'), 'utf8').split(/[\s,;]+/).filter((id) => /^[0-9a-f-]{36}$/i.test(id));
            if (!ids.length) return stop('liste de conservation vide ou illisible');
            sql += " WHERE id NOT IN (" + ids.map((id) => "'" + id + "'::uuid").join(',') + ')';
        }
        psql(PRODUCTION_REF, productionPassword, sql);
        console.log(JSON.stringify({ ok: true, phase: 'delete-auth-accounts', publicSchemaDropped: false, storageObjectsDeleted: false }));
        return { ok: true, code: 0 };
    }
    if (decision.phase === 'delete-storage-objects') {
        psql(PRODUCTION_REF, productionPassword, 'DELETE FROM storage.objects');
        console.log(JSON.stringify({ ok: true, phase: 'delete-storage-objects', publicSchemaDropped: false, authUsersDeleted: false, bytesRemovedByThisCommand: false }));
        return { ok: true, code: 0 };
    }
    const dumpFile = arg(argv, '--dump');
    const recorded = fs.readFileSync(dumpFile + '.sha256', 'utf8').split(/\s+/)[0];
    if (sha256(dumpFile) !== recorded) return stop('SHA-256 du dump différent');
    const restored = spawnSync(bin('pg_restore'), ['-h', HOST, '-p', '5432', '-U', 'postgres.' + PRODUCTION_REF, '-d', 'postgres', '--no-owner', '--no-acl', '--clean', '--if-exists', '--schema=public', dumpFile], {
        env: { ...process.env, PGPASSWORD: productionPassword, PGSSLMODE: 'require' }, encoding: 'utf8'
    });
    if (restored.status !== 0) return stop('restauration incomplète');
    console.log(JSON.stringify({ ok: true, phase: 'restore', schema: 'public' }));
    return { ok: true, code: 0 };
}

function usage() {
    return [
        'Aucune phase lancée.',
        'Lecture seule : --preflight | --backup | --export-schema | --postcheck',
        'Destructif, séparément : --replace-public-schema | --delete-auth-accounts | --delete-storage-objects | --restore',
        'Chaque phase destructive exige sa confirmation et LYANN_REBUILD_AUTHORIZATION.'
    ].join('\n');
}

function main(argv = process.argv.slice(2), env = process.env) {
    const decision = decide(argv, env);
    if (decision.action === 'usage') {
        console.log(usage());
        return decision;
    }
    if (!decision.ok) {
        console.error('REFUS : ' + decision.reason);
        process.exitCode = decision.code;
        return decision;
    }
    try {
        const result = run(decision, argv, env);
        if (!result.ok) process.exitCode = result.code;
        return result;
    } catch (error) {
        console.error('ARRÊT : ' + error.message);
        process.exitCode = 4;
        return { ok: false, code: 4, reason: error.message };
    }
}

module.exports = {
    AUTHORIZATION, PRODUCTION_REF, STAGING_REF, FUNCTIONS_97B, GATE_97_SQL,
    decide, schemaSqlIncludes97, complementsReady, publicSchemaResetSql, phaseTouches, usage
};
if (require.main === module) main();
