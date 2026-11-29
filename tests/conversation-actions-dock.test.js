const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const chat = fs.readFileSync(path.join(__dirname, '..', 'chat-logic.js'), 'utf8');

test('the live dossier stays above the message list', () => {
    assert.match(chat, /function parkActiveDossier/);
    assert.match(chat, /dock\.id = 'chatDossierDock'/);
    assert.doesNotMatch(chat, /thread\.insertBefore\(card, thread\.firstChild\)/);
    assert.doesNotMatch(chat, /container\.insertBefore\(keptDossier, container\.firstChild\)/);
});

test('the conversation dock keeps later milestone actions and drops a foreign card', () => {
    const painter = chat.slice(chat.indexOf('function paintActiveDossierCard'), chat.indexOf('async function refreshDealContext'));
    assert.match(painter, /view\.details/);
    assert.match(painter, /detail\.action/);
    assert.match(painter, /dataset\.contactId/);
    assert.match(painter, /cardStillApplies/);
});

test('conversation actions run in the thread instead of opening Missions', () => {
    const banner = chat.slice(chat.indexOf('function paintPendingActionBanner'), chat.indexOf('function applyLiveQuotesToDossiers'));
    assert.match(banner, /'start'/);
    assert.match(banner, /'request_cancel'/);
    assert.match(banner, /'report'/);
    assert.match(banner, /runBannerDealAction\(action, row, copy\)/);
    const runner = chat.slice(chat.indexOf('function runBannerDealAction'), chat.indexOf('function pendingDossierActions'));
    assert.match(runner, /actionId === 'start' \? 'START_WORK'/);
    assert.match(runner, /actionId === 'release' \? 'CONFIRM_DONE'/);
    assert.match(runner, /if \(!chatAction\) return/);
    assert.match(runner, /actionId === 'report'/);
    assert.match(runner, /actionId === 'revise'/);
});
