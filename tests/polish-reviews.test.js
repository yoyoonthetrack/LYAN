'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const src = require('node:fs').readFileSync(require.resolve('../chat-logic.js'),'utf8');
function fixture(error, offline=false) {
    const writes=[],messages=[];
    const scope = {currentChatContact:{id:'peer'}, getMyId:()=> 'author', reviewMissionId:()=> 'mission',
        peerReviewsSent:new Set(), addMessageToContact:async(id,msg)=>{if(offline)throw Error();messages.push(msg)},
        window:{LYANN_API_CLIENT:{supabase:{from:()=>({insert:async row=>{writes.push(row);return {error}}})}}}};
    vm.runInNewContext(src.slice(src.indexOf('function peerReviewKey('),src.indexOf('function reviewDismissKey('))+
        src.slice(src.indexOf('async function publishPeerReview('),src.indexOf('function reviewCandidateQuotes(')),scope);
    return {writes,messages,submit:(key='peer:mission')=>scope.publishPeerReview(4,'Très bien',key)};
}
test('Avis : le formulaire reste lié à son dossier et ne peut pas publier sur un autre',async()=>{
    const f=fixture();
    await assert.rejects(f.submit('peer:previous'),/changé/);
    assert.equal(f.writes.length,0);
    await f.submit();
    assert.equal(await f.submit(),'duplicate');
    assert.equal(f.writes.length,1);
    assert.equal(f.writes[0].mission_id,'mission');
    assert.equal(f.messages.length,1);
});
test('Avis : conflit serveur sans double message et erreur sans faux succès',async()=>{
    const f=fixture({code:'23505'});
    assert.equal(await f.submit(),'duplicate');
    assert.equal(f.messages.length,0);
    await assert.rejects(fixture({code:'42501'}).submit(),/non enregistré/);
});
test('Avis : une panne de messagerie ne relance pas un avis enregistré',async()=>{
    const f=fixture(null,true);
    assert.equal(await f.submit(),'chat-unavailable');
    assert.equal(await f.submit(),'duplicate');
    assert.equal(f.writes.length,1);
});
