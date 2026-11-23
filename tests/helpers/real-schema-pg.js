'use strict';

// Base PostgreSQL 17 jetable chargée avec le schéma public réel de la nouvelle Production (production-schema-load.sql),
// sur des remplaçants minimaux de auth/storage/realtime. Locale, sans réseau, données synthétiques uniquement.
// Le cluster porte « lyann-realschema- » dans son chemin : les bancs de paiement qui cherchent « lyann-610w- » ne le prennent pas.

const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const { spawnSync, spawn } = require('child_process');

// Copie versionnée du schéma réel (chargement de la nouvelle Production, Staging + 107, sans donnée) : la CI n'a besoin d'aucun fichier hors dépôt.
const SCHEMA = process.env.LYANN_PROD_SCHEMA_LOAD || path.join(__dirname, '..', 'fixtures', 'new-production', 'production-schema-load.sql');
const BIN = require('./pg-bin').findPgBin();
const SKIP = !BIN ? 'PostgreSQL 17 absent' : !fs.existsSync(SCHEMA) ? 'schéma réel de la nouvelle Production absent' : false;

function freePort() {
    return new Promise((resolve, reject) => {
        const server = net.createServer();
        server.listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)); });
        server.on('error', reject);
    });
}

function psql(env, args, input) {
    return spawnSync(path.join(BIN, 'psql'), ['-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1', ...args], { env, encoding: 'utf8', input, maxBuffer: 64 * 1024 * 1024 });
}

const ROLE_PREFIX = {
    service: "SET request.jwt.claim.role = 'service_role'; SET ROLE service_role; ",
    anon: "SET request.jwt.claim.role = 'anon'; SET ROLE anon; "
};

/**
 * Arrête le serveur PostgreSQL de test puis supprime son répertoire. L'arrêt (SIGINT = arrêt rapide) est asynchrone : tant que le serveur
 * n'est pas sorti, il écrit encore dans le répertoire (point de contrôle final). Supprimer le répertoire avant sa sortie provoquait
 * « ENOTEMPTY » quand la machine était chargée (suite complète), alors que toutes les vérifications étaient passées.
 * Ici : on attend la sortie réelle du processus (SIGKILL de secours), puis on supprime avec quelques reprises.
 */
async function stopAndRemove(server, dir, { graceMs = 20000 } = {}) {
    if (server && server.exitCode === null && server.signalCode === null) {
        await new Promise((resolve) => {
            const timer = setTimeout(() => { try { server.kill('SIGKILL'); } catch (_) { /* déjà arrêté */ } }, graceMs);
            server.once('exit', () => { clearTimeout(timer); resolve(); });
            try { server.kill('SIGINT'); } catch (_) { clearTimeout(timer); resolve(); }
        });
    }
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 150 });
}

async function startRealSchemaDb(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lyann-realschema-'));
    const port = await freePort();
    const env = { ...process.env, PGHOST: '127.0.0.1', PGPORT: String(port), PGUSER: 'postgres' };
    const init = spawnSync(path.join(BIN, 'initdb'), ['-D', path.join(dir, 'data'), '-U', 'postgres', '--auth=trust', '-E', 'UTF8'], { encoding: 'utf8' });
    if (init.status !== 0) throw new Error(init.stderr);
    const server = spawn(path.join(BIN, 'postgres'), ['-D', path.join(dir, 'data'), '-p', String(port), '-c', 'listen_addresses=127.0.0.1', '-c', `unix_socket_directories=${dir}`], { stdio: 'ignore' });
    t.after(() => stopAndRemove(server, dir));
    for (let i = 0; i < 60; i += 1) {
        if (spawnSync(path.join(BIN, 'pg_isready'), ['-h', '127.0.0.1', '-p', String(port)]).status === 0) break;
        await new Promise((r) => setTimeout(r, 250));
    }
    const created = psql(env, ['-d', 'postgres', '-c', 'CREATE DATABASE lyn']);
    if (created.status !== 0) throw new Error(created.stderr);
    const stub = psql(env, ['-d', 'lyn', '-f', path.join(__dirname, 'supabase-local-stub.sql')]);
    if (stub.status !== 0) throw new Error(stub.stderr);
    const load = psql(env, ['-d', 'lyn', '-f', SCHEMA]);
    if (load.status !== 0) throw new Error((load.stderr || '').slice(0, 800));

    const prefixFor = (as) => (as && as.startsWith('user:')
        ? `SET request.jwt.claim.role = 'authenticated'; SET request.jwt.claim.sub = '${as.slice(5)}'; SET ROLE authenticated; `
        : ROLE_PREFIX[as] || '');
    // Une seule transaction par appel : un déclencheur différé qui échoue annule tout l'appel.
    const run = (text, as) => psql(env, ['-d', 'lyn', '-c', prefixFor(as) + text]);
    const value = (text, as) => {
        const r = run(text, as);
        if (r.status !== 0) throw new Error((r.stderr || '').slice(0, 600));
        return r.stdout.split('\n').filter(Boolean).pop() || '';
    };
    const applyFile = (file) => psql(env, ['-d', 'lyn', '-f', file]);
    return { run, value, applyFile };
}

module.exports = { startRealSchemaDb, stopAndRemove, SKIP, SCHEMA };
