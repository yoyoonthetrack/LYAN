'use strict';

// Kit de la Preview Vercel de la nouvelle Production (rebuild) : préparé, jamais exécuté ici.
// Ces contrôles empêchent qu'il vise le projet public, Staging, Stripe ou l'ancienne Production.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const integrity = require('../scripts/lib/rebuild-preview-integrity');
const gate = require('../scripts/rebuild-preview-gate');
const vercelGate = require('../scripts/vercel-target-gate');

const REF = 'bmbmdnytctdxktwjmmqn';
const jwt = (claims) => `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.c2lnbmF0dXJlLXRlc3Q`;
const goodEnv = () => ({
    VERCEL: '1',
    VERCEL_ENV: 'preview',
    LYANN_RUNTIME: 'rebuild',
    VERCEL_PROJECT_NAME: 'lyann-rebuild-preview',
    LYANN_VERCEL_CLI_DEPLOY: '1',
    VERCEL_URL: 'lyann-rebuild-preview-abc123-yoyo-d85d.vercel.app',
    SUPABASE_URL: `https://${REF}.supabase.co`,
    LYANN_SUPABASE_URL: `https://${REF}.supabase.co`,
    LYANN_E2E_WRITE_PROJECT_REF: REF,
    LYANN_SUPABASE_LOCK: REF,
    LYANN_SUPABASE_ANON_KEY: 'sb_publishable_ABCDEFGHIJKLMNOPQRSTUV',
    SUPABASE_ANON_KEY: 'sb_publishable_ABCDEFGHIJKLMNOPQRSTUV',
    SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_ABCDEFGHIJKLMNOPQRSTUV',
    LYANN_RELEASE_SHA: 'a'.repeat(40)
});
const problemsFor = (patch) => integrity.rebuildPreviewEnvProblems({ ...goodEnv(), ...patch });

test('config Vercel rebuild: projet distinct, aucun domaine, aucun cron, aucune association Apple', () => {
    const config = JSON.parse(read('vercel.rebuild-preview.json'));
    assert.equal(config.name, 'lyann-rebuild-preview');
    assert.equal(config.buildCommand, 'node scripts/build-rebuild-preview.js');
    assert.equal(config.crons, undefined);
    assert.equal(config.ignoreCommand, undefined);
    const text = JSON.stringify(config);
    assert.doesNotMatch(text, /lyann\.app|apple-app-site-association|gzispjfoywklpqatjyop|tdktfbtqceldlaeqjtow/);
    assert.doesNotMatch(text, /"alias"|"domains"/);
});

test('règles du paquet rebuild: entrée de build, config livrée, ressources exigées', () => {
    const rules = JSON.parse(read('config/rebuild-preview-package.json'));
    assert.equal(rules.buildEntry, 'scripts/build-rebuild-preview.js');
    assert.ok(rules.includeFiles.includes('vercel.rebuild-preview.json'));
    assert.ok(!rules.includeFiles.includes('vercel.staging-preview.json'));
    assert.ok(rules.excludePaths.includes('vercel.json'));
    assert.ok(rules.excludePaths.includes('vercel.staging-preview.json'));
    assert.ok(rules.requiredResources.length > 20);
    assert.ok(!rules.requiredResources.some((file) => /apple-app-site-association|\.well-known/.test(file)));
});

test('environnement de build: configuration cohérente acceptée, JWT anon/service_role aussi', () => {
    assert.deepEqual(problemsFor({}), []);
    assert.deepEqual(problemsFor({
        LYANN_SUPABASE_ANON_KEY: jwt({ role: 'anon', ref: REF }),
        SUPABASE_SERVICE_ROLE_KEY: jwt({ role: 'service_role', ref: REF })
    }), []);
});

test('environnement de build: refuse ce qui n\'est pas la Preview rebuild', () => {
    const cases = [
        [{ VERCEL_ENV: 'production' }, /VERCEL_ENV/],
        [{ VERCEL_ENV: 'development' }, /VERCEL_ENV/],
        [{ LYANN_RUNTIME: 'staging' }, /LYANN_RUNTIME/],
        [{ LYANN_RUNTIME: '' }, /LYANN_RUNTIME/],
        [{ VERCEL_PROJECT_NAME: 'lyan' }, /projet Vercel/],
        [{ VERCEL_PROJECT_NAME: 'lyann-staging-preview' }, /projet Vercel/],
        [{ LYANN_VERCEL_CLI_DEPLOY: '' }, /CLI_DEPLOY/],
        [{ VERCEL_URL: 'lyann.app' }, /VERCEL_URL/],
        [{ VERCEL_URL: 'lyann-staging-preview-abc-yoyo-d85d.vercel.app' }, /VERCEL_URL/],
        [{ VERCEL_URL: 'lyann-rebuild-preview-abc-yoyo-d85d.vercel.app.evil.test' }, /VERCEL_URL/],
        [{ LYANN_RELEASE_SHA: 'abc' }, /LYANN_RELEASE_SHA/]
    ];
    for (const [patch, expected] of cases) {
        assert.match(problemsFor(patch).join('\n'), expected, JSON.stringify(patch));
    }
});

test('environnement de build: refuse tout autre Supabase, clé inversée ou référence interdite', () => {
    const cases = [
        [{ SUPABASE_URL: 'https://gzispjfoywklpqatjyop.supabase.co' }, /URL Supabase/],
        [{ LYANN_SUPABASE_URL: 'https://tdktfbtqceldlaeqjtow.supabase.co' }, /URL Supabase|Staging/],
        [{ LYANN_E2E_WRITE_PROJECT_REF: 'tdktfbtqceldlaeqjtow' }, /verrou Supabase/],
        [{ LYANN_SUPABASE_LOCK: 'gzispjfoywklpqatjyop' }, /verrou Supabase|ancienne Production/],
        [{ LYANN_SUPABASE_ANON_KEY: jwt({ role: 'service_role', ref: REF }) }, /pas une clé anon/],
        [{ LYANN_SUPABASE_ANON_KEY: jwt({ role: 'anon', ref: 'tdktfbtqceldlaeqjtow' }) }, /autre projet/],
        [{ LYANN_SUPABASE_ANON_KEY: 'sb_secret_ABCDEFGHIJKLMNOPQRSTUV' }, /ni un JWT anon ni une clé publiable/],
        [{ SUPABASE_SERVICE_ROLE_KEY: 'sb_publishable_ABCDEFGHIJKLMNOPQRSTUV' }, /clé serveur/],
        [{ SUPABASE_SERVICE_ROLE_KEY: jwt({ role: 'anon', ref: REF }) }, /service_role/],
        [{ SUPABASE_SERVICE_ROLE_KEY: jwt({ role: 'service_role', ref: 'gzispjfoywklpqatjyop' }) }, /autre projet/],
        [{ SUPABASE_SERVICE_ROLE_KEY: '' }, /clé serveur Supabase absente/],
        [{ SUPABASE_ANON_KEY: '' }, /SUPABASE_ANON_KEY absente/],
        [{ LYANN_SUPABASE_ANON_KEY: 'sb_publishable_ABCDEFGHIJKLMNOPQRSTUV', SUPABASE_SERVICE_ROLE_KEY: 'sb_publishable_ABCDEFGHIJKLMNOPQRSTUV' }, /clé serveur/]
    ];
    for (const [patch, expected] of cases) {
        assert.match(problemsFor(patch).join('\n'), expected, JSON.stringify(Object.keys(patch)));
    }
});

test('environnement de build: aucun Stripe, jamais Live, jamais lyann.app', () => {
    for (const name of integrity.STRIPE_NAMES) {
        assert.match(problemsFor({ [name]: 'x' }).join('\n'), new RegExp(name), name);
    }
    assert.match(problemsFor({ STRIPE_SECRET_KEY: 'sk_live_abcdefghijklmnop' }).join('\n'), /Live/);
    assert.match(problemsFor({ LYANN_CUTOVER_NEW_PRODUCTION: '1' }).join('\n'), /bascule du domaine/);
    assert.match(problemsFor({ LYANN_REBUILD_PUBLIC_ORIGIN: 'https://lyann.app' }).join('\n'), /Production/);
    assert.match(problemsFor({ LYANN_REBUILD_PUBLIC_ORIGIN: 'https://admin.lyann.app' }).join('\n'), /Production/);
    assert.match(problemsFor({ LYANN_REBUILD_PUBLIC_ORIGIN: 'https://example.com' }).join('\n'), /origine publique/);
    assert.deepEqual(problemsFor({ LYANN_REBUILD_PUBLIC_ORIGIN: 'https://lyann-rebuild-preview-zz-yoyo-d85d.vercel.app' }), []);
});

test('essai Stripe Test : exception explicite, clés de test complètes seulement, Live toujours refusé', () => {
    const test3 = { LYANN_REBUILD_STRIPE_TEST: 'enabled', STRIPE_SECRET_KEY: `sk_test_${'a'.repeat(24)}`, STRIPE_PUBLISHABLE_KEY: `pk_test_${'b'.repeat(24)}`, STRIPE_WEBHOOK_SECRET: `whsec_${'c'.repeat(24)}` };
    assert.deepEqual(problemsFor(test3), []);
    // Sans le drapeau, la règle historique s'applique : aucune variable Stripe.
    const { LYANN_REBUILD_STRIPE_TEST, ...withoutFlag } = test3;
    assert.match(problemsFor(withoutFlag).join('\n'), /STRIPE_SECRET_KEY ne doit pas/);
    // Avec le drapeau : valeurs incomplètes, mal formées ou Live refusées.
    assert.match(problemsFor({ ...test3, STRIPE_WEBHOOK_SECRET: '' }).join('\n'), /STRIPE_WEBHOOK_SECRET/);
    assert.match(problemsFor({ ...test3, STRIPE_PUBLISHABLE_KEY: 'x' }).join('\n'), /STRIPE_PUBLISHABLE_KEY/);
    assert.match(problemsFor({ ...test3, STRIPE_SECRET_KEY: `sk_live_${'a'.repeat(24)}` }).join('\n'), /Live/);
    assert.match(problemsFor({ ...test3, STRIPE_LIVE_ENABLED: 'true' }).join('\n'), /STRIPE_LIVE_ENABLED/);
    assert.doesNotMatch(problemsFor({ ...test3, STRIPE_SECRET_KEY: `sk_live_${'a'.repeat(24)}` }).join('\n'), new RegExp('a'.repeat(24)));
});

test('les messages de refus n\'impriment jamais de valeur secrète', () => {
    const secret = 'sb_secret_SECRETVALUE0123456789';
    const out = problemsFor({ LYANN_SUPABASE_ANON_KEY: secret, STRIPE_SECRET_KEY: 'sk_live_SECRETLIVE0123456789' }).join('\n');
    assert.doesNotMatch(out, /SECRETVALUE|SECRETLIVE/);
});

function withHtml(files, fn) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lyann-rebuild-html-'));
    try {
        for (const [name, content] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), content);
        return fn(dir);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
}
const goodPage = `<script>window.LYANN_SUPABASE_URL="https://${REF}.supabase.co";window.LYANN_SUPABASE_ANON_KEY="sb_publishable_ABCDEFGHIJKLMNOPQRSTUV";window.LYANN_SUPABASE_LOCK="${REF}";window.LYANN_BACKEND_ORIGIN="";</script><script src="api-client.js"></script>`;

test('pages construites: verrou rebuild, même origine, aucune clé serveur ni autre projet', () => {
    const ok = withHtml({ 'a.html': goodPage, 'static.html': '<p>x</p>' }, integrity.builtHtmlProblems);
    assert.deepEqual(ok, { problems: [], checked: 1 });
    const bad = (page) => withHtml({ 'a.html': page }, integrity.builtHtmlProblems).problems.join('\n');
    assert.match(bad(goodPage.replace(`LOCK="${REF}"`, 'LOCK=""')), /verrou rebuild absent/);
    assert.match(bad(goodPage.replace('BACKEND_ORIGIN=""', 'BACKEND_ORIGIN="https://lyann.app"')), /même origine/);
    assert.match(bad(goodPage + 'gzispjfoywklpqatjyop'), /ancienne Production/);
    assert.match(bad(goodPage + 'tdktfbtqceldlaeqjtow'), /Staging/);
    assert.match(bad(goodPage + 'sb_secret_ABCDEFGHIJKLMNOPQRSTUV'), /clé serveur/);
    assert.match(bad(goodPage + jwt({ role: 'service_role', ref: REF })), /service_role/);
    assert.match(bad('<p>x</p>'), /aucune page/);
});

const stagingPolicy = vercelGate.loadPolicy();
const rebuildConfig = { projectName: 'lyann-rebuild-preview', projectId: 'prj_REBUILDTESTONLY', supabaseRef: REF, domains: [] };
const targetInput = (patch = {}) => ({
    projectId: rebuildConfig.projectId,
    orgId: stagingPolicy.expectedOrgIds[0],
    projectName: 'lyann-rebuild-preview',
    publicOrigin: '',
    supabaseUrl: `https://${REF}.supabase.co`,
    supabaseKey: 'sb_secret_ABCDEFGHIJKLMNOPQRSTUV',
    stripeSecret: '',
    domains: [],
    linked: {},
    ...patch
});

test('garde de cible: le projet déclaré est le projet rebuild, distinct de la Production et de Staging', () => {
    const shipped = JSON.parse(read('config/vercel-rebuild-preview.json'));
    assert.match(shipped.projectId, /^prj_[A-Za-z0-9]{20,}$/);
    assert.equal(shipped.projectName, 'lyann-rebuild-preview');
    assert.equal(shipped.supabaseRef, REF);
    assert.deepEqual(shipped.domains, []);
    assert.ok(!stagingPolicy.productionProjectIds.includes(shipped.projectId));
    assert.ok(!stagingPolicy.stagingProjectIds.includes(shipped.projectId));
    assert.equal(gate.decide(targetInput({ projectId: shipped.projectId }), shipped, stagingPolicy).code, 'REBUILD');
    // Sans identifiant déclaré, tout est refusé.
    assert.equal(gate.decide(targetInput(), { ...shipped, projectId: '' }, stagingPolicy).ok, false);
});

test('garde de cible: n\'accepte que le projet rebuild, jamais public, Staging ni lyann.app', () => {
    const decide = (patch) => gate.decide(targetInput(patch), rebuildConfig, stagingPolicy);
    assert.equal(decide({}).ok, true);
    assert.equal(decide({}).code, 'REBUILD');
    const prodId = stagingPolicy.productionProjectIds[0];
    const stagingId = stagingPolicy.stagingProjectIds[0];
    assert.equal(decide({ projectId: prodId }).code, 'PRODUCTION');
    assert.equal(decide({ projectName: stagingPolicy.productionProjectNames[0] }).code, 'PRODUCTION');
    assert.equal(decide({ projectId: stagingId, projectName: stagingPolicy.stagingProjectNames[0] }).code, 'PRODUCTION');
    assert.equal(decide({ projectName: 'autre-projet' }).code, 'UNKNOWN');
    assert.equal(decide({ projectId: 'prj_AUTRE' }).code, 'UNKNOWN');
    assert.equal(decide({ orgId: 'team_autre' }).code, 'ORG');
    assert.equal(decide({ domains: ['lyann.app'] }).code, 'PRODUCTION_DOMAIN');
    assert.equal(decide({ publicOrigin: 'https://lyann.app' }).code, 'PRODUCTION_DOMAIN');
    assert.equal(decide({ supabaseUrl: 'https://gzispjfoywklpqatjyop.supabase.co' }).ok, false);
    assert.equal(decide({ supabaseUrl: 'https://tdktfbtqceldlaeqjtow.supabase.co' }).ok, false);
    assert.equal(decide({ stripeSecret: 'sk_live_abcdefghijklmnop' }).ok, false);
    assert.equal(decide({ linked: { unreadable: true } }).ok, false);
});

test('garde de cible: l\'origine rebuild vient de LYANN_REBUILD_PUBLIC_ORIGIN, pas de celle de Staging', () => {
    const input = gate.inputFromRebuildEnv({
        LYANN_STAGING_PUBLIC_ORIGIN: 'https://staging.lyann.app',
        LYANN_REBUILD_PUBLIC_ORIGIN: '',
        LYANN_VERCEL_PROJECT_FILE: path.join(os.tmpdir(), 'absent-project.json')
    });
    assert.equal(input.publicOrigin, '');
});

const script = path.join(root, 'scripts', 'deploy-rebuild-preview.sh');
const scriptText = fs.readFileSync(script, 'utf8');
const scriptCode = scriptText.replace(/^\s*#.*$/gm, '');

test('script de déploiement rebuild: jamais prod, alias, domaine ni variable Vercel', () => {
    assert.doesNotMatch(scriptCode, /--prod\b/);
    assert.doesNotMatch(scriptCode, /--environment\s+production/);
    assert.doesNotMatch(scriptCode, /\bvercel\s+(alias|promote|rollback|domains|env\s+(add|rm|remove))\b/);
    assert.doesNotMatch(scriptCode, /gzispjfoywklpqatjyop|tdktfbtqceldlaeqjtow|lyann\.app|\blyan\b(?!n)|STRIPE|SERVICE_ROLE|sb_secret/);
    assert.match(scriptCode, /--environment preview\b/);
    assert.match(scriptCode, /--local-config vercel\.rebuild-preview\.json/);
    assert.match(scriptCode, /rebuild-preview-gate\.js --check-link/);
    assert.match(scriptCode, /LYANN_AUTHORIZE_REBUILD_PREVIEW/);
    assert.match(scriptCode, /build-rebuild-package\.js/);
    assert.ok(fs.statSync(script).mode & 0o100, 'exécutable');
});

test('script de déploiement rebuild: refuse sans autorisation, puis face à un lien vers un autre projet', () => {
    const noAuth = spawnSync('sh', [script], { cwd: root, env: { PATH: process.env.PATH }, encoding: 'utf8' });
    assert.equal(noAuth.status, 1);
    assert.match(noAuth.stdout, /non autorisée/);
    // Lien local vers le projet public ou vers Staging : la garde s'arrête avant tout paquet et tout déploiement.
    for (const [projectId, projectName] of [
        [stagingPolicy.productionProjectIds[0], stagingPolicy.productionProjectNames[0]],
        [stagingPolicy.stagingProjectIds[0], stagingPolicy.stagingProjectNames[0]]
    ]) {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lyann-rebuild-link-'));
        const file = path.join(dir, 'project.json');
        fs.writeFileSync(file, JSON.stringify({ projectId, orgId: stagingPolicy.expectedOrgIds[0], projectName }));
        try {
            const run = spawnSync('sh', [script], {
                cwd: root,
                env: { PATH: process.env.PATH, LYANN_AUTHORIZE_REBUILD_PREVIEW: '1', LYANN_REBUILD_PREVIEW_DRY_RUN: '1', LYANN_VERCEL_PROJECT_FILE: file },
                encoding: 'utf8'
            });
            assert.notEqual(run.status, 0);
            assert.match(run.stderr, /REFUS/);
            assert.doesNotMatch(run.stdout + run.stderr, /vercel deploy|Paquet :|À SEC/);
        } finally {
            fs.rmSync(dir, { recursive: true, force: true });
        }
    }
});

test('build rebuild: refuse hors Vercel et n\'imprime aucune valeur', () => {
    const run = spawnSync('node', ['scripts/build-rebuild-preview.js'], { cwd: root, env: { PATH: process.env.PATH }, encoding: 'utf8' });
    assert.equal(run.status, 1);
    assert.match(run.stderr, /VERCEL=1/);
    const wrong = spawnSync('node', ['scripts/build-rebuild-preview.js'], {
        cwd: root,
        env: { PATH: process.env.PATH, VERCEL: '1', VERCEL_ENV: 'production', LYANN_RUNTIME: 'rebuild', STRIPE_SECRET_KEY: 'sk_live_SECRETLIVE0123456789' },
        encoding: 'utf8'
    });
    assert.equal(wrong.status, 1);
    assert.match(wrong.stderr, /VERCEL_ENV/);
    assert.doesNotMatch(wrong.stdout + wrong.stderr, /SECRETLIVE/);
});

test('le build rebuild n\'est branché que sur sa propre configuration', () => {
    for (const file of ['vercel.json', 'vercel.staging.json', 'vercel.staging-preview.json']) {
        assert.doesNotMatch(read(file), /build-rebuild-preview/, file);
    }
    assert.doesNotMatch(read('package.json'), /build-rebuild-preview/);
});

test('console admin: connexion Google sans aucune lecture de profiles.role côté client', () => {
    const html = read('admin.html');
    assert.match(html, /id="btnAdminGoogle"[^>]*onclick="handleAdminGoogleLogin\(\)"/);
    const script = read('admin-script.js');
    const start = script.indexOf('window.handleAdminGoogleLogin');
    const body = script.slice(start, script.indexOf("document.addEventListener('DOMContentLoaded'", start));
    assert.match(body, /provider: 'google'/);
    assert.match(body, /signInWithOAuth/);
    assert.match(body, /redirectTo: window\.location\.origin \+ window\.location\.pathname/);
    assert.doesNotMatch(body, /profiles|\.role\b|admin_members|from\(/);
    // Le droit d'accès reste décidé par le serveur au retour de Google.
    assert.match(script, /fetchWithAdminAuth\('\/v1\/admin\/me'\)/);
    assert.match(script, /runAdminAuthCheck\('DOMContentLoaded'\)/);
});

test('identité administrateur du serveur: admin_members, jamais profiles.role', () => {
    const server = read('api/server.js');
    const start = server.indexOf('async function verifyAdminPermission');
    const end = server.indexOf('\nasync function ', start + 10);
    const fn = server.slice(start, end > start ? end : start + 4000);
    assert.match(fn, /admin_members/);
    assert.doesNotMatch(fn, /from\(['"]profiles['"]\)|profiles\.role/);
    const me = server.indexOf("app.get('/v1/admin/me'");
    const meBody = server.slice(me, me + 3000);
    assert.doesNotMatch(meBody, /from\(['"]profiles['"]\)|profiles\.role/);
});

test('script de la clé serveur: tube direct vers le projet rebuild, jamais affichée ni stockée', () => {
    const file = path.join(root, 'scripts', 'set-preview-server-key.sh');
    const text = fs.readFileSync(file, 'utf8');
    const code = text.replace(/^\s*#.*$/gm, '');
    assert.match(code, /--project "\$PROJECT" --scope "\$SCOPE"/);
    assert.match(code, /PROJECT='lyann-rebuild-preview'/);
    assert.match(code, /--environment preview --sensitive/);
    assert.doesNotMatch(code, /--environment\s+(production|development)|--value|--prod\b/);
    assert.doesNotMatch(code, /^\s*[A-Za-z_]+=\$\(security/m, 'jamais la clé dans une variable shell');
    assert.doesNotMatch(code, /echo[^\n]*\$\(security|printf[^\n]*\$\(security/);
    assert.match(code, /lyann-supabase-service-role-newprod/, 'refuse support_bootstrap');
    const run = spawnSync('zsh', ['-n', file], { encoding: 'utf8' });
    assert.equal(run.status, 0, run.stderr);
});

test('vérification navigateur OWNER: lecture seule, jeton jamais affiché, paiements appelés sans jeton', async () => {
    const vm = require('vm');
    const source = fs.readFileSync(path.join(root, 'scripts', 'browser-owner-check.js'), 'utf8');
    const TOKEN = 'TOKEN-SECRET-VALUE-0123456789';
    const calls = [];
    const logs = [];
    const fetchStub = async (url, options = {}) => {
        calls.push({ url, method: options.method || 'GET', auth: Boolean(options.headers && options.headers.Authorization), bearer: options.headers && options.headers.Authorization });
        const body = url === '/v1/admin/me' ? { success: true, user_id: 'PERSONAL-ID', role: 'OWNER', is_owner: true }
            : url.startsWith('/v1/payments') ? { success: false, code: 'REBUILD_PAYMENTS_DISABLED' }
                : url === '/v1/runtime/identity' ? { kind: 'rebuild', isolation: 'REBUILD_ISOLATED', supabase_ref: REF, vercel_env: 'preview' }
                    : { items: [{ email: 'personal@example.test' }], total: 1 };
        return { status: url.startsWith('/v1/payments') ? 403 : 200, json: async () => body };
    };
    const context = {
        window: { LYANN_API_CLIENT: { getSession: async () => ({ data: { session: { access_token: TOKEN } } }) } },
        fetch: fetchStub,
        console: { table: (rows) => logs.push(JSON.stringify(rows)), log: (m) => logs.push(String(m)), warn: (m) => logs.push(String(m)) },
        JSON, Object, Array
    };
    vm.createContext(context);
    vm.runInContext(source, context);
    await new Promise((resolve) => setTimeout(resolve, 50));
    const output = logs.join('\n');
    assert.doesNotMatch(output, /TOKEN-SECRET|PERSONAL-ID|personal@example/);
    assert.match(output, /is_owner=true/);
    assert.match(output, /OWNER reconnu, paiements bloqués/);
    assert.ok(calls.length >= 9);
    // /v1/admin/ops sans ?resource= répond 400 (voulu) : le script doit toujours le passer.
    const ops = calls.filter((c) => c.url.startsWith('/v1/admin/ops') && !c.url.includes('finance-reconciliation'));
    assert.ok(ops.length >= 5 && ops.every((c) => /[?&]resource=[a-z-]+/.test(c.url)), 'ops sans resource');
    for (const call of calls) {
        if (call.url.startsWith('/v1/payments')) assert.equal(call.auth, false, call.url);
        else assert.equal(call.method, 'GET', call.url);
        assert.ok(call.url.startsWith('/v1/'), 'même origine uniquement');
    }
    assert.ok(calls.filter((c) => c.method === 'POST').every((c) => c.url === '/v1/payments/create-milestone-intent' && !c.auth));
    assert.doesNotMatch(source, /localStorage|sessionStorage|navigator\.clipboard|XMLHttpRequest|sendBeacon|https?:\/\//);
});

test('vérification navigateur OWNER: sans session, elle s\'arrête sans appel', async () => {
    const vm = require('vm');
    const source = fs.readFileSync(path.join(root, 'scripts', 'browser-owner-check.js'), 'utf8');
    const calls = [];
    const logs = [];
    const context = {
        window: { LYANN_API_CLIENT: { getSession: async () => ({ data: { session: null } }) } },
        fetch: async (url) => { calls.push(url); return { status: 200, json: async () => ({}) }; },
        console: { table: () => {}, log: (m) => logs.push(String(m)), warn: (m) => logs.push(String(m)) },
        JSON, Object, Array
    };
    vm.createContext(context);
    vm.runInContext(source, context);
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(calls.length, 0);
    assert.match(logs.join('\n'), /Aucune session/);
});

test('parcours navigateur des sections admin: lecture seule, aucune donnée affichée, écritures /v1 refusées', async () => {
    const vm = require('vm');
    const source = fs.readFileSync(path.join(root, 'scripts', 'browser-admin-sections-check.js'), 'utf8');
    const logs = [];
    const sent = [];
    const sections = {};
    const makeItem = (id) => {
        sections[id] = { classList: { contains: () => true }, offsetParent: {} };
        return { getAttribute: () => id, click: () => { window.fetch('/v1/admin/ops?resource=users&secret=ABC').catch(() => {}); } };
    };
    const window = {
        location: { origin: 'https://x.vercel.app' },
        fetch: async (url, init) => { sent.push({ url, method: (init && init.method) || 'GET' }); return { status: 200 }; },
        addEventListener: () => {}, removeEventListener: () => {}
    };
    const context = {
        window, location: window.location, Response: class { constructor(body, init) { this.status = init.status; } },
        document: { querySelectorAll: () => ['sec-a', 'sec-b'].map(makeItem), getElementById: (id) => sections[id] },
        console: { table: (rows) => logs.push(JSON.stringify(rows)), log: (m) => logs.push(String(m)), error: () => {} },
        setTimeout: (fn) => { fn(); return 0; }, Set, Array, JSON, String, Promise
    };
    vm.createContext(context);
    vm.runInContext(source, context);
    await new Promise((resolve) => setImmediate(resolve));
    await new Promise((resolve) => setImmediate(resolve));
    const output = logs.join('\n');
    assert.match(output, /RÉSULTAT : sections admin OK/);
    assert.doesNotMatch(output, /secret=ABC/, 'pas de paramètres de requête dans la sortie');
    assert.ok(sent.length >= 2 && sent.every((c) => c.method === 'GET'));
    assert.doesNotMatch(source, /localStorage|sessionStorage|access_token|Authorization|navigator\.clipboard|sendBeacon|https?:\/\//);
    assert.match(source, /method !== 'GET'/);
});
