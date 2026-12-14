const test=require('node:test');
const assert=require('node:assert/strict');
const {defaults,rules,matches,places}=require('./targeting');
const {templates}=require('./email');
const register=require('../api/marketing');
const local={...defaults,local:true,homes:['971'],role:'helper',minimum:1};
const member={home:'971',consent:true,service:true,pro:false,missions:[
    {role:'helper',status:'COMPLETED',area:'972'},
    {role:'client',status:'COMPLETED',area:'971'},
    {role:'helper',status:'CANCELLED',area:'971'}
]};
test('single territory fails closed for empty, multiple or invalid codes',()=>{
    for(const homes of [[],['971','972'],['GP'],[''],[971],['toString']])
        assert.throws(()=>rules({...local,homes}));
    for (const home of Object.keys(places))
        assert.equal(matches({...member,home},local),home==='971');
});
test('mission territory, role, count and profile territory are independent',()=>{
    assert.ok(matches(member,{...local,area:'972'}));
    assert.ok(!matches(member,{...local,area:'971'}));
    assert.ok(matches(member,{...local,area:'971',role:'client'}));
    assert.ok(!matches(member,{...local,minimum:2}));
    assert.ok(!matches({...member,missions:[{...member.missions[0],area:null}]},{...local,area:'972'}));
    assert.ok(!matches({...member,home:null},local));
});
test('consent, service and pro conditions always intersect',()=>{
    assert.ok(!matches({...member,consent:false},defaults));
    assert.ok(!matches(member,{...local,pro:true}));
    assert.ok(!matches({...member,service:false},{...local,service:true}));
    assert.ok(matches({...member,missions:[]},{...defaults,role:'none'}));
});
test('completion requires provider and scheduled broadcasts need a date',()=>{
    assert.throws(()=>rules({...defaults,kind:'completion'}));
    assert.throws(()=>rules({...defaults,kind:'once'}));
    assert.equal(rules({...local,kind:'completion'}).role,'helper');
});
function routes(db) {
    const map={};
    register({post:(p,f)=>map[p]=f,get:()=>{}},db,async()=>({authorized:true}));
    return async (body,path='')=>{
        let outcome;
        await map['/v1/admin/marketing'+path]({body},{set(){},sendStatus(code){outcome=code},status(code){outcome=code;return this},json(data){outcome=outcome||data}});
        return outcome;
    };
}
test('estimate returns an aggregate only, validates before database access',async()=>{
    const api=routes({rpc:(name,args,opts)=>{
        assert.equal(name,'mail_members');
        assert.deepEqual(opts,{count:'exact',head:true});
        assert.deepEqual(args.filters.homes,['971']);
        return {count:7};
    }});
    assert.deepEqual(await api({rules:local,audience:'all'},'/estimate'),{count:7});
    assert.equal(await api({rules:{...local,homes:[]},audience:'all'},'/estimate'),400);
});
test('cannot activate an existing audience without opt-in or in live mode',async()=>{
    const api=routes(null);
    const row={...templates[0],active:true,id:'preview',live:false,rules:{...local,kind:'once',at:'2099-01-01T00:00:00Z'}};
    const old=process.env.MAIL_MODE;
    try{
        process.env.MAIL_MODE='dry-run';
        assert.equal(await api(row),409);
        assert.equal(await api({...row,confirmExisting:true,rules:{...row.rules,at:'2000-01-01T00:00:00Z'}}),409);
        assert.equal(await api({...row,rules:{...local,kind:'completion'}}),409);
        Object.assign(process.env,{MAIL_MODE:'live',MAIL_RESEND_KEY:'mock',MAIL_FROM:'mock',MAIL_START:'2020-01-01'});
        assert.equal(await api({...row,live:true,confirmExisting:true}),409);
    }finally{process.env.MAIL_MODE=old;}
});
test('missing targeting never expands audience and a new campaign starts inactive', async () => {
    const api=routes(null);
    assert.equal(await api({audience:'all'},'/estimate'),400);
    assert.equal(await api({...templates[0],live:false}),400);
    assert.equal(await api({...templates[0],rules:defaults,active:true,live:false}),400);
});
test('only the explicit production runtime may leave simulation', async t => {
    const previous={...process.env};
    t.after(()=>{
        for (const k of Object.keys(process.env)) if (!(k in previous)) delete process.env[k];
        Object.assign(process.env,previous);
    });
    const api=routes(null);
    Object.assign(process.env,{MAIL_MODE:'live',MAIL_TEST:'enabled',MAIL_RESEND_KEY:'mock',MAIL_FROM:'mock',MAIL_START:'2020-01-01'});
    const prod='https://bmbmdnytctdxktwjmmqn.supabase.co';
    for (const [VERCEL_ENV,LYANN_RUNTIME,SUPABASE_URL] of [
        ['','',prod],['preview','production',prod],['production','staging',prod],
        ['production','production','https://tdktfbtqceldlaeqjtow.supabase.co']
    ]) {
        Object.assign(process.env,{VERCEL_ENV,LYANN_RUNTIME,SUPABASE_URL});
        assert.deepEqual(await api({...templates[0],live:false},'/test'),{simulation:true});
        assert.equal(await api({...templates[0],live:true},'/test'),409);
    }
});
