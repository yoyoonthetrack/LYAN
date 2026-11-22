const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const resume = require('../conversation-resume.js');

const me = '41f31232-70c7-4515-b987-e8160a127f85';
const pro = 'f30466d3-fcb5-4567-a1ac-8860a563c377';
const other = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const requestA = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const requestB = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const invitationA = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const invitationB = '12121212-1212-4121-8121-121212121212';
const missionA = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const conversation = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

function row(dossiers, extra) {
    return Object.assign({
        contactId: pro,
        name: 'Qa L.',
        avatar: '',
        conversationId: conversation,
        dossiers: dossiers
    }, extra || {});
}

function dossier(partial) {
    return Object.assign({
        requesterId: me,
        providerId: pro,
        missionChecked: true,
        quoteStatus: ''
    }, partial);
}

test('reopening one dossier keeps its verified ids', () => {
    const plan = resume.inboxOpenPlan(row([dossier({
        requestId: requestA,
        invitationId: invitationA,
        missionId: missionA,
        title: 'Haie',
        quoteStatus: 'SENT'
    })]), me);
    assert.equal(plan.action, 'open');
    assert.equal(plan.payload.requestId, requestA);
    assert.equal(plan.payload.invitationId, invitationA);
    assert.equal(plan.payload.missionId, missionA);
    assert.equal(plan.payload.conversationId, conversation);
    assert.equal(plan.payload.consult, true);
    assert.equal(plan.payload.resume, false);
    assert.equal(resume.resumeTriggersPayment(plan.payload), false);
});

test('a missing viewer does not open a bare thread when a dossier exists', () => {
    const plan = resume.inboxOpenPlan(row([dossier({
        requestId: requestA,
        invitationId: invitationA,
        title: 'Haie'
    })]), null);
    assert.equal(plan.action, 'wait');
    assert.equal(plan.reason, 'viewer');
});

test('a dossier waiting for validation is listed before a newer discussion', () => {
    const plan = resume.inboxOpenPlan(row([
        dossier({
            requestId: requestA,
            invitationId: invitationA,
            title: 'Discussion',
            quoteStatus: 'SENT',
            missionStatus: 'DISCUSSION',
            activityAt: '2026-11-18T00:00:00.000Z'
        }),
        dossier({
            requestId: requestB,
            invitationId: invitationB,
            title: 'Besoin audit simulateur',
            quoteStatus: 'ACCEPTED',
            missionStatus: 'AGREED',
            missionId: missionA,
            activityAt: '2026-11-01T00:00:00.000Z'
        })
    ]), me);
    assert.equal(plan.action, 'choose');
    assert.equal(plan.dossiers[0].requestId, requestB);
    assert.equal(plan.dossiers[1].requestId, requestA);
});

test('a contact with several dossiers asks for a choice', () => {
    const plan = resume.inboxOpenPlan(row([
        dossier({ requestId: requestA, invitationId: invitationA, title: 'Haie', quoteStatus: 'ACCEPTED', missionId: missionA }),
        dossier({ requestId: requestB, invitationId: invitationB, title: 'Pelouse', quoteStatus: 'SENT', missionId: null })
    ]), me);
    assert.equal(plan.action, 'choose');
    assert.equal(plan.dossiers.length, 2);
    assert.equal(plan.dossiers[0].payload.requestId, requestA);
    assert.equal(plan.dossiers[1].payload.requestId, requestB);
    assert.equal(plan.thread.requestId, null);
    assert.equal(plan.thread.invitationId, null);
    assert.equal(plan.thread.missionId, null);
    assert.notEqual(plan.dossiers[0].payload.invitationId, plan.dossiers[1].payload.invitationId);
});

test('selecting dossier A then dossier B does not reuse the other invitation', () => {
    const plan = resume.inboxOpenPlan(row([
        dossier({ requestId: requestA, invitationId: invitationA, title: 'Haie', quoteStatus: 'ACCEPTED' }),
        dossier({ requestId: requestB, invitationId: invitationB, title: 'Pelouse', quoteStatus: 'ACCEPTED' })
    ]), me);
    const first = plan.dossiers.find((item) => item.requestId === requestA).payload;
    const second = plan.dossiers.find((item) => item.requestId === requestB).payload;
    assert.equal(first.invitationId, invitationA);
    assert.equal(second.invitationId, invitationB);
    assert.equal(first.missionId, null);
    assert.equal(resume.resumeTriggersPayment(first), false);
    assert.equal(resume.resumeTriggersPayment(second), false);
});

test('an accepted or secured quote is not chosen for the contact', () => {
    const plan = resume.inboxOpenPlan(row([
        dossier({ requestId: requestA, invitationId: invitationA, title: 'Haie', quoteStatus: 'ACCEPTED' }),
        dossier({ requestId: requestB, invitationId: invitationB, title: 'Pelouse', quoteStatus: 'SENT' })
    ]), me);
    assert.equal(plan.action, 'choose');
    assert.equal(plan.payload, undefined);
});

test('an inaccessible or deleted dossier is not reopened', () => {
    const foreign = resume.inboxOpenPlan(row([dossier({
        requestId: requestA,
        invitationId: invitationA,
        requesterId: other,
        providerId: pro
    })]), me);
    assert.equal(foreign.action, 'thread');
    assert.equal(foreign.payload.requestId, null);
    const deleted = resume.inboxOpenPlan(row([]), me);
    assert.equal(deleted.action, 'thread');
    assert.equal(deleted.payload.invitationId, null);
    assert.equal(deleted.payload.missionId, null);
});

test('an account change does not open the previous dossier', () => {
    const plan = resume.inboxOpenPlan(row([dossier({
        requestId: requestA,
        invitationId: invitationA,
        missionId: missionA
    })]), other);
    assert.equal(plan.action, 'thread');
    assert.equal(plan.payload.requestId, null);
    assert.equal(plan.payload.missionId, null);
});

test('a direct thread without a dossier stays generic', () => {
    const plan = resume.inboxOpenPlan(row([], { direct: true }), me);
    assert.equal(plan.action, 'thread');
    assert.equal(plan.payload.requestId, null);
    assert.equal(plan.payload.consult, false);
});

test('an unverified mission id is not copied into the reopened dossier', () => {
    const plan = resume.inboxOpenPlan(row([dossier({
        requestId: requestA,
        invitationId: invitationA,
        missionId: missionA,
        missionChecked: false
    })]), me);
    assert.equal(plan.payload.requestId, requestA);
    assert.equal(plan.payload.missionId, null);
});

test('choices stay newest first and do not invent a missing title', () => {
    const plan = resume.inboxOpenPlan(row([
        dossier({ requestId: requestA, invitationId: invitationA, title: '', quoteStatus: '', missionStatus: '', activityAt: '2026-01-01T00:00:00.000Z' }),
        dossier({ requestId: requestB, invitationId: invitationB, title: 'Pelouse', quoteStatus: 'ACCEPTED', missionStatus: 'IN_PROGRESS', activityAt: '2026-11-01T00:00:00.000Z' })
    ]), me);
    assert.equal(plan.action, 'choose');
    assert.equal(plan.dossiers[0].title, 'Pelouse');
    assert.equal(plan.dossiers[0].quoteStatus, 'ACCEPTED');
    assert.equal(plan.dossiers[0].missionStatus, 'IN_PROGRESS');
    assert.equal(plan.dossiers[1].title, '');
    assert.equal(plan.dossiers[1].quoteStatus, '');
    assert.equal(plan.dossiers[1].payload.requestId, requestA);
    assert.equal(plan.dossiers[0].payload.requestId, requestB);
});

test('fifty dossiers stay ordered and distinct', () => {
    const dossiers = [];
    for (let index = 0; index < 50; index += 1) {
        const suffix = index.toString(16).padStart(12, '0');
        dossiers.push(dossier({
            requestId: 'bbbbbbbb-bbbb-4bbb-8bbb-' + suffix,
            invitationId: 'eeeeeeee-eeee-4eee-8eee-' + suffix,
            title: index % 5 === 0 ? '' : 'Demande ' + index,
            quoteStatus: index % 2 === 0 ? 'SENT' : '',
            activityAt: '2026-01-' + String((index % 28) + 1).padStart(2, '0') + 'T00:00:00.000Z'
        }));
    }
    const plan = resume.inboxOpenPlan(row(dossiers), me);
    assert.equal(plan.action, 'choose');
    assert.equal(plan.dossiers.length, 50);
    const times = plan.dossiers.map((item) => Date.parse(item.activityAt));
    for (let index = 1; index < times.length; index += 1) assert.ok(times[index - 1] >= times[index]);
    const ids = new Set(plan.dossiers.map((item) => item.payload.requestId));
    assert.equal(ids.size, 50);
    assert.equal(plan.dossiers.some((item) => item.title === 'Demande'), false);
});

test('duplicate dossier rows collapse to one choice', () => {
    const plan = resume.inboxOpenPlan(row([
        dossier({ requestId: requestA, invitationId: invitationA, title: 'Haie' }),
        dossier({ requestId: requestA, invitationId: invitationA, title: 'Haie' })
    ]), me);
    assert.equal(plan.action, 'open');
});

test('a reload does not open the saved dossier, an explicit entry still verifies it', () => {
    const stored = {
        id: pro,
        ownerId: me,
        requestId: requestA,
        invitationId: invitationA,
        conversationId: conversation,
        missionId: missionA
    };
    const decision = resume.resumePlan({
        event: 'INITIAL_SESSION',
        sessionUserId: me,
        conversationOpen: false,
        alreadyAttempted: false,
        stored: stored
    });
    assert.equal(decision.action, 'skip');
    assert.equal(decision.reason, 'launch');
    const explicit = resume.resumePlan({
        event: 'INITIAL_SESSION',
        sessionUserId: me,
        conversationOpen: false,
        alreadyAttempted: false,
        explicitEntry: true,
        stored: stored
    });
    assert.equal(explicit.action, 'verify');
    const access = resume.accessPlan(stored, [{
        contactId: pro,
        conversationId: conversation,
        dossiers: [{
            requestId: requestA,
            invitationId: invitationA,
            missionId: missionA,
            missionChecked: true
        }]
    }], null);
    assert.equal(access.action, 'open');
    assert.equal(access.payload.requestId, requestA);
    assert.equal(access.payload.resume, true);
    const refreshed = resume.resumePlan({
        event: 'TOKEN_REFRESHED',
        sessionUserId: me,
        conversationOpen: false,
        alreadyAttempted: false,
        stored: stored
    });
    assert.equal(refreshed.action, 'skip');
});

test('the inbox click uses the plan and does not guess a request', () => {
    const ui = fs.readFileSync(path.join(__dirname, '..', 'messaging-ui.js'), 'utf8');
    const click = ui.slice(ui.indexOf('function openInboxRow'), ui.indexOf('function toggleInboxChoices'));
    assert.match(click, /inboxOpenPlan/);
    assert.match(click, /persistedDossierPayload/);
    assert.ok(click.indexOf('persistedDossierPayload') < click.indexOf('toggleInboxChoices'));
    assert.doesNotMatch(click, /requestId: conversation\.requestId/);
    assert.doesNotMatch(click, /create-milestone-intent|accept_request_quote|send_request_invitations|stripe/i);
    const choice = ui.slice(ui.indexOf('function toggleInboxChoices'), ui.indexOf('function bumpInboxRow'));
    assert.match(choice, /Fil sans dossier/);
    assert.match(choice, /dossier\.payload/);
    assert.equal(choice.split('openConversation(').length - 1, 2);
    const css = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8');
    const rule = css.slice(css.indexOf('#chatModal .lyann-inbox-choices'), css.indexOf('#chatModal .lyann-inbox-choice {'));
    assert.match(rule, /flex:\s*0\s+0\s+auto/);
    assert.match(rule, /max-height:\s*min\(70vh,\s*28rem\)/);
    assert.match(rule, /overflow-y:\s*auto/);
    assert.doesNotMatch(rule, /height:\s*\d/);
});
