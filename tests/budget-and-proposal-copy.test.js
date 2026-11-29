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

test('les deux choix de budget remplacent les trois anciennes options', () => {
    const html = fs.readFileSync(path.join(__dirname, '..', 'discover.html'), 'utf8');
    const step = html.slice(html.indexOf('<!-- ETAPE 5 : Tarif -->'), html.indexOf('<!-- ETAPE 6 : Résumé -->'));
    assert.match(step, /value="propositions" checked/);
    assert.match(step, /Les Lyanneurs me proposent leurs prix/);
    assert.match(step, /Recevez des propositions et choisissez celle qui vous convient\./);
    assert.match(step, /value="maximum"/);
    assert.match(step, /J'ai un budget maximum/);
    assert.match(step, /montant maximum que vous souhaitez consacrer/);
    assert.match(step, /id="wizardBudgetInputContainer" hidden/);
    assert.doesNotMatch(step, /Prix fixe|Fourchette de prix|value="devis"|value="fixe"|value="fourchette"/);
    const script = fs.readFileSync(path.join(__dirname, '..', 'script.js'), 'utf8');
    assert.match(script, /price_mode: 'QUOTE'/);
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
