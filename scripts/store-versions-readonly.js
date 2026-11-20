'use strict';
/*
 * Etat des versions distribuées : App Store Connect (App Store + TestFlight) et Google Play Console.
 * LECTURE SEULE. Aucun secret affiché. Sortie : résumé JSON sans adresse e-mail de testeur.
 *
 * Accès à fournir par le propriétaire du compte, avec le rôle le plus faible possible :
 *   Apple  : clé API App Store Connect (rôle "Développeur" ou "Marketing" suffit pour lire) ->
 *            LYANN_ASC_KEY_ID, LYANN_ASC_ISSUER_ID, LYANN_ASC_KEY_FILE (chemin du .p8, hors dépôt)
 *   Google : compte de service avec la permission "Afficher les informations de l'application" ->
 *            LYANN_PLAY_SA_FILE (chemin du JSON, hors dépôt)
 * Les fichiers de clé ne sont jamais copiés ni affichés. Le script n'émet que des requêtes GET, sauf pour Google Play où
 * l'API impose d'ouvrir une "edit" temporaire (lecture) : elle est supprimée à la fin, rien n'est publié.
 *
 * Usage : node scripts/store-versions-readonly.js [--apple] [--google]
 */
const fs = require('fs');
const crypto = require('crypto');

const BUNDLE_ID = 'app.lyann.mobile';
const want = (flag) => process.argv.includes(flag) || (!process.argv.includes('--apple') && !process.argv.includes('--google'));

const b64u = (b) => Buffer.from(b).toString('base64url');

function signJwt({ alg, header, payload, key }) {
    const data = `${b64u(JSON.stringify({ alg, typ: 'JWT', ...header }))}.${b64u(JSON.stringify(payload))}`;
    const sig = alg === 'ES256'
        ? crypto.sign('sha256', Buffer.from(data), { key, dsaEncoding: 'ieee-p1363' })
        : crypto.sign('RSA-SHA256', Buffer.from(data), key);
    return `${data}.${b64u(sig)}`;
}

async function getJson(url, headers) {
    const res = await fetch(url, { headers });
    if (!res.ok) throw new Error(`HTTP ${res.status} sur ${new URL(url).pathname}`);
    return res.json();
}

async function apple() {
    const keyId = process.env.LYANN_ASC_KEY_ID;
    const issuer = process.env.LYANN_ASC_ISSUER_ID;
    const keyFile = process.env.LYANN_ASC_KEY_FILE;
    if (!keyId || !issuer || !keyFile) return { skipped: 'LYANN_ASC_KEY_ID / LYANN_ASC_ISSUER_ID / LYANN_ASC_KEY_FILE manquants' };
    const now = Math.floor(Date.now() / 1000);
    const token = signJwt({
        alg: 'ES256',
        header: { kid: keyId },
        payload: { iss: issuer, iat: now, exp: now + 600, aud: 'appstoreconnect-v1' },
        key: fs.readFileSync(keyFile, 'utf8')
    });
    const h = { authorization: `Bearer ${token}` };
    const api = 'https://api.appstoreconnect.apple.com/v1';

    const apps = await getJson(`${api}/apps?filter[bundleId]=${BUNDLE_ID}&fields[apps]=name,bundleId`, h);
    if (!apps.data.length) return { error: `Aucune app ${BUNDLE_ID} dans ce compte` };
    const id = apps.data[0].id;

    const versions = await getJson(`${api}/apps/${id}/appStoreVersions?limit=50&fields[appStoreVersions]=versionString,appStoreState,platform,releaseType,createdDate`, h);
    const builds = await getJson(`${api}/builds?filter[app]=${id}&sort=-uploadedDate&limit=50&include=buildBetaDetail&fields[builds]=version,uploadedDate,processingState,expired,minOsVersion,buildBetaDetail&fields[buildBetaDetails]=internalBuildState,externalBuildState,autoNotifyEnabled`, h);
    const details = new Map((builds.included || []).filter((x) => x.type === 'buildBetaDetails').map((x) => [x.id, x.attributes]));
    const groups = await getJson(`${api}/apps/${id}/betaGroups?limit=50&fields[betaGroups]=name,isInternalGroup,publicLinkEnabled,hasAccessToAllBuilds,createdDate`, h);
    const groupSummary = [];
    for (const g of groups.data) {
        const testers = await getJson(`${api}/betaGroups/${g.id}/betaTesters?limit=1`, h);
        groupSummary.push({ name: g.attributes.name, internal: g.attributes.isInternalGroup, publicLink: g.attributes.publicLinkEnabled, testers: testers.meta && testers.meta.paging ? testers.meta.paging.total : null });
    }
    return {
        appStoreVersions: versions.data.map((v) => ({ version: v.attributes.versionString, state: v.attributes.appStoreState, platform: v.attributes.platform, created: v.attributes.createdDate })),
        builds: builds.data.map((b) => {
            const rel = b.relationships && b.relationships.buildBetaDetail && b.relationships.buildBetaDetail.data;
            const d = rel ? details.get(rel.id) || {} : {};
            return { build: b.attributes.version, uploaded: b.attributes.uploadedDate, processing: b.attributes.processingState, expired: b.attributes.expired, internal: d.internalBuildState, external: d.externalBuildState };
        }),
        betaGroups: groupSummary
    };
}

async function google() {
    const file = process.env.LYANN_PLAY_SA_FILE;
    if (!file) return { skipped: 'LYANN_PLAY_SA_FILE manquant' };
    const sa = JSON.parse(fs.readFileSync(file, 'utf8'));
    const now = Math.floor(Date.now() / 1000);
    const assertion = signJwt({
        alg: 'RS256',
        header: {},
        payload: { iss: sa.client_email, scope: 'https://www.googleapis.com/auth/androidpublisher', aud: 'https://oauth2.googleapis.com/token', iat: now, exp: now + 600 },
        key: sa.private_key
    });
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion })
    });
    if (!tokenRes.ok) throw new Error(`Jeton Google refusé (HTTP ${tokenRes.status})`);
    const h = { authorization: `Bearer ${(await tokenRes.json()).access_token}` };
    const base = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${BUNDLE_ID}`;

    const created = await fetch(`${base}/edits`, { method: 'POST', headers: { ...h, 'content-type': 'application/json' }, body: '{}' });
    if (!created.ok) throw new Error(`Ouverture d'une edit refusée (HTTP ${created.status})`);
    const editId = (await created.json()).id;
    try {
        const tracks = await getJson(`${base}/edits/${editId}/tracks`, h);
        return {
            tracks: (tracks.tracks || []).map((t) => ({
                track: t.track,
                releases: (t.releases || []).map((r) => ({ name: r.name, status: r.status, versionCodes: r.versionCodes, userFraction: r.userFraction }))
            }))
        };
    } finally {
        await fetch(`${base}/edits/${editId}`, { method: 'DELETE', headers: h }).catch(() => {});
    }
}

(async () => {
    const out = {};
    if (want('--apple')) out.apple = await apple().catch((e) => ({ error: String(e.message || e) }));
    if (want('--google')) out.google = await google().catch((e) => ({ error: String(e.message || e) }));
    console.log(JSON.stringify(out, null, 2));
})();