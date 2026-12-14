'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const read = file => fs.readFileSync(require.resolve('../' + file), 'utf8');
const router = read('app-router.js');
const chat = read('chat-logic.js');

function fixture() {
    const events = [];
    const window = {
        LYANN_SUPPORT_USER_ID:'support',
        LYANN_API_CLIENT:{
            openSupportConversation:async () => ({data:{id:'thread',supportUserId:'support'}}),
            authorizedBackendJson:async (_,options) => { events.push(JSON.parse(options.body)); }
        },
        LYANN_MESSAGING:{openConversation:async options => options}
    };
    let open;
    const ctx = vm.createContext({window, register:(_,fn)=>{open=fn;},knownLoggedOut:()=>false});
    vm.runInContext(router.slice(router.indexOf("register('support', async"),router.indexOf("register('about',")),ctx);
    vm.runInContext(chat.slice(chat.indexOf('function activeSupportLink'),chat.indexOf('function threadStatusLabel')),ctx);
    return {ctx,open,window,events};
}

test('Support · texte et pièce jointe gardent leur devis même après changement de fil', async () => {
    const {open,window,ctx,events}=fixture();
    const first=await open({quoteId:'q1', requestId:'r1'});
    ctx.currentChatContact={id:'support',supportLink:first.supportLink};
    const snapshot=ctx.activeSupportLink('support');
    assert.equal(ctx.activeSupportLink('other'),null);
    const second=await open({entityType:'quote',entityId:'q2'});
    ctx.currentChatContact={id:'support',supportLink:second.supportLink};
    await ctx.noteSupportThread('support','thread',snapshot);
    ctx.currentChatContact={id:'support'};
    await ctx.noteSupportThread('support','thread',ctx.activeSupportLink('support'));
    await ctx.noteSupportThread('other','private',snapshot);
    assert.deepEqual(events.map(e=>e.entity_id),['q1','q2','q1','']);
    assert.equal(window.__lyannSupportLink,undefined);
    assert.match(chat,/noteSupportThread\(job.contactId, sharedConvId, job.supportLink\)/);
    assert.match(chat,/noteSupportThread\(contactId, sharedConvId, supportLink\)/);
    assert.match(read('messaging-ui.js'),/supportThread \? options.supportLink \|\| null : null/);
});

test('Support · un retour réseau tardif ne détourne pas la navigation', async () => {
    const {open,window,events}=fixture();
    const pending=open({quoteId:'q1'});
    window.__lyannNavEpoch=2;
    assert.equal(await pending,false);
    assert.deepEqual(events,[]);
});

test('Support · le bouton du dossier transmet le devis affiché ou son annonce', () => {
    const source=read('mission-surfaces.js');
    const block=source.slice(source.indexOf('if ((quote?.id || dossier.requestId)'),source.indexOf('const previous = (quotes || dossier.quotes'));
    for (const quote of [null,{id:'shown'}]) {
        let click, result;
        vm.runInNewContext(block,{
            quote,dossier:{requestId:'r'},exit:null,
            document:{createElement:()=>({addEventListener:(_,fn)=>{click=fn;}})},
            shell:{appendChild(){}},window:{LYANN_ROUTER:{go:(_,payload)=>{result=payload;}}}
        });
        click({stopPropagation(){}});
        assert.equal(result.entityType,quote?'quote':'request');
        assert.equal(result.entityId,quote?'shown':'r');
    }
});
