// Only embedded, ephemeral PostgreSQL. No URL, secrets or remote connections.
const { PGlite } = require('@electric-sql/pglite');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { defaults } = require('./targeting');
const { randomUUID } = require('node:crypto');

(async () => {
    const db = new PGlite('memory://');
    const query = async (sql,...values) => (await db.query(sql,values)).rows;
    const count = async (table='mail_due') => (await query('select count(*)::int as n from '+table))[0].n;
    try {
        await db.exec(`
            create role anon; create role authenticated; create role service_role bypassrls;
            create schema auth;
            create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz, deleted_at timestamptz,banned_until timestamptz);
            create table profiles(id uuid primary key, territory text, is_agent boolean default false,
                restriction_status text default 'none', account_type text default 'real', is_pro boolean,
                first_name text, stripe_account_id text);
            create table requests(id uuid primary key,territory text);
            create table missions(id uuid primary key default gen_random_uuid(),helper_id uuid,requester_id uuid,
                related_request_id uuid,status text,created_at timestamptz default clock_timestamp());
            create table services(owner_id uuid,active boolean,is_active boolean);
            create table lyann_connect_accounts(user_id uuid,stripe_mode text,stripe_account_id text);
            create function lyann_is_recipe_account(uuid) returns boolean language sql as 'select false';
        `);
        await db.exec(readFileSync(__dirname+'/schema.sql','utf8'));
        for (const role of ['anon','authenticated']) {
            await db.exec('set role '+role);
            for(const sql of ['select * from mail_due','select * from mail_preferences','select * from mail_campaigns',
                'select * from mail_history','select * from mail_outcomes','select * from mail_segments',
                "select * from mail_members('{}','all')","select * from mail_claim(true,null)"])
                await assert.rejects(query(sql), e=>e.code==='42501');
            await db.exec('reset role');
        }
        const [helper,client,request] = Array.from({length:3},()=>randomUUID());
        const addMember = async(id,home)=>{
            await query("insert into auth.users values ($1,'demo@example.invalid',clock_timestamp(),null,null)",id);
            await query('insert into profiles(id,territory) values ($1,$2)',id,home);
            await query('insert into mail_preferences(member,consent) values ($1,true)',id);
        };
        await addMember(client,'Martinique (972)');
        const campaign = async (rules,active=true,audience='all')=>(await query(
            "insert into mail_campaigns(content,days,audience,rules,active) values ('{}',0,$1,$2,$3) returning id",
            audience,JSON.stringify(rules),active))[0].id;
        await campaign(defaults,false);
        const id = await campaign(defaults);
        await addMember(helper,'Guadeloupe (971)');
        await db.exec('set role service_role');
        assert.deepEqual((await query('select member from mail_due')),[{member:helper}]);
        const claim=()=>query('select * from mail_claim(true,null)');
        const attempts=await Promise.all([claim(),claim(),claim()]);
        assert.equal(attempts.flat().length,1);
        assert.equal(await count('mail_history'),1);
        assert.equal(await count('mail_outcomes'),0);
        await query('update mail_preferences set consent=false where member=$1',helper);
        assert.equal(await count(),0);
        await query('update mail_preferences set consent=true where member=$1',helper);
        await query('update mail_campaigns set active=false where id=$1',id);
        assert.equal(await count(),0);
        await db.exec('reset role');
        const local={...defaults,local:true,homes:['971'],role:'helper',minimum:1,area:'972'};
        await query("insert into requests values ($1,'Martinique')",request);
        const mission=()=>query("insert into missions(helper_id,requester_id,related_request_id,status) values ($1,$2,$3,'COMPLETED')",helper,client,request);
        await mission();
        const members=r=>query("select member from mail_members($1,'all')",JSON.stringify(r));
        assert.deepEqual(await members(local),[{member:helper}]);
        assert.deepEqual(await members({...local,area:'971'}),[]);
        assert.deepEqual(await members({...local,homes:[]}),[]);
        assert.deepEqual(await members({...local,role:'client'}),[]);
        await campaign({...local,kind:'completion'});
        assert.equal(await count(),0);
        await mission();
        assert.equal(await count(),1);
        await db.exec("update mail_campaigns set active=false");
        const scheduled=await campaign({...local,kind:'once',at:new Date(Date.now()+350).toISOString()});
        assert.equal(await count(),0);
        await new Promise(resolve=>setTimeout(resolve,450));
        assert.equal((await claim())[0].campaign,scheduled);
        assert.equal((await claim()).length,0);
        await db.exec("update profiles set restriction_status='banned'");
        assert.equal(await count(),0);
        console.log('PASS • isolation, privileges, consent, targeting, signup, completion, schedule, repeated claims');
    } finally {await db.close();}
})().catch(error=>{console.error(error.message,error.position,error.detail);process.exitCode=1;});
