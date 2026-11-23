'use strict';
// Arrêt du serveur PostgreSQL de test : le répertoire n'est supprimé qu'une fois le serveur réellement sorti.
// Sans cela, la suite complète (machine chargée) échouait sur « ENOTEMPTY » alors que toutes les vérifications financières étaient passées.
// Test sans PostgreSQL : un faux serveur continue d'écrire dans son répertoire pendant son arrêt, comme le point de contrôle final.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { test } = require('node:test');
const { stopAndRemove } = require('./helpers/real-schema-pg');

const slowServer = (dir, keepWritingMs) => spawn(process.execPath, ['-e', `
    const fs = require('fs'); const path = require('path');
    const dir = ${JSON.stringify(dir)};
    process.on('SIGINT', () => {
        const end = Date.now() + ${keepWritingMs};
        let n = 0;
        const timer = setInterval(() => {
            for (let j = 0; j < 30; j += 1) { try { fs.writeFileSync(path.join(dir, 'late-' + (n++) + '.wal'), 'x'); } catch (_) {} }
            if (Date.now() > end) { clearInterval(timer); process.exit(0); }
        }, 1);
    });
    setInterval(() => {}, 1000);
    console.log('ready');
`], { stdio: ['ignore', 'pipe', 'ignore'] });

const ready = (child) => new Promise((resolve) => child.stdout.once('data', resolve));

test('le répertoire est supprimé même si le serveur écrit encore pendant son arrêt (l\'ancien motif « arrêt puis suppression immédiate » échouait en ENOTEMPTY)', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lyann-teardown-'));
    for (let k = 0; k < 1500; k += 1) fs.writeFileSync(path.join(dir, `base-${k}`), 'x');
    const server = slowServer(dir, 300);
    await ready(server);
    await stopAndRemove(server, dir);
    assert.equal(fs.existsSync(dir), false, 'répertoire supprimé');
    assert.ok(server.exitCode !== null || server.signalCode !== null, 'serveur sorti avant la suppression');
});

test('un serveur qui ignore l\'arrêt rapide est arrêté de force après le délai de grâce', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lyann-teardown-'));
    const server = spawn(process.execPath, ['-e', "process.on('SIGINT', () => {}); console.log('ready'); setInterval(() => {}, 1000);"], { stdio: ['ignore', 'pipe', 'ignore'] });
    await ready(server);
    await stopAndRemove(server, dir, { graceMs: 300 });
    assert.equal(fs.existsSync(dir), false);
    assert.ok(server.exitCode !== null || server.signalCode !== null, 'processus arrêté');
});

test('un serveur déjà arrêté ne bloque pas le nettoyage', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lyann-teardown-'));
    const server = spawn(process.execPath, ['-e', '0'], { stdio: 'ignore' });
    await new Promise((resolve) => server.once('exit', resolve));
    await stopAndRemove(server, dir);
    assert.equal(fs.existsSync(dir), false);
});

test('les assertions de sécurité financière du banc ne changent pas (le nombre de vérifications est inchangé)', () => {
    const source = fs.readFileSync(path.join(__dirname, 'finance-real-schema-sql.test.js'), 'utf8');
    const count = (source.match(/await t\.test\(/g) || []).length;
    assert.equal(count, 11, 'onze vérifications financières dans le banc');
    assert.match(source, /startRealSchemaDb\(t\)/);
});
