#!/usr/bin/env node
'use strict';

/*
 * Révocation de l'administrateur QA temporaire (rôle FINANCE uniquement).
 * SIMULATION par défaut. --execute : ferme ses sessions, retire admin_members, supprime le compte Auth.
 * Ne touche aucun autre compte. Les identifiants viennent de ~/.lyann-qa/credentials.json (clé finance_temp).
 *   node scripts/qa/revoke-qa-finance-temp.js [--execute]
 */

const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { assertTarget, NEW_PRODUCTION_REF } = require('../verify-new-production-auth');
const { assertServiceKey, readServiceKeyDetailed } = require('../create-support-account');

function loadTarget(home = os.homedir()) {
    const file = path.join(home, '.lyann-qa', 'credentials.json');
    const creds = JSON.parse(fs.readFileSync(file, 'utf8'));
    const entry = creds.finance_temp;
    if (!entry || !entry.user_id || !entry.email) throw new Error('finance_temp absent du fichier d\'identifiants');
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(entry.user_id)) throw new Error('identifiant refusé');
    return entry;
}

async function inspect(projectUrl, key, userId, fetchImpl) {
    assertTarget(projectUrl);
    assertServiceKey(key);
    const headers = { apikey: key, authorization: 'Bearer ' + key };
    const res = await fetchImpl(projectUrl.replace(/\/$/, '') + '/auth/v1/admin/users/' + userId, { headers });
    if (res.status === 404) return { missing: true };
    if (!res.ok) throw new Error('lecture du compte refusée (' + res.status + ')');
    const user = await res.json();
    const meta = user.user_metadata || {};
    if (meta.account_origin !== 'lyann_qa' || meta.qa_temporary !== 'finance') throw new Error('ce compte n\'est pas l\'administrateur QA temporaire');
    return { missing: false, id: user.id };
}

function membershipSql(userId) {
    return `SELECT r.code || '|' || m.status FROM public.admin_members m JOIN public.admin_roles r ON r.id = m.role_id WHERE m.user_id = '${userId}'`;
}

function runPsql(sql) {
    const script = path.join(__dirname, '..', 'new-production-psql.sh');
    const result = spawnSync(script, ['-At', '-v', 'ON_ERROR_STOP=1', '-c', sql], { encoding: 'utf8' });
    if (result.status !== 0) throw new Error((result.stderr || 'psql refusé').slice(0, 200));
    return (result.stdout || '').trim();
}

async function revokeQaFinanceTemp({ projectUrl, key, entry, execute, fetchImpl = fetch }) {
    const seen = await inspect(projectUrl, key, entry.user_id, fetchImpl);
    if (seen.missing) return { state: 'ABSENT' };
    const roles = runPsql(membershipSql(entry.user_id)).split('\n').filter(Boolean);
    if (roles.some((row) => /OWNER|SUPER_ADMIN/.test(row))) throw new Error('arrêt : rôle propriétaire détecté');
    if (roles.length !== 1 || roles[0] !== 'FINANCE|ACTIVE') throw new Error('arrêt : membership inattendu');
    if (!execute) return { state: 'DRY_RUN', user_id: entry.user_id };
    const base = projectUrl.replace(/\/$/, '') + '/auth/v1/admin/users/' + entry.user_id;
    const headers = { apikey: key, authorization: 'Bearer ' + key, 'content-type': 'application/json' };
    await fetchImpl(base + '/logout', { method: 'POST', headers, body: '{}' });
    runPsql(`DELETE FROM public.admin_members WHERE user_id = '${entry.user_id}' AND role_id = (SELECT id FROM public.admin_roles WHERE code = 'FINANCE')`);
    const removed = await fetchImpl(base, { method: 'DELETE', headers });
    if (!removed.ok) throw new Error('suppression du compte refusée (' + removed.status + ')');
    return { state: 'REVOKED', user_id: entry.user_id };
}

async function main(argv = process.argv.slice(2)) {
    const execute = argv.includes('--execute');
    const projectUrl = 'https://' + NEW_PRODUCTION_REF + '.supabase.co';
    const entry = loadTarget();
    const read = readServiceKeyDetailed();
    if (!read.key) { console.error('ERREUR : clé de service absente : ' + read.why); return 2; }
    try {
        const result = await revokeQaFinanceTemp({ projectUrl, key: read.key, entry, execute });
        console.log(result.state + '|' + (result.user_id || ''));
        console.log('projet : ' + NEW_PRODUCTION_REF + (execute ? '' : ' — SIMULATION'));
        return 0;
    } catch (error) {
        console.error('ERREUR : ' + String(error.message).split(read.key).join('<clé>'));
        return 2;
    }
}

module.exports = { revokeQaFinanceTemp, loadTarget };
if (require.main === module) main().then((code) => { process.exitCode = code; });
