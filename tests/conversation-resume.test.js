const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const resume = require('../conversation-resume.js');

const root = path.join(__dirname, '..');
const me = '41f31232-70c7-4515-b987-e8160a127f85';
const other = 'f30466d3-fcb5-4567-a1ac-8860a563c377';
const pro = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const requestA = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const requestB = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const conversation = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const invitation = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const mission = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const support = '11111111-1111-4111-8111-111111111111';

function storedDeal() {
    return resume.persistableContact({
        id: pro,
        name: 'Camille',
        avatar: 'camille.png',
        requestId: requestA,
        invitationId: invitation,
        conversationId: conversation,
        missionId: mission,
        dossiers: [{ requestId: requestB }],
        quotes: [{ id: 'q' }],
        actions: [{ id: 'pay' }]
    }, me);
}

function visible(requestId, extra) {
    return Object.assign({
        contactId: pro,
        conversationId: conversation,
        name: 'Camille',
        dossiers: [
            { requestId: requestA, invitationId: invitation, missionId: mission, missionChecked: true },
            { requestId: requestB, invitationId: '99999999-9999-4999-8999-999999999999', missionId: null, missionChecked: true }
        ]
    }, extra || {}, requestId ? { requestId: requestId } : {});
}

test('a normal launch keeps the stored dossier without opening it', () => {
    const stored = storedDeal();
    const plan = resume.resumePlan({
        event: 'INITIAL_SESSION',
        sessionUserId: me,
        conversationOpen: false,
        alreadyAttempted: false,
        stored: stored
    });
    assert.equal(plan.action, 'skip');
    assert.equal(plan.reason, 'launch');
    assert.equal(resume.explicitEntry('', ''), false);
    assert.equal(resume.explicitEntry('?action=messages', ''), false);
    assert.equal(resume.explicitEntry('?conversation=' + conversation, ''), true);
    const opened = resume.resumePlan({
        event: 'INITIAL_SESSION',
        sessionUserId: me,
        conversationOpen: false,
        alreadyAttempted: false,
        explicitEntry: true,
        stored: stored
    });
    assert.equal(opened.action, 'verify');
    const access = resume.accessPlan(opened.contact, [visible()], null);
    assert.equal(access.action, 'open');
    assert.equal(access.payload.contactId, pro);
    assert.equal(access.payload.requestId, requestA);
    assert.equal(access.payload.invitationId, invitation);
    assert.equal(access.payload.missionId, mission);
    assert.equal(access.payload.conversationId, conversation);
    assert.equal(access.payload.resume, true);
    assert.equal(access.payload.consult, true);
    assert.equal(resume.resumeTriggersPayment(access.payload), false);
});

test('leaving for another screen does not reopen the thread, a later reload in messages still can', () => {
    const stored = storedDeal();
    assert.equal(resume.resumePlan({
        event: 'INITIAL_SESSION',
        sessionUserId: me,
        conversationOpen: false,
        leftForNavigation: true,
        stored: stored
    }).reason, 'navigation');
    assert.equal(resume.resumePlan({
        event: 'INITIAL_SESSION',
        sessionUserId: me,
        conversationOpen: false,
        leftForNavigation: false,
        stored: stored
    }).reason, 'launch');
    assert.equal(resume.resumePlan({
        event: 'INITIAL_SESSION',
        sessionUserId: me,
        conversationOpen: false,
        leftForNavigation: false,
        explicitEntry: true,
        stored: stored
    }).action, 'verify');
});

test('closing the thread leaves it restorable, and an already open thread is not opened again', () => {
    const stored = storedDeal();
    assert.equal(resume.resumePlan({
        event: 'INITIAL_SESSION', sessionUserId: me, conversationOpen: false, stored: stored
    }).reason, 'launch');
    assert.equal(resume.resumePlan({
        event: 'INITIAL_SESSION', sessionUserId: me, conversationOpen: false, explicitEntry: true, stored: stored
    }).action, 'verify');
    assert.equal(resume.resumePlan({
        event: 'INITIAL_SESSION', sessionUserId: me, conversationOpen: true, stored: stored
    }).reason, 'open');
    const shortcut = resume.shortcutPayload(stored);
    assert.equal(shortcut.contactId, pro);
    assert.equal(shortcut.requestId, requestA);
    assert.notEqual(shortcut.contactId, stored.name);
});

test('sign-out clears the pointer and sign-in does not restore it', () => {
    assert.equal(resume.resumePlan({ event: 'SIGNED_OUT', sessionUserId: me, stored: storedDeal() }).action, 'clear');
    assert.equal(resume.resumePlan({
        event: 'SIGNED_IN', sessionUserId: me, conversationOpen: false, stored: storedDeal()
    }).reason, 'event');
});

test('a different account does not inherit the saved dossier', () => {
    assert.equal(resume.resumePlan({
        event: 'INITIAL_SESSION', sessionUserId: other, conversationOpen: false, stored: storedDeal()
    }).reason, 'account');
});

test('a deleted or inaccessible conversation returns to the inbox', () => {
    const stored = storedDeal();
    assert.equal(resume.accessPlan(stored, [], null).action, 'inbox');
    assert.equal(resume.accessPlan(stored, [visible(null, { dossiers: [{ requestId: requestB }] })], null).action, 'inbox');
    assert.equal(resume.accessPlan(stored, [visible(null, { conversationId: '12121212-1212-4121-8121-121212121212' })], null).action, 'inbox');
});

test('a direct thread keeps no invented request', () => {
    const stored = resume.persistableContact({
        id: pro, name: 'Camille', avatar: '', direct: true, conversationId: conversation, requestId: 'Camille'
    }, me);
    assert.equal(stored.requestId, null);
    assert.equal(stored.direct, true);
    const privateDeal = resume.persistableContact({
        id: pro, name: 'Camille', direct: true, requestId: requestA, conversationId: conversation
    }, me);
    assert.equal(privateDeal.requestId, requestA);
    assert.equal(privateDeal.direct, false);
    const access = resume.accessPlan(stored, [{ contactId: pro, conversationId: conversation, dossiers: [] }], null);
    assert.equal(access.payload.requestId, null);
    assert.equal(access.payload.direct, undefined);
    assert.equal(resume.resumeTriggersPayment(access.payload), false);
});

test('a support thread keeps no request', () => {
    const stored = resume.persistableContact({
        id: support, name: 'Support LYANN', requestId: requestA, conversationId: conversation
    }, me, { support: true });
    assert.equal(stored.requestId, null);
    assert.equal(stored.support, true);
    const access = resume.accessPlan(stored, [{ contactId: support, conversationId: conversation }], support);
    assert.equal(access.payload.requestId, null);
    assert.equal(access.payload.contactId, support);
});

test('two dossiers with the same professional stay distinct', () => {
    const first = storedDeal();
    const second = resume.persistableContact({
        id: pro, name: 'Camille', requestId: requestB, conversationId: conversation
    }, me);
    assert.equal(resume.accessPlan(first, [visible()], null).payload.requestId, requestA);
    assert.equal(resume.accessPlan(second, [visible()], null).payload.requestId, requestB);
    assert.deepEqual(Object.keys(first).sort(), [
        'avatar', 'conversationId', 'direct', 'id', 'invitationId', 'missionId', 'name', 'ownerId', 'requestId', 'support'
    ]);
});

test('token refresh and a second attempt do not restore again', () => {
    const stored = storedDeal();
    assert.equal(resume.resumePlan({
        event: 'TOKEN_REFRESHED', sessionUserId: me, conversationOpen: false, stored: stored
    }).reason, 'event');
    assert.equal(resume.resumePlan({
        event: 'INITIAL_SESSION', sessionUserId: me, conversationOpen: false, alreadyAttempted: true, stored: stored
    }).reason, 'once');
});

test('an older record without an owner still opens only when the server lists it', () => {
    const legacy = { id: pro, name: 'Camille', avatar: 'camille.png' };
    assert.equal(resume.resumePlan({
        event: 'INITIAL_SESSION', sessionUserId: me, conversationOpen: false, stored: legacy
    }).reason, 'launch');
    assert.equal(resume.resumePlan({
        event: 'INITIAL_SESSION', sessionUserId: me, conversationOpen: false, explicitEntry: true, stored: legacy
    }).action, 'verify');
    assert.equal(resume.accessPlan(legacy, [{ contactId: pro, conversationId: conversation }], null).payload.requestId, null);
    assert.equal(resume.shortcutPayload(legacy).contactId, pro);
    assert.equal(resume.shortcutPayload({ id: 'Camille', name: 'Camille' }), null);
});

test('a valid invitation is kept and a stale one returns to the inbox', () => {
    const stored = storedDeal();
    const otherInvitation = '99999999-9999-4999-8999-999999999999';
    assert.equal(resume.accessPlan(stored, [visible()], null).payload.invitationId, invitation);
    const expired = resume.accessPlan(stored, [visible(null, {
        dossiers: [{ requestId: requestA, invitationId: null, missionId: mission, missionChecked: true }]
    })], null);
    assert.equal(expired.action, 'inbox');
    assert.equal(expired.reason, 'invitation');
    const foreign = resume.accessPlan(resume.persistableContact({
        id: pro, name: 'Camille', requestId: requestA, invitationId: otherInvitation, conversationId: conversation, missionId: mission
    }, me), [visible()], null);
    assert.equal(foreign.action, 'inbox');
    assert.equal(foreign.payload, undefined);
});

test('a mission is restored only when the server attaches it to this dossier', () => {
    const stored = storedDeal();
    const otherMission = '12121212-1212-4121-8121-121212121212';
    assert.equal(resume.accessPlan(stored, [visible()], null).payload.missionId, mission);
    const removed = resume.accessPlan(stored, [visible(null, {
        dossiers: [
            { requestId: requestA, invitationId: invitation, missionId: null, missionChecked: true },
            { requestId: requestB, invitationId: '99999999-9999-4999-8999-999999999999', missionId: null, missionChecked: true }
        ]
    })], null);
    assert.equal(removed.action, 'open');
    assert.equal(removed.payload.requestId, requestA);
    assert.equal(removed.payload.missionId, null);
    const elsewhere = resume.accessPlan(stored, [visible(null, {
        dossiers: [
            { requestId: requestA, invitationId: invitation, missionId: null, missionChecked: true },
            { requestId: requestB, invitationId: '99999999-9999-4999-8999-999999999999', missionId: mission, missionChecked: true }
        ]
    })], null);
    assert.equal(elsewhere.action, 'inbox');
    assert.equal(elsewhere.reason, 'mission');
    const replaced = resume.accessPlan(stored, [visible(null, {
        dossiers: [{ requestId: requestA, invitationId: invitation, missionId: otherMission, missionChecked: true }]
    })], null);
    assert.equal(replaced.action, 'inbox');
    assert.equal(replaced.payload, undefined);
    const unverified = resume.accessPlan(stored, [visible(null, {
        dossiers: [{ requestId: requestA, invitationId: invitation }]
    })], null);
    assert.equal(unverified.action, 'open');
    assert.equal(unverified.payload.missionId, null);
    assert.equal(unverified.payload.requestId, requestA);
    assert.equal(resume.resumeTriggersPayment(unverified.payload), false);
    assert.equal(unverified.payload.resume, true);
    assert.equal(unverified.payload.consult, true);
});

test('an already accepted quote stays a confirmation', () => {
    assert.equal(resume.readableMessage('Le devis ne peut plus être accepté (statut actuel: ACCEPTED)'), 'Cette proposition est déjà acceptée.');
    assert.equal(resume.readableMessage('Cette proposition est déjà acceptée.'), 'Cette proposition est déjà acceptée.');
    assert.equal(resume.readableMessage('Un devis est déjà accepté pour cette mission.'), null);
    const dialog = fs.readFileSync(path.join(root, 'dialog.js'), 'utf8');
    const sanitize = dialog.slice(dialog.indexOf('window.lyannSanitizeUserMessage'), dialog.indexOf('const LYANN_TOAST_ICONS'));
    assert.ok(sanitize.indexOf('Cette proposition est déjà acceptée.') < sanitize.indexOf('Une erreur est survenue'));
    assert.match(sanitize, /statut actuel:/);
});

test('the page restores once, keeps dossier ids, and does not paint a second card', () => {
    const script = fs.readFileSync(path.join(root, 'script.js'), 'utf8');
    const initial = script.slice(script.indexOf("if (event === 'INITIAL_SESSION')"), script.indexOf("} else if (event === 'SIGNED_IN'"));
    const refresh = script.slice(script.indexOf("} else if (event === 'SIGNED_IN'"), script.indexOf("} else if (event === 'SIGNED_OUT'"));
    const signedOut = script.slice(script.indexOf("} else if (event === 'SIGNED_OUT')"), script.indexOf('await updateHeaderAuthState();', script.indexOf("} else if (event === 'SIGNED_OUT')")));
    assert.match(initial, /resumeSavedConversation\(event, session\)/);
    assert.doesNotMatch(refresh, /resumeSavedConversation/);
    assert.match(signedOut, /removeItem\('lyann_last_active_contact'\)/);
    assert.equal(script.includes('contactId: targetName'), false);
    assert.match(script, /shortcutPayload/);
    const resumeFn = script.slice(script.indexOf('async function resumeSavedConversation'), script.indexOf('// Subscribe to Supabase Auth Changes'));
    assert.doesNotMatch(resumeFn, /create-milestone-intent|acceptRequestQuote|refund-untransferred|stripe/i);
    const chat = fs.readFileSync(path.join(root, 'chat-logic.js'), 'utf8');
    assert.match(chat, /rememberLastActiveContact/);
    assert.match(chat, /initialNeed\.resume/);
    assert.match(chat, /isDealTimeline\(timelineType\)\) return/);
    assert.equal(chat.includes('JSON.stringify({ id: contactId, name: displayName, avatar: displayAvatar })'), false);
});
