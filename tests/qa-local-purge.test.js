'use strict';

// Réversibilité du périmètre QA : après un parcours financier complet (annonce, devis, paiement Stripe doublé, jalon financé),
// la purge supprime exactement les comptes marqués lyann_qa et leurs dépendances, et rien d'autre.
// Base réelle (schéma de la nouvelle Production), local et jetable. Ignoré si PostgreSQL 17 ou PostgREST sont absents.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { findPgBin } = require('./helpers/pg-bin');

const POSTGREST = process.env.LYANN_POSTGREST_BIN || path.join(os.homedir(), '.lyann-qa', 'bin', 'postgrest');
const SKIP = !findPgBin() ? 'PostgreSQL 17 absent' : !fs.existsSync(POSTGREST) ? 'PostgREST absent (docs/QA_LOCAL_STACK.md)' : false;
const PURGE = path.join(__dirname, '..', 'scripts', 'sql', 'production-qa-purge.sql');

test('purge QA : simulation sans effet, exécution limitée au périmètre, comptes alors supprimables', { skip: SKIP, timeout: 240000 }, async (t) => {
    const { setupJourney } = require('../scripts/qa/lib/journey');
    const j = await setupJourney();
    t.after(() => j.stop());
    const { stack, A, B, C, post, webhook, intentEvent, deal, connect, stub } = j;
    const db = stack.db;

    // Un propriétaire administrateur et un utilisateur hors périmètre (C) avec ses propres données, comme sur l'hébergé.
    const owner = stack.createUser({ email: stack.ownerEmail, password: null, provider: 'google' });
    const grant = path.join(os.tmpdir(), `lyann-purge-grant-${process.pid}.sql`);
    fs.writeFileSync(grant, `SET lyann.allow_owner_grant='on';\nSET lyann.owner_email='${stack.ownerEmail}';\nSET lyann.owner_user_id='${owner.id}';\n${fs.readFileSync(path.join(__dirname, '..', 'scripts', 'sql', 'production-grant-owner.sql'), 'utf8')}`);
    assert.equal(db.applyFile(grant).status, 0);
    fs.rmSync(grant, { force: true });
    const outside = (await C.client.from('requests').insert({
        requester_id: C.user.id, visibility: 'PUBLIC', title: 'Annonce hors périmètre', description: 'Doit survivre à la purge', category: 'Jardinage',
        location: 'Le Gosier', urgency: 'Normale', status: 'OPEN', price_mode: 'QUOTE', date_mode: 'FLEXIBLE'
    }).select('id').single()).data;

    // Marquage : exactement ce que fait create-qa-accounts.js (account_origin) sur les deux comptes QA.
    for (const u of [A, B]) {
        db.query(`UPDATE auth.users SET raw_user_meta_data = raw_user_meta_data || '{"account_origin":"lyann_qa"}'::jsonb WHERE id = '${u.user.id}'`);
    }

    // Parcours financier complet entre A et B (le paiement est financé par un webhook signé).
    connect(B.user.id, true);
    const d = await deal('QA purge');
    const intent = await post('/v1/payments/create-milestone-intent', A.token, { milestone_id: d.milestoneId });
    assert.equal(intent.status, 200);
    stub.pay(intent.body.payment_intent_id);
    assert.equal((await webhook(intentEvent('payment_intent.succeeded', intent.body.payment_intent_id))).status, 200);
    assert.equal(Number(db.value('SELECT count(*) FROM public.payments')), 1);

    const snapshot = () => ({
        users: db.value('SELECT count(*) FROM auth.users'),
        requests: db.value('SELECT count(*) FROM public.requests'),
        payments: db.value('SELECT count(*) FROM public.payments'),
        outside: db.value(`SELECT count(*) FROM public.requests WHERE id = '${outside.id}' AND title = 'Annonce hors périmètre'`),
        admins: db.value('SELECT count(*) FROM public.admin_members'),
        ownerProfile: db.value(`SELECT count(*) FROM public.profiles WHERE id = '${owner.id}'`),
        otherProfile: db.value(`SELECT count(*) FROM public.profiles WHERE id = '${C.user.id}'`)
    });
    const before = snapshot();

    await t.test('un compte QA ne peut pas être supprimé directement : les protections (messages, paiement) le retiennent', async () => {
        const r = db.run(`DELETE FROM auth.users WHERE id = '${A.user.id}'`);
        assert.notEqual(r.status, 0);
        assert.match(String(r.stderr), /messages update is limited|foreign key/i);
        assert.deepEqual(snapshot(), before);
    });

    await t.test('historique financier : un paiement non soldé bloque la purge, en simulation comme en exécution, sans rien changer', async () => {
        for (const vars of [{}, { execute: 'on' }, { execute: 'on', financial_ack: 'on' }]) {
            const r = db.applyFileWith(PURGE, vars);
            assert.notEqual(r.status, 0, JSON.stringify(vars));
            assert.match(String(r.stderr), /non soldé/);
            assert.deepEqual(snapshot(), before);
        }
    });

    // Paiement soldé : encaissé puis transféré (état final d'un parcours terminé).
    db.query(`UPDATE public.payments SET payment_status = 'SUCCEEDED', transfer_status = 'TRANSFERRED'`);

    await t.test('simulation : détaille le périmètre, signale l\'historique financier et ne change rien', async () => {
        const r = db.applyFileWith(PURGE, {});
        assert.equal(r.status, 0, String(r.stderr));
        assert.match(String(r.stderr), /SIMULATION/);
        assert.match(String(r.stderr), /périmètre payments : 1 ligne/);
        assert.match(String(r.stderr), /historique financier : 1 paiement/);
        assert.deepEqual(snapshot(), before);
    });

    await t.test('exécution sans accusé de registre : refusée, rien ne change', async () => {
        const r = db.applyFileWith(PURGE, { execute: 'on' });
        assert.notEqual(r.status, 0);
        assert.match(String(r.stderr), /export-qa-ledger/);
        assert.deepEqual(snapshot(), before);
    });

    await t.test('exécution avec accusé : seuls les comptes QA et leurs dépendances disparaissent', async () => {
        const r = db.applyFileWith(PURGE, { execute: 'on', financial_ack: 'on' });
        assert.equal(r.status, 0, String(r.stderr));
        const after = snapshot();
        assert.equal(after.payments, '0');
        assert.equal(Number(after.users), Number(before.users) - 2);
        assert.equal(after.outside, '1', 'l annonce hors périmètre est intacte');
        assert.equal(after.admins, before.admins);
        assert.equal(after.ownerProfile, '1');
        assert.equal(after.otherProfile, '1');
        assert.equal(Number(after.requests), 1, 'seule l annonce hors périmètre subsiste');
        assert.equal(db.value(`SELECT count(*) FROM auth.users WHERE raw_user_meta_data ->> 'account_origin' = 'lyann_qa'`), '0');
    });

    await t.test('une seconde exécution est sans effet', async () => {
        const r = db.applyFileWith(PURGE, { execute: 'on' });
        assert.equal(r.status, 0, String(r.stderr));
        assert.match(String(r.stderr), /aucun compte QA/);
    });
});

test('purge QA : refuse un compte du périmètre qui serait administrateur', { skip: SKIP, timeout: 120000 }, async (t) => {
    const { setupJourney } = require('../scripts/qa/lib/journey');
    const j = await setupJourney();
    t.after(() => j.stop());
    const { stack, A } = j;
    stack.db.query(`UPDATE auth.users SET raw_user_meta_data = raw_user_meta_data || '{"account_origin":"lyann_qa"}'::jsonb WHERE id = '${A.user.id}'`);
    stack.db.query(`INSERT INTO public.admin_members(user_id, role_id, status) SELECT '${A.user.id}', id, 'ACTIVE' FROM public.admin_roles WHERE code = 'OWNER'`);
    const r = stack.db.applyFileWith(PURGE, { execute: 'on' });
    assert.notEqual(r.status, 0);
    assert.match(String(r.stderr), /administrateur/);
    assert.equal(stack.db.value(`SELECT count(*) FROM auth.users WHERE id = '${A.user.id}'`), '1');
});
