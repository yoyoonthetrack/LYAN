'use strict';

// Amorçage unique du projet isolé lyann-rebuild-preview : préparé, jamais exécuté ici.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const boot = require('../scripts/lib/rebuild-bootstrap');
const vercelGate = require('../scripts/vercel-target-gate');
const rebuildGate = require('../scripts/rebuild-preview-gate');

const root = path.join(__dirname, '..');
const policy = vercelGate.loadPolicy();
const config = rebuildGate.loadRebuildConfig();

const goodState = () => ({
    config,
    policy,
    project: {
        id: config.projectId,
        name: 'lyann-rebuild-preview',
        accountId: policy.expectedOrgIds[0],
        link: null,
        crons: null,
        ssoProtection: { deploymentType: 'all_except_custom_domains' }
    },
    envs: boot.EXPECTED_ENV_KEYS.map((key) => ({ key, target: ['preview'] })),
    domains: ['lyann-rebuild-preview.vercel.app'],
    deployments: 0
});
const problemsWith = (patch) => boot.projectPreflightProblems({ ...goodState(), ...patch });

test('paquet d\'amorçage versionné: deux fichiers, inerte', () => {
    assert.deepEqual(boot.bootstrapPackageProblems(path.join(root, 'bootstrap', 'rebuild-preview')), []);
    const files = fs.readdirSync(path.join(root, 'bootstrap', 'rebuild-preview')).sort();
    assert.deepEqual(files, ['index.html', 'vercel.json']);
    const vercel = JSON.parse(fs.readFileSync(path.join(root, 'bootstrap', 'rebuild-preview', 'vercel.json'), 'utf8'));
    for (const forbidden of ['functions', 'crons', 'rewrites', 'redirects', 'buildCommand', 'installCommand', 'env', 'build', 'alias', 'domains']) {
        assert.equal(vercel[forbidden], undefined, forbidden);
    }
});

function withPackage(files, fn) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lyann-bootstrap-pkg-'));
    try {
        for (const [name, content] of Object.entries(files)) {
            fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
            fs.writeFileSync(path.join(dir, name), content);
        }
        return fn(dir);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
}
const goodFiles = () => ({
    'index.html': fs.readFileSync(path.join(root, 'bootstrap', 'rebuild-preview', 'index.html'), 'utf8'),
    'vercel.json': fs.readFileSync(path.join(root, 'bootstrap', 'rebuild-preview', 'vercel.json'), 'utf8')
});

test('paquet d\'amorçage: refuse code, fonctions, build, références et fichiers en trop', () => {
    const check = (files) => withPackage(files, boot.bootstrapPackageProblems).join('\n');
    assert.equal(check(goodFiles()), '');
    assert.match(check({ ...goodFiles(), 'api/index.js': 'x' }), /fichiers inattendus/);
    assert.match(check({ ...goodFiles(), 'package.json': '{}' }), /fichiers inattendus/);
    assert.match(check({ ...goodFiles(), 'index.html': '<script>1</script>' }), /contenu interdit/);
    assert.match(check({ ...goodFiles(), 'index.html': 'https://lyann.app' }), /contenu interdit/);
    assert.match(check({ ...goodFiles(), 'index.html': 'bmbmdnytctdxktwjmmqn' }), /contenu interdit/);
    assert.match(check({ ...goodFiles(), 'index.html': 'sb_secret_ABCDEFGHIJKLMNOPQRSTUV' }), /contenu interdit/);
    assert.match(check({ ...goodFiles(), 'vercel.json': '{"functions":{"api/x.js":{}}}' }), /clé « functions » interdite/);
    assert.match(check({ ...goodFiles(), 'vercel.json': '{"crons":[]}' }), /clé « crons » interdite/);
    assert.match(check({ ...goodFiles(), 'vercel.json': '{"buildCommand":"x"}' }), /buildCommand/);
});

test('état du projet avant amorçage: conforme accepté', () => {
    assert.deepEqual(problemsWith({}), []);
});

test('état du projet avant amorçage: tout écart est refusé', () => {
    const cases = [
        [{ project: { ...goodState().project, id: 'prj_autre' } }, /pas celui déclaré/],
        [{ project: { ...goodState().project, name: 'lyan' } }, /nom du projet distant/],
        [{ project: { ...goodState().project, accountId: 'team_autre' } }, /équipe/],
        [{ project: { ...goodState().project, link: { type: 'github' } } }, /dépôt Git/],
        [{ project: { ...goodState().project, ssoProtection: null } }, /protection Vercel/],
        [{ project: { ...goodState().project, ssoProtection: { deploymentType: 'none' } } }, /protection Vercel/],
        [{ domains: ['lyann.app'] }, /domaine non autorisé/],
        [{ domains: ['lyann-rebuild-preview.vercel.app', 'staging.lyann.app'] }, /domaine non autorisé/],
        [{ deployments: 1 }, /déjà 1 déploiement/],
        [{ envs: [...goodState().envs, { key: 'STRIPE_SECRET_KEY', target: ['preview'] }] }, /Stripe/],
        [{ envs: [...goodState().envs, { key: 'AUTRE', target: ['preview'] }] }, /inattendue/],
        [{ envs: [{ key: 'SUPABASE_URL', target: ['production', 'preview'] }] }, /Preview uniquement/],
        [{ envs: [{ key: 'SUPABASE_URL', target: ['production'] }] }, /Preview uniquement/],
        [{ envs: [{ key: 'SUPABASE_URL', target: ['development'] }] }, /Preview uniquement/],
        [{ config: { ...config, projectId: policy.productionProjectIds[0] }, project: { ...goodState().project, id: policy.productionProjectIds[0] } }, /public ou de Staging/],
        [{ config: { ...config, projectId: policy.stagingProjectIds[0] }, project: { ...goodState().project, id: policy.stagingProjectIds[0] } }, /public ou de Staging/],
        [{ config: { ...config, projectId: '' } }, /non déclaré/]
    ];
    for (const [patch, expected] of cases) {
        assert.match(problemsWith(patch).join('\n'), expected, JSON.stringify(Object.keys(patch)));
    }
});

const script = path.join(root, 'scripts', 'deploy-rebuild-bootstrap.sh');
const code = fs.readFileSync(script, 'utf8').replace(/^\s*#.*$/gm, '');

test('script d\'amorçage: --prod seulement ici, aucune variable transmise, jamais alias ni domaine', () => {
    assert.match(code, /vercel deploy --prod --project \$\{VERCEL_PROJECT_ID\} --scope \$\{VERCEL_ORG_ID\}/);
    assert.doesNotMatch(code, /--build-env|--env\b|--local-config|--target/);
    assert.doesNotMatch(code, /\bvercel\s+(alias|promote|rollback|domains|env\s+(add|rm|remove))\b/);
    assert.doesNotMatch(code, /gzispjfoywklpqatjyop|tdktfbtqceldlaeqjtow|lyann\.app|\blyan\b(?!n)|STRIPE|SERVICE_ROLE|sb_secret/);
    assert.match(code, /rebuild-preview-gate\.js --check-link/);
    assert.match(code, /rebuild-bootstrap-preflight\.js "\$PACKAGE_DIR"/);
    assert.match(code, /git archive --format=tar HEAD bootstrap\/rebuild-preview/);
    assert.match(code, /LYANN_AUTHORIZE_REBUILD_BOOTSTRAP/);
    assert.match(code, /git status --porcelain/);
    assert.ok(fs.statSync(script).mode & 0o100, 'exécutable');
});

test('--prod n\'apparaît dans aucun autre script de déploiement', () => {
    for (const file of ['scripts/deploy-rebuild-preview.sh', 'scripts/deploy-staging-preview.sh', 'scripts/set-preview-server-key.sh']) {
        assert.doesNotMatch(fs.readFileSync(path.join(root, file), 'utf8').replace(/^\s*#.*$/gm, ''), /--prod\b/, file);
    }
});

test('script d\'amorçage: refuse sans autorisation, puis face à un lien vers un autre projet', () => {
    const noAuth = spawnSync('sh', [script], { cwd: root, env: { PATH: process.env.PATH }, encoding: 'utf8' });
    assert.equal(noAuth.status, 1);
    assert.match(noAuth.stdout, /non autorisé/);
    for (const [projectId, projectName] of [
        [policy.productionProjectIds[0], policy.productionProjectNames[0]],
        [policy.stagingProjectIds[0], policy.stagingProjectNames[0]]
    ]) {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lyann-bootstrap-link-'));
        const file = path.join(dir, 'project.json');
        fs.writeFileSync(file, JSON.stringify({ projectId, orgId: policy.expectedOrgIds[0], projectName }));
        try {
            const run = spawnSync('sh', [script], {
                cwd: root,
                env: { PATH: process.env.PATH, LYANN_AUTHORIZE_REBUILD_BOOTSTRAP: '1', LYANN_REBUILD_BOOTSTRAP_DRY_RUN: '1', LYANN_VERCEL_PROJECT_FILE: file },
                encoding: 'utf8'
            });
            assert.notEqual(run.status, 0);
            assert.match(run.stderr, /REFUS/);
            assert.doesNotMatch(run.stdout + run.stderr, /vercel deploy|À SEC|Paquet d'amorçage/);
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    }
});

test('le projet de l\'amorçage reste celui de la Preview rebuild, jamais public ni Staging', () => {
    assert.equal(boot.PROJECT_NAME, config.projectName);
    assert.ok(!policy.productionProjectIds.includes(config.projectId));
    assert.ok(!policy.stagingProjectIds.includes(config.projectId));
    // Le serveur rebuild reste refusé sur la Production Vercel : l'amorçage ne peut pas servir l'application.
    const { assertHostedIsolation } = require('../api/runtime-isolation');
    const result = assertHostedIsolation({ LYANN_RUNTIME: 'rebuild', VERCEL_ENV: 'production', SUPABASE_URL: 'https://bmbmdnytctdxktwjmmqn.supabase.co' });
    assert.equal(result.ok, false);
    assert.equal(result.code, 'REBUILD_ON_VERCEL_PRODUCTION');
});
