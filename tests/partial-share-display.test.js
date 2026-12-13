'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { chromium, devices } = require('@playwright/test');
const { encodeOffer } = require('../api/amicable-cancel');

const root = path.join(__dirname, '..');
const requester = '960eea7d-1111-4111-8111-111111111111';
const provider = '7fc0945b-3fda-43cc-8c62-b2490bda7927';

function quote() {
    return {
        id: 'quote-1',
        status: 'ACCEPTED',
        requester_id: requester,
        provider_id: provider,
        mission_status: 'AGREED',
        description: 'Courses',
        total_amount: 10,
        fee_policy_version: 'v2_5_5',
        payments: [{
            id: 'pay-1',
            milestone_id: 'milestone-1',
            payment_status: 'SUCCEEDED',
            transfer_status: 'PENDING_VALIDATION',
            stripe_funds: 'live',
            fee_policy_version: 'v2_5_5',
            service_amount_cents: 1000,
            customer_fee_cents: 149,
            customer_total_cents: 1149,
            provider_fee_cents: 50,
            provider_net_cents: 950
        }],
        milestones: [{
            id: 'milestone-1',
            title: 'Courses',
            status: 'IN_PROGRESS',
            amount: 10,
            cancellation_status: 'REQUESTED',
            cancellation_reason: encodeOffer(provider, 30)
        }]
    };
}

async function render(page) {
    await page.setContent('<!doctype html><html><body><main id="cards"></main></body></html>');
    await page.addScriptTag({ path: path.join(root, 'fee-policy.js') });
    await page.addScriptTag({ path: path.join(root, 'quote-payment-eligibility.js') });
    await page.addScriptTag({ path: path.join(root, 'mission-dossier.js') });
    await page.evaluate(({ quote: deal, requesterId, providerId }) => {
        const payment = window.LYANN_QUOTE_PAYMENT;
        const dossier = window.LYANN_MISSION_DOSSIER;
        const host = document.getElementById('cards');
        const status = dossier.dossierStatus({
            mission: { status: 'AGREED' },
            quotes: [{ status: 'ACCEPTED', milestones: deal.milestones }]
        });
        [requesterId, providerId].forEach((userId) => {
            const card = payment.missionCard(deal, userId, 'active');
            const article = document.createElement('article');
            const title = document.createElement('h2');
            title.textContent = card.status + ' · ' + status.label;
            const body = document.createElement('p');
            body.textContent = card.context;
            const amount = document.createElement('p');
            const share = payment.openPartialShare(deal);
            amount.textContent = 'Rémunération convenue ' + (share.plan.transfer_cents / 100).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
            article.append(title, body, amount);
            (card.actions || []).forEach((action) => {
                const button = document.createElement('button');
                button.type = 'button';
                button.textContent = action.label;
                article.appendChild(button);
            });
            host.appendChild(article);
        });
    }, { quote: quote(), requesterId: requester, providerId: provider });
}

async function assertVisible(page) {
    const text = await page.locator('#cards').innerText();
    assert.match(text, /En cours/);
    assert.doesNotMatch(text, /Prête à démarrer/);
    assert.equal((text.match(/Remboursement au demandeur : 7,00 €/g) || []).length, 2);
    assert.equal((text.match(/Rémunération nette du prestataire : 2,85 €/g) || []).length, 2);
    assert.equal((text.match(/Conservé par LYANN : 1,64 €/g) || []).length, 2);
    assert.equal((text.match(/Rémunération convenue 2,85 €/g) || []).length, 2);
    assert.match(text, /Accepter l’annulation/);
    assert.match(text, /Refuser/);
    assert.doesNotMatch(text, /Confirmer les montants/);
    assert.doesNotMatch(text, /traitement manuel/);
    assert.doesNotMatch(text, /9,50/);
}

test('mobile dossier shows the same 30% amounts and only the requester can accept', { timeout: 60000 }, async () => {
    const browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ ...devices['iPhone 13'] });
    const page = await context.newPage();
    try {
        await render(page);
        await assertVisible(page);
    } finally {
        await browser.close();
    }
});

test('desktop dossier shows the same 30% amounts and only the requester can accept', { timeout: 60000 }, async () => {
    const browser = await chromium.launch({ headless: true });
    const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const page = await context.newPage();
    try {
        await render(page);
        await assertVisible(page);
    } finally {
        await browser.close();
    }
});
