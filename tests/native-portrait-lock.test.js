const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const read = (name) => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');

test('iPhone: portrait only; iPad keeps every orientation', () => {
    const plist = read('ios/App/App/Info.plist');
    const iphone = plist.match(/<key>UISupportedInterfaceOrientations<\/key>\s*<array>([\s\S]*?)<\/array>/)[1];
    assert.deepEqual(iphone.match(/UIInterfaceOrientation\w+/g), ['UIInterfaceOrientationPortrait']);
    const ipad = plist.match(/<key>UISupportedInterfaceOrientations~ipad<\/key>\s*<array>([\s\S]*?)<\/array>/)[1];
    assert.equal(ipad.match(/UIInterfaceOrientation\w+/g).length, 4);
    for (const file of fs.readdirSync(path.join(__dirname, '..', 'ios/App/App')).filter((f) => f.endsWith('.swift'))) {
        assert.doesNotMatch(read(`ios/App/App/${file}`), /supportedInterfaceOrientations/, `${file} must not widen the iPhone orientations`);
    }
});

test('Android phones: portrait requested before the window exists; tablets untouched', () => {
    const activity = read('android/app/src/main/java/app/lyann/mobile/MainActivity.java');
    const onCreate = activity.slice(activity.indexOf('protected void onCreate'));
    const lock = onCreate.indexOf('setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_PORTRAIT)');
    assert.ok(lock > 0 && lock < onCreate.indexOf('super.onCreate(savedInstanceState)'));
    assert.match(onCreate, /if \(getResources\(\)\.getConfiguration\(\)\.smallestScreenWidthDp < 600\) \{\s*setRequestedOrientation/);
    assert.doesNotMatch(read('android/app/src/main/AndroidManifest.xml'), /android:screenOrientation/, 'no manifest lock: it would also lock tablets');
});
