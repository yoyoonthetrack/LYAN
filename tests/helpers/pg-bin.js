'use strict';

// Localise les binaires PostgreSQL 17 sans chemin propre à une machine. Ordre : LYANN_PG_BIN, puis installations courantes
// (Homebrew arm64/x86, paquets Debian/Ubuntu), puis le PATH. Renvoie null si aucun jeu complet n'est trouvé : les tests concernés s'ignorent.

const fs = require('fs');
const os = require('os');
const path = require('path');

const NEEDED = ['postgres', 'psql', 'initdb', 'pg_isready', 'createdb'];

function candidates() {
    const list = [process.env.LYANN_PG_BIN, process.env.LYANN_610W_PG_BIN];
    // Préfixes Homebrew usuels, dont un préfixe personnel (~/hb, ~/homebrew) ou celui de HOMEBREW_PREFIX.
    const prefixes = [process.env.HOMEBREW_PREFIX, '/opt/homebrew', '/usr/local', path.join(os.homedir(), 'hb'), path.join(os.homedir(), 'homebrew'), path.join(os.homedir(), '.linuxbrew')].filter(Boolean);
    for (const prefix of prefixes) {
        list.push(path.join(prefix, 'opt', 'postgresql@17', 'bin'), path.join(prefix, 'bin'));
        try {
            const cellar = path.join(prefix, 'Cellar', 'postgresql@17');
            for (const v of fs.readdirSync(cellar).sort().reverse()) list.push(path.join(cellar, v, 'bin'));
        } catch (_) { /* absent */ }
    }
    list.push('/usr/lib/postgresql/17/bin', '/usr/lib/postgresql/16/bin');
    for (const dir of String(process.env.PATH || '').split(path.delimiter)) list.push(dir);
    return list.filter(Boolean);
}

function findPgBin() {
    for (const dir of candidates()) {
        if (NEEDED.every((name) => fs.existsSync(path.join(dir, name)))) return dir;
    }
    return null;
}

module.exports = { findPgBin };
