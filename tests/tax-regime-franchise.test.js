const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const pdf = require('../fee-document-pdf');

const sql = fs.readFileSync(path.join(__dirname, '../125_tax_regime_franchise.sql'), 'utf8');

test('la franchise en base n’est pas un taux et reste datée', () => {
    assert.match(sql, /FRANCHISE_EN_BASE/);
    assert.match(sql, /DATE '2026-12-01'/);
    assert.match(sql, /article 293 B du CGI/);
    assert.match(sql, /article L\. 223-3 du CIBS/);
    assert.match(sql, /n''est pas un taux de TVA/);
    assert.match(sql, /3000000/);
    assert.match(sql, /3500000/);
    assert.match(sql, /3750000/);
    assert.match(sql, /4125000/);
    assert.match(sql, /autres activités de YOYOOTT/);
    assert.match(sql, /guyane', 'saint-martin'/);
    assert.match(sql, /not_issued/);
    assert.doesNotMatch(sql, /lyann_dac7|UPDATE public\.payments|lyann_fee_pricing|transfers\.create|STRIPE_LIVE/i);
    assert.match(sql, /accounting_value', false/);
});

test('le document de 2026 cite l’article 293 B et celui de 2027 le CIBS', () => {
    const base = {
        kind: 'customer_fee',
        number: 'LYANN-TEST-2026-000099',
        amount_cents: 149,
        fee_policy_version: 'v2_5_5',
        territory: 'guadeloupe',
        tax_regime: 'FRANCHISE_EN_BASE',
        vat_rate_ppm: null,
        vat_cents: null,
        vat_mention: 'TVA non applicable, article 293 B du CGI'
    };
    const current = pdf.linesFor(base).join('\n');
    assert.match(current, /article 293 B du CGI/);
    assert.match(current, /pas un taux de TVA à 0 %/);
    assert.match(current, /CM2C/);
    assert.match(current, /Facturation électronique non émise/);
    assert.doesNotMatch(current, /TVA : 0/);

    const next = pdf.linesFor(Object.assign({}, base, {
        vat_mention: 'TVA non applicable, article L. 223-3 du CIBS'
    })).join('\n');
    assert.match(next, /article L\. 223-3 du CIBS/);
    assert.doesNotMatch(next, /293 B/);

    const guyane = pdf.linesFor(Object.assign({}, base, { territory: 'guyane' })).join('\n');
    assert.match(guyane, /Règle territoriale non confirmée/);
    const martinique = pdf.linesFor(Object.assign({}, base, { territory: 'martinique' })).join('\n');
    assert.doesNotMatch(martinique, /Règle territoriale non confirmée/);
});
