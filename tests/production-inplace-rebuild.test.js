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
        ...rebuild.FUNCTIONS_97B.map((sig) => 'GRANT EXECUTE ON FUNCTION ' + sig + ' TO authenticated, service_role;')
    ].join('\n');
    const withAnon = good + '\nGRANT EXECUTE ON FUNCTION public.accept_proposal_secure(uuid) TO anon;';
    const withoutDefault = good.replace('service_role;', 'postgres;');
    assert.equal(rebuild.schemaSqlIncludes97(good), true);
    assert.equal(rebuild.schemaSqlIncludes97(withAnon), false);
    assert.equal(rebuild.schemaSqlIncludes97(withoutDefault), false);
    assert.equal(rebuild.FUNCTIONS_97B.length, 24);
});

test('le schéma n\'est pas remplacé sans les trois déclencheurs croisés', () => {
    assert.equal(rebuild.complementsReady('CREATE TRIGGER on_auth_user_created\nCREATE TRIGGER trg_record_public_media_release\nCREATE TRIGGER trg_refuse_new_public_media'), true);
    assert.equal(rebuild.complementsReady('CREATE TRIGGER on_auth_user_created'), false);
    const decision = rebuild.decide([
        '--replace-public-schema', '--confirm-replace-public-schema', '--schema', 'schema.sql'
    ], { LYANN_REBUILD_AUTHORIZATION: rebuild.AUTHORIZATION });
    assert.equal(decision.ok, false);
});

test('la suppression des fichiers refuse de continuer sans copie des objets privés', () => {
    const decision = rebuild.decide([
        '--delete-storage-objects', '--confirm-delete-storage-objects'
    ], { LYANN_REBUILD_AUTHORIZATION: rebuild.AUTHORIZATION });
    assert.equal(decision.ok, false);
    assert.match(decision.reason, /privés/);
});
