'use strict';

// Le carillon (sounds/lyann-notif.mp3) est chargé par chemin relatif. Son embarquement natif est conditionné à une décision de licence, et son absence
// ne doit jamais provoquer d'erreur : l'application reste silencieuse et ne retélécharge pas le fichier.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

test('le carillon existe dans le dépôt et la construction native copie le dossier sounds', () => {
    const file = path.join(ROOT, 'sounds', 'lyann-notif.mp3');
    assert.ok(fs.existsSync(file) && fs.statSync(file).size > 1000);
    const build = fs.readFileSync(path.join(ROOT, 'build_mobile.js'), 'utf8');
    // Licence non établie : le carillon n'est embarqué que sur décision explicite ; sinon le natif reste silencieux.
    assert.match(build, /LYANN_BUNDLE_NOTIFICATION_SOUND === '1'\) bundledDirs\.push\('sounds'\)/);
    assert.doesNotMatch(build, /\['vendor', 'assets', 'sounds'\]/);
    assert.match(fs.readFileSync(path.join(ROOT, 'scripts', 'verify-native-bundle.js'), 'utf8'), /carillon :/);
});

test('fichier absent ou illisible : aucun lancement d\'erreur, aucun nouveau téléchargement', () => {
    const created = [];
    global.window = { localStorage: { getItem: () => null, setItem() {} }, dispatchEvent() {} };
    global.document = { hidden: false, body: { classList: { contains: () => false } }, addEventListener() {} };
    global.Audio = class {
        constructor(url) { this.url = url; this.listeners = {}; this.muted = false; created.push(this); }
        addEventListener(type, fn) { this.listeners[type] = fn; }
        setAttribute() {}
        play() { return Promise.resolve(); }
        pause() {}
    };
    delete require.cache[require.resolve('../notification-engine.js')];
    const engine = require('../notification-engine.js');
    engine.primeNotificationSound();
    assert.equal(created.length, 1);
    assert.equal(created[0].url, 'sounds/lyann-notif.mp3');
    created[0].listeners.error();            // 404 ou décodage impossible
    assert.doesNotThrow(() => engine.primeNotificationSound());
    assert.doesNotThrow(() => engine.primeNotificationSound());
    assert.equal(created.length, 1, 'pas de nouvel essai de téléchargement');
    delete global.Audio;
});
