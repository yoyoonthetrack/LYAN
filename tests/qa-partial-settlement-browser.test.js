'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

let playwright = null;
try { playwright = require('playwright'); } catch (_) { /* absent */ }

const root = path.join(__dirname, '..');

test('navigateur : libellés du règlement partiel et justificatif avant envoi', { skip: playwright ? false : 'Playwright absent', timeout: 60000 }, async () => {
    const browser = await playwright.chromium.launch({ headless: true });
    const page = await browser.newPage();
    try {
        await page.goto('about:blank');
        await page.addScriptTag({ path: path.join(root, 'finance-policy-ui.js') });
        await page.addScriptTag({ path: path.join(root, 'quote-payment-eligibility.js') });
        await page.addScriptTag({ path: path.join(root, 'dispute-evidence-ui.js') });
        const text = await page.evaluate(() => {
            const pay = {
                id: 'p70',
                requester_id: 'client',
                provider_id: 'helper',
                payment_status: 'PARTIALLY_REFUNDED',
                transfer_status: 'TRANSFERRED',
                stripe_transfer_id: 'tr_test',
                customer_total_cents: 18900,
                amount_refunded_cents: 5400,
                provider_fee_cents: 900,
                provider_fee_reversed_cents: 270,
                provider_net_cents: 17100,
                provider_net_reversed_cents: 5130,
                provider_share_pct: 99
            };
            const policy = window.LYANN_FINANCE_POLICY_UI;
            const requester = policy.ledgerLines('client', [pay])[0];
            const provider = policy.ledgerLines('helper', [pay])[0];
            const host = document.createElement('main');
            host.innerHTML = '<p id="req"></p><p id="pro"></p><div id="proof"></div>';
            document.body.appendChild(host);
            document.getElementById('req').textContent = requester.label + ' ' + requester.detail;
            document.getElementById('pro').textContent = provider.label + ' ' + provider.detail;
            let sent = 0;
            window.LYANN_DISPUTE_EVIDENCE.mount(document.getElementById('proof'), {
                existingCount: 0,
                send: () => { sent += 1; return Promise.resolve({ data: { id: 'e' } }); }
            });
            window.__sent = () => sent;
            return document.body.innerText;
        });
        assert.match(text, /Mission clôturée partiellement/);
        assert.match(text, /Paiement initial 189,00 €/);
        assert.match(text, /Montant remboursé 54,00 €/);
        assert.match(text, /Montant non remboursé 135,00 €/);
        assert.match(text, /Règlement partiel terminé/);
        assert.match(text, /Montant transféré 119,70 €/);
        assert.match(text, /Commission retenue 6,30 €/);
        assert.doesNotMatch(text, /Gain attendu/);

        await page.getByRole('button', { name: 'Ajouter un justificatif' }).click();
        await page.locator('input[type=file]').setInputFiles({
            name: 'photo.png',
            mimeType: 'image/png',
            buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
        });
        await page.waitForSelector('img[alt="photo.png"]');
        await page.getByRole('button', { name: 'Retirer' }).click();
        assert.equal(await page.locator('img[alt="photo.png"]').count(), 0);
        assert.equal(await page.evaluate(() => window.__sent()), 0);

        await page.locator('input[type=file]').setInputFiles({
            name: 'note.txt',
            mimeType: 'text/plain',
            buffer: Buffer.from('bonjour')
        });
        await page.waitForSelector('[role="alert"]');
        assert.match(await page.locator('[role="alert"]').innerText(), /JPEG, PNG, WebP ou PDF/);

        await page.evaluate(() => {
            const input = document.querySelector('input[type=file]');
            const file = new File([new Uint8Array(8 * 1024 * 1024 + 1)], 'big.jpg', { type: 'image/jpeg' });
            const list = new DataTransfer();
            list.items.add(file);
            input.files = list.files;
            input.dispatchEvent(new Event('change', { bubbles: true }));
        });
        await page.waitForFunction(() => /8 Mo/.test(document.querySelector('[role="alert"]').textContent || ''));
        assert.equal(await page.evaluate(() => window.__sent()), 0);

        await page.locator('input[type=file]').setInputFiles({
            name: 'photo.png',
            mimeType: 'image/png',
            buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64')
        });
        await page.getByRole('button', { name: 'Envoyer le justificatif' }).click();
        await page.waitForFunction(() => /Justificatif enregistré/.test(document.body.innerText));
        assert.equal(await page.evaluate(() => window.__sent()), 1);
    } finally {
        await browser.close();
    }
});
