const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { calculateMilestonePricing } = require('../api/stripe-policy.js');
const { computeSettlement } = require('../api/dispute-settlement.js');
const ui = require('../finance-policy-ui.js');
const { reconcilePayment, commissionBreakdown } = require('../api/commission-reconciliation.js');

const n = (pricing) => Object.fromEntries(Object.entries(pricing).filter(([k]) => k !== 'fee_policy_version').map(([k, v]) => [k, Number(v)]));
const root = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('modèle validé 3 % + 3 % : l’exemple de 180 € est exact au centime', () => {
    const p = n(calculateMilestonePricing('180.00'));
    assert.deepEqual(p, {
        service_amount_cents: 18000,
        customer_fee_cents: 540,
        customer_total_cents: 18540,
        provider_fee_cents: 540,
        provider_net_cents: 17460,
        lyann_revenue_cents: 1080
    });
    const b = commissionBreakdown(p, 609);
    assert.equal(b.gross_commission_cents, 1080);
    assert.equal(b.stripe_fee_cents, 609);
    assert.equal(b.net_margin_cents, 471);
});

test('petites prestations et frais minimaux : demandeur au moins 1,49 €, Lyanneur toujours 3 % exact', () => {
    const cases = [
        // [montant en centimes, frais demandeur, retenue Lyanneur]
        [1, 149, 0],
        [17, 149, 1],
        [50, 149, 2],
        [1000, 149, 30],
        [4949, 149, 148],
        [4950, 149, 149],   // 148,5 arrondi à 149 : le minimum et le taux coïncident
        [4983, 149, 149],
        [4984, 150, 150],   // premier montant où 3 % dépasse le minimum
        [18000, 540, 540],
        [99999, 3000, 3000]
    ];
    for (const [service, customerFee, providerFee] of cases) {
        const p = n(calculateMilestonePricing(BigInt(service)));
        assert.equal(p.customer_fee_cents, customerFee, 'frais demandeur pour ' + service);
        assert.equal(p.provider_fee_cents, providerFee, 'retenue Lyanneur pour ' + service);
        assert.equal(p.customer_total_cents, service + customerFee);
        assert.equal(p.provider_net_cents, service - providerFee);
        assert.equal(p.lyann_revenue_cents, customerFee + providerFee);
    }
});

test('invariants sur toute la plage de 0,01 € à 2 000 € : arrondi au demi-centime supérieur, jamais de perte de centime', () => {
    for (let service = 1; service <= 200000; service += 1) {
        const p = n(calculateMilestonePricing(BigInt(service)));
        // 3 % arrondi au centime le plus proche, moitié vers le haut : l’écart à 3 % exact ne dépasse pas un demi-centime.
        const diff = p.provider_fee_cents * 100 - service * 3;
        assert.ok(diff > -50 && diff <= 50, 'arrondi de la retenue pour ' + service);
        assert.ok(p.customer_fee_cents >= 149);
        assert.ok(p.customer_fee_cents >= p.provider_fee_cents);
        if (service >= 4950) assert.equal(p.customer_fee_cents, p.provider_fee_cents, 'symétrique au-delà du minimum, ' + service);
        assert.equal(p.customer_total_cents, p.service_amount_cents + p.customer_fee_cents);
        assert.equal(p.provider_net_cents + p.provider_fee_cents, p.service_amount_cents);
        assert.equal(p.lyann_revenue_cents, p.customer_total_cents - p.provider_net_cents);
        assert.ok(p.provider_net_cents >= 0);
    }
});

test('les montants en euros sont lus sans dérive flottante', () => {
    for (const [text, cents] of [['0.10', 10], ['0.29', 29], ['1.15', 115], ['19.99', 1999], ['180', 18000], ['180.5', 18050]]) {
        assert.equal(Number(calculateMilestonePricing(text).service_amount_cents), cents, text);
    }
    assert.throws(() => calculateMilestonePricing('10.005'));
    assert.throws(() => calculateMilestonePricing('0'));
});

test('l’estimation affichée côté client donne les mêmes montants que le serveur (0,01 € à 1 500 €)', () => {
    for (let service = 1; service <= 150000; service += 1) {
        const server = n(calculateMilestonePricing(BigInt(service)));
        const client = ui.forecastMilestoneCharge(service / 100);
        assert.equal(client.serviceCents, server.service_amount_cents);
        assert.equal(client.customerFeeCents, server.customer_fee_cents, 'frais client ' + service);
        assert.equal(client.customerTotalCents, server.customer_total_cents);
        assert.equal(client.providerFeeCents, server.provider_fee_cents);
        assert.equal(client.providerNetCents, server.provider_net_cents);
    }
});

test('le contrôle SQL des jalons utilise la même arithmétique que le serveur', () => {
    const sql = root('99_mission_cap_and_deal_dedupe_staging.sql');
    const formulas = sql.match(/v_provider_fee := \(v_service_cents \* 3 \+ 50\) \/ 100;\s*\n\s*v_customer_fee := GREATEST\(v_provider_fee, 149\);/g) || [];
    assert.ok(formulas.length >= 2, 'les deux fonctions SQL de paiement portent la formule 3 % + minimum 149');
    // La même formule en entiers, comme PostgreSQL (division entière).
    for (let s = 1; s <= 200000; s += 997) {
        const sqlProvider = Math.trunc((s * 3 + 50) / 100);
        const sqlCustomer = Math.max(sqlProvider, 149);
        const p = n(calculateMilestonePricing(BigInt(s)));
        assert.equal(sqlProvider, p.provider_fee_cents);
        assert.equal(sqlCustomer, p.customer_fee_cents);
    }
});

test('le règlement de litige garde la retenue Lyanneur de 3 % et le même arrondi', () => {
    const pricing = n(calculateMilestonePricing('180.00'));
    const settled = computeSettlement({
        service_amount_cents: pricing.service_amount_cents,
        customer_fee_cents: pricing.customer_fee_cents,
        customer_total_cents: pricing.customer_total_cents,
        provider_fee_cents: pricing.provider_fee_cents,
        provider_net_cents: pricing.provider_net_cents,
        fee_policy_version: 'v1_3_3'
    }, 100);
    const result = settled.plan || settled;
    assert.equal(result.transfer_cents, 17460, 'Lyanneur à 100 % : même net que le paiement normal');
    assert.equal(result.commission_cents, 540);
});

test('aucun taux concurrent dans les chemins de paiement déployés', () => {
    const server = root('api/server.js');
    assert.match(server, /Versioned Fee Policy Integer Cents Canonical Engine/);
    // L’ancienne route create-intent (3 % + 4,90 €) est fermée avant tout calcul.
    const legacy = server.slice(server.indexOf("app.post('/v1/payments/create-intent'"));
    assert.ok(legacy.indexOf('LEGACY_ENDPOINT_DISABLED') > 0);
    assert.doesNotMatch(server, /basePrice \* 0\.03|4\.90/, 'la formule historique a été supprimée, pas seulement rendue inatteignable');
    // Le moteur de paiement d’api/ ne lit aucune variable de taux.
    assert.doesNotMatch(root('api/stripe-policy.js'), /PLATFORM_COMMISSION_RATE|COMMISSION_RATE/);
});

test('rapprochement du paiement réel de 185,40 € : commission brute, frais Stripe et marge nette distincts', () => {
    const payment = {
        service_amount_cents: 18000, customer_fee_cents: 540, customer_total_cents: 18540,
        provider_fee_cents: 540, provider_net_cents: 17460, lyann_revenue_cents: 1080,
        amount_gross_cents: 18540, amount_platform_fee_cents: 1080, amount_provider_net_cents: 17460
    };
    const charge = { amount: 18540, currency: 'eur', amount_refunded: 0, application_fee_amount: null };
    const balanceTransaction = { amount: 18540, fee: 609, net: 17931, fee_details: [{ type: 'stripe_fee', amount: 609 }] };
    const r = reconcilePayment({ payment, charge, balanceTransaction, refunds: [] });
    assert.equal(r.ok, true, JSON.stringify(r.checks.filter((c) => !c.ok)));
    assert.equal(r.breakdown.gross_commission_cents, 1080);
    assert.equal(r.breakdown.stripe_fee_cents, 609);
    assert.equal(r.breakdown.net_margin_cents, 471);
    assert.equal(r.provider_net_cents, 17460);
    assert.deepEqual(r.warnings, []);
});

test('le rapprochement signale une ligne ou un débit qui s’écarte du modèle', () => {
    const base = {
        service_amount_cents: 18000, customer_fee_cents: 540, customer_total_cents: 18540,
        provider_fee_cents: 540, provider_net_cents: 17460, lyann_revenue_cents: 1080,
        amount_gross_cents: 18540, amount_platform_fee_cents: 1080, amount_provider_net_cents: 17460
    };
    const charge = { amount: 18540, currency: 'eur', amount_refunded: 0 };
    const bt = { amount: 18540, fee: 609, net: 17931, fee_details: [{ amount: 609 }] };
    const wrongFee = reconcilePayment({ payment: { ...base, provider_fee_cents: 500, provider_net_cents: 17500 }, charge, balanceTransaction: bt, refunds: [] });
    assert.equal(wrongFee.ok, false);
    const wrongDebit = reconcilePayment({ payment: base, charge: { ...charge, amount: 18000 }, balanceTransaction: bt, refunds: [] });
    assert.equal(wrongDebit.ok, false);
    const refunded = reconcilePayment({ payment: base, charge, balanceTransaction: bt, refunds: [{ id: 're_x' }] });
    assert.equal(refunded.ok, false);
    assert.equal(reconcilePayment({}).ok, false);
});

test('petite prestation : minimum demandeur signalé et marge négative alertée', () => {
    const p = n(calculateMilestonePricing('10.00'));
    const payment = { ...p, amount_gross_cents: p.customer_total_cents, amount_platform_fee_cents: p.lyann_revenue_cents, amount_provider_net_cents: p.provider_net_cents };
    const charge = { amount: p.customer_total_cents, currency: 'eur', amount_refunded: 0 };
    const bt = { amount: p.customer_total_cents, fee: 300, net: p.customer_total_cents - 300, fee_details: [{ amount: 300 }] };
    const r = reconcilePayment({ payment, charge, balanceTransaction: bt, refunds: [] });
    assert.equal(r.ok, true);
    assert.equal(r.breakdown.gross_commission_cents, 179);
    assert.equal(r.breakdown.net_margin_cents, -121);
    assert.equal(r.warnings.length, 2);
});
