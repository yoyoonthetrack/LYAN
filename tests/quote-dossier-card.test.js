const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const payment = require('../quote-payment-eligibility');

const root = path.join(__dirname, '..');

function quote(extra) {
    return Object.assign({
        id: 'q1',
        status: 'ACCEPTED',
        requester_id: 'client',
        provider_id: 'pro',
        total_amount: 42,
        description: 'Prestation QA',
        milestones: [{ id: 'm1', title: 'Prestation', amount: 42, status: 'PENDING' }],
        payments: []
    }, extra);
}

test('a refused card asks to retry the same payment', () => {
    const view = payment.missionCard(quote({
        payments: [{ id: 'p1', milestone_id: 'm1', payment_status: 'FAILED' }]
    }), 'client', 'active');
    assert.equal(view.status, 'Paiement refusé');
    assert.equal(view.primaryAction.label, 'Réessayer le paiement');
    assert.equal(payment.milestonePaymentFailed(quote({
        payments: [{ milestone_id: 'm1', payment_status: 'FAILED' }]
    }), { id: 'm1', status: 'PENDING' }), true);
});

test('a secured payment has no second pay action', () => {
    const view = payment.missionCard(quote({
        milestones: [{ id: 'm1', title: 'Prestation', amount: 42, status: 'FUNDED' }],
        payments: [{ id: 'p1', milestone_id: 'm1', payment_status: 'SUCCEEDED' }]
    }), 'client', 'active');
    assert.equal(view.status, 'En attente du professionnel');
    assert.equal((view.actions || []).some((action) => action.id === 'pay' || action.id === 'refund'), false);
});

test('deal notifications use the real transition', () => {
    assert.deepEqual(payment.presentDealNotification({
        type: 'MISSION_ACCEPTED',
        title: 'LYANN',
        body: 'Une mission a été acceptée.'
    }).title, 'Proposition acceptée');
    assert.equal(payment.presentDealNotification({
        type: 'QUOTE_RECEIVED',
        body: 'Vous avez reçu une proposition.'
    }).title, 'Nouvelle proposition');
    assert.equal(payment.presentDealNotification({
        type: 'QUOTE_RECEIVED',
        body: 'Le devis a été mis à jour.'
    }).body, 'Une nouvelle proposition est disponible. La proposition précédent n’est plus valable.');
    assert.equal(payment.presentDealNotification({
        type: 'QUOTE_RECEIVED',
        body: 'L’avenant a été accepté.'
    }).title, 'Avenant accepté');
});

test('the thread rebuilds one dossier card and keeps history folded', () => {
    const chat = fs.readFileSync(path.join(root, 'chat-logic.js'), 'utf8');
    assert.match(chat, /isDealTimeline\(timelineType\)\) return/);
    assert.match(chat, /function paintActiveDossierCard/);
    assert.match(chat, /serverDossierQuote/);
    assert.match(chat, /existing\.dataset\.quoteId/);
    assert.match(chat, /shownQuoteId && value && String\(value\.id\) === shownQuoteId/);
    const render = chat.slice(chat.indexOf('async function renderMessages'), chat.indexOf('const threadHistory'));
    assert.match(render, /finally/);
    const script = fs.readFileSync(path.join(root, 'script.js'), 'utf8');
    const resumeFn = script.slice(script.indexOf('async function resumeSavedConversation'), script.indexOf('// Subscribe to Supabase Auth Changes'));
    assert.match(resumeFn, /explicitEntry/);
    assert.match(chat, /Historique/);
    assert.match(chat, /Cette proposition est déjà acceptée/);
    const live = chat.slice(chat.indexOf('function appendLiveChatMessage'), chat.indexOf('function placeLiveMessage'));
    assert.match(live, /if \(belongs\) void refreshDealContext\('realtime-timeline'\);\s*if \(messageType === 'quote_declined'\)/);
    assert.match(live, /return false;/);
});
