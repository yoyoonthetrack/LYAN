const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const pdf = require('../dac7-statement-pdf');

const sql = fs.readFileSync(path.join(__dirname, '../122_dac7_preparation.sql'), 'utf8');

test('DAC7 sépare le Live, le Test et le mode inconnu, sans transmission', () => {
    assert.match(sql, /WHEN p\.stripe_funds = 'live' THEN 'real'/);
    assert.match(sql, /WHEN p\.stripe_funds = 'test' THEN 'test'/);
    assert.match(sql, /ELSE 'unidentified'/);
    assert.match(sql, /account_type, 'real'\) IN \('seed', 'system'\)/);
    assert.match(sql, /provider_net_cents - COALESCE\(p\.provider_net_reversed_cents, 0\)/);
    assert.match(sql, /provider_fee_cents - COALESCE\(p\.provider_fee_reversed_cents, 0\)/);
    assert.doesNotMatch(sql, /UPDATE public\.payments|lyann_fee_pricing|stripe\.transfers|STRIPE_LIVE_ENABLED/i);
    assert.match(sql, /Transmission d’une déclaration réelle désactivée/);
    assert.match(sql, /LYANN-NOT-TRANSMITTED-/);
    assert.match(sql, /dpi:PersonalServices/);
    assert.match(sql, /dpi:ConsQ1/);
    assert.match(sql, /TAX_UNKNOWN/);
    assert.match(sql, /'taxes_cents', NULL/);
    assert.doesNotMatch(sql, /TaxesQ1 currCode="EUR">0</);
    assert.match(sql, /lyann_rehearse_dac7_export/);
    assert.match(sql, /dpi:FeesQ1/);
    assert.match(sql, /trunc\(p_cents\)::bigint \+ 50/);
    assert.match(sql, /FORCE ROW LEVEL SECURITY/);
    assert.doesNotMatch(sql, /public_profiles/);
    assert.doesNotMatch(sql, /tax_id_last2'[\s\S]{0,80}v_identity\.tax_id \|\|/);
});

test('le relevé annuel n’est pas une déclaration transmise', () => {
    const lines = pdf.linesFor({
        year: 2026,
        transmitted: false,
        real: { q1: { consideration_cents: 0, fees_cents: 0, activities: 0 }, q2: {}, q3: {}, q4: {} },
        test: { q1: { consideration_cents: 950, fees_cents: 50, taxes_cents: null, activities: 1 }, q2: {}, q3: {}, q4: {} },
        unidentified: { q1: { consideration_cents: 1000, fees_cents: 100, activities: 1 }, q2: {}, q3: {}, q4: {} }
    });
    const text = lines.join('\n');
    assert.match(text, /NON TRANSMIS/);
    assert.match(text, /9,50 EUR/);
    assert.match(text, /taxe non enregistrée/);
    assert.match(text, /exclus de toute déclaration/);
    assert.match(text, /mode n’est pas identifié/);
    assert.doesNotMatch(text, /numéro fiscal|SIRET|IBAN/i);
    const bytes = Buffer.from(pdf.renderStatementPdf({ year: 2026, real: {}, test: {}, unidentified: {} }));
    assert.equal(bytes.subarray(0, 8).toString(), '%PDF-1.4');
});
