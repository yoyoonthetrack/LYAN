'use strict';

/*
 * Pile QA LOCALE de LYANN : le vrai schéma public, un vrai PostgREST, un Auth de remplacement, le vrai api/server.js.
 *
 *   PostgreSQL 17 jetable (127.0.0.1, schéma réel de la nouvelle Production, crochet d'inscription OWNER/QA réel, migration 108)
 *     └─ PostgREST 16 (vrai, binaire officiel)  ← /rest/v1/*
 *   « shim » HTTP (un seul port, comme un projet Supabase) : /rest/v1 → PostgREST, /auth/v1 → Auth de remplacement
 *     └─ api/server.js (vrai) lancé avec une liste blanche d'environnement : jamais de variable héritée du poste
 *
 * Le shim d'Auth n'est PAS GoTrue : il couvre ce que LYANN utilise (mot de passe, inscription, jeton, utilisateur, administration,
 * rafraîchissement) et appelle le VRAI crochet public.hook_before_user_created_owner_only avec l'événement de GoTrue.
 * OAuth (Google/Apple), e-mails de confirmation et Storage ne sont pas couverts : ils restent à valider sur l'hébergé.
 *
 * Isolation : tout est sur 127.0.0.1. Aucune référence hébergée, aucune clé Stripe Live n'est admise (refus à l'amorçage).
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const http = require('http');
const crypto = require('crypto');
const { spawn, spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..', '..');
const { findPgBin } = require(path.join(ROOT, 'tests', 'helpers', 'pg-bin'));
const SCHEMA = path.join(ROOT, 'tests', 'fixtures', 'new-production', 'production-schema-load.sql');
const STUB = path.join(ROOT, 'tests', 'helpers', 'supabase-local-stub.sql');
const BOOTSTRAP = path.join(ROOT, 'scripts', 'qa', 'sql', 'local-stack-bootstrap.sql');
const SQL_DIR = path.join(ROOT, 'scripts', 'sql');
const POSTGREST = process.env.LYANN_POSTGREST_BIN || path.join(os.homedir(), '.lyann-qa', 'bin', 'postgrest');

// Références et clés qu'un poste QA local ne doit JAMAIS recevoir (anciennes Productions, Staging, nouvelle Production, Stripe Live).
const FORBIDDEN = /gzispjfoywklpqatjyop|tdktfbtqceldlaeqjtow|bmbmdnytctdxktwjmmqn|\b(sk|pk|rk)_live_|STRIPE_LIVE_ENABLED=true/i;
const OWNER_EMAIL = 'owner.local@gmail.com';

function assertLocalOnly(env) {
    for (const [key, value] of Object.entries(env || {})) {
        if (FORBIDDEN.test(`${key}=${value}`) || FORBIDDEN.test(String(value))) {
            throw new Error(`pile QA locale refusée : la variable ${key} vise un environnement hébergé ou une clé Live`);
        }
    }
}

function freePort() {
    return new Promise((resolve, reject) => {
        const server = net.createServer();
        server.listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)); });
        server.on('error', reject);
    });
}

const b64 = (value) => Buffer.from(value).toString('base64url');
function signJwt(payload, secret) {
    const head = b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
    const body = b64(JSON.stringify(payload));
    return `${head}.${body}.${crypto.createHmac('sha256', secret).update(`${head}.${body}`).digest('base64url')}`;
}
function verifyJwt(token, secret) {
    const parts = String(token || '').split('.');
    if (parts.length !== 3) return null;
    const expected = crypto.createHmac('sha256', secret).update(`${parts[0]}.${parts[1]}`).digest();
    const given = Buffer.from(parts[2], 'base64url');
    if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
    try {
        const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
        if (claims.exp && claims.exp < Math.floor(Date.now() / 1000)) return null;
        return claims;
    } catch (_) { return null; }
}

function hashPassword(password) {
    const salt = crypto.randomBytes(12).toString('hex');
    return `scrypt$${salt}$${crypto.scryptSync(String(password), salt, 32).toString('hex')}`;
}
function checkPassword(password, stored) {
    const [kind, salt, hash] = String(stored || '').split('$');
    if (kind !== 'scrypt' || !salt || !hash) return false;
    const given = crypto.scryptSync(String(password), salt, 32);
    const want = Buffer.from(hash, 'hex');
    return given.length === want.length && crypto.timingSafeEqual(given, want);
}

function libpqDir(pgBin) {
    const prefix = path.resolve(pgBin, '..', '..', '..');
    const candidates = [path.resolve(pgBin, '..', 'lib'), path.resolve(pgBin, '..', 'lib', 'postgresql'), path.join(prefix, 'lib', 'postgresql@17'), path.join(prefix, 'lib')];
    return candidates.find((dir) => fs.existsSync(path.join(dir, 'libpq.5.dylib')) || fs.existsSync(path.join(dir, 'libpq.so.5'))) || candidates[0];
}

async function startLocalStack(options = {}) {
    const { withServer = false, serverEnv = {}, autoconfirm = true, log = () => {}, installQaWindow = true } = options;
    assertLocalOnly(serverEnv);
    const pgBin = findPgBin();
    if (!pgBin) throw new Error('PostgreSQL 17 introuvable (LYANN_PG_BIN)');
    if (!fs.existsSync(POSTGREST)) throw new Error('PostgREST introuvable : voir docs/QA_LOCAL_STACK.md (LYANN_POSTGREST_BIN)');

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lyann-qastack-'));
    const procs = [];
    const dbPort = await freePort();
    const env = { ...process.env, PGHOST: '127.0.0.1', PGPORT: String(dbPort), PGUSER: 'postgres' };
    const bin = (name) => path.join(pgBin, name);

    const init = spawnSync(bin('initdb'), ['-D', path.join(dir, 'data'), '-U', 'postgres', '--auth=trust', '-E', 'UTF8'], { encoding: 'utf8' });
    if (init.status !== 0) throw new Error(init.stderr);
    const pg = spawn(bin('postgres'), ['-D', path.join(dir, 'data'), '-p', String(dbPort), '-c', 'listen_addresses=127.0.0.1', '-c', `unix_socket_directories=${dir}`, '-c', 'max_connections=60'], { stdio: 'ignore' });
    procs.push(pg);
    for (let i = 0; i < 80; i += 1) {
        if (spawnSync(bin('pg_isready'), ['-h', '127.0.0.1', '-p', String(dbPort)]).status === 0) break;
        await new Promise((r) => setTimeout(r, 250));
    }

    const psqlRaw = (args, input) => spawnSync(bin('psql'), ['-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1', ...args], { env, encoding: 'utf8', input, maxBuffer: 64 * 1024 * 1024 });
    const applyFile = (file, database = 'lyn') => psqlRaw(['-d', database, '-f', file]);
    const must = (r, what) => { if (r.status !== 0) throw new Error(`${what} : ${(r.stderr || '').slice(0, 600)}`); return r; };
    must(psqlRaw(['-d', 'postgres', '-c', 'CREATE DATABASE lyn']), 'création de la base');
    must(applyFile(STUB), 'remplaçants Supabase');
    must(applyFile(SCHEMA), 'schéma réel');
    must(applyFile(BOOTSTRAP), 'amorçage de la pile');

    // Crochet d'inscription réel (OWNER seul) puis fenêtre QA, comme sur l'hébergé après autorisation.
    const gate = path.join(dir, 'gate.sql');
    fs.writeFileSync(gate, `SET lyann.allow_signup_gate = 'on';\nSET lyann.owner_email = '${OWNER_EMAIL}';\n${fs.readFileSync(path.join(SQL_DIR, 'production-owner-signup-gate.sql'), 'utf8')}`);
    must(applyFile(gate), 'crochet OWNER-only');
    if (installQaWindow) must(applyFile(path.join(SQL_DIR, 'production-qa-signup-allowlist.sql')), 'fenêtre QA');
    // 108 : appliquée ICI seulement (base jetable). Sur l'hébergé elle exige une autorisation distincte.
    must(applyFile(path.join(ROOT, '108_request_admin_withdrawal.sql')), 'migration 108 (locale)');
    // 109 : le message de chat « paiement sécurisé » ne produit plus de NEW_MESSAGE (base jetable uniquement).
    must(applyFile(path.join(ROOT, '109_payment_secured_notice_skip.sql')), 'migration 109 (locale)');
    // 110 : versionnement tarifaire, appliqué ICI seulement (base jetable). Inerte tant que la version active reste v1_3_3.
    must(applyFile(path.join(ROOT, '110_fee_policy_versioning.sql')), 'migration 110 (locale)');
    // 111 : bucket privé dispute-evidence, appliqué ICI seulement. Jamais sur l'hébergé sans autorisation.
    must(applyFile(path.join(ROOT, '111_dispute_evidence_bucket.sql')), 'migration 111 (locale)');
    // 111 : marque serveur stripe_funds des encaissements Stripe Test, appliquée ICI seulement. Sans elle, le serveur refuse
    // chaque paiement de test (503 STRIPE_TEST_MARK_FAILED) et aucun parcours financier local ne peut aboutir.
    must(applyFile(path.join(ROOT, '111_stripe_funds_mark.sql')), 'migration 111 stripe_funds (locale)');

    const query = (sql, vars = {}, as) => {
        const args = ['-d', 'lyn'];
        Object.entries(vars).forEach(([k, v]) => args.push('-v', `${k}=${typeof v === 'string' ? v : JSON.stringify(v)}`));
        const prefix = as ? `SET ROLE ${as};\n` : '';
        const r = psqlRaw(args, prefix + sql);
        if (r.status !== 0) throw new Error((r.stderr || '').slice(0, 800));
        return r.stdout.trim();
    };
    const value = (sql, vars, as) => query(sql, vars, as).split('\n').filter(Boolean).pop() || '';
    const rows = (sql, vars, as) => {
        const out = query(`WITH t AS (${sql}) SELECT coalesce(jsonb_agg(t), '[]'::jsonb) FROM t`, vars, as);
        return JSON.parse(out.split('\n').filter(Boolean).pop() || '[]');
    };

    // ----- PostgREST -----
    const jwtSecret = crypto.randomBytes(32).toString('hex');
    const restPort = await freePort();
    const iat = Math.floor(Date.now() / 1000);
    const forever = iat + 10 * 365 * 86400;
    const anonKey = signJwt({ role: 'anon', iss: 'lyann-local', iat, exp: forever }, jwtSecret);
    const serviceKey = signJwt({ role: 'service_role', iss: 'lyann-local', iat, exp: forever }, jwtSecret);
    const rest = spawn(POSTGREST, [], {
        stdio: ['ignore', 'ignore', 'pipe'],
        env: {
            PATH: process.env.PATH,
            DYLD_FALLBACK_LIBRARY_PATH: libpqDir(pgBin),
            PGRST_DB_URI: `postgres://authenticator@127.0.0.1:${dbPort}/lyn`,
            PGRST_DB_SCHEMAS: 'public',
            PGRST_DB_ANON_ROLE: 'anon',
            PGRST_JWT_SECRET: jwtSecret,
            PGRST_SERVER_HOST: '127.0.0.1',
            PGRST_SERVER_PORT: String(restPort),
            PGRST_DB_POOL: '10',
            PGRST_DB_MAX_ROWS: '5000',
            PGRST_LOG_LEVEL: 'warn'
        }
    });
    procs.push(rest);
    let restErr = '';
    rest.stderr.on('data', (d) => { restErr += d; });
    await waitFor(`http://127.0.0.1:${restPort}/`, { headers: { apikey: anonKey, authorization: `Bearer ${anonKey}` } }, () => restErr);

    // ----- Auth de remplacement + proxy REST -----
    const refreshStore = new Map();
    const publicUser = (row) => ({
        id: row.id, aud: 'authenticated', role: 'authenticated', email: row.email, phone: '',
        email_confirmed_at: row.email_confirmed_at, confirmed_at: row.email_confirmed_at,
        last_sign_in_at: row.last_sign_in_at, app_metadata: row.raw_app_meta_data || {}, user_metadata: row.raw_user_meta_data || {},
        identities: [], created_at: row.created_at, updated_at: row.updated_at, is_anonymous: false
    });
    const userByEmail = (email) => rows("SELECT * FROM auth.users WHERE lower(email) = lower(:'e') AND deleted_at IS NULL", { e: String(email || '') })[0];
    const userById = (id) => rows("SELECT * FROM auth.users WHERE id::text = :'i' AND deleted_at IS NULL", { i: String(id || '') })[0];

    function hookVerdict(email, provider, metadata) {
        const event = {
            metadata: { uuid: crypto.randomUUID(), time: new Date().toISOString(), name: 'before-user-created', ip_address: '127.0.0.1' },
            user: { aud: 'authenticated', role: '', email, phone: '', app_metadata: { provider, providers: [provider] }, user_metadata: metadata || {}, identities: [], is_anonymous: false }
        };
        return JSON.parse(value("SET ROLE supabase_auth_admin;\nSELECT public.hook_before_user_created_owner_only(:'ev'::jsonb)::text;", { ev: event }));
    }

    function createUser({ email, password, confirm = autoconfirm, userMetadata = {}, appMetadata = {}, provider = 'email' }) {
        const verdict = hookVerdict(email, provider, userMetadata);
        if (verdict && verdict.error) {
            const err = new Error(verdict.error.message || 'Les inscriptions ne sont pas ouvertes.');
            err.status = verdict.error.http_code || 403;
            throw err;
        }
        if (userByEmail(email)) { const err = new Error('User already registered'); err.status = 422; throw err; }
        const row = rows(`INSERT INTO auth.users (instance_id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, last_sign_in_at)
            VALUES ('00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', lower(btrim(:'e')), :'p', CASE WHEN :'c' = 'true' THEN now() END, (:'am')::jsonb, (:'um')::jsonb, NULL)
            RETURNING *`, { e: email, p: password ? hashPassword(password) : '', c: String(Boolean(confirm)), am: { provider, providers: [provider], ...appMetadata }, um: userMetadata })[0];
        // Comme GoTrue : une identité par fournisseur (Google : aucun mot de passe, identité « google »).
        query("INSERT INTO auth.identities (user_id, provider, identity_data) VALUES (:'i'::uuid, :'pr', jsonb_build_object('email', lower(btrim(:'e'))))", { i: row.id, pr: provider, e: email });
        return row;
    }

    function mintSession(row, method = 'password') {
        const now = Math.floor(Date.now() / 1000);
        const user = publicUser(row);
        const access = signJwt({
            aud: 'authenticated', exp: now + 3600, iat: now, iss: `http://127.0.0.1/auth/v1`, sub: row.id, email: row.email, phone: '',
            app_metadata: user.app_metadata, user_metadata: user.user_metadata, role: 'authenticated', aal: 'aal1',
            amr: [{ method, timestamp: now }], session_id: crypto.randomUUID()
        }, jwtSecret);
        const refresh = crypto.randomBytes(9).toString('base64url');
        refreshStore.set(refresh, row.id);
        return { access_token: access, token_type: 'bearer', expires_in: 3600, expires_at: now + 3600, refresh_token: refresh, user };
    }

    function signIn(email, password) {
        const row = userByEmail(email);
        if (!row || !checkPassword(password, row.encrypted_password)) return null;
        if (!row.email_confirmed_at) return { unconfirmed: true };
        query("UPDATE auth.users SET last_sign_in_at = now() WHERE id::text = :'i'", { i: row.id });
        return mintSession(userById(row.id));
    }

    const CORS = {
        'access-control-allow-origin': '*',
        'access-control-allow-headers': 'authorization, apikey, content-type, x-client-info, x-supabase-api-version, prefer, accept-profile, content-profile, range, x-upsert',
        'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
        'access-control-expose-headers': 'content-range, content-type'
    };
    const send = (res, status, body) => {
        const text = body === undefined ? '' : JSON.stringify(body);
        res.writeHead(status, { ...CORS, 'content-type': 'application/json' });
        res.end(text);
    };
    const readBody = (req) => new Promise((resolve) => {
        const chunks = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
            const raw = Buffer.concat(chunks).toString('utf8');
            const ct = String(req.headers['content-type'] || '');
            try {
                resolve(ct.includes('json') ? JSON.parse(raw || '{}') : Object.fromEntries(new URLSearchParams(raw)));
            } catch (_) { resolve({}); }
        });
    });
    const bearerClaims = (req) => verifyJwt(String(req.headers.authorization || '').replace(/^Bearer\s+/i, ''), jwtSecret);

    async function handleAuth(req, res, url) {
        const route = url.pathname.replace(/^\/auth\/v1/, '');
        if (route === '/settings' && req.method === 'GET') {
            return send(res, 200, { external: { email: true, google: true, apple: false }, disable_signup: false, mailer_autoconfirm: Boolean(autoconfirm) });
        }
        if (route === '/token' && req.method === 'POST') {
            const grant = url.searchParams.get('grant_type');
            const body = await readBody(req);
            if (grant === 'password') {
                const session = signIn(body.email, body.password);
                if (!session) return send(res, 400, { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
                if (session.unconfirmed) return send(res, 400, { code: 400, error_code: 'email_not_confirmed', msg: 'Email not confirmed' });
                return send(res, 200, session);
            }
            if (grant === 'refresh_token') {
                const id = refreshStore.get(body.refresh_token);
                const row = id && userById(id);
                if (!row) return send(res, 400, { code: 400, error_code: 'refresh_token_not_found', msg: 'Invalid Refresh Token: Refresh Token Not Found' });
                refreshStore.delete(body.refresh_token);
                return send(res, 200, mintSession(row, 'token_refresh'));
            }
            return send(res, 400, { code: 400, error_code: 'validation_failed', msg: 'unsupported grant_type' });
        }
        if (route === '/signup' && req.method === 'POST') {
            const body = await readBody(req);
            if (!body.email || String(body.password || '').length < 8) return send(res, 422, { code: 422, error_code: 'weak_password', msg: 'Password should be at least 8 characters.' });
            try {
                const row = createUser({ email: body.email, password: body.password, userMetadata: body.data || {} });
                return send(res, 200, row.email_confirmed_at ? mintSession(row, 'signup') : publicUser(row));
            } catch (error) {
                return send(res, error.status || 500, { code: error.status || 500, error_code: error.status === 403 ? 'unexpected_failure' : 'user_already_exists', msg: error.message });
            }
        }
        if (route === '/user' && req.method === 'GET') {
            const claims = bearerClaims(req);
            const row = claims && claims.sub && claims.role === 'authenticated' && userById(claims.sub);
            if (!row) return send(res, 401, { code: 401, error_code: 'bad_jwt', msg: 'invalid JWT' });
            return send(res, 200, publicUser(row));
        }
        if (route === '/logout' && req.method === 'POST') { res.writeHead(204, CORS); return res.end(); }
        if (route === '/recover' || route === '/otp' || route === '/resend') return send(res, 200, {});
        if (route.startsWith('/admin/')) {
            const claims = bearerClaims(req);
            if (!claims || claims.role !== 'service_role') return send(res, 403, { code: 403, error_code: 'not_admin', msg: 'User not allowed' });
            if (route === '/admin/users' && req.method === 'GET') {
                return send(res, 200, { users: rows('SELECT * FROM auth.users WHERE deleted_at IS NULL ORDER BY created_at').map(publicUser) });
            }
            if (route === '/admin/users' && req.method === 'POST') {
                const body = await readBody(req);
                try {
                    const row = createUser({ email: body.email, password: body.password || crypto.randomBytes(12).toString('hex'), confirm: body.email_confirm !== false, userMetadata: body.user_metadata || {}, appMetadata: body.app_metadata || {} });
                    return send(res, 200, publicUser(row));
                } catch (error) {
                    return send(res, error.status || 500, { code: error.status || 500, error_code: 'unexpected_failure', msg: error.message });
                }
            }
            const match = route.match(/^\/admin\/users\/([0-9a-f-]{36})(\/logout)?$/);
            if (match && req.method === 'GET' && !match[2]) {
                const row = userById(match[1]);
                return row ? send(res, 200, publicUser(row)) : send(res, 404, { code: 404, error_code: 'user_not_found', msg: 'User not found' });
            }
            if (match && req.method === 'DELETE') {
                try { query("DELETE FROM auth.users WHERE id::text = :'i'", { i: match[1] }); } catch (error) { return send(res, 409, { code: 409, msg: error.message }); }
                return send(res, 200, {});
            }
            if (match && (req.method === 'PUT' || match[2])) return send(res, 200, match[2] ? {} : publicUser(userById(match[1]) || {}));
        }
        return send(res, 404, { code: 404, error_code: 'not_found', msg: `route auth non couverte par la pile locale : ${req.method} ${route}` });
    }

    function proxyRest(req, res, url) {
        const upstream = http.request({
            host: '127.0.0.1', port: restPort, method: req.method, path: url.pathname.replace(/^\/rest\/v1/, '') + url.search,
            headers: { ...req.headers, host: `127.0.0.1:${restPort}` }
        }, (r) => { res.writeHead(r.statusCode, { ...r.headers, ...CORS }); r.pipe(res); });
        upstream.on('error', (e) => send(res, 502, { message: e.message }));
        req.pipe(upstream);
    }

    const shim = http.createServer(async (req, res) => {
        const url = new URL(req.url, 'http://127.0.0.1');
        if (req.method === 'OPTIONS') { res.writeHead(204, CORS); return res.end(); }
        try {
            if (url.pathname.startsWith('/rest/v1')) return proxyRest(req, res, url);
            if (url.pathname.startsWith('/auth/v1')) return await handleAuth(req, res, url);
            return send(res, 404, { message: 'non couvert par la pile locale (Storage, Realtime et OAuth restent à valider sur l\'hébergé)' });
        } catch (error) {
            return send(res, 500, { message: String(error.message || error).slice(0, 300) });
        }
    });
    // Le calcul synchrone des 400 000 tarifs peut dépasser les 5 s de
    // keep-alive par défaut. Ne pas rejouer le POST non idempotent qui suit.
    shim.keepAliveTimeout = 60000;
    const shimPort = await freePort();
    await new Promise((resolve) => shim.listen(shimPort, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${shimPort}`;

    // ----- api/server.js (vrai), environnement en liste blanche -----
    let api = null;
    let apiPort = null;
    let apiLog = '';
    const stack = {
        dir, url, anonKey, serviceKey, jwtSecret, ownerEmail: OWNER_EMAIL, dbPort,
        db: { query, value, rows, applyFile: (f) => applyFile(f), applyFileWith: (f, vars = {}, singleTransaction = true) => psqlRaw(['-d', 'lyn', ...(singleTransaction ? ['-1'] : []), ...Object.entries(vars).flatMap(([k, v]) => ['-v', `${k}=${v}`]), '-f', f]), run: (sql) => psqlRaw(['-d', 'lyn'], sql) },
        createUser, signIn, hookVerdict,
        // Session pour un compte sans mot de passe (Google) : l'OAuth lui-même n'est pas simulé.
        sessionFor: (userId) => mintSession(userById(userId), 'oauth'), signJwt: (p) => signJwt(p, jwtSecret),
        get apiUrl() { return apiPort ? `http://127.0.0.1:${apiPort}` : null; },
        get apiLog() { return apiLog; },
        reloadSchema() { query("NOTIFY pgrst, 'reload schema'"); },
        async startApi(extraEnv = {}) {
            assertLocalOnly(extraEnv);
            if (api) throw new Error('API déjà lancée');
            apiPort = Number(extraEnv.PORT) || await freePort();
            const empty = path.join(dir, 'empty.env');
            fs.writeFileSync(empty, '');
            api = spawn(process.execPath, [path.join(ROOT, 'api', 'server.js')], {
                cwd: ROOT,
                stdio: ['ignore', 'pipe', 'pipe'],
                env: {
                    PATH: process.env.PATH, HOME: process.env.HOME, TMPDIR: process.env.TMPDIR,
                    NODE_ENV: 'development', PORT: String(apiPort), LYANN_API_BIND: '127.0.0.1', LYANN_DOTENV_PATH: empty,
                    SUPABASE_URL: url, SUPABASE_ANON_KEY: anonKey, SUPABASE_SERVICE_ROLE_KEY: serviceKey,
                    ...serverEnv, ...extraEnv
                }
            });
            procs.push(api);
            api.stdout.on('data', (d) => { apiLog = (apiLog + d).slice(-20000); });
            api.stderr.on('data', (d) => { apiLog = (apiLog + d).slice(-20000); });
            await waitFor(`http://127.0.0.1:${apiPort}/v1/runtime/identity`, {}, () => apiLog);
            return stack.apiUrl;
        },
        async stopApi() {
            if (!api) return;
            api.kill('SIGTERM');
            await new Promise((r) => api.once('exit', r));
            procs.splice(procs.indexOf(api), 1);
            api = null; apiPort = null;
        },
        async stop() {
            await new Promise((r) => shim.close(r));
            if (typeof shim.closeAllConnections === 'function') shim.closeAllConnections();
            for (const p of procs.slice().reverse()) {
                if (p === pg) continue;
                try { p.kill('SIGTERM'); } catch (_) { /* déjà arrêté */ }
            }
            await new Promise((resolve) => {
                if (pg.exitCode !== null) return resolve();
                const timer = setTimeout(() => { try { pg.kill('SIGKILL'); } catch (_) { /* arrêté */ } }, 20000);
                pg.once('exit', () => { clearTimeout(timer); resolve(); });
                try { pg.kill('SIGINT'); } catch (_) { clearTimeout(timer); resolve(); }
            });
            fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 });
        }
    };
    if (withServer) await stack.startApi();
    log(`pile locale prête : ${url}`);
    return stack;
}

async function waitFor(url, init, diag) {
    for (let i = 0; i < 120; i += 1) {
        try {
            const r = await fetch(url, init);
            if (r.status < 500) return;
        } catch (_) { /* pas encore prêt */ }
        await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error(`service non prêt : ${url}\n${String(diag ? diag() : '').slice(-800)}`);
}

module.exports = { startLocalStack, assertLocalOnly, signJwt, verifyJwt, OWNER_EMAIL };
