'use strict';

// Le paquet de la Preview rebuild est exporté d'un COMMIT (git archive), puis construit localement dans un dossier temporaire.
// Aucun réseau, aucun projet Vercel : l'environnement du build est simulé avec des valeurs factices.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const integrity = require('../scripts/lib/rebuild-preview-integrity');
const { buildPackage } = require('../scripts/lib/staging-package');

const repo = path.join(__dirname, '..');
const REF = integrity.REBUILD_REF;
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'lyann-rebuild-package-test-'));
const commit = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).stdout.trim();
const built = buildPackage({
    repo,
    commit,
    outDir: path.join(work, 'one'),
    rulesFile: path.join('config', 'rebuild-preview-package.json'),
    shippedConfigFile: 'vercel.rebuild-preview.json'
});
test.after(() => fs.rmSync(work, { recursive: true, force: true }));

const PUBLISHABLE = 'sb_publishable_DRYRUNPLACEHOLDER0000';
const SERVER_KEY = 'sb_secret_DRYRUNPLACEHOLDER000000';

function previewEnv(extra = {}) {
    return {
        PATH: process.env.PATH,
        VERCEL: '1',
        VERCEL_ENV: 'preview',
        VERCEL_URL: 'lyann-rebuild-preview-abc123-yoyo-d85d.vercel.app',
        VERCEL_PROJECT_NAME: 'lyann-rebuild-preview',
        LYANN_VERCEL_CLI_DEPLOY: '1',
        LYANN_RUNTIME: 'rebuild',
        LYANN_SUPABASE_URL: `https://${REF}.supabase.co`,
        SUPABASE_URL: `https://${REF}.supabase.co`,
        LYANN_SUPABASE_ANON_KEY: PUBLISHABLE,
        SUPABASE_ANON_KEY: PUBLISHABLE,
        SUPABASE_SERVICE_ROLE_KEY: SERVER_KEY,
        LYANN_SUPABASE_LOCK: REF,
        LYANN_E2E_WRITE_PROJECT_REF: REF,
        LYANN_RELEASE_SHA: commit,
        ...extra
    };
}

function runBuild(env, mutate) {
    const dir = fs.mkdtempSync(path.join(work, 'build-'));
    fs.cpSync(built.packageDir, dir, { recursive: true });
    if (mutate) mutate(dir);
    const run = spawnSync(process.execPath, ['scripts/build-rebuild-preview.js'], { cwd: dir, env, encoding: 'utf8' });
    return { dir, run, output: `${run.stdout}${run.stderr}` };
}

test('le paquet rebuild est exporté du commit, cohérent, sans Staging ni association Apple', () => {
    assert.equal(built.commit, commit);
    assert.ok(built.fileCount > 300 && built.fileCount < 520, `taille inattendue ${built.fileCount}`);
    assert.equal(integrity.verifyPackage(built.packageDir, commit).commit, commit);
    const has = (file) => fs.existsSync(path.join(built.packageDir, file));
    assert.ok(has('vercel.rebuild-preview.json'));
    assert.ok(has('scripts/build-rebuild-preview.js'));
    assert.ok(has('admin.html'));
    for (const absent of ['vercel.json', 'vercel.staging.json', 'vercel.staging-preview.json', 'config/vercel-staging-allowlist.json', 'config/vercel-rebuild-preview.json']) {
        assert.ok(!has(absent), absent);
    }
    assert.ok(!has('.well-known'));
});

test('le build rebuild réussit sur un paquet propre et verrouille chaque page sur la nouvelle Production', () => {
    const { run, output, dir } = runBuild(previewEnv());
    assert.equal(run.status, 0, output);
    assert.match(output, /paquet [0-9a-f]{40}/);
    const locked = fs.readdirSync(dir).filter((f) => f.endsWith('.html') && fs.readFileSync(path.join(dir, f), 'utf8').includes('api-client.js'));
    assert.ok(locked.length >= 5 && locked.includes('admin.html') && locked.includes('discover.html'), locked.join(','));
    for (const page of locked) {
        const html = fs.readFileSync(path.join(dir, page), 'utf8');
        assert.ok(html.includes(`window.LYANN_SUPABASE_LOCK="${REF}"`), page);
        assert.ok(html.includes('window.LYANN_BACKEND_ORIGIN=""'), page);
        assert.ok(!html.includes('gzispjfoywklpqatjyop') && !html.includes('tdktfbtqceldlaeqjtow'), page);
        assert.ok(!html.includes(SERVER_KEY), page);
    }
    assert.equal(integrity.builtHtmlProblems(dir).problems.length, 0);
    assert.doesNotMatch(output, /DRYRUNPLACEHOLDER/);
});

for (const [name, extra, expected] of [
    ['hors Preview', { VERCEL_ENV: 'production' }, /VERCEL_ENV doit être preview/],
    ['pas le runtime rebuild', { LYANN_RUNTIME: 'staging' }, /LYANN_RUNTIME doit être rebuild/],
    ['clé serveur absente', { SUPABASE_SERVICE_ROLE_KEY: '' }, /clé serveur Supabase absente/],
    ['URL de l\'ancienne Production', { LYANN_SUPABASE_URL: 'https://gzispjfoywklpqatjyop.supabase.co' }, /URL Supabase incohérent|ancienne Production/],
    ['Stripe Live', { STRIPE_SECRET_KEY: `sk_live_${'a'.repeat(24)}` }, /STRIPE_SECRET_KEY/],
    ['SHA annoncé différent', { LYANN_RELEASE_SHA: 'a'.repeat(40) }, /différent du SHA annoncé|SHA/]
]) {
    test(`le build rebuild refuse : ${name}`, () => {
        const { run, output } = runBuild(previewEnv(extra));
        assert.equal(run.status, 1, output);
        assert.match(output, expected);
        assert.doesNotMatch(output, /sk_live_a|DRYRUNPLACEHOLDER/);
    });
}

test('le build rebuild refuse un paquet modifié après export', () => {
    const { run, output } = runBuild(previewEnv(), (dir) => fs.appendFileSync(path.join(dir, 'admin.html'), '\n<!-- altéré -->\n'));
    assert.equal(run.status, 1, output);
    assert.match(output, /REFUS/);
});
