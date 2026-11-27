const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const onboarding = fs.readFileSync(path.join(__dirname, '../onboarding.js'), 'utf8');
const header = fs.readFileSync(path.join(__dirname, '../script.js'), 'utf8');

test('première inscription : Google et Apple partent sans case CGU', () => {
    const start = onboarding.indexOf('Google OAuth Handler');
    const end = onboarding.indexOf('Native Capacitor App Deep Link');
    const click = onboarding.slice(start, end);
    assert.equal(click.includes('obAcceptCgu'), false);
    assert.match(onboarding, /lyann_accept_current_cgu/);
    assert.match(onboarding, /id="lyannCguAccept"/);
    assert.match(onboarding, /id="lyannCguDecline"/);
    assert.match(onboarding, /id="lyannCguRead"/);
    assert.match(onboarding, /id="lyannCguReaderBack"/);
    const gate = onboarding.slice(onboarding.indexOf('gate.id = \'lyannCguGate\''), onboarding.indexOf('document.body.appendChild(gate)'));
    assert.equal(gate.includes('target="_blank"'), false);
    assert.equal(gate.includes('legal.html'), false);
    assert.ok(gate.indexOf('lyannCguReader') < gate.indexOf('lyannCguAccept'));
    assert.doesNotMatch(onboarding.slice(onboarding.indexOf('lyannCguTitle'), onboarding.indexOf('lyannCguAccept')), /newsletter|marketing/i);
});

test('un compte qui a déjà la version en vigueur entre directement', () => {
    assert.match(onboarding, /profile\.cgu_version === LYANN_CGU_VERSION && profile\.cgu_accepted_at/);
    assert.match(onboarding, /const LYANN_CGU_VERSION = '1\.0'/);
    assert.match(onboarding, /Revenir en arrière/);
    assert.match(onboarding, /LYANN_API_CLIENT\.logout/);
    assert.match(header, /lyannEnsureCguAcceptance\(profileData\)/);
});

test('le serveur fixe la version et l’heure, que le membre ne peut pas modifier', () => {
    const sql = fs.readFileSync(path.join(__dirname, '../112_cgu_acceptance.sql'), 'utf8');
    assert.match(sql, /cgu_version text/);
    assert.match(sql, /cgu_accepted_at timestamptz/);
    assert.match(sql, /v_version constant text := '1\.0'/);
    assert.match(sql, /now\(\)/);
    assert.match(sql, /Modification of protected profile fields is not allowed/);
    assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.lyann_accept_current_cgu\(\) TO authenticated/);
    assert.match(sql, /REVOKE ALL ON FUNCTION public\.lyann_accept_current_cgu\(\) FROM PUBLIC, anon/);
});
