const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {validateSupportAttachment}=require('../api/support-desk');
test('Support rejects mismatched, empty and oversized images',()=>{
    for(const buffer of [Buffer.from('not a picture'),Buffer.alloc(0),Buffer.concat([Buffer.from('ffd8ff','hex'),Buffer.alloc(10*1024*1024)])])
        assert.equal(validateSupportAttachment({name:'photo.jpg',mime:'image/jpeg',buffer}).ok,false);
    assert.equal(validateSupportAttachment({name:'photo.jpg',mime:'image/jpeg',buffer:Buffer.from('ffd8ffe0','hex')}).ok,true);
});
test('Staging: explicit dry-run despite live configuration',async()=>{
    const register=require('../api/marketing');
    const routes={};
    const app={get(){},post:(path,fn)=>{routes[path]=fn}};
    const env={...process.env};
    try{
        Object.assign(process.env,{LYANN_RUNTIME:'staging',MAIL_MODE:'live',MAIL_RESEND_KEY:'mock',MAIL_FROM:'mock',MAIL_START:'2026-01-01',MAIL_TEST:'enabled'});
        register(app,null,async()=>({authorized:true,email:'demo@example.invalid'}));
        let result;
        await routes['/v1/admin/marketing/test']({body:{...require('../marketing/email').templates[0],live:false}},{
            set(){},json:data=>{result=data},status(){return this},sendStatus:code=>{result=code}
        });
        assert.deepEqual(result,{simulation:true});
    }finally{for(const k of Object.keys(process.env))if(!(k in env))delete process.env[k];Object.assign(process.env,env)}
});
test('Support and Studio markup retained once',()=>{
    const html=fs.readFileSync('admin.html','utf8');
    for(const id of ['sec-support','supportDesk','supportDeskCounts','supportInboxTableBody','supportReplyForm','supportNoteForm','mailOpen','supportDeskMore'])
        assert.equal(html.split('id="'+id+'"').length,2,id);
    assert.equal(html.match(/<section id="sec-/g).length,35);
});
