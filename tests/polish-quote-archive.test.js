'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const src = fs.readFileSync(require.resolve('../chat-logic.js'), 'utf8');
function render(quote) {
    const document = {createElement: tag => ({
        tag, children: [], textContent: '',
        appendChild(child) { this.children.push(child); },
        get childElementCount() { return this.children.length; },
        style: {},
        set innerHTML(value) { throw Error('HTML inattendu'); }
    })};
    const api = {};
    vm.runInNewContext(src.slice(src.indexOf('function appendQuoteArchive('), src.indexOf('window.openPreviousQuoteVersion =')), {window:api,document});
    const host = document.createElement('div');
    api.appendQuoteArchive(host,quote);
    return JSON.stringify(host);
}
test('Devis : versions du seul dossier affiché, jalons et descriptions conservés',()=>{
    const out = render({id:'q',status:'ACCEPTED',version:3,archivedRevisions:[
        {quote_id:'q',version:1,description:'Création',milestones:[{title:'Tonte',amount:10,description:'<terrain>'}]},
        {quote_id:'autre',version:2,description:'étranger'},
        {quote_id:'q',version:2,description:'Modifié',total_amount:23},
        {quote_id:'q',version:3,description:'doublon'}
    ]});
    assert.match(out,/Version 3.*Référence · q.*Proposition acceptée.*Aucun document signé/);
    assert.match(out,/Version 2 · 23 €.*Modifié.*Version initiale.*Création.*Tonte · 10 € · <terrain>/);
    assert.doesNotMatch(out,/étranger|doublon|pas disponibles/);
});
test('Devis : absence d’original, aucune version ni acceptation inventée',()=>{
    const out = render({id:'q',status:'SENT',version:3,previousRevision:{quote_id:'q',version:2}});
    assert.match(out,/pas disponibles/);
    assert.doesNotMatch(out,/Version initiale|acceptée/);
    assert.doesNotMatch(render({id:'q'}),/Version 1|acceptée/);
});
