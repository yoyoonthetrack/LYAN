# Recette mobile LYANN

## Résultat du 14 décembre 2026

Référence testée `ce68803e9cdc82f92734ebdd78dba14135f36bfa`, avant les dernières corrections. Les 466 fichiers Web ont été comparés octet par octet dans les deux copies natives après synchronisation. Les 17 pages HTML portent le verrou Supabase Staging et l’origine HTTPS attendue. Aucun binaire de diffusion n’a été produit localement.

**Distribution bloquée.** L’origine embarquée `https://staging.lyann.app/v1/runtime/identity` répondait HTTP 200, `STAGING_ISOLATED`, `production=false`, mais annonçait `f2162e273b75450ad6fe7d4bb74029646899aa1c`. Refaire le contrôle sur le commit candidat avant de tester des paiements. Une preview sur une autre URL ne modifie pas la cible du binaire déjà construit.

- iOS 1.0 (32), Xcode 27.2, SDK simulateur 27.2. SwiftPM échoue sur `sandbox_apply: Operation not permitted` malgré les caches isolés. Utiliser un hôte Xcode permettant la résolution normale des paquets et CoreSimulator. Conserver les protections.
- Android 1.0 (versionCode 1), Java 21, SDK 36, Gradle 8.14.3. Le processus Gradle local ne peut pas ouvrir sa socket de démarrage, même en mode hors ligne avec `--no-daemon`. Le fichier Firebase de recette est absent. La compilation seule ne valide pas les notifications.
- Les deux plateformes utilisent `app.lyann.mobile`. Utiliser des appareils dédiés afin de ne pas remplacer une installation publique. Vérifier les numéros attribués avant toute nouvelle diffusion.

## Préparer le candidat dans une copie jetable

Partir du dépôt avec un commit validé dans `RC_SHA` et le chemin absolu du fichier d’environnement de recette dans `STAGING_ENV_FILE`. Les secrets de service et Stripe ne doivent pas entrer dans les ressources mobiles. Node 24 et les dépendances du verrou npm sont requis.

```bash
set -eu
: "${RC_SHA:?SHA complet requis}" "${STAGING_ENV_FILE:?Chemin de recette requis}"
work=$(mktemp -d)
git clone --no-hardlinks . "$work/src"
cd "$work/src"
git checkout --detach "$RC_SHA"
test "$(git rev-parse HEAD)" = "$RC_SHA"
npm ci --ignore-scripts --no-audit --no-fund
node - "$STAGING_ENV_FILE" <<'NODE'
const fs = require('node:fs')
const e = require('node:util').parseEnv(fs.readFileSync(process.argv[2],'utf8'))
const ref = 'tdktfbtqceldlaeqjtow'
if (e.SUPABASE_URL !== 'https://'+ref+'.supabase.co') throw Error('Cible incorrecte')
const env = {PATH:process.env.PATH, HOME:process.env.HOME, LYANN_RUNTIME:'staging',
  LYANN_SUPABASE_LOCK:ref, LYANN_STAGING_PUBLIC_ORIGIN:'https://staging.lyann.app',
  SUPABASE_URL:e.SUPABASE_URL, SUPABASE_ANON_KEY:e.SUPABASE_ANON_KEY}
require('node:child_process').execFileSync(process.execPath,['build_mobile.js'],{env,stdio:'inherit'})
NODE
./node_modules/.bin/cap copy ios
./node_modules/.bin/cap sync android
python3 - <<'PY'
from pathlib import Path
files = [p for p in Path('www').rglob('*') if p.is_file()]
assert Path('www/index.html') in files
for p in files:
    for root in ['ios/App/App/public', 'android/app/src/main/assets/public']:
        assert p.read_bytes() == (Path(root)/p.relative_to('www')).read_bytes(), p
    if p.suffix == '.html':
        assert 'window.LYANN_SUPABASE_LOCK="tdktfbtqceldlaeqjtow"' in p.read_text(), p
        assert 'window.LYANN_BACKEND_ORIGIN="https://staging.lyann.app"' in p.read_text(), p
print(len(files), 'fichiers identiques')
PY
```

## Compilation locale

Sur macOS, depuis la copie jetable préparée, lancer la compilation simulateur. La destination simulateur ne produit pas d’IPA installable sur téléphone.

```bash
xcodebuild -project ios/App/App.xcodeproj -scheme App -configuration Release \
  -destination 'generic/platform=iOS Simulator' -derivedDataPath "$work/DD" \
  -clonedSourcePackagesDirPath "$work/Packages" build
```

Pour Android, définir `JAVA_HOME` vers le JDK 21 et `ANDROID_HOME` vers le SDK 36. Sur le Mac de recette le JDK se trouve sous `~/Library/Java/lyann-jdk-21/Contents/Home`. Lancer sans identifiants de signature.

```bash
(cd android && ./gradlew --no-daemon :app:assembleDebug)
```

Dans un **autre checkout jetable**, après installation npm, `bash scripts/qa/android-rc-smoke.sh` construit une variante de contrôle avec un jeton factice. Le script remplace les ressources mobiles. Il vérifie le ZIP, le manifeste, le DEX et les ressources embarquées. Il ne lance aucune session de recette. Le téléchargement des dépendances Gradle et Maven nécessite le réseau au premier passage. Avec un cache complet, utiliser `LYANN_GRADLE_OFFLINE=1`. Ne pas distribuer cette variante.

## Feu vert pour la recette physique

Comparer l’identité du serveur au SHA du candidat. Vérifier le projet Supabase, Stripe Test et l’absence de clés privées dans les artefacts. Sur deux appareils dédiés, contrôler ouverture à froid, clavier, reprise de conversation, photo, PDF, paiement interrompu puis repris, notifications au premier plan et à froid, avis, et concordance des états des deux comptes. Consigner modèle, système, SHA et scénario. Conserver les justificatifs privés. Une compilation réussie ne valide aucun de ces parcours.
