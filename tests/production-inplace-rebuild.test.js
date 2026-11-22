const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('child_process');
const path = require('path');
const rebuild = require('../scripts/production-inplace-rebuild');

const script = path.join(__dirname, '..', 'scripts', 'production-inplace-rebuild.js');
const run = (args, env = {}) => spawnSync(process.execPath, [script, ...args], {
    encoding: 'utf8',
    env: { ...process.env, STRIPE_SECRET_KEY: '', LYANN_REBUILD_AUTHORIZATION: '', ...env }
});

test('sans phase, le script n\'ouvre aucune connexion', () => {
    const result = run([]);
    assert.equal(result.status, 0);
    assert.match(result.stdout, /Aucune phase lancée/);
});

test('les trois suppressions sont refusées sans leur confirmation', () => {
    for (const flag of ['--replace-public-schema', '--delete-auth-accounts', '--delete-storage-objects']) {
        const result = run([flag], { LYANN_REBUILD_AUTHORIZATION: rebuild.AUTHORIZATION });
        assert.equal(result.status, 2);
        assert.match(result.stderr, /REFUS/);
    }
});

test('une clé Stripe Live bloque même la lecture', () => {
    const result = run(['--preflight'], { STRIPE_SECRET_KEY: 'sk_live_example' });
    assert.equal(result.status, 2);
    assert.match(result.stderr, /Stripe Live/);
});

test('le remplacement du schéma public ne supprime ni les comptes ni les fichiers', () => {
    const sql = rebuild.publicSchemaResetSql();
    assert.match(sql, /DROP SCHEMA IF EXISTS public CASCADE/);
    assert.doesNotMatch(sql, /DELETE FROM auth\.users/);
    assert.doesNotMatch(sql, /DELETE FROM storage\.objects/);
    assert.deepEqual(rebuild.phaseTouches('replace-public-schema'), { publicSchema: true, authUsers: false, storageObjects: false });
    assert.deepEqual(rebuild.phaseTouches('delete-auth-accounts'), { publicSchema: false, authUsers: true, storageObjects: false });
    assert.deepEqual(rebuild.phaseTouches('delete-storage-objects'), { publicSchema: false, authUsers: false, storageObjects: true });
});

test('deux phases ensemble sont refusées', () => {
    const decision = rebuild.decide(['--replace-public-schema', '--delete-auth-accounts'], { LYANN_REBUILD_AUTHORIZATION: rebuild.AUTHORIZATION });
    assert.equal(decision.ok, false);
});

test('l\'export est accepté seulement s\'il porte 97 et 97b', () => {
    const good = [
        'ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO service_role;',
        'ALTER DEFAULT PRIVILEGES FOR ROLE postgres REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;',
        ...rebuild.FUNCTIONS_97B.map((sig) => 'GRANT EXECUTE ON FUNCTION ' + sig + ' TO authenticated, service_role;')
    ].join('\n');
    const named = good.replace(
        'GRANT EXECUTE ON FUNCTION public.accept_proposal_secure(uuid) TO authenticated, service_role;',
        'GRANT ALL ON FUNCTION public.accept_proposal_secure(p_proposal_id uuid) TO authenticated;\nGRANT ALL ON FUNCTION public.accept_proposal_secure(p_proposal_id uuid) TO service_role;'
    );
    const withAnon = good + '\nGRANT EXECUTE ON FUNCTION public.accept_proposal_secure(uuid) TO anon;';
    const withoutDefault = good.replace('service_role;', 'postgres;');
    assert.equal(rebuild.schemaSqlIncludes97(good), true);
    assert.equal(rebuild.schemaSqlIncludes97(named), true);
    assert.equal(rebuild.schemaSqlIncludes97(withAnon), false);
    assert.equal(rebuild.schemaSqlIncludes97(withoutDefault), false);
    assert.equal(rebuild.FUNCTIONS_97B.length, 24);
});

test('le schéma n\'est pas remplacé sans déclencheurs, politiques, buckets et Realtime', () => {
    const full = [
        'CREATE TRIGGER on_auth_user_created',
        'CREATE TRIGGER trg_record_public_media_release',
        'CREATE TRIGGER trg_refuse_new_public_media',
        'CREATE TRIGGER trg_block_restricted_storage',
        'CREATE POLICY chat_attachments_select',
        'INSERT INTO storage.buckets',
        'editorial-highlights', 'lyann-pro-private', 'request-photos',
        'supabase_realtime', 'notifications'
    ].join('\n');
    assert.equal(rebuild.complementsReady(full), true);
    assert.equal(rebuild.complementsReady('CREATE TRIGGER on_auth_user_created\nCREATE TRIGGER trg_record_public_media_release\nCREATE TRIGGER trg_refuse_new_public_media'), false);
    const decision = rebuild.decide([
        '--replace-public-schema', '--confirm-replace-public-schema', '--schema', 'schema.sql'
    ], { LYANN_REBUILD_AUTHORIZATION: rebuild.AUTHORIZATION });
    assert.equal(decision.ok, false);
});

test('la connexion directe n\'accepte que le projet annoncé', () => {
    const previousHost = process.env.LYANN_STAGING_DB_HOST;
    const previousUser = process.env.LYANN_STAGING_DB_USER;
    process.env.LYANN_STAGING_DB_HOST = 'db.tdktfbtqceldlaeqjtow.supabase.co';
    process.env.LYANN_STAGING_DB_USER = 'postgres';
    assert.deepEqual(rebuild.endpoint(rebuild.STAGING_REF), {
        host: 'db.tdktfbtqceldlaeqjtow.supabase.co', user: 'postgres', port: '5432'
    });
    process.env.LYANN_STAGING_DB_HOST = 'db.gzispjfoywklpqatjyop.supabase.co';
    assert.throws(() => rebuild.endpoint(rebuild.STAGING_REF), /incompatible/);
    delete process.env.LYANN_STAGING_DB_HOST;
    delete process.env.LYANN_STAGING_DB_USER;
    assert.deepEqual(rebuild.endpoint(rebuild.STAGING_REF), {
        host: 'aws-1-eu-central-1.pooler.supabase.com', user: 'postgres.tdktfbtqceldlaeqjtow', port: '5432'
    });
    if (previousHost === undefined) delete process.env.LYANN_STAGING_DB_HOST;
    else process.env.LYANN_STAGING_DB_HOST = previousHost;
    if (previousUser === undefined) delete process.env.LYANN_STAGING_DB_USER;
    else process.env.LYANN_STAGING_DB_USER = previousUser;
});

test('la suppression des fichiers refuse de continuer sans copie des objets privés', () => {
    const decision = rebuild.decide([
        '--delete-storage-objects', '--confirm-delete-storage-objects'
    ], { LYANN_REBUILD_AUTHORIZATION: rebuild.AUTHORIZATION });
    assert.equal(decision.ok, false);
    assert.match(decision.reason, /privés/);
});
