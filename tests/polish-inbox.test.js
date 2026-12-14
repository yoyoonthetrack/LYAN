'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

test('Inscription : refus lisible sans recopier l’adresse ni le message du fournisseur', () => {
    const source = fs.readFileSync('api-client.js','utf8');
    const normalize = vm.runInNewContext('(' + source.match(/function normalizeAuthError\(error\) \{[\s\S]*?\n\}/)[0] + ')');
    for (const err of [{message:'Email address "qa@example.com" is invalid'}, {code:'email_address_invalid'}]) {
        const result = normalize(err);
        assert.equal(result.code,'email_address_invalid');
        assert.match(result.message,/autre adresse/);
        assert.doesNotMatch(result.message,/@/);
    }
    assert.equal(normalize({message:'Email not confirmed'}).code,'email_not_confirmed');
});

test('Deux fils récents : une seule lecture des participants par étape, sans perte de message', async () => {
    const threads = [1,2].map(i=>({conversation_id:'00000000-0000-4000-8000-00000000000'+i,user_id:'contact'+i}));
    const messages = threads.map((row,i)=>({...row,id:'msg'+i,sender_id:row.user_id,content:'Bonjour',created_at:'2026-12-14T09:00:00Z',is_read:false}));
    const tables = {conversation_participants:threads, messages, public_profiles:threads.map(t=>({id:t.user_id,first_name:t.user_id}))};
    const calls = [];
    const supabase = {from(table) {
        calls.push(table);
        let data = tables[table] || [];
        return {
            select(){return this}, in(){return this}, neq(){return this}, order(){return this}, limit(){return this},
            eq(k,v){if(k==='conversation_id')data=data.filter(t=>t[k]===v);return this},
            then(ok){return Promise.resolve({data}).then(ok)}
        };
    }};
    const window = { LYANN_API_CLIENT:{supabase} };
    vm.runInNewContext(fs.readFileSync('messaging-repository.js','utf8'), {window});
    const repo = window.LYANN_MESSAGING_REPOSITORY;
    const [rows, second] = await Promise.all([repo.warmInbox('me'),repo.warmInbox('me')]);
    assert.equal(rows.length,2);
    assert.equal(rows,second);
    assert.equal(calls.filter(t=>t==='conversation_participants').length,2);
    for (const row of rows) {
        assert.equal(row.unreadCount,1);
        assert.equal(repo.peekMessages('me',row.contactId)[0].id,messages.find(m=>m.sender_id===row.contactId).id);
        assert.equal(repo.peekMessages('other',row.contactId),null);
    }
});
