'use strict';
/*
 * Sauvegarde LECTURE SEULE d'objets Storage PRIVES de l'ancienne Production.
 *
 * Accès autorisé uniquement : la clé service-role n'est jamais passée en argument ni affichée.
 * Elle est lue, dans cet ordre :
 *   1. variable d'environnement LYANN_OLD_SERVICE_ROLE_KEY (session de terminal, non persistée)
 *   2. Trousseau macOS : service "lyann-old-production-service-role", compte "service_role"
 *      (à créer par le propriétaire : security add-generic-password -s lyann-old-production-service-role -a service_role -w
 *       -> la commande demande la valeur de façon interactive ; elle n'apparait ni dans l'historique ni dans un fichier)
 *
 * Opérations réseau : POST /storage/v1/object/list/<bucket> (lecture) et GET /storage/v1/object/authenticated/... (lecture).
 * Aucune écriture, aucun appel SQL, aucun changement de configuration.
 *
 * Usage :
 *   node scripts/backup-private-storage.js --dry-run               liste seulement (aucun téléchargement)
 *   node scripts/backup-private-storage.js                         télécharge dans ~/Developer/lyann-releases/backups/
 *   options : --bucket chat-attachments  --out <dossier hors dépôt>
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const OLD_PRODUCTION_REF = 'gzispjfoywklpqatjyop';
const ALLOWED_BUCKETS = new Set(['chat-attachments']);
const KEYCHAIN_SERVICE = 'lyann-old-production-service-role';

function arg(name, fallback) {
    const i = process.argv.indexOf(name);
    return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : fallback;
}

function readKey() {
    const fromEnv = String(process.env.LYANN_OLD_SERVICE_ROLE_KEY || '').trim();
    if (fromEnv) return fromEnv;
    try {
        return execFileSync('security', ['find-generic-password', '-s', KEYCHAIN_SERVICE, '-a', 'service_role', '-w'], {
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore']
        }).trim();
    } catch (_) {
        return '';
    }
}

function assertKeyBelongsToOldProduction(key) {
    let payload;
    try { payload = JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString('utf8')); } catch (_) { payload = null; }
    if (!payload || payload.ref !== OLD_PRODUCTION_REF) throw new Error('La clé fournie n\'appartient pas à l\'ancien projet Production.');
    if (payload.role !== 'service_role') throw new Error('La clé fournie n\'est pas une clé service_role.');
}

async function listAll(base, headers, bucket, prefix) {
    const out = [];
    for (let offset = 0; ; offset += 100) {
        const res = await fetch(`${base}/storage/v1/object/list/${bucket}`, {
            method: 'POST',
            headers: { ...headers, 'content-type': 'application/json' },
            body: JSON.stringify({ prefix, limit: 100, offset, sortBy: { column: 'name', order: 'asc' } })
        });
        if (!res.ok) throw new Error(`Liste refusée (HTTP ${res.status})`);
        const page = await res.json();
        for (const item of page) {
            const full = prefix ? `${prefix}/${item.name}` : item.name;
            if (item.id === null || item.id === undefined) out.push(...await listAll(base, headers, bucket, full));
            else out.push({ name: full, size: Number(item.metadata && item.metadata.size) || null, mime: item.metadata && item.metadata.mimetype });
        }
        if (page.length < 100) break;
    }
    return out;
}

(async () => {
    const bucket = arg('--bucket', 'chat-attachments');
    if (!ALLOWED_BUCKETS.has(bucket)) throw new Error(`Bucket non autorisé : ${bucket}`);
    const dryRun = process.argv.includes('--dry-run');
    const key = readKey();
    if (!key) {
        console.error('Aucune clé service-role disponible (variable LYANN_OLD_SERVICE_ROLE_KEY ou Trousseau "' + KEYCHAIN_SERVICE + '"). Rien n\'a été fait.');
        process.exit(2);
    }
    assertKeyBelongsToOldProduction(key);

    const base = `https://${OLD_PRODUCTION_REF}.supabase.co`;
    const headers = { apikey: key, authorization: `Bearer ${key}` };
    const objects = await listAll(base, headers, bucket, '');
    if (dryRun) {
        console.log(JSON.stringify({ bucket, objects: objects.length, bytes: objects.reduce((n, o) => n + (o.size || 0), 0) }));
        return;
    }

    const stamp = fs.existsSync('/tmp/m105/backup-stamp.txt') ? fs.readFileSync('/tmp/m105/backup-stamp.txt', 'utf8').trim() : new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12);
    const root = arg('--out', path.join(os.homedir(), 'Developer/lyann-releases/backups', `production-storage-private-${stamp}`));
    if (path.resolve(root).startsWith(path.resolve(__dirname, '..') + path.sep)) throw new Error('Le dossier de sortie doit être hors du dépôt.');
    fs.mkdirSync(root, { recursive: true, mode: 0o700 });

    const manifest = [];
    for (const obj of objects) {
        const entry = { bucket, name: obj.name, expected_bytes: obj.size, mime: obj.mime };
        try {
            const res = await fetch(`${base}/storage/v1/object/authenticated/${bucket}/${obj.name.split('/').map(encodeURIComponent).join('/')}`, { headers });
            if (!res.ok) { entry.status = `HTTP_${res.status}`; manifest.push(entry); continue; }
            const buf = Buffer.from(await res.arrayBuffer());
            const dest = path.join(root, bucket, obj.name);
            fs.mkdirSync(path.dirname(dest), { recursive: true, mode: 0o700 });
            fs.writeFileSync(dest, buf, { mode: 0o600 });
            entry.bytes = buf.length;
            entry.sha256 = crypto.createHash('sha256').update(buf).digest('hex');
            entry.status = obj.size === null || buf.length === obj.size ? 'OK' : 'SIZE_MISMATCH';
        } catch (err) {
            entry.status = 'ERROR_' + String((err && err.message) || err).slice(0, 60);
        }
        manifest.push(entry);
    }
    fs.writeFileSync(path.join(root, 'MANIFEST.json'), JSON.stringify(manifest, null, 2), { mode: 0o600 });
    const summary = {};
    for (const e of manifest) summary[e.status] = (summary[e.status] || 0) + 1;
    console.log(JSON.stringify({ dir: root, total: manifest.length, summary }));
})().catch((err) => { console.error(String((err && err.message) || err)); process.exit(1); });
