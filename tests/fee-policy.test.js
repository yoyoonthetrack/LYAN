'use strict';

// Politique tarifaire versionnée : règles pures (sans base). Les preuves sur PostgreSQL réel sont dans
// fee-policy-v2-journey.test.js et fee-policy-rollback.test.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const feePolicy = require('../fee-policy');
const { calculateMilestonePricing } = require('../api/stripe-policy');
const { computeSettlement } = require('../api/dispute-settlement');
const ui = require('../finance-policy-ui');

const root = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const plain = (pricing) => Object.fromEntries(Object.entries(pricing).filter(([k]) => k !== 'fee_policy_version').map(([k, v]) => [k, Number(v)]));

test('180 € en 5 % + 5 % : 9,00 € de frais, 189,00 € à payer, 9,00 € de commission Lyanneur, 171,00 € nets, 18,00 € bruts', () => {
    assert.deepEqual(feePolicy.calculate(18000, 'v2_5_5'), {
        fee_policy_version: 'v2_5_5', service_amount_cents: 18000, customer_fee_cents: 900, customer_total_cents: 18900,
        provider_fee_cents: 900, provider_net_cents: 17100, lyann_revenue_cents: 1800, customer_minimum_applied: false
    });
});

test('180 € en 3 % + 3 % reste 185,40 € : l’historique ne bouge pas', () => {
    const c = feePolicy.calculate(18000, 'v1_3_3');
    assert.equal(c.customer_total_cents, 18540);
    assert.equal(c.provider_net_cents, 17460);
    assert.equal(c.lyann_revenue_cents, 1080);
    assert.deepEqual(feePolicy.calculate(18000, undefined), c, 'sans version = v1_3_3');
    assert.deepEqual(feePolicy.calculate(18000, null), c);
    assert.deepEqual(feePolicy.calculate(18000, ''), c);
});

test('une version inconnue est refusée, jamais devinée', () => {
    assert.equal(feePolicy.find('v9_9_9'), null);
    assert.throws(() => feePolicy.calculate(18000, 'v9_9_9'), (e) => e.code === 'FEE_POLICY_UNKNOWN');
    assert.throws(() => calculateMilestonePricing('180', 'v9_9_9'), (e) => e.code === 'FEE_POLICY_UNKNOWN');
    assert.equal(ui.forecastMilestoneCharge(180, 'v9_9_9'), null, 'l’interface n’invente aucun montant');
    assert.equal(computeSettlement({ service_amount_cents: 18000, customer_fee_cents: 900, customer_total_cents: 18900, provider_fee_cents: 900, provider_net_cents: 17100, fee_policy_version: 'v9_9_9' }, 70).code, 'FEE_POLICY_UNKNOWN');
});

test('les politiques sont figées : impossible de les modifier en mémoire', () => {
    assert.throws(() => { 'use strict'; feePolicy.find('v2_5_5').providerPercent = 9; }, TypeError);
    assert.equal(feePolicy.find('v2_5_5').providerPercent, 5);
});

test('minimum de 1,49 € conservé : en 5 %, il s’applique jusqu’à 29,69 € et la retenue Lyanneur reste proportionnelle', () => {
    const cases = [[1, 149, 0], [100, 149, 5], [500, 149, 25], [2969, 149, 148], [2970, 149, 149], [2989, 149, 149], [2990, 150, 150], [18000, 900, 900], [100000, 5000, 5000]];
    for (const [service, customerFee, providerFee] of cases) {
        const c = feePolicy.calculate(service, 'v2_5_5');
        assert.equal(c.customer_fee_cents, customerFee, 'frais demandeur ' + service);
        assert.equal(c.provider_fee_cents, providerFee, 'retenue Lyanneur ' + service);
    }
    assert.equal(feePolicy.calculate(2969, 'v2_5_5').customer_minimum_applied, true);
    assert.equal(feePolicy.calculate(2970, 'v2_5_5').customer_minimum_applied, false, 'à 29,70 € le taux atteint le minimum');
});

test('invariants de 0,01 € à 2 000 € pour chaque version : arrondi au demi-centime, aucun centime perdu', () => {
    for (const version of Object.keys({ v1_3_3: 1, v2_5_5: 1 })) {
        const policy = feePolicy.find(version);
        for (let service = 1; service <= 200000; service += 1) {
            const p = feePolicy.calculate(service, version);
            const diff = p.provider_fee_cents * 100 - service * policy.providerPercent;
            assert.ok(diff > -50 && diff <= 50, `${version} arrondi retenue ${service}`);
            assert.ok(p.customer_fee_cents >= policy.customerMinimumCents);
            assert.equal(p.customer_total_cents, service + p.customer_fee_cents);
            assert.equal(p.provider_net_cents + p.provider_fee_cents, service);
            assert.equal(p.lyann_revenue_cents, p.customer_total_cents - p.provider_net_cents);
            assert.ok(p.provider_net_cents >= 0);
        }
    }
});

test('serveur, interface et règles donnent les mêmes centimes pour chaque version (0,01 € à 1 500 €)', () => {
    for (const version of ['v1_3_3', 'v2_5_5']) {
        for (let service = 1; service <= 150000; service += 1) {
            const server = plain(calculateMilestonePricing(BigInt(service), version));
            const rules = feePolicy.calculate(service, version);
            const client = ui.forecastMilestoneCharge(service / 100, version);
            assert.equal(server.customer_fee_cents, rules.customer_fee_cents);
            assert.equal(server.provider_fee_cents, rules.provider_fee_cents);
            assert.equal(client.customerFeeCents, rules.customer_fee_cents, `${version} ${service}`);
            assert.equal(client.customerTotalCents, rules.customer_total_cents);
            assert.equal(client.providerFeeCents, rules.provider_fee_cents);
            assert.equal(client.providerNetCents, rules.provider_net_cents);
            assert.equal(client.lyannRevenueCents, rules.lyann_revenue_cents);
        }
    }
});

test('plusieurs jalons : chaque jalon est arrondi seul, le total est la somme des jalons', () => {
    const quote = [{ amount: 180 }, { amount: 180 }, { amount: 240 }];
    const v2 = ui.forecastQuoteCharges(quote, 'v2_5_5');
    assert.equal(v2.customerFeeCents, 900 + 900 + 1200);
    assert.equal(v2.customerTotalCents, 60000 + 3000);
    assert.equal(v2.providerFeeCents, 3000);
    assert.equal(v2.providerNetCents, 57000);
    const v1 = ui.forecastQuoteCharges(quote, 'v1_3_3');
    assert.equal(v1.customerTotalCents, 60000 + 540 + 540 + 720, 'mission historique de 600 € : 618,00 €');
    assert.equal(v1.feePolicyVersion, 'v1_3_3');
    // Arrondi par jalon, pas sur la somme : trois fois 0,50 € = trois minimums.
    const small = ui.forecastQuoteCharges([{ amount: 0.5 }, { amount: 0.5 }, { amount: 0.5 }], 'v2_5_5');
    assert.equal(small.customerFeeCents, 3 * 149);
});

test('règlement de litige 0/100 et 70/30 : la retenue suit la politique du paiement et la somme est exacte', () => {
    for (const [version, pct, expected] of [
        ['v1_3_3', 100, { refund: 0, transfer: 17460, retained: 1080 }],
        ['v2_5_5', 100, { refund: 0, transfer: 17100, retained: 1800 }],
        ['v1_3_3', 0, { refund: 18540, transfer: 0, retained: 0 }],
        ['v2_5_5', 0, { refund: 18900, transfer: 0, retained: 0 }],
        ['v1_3_3', 70, { refund: 5400, transfer: 12222, retained: 918 }],
        ['v2_5_5', 70, { refund: 5400, transfer: 11970, retained: 1530 }]
    ]) {
        const c = feePolicy.calculate(18000, version);
        const plan = computeSettlement({ ...c, fee_policy_version: version }, pct);
        assert.equal(plan.ok, true, JSON.stringify(plan));
        assert.deepEqual({ refund: plan.refund_cents, transfer: plan.transfer_cents, retained: plan.retained_cents }, expected, `${version} ${pct}/${100 - pct}`);
        assert.equal(plan.refund_cents + plan.transfer_cents + plan.retained_cents, c.customer_total_cents);
        assert.equal(plan.fee_policy_version, version);
    }
});

test('le registre JavaScript est identique aux politiques semées par la migration 110', () => {
    const sql = root('110_fee_policy_versioning.sql');
    const seeds = [...sql.matchAll(/\(\s*'(v\d+_\d+_\d+)'\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/g)].map((m) => ({ version: m[1], customerPercent: Number(m[2]), providerPercent: Number(m[3]), customerMinimumCents: Number(m[4]) }));
    assert.ok(seeds.length >= 2, 'les deux politiques sont semées');
    for (const seed of seeds) assert.deepEqual({ ...feePolicy.find(seed.version) }, seed);
    assert.deepEqual(seeds.map((s) => s.version).sort(), ['v1_3_3', 'v2_5_5']);
    // La migration est inerte : la version active reste historique.
    assert.match(sql, /INSERT INTO public\.fee_policy_settings[\s\S]*'v1_3_3'/);
    assert.doesNotMatch(sql, /active_version\s*=\s*'v2_5_5'/);
});

test('aucun chemin de paiement n’appelle le calcul sans version, et aucun taux n’est codé en dur hors du registre', () => {
    const server = root('api/server.js');
    for (const call of server.match(/calculateMilestonePricing\([^)]*\)/g) || []) assert.match(call, /,\s*feePolicyVersion\)/, call);
    for (const call of server.match(/paymentAmountSnapshot\([^)]*\)/g) || []) {
        if (call === 'paymentAmountSnapshot(financials)') continue; // montants qui viennent d'être calculés avec la version du devis : ils la portent déjà
        assert.match(call, /feePolicyVersion/, call);
    }
    for (const file of ['api/stripe-policy.js', 'api/dispute-settlement.js', 'finance-policy-ui.js', 'chat-logic.js']) {
        const code = root(file);
        assert.doesNotMatch(code, /\*\s*0\.03\b|\*\s*0\.05\b|\* 3 \+ 50|\* 5 \+ 50|const\s+\w*COMMISSION\w*\s*=\s*[35]\b/, `${file} : taux codé en dur`);
    }
});

test('la migration d’activation ne touche que la version active, avec retour arrière', () => {
    const up = root('110_fee_policy_activate_v2_5_5.sql');
    const down = root('110_fee_policy_activate_v2_5_5_rollback.sql');
    assert.match(up, /UPDATE public\.fee_policy_settings/);
    assert.doesNotMatch(up, /UPDATE public\.(quotes|payments|milestones)|DELETE FROM|DROP /i, 'aucune ligne historique modifiée');
    assert.match(down, /UPDATE public\.fee_policy_settings/);
    assert.doesNotMatch(down, /UPDATE public\.(quotes|payments|milestones)|DELETE FROM|DROP /i);
});

test('textes tarifaires : « frais de protection », jamais présentés comme une prime d’assurance', () => {
    const copy = ['chat-logic.js', 'finance-policy-ui.js', 'pricing.html', 'how-it-works.html', 'payment-portal.html', 'legal.html']
        .map(root).join('\n');
    assert.doesNotMatch(copy, /prime d.assurance|assurance LYANN|frais d.assurance|couvert par une assurance/i);
    assert.match(copy, /Frais de protection LYANN/);
});

test('le rapprochement lit la politique du paiement : historique 3 % + 3 %, nouveau 5 % + 5 %, jamais croisés', () => {
    const { reconcilePayment } = require('../api/commission-reconciliation');
    const row = (version) => {
        const c = feePolicy.calculate(18000, version);
        return {
            fee_policy_version: version, service_amount_cents: 18000, customer_fee_cents: c.customer_fee_cents, customer_total_cents: c.customer_total_cents,
            provider_fee_cents: c.provider_fee_cents, provider_net_cents: c.provider_net_cents, lyann_revenue_cents: c.lyann_revenue_cents,
            amount_gross_cents: c.customer_total_cents, amount_platform_fee_cents: c.lyann_revenue_cents, amount_provider_net_cents: c.provider_net_cents
        };
    };
    for (const [version, total, revenue] of [['v1_3_3', 18540, 1080], ['v2_5_5', 18900, 1800]]) {
        const payment = row(version);
        const charge = { amount: total, currency: 'eur', amount_refunded: 0, application_fee_amount: null };
        const r = reconcilePayment({ payment, charge, balanceTransaction: { amount: total, fee: 609, net: total - 609, fee_details: [{ type: 'stripe_fee', amount: 609 }] }, refunds: [] });
        assert.equal(r.ok, true, JSON.stringify(r.checks.filter((c) => !c.ok)));
        assert.equal(r.fee_policy_version, version);
        assert.equal(r.breakdown.gross_commission_cents, revenue);
    }
    // Un paiement 5 % étiqueté v1_3_3 (ou l'inverse) est signalé comme non conforme.
    const crossed = { ...row('v2_5_5'), fee_policy_version: 'v1_3_3' };
    assert.equal(reconcilePayment({ payment: crossed }).ok, false);
    // Une ligne sans version est lue comme historique ; une version inconnue est refusée.
    const legacy = row('v1_3_3'); delete legacy.fee_policy_version;
    assert.equal(reconcilePayment({ payment: legacy }).ok, true);
    assert.equal(reconcilePayment({ payment: { ...row('v1_3_3'), fee_policy_version: 'v9_9_9' } }).ok, false);
});

test('le Lyanneur voit commission et net avant d’envoyer un prix, sans montant inventé si la politique est inconnue', () => {
    const chat = root('chat-logic.js');
    const block = chat.slice(chat.indexOf('async function activeFeePolicyVersion'), chat.indexOf("dpAmountInput.addEventListener('input'"));
    assert.match(block, /rpc\('lyann_active_fee_policy'\)/, 'la politique vient du serveur');
    assert.match(block, /forecastMilestoneCharge\(typed, version\)/);
    assert.match(block, /Commission LYANN/);
    assert.match(block, /Net prévu pour vous/);
    assert.match(block, /return null;[\s\S]*return null;/, 'échec réseau ou migration absente : aucune valeur affichée');
    assert.doesNotMatch(block, /\* 0\.0|\* 3\b|\* 5\b/, 'aucun taux codé en dur');
    // Les pages qui portent le formulaire chargent le registre avant la logique du chat.
    for (const page of ['bienvenue.html', 'feed.html', 'discover.html']) {
        const html = root(page);
        assert.ok(html.indexOf('fee-policy.js') > -1 && html.indexOf('fee-policy.js') < html.indexOf('finance-policy-ui.js'), page);
    }
});

test('simulation de rentabilité : étiquetée simulation, centimes identiques au serveur, marge observée de 4,71 € retrouvée', () => {
    const sim = require('../scripts/qa/fee-policy-simulation');
    const rows = sim.simulate();
    const find = (amount, version) => rows.find((r) => r.amount_eur === amount && r.version === version);
    assert.deepEqual(sim.AMOUNTS_EUR, [10, 20, 50, 100, 180, 500, 1000]);
    assert.equal(find(180, 'v1_3_3').margins.observe.margin_cents, 471, 'marge indicative de l’exemple validé');
    assert.equal(find(180, 'v2_5_5').gross_commission_cents, 1800);
    assert.equal(find(10, 'v2_5_5').minimum_applied, true);
    for (const r of rows) assert.equal(r.gross_commission_cents, Number(calculateMilestonePricing(BigInt(r.service_cents), r.version).lyann_revenue_cents));
    assert.match(sim.render(rows), /SIMULATION — pas une transaction réelle/);
});
