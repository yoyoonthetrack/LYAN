'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

test('Recherche paginée : services actifs dans le bon ordre, sans balayage par profil',async () => {
    const profiles = Array.from({length:1000}, (_,i)=>({id:'member-'+i}));
    let reads = 0;
    const services = Array.from({length:2000}, (_,i)=>({
        id:i, active:i%7!==0,
        get owner_id(){reads++; return profiles[i%900].id;}
    }));
    const tables = { public_profiles:profiles,services };
    const window = { addEventListener(){},
        formatPublicName:p=>p.id, getLyannAvatarUrl:()=>null,
        LYANN_API_CLIENT:{
            isPublishedService:s=>s.active,presentService:s=>s,
            supabase:{from:table=>({ select(){return this},order(){return this},
                range:(start,end)=>({data:tables[table].slice(start,end+1)}) })}
        }
    };
    vm.runInNewContext(fs.readFileSync('explorer-repository.js','utf8'),{window});
    const rows = await window.LYANN_EXPLORER_REPOSITORY.load();
    assert.equal(rows.length,1000);
    assert.deepEqual(Array.from(rows[0].services,s=>s.id),[900,1800]);
    assert.equal(rows[999].services.length,0);
    assert.ok(reads<=services.length);
});
