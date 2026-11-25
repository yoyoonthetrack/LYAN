'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');

const vercel = JSON.parse(fs.readFileSync('vercel.json', 'utf8'));
const staging = JSON.parse(fs.readFileSync('vercel.staging.json', 'utf8'));
const preview = JSON.parse(fs.readFileSync('vercel.staging-preview.json', 'utf8'));
const server = fs.readFileSync('api/server.js', 'utf8');
const render = fs.readFileSync('api/render.js', 'utf8');
const router = fs.readFileSync('app-router.js', 'utf8');
const shell = fs.readFileSync('app-shell.js', 'utf8');
const index = fs.readFileSync('index.html', 'utf8');
const bienvenue = fs.readFileSync('bienvenue.html', 'utf8');

function rewriteDest(config, source) {
  const row = (config.rewrites || []).find((entry) => entry.source === source);
  return row && row.destination;
}

for (const config of [vercel, staging, preview]) {
  assert.equal(rewriteDest(config, '/'), '/api/render?file=discover.html');
  assert.equal(rewriteDest(config, '/index.html'), '/api/render?file=discover.html');
  assert.equal(rewriteDest(config, '/discover'), '/api/render?file=discover.html');
  assert.equal(rewriteDest(config, '/discover.html'), '/api/render?file=discover.html');
  assert.equal(rewriteDest(config, '/bienvenue'), '/api/render?file=bienvenue.html');
  assert.equal(rewriteDest(config, '/bienvenue.html'), '/api/render?file=bienvenue.html');
  assert.equal(rewriteDest(config, '/feed'), '/api/render?file=feed.html');
  assert.equal(rewriteDest(config, '/feed.html'), '/api/render?file=feed.html');
}

assert.match(server, /'\/': 'discover\.html'/);
assert.match(server, /'\/index\.html': 'discover\.html'/);
assert.match(server, /'\/bienvenue': 'bienvenue\.html'/);
assert.match(render, /'bienvenue\.html'/);
assert.match(render, /discover\.html'/);

assert.match(router, /register\('home', \(\) => hardNavigate\('discover\.html'\)\)/);
assert.match(router, /register\('bienvenue'/);
assert.match(router, /hardNavigate\('discover\.html#login'\)/);
assert.match(router, /discover\.html\?\$\{params\.toString\(\)\}/);
assert.match(router, /dest === lastHardNavTarget && now - lastHardNavAt < 450/);
assert.match(router, /if \(dest === here\) return true/);

assert.match(shell, /isLegacyEntry/);
assert.match(shell, /replace\('discover\.html'/);
assert.match(shell, /isMarketingLanding[\s\S]*mountNativeGuestHome/);

assert.match(index, /discover\.html/);
assert.doesNotMatch(index, /feed\.html/);

const script = fs.readFileSync('script.js', 'utf8');
const callback = fs.readFileSync('auth-callback.html', 'utf8');
const loginAt = script.indexOf('Post-login session verification');
const login = script.slice(loginAt, script.indexOf('Login error', loginAt));
const headerAt = script.indexOf('function updateHeaderAuthState');
const header = script.slice(headerAt, script.indexOf('function syncDrawerAuthState', headerAt) > headerAt ? script.indexOf('window.syncDrawerAuthState', headerAt) : headerAt + 4000);
assert.match(script, /function isLegacyHomePath/);
assert.match(login, /discover\.html/);
assert.doesNotMatch(login, /feed\.html/);
assert.match(header, /discover\.html/);
assert.doesNotMatch(header, /feed\.html/);
assert.match(callback, /discover\.html/);
assert.doesNotMatch(callback, /feed\.html/);

const homeFn = new Function(`${script.slice(script.indexOf('function isLegacyHomePath'), script.indexOf('(function installLyannPageTransitions'))}; return isLegacyHomePath;`)();
for (const path of ['/', '', '/index', '/index.html', '/app/index.html']) assert.equal(homeFn(path), true, path);
for (const path of ['/discover', '/discover.html', '/feed', '/feed.html', '/bienvenue', '/bienvenue.html', '/results.html']) {
  assert.equal(homeFn(path), false, path);
}

const onboarding = fs.readFileSync('onboarding.js', 'utf8');
const oauth = onboarding.slice(onboarding.indexOf('const redirectUrl'), onboarding.indexOf('const options', onboarding.indexOf('const redirectUrl')));
assert.match(oauth, /appleWebCallbackUrl\(\)/);
assert.match(oauth, /window\.location\.origin \+ '\/'/);
assert.doesNotMatch(oauth, /feed\.html/);

const initial = script.slice(script.indexOf("if (event === 'INITIAL_SESSION')"), script.indexOf("} else if (event === 'SIGNED_OUT'"));
assert.doesNotMatch(initial, /feed\.html/);
const signedOut = script.slice(script.indexOf("} else if (event === 'SIGNED_OUT')"), script.indexOf('Canonical Auth Bootstrap'));
// App native : après une déconnexion, retour aux slides de bienvenue (et non à Découvrir en visiteur).
assert.match(signedOut, /bienvenue\.html/);
assert.match(signedOut, /isLegacyHomePath/);
assert.doesNotMatch(signedOut, /feed\.html/);

const logout = script.slice(script.indexOf('Global Logout Handler'), script.indexOf('BOUTON FLOTTANT DE MESSAGERIE'));
assert.match(logout, /isLegacyHomePath/);
assert.match(logout, /index\.html/);
assert.doesNotMatch(logout, /feed\.html/);

const confirm = fs.readFileSync('confirm-signup.html', 'utf8');
assert.match(confirm, /discover\.html/);
assert.doesNotMatch(confirm, /feed\.html/);

assert.match(bienvenue, /Continuer sur le web/);
assert.match(bienvenue, /href="discover\.html" class="btn btn-primary btn-lg lyann-home-web-btn"/);
assert.match(bienvenue, /Bientôt sur App Store/);
assert.doesNotMatch(bienvenue, /href="feed\.html" class="btn btn-primary btn-lg lyann-home-web-btn"/);

const renderPage = require('../api/render');
function rendered(file) {
  return new Promise((resolve) => {
    const res = { statusCode: 0, setHeader() {}, end(body) { resolve({ status: this.statusCode, body: String(body) }); } };
    renderPage({ query: { file } }, res);
  });
}
(async () => {
  const discover = await rendered('discover.html');
  const feed = await rendered('feed.html');
  const welcome = await rendered('bienvenue.html');
  assert.equal(discover.status, 200);
  assert.match(discover.body, /<title>[^<]*Découvrir/i);
  assert.equal(feed.status, 200);
  assert.match(feed.body, /Bokantaj/i);
  assert.equal(welcome.status, 200);
  assert.match(welcome.body, /Continuer sur le web/);
  console.log('entry routing contract passed');
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
