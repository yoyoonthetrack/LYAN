'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('node:vm');

function loadFormat() {
    const context = { window: {} };
    vm.createContext(context);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'annonce-format.js'), 'utf8'), context);
    return context.window.LYANN_ANNONCE_FORMAT;
}

test('la publication d’une annonce ne demande plus de budget', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'discover.html'), 'utf8');
    const wizard = html.slice(html.indexOf('id="modal-request-help"'), html.indexOf('id="modalCompleteProfile"'));
    assert.doesNotMatch(wizard, /data-step="5"|wizardBudget|Prix fixe|Fourchette de prix|budget maximum/i);
    assert.match(wizard, /Et pour le prix \?/);
    assert.match(wizard, /Les Lyanneurs vous proposeront leurs prix/);
    assert.match(wizard, /Publier une annonce ne vous engage à rien\./);
    const script = fs.readFileSync(path.join(__dirname, '..', 'script.js'), 'utf8');
    assert.match(script, /publishedRequestSteps = \[1, 2, 4, 6\]/);
    assert.match(script, /price_mode: 'QUOTE', budget: null, budget_max: null/);
    assert.match(script, /wizardPreservedPrice/);
    assert.match(script, /price_mode: 'FIXED'/);
    assert.match(script, /price_mode: 'RANGE'/);
});

test('les anciennes annonces gardent leur type de budget à l’affichage', () => {
    const format = loadFormat();
    assert.equal(format.priceLabel({ price_mode: 'QUOTE' }), 'Les Lyanneurs me proposent leurs prix');
    assert.equal(format.priceLabel({ price_mode: 'FIXED', budget: 80 }), '80 € maximum');
    assert.equal(format.priceLabel({ price_mode: 'RANGE', budget: 40, budget_max: 90 }), '40 – 90 €');
    assert.equal(format.priceLabel({ budget: 25 }), '25 € maximum');
});

test('l’acceptation confirme l’accord sans changer le geste', () => {
    const chat = fs.readFileSync(path.join(__dirname, '..', 'chat-logic.js'), 'utf8');
    assert.match(chat, /Vous avez trouvé un accord !/);
    assert.match(chat, /acceptRequestQuote\(quoteId, acceptance\.version\)/);
    assert.match(chat, /Accepter la proposition/);
    assert.match(chat, /Faire une proposition/);
    assert.match(chat, /Demander un prix/);
});
