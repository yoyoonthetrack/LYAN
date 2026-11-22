'use strict';
// Déploiement d'amorçage UNIQUE du projet isolé lyann-rebuild-preview.
// Vercel classe le premier déploiement d'un projet vide en Production, même avec une cible Preview explicite.
// Le paquet d'amorçage est donc INERTE : une page statique et un vercel.json d'en-têtes. Ni fonction, ni build, ni script,
// ni Supabase, ni Stripe. Le projet n'a aucune variable en scope Production : rien ne peut s'y connecter.
// Le vrai serveur rebuild reste refusé sur la Production Vercel (assertHostedIsolation : REBUILD_ON_VERCEL_PRODUCTION).
const fs = require('fs');
const path = require('path');

const PROJECT_NAME = 'lyann-rebuild-preview';
const ALLOWED_FILES = ['index.html', 'vercel.json'];
const ALLOWED_VERCEL_KEYS = ['cleanUrls', 'trailingSlash', 'headers'];
const EXPECTED_ENV_KEYS = [
    'LYANN_RUNTIME', 'SUPABASE_URL', 'LYANN_SUPABASE_URL', 'LYANN_E2E_WRITE_PROJECT_REF', 'LYANN_SUPABASE_LOCK',
    'SUPABASE_ANON_KEY', 'LYANN_SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY'
];
const FORBIDDEN_IN_PACKAGE = /<script|<iframe|<link|<img|<form|src\s*=|href\s*=|https?:\/\/|supabase|stripe|lyann\.app|gzispjfoywklpqatjyop|tdktfbtqceldlaeqjtow|bmbmdnytctdxktwjmmqn|sb_(secret|publishable)_|eyJ[A-Za-z0-9_-]{10,}\./i;

/** Le dossier d'amorçage ne contient que deux fichiers, sans code exécutable ni référence externe. */
function bootstrapPackageProblems(dir) {
    const problems = [];
    const walk = (current, prefix = '') => fs.readdirSync(current, { withFileTypes: true }).flatMap((entry) => (
        entry.isDirectory() ? walk(path.join(current, entry.name), `${prefix}${entry.name}/`) : [`${prefix}${entry.name}`]
    ));
    const files = walk(dir).sort();
    if (JSON.stringify(files) !== JSON.stringify(ALLOWED_FILES)) problems.push(`fichiers inattendus : ${files.join(', ')}`);
    for (const file of files) {
        if (FORBIDDEN_IN_PACKAGE.test(fs.readFileSync(path.join(dir, file), 'utf8'))) problems.push(`${file} : contenu interdit dans le paquet d'amorçage`);
    }
    if (files.includes('vercel.json')) {
        let config = {};
        try { config = JSON.parse(fs.readFileSync(path.join(dir, 'vercel.json'), 'utf8')); } catch (_) { problems.push('vercel.json illisible'); }
        for (const key of Object.keys(config)) {
            if (!ALLOWED_VERCEL_KEYS.includes(key)) problems.push(`vercel.json : clé « ${key} » interdite (fonctions, build, redirections, crons…)`);
        }
    }
    return problems;
}

/**
 * Le projet est dans l'état attendu AVANT l'amorçage : vide, isolé, protégé, sans domaine, sans variable Production.
 * `project`, `envs`, `domains`, `deployments` viennent de l'API Vercel ; aucune valeur de variable n'entre ici.
 */
function projectPreflightProblems({ config, policy, project, envs, domains, deployments }) {
    const problems = [];
    if (!config || !config.projectId) return ['identifiant du projet rebuild non déclaré'];
    if (config.projectName !== PROJECT_NAME) problems.push('nom de projet déclaré inattendu');
    if (!project || project.id !== config.projectId) problems.push('le projet distant n\'est pas celui déclaré');
    if (project && project.name !== PROJECT_NAME) problems.push('nom du projet distant inattendu');
    if ((policy.productionProjectIds || []).includes(config.projectId) || (policy.stagingProjectIds || []).includes(config.projectId)) {
        problems.push('l\'identifiant déclaré est celui du projet public ou de Staging');
    }
    if (project && !(policy.expectedOrgIds || []).includes(project.accountId)) problems.push('équipe inattendue');
    if (project && project.link) problems.push('un dépôt Git est connecté au projet');
    if (project && Array.isArray(project.crons && project.crons.definitions) && project.crons.definitions.length) problems.push('des crons sont définis');
    const sso = project && project.ssoProtection;
    if (!sso || !sso.deploymentType || sso.deploymentType === 'none') problems.push('la protection Vercel n\'est pas active');
    if (project && project.passwordProtection) { /* protection supplémentaire : acceptée */ }
    const allowedDomains = [`${PROJECT_NAME}.vercel.app`];
    for (const name of domains || []) if (!allowedDomains.includes(String(name).toLowerCase())) problems.push(`domaine non autorisé : ${name}`);
    if (deployments !== 0) problems.push(`le projet a déjà ${deployments} déploiement(s) : l'amorçage n'a plus lieu d'être, utiliser le script Preview`);
    for (const env of envs || []) {
        const targets = [].concat(env.target || []);
        if (targets.length !== 1 || targets[0] !== 'preview') problems.push(`variable ${env.key} hors scope Preview uniquement`);
        if (!EXPECTED_ENV_KEYS.includes(env.key)) problems.push(`variable ${env.key} inattendue`);
        if (/STRIPE/i.test(env.key)) problems.push(`variable Stripe présente : ${env.key}`);
    }
    return problems;
}

module.exports = { PROJECT_NAME, ALLOWED_FILES, EXPECTED_ENV_KEYS, bootstrapPackageProblems, projectPreflightProblems };
