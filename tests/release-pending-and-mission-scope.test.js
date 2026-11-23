'use strict';

// Messagerie ↔ devis ↔ paiement : validation avec versement en attente du compte du Lyanneur, mission du bon dossier,
// paiement contesté considéré comme déjà financé. Les règles métier (plafond, frais, étapes) ne changent pas.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const chat = read('chat-logic.js');
const api = read('api-client.js');
const server = read('api/server.js');

test('le serveur répond « validée, versement en attente » en succès, jamais en erreur', () => {
    const answers = [...server.matchAll(/success: true,\s*eligible: false,\s*status: "VERSEMENT_LYANNEUR_EN_ATTENTE"/g)];
    assert.equal(answers.length, 3, 'compte absent, compte incomplet, vérification Stripe indisponible');
});

test('le client traite ce statut comme une validation enregistrée, pas comme un échec', async () => {
    const block = api.match(/async releaseMilestonePayment\([\s\S]*?\n    \},/)[0];
    const events = [];
    const build = (data, error) => new Function('emitLyannClientEvent', `return { supabase: { auth: { getSession: async () => ({ data: { session: { user: { id: 'u' } } } }) } },
        authorizedBackendJson: async () => ({ data: ${JSON.stringify(data)}, error: ${JSON.stringify(error || null)} }), ${block.replace(/,\s*$/, '')} };`)((...args) => events.push(args));
    const waiting = await build({ success: true, eligible: false, status: 'VERSEMENT_LYANNEUR_EN_ATTENTE', message: 'Partie validée.' }).releaseMilestonePayment('m1');
    assert.equal(waiting.status, 'VERSEMENT_LYANNEUR_EN_ATTENTE');
    assert.equal(events.length, 1, 'le dossier est rafraîchi');
    assert.equal(events[0][1].pending, true);
    const released = await build({ success: true, status: 'RELEASED' }).releaseMilestonePayment('m1');
    assert.equal(released.status, 'RELEASED');
    await assert.rejects(build({ success: false, status: 'VERSEMENT_LYANNEUR_EN_ATTENTE', error: 'non' }).releaseMilestonePayment('m1'), /non/);
    await assert.rejects(build({ success: true, status: 'AUTRE' }).releaseMilestonePayment('m1'), /versement n’a pas abouti/);
    await assert.rejects(build(null, { message: 'x' }).releaseMilestonePayment('m1'), /versement n’a pas abouti/);
});

test('la messagerie n\'annonce un versement effectué que pour RELEASED ; en attente, elle le dit sans marquer la Partie versée', () => {
    const confirm = chat.slice(chat.indexOf("else if (actionId === 'CONFIRM_DONE')"), chat.indexOf("else if (actionId === 'LEAVE_REVIEW')"));
    assert.match(confirm, /const waiting = result && result\.success !== false && result\.status === 'VERSEMENT_LYANNEUR_EN_ATTENTE'/);
    assert.match(confirm, /if \(!released && !waiting\)/);
    assert.match(confirm, /if \(released\) patchOpenMilestoneStatus\(/);
    assert.doesNotMatch(confirm, /\n\s*patchOpenMilestoneStatus\(resolvedMilestoneId \|\| preferred, 'RELEASED'\);/);
    const waitingBranch = confirm.slice(confirm.indexOf('if (waiting) {'));
    assert.ok(waitingBranch.indexOf('return;') < waitingBranch.indexOf('Bravo pour ce beau Lyannage'), 'aucun bravo ni demande d\'avis tant que rien n\'est versé');
    assert.match(waitingBranch, /Validation enregistrée\./);
});

function loadScope() {
    const body = [chat.match(/function missionRequestIdOf\(mission\) \{[\s\S]*?\n\}/)[0], chat.match(/function missionIdForRequest\(contact, requestId\) \{[\s\S]*?\n\}/)[0]].join('\n');
    return new Function(`${body}; return missionIdForRequest;`)();
}

test('une mission n\'est jamais rattachée au devis ou au paiement d\'une autre annonce', () => {
    const missionIdForRequest = loadScope();
    const contact = { threadMission: { id: 'M-A', related_request_id: 'R-A' }, activeDossier: { missionId: 'M-B', requestId: 'R-B' }, missionId: 'M-A' };
    assert.equal(missionIdForRequest(contact, 'R-A'), 'M-A');
    assert.equal(missionIdForRequest(contact, 'R-B'), 'M-B', 'le dossier actif porte sa propre mission');
    assert.equal(missionIdForRequest(contact, 'R-C'), null, 'aucune mission pour une annonce sans mission');
    assert.equal(missionIdForRequest({ threadMission: { id: 'M-A' } }, 'R-X'), 'M-A', 'mission sans annonce connue : conservée');
    assert.equal(missionIdForRequest({ missionId: 'M-Z' }, null), 'M-Z');
    assert.equal(missionIdForRequest({ missionId: 'M-Z' }, 'R-1'), null);
});

test('devis : les deux chemins de contexte utilisent la mission du bon dossier', () => {
    assert.match(chat, /missionId: missionIdForRequest\(c, requestId\)/);
    assert.match(chat, /missionId: missionIdForRequest\(contact, contact\.requestId/);
    assert.doesNotMatch(chat, /missionId: \(c\.threadMission && c\.threadMission\.id\) \|\| c\.missionId/);
});

test('un paiement contesté compte comme déjà financé : le bouton Payer ne rouvre pas la carte', () => {
    assert.match(chat, /p\.payment_status === 'SUCCEEDED' \|\| p\.payment_status === 'DISPUTED'/);
});

test('avant de bloquer un paiement faute de compte de versement, l\'état du compte est relu', () => {
    const pay = chat.slice(chat.indexOf("else if (actionId === 'PAY_MISSION')"), chat.indexOf("else if (actionId === 'MARK_DONE')"));
    assert.ok(pay.indexOf('ensurePayoutReadiness(providerId)') < pay.indexOf('payoutPromptForQuote(payingQuote)'));
});
