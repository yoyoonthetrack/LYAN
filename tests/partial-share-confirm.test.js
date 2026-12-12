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
        const shareFn = chat.slice(chat.indexOf('async function confirmPartialShare'), chat.indexOf('\nfunction bindMissionAction'));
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
        await page.locator('#lyannDialogInput').fill('30');
        await page.getByRole('button', { name: 'Valider' }).click();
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
