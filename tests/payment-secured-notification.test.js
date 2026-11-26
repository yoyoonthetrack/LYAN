const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { paymentSecuredCopy, fundsReleasedCopy, refundConfirmedCopy } = require('../api/deal-notification-copy.js');
const policy = require('../deal-notification-policy.js');

const server = fs.readFileSync(path.join(__dirname, '..', 'api', 'server.js'), 'utf8');
const chat = fs.readFileSync(path.join(__dirname, '..', 'chat-logic.js'), 'utf8');

const REQ = 'b6869f7a-6071-46e0-9a5e-f28b9df65a30';
const PRO = 'da5ffd3f-0d61-4db7-81cf-5ca68a551aa6';
const MS = '8056a1f8-0a29-4078-b0c7-89aeabf53bd0';
const REQUEST = '11111111-1111-4111-8111-111111111111';
const PAY = '847e8d6b-cb68-4681-8460-05f7c8e1311c';

test('texte demandeur et Lyanneur : montants dynamiques tirés de la ligne de paiement', () => {
    const facts = { totalCents: 18540, netCents: 17460, milestoneTitle: 'Diagnostic et acompte' };
    const req = paymentSecuredCopy({ ...facts, role: 'requester' });
    const pro = paymentSecuredCopy({ ...facts, role: 'provider' });
    assert.equal(req.body, 'Votre paiement de 185,40 € est sécurisé pour le jalon Diagnostic et acompte.');
    assert.equal(pro.body, 'Les fonds du jalon Diagnostic et acompte sont sécurisés. Vous recevrez 174,60 € après validation et libération, sous réserve des conditions applicables.');
    assert.equal(req.type, 'MISSION_PAYMENT_SECURED');
    assert.equal(pro.type, 'MISSION_PAYMENT_SECURED');
});

test('aucun montant ni titre codé en dur : d’autres données donnent d’autres textes', () => {
    const a = paymentSecuredCopy({ role: 'requester', totalCents: 14900 + 450, milestoneTitle: 'Peinture salon' });
    const b = paymentSecuredCopy({ role: 'provider', netCents: 9700, milestoneTitle: 'Peinture salon' });
    assert.match(a.body, /Votre paiement de 153,50 € est sécurisé pour le jalon Peinture salon\./);
    assert.match(b.body, /Les fonds du jalon Peinture salon sont sécurisés\. Vous recevrez 97,00 € /);
    assert.doesNotMatch(a.body + b.body, /185,40|174,60|Diagnostic/);
    const source = fs.readFileSync(path.join(__dirname, '..', 'api', 'deal-notification-copy.js'), 'utf8');
    const fn = source.slice(source.indexOf('function paymentSecuredCopy'), source.indexOf('// Provider: the transfer'));
    assert.doesNotMatch(fn, /\d+[,.]\d{2}|\d{4,}/, 'aucun montant littéral dans le texte');
});

test('données manquantes : jamais « undefined », « NaN » ni de promesse chiffrée inventée', () => {
    for (const role of ['requester', 'provider']) {
        for (const facts of [{}, { totalCents: null, netCents: undefined }, { totalCents: 'abc', netCents: -5, milestoneTitle: '   ' }]) {
            const c = paymentSecuredCopy({ ...facts, role });
            assert.doesNotMatch(c.body, /undefined|NaN|null|€/);
            assert.match(c.body, /cette étape/);
        }
    }
    assert.match(paymentSecuredCopy({ role: 'provider' }).body, /sous réserve des conditions applicables/);
});

test('le texte Lyanneur ne présente jamais les fonds comme déjà versés', () => {
    const body = paymentSecuredCopy({ role: 'provider', netCents: 17460, milestoneTitle: 'X' }).body;
    assert.match(body, /après validation et libération/);
    assert.doesNotMatch(body, /versé|arrivé|virement/i);
});

// --- comportement réel de notifyPaymentSecured, avec une base simulée qui applique la même idempotence que lyann_insert_notification ---
function buildHarness({ paymentStatus = 'SUCCEEDED', missionBlocked = false } = {}) {
    const notifications = [];
    const payments = { [PAY]: { id: PAY, payment_status: paymentStatus, customer_total_cents: 18540, provider_net_cents: 17460 } };
    const supabaseAdmin = {
        rpc: async (name, args) => {
            assert.equal(name, 'lyann_insert_notification');
            const duplicate = notifications.some((n) => n.user_id === args.p_user_id && n.type === args.p_type && n.entity_id === args.p_entity_id);
            if (!duplicate) notifications.push({ user_id: args.p_user_id, type: args.p_type, title: args.p_title, body: args.p_body, entity_type: args.p_entity_type, entity_id: args.p_entity_id });
            return { error: null };
        },
        from: (table) => ({
            select: () => ({
                eq: (_c, value) => ({
                    maybeSingle: async () => (table === 'payments' ? { data: payments[value] || null } : { data: null })
                })
            })
        })
    };
    const grab = (name) => {
        const start = server.indexOf(`async function ${name}(`);
        assert.ok(start > 0, name);
        const end = server.indexOf('\n}\n', start) + 3;
        return server.slice(start, end);
    };
    const code = [grab('notifyDealParty'), grab('notifyPaymentSecured')].join('\n');
    const loadMilestoneDeal = async () => ({
        milestone: { id: MS, title: 'Diagnostic et acompte' },
        quote: { requester_id: REQ, provider_id: PRO, request_id: REQUEST },
        mission: { requester_id: REQ, helper_id: PRO }
    });
    const factory = new Function('supabaseAdmin', 'loadMilestoneDeal', 'missionBlocksMoneyStep', 'paymentSecuredCopy', 'console',
        code + '\nreturn { notifyPaymentSecured };');
    const api = factory(supabaseAdmin, loadMilestoneDeal, () => missionBlocked, paymentSecuredCopy, { error() {} });
    return { notifications, payments, ...api };
}

test('paiement confirmé : une notification par partie, avec les montants réels', async () => {
    const h = buildHarness();
    assert.equal(await h.notifyPaymentSecured({ payment: { id: PAY, milestone_id: MS } }), true);
    assert.equal(h.notifications.length, 2);
    const toReq = h.notifications.find((n) => n.user_id === REQ);
    const toPro = h.notifications.find((n) => n.user_id === PRO);
    assert.equal(toReq.body, 'Votre paiement de 185,40 € est sécurisé pour le jalon Diagnostic et acompte.');
    assert.match(toPro.body, /^Les fonds du jalon Diagnostic et acompte sont sécurisés\. Vous recevrez 174,60 € après validation et libération/);
    assert.equal(toReq.entity_type, 'milestone');
    assert.equal(toReq.entity_id, `${PRO}:${MS}:${REQUEST}:${PAY}`);
    assert.equal(toPro.entity_id, `${REQ}:${MS}:${REQUEST}:${PAY}`);
});

test('webhook rejoué : aucune deuxième notification', async () => {
    const h = buildHarness();
    await h.notifyPaymentSecured({ payment: { id: PAY, milestone_id: MS } });
    await h.notifyPaymentSecured({ payment: { id: PAY, milestone_id: MS } });
    await h.notifyPaymentSecured({ payment: { id: PAY, milestone_id: MS } });
    assert.equal(h.notifications.length, 2);
});

test('rien n’est annoncé si la ligne n’est pas SUCCEEDED ou si la mission est annulée', async () => {
    for (const status of ['CREATED', 'REQUIRES_ACTION', 'PROCESSING', 'FAILED', 'REFUNDED', 'DISPUTED']) {
        const h = buildHarness({ paymentStatus: status });
        assert.equal(await h.notifyPaymentSecured({ payment: { id: PAY, milestone_id: MS } }), false, status);
        assert.equal(h.notifications.length, 0, status);
    }
    const cancelled = buildHarness({ missionBlocked: true });
    assert.equal(await cancelled.notifyPaymentSecured({ payment: { id: PAY, milestone_id: MS } }), false);
    assert.equal(cancelled.notifications.length, 0);
    const none = buildHarness();
    assert.equal(await none.notifyPaymentSecured({ payment: null }), false);
});

test('le webhook n’appelle la notification qu’après l’écriture du paiement, et jamais pour une ligne préservée', () => {
    const start = server.indexOf("case 'payment_intent.succeeded'");
    const end = server.indexOf("case 'payment_intent.requires_action'");
    const block = server.slice(start, end);
    const write = block.indexOf(".update(paymentUpdate)");
    const notify = block.indexOf('notifyPaymentSecured({ payment })');
    assert.ok(write > 0 && notify > write, 'notification après l’écriture du statut');
    assert.match(block, /if \(funded\.preserve_payment !== true\) await notifyPaymentSecured/);
    assert.ok(notify > block.indexOf('announceAcceptedQuoteInConversation'));
    assert.ok(notify < block.indexOf("lyann_save_card"), 'avant la sauvegarde de carte, qui ne doit pas la retarder');
    // Une panne de notification ne casse pas le webhook : la fonction capture tout.
    const fn = server.slice(server.indexOf('async function notifyPaymentSecured'), server.indexOf('// The provider learns that the transfer'));
    assert.match(fn, /catch \(e\) \{[\s\S]*return false;/);
});

test('la clé d’idempotence est par paiement et la cible de navigation reste valide', () => {
    const entityId = `${PRO}:${MS}:${REQUEST}:${PAY}`;
    const target = policy.parseNotificationTarget({ type: 'MISSION_PAYMENT_SECURED', entity_type: 'milestone', entity_id: entityId }, {});
    assert.equal(target.route, 'messages');
    assert.equal(target.contactId, PRO);
    assert.equal(target.milestoneId, MS);
    assert.equal(target.requestId, REQUEST);
});

test('pas de doublon avec le message de chat ni avec le push', () => {
    // Le message explicatif du chat porte un marqueur et ne produit ni son, ni push.
    assert.match(chat, /metadata: \{ kind: 'payment_secured_notice' \}/);
    const text = 'Le paiement est sécurisé. La mission peut commencer.\n\nQuand elle sera accomplie…';
    assert.equal(policy.shouldSkipNewMessagePush({ type: 'NEW_MESSAGE', body: text }), true);
    assert.equal(policy.shouldSkipNewMessagePush({ type: 'NEW_MESSAGE', body: 'Autre', metadata: { kind: 'payment_secured_notice' } }), true);
    assert.equal(policy.shouldSkipChime({ type: 'NEW_MESSAGE', body: text, read: false }, {}, {}), true);
    // Un vrai message humain reste notifié.
    assert.equal(policy.shouldSkipNewMessagePush({ type: 'NEW_MESSAGE', body: 'Bonjour, je passe demain ?' }), false);
    assert.equal(policy.isHumanChatMessage({ type: 'NEW_MESSAGE', body: 'Bonjour', metadata: {} }), true);
    assert.equal(policy.isHumanChatMessage({ type: 'NEW_MESSAGE', body: text, metadata: { kind: 'payment_secured_notice' } }), false);
    // La notification dédiée n’est pas dans la liste des push : une seule alerte in-app, pas de push de plus.
    const pushQueue = fs.readFileSync(path.join(__dirname, '..', 'api', 'push-queue.js'), 'utf8');
    assert.doesNotMatch(pushQueue, /MISSION_PAYMENT_SECURED/);
});

test('migration 109 locale : saute NEW_MESSAGE pour le marqueur, rollback fidèle, aucune écriture de données', () => {
    const up = fs.readFileSync(path.join(__dirname, '..', '109_payment_secured_notice_skip.sql'), 'utf8');
    const down = fs.readFileSync(path.join(__dirname, '..', '109_payment_secured_notice_skip_rollback.sql'), 'utf8');
    assert.match(up, /IN \('payout_ready', 'payment_secured_notice'\)/);
    assert.match(down, /= 'payout_ready'/);
    assert.doesNotMatch(down, /payment_secured_notice/);
    for (const sql of [up, down]) {
        assert.match(sql, /^BEGIN;/m);
        assert.match(sql, /COMMIT;\s*$/);
        assert.doesNotMatch(sql.replace(/--.*$/gm, ''), /\b(DELETE|DROP|TRUNCATE|UPDATE\s+public\.(payments|notifications))\b/i);
        assert.match(sql, /REVOKE ALL ON FUNCTION public\.lyann_notify_on_message\(\) FROM PUBLIC, anon, authenticated;/);
        // Les types techniques déjà ignorés le restent.
        assert.match(sql, /'payment_secured'/);
        assert.match(sql, /system_card/);
    }
});

test('libération, remboursement et échec : textes issus d’états réels, sans doublon de type', () => {
    assert.match(fundsReleasedCopy({ netCents: 17460 }).body, /174,60 €/);
    assert.match(refundConfirmedCopy({ role: 'requester', cents: 18540 }).body, /185,40 €/);
    const types = new Set([
        paymentSecuredCopy({ role: 'requester' }).type,
        fundsReleasedCopy({}).type,
        refundConfirmedCopy({ role: 'requester' }).type,
        refundConfirmedCopy({ role: 'provider' }).type
    ]);
    assert.equal(types.size, 4, 'un type par événement : la clé d’idempotence ne les confond jamais');
    // L’échec de paiement a son producteur SQL idempotent par tentative (migration 55).
    const failed = fs.readFileSync(path.join(__dirname, '..', '55_payment_failed_notification.sql'), 'utf8');
    assert.match(failed, /v_old IS NOT DISTINCT FROM 'FAILED'/);
});
