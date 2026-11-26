'use strict';

// KYC de la plateforme du sandbox QA : lecture seule par défaut, correction limitée à company.owners_provided, aucune personne créée.
// Faux client Stripe uniquement : aucun appel réseau.

const test = require('node:test');
const assert = require('node:assert/strict');
const kyc = require('../scripts/qa/stripe-platform-kyc');

const QA = kyc.QA_PLATFORM_ACCOUNT;
const OWNER = { id: 'person_1', first_name: 'X', last_name: 'Y', dob: { year: 1990 }, address: { line1: 'a' }, email: 'e@example.test', id_number_provided: true, verification: { status: 'verified' },
    relationship: { owner: true, representative: true, percent_ownership: 100 }, requirements: { currently_due: [] } };
const BLOCKED = (over = {}) => ({
    id: QA, charges_enabled: false, payouts_enabled: false, capabilities: { card_payments: 'inactive', transfers: 'inactive' }, company: { owners_provided: false },
    requirements: { disabled_reason: 'requirements.past_due', currently_due: ['owners.first_name', 'owners.last_name'], past_due: ['owners.first_name', 'owners.last_name'], eventually_due: [], errors: [{ code: 'verification_missing_owners' }] }, ...over
});
const READY = () => ({ id: QA, charges_enabled: true, payouts_enabled: true, capabilities: { card_payments: 'active', transfers: 'active' }, company: { owners_provided: true }, requirements: { disabled_reason: null, currently_due: [], past_due: [], eventually_due: [], errors: [] } });

function fake({ account = BLOCKED(), persons = [OWNER], updateError = null, afterUpdate = null } = {}) {
    const calls = [];
    let current = account;
    return {
        calls,
        accounts: {
            retrieve: async () => current,
            listPersons: async () => ({ data: persons }),
            update: async (id, params) => { calls.push({ id, params }); if (updateError) throw updateError; if (afterUpdate) current = afterUpdate; return current; },
            createPerson: async () => { throw new Error('INTERDIT : création de personne'); }
        }
    };
}
const silence = async (fn) => { const log = console.log; const out = []; console.log = (...a) => out.push(a.join(' ')); try { return { code: await fn(), out: out.join('\n') }; } finally { console.log = log; } };

test('diagnostic : propriétaire complet + owners_provided=false => cause = confirmation des propriétaires', () => {
    const state = { account: BLOCKED(), persons: [kyc.summarizePerson(OWNER)] };
    const v = kyc.readinessVerdict(state);
    assert.equal(v.ready, false);
    assert.equal(v.cause, 'owners_provided_not_confirmed');
    assert.match(v.action, /company\.owners_provided/);
});

test('diagnostic : propriétaire incomplet ou autres exigences => aucune correction automatique', async () => {
    const incomplete = { ...OWNER, first_name: null };
    assert.equal(kyc.readinessVerdict({ account: BLOCKED(), persons: [kyc.summarizePerson(incomplete)] }).cause, 'owner_data_missing');
    const plan = await kyc.planFix(fake({ persons: [incomplete] }));
    assert.equal(plan.needed, false);
    const other = BLOCKED({ requirements: { disabled_reason: 'requirements.past_due', currently_due: ['business_profile.url'], past_due: ['business_profile.url'], errors: [] } });
    assert.equal((await kyc.planFix(fake({ account: other }))).needed, false);
    assert.equal(kyc.readinessVerdict({ account: READY(), persons: [] }).ready, true);
});

test('simulation par défaut : aucune écriture, un seul champ annoncé', async () => {
    const stripe = fake();
    const r = await silence(() => kyc.main(['fix'], stripe));
    assert.equal(r.code, 0);
    assert.equal(stripe.calls.length, 0);
    assert.match(r.out, /company\.owners_provided = true/);
    assert.match(r.out, /aucune personne créée/);
});

test('exécution : exige --i-confirm avec l\'identifiant exact ; écrit uniquement company.owners_provided=true ; relit ensuite', async () => {
    for (const wrong of ['', 'acct_1U1RkJLqYzmscXLu', 'acct_other']) {
        const stripe = fake();
        await assert.rejects(() => kyc.main(['fix', '--execute', '--i-confirm', wrong], stripe), /confirmation absente ou erronée/);
        assert.equal(stripe.calls.length, 0);
    }
    const stripe = fake({ afterUpdate: READY() });
    const r = await silence(() => kyc.main(['fix', '--execute', '--i-confirm', QA], stripe));
    assert.equal(r.code, 0);
    assert.deepEqual(stripe.calls, [{ id: QA, params: { company: { owners_provided: true } } }]);
    assert.match(r.out, /"verdict": "PRÊTE"/);
});

test('Stripe refuse la mise à jour de son propre compte : aucun effet, erreur lisible, action Dashboard indiquée', async () => {
    const stripe = fake({ updateError: Object.assign(new Error('You cannot update your own account sk_test_51ABCDEF'), { code: 'parameter_invalid_empty' }) });
    const r = await silence(() => kyc.main(['fix', '--execute', '--i-confirm', QA], stripe));
    assert.equal(r.code, 4);
    assert.match(r.out, /REFUSÉ par Stripe/);
    assert.doesNotMatch(r.out, /sk_test_51ABCDEF/);
    assert.match(r.out, /Dashboard/);
});

test('refus d\'un autre compte (historique) même en lecture seule', async () => {
    const historic = fake({ account: { ...BLOCKED(), id: 'acct_1U1RkJLqYzmscXLu' } });
    await assert.rejects(() => kyc.main(['readiness'], historic), /ne correspond pas au sandbox QA/);
    await assert.rejects(() => kyc.main(['fix', '--execute', '--i-confirm', QA], historic), /ne correspond pas au sandbox QA/);
    assert.equal(historic.calls.length, 0);
});

test('aucune donnée personnelle ni secret dans le rapport de préparation', async () => {
    const r = await silence(() => kyc.main(['readiness'], fake()));
    assert.equal(r.code, 3);
    assert.doesNotMatch(r.out, /@example\.test|"first_name":|"last_name":|sk_test_/);
});

test('le script n\'appelle jamais la création de personne ni de PaymentIntent', () => {
    const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'scripts', 'qa', 'stripe-platform-kyc.js'), 'utf8');
    assert.doesNotMatch(src.replace(/^\s*(\/\/|\*|\/\*).*$/gm, ''), /createPerson|persons\.create|paymentIntents|payment_intents|\/persons['`"]\s*,\s*\{?\s*(post|POST)/);
    assert.match(src, /company\[\$\{k\}\]/);
});
