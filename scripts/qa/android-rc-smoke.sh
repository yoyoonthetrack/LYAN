#!/usr/bin/env bash
# Run in a disposable checkout after npm ci. No real backend sessions or release signing.
set -euo pipefail
cd "$(dirname "$0")/../.."
export JAVA_HOME="${JAVA_HOME_21_X64:-${JAVA_HOME:?JDK 21 required}}"
export ANDROID_HOME="${ANDROID_HOME:-${ANDROID_SDK_ROOT:?Android SDK required}}"
export PATH="$JAVA_HOME/bin:$PATH"
test -f "$ANDROID_HOME/platforms/android-36/android.jar"
test ! -f android/app/google-services.json
test ! -f .env.local
test ! -f .env
unset LYANN_ANDROID_KEYSTORE LYANN_ANDROID_KEY_PASSWORD LYANN_ANDROID_KEY_ALIAS LYANN_ANDROID_KEYSTORE_PASSWORD
export CAPACITOR_TELEMETRY_DISABLED=1
node <<'JS'
const ref='tdktfbtqceldlaeqjtow';
const token='fixture.'+Buffer.from(JSON.stringify({ref,role:'anon',exp:Math.floor(Date.now()/1000)+3600})).toString('base64url')+'.fixture';
const env={PATH:process.env.PATH,HOME:process.env.HOME,LYANN_RUNTIME:'staging',
  LYANN_SUPABASE_LOCK:ref,LYANN_STAGING_PUBLIC_ORIGIN:'https://staging.lyann.app',
  SUPABASE_URL:'https://'+ref+'.supabase.co',SUPABASE_ANON_KEY:token};
require('node:child_process').execFileSync(process.execPath,['build_mobile.js'],{env,stdio:'inherit'});
JS
./node_modules/.bin/cap sync android
# A fresh runner fetches Gradle and declared Maven dependencies. A pre-seeded cache permits offline builds.
flags=(--no-daemon --max-workers=2)
if [[ "${LYANN_GRADLE_OFFLINE:-0}" == 1 ]]; then flags+=(--offline); fi
(cd android && ./gradlew "${flags[@]}" :app:assembleDebug)
python3 <<'PY'
from pathlib import Path
from zipfile import ZipFile
import hashlib, json
apk = Path('android/app/build/outputs/apk/debug/app-debug.apk')
with ZipFile(apk) as z:
    assert z.testzip() is None
    assert z.read('classes.dex').startswith(b'dex')
    assert z.read('AndroidManifest.xml')
    root = Path('www')
    files = [p for p in root.rglob('*') if p.is_file()]
    assert (root/'index.html') in files
    # AAPT excludes hidden build metadata. Verify its digest here and every glyph in the APK.
    metadata = 'assets/maps/glyphs/.nunito-glyphs-manifest.json'
    pinned = json.loads(Path('config/map-assets.sha256.json').read_text())['files']
    for name, digest in pinned.items():
        if name.startswith('assets/maps/glyphs/'):
            assert hashlib.sha256((root/name).read_bytes()).hexdigest() == digest, name
    assert metadata in pinned
    files.remove(root/metadata)
    for p in files:
        content = z.read('assets/public/'+p.relative_to(root).as_posix())
        assert content == p.read_bytes(), p
        if p.suffix == '.html':
            assert b'window.LYANN_SUPABASE_LOCK="tdktfbtqceldlaeqjtow"' in content, p
            assert b'window.LYANN_SUPABASE_ANON_KEY="fixture.' in content, p
            assert b'window.LYANN_BACKEND_ORIGIN="https://staging.lyann.app"' in content, p
    print('Android debug APK verified:',len(files),'assets, SHA256',hashlib.sha256(apk.read_bytes()).hexdigest())
PY
