'use strict';

// Retour arrière de la migration 110 sur PostgreSQL réel : la base retrouve le schéma d'avant (sans versionnement) et le serveur
// actuel continue de fonctionner à 3 % + 3 % (compatibilité avant/après migration). Aucun projet hébergé.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { findPgBin } = require('./helpers/pg-bin');

const POSTGREST = process.env.LYANN_POSTGREST_BIN || path.join(os.homedir(), '.lyann-qa', 'bin', 'postgrest');
const SKIP = !findPgBin() ? 'PostgreSQL 17 absent' : !fs.existsSync(POSTGREST) ? 'PostgREST absent (docs/QA_LOCAL_STACK.md)' : false;
const ROOT = path.join(__dirname, '..');

test('migration 110 : retour arrière propre, serveur compatible sans la migration', { skip: SKIP, timeout: 600000 }, async (t) => {
    const { setupJourney } = require('../scripts/qa/lib/journey');
    const j = await setupJourney();
    t.after(() => j.stop());
    const { A, B, stub, stack, post, webhook, intentEvent, deal, connect } = j;
    connect(B.user.id, true);
    const sql = (text) => stack.db.query(text);

    await t.test('après migration (inerte) : 180 € = 185,40 €', async () => {
        const d = await deal('Avant retour', [{ title: 'Prestation', description: 'x', amount: 180, percentage: 100 }]);
        const i = await post('/v1/payments/create-milestone-intent', A.token, { milestone_id: d.milestoneId });
        assert.equal(i.status, 200);
        assert.equal(i.body.amounts.customer_total_cents, 18540);
    });

    await t.test('retour arrière : colonnes, tables et fonctions de la 110 disparaissent', async () => {
        sql(fs.readFileSync(path.join(ROOT, '110_fee_policy_versioning_rollback.sql'), 'utf8'));
        assert.equal(stack.db.value("SELECT count(*) FROM information_schema.columns WHERE table_name IN ('quotes','payments') AND column_name = 'fee_policy_version'"), '0');
        assert.equal(stack.db.value("SELECT count(*) FROM information_schema.tables WHERE table_name IN ('fee_policies','fee_policy_settings')"), '0');
        assert.equal(stack.db.value("SELECT count(*) FROM pg_proc WHERE proname IN ('lyann_active_fee_policy','lyann_fee_pricing','lyann_fee_provider_percent')"), '0');
    });

    await t.test('sans la migration, le serveur actuel paie toujours au tarif historique (3 % + 3 %)', async () => {
        const d = await deal('Après retour', [{ title: 'Prestation', description: 'x', amount: 180, percentage: 100 }]);
        const i = await post('/v1/payments/create-milestone-intent', A.token, { milestone_id: d.milestoneId });
        assert.equal(i.status, 200, JSON.stringify(i.body));
        assert.equal(i.body.amounts.customer_total_cents, 18540);
        assert.equal(i.body.amounts.provider_net_cents, 17460);
        assert.equal(stub.intent(i.body.payment_intent_id).amount, 18540);
        stub.pay(i.body.payment_intent_id);
        assert.equal((await webhook(intentEvent('payment_intent.succeeded', i.body.payment_intent_id))).status, 200);
        assert.equal(stack.db.value(`SELECT payment_status FROM public.payments WHERE milestone_id = '${d.milestoneId}'`), 'SUCCEEDED');
    });

    await t.test('réapplication de la migration : idempotente et sans effet sur les lignes existantes', async () => {
        const before = stack.db.rows('SELECT id, customer_total_cents FROM public.payments ORDER BY id');
        sql(fs.readFileSync(path.join(ROOT, '110_fee_policy_versioning.sql'), 'utf8'));
        sql(fs.readFileSync(path.join(ROOT, '110_fee_policy_versioning.sql'), 'utf8'));
        assert.deepEqual(stack.db.rows('SELECT id, customer_total_cents FROM public.payments ORDER BY id'), before);
        assert.equal(stack.db.value("SELECT count(*) FROM public.payments WHERE fee_policy_version <> 'v1_3_3'"), '0');
        assert.equal(stack.db.value('SELECT active_version FROM public.fee_policy_settings'), 'v1_3_3');
    });
});
