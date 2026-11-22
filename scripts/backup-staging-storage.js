'use strict';
/*
 * Sauvegarde LECTURE SEULE de tout Storage du projet Staging tdktfbtqceldlaeqjtow.
 *
 * La clé service-role n'est jamais passée en argument ni affichée. Elle est lue, dans cet ordre :
 *   1. variable d'environnement LYANN_STAGING_SERVICE_ROLE_KEY
 *   2. fichier indiqué par --env-file, variable SUPABASE_SERVICE_ROLE_KEY
 * Elle doit être un JWT dont ref = tdktfbtqceldlaeqjtow et role = service_role.
 * Opérations réseau : GET /storage/v1/bucket, POST /storage/v1/object/list/<bucket>, GET /storage/v1/object/authenticated/...
 * Aucune écriture, aucun SQL, aucun changement de configuration.
 *
 * Usage :
 *   node scripts/backup-staging-storage.js --env-file <fichier> --dry-run
 *   node scripts/backup-staging-storage.js --env-file <fichier> --out <dossier hors dépôt> --expect 95
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const STAGING_REF = 'tdktfbtqceldlaeqjtow';

function arg(name, fallback) {
    const i = process.argv.indexOf(name);
    return i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : fallback;
}

function readKey() {
    const fromEnv = String(process.env.LYANN_STAGING_SERVICE_ROLE_KEY || '').trim();
    if (fromEnv) return fromEnv;
    const file = arg('--env-file');
    if (!file) return '';
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
        const m = /^SUPABASE_SERVICE_ROLE_KEY=(.*)$/.exec(line.trim());
        if (m) return m[1].trim().replace(/^["']|["']$/g, '');
    }
    return '';
}

function assertStagingKey(key) {
    let payload;
    try { payload = JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString('utf8')); } catch (_) { payload = null; }
    if (!payload || payload.ref !== STAGING_REF) throw new Error('La clé fournie n\'appartient pas au projet Staging.');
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
        if (!res.ok) throw new Error(`Liste refusée (HTTP ${res.status}) pour ${bucket}`);
        const page = await res.json();
        for (const item of page) {
            const full = prefix ? `${prefix}/${item.name}` : item.name;
            if (item.id === null || item.id === undefined) out.push(...await listAll(base, headers, bucket, full));
            else out.push({
                name: full,
                size: Number(item.metadata && item.metadata.size) || 0,
                mime: item.metadata && item.metadata.mimetype,
                etag: item.metadata && item.metadata.eTag ? String(item.metadata.eTag).replace(/"/g, '') : null
            });
        }
        if (page.length < 100) break;
    }
    return out;
}

(async () => {
    const dryRun = process.argv.includes('--dry-run');
    const key = readKey();
    if (!key) {
        console.error('Aucune clé service-role Staging disponible. Rien n\'a été fait.');
        process.exit(2);
    }
    assertStagingKey(key);
    const base = `https://${STAGING_REF}.supabase.co`;
    const headers = { apikey: key, authorization: `Bearer ${key}` };

    const bucketsRes = await fetch(`${base}/storage/v1/bucket`, { headers });
    if (!bucketsRes.ok) throw new Error(`Liste des buckets refusée (HTTP ${bucketsRes.status})`);
    const buckets = await bucketsRes.json();

    const inventory = {};
    let total = 0;
    let bytes = 0;
    for (const bucket of buckets) {
        inventory[bucket.id] = await listAll(base, headers, bucket.id, '');
        total += inventory[bucket.id].length;
        bytes += inventory[bucket.id].reduce((n, o) => n + o.size, 0);
    }
    const expect = Number(arg('--expect', '0'));
    if (dryRun) {
        console.log(JSON.stringify({ buckets: buckets.length, objects: total, bytes, perBucket: Object.fromEntries(Object.entries(inventory).map(([b, l]) => [b, l.length])) }));
        return;
    }
    if (expect && total !== expect) throw new Error(`Nombre d'objets inattendu : ${total} au lieu de ${expect}. Rien n'a été téléchargé.`);

    const root = arg('--out');
    if (!root) throw new Error('--out est obligatoire.');
    if (path.resolve(root).startsWith(path.resolve(__dirname, '..') + path.sep)) throw new Error('Le dossier de sortie doit être hors du dépôt.');
    fs.mkdirSync(root, { recursive: true, mode: 0o700 });
    fs.writeFileSync(path.join(root, 'buckets.json'), JSON.stringify(buckets, null, 2), { mode: 0o600 });

    const manifest = [];
    for (const bucket of buckets) {
        for (const obj of inventory[bucket.id]) {
            const entry = { bucket: bucket.id, name: obj.name, expected_bytes: obj.size, mime: obj.mime, remote_etag: obj.etag };
            try {
                const res = await fetch(`${base}/storage/v1/object/authenticated/${bucket.id}/${obj.name.split('/').map(encodeURIComponent).join('/')}`, { headers });
                if (!res.ok) { entry.status = `HTTP_${res.status}`; manifest.push(entry); continue; }
                const buf = Buffer.from(await res.arrayBuffer());
                const dest = path.join(root, 'objects', bucket.id, obj.name);
                fs.mkdirSync(path.dirname(dest), { recursive: true, mode: 0o700 });
                fs.writeFileSync(dest, buf, { mode: 0o600 });
                entry.bytes = buf.length;
                entry.sha256 = crypto.createHash('sha256').update(buf).digest('hex');
                entry.md5 = crypto.createHash('md5').update(buf).digest('hex');
                const sizeOk = buf.length === obj.size;
                const md5Known = obj.etag && !obj.etag.includes('-');
                entry.status = !sizeOk ? 'SIZE_MISMATCH' : (md5Known && entry.md5 !== obj.etag ? 'ETAG_MISMATCH' : 'OK');
                entry.etag_checked = Boolean(md5Known);
            } catch (err) {
                entry.status = 'ERROR_' + String((err && err.message) || err).slice(0, 60);
            }
            manifest.push(entry);
        }
    }
    fs.writeFileSync(path.join(root, 'MANIFEST.json'), JSON.stringify(manifest, null, 2), { mode: 0o600 });
    const summary = {};
    for (const e of manifest) summary[e.status] = (summary[e.status] || 0) + 1;
    console.log(JSON.stringify({ dir: root, buckets: buckets.length, total: manifest.length, expectedBytes: bytes, summary }));
})().catch((err) => { console.error(String((err && err.message) || err)); process.exit(1); });
