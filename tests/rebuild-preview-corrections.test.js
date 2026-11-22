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
