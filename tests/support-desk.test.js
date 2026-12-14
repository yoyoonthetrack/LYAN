'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const desk = require('../api/support-desk');
const { canTransition, createOperationsEngine } = require('../api/admin-operations');

const member = 'a3401c97-c68f-4e2f-8b92-b920632b4c50';
const support = 'a1e00000-1ea1-4000-8000-000000000001';

test('une conversation n’obtient pas deux tickets pour le même dossier', () => {
    const tickets = [
        { id: 't1', created_at: '2026-12-01T00:00:00.000Z', conversation_id: 'c1', status: 'open' },
        { id: 't2', created_at: '2026-12-02T00:00:00.000Z', conversation_id: 'c1', status: 'waiting' }
    ];
    const events = {
        t2: [{ action: 'dossier', payload: { entity_type: 'mission', entity_id: 'm1' } }]
    };
    assert.equal(desk.chooseTicket(tickets, events, { type: 'mission', id: 'm1' }).id, 't2');
    assert.equal(desk.chooseTicket(tickets, events, null).id, 't1');
    assert.equal(desk.chooseTicket(tickets, events, { type: 'quote', id: 'q1' }), null);
});

test('une demande résolue revient en attente quand le membre écrit', async () => {
    assert.equal(desk.reopenStatus({ status: 'resolved' }, true), 'waiting');
    assert.equal(desk.reopenStatus({ status: 'in_progress' }, true), null);
    assert.equal(canTransition('resolved', 'waiting'), true);
    const tickets = new Map();
    const messages = [];
    const engine = createOperationsEngine({
        db: {
            async insertTicket(row) { tickets.set(row.id || 't', Object.assign({ id: 't' }, row)); return tickets.get('t'); },
            async getTicket(id) { return tickets.get(id); },
            async updateTicket(id, patch) { tickets.set(id, Object.assign({}, tickets.get(id), patch)); return tickets.get(id); },
            async listMessages() { return messages; },
            async insertMessage(row) { messages.push(row); return row; },
            async listEvents() { return []; },
            async insertEvent() { return null; },
            async listTickets() { return [...tickets.values()]; }
        },
        now: () => '2026-12-14T10:00:00.000Z'
    });
    const created = await engine.createTicket('admin', { subject: 'Aide compte', member_id: member });
    await engine.setStatus('admin', created.ticket.id, 'in_progress');
    await engine.setStatus('admin', created.ticket.id, 'resolved');
    const reopened = await engine.setStatus(member, created.ticket.id, 'waiting');
    assert.equal(reopened.ok, true);
    assert.equal(reopened.ticket.status, 'waiting');
});

test('la réponse Support reste un message ordinaire, donc la notification interne existante s’applique', () => {
    const row = desk.supportReplyRow('conv', support, 'Bonjour, nous regardons votre demande.');
    assert.equal(row.sender_id, support);
    assert.equal(row.content, 'Bonjour, nous regardons votre demande.');
    assert.equal(Object.prototype.hasOwnProperty.call(row, 'message_type'), false);
    const server = fs.readFileSync(path.join(__dirname, '..', 'api', 'server.js'), 'utf8');
    assert.match(server, /authorizeSupportDesk/);
    assert.match(server, /support\.manage/);
});

test('les pièces jointes refusent les fichiers dangereux et acceptent photo et PDF', () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]);
    const photo = desk.validateSupportAttachment({ name: 'capture.png', mime: 'image/png', buffer: png });
    assert.equal(photo.ok, true);
    assert.equal(photo.kind, 'photo');
    const pdf = Buffer.concat([Buffer.from('%PDF-1.7'), Buffer.alloc(16)]);
    const doc = desk.validateSupportAttachment({ name: 'justificatif.pdf', mime: 'application/pdf', buffer: pdf });
    assert.equal(doc.ok, true);
    const html = desk.validateSupportAttachment({ name: 'note.html', mime: 'text/html', buffer: Buffer.from('<html>') });
    assert.equal(html.ok, false);
    const zip = desk.validateSupportAttachment({ name: 'archive.pdf', mime: 'application/pdf', buffer: Buffer.from('PK\u0003\u0004') });
    assert.equal(zip.ok, false);
});

test('la consolidation copie les deux messages et n’en supprime aucun', () => {
    const plan = desk.consolidationPlan([
        { id: 'older', messages: [{ id: 'a', sender_id: support, content: 'Bienvenue A', created_at: '2026-12-01T08:00:00.000Z' }] },
        { id: 'newer', messages: [{ id: 'b', sender_id: support, content: 'Bienvenue B', created_at: '2026-12-02T08:00:00.000Z' }] }
    ]);
    assert.equal(plan.keep_id, 'newer');
    assert.equal(plan.delete, false);
    assert.equal(plan.copies.length, 1);
    assert.equal(plan.copies[0].into, 'newer');
    assert.equal(plan.copies[0].sender_id, support);
    assert.equal(plan.copies[0].content, 'Bienvenue A');
    assert.equal(plan.copies[0].created_at, '2026-12-01T08:00:00.000Z');
    const sql = fs.readFileSync(path.join(__dirname, '..', '132_support_duplicate_consolidation.sql'), 'utf8');
    assert.match(sql, /NE PAS APPLIQUER/);
    assert.doesNotMatch(sql, /DELETE FROM public\.messages/i);
    assert.doesNotMatch(sql, /DELETE FROM public\.conversations/i);
});

test('la liste Support n’est plus coupée à 80 et se pagine', () => {
    const rows = Array.from({ length: 90 }, (_, index) => ({ id: String(index) }));
    const page = desk.pageRows(rows, { offset: 80, limit: 40 });
    assert.equal(page.rows.length, 10);
    assert.equal(page.total, 90);
    assert.equal(page.next_offset, null);
    const counts = desk.countStatuses([
        { status: 'open' },
        { status: 'in_progress' },
        { status: 'waiting' },
        { status: 'resolved' },
        { status: 'closed' }
    ]);
    assert.deepEqual(counts, { open: 1, in_progress: 1, waiting: 1, resolved: 2 });
});

test('la lecture ne réouvre ni une demande résolue après le dernier message ni une page ancienne', () => {
    const ticket = {status:'resolved',resolved_at:'2026-12-14T08:00:00Z'};
    const last = {sender_id:member,created_at:'2026-12-14T08:01:00Z'};
    assert.equal(desk.nextThreadStatus(ticket,last,member),'waiting');
    assert.equal(desk.nextThreadStatus(ticket,last,member,'older'),null);
    assert.equal(desk.nextThreadStatus(ticket,{...last,sender_id:support},member),null);
    assert.equal(desk.nextThreadStatus(ticket,{...last,created_at:ticket.resolved_at},member),null);
    assert.equal(desk.nextThreadStatus(ticket,null,member),null);
});

test('les reçus Support excluent les lectures, réponses et doublons sans masquer une nouvelle arrivée', () => {
    const row = {sender_id:member,is_read:false};
    const messages = [{...row,id:'a'},{...row,id:'b'},{...row,id:'c',sender_id:support},{...row,id:'d',is_read:true}];
    assert.deepEqual(desk.pendingSupportIds(messages,support,new Set(['a','a'])),['b']);
    assert.deepEqual(desk.pendingSupportIds(messages,support,new Set(['a','b'])),[]);
});

test('historique Support restreint au dossier du membre, sans confondre acceptation et signature', () => {
    const quote = {requester_id:member,provider_id:support,status:'ACCEPTED',version:3,
        milestones:[{title:'actuel'}],
        quote_revisions:[{version:2},{version:1,milestones:[{title:'B',display_order:2},{title:'A',display_order:1,private_data:true}]}],
        quote_amendments:[{status:'DECLINED',milestones:null}]};
    assert.equal(desk.supportQuoteHistory(quote,'autre',['HD']),null);
    assert.equal(desk.supportQuoteHistory(quote,member,[]),null);
    const view = desk.supportQuoteHistory(quote,member,['HD']);
    assert.deepEqual(view.revisions.map(r=>r.version),[1,2]);
    assert.deepEqual(view.revisions[0].milestones.map(m=>m.title),['A','B']);
    assert.equal(view.milestones[0].title,'actuel');
    assert.equal(view.amendments[0].status,'DECLINED');
    assert.equal(view.revisions[0].milestones[0].private_data,undefined);
    assert.equal(view.signature,undefined);
    assert.equal(view.provider_id,undefined);
});
