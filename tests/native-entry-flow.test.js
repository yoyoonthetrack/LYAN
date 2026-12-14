'use strict';
/*
 * Parcours d'entrée natif (iOS / Android). Contrat statique + exécution réelle du script de lancement d'index.html.
 * Le comportement de bout en bout (WebKit et Chromium) : scripts/ui-verify-native-entry.js.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (name) => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
const index = read('index.html');
const launcher = index.match(/<script>([\s\S]*?)<\/script>/)[1];

function runLauncher({ native, storage = {}, protocol = 'https:', search = '', hash = '' }) {
    const calls = { replaced: null, hidden: false, refreshRemoved: false };
    const keys = Object.keys(storage);
    const refresh = { parentNode: { removeChild() { calls.refreshRemoved = true; } } };
    const window = {
        Capacitor: native ? { isNativePlatform: () => true } : undefined,
        location: { protocol, search, hash, replace(url) { calls.replaced = url; } },
        localStorage: { length: keys.length, key: (i) => keys[i] }
    };
    const documentStub = {
        documentElement: { style: { set visibility(v) { calls.hidden = v === 'hidden'; } } },
        querySelector: (selector) => (/refresh/.test(selector) ? refresh : null)
    };
    new Function('window', 'document', 'localStorage', launcher)(window, documentStub, window.localStorage);
    return calls;
}

test('app native sans session mémorisée : le lancement ouvre les slides de bienvenue', () => {
    const calls = runLauncher({ native: true });
    assert.equal(calls.replaced, 'bienvenue.html');
    assert.equal(calls.hidden, true, 'la page de relais ne doit jamais être visible');
    assert.equal(calls.refreshRemoved, true, 'le rafraîchissement web (meta refresh) ne doit pas concurrencer la décision native');
});

test('app native avec session mémorisée : le lancement ouvre Annonces, le lien profond reste prioritaire', () => {
    const calls = runLauncher({ native: true, storage: { 'sb-bmbmdnytctdxktwjmmqn-auth-token': '{}' } });
    assert.equal(calls.replaced, 'results.html?mode=annonces');
    assert.equal(calls.hidden, true);
    const storage = { 'sb-tdktfbtqceldlaeqjtow-auth-token': '{}' };
    assert.equal(runLauncher({ native: true, storage, search: '?action=messages' }).replaced, 'discover.html?action=messages');
    assert.equal(runLauncher({ native: false, protocol: 'capacitor:', storage, hash: '#profil' }).replaced, 'discover.html#profil');
});

test('Android (https://localhost) et iOS (capacitor://) sont reconnus', () => {
    assert.equal(runLauncher({ native: false, protocol: 'capacitor:' }).replaced, 'bienvenue.html');
    assert.equal(runLauncher({ native: true, protocol: 'https:' }).replaced, 'bienvenue.html');
});

test('un lien profond (paramètres, ancre) traverse le lancement', () => {
    const calls = runLauncher({ native: true, search: '?action=open_login', hash: '#x' });
    assert.equal(calls.replaced, 'bienvenue.html?action=open_login#x');
});

test('site web : toujours Découvrir, aucun effet natif', () => {
    for (const storage of [{}, { 'sb-bmbmdnytctdxktwjmmqn-auth-token': '{}' }]) {
        const calls = runLauncher({ native: false, storage });
        assert.equal(calls.replaced, 'discover.html');
        assert.equal(calls.hidden, false);
        assert.equal(calls.refreshRemoved, false);
    }
});

test('le garde : sans session, Découvrir et les autres pages reviennent aux slides', () => {
    const gate = read('mobile-auth-gate.js');
    assert.match(gate, /var hadTokenAtStart = false;/);
    assert.match(gate, /if \(kind === 'guest-entry'\) reveal\(\);\s*\n\s*else toWelcome\(\);/);
    assert.strictEqual(require('../mobile-auth-gate').classifyPath('discover.html'), 'member');
    assert.strictEqual(require('../mobile-auth-gate').classifyPath('results.html'), 'member');
    // Un échec réseau n'est toujours jamais une déconnexion.
    assert.match(gate, /function onSessionError\(\)[\s\S]*setState\(STATES\.CHECKING\)/);
});

test('déconnexion native : retour aux slides, jamais à Découvrir en visiteur', () => {
    const script = read('script.js');
    const signedOut = script.slice(script.indexOf("} else if (event === 'SIGNED_OUT')"), script.indexOf('Canonical Auth Bootstrap'));
    assert.match(signedOut, /window\.location\.replace\('bienvenue\.html'\)/);
    assert.doesNotMatch(signedOut, /window\.location\.replace\('discover\.html'\)/);
});

test('retour OAuth : une erreur Google ne propose pas le renvoi du lien e-mail', () => {
    const onboarding = read('onboarding.js');
    const google = onboarding.indexOf("linkError && /google-auth/i.test(data.url)");
    const resend = onboarding.indexOf("lyannOfferConfirmationResend('expired')");
    assert.ok(google > 0 && google < resend, 'la branche Google doit précéder l\'offre de renvoi');
    assert.match(onboarding, /const CANONICAL_NATIVE_CALLBACK = 'app\.lyann\.dom:\/\/google-auth';/);
});

test('un seul onboarding : les slides de bienvenue existantes restent la source (pas de second écran)', () => {
    const welcome = read('bienvenue.html');
    assert.equal((welcome.match(/class="native-guest-slide native-guest-premium"/g) || []).length, 5);
    assert.match(welcome, /id="btnNativeJoin"/);
    assert.match(welcome, /id="btnNativeLogin"/);
    assert.match(welcome, /id="nativeGuestLoginEmail"/);
    assert.match(welcome, /<input type="email" inputmode="email" id="nativeGuestLoginEmail"/);
    assert.doesNotMatch(welcome, /autocomplete="username"/);
    assert.doesNotMatch(welcome, /email\.focus\(\)/);
    assert.doesNotMatch(index, /native-guest-slide/);
    assert.doesNotMatch(index, /feed\.html/, 'Bokantaj n\'est pas ouvert par défaut');
});

test('le garde reste injecté dans le bundle mobile uniquement', () => {
    const build = require('../shared-html-build.js');
    assert.ok(!build.buildHtml('<!DOCTYPE html><html><head><meta charset="UTF-8"><title>x</title></head><body></body></html>').includes('mobile-auth-gate.js'));
    const gate = require('../mobile-auth-gate.js');
    assert.equal(gate.classifyPath('index.html'), 'open', 'index.html reste hors du garde (page de relais)');
});
