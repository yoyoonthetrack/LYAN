#!/usr/bin/env node
'use strict';
// Contrôle en LECTURE SEULE de l'état du projet lyann-rebuild-preview avant l'amorçage (API Vercel, aucune écriture).
// Imprime PASS/FAIL par contrôle, jamais une valeur de variable. Code de sortie 1 au moindre FAIL.
const { spawnSync } = require('child_process');
const path = require('path');
const { projectPreflightProblems, bootstrapPackageProblems } = require('./lib/rebuild-bootstrap');
const gate = require('./vercel-target-gate');
const rebuildGate = require('./rebuild-preview-gate');

function vercel(args) {
    const run = spawnSync('npx', ['--yes', 'vercel@latest', ...args], { encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 });
    if (run.status !== 0) throw new Error(`vercel ${args[0]} a échoué`);
    return JSON.parse(run.stdout);
}

function main() {
    const config = rebuildGate.loadRebuildConfig();
    const policy = gate.loadPolicy();
    const org = (policy.expectedOrgIds || [])[0];
    const base = `teamId=${org}`;
    const project = vercel(['api', `/v9/projects/${config.projectId}?${base}`]);
    const envs = (vercel(['env', 'ls', '--project', config.projectName, '--scope', 'yoyo-d85d', '--format', 'json']).envs || [])
        .map((e) => ({ key: e.key, target: e.target }));
    const domains = (vercel(['api', `/v9/projects/${config.projectId}/domains?${base}`]).domains || []).map((d) => d.name);
    const deployments = (vercel(['api', `/v6/deployments?projectId=${config.projectId}&${base}&limit=5`]).deployments || []).length;
    const problems = projectPreflightProblems({ config, policy, project, envs, domains, deployments });
    const packageDir = process.argv[2];
    const packageProblems = packageDir ? bootstrapPackageProblems(path.resolve(packageDir)) : [];
    const all = [...problems, ...packageProblems];
    console.log(JSON.stringify({
        projet: project.name,
        deploiements: deployments,
        domaines: domains,
        depotGit: project.link ? 'connecté' : 'aucun',
        protection: project.ssoProtection && project.ssoProtection.deploymentType,
        variables: envs.map((e) => `${e.key}:${[].concat(e.target).join('/')}`)
    }, null, 1));
    if (all.length) {
        for (const problem of all) console.error(`FAIL : ${problem}`);
        process.exit(1);
    }
    console.log('PASS : projet vide, isolé, protégé, sans domaine personnalisé, variables Preview uniquement' + (packageDir ? ', paquet d\'amorçage inerte' : ''));
}

if (require.main === module) {
    try { main(); } catch (error) { console.error(`FAIL : ${error.message}`); process.exit(1); }
}
module.exports = { main };
