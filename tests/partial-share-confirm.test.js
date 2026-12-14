'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { chromium, devices } = require('@playwright/test');
const { readShare, encodeOffer } = require('../api/amicable-cancel');

const root = path.join(__dirname, '..');
const chat = fs.readFileSync(path.join(root, 'chat-logic.js'), 'utf8');
const MILESTONE = '0367aa29-1111-4111-8111-111111111111';
const ACTOR = '960eea7d-2222-4222-8222-222222222222';

function actionSplitter() {
    const extraAt = chat.indexOf('const extraData = (missionOrExtra && missionOrExtra.quoteId)');
    const scopeAt = chat.indexOf('const milestoneScope', extraAt);
    const pctAt = chat.indexOf('const pct = Number.isInteger(extraData.providerPct)');
    const pctEnd = chat.indexOf(';', pctAt);
    assert.ok(extraAt > 0 && scopeAt > extraAt && pctAt > 0 && pctEnd > pctAt);
    return new Function('missionOrExtra', 'extraDataInput', `
        ${chat.slice(extraAt, scopeAt)}
        ${chat.slice(pctAt, pctEnd + 1)}
        const milestoneId = extraData.milestoneId || (mission && mission.milestoneId) || null;
        return { pct: pct, milestoneId: milestoneId };
    `);
}

test('mobile Confirmer of a 30% share records that share on the same milestone', { timeout: 60000 }, async () => {
    const browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ ...devices['iPhone 13'] });
    const page = await context.newPage();
    try {
        await page.setContent('<!doctype html><html><body><button id="partial" type="button">Proposer une rémunération partielle</button></body></html>');
        await page.addScriptTag({ path: path.join(root, 'fee-policy.js') });
        await page.addScriptTag({ path: path.join(root, 'quote-payment-eligibility.js') });
        await page.addScriptTag({ path: path.join(root, 'dialog.js') });
        const shareFn = chat.slice(chat.indexOf('function sharePaymentRow'), chat.indexOf('\nfunction bindMissionAction'));
        await page.addScriptTag({ content: shareFn });
        await page.evaluate((milestoneId) => {
            const quote = {
                mission_id: 'mission-1',
                request_id: 'request-1',
                description: 'Prestation',
                fee_policy_version: 'v2_5_5',
                milestones: [{ id: milestoneId, status: 'IN_PROGRESS', amount: 10 }],
                payments: [{
                    milestone_id: milestoneId,
                    payment_status: 'SUCCEEDED',
                    stripe_funds: 'live',
                    fee_policy_version: 'v2_5_5',
                    service_amount_cents: 1000,
                    customer_fee_cents: 149,
                    customer_total_cents: 1149,
                    provider_fee_cents: 50,
                    provider_net_cents: 950
                }]
            };
            document.getElementById('partial').onclick = () => {
                const action = { id: 'request_partial', milestoneId: milestoneId };
                Promise.resolve(confirmPartialShare(quote, action)).then((prepared) => {
                    if (!prepared || !window.lyannConfirm) {
                        window.__call = { error: 'no-share' };
                        return;
                    }
                    window.lyannConfirm(prepared.copy).then((ok) => {
                        window.__call = ok ? {
                            copy: prepared.copy,
                            args: ['REQUEST_CANCEL', {
                                id: quote.mission_id,
                                milestoneId: action.milestoneId,
                                requestId: quote.request_id,
                                title: quote.description,
                                providerPct: prepared.pct
                            }]
                        } : { error: 'cancelled' };
                    });
                });
            };
        }, MILESTONE);

        await page.locator('#partial').click();
        await page.locator('#lyannShareTitle').waitFor();
        const sheet = await page.locator('#lyannShareSheet').innerText();
        assert.match(sheet, /Trouvons un accord/);
        assert.match(sheet, /Quelle part de la prestation souhaitez-vous rémunérer/);
        assert.match(sheet, /Remboursement au demandeur/);
        assert.match(sheet, /Rémunération nette du prestataire/);
        assert.match(sheet, /Frais LYANN/);
        assert.doesNotMatch(sheet, /Part du Lyanneur/);
        assert.equal(await page.locator('#lyannDialogInput').count(), 0);
        await page.locator('.lyann-share-choice[data-pct="30"]').click();
        await page.waitForFunction(() => document.getElementById('lyannShareSheet')?.dataset.pct === '30');
        const atThirty = await page.locator('.lyann-share-summary').innerText();
        assert.match(atThirty, /7,00 €/);
        assert.match(atThirty, /2,85 €/);
        assert.match(atThirty, /1,64 €/);
        await page.locator('.lyann-share-euro input').fill('2,85');
        await page.locator('#lyannShareEuroNote').waitFor();
        assert.equal(await page.locator('#lyannShareSheet').getAttribute('data-pct'), '30');
        await page.locator('.lyann-share-euro input').fill('5,00');
        await page.waitForFunction(() => document.getElementById('lyannShareSheet')?.dataset.pct === '50');
        const atHalf = await page.locator('.lyann-share-summary').innerText();
        assert.match(atHalf, /5,00 €/);
        assert.match(atHalf, /4,75 €/);
        await page.locator('.lyann-share-choice[data-pct="30"]').click();
        await page.getByRole('button', { name: 'Proposer cette répartition' }).click();
        await page.waitForFunction(() => {
            const node = document.getElementById('lyannDialogMessage');
            return !!(node && node.textContent && node.textContent.indexOf('7,00') !== -1);
        });
        const message = await page.locator('#lyannDialogMessage').textContent();
        assert.match(message, /7,00 €/);
        assert.match(message, /2,85 €/);
        assert.match(message, /1,64 €/);
        await page.getByRole('button', { name: 'Confirmer' }).click();
        await page.waitForFunction(() => window.__call);
        const sent = await page.evaluate(() => window.__call);
        assert.equal(sent.error, undefined);
        assert.deepEqual(sent.args[0], 'REQUEST_CANCEL');
        assert.equal(sent.args[1].providerPct, 30);
        const split = actionSplitter()(sent.args[1], null);
        assert.equal(split.pct, sent.args[1].providerPct);
        const body = { milestone_id: split.milestoneId };
        if (Number.isInteger(split.pct)) body.provider_pct = split.pct;
        const share = readShare(body, 'IN_PROGRESS');
        assert.equal(split.milestoneId, MILESTONE);
        assert.equal(share.ok, true);
        assert.equal(share.pct, 30, 'le bouton Confirmer transmet 0 à la place du 30 affiché');
        assert.equal(encodeOffer(ACTOR, share.pct).endsWith(':30'), true);
    } finally {
        await browser.close();
    }
});

test('desktop accord sheet uses the same amounts and sends nothing on cancel', { timeout: 60000 }, async () => {
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    try {
        await page.setContent('<!doctype html><html><body><button id="partial" type="button">Proposer une rémunération partielle</button></body></html>');
        await page.addScriptTag({ path: path.join(root, 'fee-policy.js') });
        await page.addScriptTag({ path: path.join(root, 'quote-payment-eligibility.js') });
        await page.addScriptTag({ path: path.join(root, 'dialog.js') });
        const shareFn = chat.slice(chat.indexOf('function sharePaymentRow'), chat.indexOf('\nfunction bindMissionAction'));
        await page.addScriptTag({ content: shareFn });
        await page.evaluate((milestoneId) => {
            const quote = {
                fee_policy_version: 'v2_5_5',
                milestones: [{ id: milestoneId, status: 'IN_PROGRESS', amount: 10 }],
                payments: [{
                    milestone_id: milestoneId,
                    payment_status: 'SUCCEEDED',
                    stripe_funds: 'live',
                    fee_policy_version: 'v2_5_5',
                    service_amount_cents: 1000,
                    customer_fee_cents: 149,
                    customer_total_cents: 1149,
                    provider_fee_cents: 50,
                    provider_net_cents: 950
                }]
            };
            document.getElementById('partial').onclick = () => {
                Promise.resolve(confirmPartialShare(quote, { milestoneId: milestoneId })).then((prepared) => {
                    window.__call = prepared ? { pct: prepared.pct } : { error: 'cancelled' };
                });
            };
        }, MILESTONE);
        await page.locator('#partial').click();
        await page.addStyleTag({ path: path.join(root, 'style.css') });
        const placed = await page.evaluate(() => getComputedStyle(document.querySelector('.lyann-share-sheet')).alignItems);
        assert.equal(placed, 'center');
        const text = await page.locator('#lyannShareSheet').innerText();
        assert.match(text, /Trouvons un accord/);
        assert.match(text, /demandeur/);
        assert.match(text, /prestataire/);
        assert.equal(await page.locator('#lyannShareSheet').getAttribute('data-pct'), '50');
        await page.getByRole('button', { name: 'Annuler' }).click();
        await page.waitForFunction(() => window.__call);
        const sent = await page.evaluate(() => window.__call);
        assert.equal(sent.error, 'cancelled');
        assert.equal(sent.pct, undefined);
    } finally {
        await browser.close();
    }
});

test('messaging ground and bottom nav keep the requested colors', { timeout: 60000 }, async () => {
    const browser = await chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    try {
        await page.emulateMedia({ reducedMotion: 'reduce' });
        await page.setContent('<!doctype html><html><body class="lyann-messaging-open chat-list-open"><nav class="mobile-bottom-nav"><a class="nav-tab" id="home">Accueil</a><a class="nav-tab active" id="messages">Messages</a><button class="nav-tab btn-central-action" type="button">+</button></nav><div id="chatModal"><aside class="chat-contacts-sidebar"></aside><div id="chatMessagesContainer"></div></div></body></html>');
        await page.addStyleTag({ path: path.join(root, 'style.css') });
        const colors = await page.evaluate(() => {
            const read = (selector) => {
                const node = document.querySelector(selector);
                const style = getComputedStyle(node);
                return { background: style.backgroundColor, color: style.color };
            };
            return {
                nav: read('.mobile-bottom-nav'),
                idle: read('#home'),
                active: read('#messages'),
                create: read('.btn-central-action'),
                list: read('.chat-contacts-sidebar'),
                thread: read('#chatMessagesContainer')
            };
        });
        assert.equal(colors.nav.background, 'rgba(255, 255, 255, 0.58)');
        assert.equal(colors.idle.color, 'rgb(18, 77, 53)');
        assert.equal(colors.active.background, 'rgb(242, 212, 117)');
        assert.equal(colors.active.color, 'rgb(18, 77, 53)');
        assert.equal(colors.create.background, 'rgb(242, 212, 117)');
        assert.equal(colors.create.color, 'rgb(18, 77, 53)');
        assert.equal(colors.list.background, 'rgb(220, 231, 221)');
        assert.equal(colors.thread.background, 'rgb(220, 231, 221)');
        await page.setViewportSize({ width: 1280, height: 800 });
        const desktopNav = await page.evaluate(() => getComputedStyle(document.querySelector('.mobile-bottom-nav')).backgroundColor);
        assert.equal(desktopNav, colors.nav.background);
    } finally {
        await browser.close();
    }
});
