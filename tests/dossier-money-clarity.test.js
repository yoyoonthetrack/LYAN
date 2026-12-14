'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../chat-logic.js'), 'utf8');
function render(provider, refunded = {count: 0}, active = true) {
    const quote = {provider_id: 'p'};
    const breakdown = {
        cancelled: [], refunded,
        secured: { count: +active, serviceCents: active ? 1000 : 0 },
        released: {count: 0}, remaining: {count: +active, serviceCents: 2000, totalCents: 2149}
    };
    const policy = {dossierBreakdown: () => breakdown, forecastQuoteCharges: () => ({
        customerTotalCents: 3298, serviceCents: 3000, customerFeeCents: 298, providerNetCents: 2850, providerFeeCents: 150
    })};
    function element() {
        return {children: [], setAttribute() {}, append(...items) {this.children.push(...items);},
            appendChild(child) {this.append(child);}, toString() {return this.textContent || this.children.join(' ');}};
    }
    const context = {window: {LYANN_FINANCE_POLICY_UI: policy}, getMyId: () => provider ? 'p' : 'c',
        document: {createElement: element}, dossierEuros: String, agreedPartialShare: () => null};
    vm.runInNewContext(source.slice(source.indexOf('function buildDossierMoney'), source.indexOf('// The dossier dock'))
        + source.slice(source.indexOf('function dossierCompactAmount'), source.indexOf('function paintActiveDossierCard')), context);
    return {details: String(context.buildDossierMoney(quote, [{}, {}], policy)),
        compact: context.dossierCompactAmount(quote, [], provider)};
}
test('Le demandeur distingue le devis du solde et du montant sécurisé', () => {
    const {details, compact} = render(false);
    assert.match(details, /Total du devis, frais inclus 3298/);
    assert.match(details, /Reste à payer, frais inclus 2149/);
    assert.match(details, /déjà été payée/);
    assert.equal(compact.value, '2149');
});
test('Le Lyanneur identifie la personne qui doit payer et son propre net', () => {
    const {details, compact} = render(true);
    assert.match(details, /Reste à payer par le demandeur/);
    assert.match(details, /pas encore libérée en votre faveur/);
    assert.equal(compact.value, '2850');
});
test('Un remboursement sans montant confirmé ne reprend jamais le total initial', () => {
    for (const count of [0, 1]) {
        const {compact} = render(false, {count, unknownCount: 1, totalCents: count ? 200 : 0}, false);
        assert.equal(compact.value, 'Montant à confirmer');
    }
    assert.equal(render(false, {count: 1, totalCents: 700}, false).compact.value, '700');
});
