'use strict';

// Cluster PostgreSQL jetable démarré de façon synchrone, sur un port libre, dans un dossier temporaire à lui.
// Les tests qui l'utilisent ne dépendent ni d'un serveur déjà lancé, ni de celui d'un autre fichier de test.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { findPgBin } = require('./pg-bin');

function sleepSync(ms) { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); }

function freePortSync() {
    const probe = spawnSync(process.execPath, ['-e', "const s=require('net').createServer();s.listen(0,'127.0.0.1',()=>{console.log(s.address().port);s.close()})"], { encoding: 'utf8' });
    return Number(String(probe.stdout).trim());
}

let cached = null;

/** Renvoie ['-h', '127.0.0.1', '-p', port] ou null si PostgreSQL est absent. Un seul cluster par processus, arrêté à sa sortie. */
function startThrowawayPgSync() {
    if (cached) return cached;
    const bin = findPgBin();
    if (!bin) return null;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lyann-throwaway-'));
    const init = spawnSync(path.join(bin, 'initdb'), ['-D', path.join(dir, 'data'), '--auth=trust', '-E', 'UTF8'], { encoding: 'utf8' });
    if (init.status !== 0) throw new Error(`initdb : ${String(init.stderr).slice(0, 300)}`);
    const port = freePortSync();
    const server = spawn(path.join(bin, 'postgres'), ['-D', path.join(dir, 'data'), '-p', String(port), '-c', 'listen_addresses=127.0.0.1', '-c', `unix_socket_directories=${dir}`], { stdio: 'ignore' });
    server.unref(); // ne retient pas la boucle d'événements : le processus de test peut se terminer, le cluster est arrêté à la sortie
    for (let i = 0; i < 80; i += 1) {
        if (spawnSync(path.join(bin, 'pg_isready'), ['-h', '127.0.0.1', '-p', String(port)]).status === 0) break;
        sleepSync(250);
    }
    process.on('exit', () => {
        try { server.kill('SIGINT'); } catch (_) { /* déjà arrêté */ }
        try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* ignoré */ }
    });
    cached = { bin, conn: ['-h', '127.0.0.1', '-p', String(port)] };
    return cached;
}

module.exports = { startThrowawayPgSync };
