const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

test('aucune page n\'embarque d\'image avec src vide (événement error au chargement)', () => {
    const pages = fs.readdirSync(root).filter((name) => name.endsWith('.html'));
    for (const page of pages) {
        assert.doesNotMatch(read(page), /<img\b[^>]*\ssrc=(""|'')/i, page);
    }
});

test('advanceRequestLifecycle: aucun appel RPC sans session', () => {
    const source = read('api-client.js');
    const start = source.indexOf('async advanceRequestLifecycle()');
    assert.ok(start > 0);
    const body = source.slice(start, start + 900);
    assert.ok(body.indexOf('auth.getSession()') > 0, 'session lue');
    assert.ok(body.indexOf('auth.getSession()') < body.indexOf("rpc('lyann_advance_request_lifecycle')"), 'session avant la RPC');
    assert.match(body, /if \(!sessionData \|\| !sessionData\.session\) return;/);
});

test('console admin: aucune lecture admin ni journal avant la connexion autorisée', () => {
    const source = read('admin-script.js');
    const boot = source.slice(source.indexOf('// Chargement initial'));
    const beforeHook = boot.slice(0, boot.indexOf('window.adminOnAuthorized = function'));
    assert.doesNotMatch(beforeHook, /loadAdminRealData\(\)|loadAdminSection\('sec-users'\)|loadMikaControlRoom\(\)/);
    const hook = boot.slice(boot.indexOf('window.adminOnAuthorized = function'), boot.indexOf("if (window.AUTH_STATE === 'AUTHORIZED') window.adminOnAuthorized();"));
    assert.match(hook, /loadAdminRealData\(\)/);
    assert.match(hook, /loadMikaControlRoom\(\)/);
    assert.match(hook, /ADMIN_SESSION_START/);
    assert.equal((source.match(/recordAdminAuditLog\('ADMIN_SESSION_START'/g) || []).length, 1, 'un seul journal de début de session');
    assert.match(source, /state === 'AUTHORIZED'[\s\S]{0,400}window\.adminOnAuthorized\(\)/);
    assert.equal((source.match(/window\.adminAuxLoaded = false;/g) || []).length, 2, 'réarmé à la déconnexion');
});

test('admin-login: bouton Google, retour sur /admin, droits décidés par le serveur', () => {
    const html = read('admin-login.html');
    assert.match(html, /id="btnAdminGoogle"[^>]*onclick="handleAdminGoogleLogin\(\)"/);
    assert.match(html, /redirectTo: window\.location\.origin \+ '\/admin'/);
    assert.match(html, /provider: 'google'/);
    assert.doesNotMatch(html, /profiles\.role|from\('profiles'\)/);
    assert.match(html, /fetch\('\/v1\/admin\/me'/);
});

test('contrôle navigateur après connexion OWNER: états et statuts seulement, aucun appel émis', () => {
    const vm = require('vm');
    const source = read('scripts/browser-admin-after-login-check.js');
    const run = (state) => {
        const logs = [];
        const context = {
            window: Object.assign({ AUTH_STATE: 'AUTHORIZED', adminDataLoaded: true, adminAuxLoaded: true }, state.window || {}),
            location: { origin: 'https://x.vercel.app' },
            performance: { getEntriesByType: () => state.entries },
            document: { getElementById: () => ({ querySelectorAll: () => new Array(state.rows), textContent: state.text || 'jean@example.test' }) },
            console: { table: (rows) => logs.push(JSON.stringify(rows)), log: (m) => logs.push(String(m)) },
            String, Array
        };
        vm.createContext(context);
        vm.runInContext(source, context);
        return logs.join('\n');
    };
    const good = [
        { name: 'https://x.vercel.app/v1/admin/me', responseStatus: 200 },
        { name: 'https://x.vercel.app/v1/admin/ops?resource=users&secret=ABC', responseStatus: 200 }
    ];
    const ok = run({ entries: good, rows: 3 });
    assert.match(ok, /RÉSULTAT : connexion OWNER et chargement initial OK/);
    assert.doesNotMatch(ok, /secret=ABC|jean@example/);
    assert.match(run({ entries: [{ name: 'https://x.vercel.app/v1/admin/ops', responseStatus: 401 }], rows: 0 }), /RÉSULTAT : à examiner/);
    assert.match(run({ entries: good, rows: 2, window: { adminAuxLoaded: false } }), /Section Utilisateurs chargée/);
    assert.doesNotMatch(source, /fetch\(|XMLHttpRequest|localStorage|sessionStorage|access_token|Authorization|\.click\(/);
});

test('audit_logs: plus aucune écriture depuis le navigateur ; le début de session passe par le serveur', () => {
    const client = read('api-client.js');
    assert.doesNotMatch(client, /from\('audit_logs'\)/, 'le navigateur n\'écrit pas dans audit_logs (RLS sans politique d\'insertion)');
    const admin = read('admin-script.js');
    assert.match(admin, /fetchWithAdminAuth\('\/v1\/admin\/session\/start', \{ method: 'POST' \}\)/);
    assert.match(read('api/server.js'), /app\.post\('\/v1\/admin\/session\/start', require\('\.\/admin-session-audit'\)/);
    const handler = read('api/admin-session-audit.js');
    assert.match(handler, /from\('admin_audit_events'\)/);
    assert.doesNotMatch(handler, /from\('audit_logs'\)/);
});

test('POST /v1/admin/session/start: refus sans administrateur, une seule ligne par fenêtre, échec du journal non bloquant', async () => {
    const { createAdminSessionStartHandler, ACTION, WINDOW_MS } = require('../api/admin-session-audit');
    const inserted = [];
    let recent = [];
    let insertError = null;
    const supabaseAdmin = {
        from: (table) => {
            assert.equal(table, 'admin_audit_events');
            const query = {
                select: () => query, eq: () => query, gte: (col, since) => { query.since = since; return query; },
                limit: async () => ({ data: recent, error: null }),
                insert: async (row) => { inserted.push(row); return { error: insertError }; }
            };
            return query;
        }
    };
    const clock = 1_800_000_000_000;
    const make = (auth) => createAdminSessionStartHandler({ supabaseAdmin, verifyAdminPermission: async () => auth, now: () => clock });
    const call = async (handler) => {
        const out = {};
        const res = { status(code) { out.status = code; return res; }, json(body) { out.body = body; return out; } };
        await handler({ headers: { 'user-agent': 'UA-TEST' } }, res);
        return out;
    };
    const refused = await call(make({ authorized: false, status: 401, error: 'Authentification administrative requise.' }));
    assert.equal(refused.status, 401);
    assert.equal(inserted.length, 0);

    const admin = { authorized: true, userId: 'u1', role: 'OWNER' };
    const first = await call(make(admin));
    assert.deepEqual(first.body, { success: true, recorded: true });
    assert.equal(inserted.length, 1);
    assert.equal(inserted[0].action, ACTION);
    assert.equal(inserted[0].actor_id, 'u1');
    assert.equal(inserted[0].user_agent, 'UA-TEST');
    assert.doesNotMatch(JSON.stringify(inserted[0]), /token|Bearer|@/i);

    recent = [{ id: 'x' }];
    const again = await call(make(admin));
    assert.equal(again.body.recorded, false);
    assert.equal(again.body.reason, 'ALREADY_RECORDED');
    assert.equal(inserted.length, 1);
    assert.equal(WINDOW_MS, 600000);

    recent = [];
    insertError = new Error('boom');
    const failing = await call(make(admin));
    assert.equal(failing.body.success, true);
    assert.equal(failing.body.reason, 'AUDIT_UNAVAILABLE');
});

test('session/start: identité et rôle viennent de l\'authentification vérifiée, jamais du corps', async () => {
    const { createAdminSessionStartHandler } = require('../api/admin-session-audit');
    assert.doesNotMatch(read('api/admin-session-audit.js'), /req\.body|req\.query|req\.params/);
    const rows = [];
    const supabaseAdmin = { from: () => { const q = { select: () => q, eq: () => q, gte: () => q, limit: async () => ({ data: [], error: null }), insert: async (row) => { rows.push(row); return { error: null }; } }; return q; } };
    let seen = null;
    const handler = createAdminSessionStartHandler({
        supabaseAdmin,
        verifyAdminPermission: async (req) => { seen = req; return { authorized: true, userId: 'verified-user', role: 'OWNER' }; }
    });
    const res = { status() { return res; }, json: (b) => b };
    await handler({ headers: {}, body: { actor_id: 'forged', role: 'SUPER_ADMIN', actor_name: 'forged', action: 'FORGED', id: 'forged' }, query: { actor_id: 'forged' } }, res);
    assert.ok(seen);
    assert.equal(rows.length, 1);
    assert.equal(rows[0].actor_id, 'verified-user');
    assert.equal(rows[0].target_id, 'verified-user');
    assert.equal(rows[0].actor_name, 'OWNER');
    assert.equal(rows[0].metadata.role, 'OWNER');
    assert.equal(rows[0].action, 'ADMIN_SESSION_START');
    assert.notEqual(rows[0].id, 'forged');
    assert.match(rows[0].id, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    assert.ok(!JSON.stringify(rows[0]).includes('forged'));
});

test('session/start: appels simultanés, une seule ligne par administrateur et par fenêtre (clé primaire déterministe)', async () => {
    const { createAdminSessionStartHandler, deterministicId, WINDOW_MS } = require('../api/admin-session-audit');
    const store = new Map();
    // La lecture préalable ne voit rien : c'est le cas d'une course. Seule la clé primaire départage.
    const supabaseAdmin = {
        from: () => {
            const q = {
                select: () => q, eq: () => q, gte: () => q,
                limit: async () => { await new Promise((r) => setImmediate(r)); return { data: [], error: null }; },
                insert: async (row) => {
                    await new Promise((r) => setImmediate(r));
                    if (store.has(row.id)) return { error: { code: '23505', message: 'duplicate key value violates unique constraint' } };
                    store.set(row.id, row);
                    return { error: null };
                }
            };
            return q;
        }
    };
    let clock = 1_800_000_000_000;
    const make = (userId) => createAdminSessionStartHandler({ supabaseAdmin, verifyAdminPermission: async () => ({ authorized: true, userId, role: 'OWNER' }), now: () => clock });
    const call = async (handler) => { let out; await handler({ headers: {} }, { status() { return this; }, json: (b) => { out = b; return b; } }); return out; };
    const results = await Promise.all(Array.from({ length: 12 }, () => call(make('admin-1'))));
    assert.equal(results.filter((r) => r.recorded === true).length, 1, 'une seule ligne');
    assert.equal(results.filter((r) => r.reason === 'ALREADY_RECORDED').length, 11);
    assert.equal(store.size, 1);
    // Un autre administrateur n'est pas affecté.
    assert.equal((await call(make('admin-2'))).recorded, true);
    assert.equal(store.size, 2);
    // Fenêtre suivante : nouvelle ligne autorisée.
    clock += WINDOW_MS;
    assert.equal((await call(make('admin-1'))).recorded, true);
    assert.equal(store.size, 3);
    assert.notEqual(deterministicId('admin-1', 'ADMIN_SESSION_START', 1), deterministicId('admin-2', 'ADMIN_SESSION_START', 1));
    assert.equal(deterministicId('admin-1', 'ADMIN_SESSION_START', 1), deterministicId('admin-1', 'ADMIN_SESSION_START', 1));
});

test('événements du kill-switch et de création d\'agent : aucune écriture navigateur, aucun doublon', () => {
    const client = read('api-client.js');
    const start = client.indexOf('async logAuditAction(');
    const body = client.slice(start, client.indexOf('\n    },', start));
    assert.doesNotMatch(body, /supabase|fetch\(|\.from\(/, 'logAuditAction n\'écrit plus à distance');
    const server = read('api/server.js');
    assert.equal((server.match(/'AGENT_CREATED'/g) || []).length, 1, 'création d\'agent : une seule écriture, côté serveur');
    assert.doesNotMatch(read('admin-script.js'), /from\('audit_logs'\)|admin_audit_events/);
});

test('relevé SQL de l\'annonce [QA]: lecture seule, cible fixe, rien d\'affiché hors champs techniques', () => {
    const { spawnSync } = require('node:child_process');
    const file = path.join(root, 'scripts', 'qa-annonce-snapshot.sh');
    const text = fs.readFileSync(file, 'utf8');
    const code = text.replace(/^\s*#.*$/gm, '');
    assert.equal(spawnSync('sh', ['-n', file], { encoding: 'utf8' }).status, 0);
    assert.match(code, /new-production-psql\.sh/);
    assert.ok(code.indexOf('default_transaction_read_only = on') > 0 && code.indexOf('default_transaction_read_only = on') < code.indexOf('SELECT'), 'lecture seule posée en premier');
    assert.doesNotMatch(code, /\b(INSERT|UPDATE|DELETE|DROP|TRUNCATE|ALTER|CREATE|GRANT)\b/i, 'aucune écriture');
    assert.doesNotMatch(code, /\.(description|email)\b|r\.title,|r\.title\s+AS|auth\.users|gzispjfoywklpqatjyop|tdktfbtqceldlaeqjtow/, 'ni texte d\'annonce, ni e-mail, ni autre projet');
});

test('collecteur navigateur de l\'annonce [QA]: comptage seul, aucun blocage, chemins masqués', async () => {
    const vm = require('vm');
    const source = fs.readFileSync(path.join(root, 'scripts', 'browser-annonce-qa-collector.js'), 'utf8');
    const logs = [];
    const sent = [];
    let observerCallback = null;
    const window = {
        fetch: async (url, init) => { sent.push({ url, method: (init && init.method) || 'GET' }); return { status: 201 }; },
        addEventListener: () => {}
    };
    const context = {
        window, location: { origin: 'https://x.vercel.app' }, console: { log: (m) => logs.push(String(m)), table: (rows) => logs.push(JSON.stringify(rows)), error: () => {} },
        PerformanceObserver: class { constructor(cb) { observerCallback = cb; } observe() {} },
        String, Array, Map, Set, JSON, Promise
    };
    vm.createContext(context);
    vm.runInContext(source, context);
    await window.fetch('/v1/requests/11111111-2222-3333-4444-555555555555/location?secret=ABC', { method: 'PUT', headers: { Authorization: 'Bearer TOKEN-VALUE' }, body: '{"texte":"PRIVE"}' });
    observerCallback({ getEntries: () => [{ name: 'https://abcdefghijklmnopqrst.supabase.co/rest/v1/requests?select=*&secret=ABC', responseStatus: 201 }] });
    window.__qaAnnonceReport();
    const out = logs.join('\n');
    assert.match(out, /PUT \/v1\/requests\/<uuid>\/location -> 201/);
    assert.match(out, /SB\/rest\/v1\/requests -> 201/);
    assert.doesNotMatch(out, /secret=ABC|TOKEN-VALUE|PRIVE|11111111-2222/);
    assert.equal(sent.length, 1, 'l\'appel part tel quel, rien n\'est bloqué');
    assert.doesNotMatch(source, /localStorage|sessionStorage|sendBeacon|XMLHttpRequest|Authorization|\.body\b/);
});
