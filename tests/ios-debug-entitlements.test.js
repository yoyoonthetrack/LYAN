const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const PROJECT = path.join(ROOT, 'ios/App/App.xcodeproj/project.pbxproj');
const FORBIDDEN = ['staging.lyann.app', 'gzispjfoywklpqatjyop', 'tdktfbtqceldlaeqjtow'];

function configurations(text) {
    return [...text.matchAll(/buildSettings = \{([\s\S]*?)\};\s*name = (Debug|Release);/g)].map((match) => ({
        name: match[2],
        body: match[1]
    }));
}

function setting(body, key) {
    const found = body.match(new RegExp(key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ' = "?([^";]+)"?;'));
    return found ? found[1] : '';
}

test('le Debug iOS QA ne signe plus avec les domaines Staging', () => {
    const text = fs.readFileSync(PROJECT, 'utf8');
    const appDebug = configurations(text).find((item) => item.name === 'Debug' && item.body.includes('app.lyann.mobile;'));
    assert.ok(appDebug, 'configuration Debug de app.lyann.mobile absente');
    assert.equal(setting(appDebug.body, 'CODE_SIGN_ENTITLEMENTS'), 'App/App.entitlements');
    assert.equal(setting(appDebug.body, 'PRODUCT_BUNDLE_IDENTIFIER'), 'app.lyann.mobile');
    assert.equal(setting(appDebug.body, 'DEVELOPMENT_TEAM'), 'WLV4WC47U2');
    assert.doesNotMatch(appDebug.body, /staging\.lyann\.app|gzispjfoywklpqatjyop|tdktfbtqceldlaeqjtow|App\.staging\.entitlements/);

    const entitlements = fs.readFileSync(path.join(ROOT, 'ios/App/App/App.entitlements'), 'utf8');
    assert.match(entitlements, /com\.apple\.developer\.applesignin/);
    assert.match(entitlements, /<string>development<\/string>/);
    for (const token of FORBIDDEN) assert.equal(entitlements.includes(token), false, token);
});

test('Release iOS conserve sa signature et ses identifiants', () => {
    const text = fs.readFileSync(PROJECT, 'utf8');
    const release = configurations(text).find((item) => item.name === 'Release' && item.body.includes('app.lyann.mobile;'));
    assert.ok(release, 'configuration Release de app.lyann.mobile absente');
    assert.equal(setting(release.body, 'CODE_SIGN_ENTITLEMENTS'), 'App/App.release.entitlements');
    assert.equal(setting(release.body, 'PRODUCT_BUNDLE_IDENTIFIER'), 'app.lyann.mobile');
    assert.equal(setting(release.body, 'DEVELOPMENT_TEAM'), 'WLV4WC47U2');
    assert.match(release.body, /LYANN App Store Distribution 2026/);
});
