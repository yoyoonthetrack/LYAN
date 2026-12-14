'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const surfaces = require('../mission-surfaces.js');

const explorer = fs.readFileSync('explorer-ui.js', 'utf8');
const router = fs.readFileSync('app-router.js', 'utf8');
const chat = fs.readFileSync('chat-logic.js', 'utf8');
const messaging = fs.readFileSync('messaging-ui.js', 'utf8');

test('la navigation est une capsule flottante en verre blanc', () => {
    const css = fs.readFileSync('style.css', 'utf8');
    const capsule = css.slice(css.indexOf('capsule flottante'));
    assert.match(capsule, /border-radius: 999px !important/);
    assert.match(capsule, /rgba\(255, 255, 255, 0\.58\)/);
    assert.match(capsule, /-webkit-backdrop-filter: blur\(24px\)/);
    assert.match(capsule, /backdrop-filter: blur\(24px\)/);
    assert.match(capsule, /color: #124D35 !important/);
    assert.match(capsule, /background: #F2D475 !important/);
    assert.match(capsule, /rgba\(255, 255, 255, 0\.72\)/);
    assert.match(capsule, /env\(safe-area-inset-bottom, 0px\)/);
    assert.match(capsule, /lyann-nav-veil/);
    assert.doesNotMatch(capsule.slice(0, capsule.indexOf('lyann-inbox-switch')), /background: #124D35 !important/);
});

test('un seul onglet de la barre est actif, même si Annonces se repeint', () => {
    assert.match(router, /function syncShellTab/);
    assert.match(router, /restorePageTab: \(\) => syncShellTab\(pageShellTabId\(\)\)/);
    assert.match(explorer, /lyann-messaging-open/);
    assert.match(explorer, /publicMemberProfileModal/);
    assert.match(explorer, /syncShellTab\(mode === 'annonces' \? 'tab-annonces' : 'tab-lyanneurs'\)/);
    assert.doesNotMatch(explorer, /querySelectorAll\('#tab-annonces, #tab-lyanneurs'\)/);
});

test('la messagerie sépare Conversations et Mes dossiers', () => {
    assert.match(messaging, /inboxMode = 'conversations'/);
    assert.match(messaging, /Mes dossiers/);
    assert.match(messaging, /function paintDossierDirectory/);
    assert.match(messaging, /À traiter/);
    assert.match(messaging, /Terminés, annulés ou remboursés/);
    assert.match(messaging, /threadHint/);
});

test('un paiement déjà sécurisé n’est plus annoncé comme une somme à payer', () => {
    const amount = chat.slice(chat.indexOf('function dossierCompactAmount'), chat.indexOf('function paintActiveDossierCard'));
    assert.match(amount, /label: 'Paiement sécurisé'/);
    assert.match(amount, /label: 'Reste à financer'/);
    assert.match(amount, /label: 'Remboursement effectué'/);
    assert.match(amount, /label: 'Rémunération prévue'/);
    assert.doesNotMatch(amount, /const label = acceptedCancel \? 'Déjà payé' : \(settled \? 'Total payé' : 'À payer'\)/);
});

test('le litige n’est plus expliqué sous l’annulation', () => {
    const actions = chat.slice(chat.indexOf('function paintDossierActions'), chat.indexOf('window.paintDossierActions'));
    assert.match(actions, /Annuler ou trouver un accord/);
    assert.match(actions, /Besoin d’aide \?/);
    assert.match(actions, /appendDisputeHint\(helpBody\)/);
    assert.doesNotMatch(actions, /appendDisputeHint\(wrap\)/);
    assert.match(chat, /Pour arrêter la prestation sans litige/);
});

test('la répartition propose les montants proches sans les sélectionner', () => {
    const sheet = chat.slice(chat.indexOf('function openShareSheet'), chat.indexOf('async function confirmPartialShare'));
    assert.match(sheet, /Total initialement payé/);
    assert.match(sheet, /montants compatibles les plus proches/);
    assert.match(sheet, /Le curseur reste sur la répartition affichée/);
    assert.match(sheet, /Aucun mouvement d’argent ne sera effectué maintenant/);
});

test('le stepper ne marque pas une étape terminée tant qu’elle ne l’est pas', () => {
    const discussing = surfaces.missionStepper({ statusCode: 'discussing' }, null);
    assert.deepEqual(discussing.map((step) => step.state), ['current', 'future', 'future', 'future']);
    const unpaid = surfaces.missionStepper({ statusCode: 'quote_accepted' }, {
        status: 'ACCEPTED',
        milestones: [{ status: 'PENDING' }]
    });
    assert.deepEqual(unpaid.map((step) => step.state), ['done', 'current', 'future', 'future']);
    const secured = surfaces.missionStepper({ statusCode: 'payment_secured' }, {
        status: 'ACCEPTED',
        milestones: [{ status: 'FUNDED' }]
    });
    assert.equal(secured[1].state, 'done');
    assert.equal(secured[2].state, 'current');
    assert.equal(secured[3].state, 'future');
    const done = surfaces.missionStepper({ statusCode: 'done' }, {
        status: 'ACCEPTED',
        milestones: [{ status: 'RELEASED' }]
    });
    assert.deepEqual(done.map((step) => step.state), ['done', 'done', 'done', 'done']);
});
