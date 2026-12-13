'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { retainRefundView } = require('../quote-payment-eligibility.js');

const root = path.join(__dirname, '..');
const chat = fs.readFileSync(path.join(root, 'chat-logic.js'), 'utf8');
const dialog = fs.readFileSync(path.join(root, 'dialog.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'style.css'), 'utf8');
const pull = fs.readFileSync(path.join(root, 'pull-to-refresh.js'), 'utf8');

test('an accepted cancellation confirms the refund and keeps the service amount on the button', () => {
    const live = retainRefundView({
        payments: [{
            milestone_id: 'm1',
            payment_status: 'SUCCEEDED',
            stripe_funds: 'live',
            service_amount_cents: 1000,
            customer_fee_cents: 149,
            customer_total_cents: 1149,
            amount_refunded_cents: 0,
            customer_fee_refunded_cents: 0
        }]
    }, { id: 'm1' });
    assert.match(live.label, /^Confirmer le remboursement \(10,00/);
    assert.match(live.label, /€\)$/);
    assert.doesNotMatch(live.label, /11,49/);
    assert.match(live.confirmCopy, /Le remboursement de 11,49 € part dès cette confirmation/);

    const held = retainRefundView({
        payments: [{
            milestone_id: 'm1',
            payment_status: 'SUCCEEDED',
            service_amount_cents: 800,
            customer_fee_cents: 149,
            customer_total_cents: 949,
            amount_refunded_cents: 0,
            customer_fee_refunded_cents: 0
        }]
    }, { id: 'm1' });
    assert.match(held.label, /^Confirmer l’annulation \(8,00/);
    assert.doesNotMatch(held.label, /9,49/);
});

test('financial confirms name the step and the wait pill stays off the dossier title', () => {
    assert.match(chat, /refund: \{ title: 'Confirmer le remboursement'/);
    assert.match(chat, /confirm_partial: \{ title: 'Valider cette répartition'/);
    assert.match(chat, /request_partial: \{ title: 'Proposer cette répartition'/);
    assert.match(chat, /release: \{ title: 'Libérer la rémunération'/);
    assert.match(chat, /'Ouvrir un litige'/);
    assert.match(chat, /gèle les fonds/);
    assert.match(chat, /acceptedCancel \? 'Déjà payé'/);
    assert.match(chat, /Versement convenu/);
    assert.match(css, /bottom: calc\(env\(safe-area-inset-bottom, 0px\) \+ 96px\)/);
    assert.doesNotMatch(css, /\.chat-wait-pill \{[^}]*top: calc\(env\(safe-area-inset-top/);
    assert.match(css, /prefers-reduced-motion: reduce/);
    assert.match(dialog, /lyann-dialog-amounts/);
    assert.match(pull, /paddingTop = '44px'/);
});

test('a phone confirm shows the amounts and leaves the dossier title clear', async () => {
    const { chromium, webkit, devices } = require('@playwright/test');
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ ...devices['iPhone 13'] });
    try {
        await page.setContent('<!doctype html><html><head></head><body style="margin:0"><h1 id="dossierTitle" style="padding:72px 16px 0;font:800 1.02rem sans-serif">Répartition à confirmer</h1></body></html>');
        const phosphor = fs.readFileSync(path.join(root, 'vendor/phosphor/phosphor.css'), 'utf8').replace(
            'url("./Phosphor.woff2")',
            'url("data:font/woff2;base64,' + fs.readFileSync(path.join(root, 'vendor/phosphor/Phosphor.woff2')).toString('base64') + '")'
        );
        await page.addStyleTag({ content: phosphor });
        await page.addStyleTag({ path: path.join(root, 'style.css') });
        await page.addScriptTag({ path: path.join(root, 'dialog.js') });
        await page.evaluate(() => {
            const pill = document.createElement('div');
            pill.className = 'chat-wait-pill';
            pill.textContent = 'Un instant…';
            document.body.appendChild(pill);
            window.lyannConfirm(
                'Remboursement au demandeur : 7,00 €.\nRémunération du Lyanneur : 2,85 €.\nConservé par LYANN : 1,64 €.\nAucun virement ne part au moment de cette confirmation.',
                'confirm',
                'Proposer cette répartition'
            );
        });
        assert.equal(await page.locator('#lyannDialogTitle').textContent(), 'Proposer cette répartition');
        const amounts = (await page.locator('.lyann-dialog-amounts dd').allTextContents()).map((value) => value.replace(/\s/g, ' '));
        assert.deepEqual(amounts, ['7,00 €', '2,85 €', '1,64 €']);
        assert.match(await page.locator('.lyann-dialog-note').textContent(), /Aucun virement ne part/);
        const boxes = await page.evaluate(() => {
            const titleBox = document.getElementById('dossierTitle').getBoundingClientRect();
            const pillBox = document.querySelector('.chat-wait-pill').getBoundingClientRect();
            return { titleBottom: titleBox.bottom, pillTop: pillBox.top, pillBottom: pillBox.bottom, height: window.innerHeight };
        });
        assert.ok(boxes.pillTop > boxes.titleBottom, 'la pastille reste sous le titre');
        assert.ok(boxes.pillBottom > boxes.height * 0.5, 'la pastille reste dans la moitié basse');
        await page.screenshot({ path: '/tmp/lyann-premium-dialog-iphone.png' });
        await page.setViewportSize({ width: 1280, height: 800 });
        await page.screenshot({ path: '/tmp/lyann-premium-dialog-desktop.png' });
        const phone = await webkit.launch({ headless: true });
        const phonePage = await phone.newPage({ ...devices['iPhone 13'] });
        try {
            await phonePage.setContent('<!doctype html><html><body style="margin:0"><h1 id="dossierTitle" style="padding:72px 16px 0">Répartition à confirmer</h1></body></html>');
            await phonePage.addStyleTag({ content: phosphor });
            await phonePage.addStyleTag({ path: path.join(root, 'style.css') });
            await phonePage.addScriptTag({ path: path.join(root, 'dialog.js') });
            await phonePage.evaluate(() => {
                const pill = document.createElement('div');
                pill.className = 'chat-wait-pill';
                pill.textContent = 'Un instant…';
                document.body.appendChild(pill);
            });
            const webkitBoxes = await phonePage.evaluate(() => {
                const titleBox = document.getElementById('dossierTitle').getBoundingClientRect();
                const pillBox = document.querySelector('.chat-wait-pill').getBoundingClientRect();
                return { separated: pillBox.top > titleBox.bottom, low: pillBox.top > window.innerHeight * 0.5 };
            });
            assert.equal(webkitBoxes.separated, true);
            assert.equal(webkitBoxes.low, true);
            await phonePage.screenshot({ path: '/tmp/lyann-premium-pill-iphone.png' });
        } finally {
            await phone.close();
        }
    } finally {
        await browser.close();
    }
});
