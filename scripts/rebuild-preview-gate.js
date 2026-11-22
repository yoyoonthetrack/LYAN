'use strict';
// Garde de cible de la Preview rebuild : le seul projet Vercel autorisé est lyann-rebuild-preview.
// Le projet public (lyan, lyan-app, lyann, lyann-app) et le projet Staging sont refusés, comme tout domaine lyann.app.
//   node scripts/rebuild-preview-gate.js --check-link   lien .vercel/project.json absent ou conforme
//   node scripts/rebuild-preview-gate.js --print-env    exports shell VERCEL_ORG_ID / VERCEL_PROJECT_ID / VERCEL_PROJECT_NAME
//   node scripts/rebuild-preview-gate.js                décision complète d'après l'environnement
const fs = require('fs');
const path = require('path');
const gate = require('./vercel-target-gate');
const { rebuildTargetPolicy, REBUILD_REF, PROJECT_NAME } = require('./lib/rebuild-preview-integrity');

const CONFIG_FILE = path.join(__dirname, '..', 'config', 'vercel-rebuild-preview.json');

function loadRebuildConfig(file = CONFIG_FILE) {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function policyFor(rebuildConfig, stagingPolicy = gate.loadPolicy()) {
    return rebuildTargetPolicy(stagingPolicy, rebuildConfig);
}

/** Entrée de la décision : celle de l'environnement, avec l'origine publique rebuild à la place de celle de Staging. */
function inputFromRebuildEnv(env = process.env) {
    return { ...gate.inputFromEnv(env), publicOrigin: env.LYANN_REBUILD_PUBLIC_ORIGIN || '' };
}

function decide(input, rebuildConfig, stagingPolicy) {
    if (!rebuildConfig.projectId) {
        return { ok: false, code: 'UNKNOWN', detail: 'identifiant du projet rebuild non déclaré (config/vercel-rebuild-preview.json)' };
    }
    if (rebuildConfig.projectName !== PROJECT_NAME || rebuildConfig.supabaseRef !== REBUILD_REF) {
        return { ok: false, code: 'UNKNOWN', detail: 'configuration du projet rebuild altérée' };
    }
    const decision = gate.decideVercelTarget(input, policyFor(rebuildConfig, stagingPolicy));
    // Le Supabase de Staging n'est pas non plus acceptable ici.
    if (decision.ok && JSON.stringify([input.supabaseUrl, input.supabaseKey]).includes('tdktfbtqceldlaeqjtow')) {
        return { ok: false, code: 'PRODUCTION_CONFIG', detail: 'référence Staging dans la configuration' };
    }
    return decision.ok ? { ...decision, code: 'REBUILD' } : decision;
}

function main() {
    const rebuildConfig = loadRebuildConfig();
    const stagingPolicy = gate.loadPolicy();
    if (process.argv.includes('--check-link')) {
        const input = inputFromRebuildEnv();
        if (input.linked && input.linked.unreadable) { console.error('REFUS UNKNOWN : lien Vercel illisible'); process.exit(1); }
        const hasLink = [input.projectId, input.orgId, input.projectName, (input.linked || {}).projectId, (input.linked || {}).projectName]
            .some((value) => String(value || '').trim());
        if (!hasLink) { console.log('AUCUN LIEN ÉTRANGER'); return; }
        const decision = decide(input, rebuildConfig, stagingPolicy);
        if (!decision.ok) { console.error(`REFUS ${decision.code} : ${decision.detail}`); process.exit(1); }
        console.log(`LIEN REBUILD ${decision.detail}`);
        return;
    }
    if (process.argv.includes('--print-env')) {
        const orgs = stagingPolicy.expectedOrgIds || [];
        if (!rebuildConfig.projectId || orgs.length !== 1) {
            console.error('REFUS AMBIGUOUS : projet rebuild non déclaré ou équipe ambiguë');
            process.exit(1);
        }
        const quote = (value) => `'${String(value).replace(/'/g, `'\\''`)}'`;
        console.log([
            `export VERCEL_ORG_ID=${quote(orgs[0])}`,
            `export VERCEL_PROJECT_ID=${quote(rebuildConfig.projectId)}`,
            `export VERCEL_PROJECT_NAME=${quote(rebuildConfig.projectName)}`
        ].join('\n'));
        return;
    }
    const decision = decide(inputFromRebuildEnv(), rebuildConfig, stagingPolicy);
    if (!decision.ok) { console.error(`REFUS ${decision.code} : ${decision.detail}`); process.exit(1); }
    console.log(`ACCEPTÉ ${decision.detail}`);
}

if (require.main === module) main();

module.exports = { decide, policyFor, inputFromRebuildEnv, loadRebuildConfig };
