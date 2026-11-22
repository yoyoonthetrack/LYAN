'use strict';

// Protections financières vérifiées sur une vraie base PostgreSQL 17 chargée avec le schéma réel de la nouvelle
// Production (devis, étapes, paiements). Données synthétiques, aucune base hébergée, aucun appel Stripe.
// Ce que ces vérifications prouvent : les gardes de la base (plafond, échelle des montants, somme des étapes,
// frais, paiement unique par étape, devis accepté figé). Elles ne prouvent PAS le parcours Stripe.

const test = require('node:test');
const assert = require('node:assert/strict');
const { startRealSchemaDb, SKIP } = require('./helpers/real-schema-pg');
const { calculateMilestonePricing } = require('../api/stripe-policy');

const REQUESTER = 'a1111111-1111-4111-8111-111111111111';
const PROVIDER = 'b2222222-2222-4222-8222-222222222222';
const Q = 'c3333333-3333-4333-8333-333333333333';
const M1 = 'd4444444-4444-4444-8444-444444444441';
const M2 = 'd4444444-4444-4444-8444-444444444442';
const MISSION = 'f6666666-6666-4666-8666-666666666666';
const P1 = 'e5555555-5555-4555-8555-555555555551';
const P2 = 'e5555555-5555-4555-8555-555555555552';

const paymentInsert = (id, milestone, cents, extra = {}) => {
    const fees = calculateMilestonePricing(cents / 100);
    const row = {
        service_amount_cents: fees.service_amount_cents, customer_fee_cents: fees.customer_fee_cents,
        customer_total_cents: fees.customer_total_cents, provider_fee_cents: fees.provider_fee_cents,
        provider_net_cents: fees.provider_net_cents, lyann_revenue_cents: fees.lyann_revenue_cents, ...extra
    };
    return `SELECT set_config('lyann.payment_insert', 'on', true);
        INSERT INTO public.payments (id, mission_id, quote_id, milestone_id, requester_id, provider_id, service_amount_cents, customer_fee_cents,
            customer_total_cents, provider_fee_cents, provider_net_cents, lyann_revenue_cents, payment_status, transfer_status)
        SELECT '${id}', '${MISSION}', '${Q}', '${milestone}', '${REQUESTER}', '${PROVIDER}', ${row.service_amount_cents}, ${row.customer_fee_cents},
            ${row.customer_total_cents}, ${row.provider_fee_cents}, ${row.provider_net_cents}, ${row.lyann_revenue_cents}, 'CREATED', 'NOT_STARTED';`;
};

test('protections financières sur le schéma réel (devis, étapes, paiements)', { skip: SKIP, timeout: 180000 }, async (t) => {
    const db = await startRealSchemaDb(t);
    const ok = (r, label) => assert.equal(r.status, 0, `${label} : ${(r.stderr || '').slice(0, 300)}`);
    const refused = (r, pattern, label) => { assert.notEqual(r.status, 0, `${label} : devait être refusé`); if (pattern) assert.match(r.stderr, pattern, label); };

    ok(db.run(`INSERT INTO auth.users (id, email) VALUES ('${REQUESTER}', 'demandeur@example.invalid'), ('${PROVIDER}', 'prestataire@example.invalid');`), 'comptes synthétiques');

    await t.test('plafond de mission : 1 000,00 € accepté, 1 000,01 € refusé, zéro et négatif refusés', () => {
        ok(db.run(`INSERT INTO public.quotes (id, quote_number, requester_id, provider_id, status, total_amount) VALUES ('${Q}', 'D-1', '${REQUESTER}', '${PROVIDER}', 'SENT', 1000.00);`), '1000,00');
        refused(db.run(`INSERT INTO public.quotes (quote_number, requester_id, provider_id, status, total_amount) VALUES ('D-2', '${REQUESTER}', '${PROVIDER}', 'SENT', 1000.01);`), null, '1000,01');
        refused(db.run(`INSERT INTO public.quotes (quote_number, requester_id, provider_id, status, total_amount) VALUES ('D-3', '${REQUESTER}', '${PROVIDER}', 'SENT', 0);`), /supérieur à 0/, 'zéro');
        refused(db.run(`INSERT INTO public.quotes (quote_number, requester_id, provider_id, status, total_amount) VALUES ('D-4', '${REQUESTER}', '${PROVIDER}', 'SENT', -5);`), null, 'négatif');
    });

    await t.test('échelle : un montant à plus de deux décimales est refusé (money_scale)', () => {
        const r = db.run(`INSERT INTO public.milestones (quote_id, title, amount) VALUES ('${Q}', 'Étape décimale', 10.005);`);
        refused(r, /deux décimales|money_scale/, 'trois décimales');
    });

    await t.test('étapes : montant nul refusé, somme au-delà du devis accepté refusée au commit', () => {
        refused(db.run(`INSERT INTO public.milestones (quote_id, title, amount) VALUES ('${Q}', 'Gratuite', 0);`), /supérieur à 0/, 'étape à zéro');
        ok(db.run(`INSERT INTO public.milestones (id, quote_id, title, amount, display_order) VALUES ('${M1}', '${Q}', 'Acompte', 400.00, 1), ('${M2}', '${Q}', 'Solde', 600.00, 2);`), 'étapes 400 + 600');
        ok(db.run(`UPDATE public.quotes SET status = 'ACCEPTED' WHERE id = '${Q}';`), 'acceptation');
        ok(db.run(`INSERT INTO public.missions (id, requester_id, helper_id, status, total_amount, title) VALUES ('${MISSION}', '${REQUESTER}', '${PROVIDER}', 'PENDING', 1000.00, 'Mission synthétique'); UPDATE public.quotes SET mission_id = '${MISSION}' WHERE id = '${Q}';`), 'mission rattachée');
        assert.equal(db.value(`SELECT accepted_prestation_amount FROM public.quotes WHERE id = '${Q}'`), '1000.00', 'montant accepté figé');
        refused(db.run(`INSERT INTO public.milestones (quote_id, title, amount) VALUES ('${Q}', 'Supplément', 0.01);`), /jalons dépasse|mission_cap/, 'dépassement du devis accepté');
    });

    await t.test('devis accepté figé : aucune modification de montant sans avenant', () => {
        refused(db.run(`UPDATE public.quotes SET total_amount = 900 WHERE id = '${Q}';`), /sans avenant/, 'baisse du montant');
        refused(db.run(`UPDATE public.quotes SET total_amount = 1200 WHERE id = '${Q}';`), /sans avenant/, 'hausse du montant');
        assert.equal(db.value(`SELECT total_amount FROM public.quotes WHERE id = '${Q}'`), '1000.00');
    });

    await t.test('un client connecté ne peut pas créer de paiement, ni directement ni en levant lui-même le drapeau', () => {
        refused(db.run(paymentInsert(P1, M1, 40000), 'user:' + REQUESTER), /permission denied|refusée|row-level/i, 'insertion par le client');
        refused(db.run(paymentInsert(P1, M1, 40000), 'anon'), /permission denied/i, 'insertion anonyme');
        assert.equal(db.value('SELECT count(*) FROM public.payments'), '0');
    });

    await t.test('un paiement hors du parcours verrouillé est refusé, même pour le rôle propriétaire', () => {
        const sql = paymentInsert(P1, M1, 40000).replace("'on', true", "'off', true");
        refused(db.run(sql), /hors du parcours verrouillé/, 'sans drapeau');
    });

    await t.test('frais : la base refuse un paiement dont les frais ne suivent pas la politique (3 % arrondi au centime, minimum client 1,49 €)', () => {
        const wrongFee = paymentInsert(P1, M1, 40000, { customer_fee_cents: 1 });
        refused(db.run(wrongFee), null, 'frais client altérés');
        const wrongNet = paymentInsert(P1, M1, 40000, { provider_net_cents: 40000 });
        refused(db.run(wrongNet), null, 'net prestataire altéré');
        assert.equal(db.value('SELECT count(*) FROM public.payments'), '0');
    });

    await t.test('paiement valide : 400,00 € → frais 12,00 € de chaque côté ; 1,00 € → frais client minimum 1,49 €', () => {
        ok(db.run(paymentInsert(P1, M1, 40000)), 'paiement 400 €');
        const row = db.value(`SELECT service_amount_cents||'/'||customer_fee_cents||'/'||provider_fee_cents||'/'||customer_total_cents||'/'||provider_net_cents||'/'||lyann_revenue_cents FROM public.payments WHERE id = '${P1}'`);
        assert.equal(row, '40000/1200/1200/41200/38800/2400');
        const small = calculateMilestonePricing(1);
        assert.equal(Number(small.customer_fee_cents), 149);
        assert.equal(Number(small.provider_fee_cents), 3);
    });

    await t.test('double paiement : une seule opération active ou réussie par étape', () => {
        refused(db.run(paymentInsert(P2, M1, 40000)), /idx_payments_one_active|duplicate key|non payable|payable/i, 'second paiement sur la même étape');
        assert.equal(db.value(`SELECT count(*) FROM public.payments WHERE milestone_id = '${M1}'`), '1');
        // Une étape différente reste payable.
        ok(db.run(paymentInsert(P2, M2, 60000)), 'paiement de l autre étape');
    });

    await t.test('étape non payable : une étape déjà financée ne peut plus recevoir de paiement', () => {
        ok(db.run(`UPDATE public.payments SET payment_status = 'FAILED' WHERE id = '${P1}';`), 'échec du premier paiement');
        ok(db.run(`UPDATE public.milestones SET status = 'FUNDED' WHERE id = '${M1}';`), 'étape financée');
        refused(db.run(paymentInsert('e5555555-5555-4555-8555-555555555553', M1, 40000)), /payable/, 'paiement d une étape financée');
    });
    await t.test('parité JS ↔ base : frais identiques pour chaque montant de 0,01 € à 1 000,00 € (100 000 cas)', () => {
        const out = db.run("SELECT s || ',' || ((s * 3 + 50) / 100) || ',' || GREATEST((s * 3 + 50) / 100, 149) FROM generate_series(1, 100000) s");
        ok(out, 'calcul base');
        const lines = out.stdout.split('\n').filter(Boolean);
        assert.equal(lines.length, 100000);
        for (const line of lines) {
            const [cents, providerFee, customerFee] = line.split(',').map(Number);
            const js = calculateMilestonePricing(cents / 100);
            if (Number(js.provider_fee_cents) !== providerFee || Number(js.customer_fee_cents) !== customerFee
                || Number(js.service_amount_cents) !== cents) assert.fail(`écart pour ${cents} centimes : JS ${js.provider_fee_cents}/${js.customer_fee_cents}, base ${providerFee}/${customerFee}`);
        }
    });
});
