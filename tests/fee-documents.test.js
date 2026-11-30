const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const pdf = require('../fee-document-pdf');

const root = path.join(__dirname, '..');
const sql = fs.readFileSync(path.join(root, '121_fee_documents.sql'), 'utf8');
const finances = fs.readFileSync(path.join(root, 'script.js'), 'utf8');

test('les documents lisent les montants enregistrés et refusent une facture comptable de test', () => {
    assert.match(sql, /customer_fee_cents/);
    assert.match(sql, /provider_fee_cents/);
    assert.match(sql, /customer_fee_refunded_cents/);
    assert.match(sql, /provider_fee_reversed_cents/);
    assert.match(sql, /fee_policy_version/);
    assert.doesNotMatch(sql, /UPDATE public\.payments|lyann_fee_pricing|stripe\.paymentIntents|STRIPE_LIVE_ENABLED/i);
    assert.match(sql, /accounting_value = false/);
    assert.match(sql, /stripe_mode = 'test'/);
    assert.match(sql, /Émission comptable Live désactivée/);
    assert.match(sql, /LYANN-TEST-/);
    assert.match(sql, /UNIQUE \(payment_id, kind, covered_cents\)/);
    assert.match(sql, /Avoir sur les frais LYANN/);
    assert.match(sql, /Avoir sur la commission LYANN/);
    assert.doesNotMatch(sql, /INSERT INTO public\.lyann_vat_settings \(territory, rate_ppm\)/);
    assert.match(finances, /lyann_sync_my_fee_documents/);
    assert.match(finances, /data-fee-documents/);
    assert.match(finances, /downloadFeeDocument/);
});

test('le PDF de test reprend le montant et la version, sans inventer la TVA', () => {
    const doc = {
        kind: 'customer_fee',
        number: 'LYANN-TEST-2026-000001',
        amount_cents: 149,
        fee_policy_version: 'v2_5_5',
        territory: 'guadeloupe',
        vat_rate_ppm: null,
        vat_cents: null,
        issuer: { name: 'YOYOOTT', siren: '914 471 040', siret: '914 471 040 00016' }
    };
    const lines = pdf.linesFor(doc);
    assert.equal(lines[0], 'DOCUMENT DE TEST — SANS VALEUR COMPTABLE');
    assert.match(lines.join('\n'), /Facture des frais LYANN/);
    assert.match(lines.join('\n'), /1,49 EUR/);
    assert.match(lines.join('\n'), /v2_5_5/);
    assert.match(lines.join('\n'), /taux non validé/);
    assert.doesNotMatch(lines.join('\n'), /\d+,\d+ %/);
    const bytes = Buffer.from(pdf.renderFeeDocumentPdf(doc));
    assert.equal(bytes.subarray(0, 8).toString(), '%PDF-1.4');
    assert.match(bytes.toString('latin1'), /LYANN-TEST-2026-000001/);
    assert.match(bytes.toString('latin1'), /v2_5_5/);

    const credit = pdf.linesFor({ ...doc, kind: 'credit_provider_commission', amount_cents: 50 });
    assert.match(credit.join('\n'), /Avoir sur la commission LYANN/);
    assert.match(credit.join('\n'), /0,50 EUR/);
});
