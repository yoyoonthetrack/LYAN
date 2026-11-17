'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { missionCard } = require('../quote-payment-eligibility.js');
const { canDeclareWorkDone, canValidateRelease } = require('../api/stripe-policy.js');
const resume = require('../conversation-resume.js');

const root = path.join(__dirname, '..');
const client = fs.readFileSync(path.join(root, 'api-client.js'), 'utf8');
const chat = fs.readFileSync(path.join(root, 'chat-logic.js'), 'utf8');
const stripe = fs.readFileSync(path.join(root, 'lyann-stripe.js'), 'utf8');
const server = fs.readFileSync(path.join(root, 'api/server.js'), 'utf8');

const requester = '41f31232-70c7-4515-b987-e8160a127f85';
const provider = 'f30466d3-fcb5-4567-a1ac-8860a563c377';

function fundedQuote() {
    return {
        id: '3d13c03c-0679-45ac-aa34-c7ab0f473c49',
        status: 'ACCEPTED',
        requester_id: requester,
        provider_id: provider,
        mission_id: '5e6cab29-9117-4a56-8ced-da10345ad4b2',
        mission_status: 'AGREED',
        description: 'Pose etagere audit',
        payments: [{
            milestone_id: 'c43cbd3a-7d13-4b72-a034-85825d59e281',
            payment_status: 'SUCCEEDED',
            service_amount_cents: 2000,
            customer_fee_cents: 149,
            customer_total_cents: 2149
        }],
        milestones: [{
            id: 'c43cbd3a-7d13-4b72-a034-85825d59e281',
            title: 'Prestation',
            status: 'FUNDED',
            amount: 20
        }]
    };
}

test('a FUNDED milestone offers start only to the assigned professional', () => {
    const quote = fundedQuote();
    const providerCard = missionCard(quote, provider, 'active');
    const clientCard = missionCard(quote, requester, 'active');
    assert.equal(providerCard.actions[0].id, 'start');
    assert.equal(providerCard.actions[0].label, 'J’ai commencé');
    assert.equal(providerCard.actions[0].milestoneId, 'c43cbd3a-7d13-4b72-a034-85825d59e281');
    assert.equal(clientCard.actions.some((action) => action.id === 'start' || action.id === 'pay'), false);
    assert.equal(canDeclareWorkDone(provider, provider), true);
    assert.equal(canDeclareWorkDone(requester, provider), false);
    assert.equal(canValidateRelease(requester, requester), true);
    assert.equal(canValidateRelease(provider, requester), false);
});

test('start and completion refresh the session and do not create another payment', () => {
    const shared = client.slice(client.indexOf('function refreshSessionOnce'), client.indexOf('function refreshSessionOnce') + 500);
    const gate = client.slice(client.indexOf('async function authorizedBackendResult'), client.indexOf('async function authorizedBackendResult') + 1800);
    assert.match(shared, /sessionRefreshFlight/);
    assert.match(shared, /refreshSession\(\)/);
    assert.match(gate, /res\.status === 401/);
    assert.match(gate, /freshAccessToken\(true\)/);
    const start = client.slice(client.indexOf('async startMilestoneWork'), client.indexOf('async submitMilestoneCompletion'));
    const done = client.slice(client.indexOf('async submitMilestoneCompletion'), client.indexOf('async submitMilestoneCompletion') + 900);
    const release = client.slice(client.indexOf('async releaseMilestonePayment'), client.indexOf('async claimMilestoneTransfer'));
    assert.match(start, /authorizedBackendJson\('\/v1\/milestones\/start-work'/);
    assert.match(done, /authorizedBackendJson\('\/v1\/milestones\/submit-completion'/);
    assert.match(release, /retryTransport: false/);
    assert.doesNotMatch(start, /getSession\(\)/);
    assert.doesNotMatch(done, /getSession\(\)/);
    assert.doesNotMatch(start, /create-milestone-intent|paymentIntents/);
    assert.match(start, /start-work request/);
    assert.doesNotMatch(start, /access_token/);
    assert.match(chat, /lyannActionError/);
    assert.match(chat, /keptDossier/);
    const probe = client.slice(client.indexOf('async proveRenewalFromSpoiledAccessToken'), client.indexOf('async proveRenewalFromSpoiledAccessToken') + 1200);
    assert.match(probe, /nextAccessTokenOverride = 'spoiled-access-token'/);
    assert.doesNotMatch(probe, /storage\.setItem/);
    assert.doesNotMatch(done, /create-milestone-intent|paymentIntents/);
    const route = server.slice(server.indexOf("app.post('/v1/milestones/start-work'"), server.indexOf("app.post('/v1/milestones/submit-completion'"));
    assert.match(route, /canDeclareWorkDone\(authUid, assignedHelperId\)/);
    assert.match(route, /\.eq\('status', 'FUNDED'\)/);
    assert.doesNotMatch(route, /stripe\.transfers|paymentIntents\.create|create-milestone-intent/);
});

test('a known dossier paints before the pair catalog and keeps one financial action', () => {
    const refresh = chat.slice(chat.indexOf('window.refreshChatUI = async function'), chat.indexOf('const quoteActionLocks'));
    const first = refresh.indexOf('const scopedDossierFirst');
    const deal = refresh.indexOf('refreshDealContext(\'thread-open\')');
    const catalog = refresh.indexOf('await loadPairDossiers');
    assert.ok(first > 0);
    assert.ok(deal > first);
    assert.ok(catalog > deal);
    assert.match(refresh, /The pair catalog is the mission picker/);
    const banner = chat.slice(chat.indexOf('function paintPendingActionBanner'), chat.indexOf('window.paintPendingActionBanner'));
    const owned = banner.indexOf('activeDossierCardVisible');
    const button = banner.indexOf('chat-todo-action');
    assert.ok(owned > 0);
    assert.ok(button > owned);
    assert.match(banner, /bar\.hidden = true/);
    const wait = chat.slice(chat.indexOf('function paintScopedDossierWait'), chat.indexOf('function paintPendingActionBanner'));
    assert.match(wait, /Ouverture du dossier…/);
    assert.doesNotMatch(wait, /createElement\('button'\)/);
    const quoteContext = fs.readFileSync(path.join(__dirname, '..', 'messaging-repository.js'), 'utf8');
    const loader = quoteContext.slice(quoteContext.indexOf('async function getQuoteContext'), quoteContext.indexOf('function invalidateConversation'));
    assert.match(loader, /options\.requestId && options\.invitationId/);
    assert.match(loader, /explicitScope/);
});

test('quote actions stay hidden until the opened dossier is ready', () => {
    const buttons = chat.slice(chat.indexOf('function paintChatPairButtons'), chat.indexOf('function pendingActionCopy'));
    assert.match(buttons, /dealContextReady !== true/);
    assert.match(buttons, /bareThreadConfirmed/);
    assert.match(buttons, /row\.hidden = !!scopedQuote \|\| dossierStillLoading/);
    const open = chat.slice(chat.indexOf('currentChatContact = { id: contactId, name: displayName, avatar: displayAvatar, dealContextReady: false }'), chat.indexOf('currentChatContact = { id: contactId, name: displayName, avatar: displayAvatar, dealContextReady: false }') + 700);
    assert.match(open, /currentChatContact\.requestId = initialNeed\.requestId/);
    assert.match(chat, /Chargement du dossier/);
    assert.match(chat, /function markDealContextReady/);
});

test('checkout keeps the waiting amount until the server total is confirmed', () => {
    const clear = chat.slice(chat.indexOf('function clearCheckoutAmountPlaceholders'), chat.indexOf('function applyServerCheckoutAmounts'));
    assert.match(clear, /Calcul…/);
    assert.doesNotMatch(clear, /textContent = '—'/);
    assert.match(clear, /btnConfirmCheckoutPay/);
    const prepare = stripe.slice(stripe.indexOf('async function prepareCheckout'), stripe.indexOf('function refusedCopy'));
    assert.ok(prepare.indexOf('customer_total_cents == null') > 0);
    assert.ok(prepare.indexOf('customer_total_cents == null') < prepare.indexOf('setPayReady(true)'));
});

test('reopening a conversation restores the saved dossier', () => {
    const stored = resume.persistableContact({
        id: provider,
        name: 'Qa L.',
        requestId: '35fcb641-2a3a-4b26-ad37-0a62a07c9dd5',
        invitationId: '71955679-d79e-4678-a616-6db36e8f1bd1',
        missionId: '5e6cab29-9117-4a56-8ced-da10345ad4b2',
        conversationId: '12121212-1212-4121-8121-121212121212'
    }, requester);
    const row = {
        contactId: provider,
        conversationId: '12121212-1212-4121-8121-121212121212',
        dossiers: [{
            requestId: '35fcb641-2a3a-4b26-ad37-0a62a07c9dd5',
            invitationId: '71955679-d79e-4678-a616-6db36e8f1bd1',
            missionId: '5e6cab29-9117-4a56-8ced-da10345ad4b2',
            missionChecked: true
        }]
    };
    const access = resume.accessPlan(stored, [row], null);
    assert.equal(access.action, 'open');
    assert.equal(access.payload.requestId, '35fcb641-2a3a-4b26-ad37-0a62a07c9dd5');
    assert.equal(access.payload.missionId, '5e6cab29-9117-4a56-8ced-da10345ad4b2');
});

test('a thread refresh keeps the reading position', () => {
    const render = chat.slice(chat.indexOf('async function renderMessages'), chat.indexOf('const threadHistory'));
    assert.match(render, /keptScroll/);
    assert.match(render, /container\.scrollTop = keptScroll/);
});
