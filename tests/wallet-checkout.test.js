'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const stripe = fs.readFileSync(path.join(__dirname, '..', 'lyann-stripe.js'), 'utf8');
const wallet = stripe.slice(stripe.indexOf('async function mountWallet'), stripe.indexOf('function destroyCard'));

test('Apple Pay et Google Pay réutilisent le PaymentIntent et le montant serveur', () => {
    assert.match(wallet, /paymentRequest\(\{/);
    assert.match(wallet, /total: \{ label: 'LYANN', amount: cents \}/);
    assert.match(stripe, /mountWallet\(stripeSdk, payload\.amounts\.customer_total_cents, token\)/);
    assert.match(wallet, /available\.applePay/);
    assert.match(wallet, /available\.googlePay/);
    assert.match(wallet, /confirmCardPayment\(clientSecret/);
    assert.doesNotMatch(wallet, /createMilestonePaymentIntent/);
    assert.match(wallet, /request\.on\('cancel'/);
    const cancel = wallet.slice(wallet.indexOf("request.on('cancel'"), wallet.indexOf("request.on('paymentmethod'"));
    assert.doesNotMatch(cancel, /finishConfirmedPayment/);
    assert.match(stripe, /elements\.create\('card'/);
});

test('le splash réutilise le logo animé et ne le retient pas après le chargement', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'shared-html-build.js'), 'utf8');
    assert.match(html, /lyann-boot-logo\.webp/);
    assert.doesNotMatch(html, /220-\(Date\.now\(\)-shownAt\)/);
    assert.match(html, /imageReady && pageReady/);
    const bytes = fs.readFileSync(path.join(__dirname, '..', 'lyann-boot-logo.webp'));
    assert.ok(bytes.includes(Buffer.from('ANIM')));
    let duration = 0;
    let offset = 0;
    while (offset < bytes.length - 16) {
        if (bytes.subarray(offset, offset + 4).toString() === 'ANMF') {
            duration += bytes.readUIntLE(offset + 4 + 4 + 12, 3);
            offset += 8;
        } else {
            offset += 1;
        }
    }
    assert.ok(duration >= 1000, 'les images du logo doivent avoir une durée réelle');
});
