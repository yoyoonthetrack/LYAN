'use strict';

// Exécute chaque tests/*.test.js dans son propre processus, avec un délai maximal par fichier, quelques fichiers en parallèle.
// Un test qui reste bloqué (navigateur, base locale) ne fige plus toute la suite : il est tué et signalé.
//
// Usage : node scripts/run-unit-tests.js [--only=<regex>] [--jobs=4] [--timeout=120000] [--out=<dossier de journaux>]
// Variables d'environnement utiles : NODE_PATH, PLAYWRIGHT_BROWSERS_PATH, LYANN_PG_BIN, LYANN_PROD_SCHEMA_LOAD.
// Code de sortie : 0 si tout passe, 1 sinon. Les tests dont une dépendance locale manque s'ignorent eux-mêmes avec un motif écrit.

const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const arg = (name, fallback) => {
    const hit = process.argv.find((a) => a.startsWith(`--${name}=`));
    return hit ? hit.slice(name.length + 3) : fallback;
};
const root = path.join(__dirname, '..');
const only = arg('only', '') ? new RegExp(arg('only', '')) : null;
const jobs = Math.max(1, Number(arg('jobs', '4')));
const timeoutMs = Number(arg('timeout', '120000'));
const out = arg('out', fs.mkdtempSync(path.join(os.tmpdir(), 'lyann-unit-')));
const files = fs.readdirSync(path.join(root, 'tests')).filter((f) => f.endsWith('.test.js') && (!only || only.test(f))).sort();
const results = [];
let next = 0;

function runOne(file) {
    return new Promise((resolve) => {
        const started = Date.now();
        const child = spawn(process.execPath, ['--test', `--test-timeout=${Math.floor(timeoutMs / 2)}`, path.join('tests', file)], { cwd: root, env: process.env });
        let buffer = '';
        let timedOut = false;
        child.stdout.on('data', (d) => { buffer += d; });
        child.stderr.on('data', (d) => { buffer += d; });
        const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, timeoutMs);
        child.on('close', (code) => {
            clearTimeout(timer);
            const pick = (re) => { const m = buffer.match(re); return m ? Number(m[1]) : 0; };
            const failedNames = [...buffer.matchAll(/^\s*✖ (.+?) \(\d/gm)].map((m) => m[1]).filter((v, i, a) => a.indexOf(v) === i).slice(0, 12);
            results.push({ file, code: timedOut ? 'TIMEOUT' : code, pass: pick(/ℹ pass (\d+)/), fail: pick(/ℹ fail (\d+)/), skipped: pick(/ℹ skipped (\d+)/), ms: Date.now() - started, failedNames });
            fs.writeFileSync(path.join(out, `${file}.log`), buffer);
            resolve();
        });
    });
}

async function worker() {
    while (next < files.length) await runOne(files[next++]);
}

(async () => {
    fs.mkdirSync(out, { recursive: true });
    await Promise.all(Array.from({ length: jobs }, worker));
    results.sort((a, b) => a.file.localeCompare(b.file));
    fs.writeFileSync(path.join(out, 'summary.json'), JSON.stringify(results, null, 1));
    const bad = results.filter((r) => r.code !== 0);
    const sum = (key) => results.reduce((s, r) => s + r[key], 0);
    console.log(`fichiers=${results.length} OK=${results.length - bad.length} KO=${bad.length} tests_pass=${sum('pass')} tests_fail=${sum('fail')} ignorés=${sum('skipped')} journaux=${out}`);
    for (const r of bad) console.log(`KO ${r.file} code=${r.code} fail=${r.fail} ${r.failedNames.join(' | ').slice(0, 220)}`);
    process.exit(bad.length ? 1 : 0);
})();
