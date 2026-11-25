#!/usr/bin/env node
'use strict';

/*
 * Annonces QA de la nouvelle Production : identification par IDENTIFIANT EXACT et AUTEUR, jamais par le préfixe « [QA] ».
 * Une annonce n'est modifiable ici que si TOUT est vrai :
 *   - son auteur (requester_id) est un compte QA (auth.users.raw_user_meta_data.account_origin = 'lyann_qa') ;
 *   - elle a été créée APRÈS le compte QA qui l'a publiée ;
 *   - son identifiant n'est pas dans la liste protégée (les annonces préexistantes, même titrées « [QA] »).
 *
 *   node scripts/qa/qa-requests.js list                                     lecture seule : annonces des comptes QA (id, auteur, états) + protégées
 *   node scripts/qa/qa-requests.js approve|reject <id>                      simulation : dit si la décision est permise
 *   node scripts/qa/qa-requests.js approve|reject <id> --execute            applique la décision (api/request-moderation-decision.js)
 * Clé de service lue dans le Trousseau, jamais affichée. Journal local sans secret : ~/.lyann-qa/moderation-log.jsonl (0600).
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PROTECTED_REQUEST_IDS = ['3a11a22e-91d4-4dbf-ab70-38184d8f692c', 'c02361df-02a1-4724-8898-fa0d9ba84ec4'];

// Décision pure, testable : { ok, reason }.
function evaluateRequest({ id, request, author, protectedIds = PROTECTED_REQUEST_IDS }) {
    if (!UUID_RE.test(String(id || ''))) return { ok: false, reason: 'identifiant invalide (UUID exact exigé)' };
    if (protectedIds.map((p) => p.toLowerCase()).includes(String(id).toLowerCase())) return { ok: false, reason: 'annonce préexistante protégée : jamais modifiée' };
    if (!request) return { ok: false, reason: 'annonce introuvable' };
    if (!author) return { ok: false, reason: 'auteur introuvable' };
    if ((author.user_metadata || {}).account_origin !== 'lyann_qa') return { ok: false, reason: 'auteur non QA : refusé (le titre ne compte pas)' };
    if (new Date(request.created_at) < new Date(author.created_at)) return { ok: false, reason: 'annonce antérieure au compte QA : refusée' };
    return { ok: true, reason: 'auteur QA ' + author.id + ', annonce postérieure au compte' };
}

function logDecision(entry, home = os.homedir()) {
    const file = path.join(home, '.lyann-qa', 'moderation-log.jsonl');
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.appendFileSync(file, JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n', { mode: 0o600 });
    fs.chmodSync(file, 0o600);
}

async function main(argv = process.argv.slice(2)) {
    const [cmd, id] = argv;
    const { assertServiceKey, readServiceKeyDetailed } = require('../create-support-account');
    const { NEW_PRODUCTION_REF } = require('../../api/runtime-isolation');
    const { createClient } = require('@supabase/supabase-js');
    const { decideRequestModeration } = require('../../api/request-moderation-decision');
    const { key, why } = readServiceKeyDetailed();
    if (!key) { console.error('clé de service absente : ' + why); return 2; }
    assertServiceKey(key);
    const admin = createClient('https://' + NEW_PRODUCTION_REF + '.supabase.co', key, { auth: { autoRefreshToken: false, persistSession: false } });

    const users = [];
    for (let page = 1; page < 20; page += 1) {
        const r = await admin.auth.admin.listUsers({ page, perPage: 200 });
        if (r.error) throw new Error('lecture des comptes impossible');
        users.push(...r.data.users);
        if (r.data.users.length < 200) break;
    }
    const qa = users.filter((u) => (u.user_metadata || {}).account_origin === 'lyann_qa');

    if (cmd === 'list') {
        const rows = await admin.from('requests').select('id, title, status, public_moderation_status, requester_id, created_at').order('created_at', { ascending: false }).limit(200);
        if (rows.error) throw new Error('lecture des annonces impossible');
        console.log('Comptes QA : ' + qa.map((u) => u.id).join(', '));
        for (const r of rows.data) {
            const author = users.find((u) => u.id === r.requester_id);
            const verdict = evaluateRequest({ id: r.id, request: r, author });
            console.log(`${verdict.ok ? 'QA-OK ' : 'INTERDIT'} id=${r.id} auteur=${r.requester_id} statut=${r.status} modération=${r.public_moderation_status} créée=${r.created_at} titre=${JSON.stringify(String(r.title).slice(0, 50))}${verdict.ok ? '' : ' (' + verdict.reason + ')'}`);
        }
        return 0;
    }
    if (!['approve', 'reject'].includes(cmd)) { console.error('usage : list | approve <id> | reject <id> [--execute]'); return 2; }
    const row = UUID_RE.test(String(id || '')) ? await admin.from('requests').select('id, public_moderation_status, requester_id, created_at').eq('id', id).maybeSingle() : { data: null };
    const author = row.data ? users.find((u) => u.id === row.data.requester_id) : null;
    const verdict = evaluateRequest({ id, request: row.data, author });
    console.log((verdict.ok ? 'PERMIS : ' : 'REFUSÉ : ') + verdict.reason);
    if (!verdict.ok) return 1;
    if (!argv.includes('--execute')) { console.log('[simulation] ajouter --execute pour appliquer.'); return 0; }
    const decision = cmd === 'approve' ? 'approved' : 'rejected';
    const result = await decideRequestModeration({ supabaseAdmin: admin, id, decision });
    logDecision({ id, author: row.data.requester_id, decision, ok: result.ok, status: result.status });
    console.log(result.ok ? `Décision appliquée : ${row.data.public_moderation_status} -> ${decision}` : 'Échec : ' + result.error);
    return result.ok ? 0 : 1;
}

module.exports = { evaluateRequest, PROTECTED_REQUEST_IDS };
if (require.main === module) main().then((c) => { process.exitCode = c; }).catch((e) => { console.error('ERREUR : ' + String(e.message).slice(0, 200)); process.exitCode = 2; });
