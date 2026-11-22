'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(path.join(__dirname, '..', 'lyann-stripe.js'), 'utf8');
const humanize = new Function(`${source.match(/function humanizeCheckoutError\(err\) \{[\s\S]*?\n    \}/)[0]}; return humanizeCheckoutError;`)();

test('paiement : un réseau défaillant ne montre plus de consigne de développement', () => {
    const message = humanize(new Error('Failed to fetch'));
    assert.match(message, /Aucun versement n’a été confirmé/);
    assert.doesNotMatch(message, /Wi-Fi|Mac|Staging|réseau local/i);
});

test('paiement : une étape déjà financée affiche « déjà sécurisé », jamais l’erreur brute du serveur', () => {
    for (const status of ['FUNDED', 'IN_PROGRESS', 'COMPLETED', 'VALIDATED', 'RELEASED']) {
        assert.equal(humanize(new Error(`Cette Partie n'est pas payable (statut actuel: ${status}).`)), 'Ce paiement est déjà sécurisé.');
    }
    // Une étape annulée n'est pas « déjà sécurisée » : le message d'origine reste.
    assert.match(humanize(new Error("Cette Partie n'est pas payable (statut actuel: CANCELLED).")), /CANCELLED/);
});

test('paiement : le message Stripe.js indisponible est conservé', () => {
    assert.match(humanize(new Error('Impossible de charger Stripe.js')), /formulaire carte/);
});
