'use strict';

// Le carillon (sounds/lyann-notif.mp3) est chargé par chemin relatif. Son embarquement natif est conditionné à une décision de licence, et son absence
// ne doit jamais provoquer d'erreur : l'application reste silencieuse et ne retélécharge pas le fichier.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');

test('le carillon existe, est embarqué par défaut dans les constructions natives et peut être retiré explicitement', () => {
    const file = path.join(ROOT, 'sounds', 'lyann-notif.mp3');
    assert.ok(fs.existsSync(file) && fs.statSync(file).size > 1000);
    const build = fs.readFileSync(path.join(ROOT, 'build_mobile.js'), 'utf8');
    assert.match(build, /LYANN_BUNDLE_NOTIFICATION_SOUND !== '0'\) bundledDirs\.push\('sounds'\)/);
    const verifier = fs.readFileSync(path.join(ROOT, 'scripts', 'verify-native-bundle.js'), 'utf8');
    assert.match(verifier, /carillon :/);
    assert.match(verifier, /soundShipped === soundWanted/);
});

test('Android embarque le carillon original, sans modifier le fichier iOS ni le fichier Web', () => {
    const source = fs.readFileSync(path.join(ROOT, 'sounds', 'lyann-notif.mp3'));
    const raw = fs.readFileSync(path.join(ROOT, 'android', 'app', 'src', 'main', 'res', 'raw', 'lyann_notif.mp3'));
    assert.ok(source.equals(raw));
    const engine = fs.readFileSync(path.join(ROOT, 'notification-engine.js'), 'utf8');
    const apns = fs.readFileSync(path.join(ROOT, 'api', 'apns.js'), 'utf8');
    assert.match(engine, /const SOUND_URL = 'sounds\/lyann-notif\.mp3'/);
    assert.match(apns, /const SOUND_FILE = 'lyann-notif\.caf'/);
    assert.ok(fs.existsSync(path.join(ROOT, 'ios', 'App', 'App', 'lyann-notif.caf')));
});

test('une notification poussée au premier plan ne rejoue pas le carillon natif (le moteur de l\'application le joue une seule fois)', () => {
    const config = JSON.parse(fs.readFileSync(path.join(ROOT, 'capacitor.config.json'), 'utf8'));
    const options = config.plugins.PushNotifications.presentationOptions;
    assert.equal(options.includes('sound'), false);
    assert.ok(options.includes('banner') && options.includes('badge'));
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

function freshEngine({ hidden = false } = {}) {
    const store = new Map();
    const created = [];
    const plays = [];
    global.window = {
        localStorage: { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) },
        dispatchEvent() {},
        CustomEvent: class {}
    };
    global.CustomEvent = class {};
    global.document = { hidden, body: { classList: { contains: () => false } }, addEventListener() {} };
    global.Audio = class {
        constructor(url) { this.url = url; this.listeners = {}; this.muted = false; this.volume = 1; this.currentTime = 0; created.push(this); }
        addEventListener(type, fn) { this.listeners[type] = fn; }
        setAttribute() {}
        play() { plays.push({ muted: this.muted }); return Promise.resolve(); }
        pause() {}
    };
    delete require.cache[require.resolve('../notification-engine.js')];
    const engine = require('../notification-engine.js');
    return { engine, created, plays, document: global.document };
}

const row = (id, extra = {}) => ({ id, user_id: 'u1', type: 'NEW_MESSAGE', title: 't', body: 'b', entity_type: 'conversation', entity_id: 'c1', read: false, created_at: new Date().toISOString(), ...extra });

test('une notification récente et non lue sonne une seule fois, même rejouée ou en rafale', () => {
    const { engine, plays } = freshEngine();
    engine.ingestServerNotification(row('n1'), 'u1', { chime: true });
    assert.equal(plays.length, 1);
    assert.equal(plays[0].muted, false, 'le carillon n\'est pas coupé quand une vraie notification arrive');
    engine.ingestServerNotification(row('n1'), 'u1', { chime: true });        // même identifiant rejoué (reconnexion, double canal)
    engine.ingestServerNotification(row('n2'), 'u1', { chime: true });        // autre notification dans la fenêtre de 2,5 s
    assert.equal(plays.length, 1, 'ni doublon, ni second carillon dans la fenêtre');
});

test('Android suit le mode silencieux, le Web continue de sonner', () => {
    const silent = freshEngine();
    global.window.LyannAndroidAudio = { notificationSoundAllowed: () => false };
    silent.engine.ingestServerNotification(row('sil-1'), 'u1', { chime: true });
    assert.equal(silent.plays.length, 0);

    const allowed = freshEngine();
    global.window.LyannAndroidAudio = { notificationSoundAllowed: () => true };
    allowed.engine.ingestServerNotification(row('sil-2'), 'u1', { chime: true });
    assert.equal(allowed.plays.length, 1);
    assert.equal(allowed.created[0].url, 'sounds/lyann-notif.mp3');

    const web = freshEngine();
    delete global.window.LyannAndroidAudio;
    web.engine.ingestServerNotification(row('sil-3'), 'u1', { chime: true });
    assert.equal(web.plays.length, 1);
});

test('aucun carillon : application masquée, notification déjà lue, ancienne, ou chargement initial sans carillon', () => {
    const hidden = freshEngine({ hidden: true });
    hidden.engine.ingestServerNotification(row('h1'), 'u1', { chime: true });
    assert.equal(hidden.plays.length, 0, 'arrière-plan : la notification système prend le relais');
    const quiet = freshEngine();
    quiet.engine.ingestServerNotification(row('r1', { read: true }), 'u1', { chime: true });
    quiet.engine.ingestServerNotification(row('o1', { created_at: new Date(Date.now() - 10 * 60 * 1000).toISOString() }), 'u1', { chime: true });
    quiet.engine.ingestServerNotification(row('i1'), 'u1', { chime: false });
    assert.equal(quiet.plays.length, 0);
});

test('fichier illisible : la notification est enregistrée, aucun son, aucune exception, aucun nouveau chargement', () => {
    const { engine, created, plays } = freshEngine();
    engine.primeNotificationSound();
    created[0].listeners.error();
    assert.doesNotThrow(() => engine.ingestServerNotification(row('e1'), 'u1', { chime: true }));
    assert.equal(plays.length <= 1, true);
    const before = plays.length;
    assert.doesNotThrow(() => engine.ingestServerNotification(row('e2'), 'u1', { chime: true }));
    assert.equal(plays.length, before, 'plus aucune lecture après l\'erreur');
    assert.equal(created.length, 1);
});
