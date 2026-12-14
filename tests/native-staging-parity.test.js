'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const ref = 'tdktfbtqceldlaeqjtow';
const token = claims => 'fixture.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.fixture';

test('Capacitor Staging refuses mixed targets before replacing bundles and copies only browser Marketing scripts', t => {
  const cwd = fs.mkdtempSync(path.join(root, '.native-fixture-'));
  t.after(() => fs.rmSync(cwd, {recursive:true, force:true}));
  const targets = ['www', 'ios/App/App/public', 'android/app/src/main/assets/public'];
  for (const dir of ['scripts','ios/App/App','android/app/src/main','marketing','www']) {
    fs.mkdirSync(path.join(cwd, dir), {recursive:true});
  }
  // Asset generation is checked by staging-package.test.js, keep this fixture offline.
  fs.writeFileSync(path.join(cwd,'scripts/ensure-leaflet-assets.js'),'module.exports=()=>{}');
  const copy = name => fs.copyFileSync(path.join(root,name),path.join(cwd,name));
  for (const name of ['build_mobile.js','shared-html-build.js','lyann-runtime-config.js',
    'scripts/staging-v2-guard.js','feed.html','discover.html','admin.html','vercel.staging.json','playwright.admin.config.js',
    'marketing/preference.js','marketing/email.js','marketing/targeting.js','marketing/admin.js','marketing/schema.sql']) copy(name);
  const claims = {ref,role:'anon',exp:Math.floor(Date.now()/1000)+300};
  const run = extra => spawnSync(process.execPath,['build_mobile.js'],{cwd,encoding:'utf8',env:{
    PATH: process.env.PATH, LYANN_RUNTIME:'staging', LYANN_SUPABASE_LOCK:ref, LYANN_STAGING_PUBLIC_ORIGIN:'https://staging.lyann.app',
    SUPABASE_URL:'https://'+ref+'.supabase.co',SUPABASE_ANON_KEY:token(claims),...extra
  }});
  const sentinel = path.join(cwd,'www','sentinel');
  fs.writeFileSync(sentinel,'keep');
  for (const env of [{LYANN_SUPABASE_LOCK:'wrong',LYANN_E2E_WRITE_PROJECT_REF:ref},
    {SUPABASE_ANON_KEY:token({...claims,role:'service_role'})},{SUPABASE_ANON_KEY:token({...claims,exp:1})},
    {LYANN_STAGING_PUBLIC_ORIGIN:'https://lyann.app'},{LYANN_CUTOVER_NEW_PRODUCTION:'1'}]) {
    assert.notEqual(run(env).status,0);
    assert.ok(fs.existsSync(sentinel));
  }
  const good = run({});
  assert.equal(good.status,0,good.stderr.slice(0,500));
  for (const target of targets) {
    const dir=path.join(cwd,target);
    assert.deepEqual(fs.readdirSync(path.join(dir,'marketing')).sort(),['admin.js','email.js','preference.js','targeting.js']);
    assert(!fs.existsSync(path.join(dir,'vercel.staging.json')));
    assert(!fs.existsSync(path.join(dir,'playwright.admin.config.js')));
    for (const page of ['discover.html','admin.html']) {
      const html=fs.readFileSync(path.join(dir,page),'utf8');
      assert(html.includes('window.LYANN_SUPABASE_LOCK="'+ref+'"'));
      for(const [,script] of html.matchAll(/src="\/(marketing\/[\w-]+\.js)/g)) {
        assert(fs.readFileSync(path.join(dir,script)).equals(fs.readFileSync(path.join(root,script))));
      }
    }
  }
});
