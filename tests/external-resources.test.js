'use strict';

// Ressources indispensables à l'interface : servies par l'application, pas par un CDN.
// Les pages d'administration, le portail de paiement web et la confirmation d'inscription
// gardent Google Fonts (Inter, IBM Plex Mono, Plus Jakarta Sans non embarquées) : liste fermée.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const htmlFiles = fs.readdirSync(ROOT).filter((name) => name.endsWith('.html'));
const GOOGLE_FONTS_ALLOWED = new Set(['admin.html', 'admin-login.html', 'payment-portal.html', 'confirm-signup.html']);

test('aucune page HTML ne charge de script depuis jsDelivr', () => {
    const offenders = htmlFiles.filter((file) => /cdn\.jsdelivr\.net/.test(read(file)));
    assert.deepEqual(offenders, []);
});

test('toutes les pages qui utilisent supabase-js le lisent depuis vendor/supabase', () => {
    for (const file of htmlFiles) {
        const html = read(file);
        if (/supabase-js|vendor\/supabase\/supabase\.js/.test(html)) {
            assert.match(html, /<script src="vendor\/supabase\/supabase\.js"><\/script>/, file);
        }
    }
});

test('la copie locale de supabase-js est celle du paquet installé (mise à jour volontaire uniquement)', (t) => {
    const installed = path.join(ROOT, 'node_modules', '@supabase', 'supabase-js', 'dist', 'umd', 'supabase.js');
    if (!fs.existsSync(installed)) return t.skip('node_modules absent');
    const sha = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
    assert.equal(sha(path.join(ROOT, 'vendor/supabase/supabase.js')), sha(installed));
    assert.ok(fs.existsSync(path.join(ROOT, 'vendor/supabase/LICENSE')));
});

test('Google Fonts : seules les pages de la liste fermée y font encore appel', () => {
    const offenders = htmlFiles.filter((file) => /fonts\.(googleapis|gstatic)\.com/.test(read(file)) && !GOOGLE_FONTS_ALLOWED.has(file));
    assert.deepEqual(offenders, []);
});

test('les polices locales existent et la feuille les référence toutes', () => {
    const css = read('vendor/fonts/lyann-fonts.css');
    const files = [...css.matchAll(/url\('\.\/([^']+)'\)/g)].map((m) => m[1]);
    assert.ok(files.length >= 4);
    for (const file of files) assert.ok(fs.existsSync(path.join(ROOT, 'vendor/fonts', file)), file);
    assert.doesNotMatch(css, /https?:\/\//);
    assert.match(css, /font-family: 'Outfit'/);
    assert.match(css, /font-weight: 300 900/);
});

test('les boutons principaux utilisent une police réellement chargée', () => {
    const css = read('style.css');
    const start = css.indexOf('.lyann-cta-primary {');
    const end = css.indexOf('.lyann-cta-secondary:active');
    const tokens = css.slice(start, end);
    assert.doesNotMatch(tokens, /Plus Jakarta Sans/);
    assert.equal((tokens.match(/font-family: 'Outfit', sans-serif !important;/g) || []).length, 2);
});

test('plus aucune requête DiceBear dans les pages ni dans le code de rendu', () => {
    for (const file of htmlFiles) assert.doesNotMatch(read(file), /api\.dicebear\.com/, file);
    // Les chaînes « dicebear.com » restent dans platform-core.js et api-client.js : elles servent à écarter les anciens avatars enregistrés.
    assert.doesNotMatch(read('script.js'), /api\.dicebear\.com/);
});

test('Sentry : version figée, empreinte SRI, et aucun téléchargement du SDK sans DSN', () => {
    const src = read('sentry-init.js');
    assert.match(src, /bundle\.tracing\.replay\.min\.js/);
    assert.match(src, /script\.integrity = SENTRY_SDK_INTEGRITY/);
    assert.match(src, /SENTRY_SDK_INTEGRITY = 'sha384-[A-Za-z0-9+/]{64}'/);
    const loader = src.slice(src.indexOf('function loadAndInit()'));
    assert.ok(loader.indexOf('!getDsn()') !== -1 && loader.indexOf('!getDsn()') < loader.indexOf('createElement'));
});
