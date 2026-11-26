#!/usr/bin/env node
'use strict';

/*
 * Exigences KYC de la PLATEFORME du sandbox Stripe QA (acct_1Ug20qQ9wJIVxGWh uniquement).
 *   node scripts/qa/stripe-platform-kyc.js readiness              LECTURE SEULE : exigences, capacités, personne, verdict (exit 0 prête, 3 bloquée)
 *   node scripts/qa/stripe-platform-kyc.js fix                    SIMULATION : affiche l'unique champ qui serait écrit
 *   node scripts/qa/stripe-platform-kyc.js fix --execute --i-confirm acct_1Ug20qQ9wJIVxGWh
 *
 * Cause constatée : verification_missing_owners alors que la personne existante est représentante et propriétaire à 100 %, vérifiée, sans
 * exigence propre. Le prénom et le nom sont donc présents ; il manque la déclaration « tous les propriétaires sont renseignés »
 * (company.owners_provided). La correction minimale est ce seul booléen : AUCUNE personne n'est créée ou modifiée, AUCUN nom ni identité
 * n'est écrit. Stripe documente que la mise à jour de son propre compte se fait dans le Dashboard : l'appel API peut être refusé ; il est
 * alors sans effet et l'erreur est affichée telle quelle (sans secret).
 *
 * Garde-fous : sandbox QA exclusivement ; refuse le compte historique, une clé non test, une clé qui n'appartient pas au compte attendu ;
 * lectures seules sauf `fix --execute` avec confirmation explicite de l'identifiant du compte ; aucune valeur secrète ni donnée personnelle affichée.
 */


const QA_PLATFORM_ACCOUNT = 'acct_1Ug20qQ9wJIVxGWh';
const HISTORIC_ACCOUNTS = ['acct_1U1RkJLqYzmscXLu'];

const filled = (v) => v !== null && v !== undefined && v !== '';

function summarizePerson(p) {
    const rel = p.relationship || {};
    const req = p.requirements || {};
    return {
        id: p.id,
        first_name_set: filled(p.first_name), last_name_set: filled(p.last_name),
        dob_set: Boolean(p.dob && p.dob.year), address_set: Boolean(p.address && p.address.line1), email_set: filled(p.email),
        id_number_provided: Boolean(p.id_number_provided),
        verification_status: p.verification && p.verification.status || null,
        owner: Boolean(rel.owner), representative: Boolean(rel.representative), percent_ownership: rel.percent_ownership ?? null,
        currently_due: req.currently_due || []
    };
}

function readinessVerdict({ account, persons }) {
    const req = account.requirements || {};
    const caps = account.capabilities || {};
    const due = new Set([...(req.currently_due || []), ...(req.past_due || [])]);
    const errors = (req.errors || []).map((e) => e.code);
    const ownersMissing = due.has('owners.first_name') || due.has('owners.last_name') || errors.includes('verification_missing_owners');
    const owners = persons.filter((p) => p.owner);
    const ownerOk = owners.length === 1 && owners[0].percent_ownership === 100 && owners[0].first_name_set && owners[0].last_name_set
        && owners[0].verification_status === 'verified' && owners[0].currently_due.length === 0;
    const ready = account.charges_enabled === true && caps.card_payments === 'active' && !req.disabled_reason && due.size === 0;
    let cause = null; let action = null;
    if (!ready) {
        if (ownersMissing && ownerOk && account.company && account.company.owners_provided === false) {
            cause = 'owners_provided_not_confirmed';
            action = 'Confirmer que tous les propriétaires sont renseignés (company.owners_provided) : Dashboard du sandbox, section des personnes (représentant / propriétaires), ou « fix --execute » après autorisation.';
        } else if (ownersMissing) {
            cause = 'owner_data_missing';
            action = 'Compléter la personne propriétaire dans le Dashboard (prénom, nom, part détenue) ; aucune donnée fictive n\'est saisie par l\'assistant.';
        } else {
            cause = 'other_requirements';
            action = 'Traiter les exigences listées (currently_due / past_due) dans le Dashboard.';
        }
    }
    return { ready, cause, action, ownerOk, ownersMissing };
}

async function collect(stripe) {
    const account = await stripe.accounts.retrieve();
    const list = await stripe.accounts.listPersons(account.id, { limit: 20 });
    const persons = (list.data || []).map(summarizePerson);
    return { account, persons };
}

function assertSandbox(account) {
    if (account.id !== QA_PLATFORM_ACCOUNT || HISTORIC_ACCOUNTS.includes(account.id)) throw new Error('refusé : la clé ne correspond pas au sandbox QA ' + QA_PLATFORM_ACCOUNT);
}

function report({ account, persons }) {
    const req = account.requirements || {};
    const verdict = readinessVerdict({ account, persons });
    return {
        account: account.id,
        charges_enabled: account.charges_enabled, payouts_enabled: account.payouts_enabled,
        card_payments: account.capabilities && account.capabilities.card_payments, transfers: account.capabilities && account.capabilities.transfers,
        disabled_reason: req.disabled_reason || null,
        currently_due: req.currently_due || [], past_due: req.past_due || [], eventually_due: req.eventually_due || [],
        error_codes: (req.errors || []).map((e) => e.code),
        company_owners_provided: account.company ? account.company.owners_provided : null,
        persons, verdict: verdict.ready ? 'PRÊTE' : 'BLOQUÉE', cause: verdict.cause, action: verdict.action
    };
}

async function planFix(stripe) {
    const state = await collect(stripe);
    assertSandbox(state.account);
    const verdict = readinessVerdict(state);
    if (verdict.ready) return { needed: false, reason: 'la plateforme est déjà prête', state };
    if (verdict.cause !== 'owners_provided_not_confirmed') return { needed: false, reason: 'la cause n\'est pas la confirmation des propriétaires (' + verdict.cause + ') : aucune correction automatique', state };
    return { needed: true, write: { company: { owners_provided: true } }, state };
}

async function executeFix(stripe, confirmation) {
    const plan = await planFix(stripe);
    if (!plan.needed) return { executed: false, plan };
    if (confirmation !== QA_PLATFORM_ACCOUNT) throw new Error('confirmation absente ou erronée : --i-confirm ' + QA_PLATFORM_ACCOUNT);
    try {
        await stripe.accounts.update(QA_PLATFORM_ACCOUNT, plan.write);
    } catch (e) {
        return { executed: false, plan, stripeError: String(e && (e.code || e.type) || 'erreur') + ' : ' + String(e && e.message || '').slice(0, 220).replace(/(sk|rk|pk)_(test|live)_[A-Za-z0-9]+/g, '<clé>') };
    }
    const after = await collect(stripe);
    return { executed: true, plan, after: report(after) };
}

// Client Stripe adossé au profil du Stripe CLI « lyann-qa » : c'est la vue « Dashboard » du compte (exigences et personnes complètes). La clé
// secrète sk_test_ du même compte voit un sous-ensemble (requirements vides) : elle ne doit pas servir de source de vérité pour ces contrôles.
function loadStripeFromCli(profile = process.env.LYANN_STRIPE_CLI_PROFILE || 'lyann-qa', run = require('child_process').execFileSync) {
    const call = (method, apiPath, data) => {
        const args = ['-p', profile, method, apiPath];
        for (const [k, v] of Object.entries(data || {})) args.push('-d', `${k}=${v}`);
        let out;
        try { out = run('stripe', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) {
            const err = new Error(String(e.stderr || e.stdout || e.message).replace(/(sk|rk|pk)_(test|live)_[A-Za-z0-9]+/g, '<clé>').slice(0, 300));
            err.code = 'cli_error'; throw err;
        }
        const body = JSON.parse(out.slice(out.indexOf('{')));
        if (body.error) { const err = new Error(body.error.message); err.code = body.error.code; err.type = body.error.type; throw err; }
        return body;
    };
    return {
        accounts: {
            retrieve: async () => call('get', '/v1/account'),
            listPersons: async (id, params = {}) => call('get', `/v1/accounts/${id}/persons`, { limit: params.limit || 20 }),
            update: async (id, params) => call('post', `/v1/accounts/${id}`, Object.fromEntries(Object.entries(params.company || {}).map(([k, v]) => [`company[${k}]`, v])))
        }
    };
}

async function main(argv = process.argv.slice(2), stripe = null) {
    const [cmd] = argv;
    const client = stripe || loadStripeFromCli();
    if (cmd === 'readiness') {
        const state = await collect(client);
        assertSandbox(state.account);
        const r = report(state);
        console.log(JSON.stringify(r, null, 2));
        return r.verdict === 'PRÊTE' ? 0 : 3;
    }
    if (cmd === 'fix') {
        if (!argv.includes('--execute')) {
            const plan = await planFix(client);
            if (!plan.needed) { console.log('SIMULATION : aucune écriture — ' + plan.reason); return 0; }
            console.log('SIMULATION : écriture prévue sur ' + QA_PLATFORM_ACCOUNT + ' : company.owners_provided = true (aucune personne créée ni modifiée, aucun nom ni identité).');
            console.log('Pour exécuter après autorisation : node scripts/qa/stripe-platform-kyc.js fix --execute --i-confirm ' + QA_PLATFORM_ACCOUNT);
            return 0;
        }
        const i = argv.indexOf('--i-confirm');
        const out = await executeFix(client, i >= 0 ? argv[i + 1] : '');
        if (out.stripeError) { console.log('REFUSÉ par Stripe (aucun effet) : ' + out.stripeError + '\nÀ faire dans le Dashboard du sandbox (Stripe : « pour mettre à jour votre propre compte, utilisez le Dashboard »).'); return 4; }
        if (!out.executed) { console.log('aucune écriture — ' + out.plan.reason); return 0; }
        console.log(JSON.stringify(out.after, null, 2));
        return out.after.verdict === 'PRÊTE' ? 0 : 3;
    }
    console.error('usage : readiness | fix [--execute --i-confirm ' + QA_PLATFORM_ACCOUNT + ']');
    return 2;
}

if (require.main === module) main().then((c) => { process.exitCode = c; }, (e) => { console.error('refusé : ' + String(e.message).replace(/(sk|rk|pk)_(test|live)_[A-Za-z0-9]+/g, '<clé>')); process.exitCode = 1; });
module.exports = { loadStripeFromCli, QA_PLATFORM_ACCOUNT, summarizePerson, readinessVerdict, report, planFix, executeFix, main };
