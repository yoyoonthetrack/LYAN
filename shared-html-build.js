const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');

const HYGIENE_SCRIPT_TAG = '<script src="production-hygiene.js?v=20260922w" defer></script>';
const SHARED_RUNTIME_TAGS = [
  '<script src="lyann-plans.js"></script>',
  '<script src="business-map.js"></script>',
  '<script src="business-ui.js" defer></script>',
  '<script src="store-subscriptions.js" defer></script>',
  '<script src="sentry-init.js?v=20260916-5"></script>',
  '<script src="surface-manager.js?v=20261015j"></script>',
  '<script src="app-router.js?v=20260916-5"></script>',
  '<script src="safety-repository.js?v=20260916-5"></script>',
  '<script src="legacy-compat.js?v=20260916-5"></script>',
  '<script src="pull-to-refresh.js?v=20261007a"></script>',
  '<script src="payout-account.js?v=20261129a"></script>',
  '<script src="fee-policy.js"></script>',
  '<script src="finance-policy-ui.js"></script>',
  '<script src="dispute-evidence-ui.js"></script>'
];
const SHARED_RUNTIME_ANCHORS = [
  'sentry-init.js',
  'api-client.js',
  'app-shell.js',
  'messaging-ui.js',
  'script.js'
];

function sanitizeStaticHtml(html) {
  let out = String(html || '');

  out = out
    .replace(/Coup de pouce/g, 'Service de confiance')
    .replace(/coup de pouce/g, 'service de confiance')
    .replace(/\s*\(Simulé\)/gi, '')
    .replace(/Bonjour David\b/g, 'Bonjour')
    .replace(/Zone de Test/g, 'Fonctionnalité')
    .replace(/David\.M/g, 'Utilisateur')
    .replace(/Tati Huguette/g, 'Membre LYANN');

  const markers = ['Utilisateur', 'Membre LYANN', 'Fonctionnalité'];
  for (const marker of markers) {
    const escaped = marker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const divCard = new RegExp(`<div\\b[^>]*class="[^"]*(?:demo|test)[^"]*"[^>]*>[\\s\\S]*?${escaped}[\\s\\S]*?<\\/div>`, 'gi');
    const article = new RegExp(`<article\\b[^>]*(?:data-demo|data-test-fixture)[^>]*>[\\s\\S]*?${escaped}[\\s\\S]*?<\\/article>`, 'gi');
    out = out.replace(divCard, '').replace(article, '');
  }

  return out;
}

function injectScriptOnce(html, tag, needle) {
  let out = String(html || '');
  if (out.includes(needle)) return out;
  return out.includes('</body>')
    ? out.replace('</body>', `  ${tag}\n</body>`)
    : `${out}\n${tag}\n`;
}

function isAuthCallbackPage(html) {
  return String(html || '').includes('data-lyann-auth-callback');
}

// /auth/callback a deux segments : un src="api-client.js" part alors vers /auth/api-client.js
// et le SDK ne charge pas. La page affiche alors « La connexion Apple n’est pas disponible ».
function rootAuthCallbackAssets(html) {
  if (!isAuthCallbackPage(html)) return String(html || '');
  return String(html)
    .replace(/\b(src|href)="(?!\/|https?:|data:)([^"]+)"/gi, '$1="/$2"')
    .replace(/window\.location\.replace\('discover\.html'\)/g, "window.location.replace('/discover.html')");
}

function injectRuntimeConfigScript(html) {
  let out = String(html || '');
  if (out.includes('lyann-runtime-config.js') || !out.includes('api-client.js')) return out;
  const tag = '    <script src="lyann-runtime-config.js"></script>\n';
  const apiAt = out.indexOf('api-client.js');
  const scriptAt = out.lastIndexOf('<script', apiAt);
  if (scriptAt >= 0) return `${out.slice(0, scriptAt)}${tag}${out.slice(scriptAt)}`;
  return out;
}

function injectSharedRuntime(html) {
  const out = injectRuntimeConfigScript(String(html || ''));
  if (isAuthCallbackPage(out)) return out;
  const missingTags = SHARED_RUNTIME_TAGS.filter((tag) => {
    const match = tag.match(/src="([^"]+)"/);
    const needle = match ? match[1].split('?')[0] : tag;
    return !out.includes(needle);
  });

  const dsn = process.env.SENTRY_DSN || process.env.NEXT_PUBLIC_SENTRY_DSN || '';
  let dsnTag = '';
  if (dsn && !out.includes('window.LYANN_SENTRY_DSN')) {
    dsnTag = `    <script>window.LYANN_SENTRY_DSN=${JSON.stringify(dsn)};</script>\n`;
  }

  if (!missingTags.length) return dsnTag ? out.replace('</head>', `${dsnTag}</head>`) : out;

  const block = `${dsnTag}${missingTags.map((tag) => `    ${tag}`).join('\n')}\n`;
  const anchorPositions = SHARED_RUNTIME_ANCHORS
    .map((anchor) => {
      const idx = out.indexOf(anchor);
      if (idx < 0) return -1;
      return out.lastIndexOf('<script', idx);
    })
    .filter((position) => position >= 0);

  if (anchorPositions.length) {
    const insertAt = Math.min(...anchorPositions);
    return `${out.slice(0, insertAt)}${block}${out.slice(insertAt)}`;
  }

  return out.includes('</body>')
    ? out.replace('</body>', `${block}</body>`)
    : `${out}\n${block}`;
}

function injectProductionHygiene(html) {
  if (isAuthCallbackPage(html)) return html;
  return injectScriptOnce(html, HYGIENE_SCRIPT_TAG, 'production-hygiene.js');
}

// Phase 3.0A. Mobile bundle only: the website never receives the gate. It must be the first script of <head>,
// so the member page stays hidden from the very first paint.
const MOBILE_AUTH_GATE_TAG = '<script src="mobile-auth-gate.js"></script>';

function injectMobileAuthGate(html) {
  const out = String(html || '');
  if (out.includes('mobile-auth-gate.js')) return out;
  if (isAuthCallbackPage(out) || out.includes('admin-style.css')) return out;
  if (!/<head[^>]*>/i.test(out)) return out;
  // After <meta charset> (it must stay within the first bytes of the document), otherwise right after <head>.
  const charset = out.match(/<meta[^>]+charset[^>]*>/i);
  const headOpen = out.match(/<head[^>]*>/i);
  if (charset && charset.index > headOpen.index) {
    const at = charset.index + charset[0].length;
    return `${out.slice(0, at)}\n    ${MOBILE_AUTH_GATE_TAG}${out.slice(at)}`;
  }
  return out.replace(/<head[^>]*>/i, (open) => `${open}\n    ${MOBILE_AUTH_GATE_TAG}`);
}

function injectSharedStylesheet(html) {
  let out = String(html || '');
  if (isAuthCallbackPage(out)) return out;
  // Ignore admin pages which use admin-style.css
  if (out.includes('admin-style.css')) return out;
  if (out.includes('style.css') && !out.includes('finance-desk.css')) {
    out = out.replace(
      /(<link rel="stylesheet" href="style\.css[^"]*">)/,
      '$1\n    <link rel="stylesheet" href="finance-desk.css">'
    );
  }
  if (!out.includes('style.css')) {
    const stylesheetTag = '    <link rel="stylesheet" href="style.css?v=20261007">';
    return out.includes('</head>')
      ? out.replace('</head>', `${stylesheetTag}\n</head>`)
      : `${stylesheetTag}\n${out}`;
  }
  return out;
}

const BOOT_SPLASH_SKIP_SCRIPT = `<style>html.lyann-boot-splash-skip .lyann-boot-splash{display:none!important}</style>
    <script>(function(){try{var seen=Number(sessionStorage.getItem('lyann_boot_splash_seen')||0);var recent=seen>100000&&(Date.now()-seen)<8000;var skip=recent||/Playwright|HeadlessChrome/i.test(navigator.userAgent);if(skip)document.documentElement.classList.add('lyann-boot-splash-skip');addEventListener('pagehide',function(){try{sessionStorage.setItem('lyann_boot_splash_seen',String(Date.now()));}catch(e){}});}catch(e){}})();</script>`;
const BOOT_SPLASH_MARKUP = `<div id="lyannBootSplash" class="lyann-boot-splash" role="status" aria-label="Chargement de LYANN" style="position:fixed;inset:0;z-index:2147483000;display:flex;align-items:center;justify-content:center;background:#F8F8F5;border:0;margin:0;padding:0;box-shadow:none;">
  <img src="lyann-boot-logo.webp" alt="" width="132" height="132" decoding="async" style="width:132px;height:132px;border:0;outline:none;box-shadow:none;background:#F8F8F5;display:block;border-radius:0;mix-blend-mode:darken;">
</div>
<script>
(function(){
  var el=document.getElementById('lyannBootSplash');
  if(!el) return;
  var seen=0;
  try { seen=Number(sessionStorage.getItem('lyann_boot_splash_seen')||0); } catch(e) {}
  var recent=seen>100000 && (Date.now()-seen)<8000;
  if(recent || /Playwright|HeadlessChrome/i.test(navigator.userAgent) || (window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches)){
    el.remove();
    return;
  }
  try { sessionStorage.setItem('lyann_boot_splash_seen', String(Date.now())); } catch(e) {}
  var shownAt=Date.now();
  function hide(){
    if(!el||!el.parentNode||el.dataset.gone) return;
    el.dataset.gone='1';
    el.classList.add('is-done');
    setTimeout(function(){ if(el&&el.parentNode) el.remove(); }, 380);
  }
  var imageReady=false, pageReady=document.readyState==='complete';
  var MIN_VISIBLE_MS=2500;
  function maybeHide(){
    if(!(imageReady && pageReady)) return;
    var wait=MIN_VISIBLE_MS-(Date.now()-shownAt);
    if(wait>0) setTimeout(hide, wait);
    else hide();
  }
  var img=el.querySelector('img');
  if(img){
    if(img.complete && img.naturalWidth) imageReady=true;
    else {
      img.addEventListener('load', function(){ imageReady=true; maybeHide(); }, {once:true});
      img.addEventListener('error', function(){ imageReady=true; maybeHide(); }, {once:true});
    }
  } else imageReady=true;
  if(pageReady) maybeHide();
  else window.addEventListener('load', function(){ pageReady=true; maybeHide(); }, {once:true});
  setTimeout(hide, 4000);
})();
</script>`;

function injectBootSplash(html) {
  let out = String(html || '');
  if (out.includes('admin-style.css')) return out;
  if (out.includes('id="lyannBootSplash"')) return out;
  if (out.includes('Confirmation de votre adresse email')) return out;
  if (out.includes('data-lyann-auth-callback')) return out;
  if (out.includes('LYANN Enterprise')) return out;
  if (out.includes('</head>') && !out.includes('lyann-boot-splash-skip')) {
    out = out.replace('</head>', `    ${BOOT_SPLASH_SKIP_SCRIPT}\n</head>`);
  }
  if (/<body[^>]*>/i.test(out)) {
    return out.replace(/<body([^>]*)>/i, `<body$1>\n${BOOT_SPLASH_MARKUP}`);
  }
  return out;
}

function assetVersion() {
  const fromEnv = process.env.VERCEL_DEPLOYMENT_ID || process.env.VERCEL_GIT_COMMIT_SHA || '';
  if (fromEnv) {
    return fromEnv.replace(/[^A-Za-z0-9]/g, '').slice(-12);
  }
  const hash = crypto.createHash('sha1');
  for (const file of fs.readdirSync(__dirname).filter((f) => /\.(js|css)$/.test(f)).sort()) {
    hash.update(file).update(fs.readFileSync(path.join(__dirname, file)));
  }
  return hash.digest('hex').slice(0, 12);
}

const QUIET_CONSOLE_SCRIPT = "(function(){try{var h=location.hostname,p=location.protocol;var prod=h==='lyann.app'||h==='www.lyann.app'||p==='capacitor:';if(!prod||/lyann_debug=1/.test(location.search)||localStorage.getItem('lyann_debug')==='1')return;var n=function(){};console.log=n;console.debug=n;console.info=n;}catch(e){}})();";

function isRemoteAsset(assetPath) {
  return /^(?:[a-z]+:)?\/\//i.test(assetPath) || assetPath.startsWith('data:');
}

function nativeBuildIdentity(env = process.env) {
  const source = env || {};
  const backend = source === process.env
    ? resolveInjectedBackendOrigin()
    : String(source.backend || '').replace(/\/$/, '');
  return {
    id: String(source.LYANN_NATIVE_BUILD_ID || ''),
    at: String(source.LYANN_NATIVE_BUILD_AT || ''),
    sha: String(source.LYANN_NATIVE_GIT_SHA || ''),
    version: String(source.LYANN_APP_VERSION || '1.0'),
    supabase: String(source.LYANN_SUPABASE_LOCK || source.LYANN_E2E_WRITE_PROJECT_REF || ''),
    backend
  };
}

const RECIPE_BACKENDS = Object.freeze([
  'https://staging.lyann.app',
  'https://staging-bokantaj.lyann.app'
]);

const REBUILD_NATIVE_REF = 'bmbmdnytctdxktwjmmqn';

function assertRecipeNativeBundle(stamp, html) {
  const recipe = String(process.env.LYANN_RUNTIME || '').toLowerCase() === 'staging'
    || !!process.env.LYANN_SUPABASE_LOCK
    || !!process.env.LYANN_E2E_WRITE_PROJECT_REF;
  if (!recipe) return;
  const body = String(html || '');
  const described = JSON.stringify(stamp || {});
  if (body.includes('gzispjfoywklpqatjyop') || described.includes('gzispjfoywklpqatjyop')) {
    throw new Error('Un paquet de recette ne peut pas viser la Production.');
  }
  // Paquet QA de la NOUVELLE Production (projet Rebuild) : verrou explicite, jamais la Production historique ni Staging, backend
  // absent ou limité au réseau local (build de validation, jamais distribué).
  if (stamp && stamp.supabase === REBUILD_NATIVE_REF) {
    if (stamp.lock !== REBUILD_NATIVE_REF) throw new Error('Un paquet QA Rebuild doit verrouiller Supabase sur ' + REBUILD_NATIVE_REF + '.');
    if (body.includes('tdktfbtqceldlaeqjtow')) throw new Error('Un paquet QA Rebuild ne peut pas viser Staging.');
    if (!body.includes(REBUILD_NATIVE_REF)) throw new Error('Le HTML QA Rebuild ne contient pas le verrou Rebuild.');
    if (String(process.env.LYANN_CUTOVER_NEW_PRODUCTION || '') === '1') {
      if (stamp.backend !== 'https://lyann.app') throw new Error('Le paquet iOS définitif vise https://lyann.app.');
      return;
    }
    if (stamp.backend && !/^http:\/\/(127\.0\.0\.1|192\.168(\.\d{1,3}){2}|10(\.\d{1,3}){3}|172\.(1[6-9]|2\d|3[01])(\.\d{1,3}){2}):\d{2,5}$/.test(stamp.backend)) {
      throw new Error('Un paquet QA Rebuild ne peut viser qu\'un backend du réseau local.');
    }
    return;
  }
  if (!stamp || stamp.supabase !== 'tdktfbtqceldlaeqjtow' || stamp.lock !== 'tdktfbtqceldlaeqjtow') {
    throw new Error('Un paquet de recette doit verrouiller Supabase sur tdktfbtqceldlaeqjtow.');
  }
  if (!RECIPE_BACKENDS.includes(stamp.backend)) {
    throw new Error('Un paquet de recette doit viser un backend Staging.');
  }
  if (!body.includes('tdktfbtqceldlaeqjtow')) {
    throw new Error('Le HTML de recette ne contient pas le verrou Staging.');
  }
}

function enforceScriptCacheBusting(html) {
  const version = assetVersion();
  const identity = process.env.LYANN_MOBILE_BUILD === '1'
    ? `window.LYANN_NATIVE_BUILD=${JSON.stringify(nativeBuildIdentity())};`
    : '';
  return String(html || '')
    .replace(/src="([^"]+\.js)(?:\?(?:v|build)=[^"]*)?"/gi, (match, scriptPath) => (
      isRemoteAsset(scriptPath) ? match : `src="${scriptPath}?build=${version}"`
    ))
    .replace(/href="([^"]+\.css)(?:\?(?:v|build)=[^"]*)?"/gi, (match, stylePath) => (
      isRemoteAsset(stylePath) ? match : `href="${stylePath}?build=${version}"`
    ))
    .replace('</head>', `    <script>window.LYANN_ASSET_VERSION=${JSON.stringify(version)};${identity}${QUIET_CONSOLE_SCRIPT}</script>\n</head>`);
}

function injectDataCache(html) {
  let out = String(html || '');
  if (out.includes('data-cache.js')) return out;
  if (out.includes('auth-state.js')) {
    return out.replace(
      /(<script src="auth-state\.js[^"]*"><\/script>)/,
      '$1\n    <script src="data-cache.js"></script>'
    );
  }
  return out;
}

function lanIpv4() {
  try {
    const nets = os.networkInterfaces();
    for (const name of Object.keys(nets || {})) {
      for (const net of nets[name] || []) {
        const family = net.family === 'IPv4' || net.family === 4;
        if (family && !net.internal && net.address && !net.address.startsWith('169.254.')) return net.address;
      }
    }
  } catch (_) {}
  return '';
}

function isLoopbackHttpOrigin(value) {
  return /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(String(value || '').replace(/\/$/, ''));
}

function stripHistoricNativeFallback(source) {
  const out = String(source || '')
    .replace("var PRODUCTION_URL = 'https://gzispjfoywklpqatjyop.supabase.co';", "var PRODUCTION_URL = '';")
    .replace(/var PRODUCTION_ANON_KEY = 'eyJ[^']*';/, "var PRODUCTION_ANON_KEY = '';");
  if (out.includes('https://gzispjfoywklpqatjyop.supabase.co')) {
    throw new Error("Le paquet natif contient encore l'URL de l'ancienne Production.");
  }
  if (/PRODUCTION_ANON_KEY = 'eyJ/.test(out)) {
    throw new Error("Le paquet natif contient encore la clé de l'ancienne Production.");
  }
  return out;
}

function nativeBuildStamp() {
  const id = String(process.env.LYANN_NATIVE_BUILD_ID || '').trim();
  const at = String(process.env.LYANN_NATIVE_BUILD_AT || '').trim();
  if (!id) return null;
  return { id, at };
}

function resolveInjectedBackendOrigin() {
  const previewHost = String(process.env.VERCEL_URL || '').replace(/^https?:\/\//, '').replace(/\/$/, '').toLowerCase();
  if (process.env.VERCEL_ENV === 'preview'
    && /^lyann-staging-preview-[a-z0-9-]+-yoyo-d85d\.vercel\.app$/.test(previewHost)) {
    return 'https://' + previewHost;
  }
  if (String(process.env.LYANN_RUNTIME || '').toLowerCase() === 'staging') {
    const origin = String(process.env.LYANN_STAGING_PUBLIC_ORIGIN || '').replace(/\/$/, '');
    return ['https://staging.lyann.app', 'https://staging-bokantaj.lyann.app'].includes(origin) ? origin : '';
  }
  let backend = process.env.LYANN_E2E_BASE_URL != null
    ? String(process.env.LYANN_E2E_BASE_URL).replace(/\/$/, '')
    : '';
  if (process.env.LYANN_MOBILE_BUILD !== '1') return backend;
  if (!isLoopbackHttpOrigin(backend)) return backend;
  const portMatch = String(backend).match(/:(\d+)$/);
  const port = portMatch ? portMatch[1] : '8098';
  const lan = String(process.env.LYANN_NATIVE_BACKEND_ORIGIN || '').replace(/\/$/, '') || lanIpv4();
  if (!lan) return '';
  if (/^https?:\/\//i.test(lan)) return isLoopbackHttpOrigin(lan) ? '' : lan;
  return 'http://' + lan.replace(/^\[|\]$/g, '') + ':' + port;
}

function jwtRole(token) {
  try {
    const payload = JSON.parse(Buffer.from(String(token).split('.')[1], 'base64url').toString('utf8'));
    return payload.role || null;
  } catch (_) {
    return null;
  }
}

function jwtRef(token) {
  try {
    const payload = JSON.parse(Buffer.from(String(token).split('.')[1], 'base64url').toString('utf8'));
    return payload.ref || null;
  } catch (_) {
    return null;
  }
}

function injectIsolatedSupabaseConfig(html) {
  const stagingRuntime = String(process.env.LYANN_RUNTIME || '').toLowerCase() === 'staging';
  const previewRuntime = process.env.VERCEL_ENV === 'preview' || process.env.VERCEL_ENV === 'development';
  const cutover = process.env.LYANN_CUTOVER_NEW_PRODUCTION === '1';
  if (process.env.VERCEL_ENV === 'production' && !stagingRuntime && !cutover) return html;
  if (!stagingRuntime && !previewRuntime && !cutover && process.env.LYANN_E2E_ALLOW_WRITES !== '1') return html;
  const url = String(process.env.LYANN_SUPABASE_URL || process.env.SUPABASE_URL || '').replace(/\/$/, '');
  const anon = process.env.LYANN_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || '';
  const lock = String(process.env.LYANN_E2E_WRITE_PROJECT_REF || process.env.LYANN_SUPABASE_LOCK || '');
  if (!url || !anon) return html;
  let host = '';
  try {
    host = new URL(url).hostname;
  } catch (e) {
    return html;
  }
  if (host === 'gzispjfoywklpqatjyop.supabase.co' || host.includes('gzispjfoywklpqatjyop')) return html;
  if (!host.endsWith('.supabase.co')) return html;
  if (lock === 'gzispjfoywklpqatjyop') return html;
  if (jwtRole(anon) === 'service_role') {
    throw new Error('injectIsolatedSupabaseConfig: refused service_role in browser inject');
  }
  if (jwtRef(anon) === 'gzispjfoywklpqatjyop') return html;
  const projectRef = host.replace(/\.supabase\.co$/i, '');
  if (cutover && (projectRef !== REBUILD_NATIVE_REF || (lock || projectRef) !== REBUILD_NATIVE_REF)) return html;
  const backend = resolveInjectedBackendOrigin();
  if (cutover && backend && backend !== 'https://lyann.app') return html;
  let out = String(html || '');
  if (out.includes('window.LYANN_SUPABASE_URL')) return out;
  if (!out.includes('lyann-runtime-config.js')) {
    const runtimeTag = '    <script src="lyann-runtime-config.js"></script>\n';
    const apiAt = out.indexOf('api-client.js');
    if (apiAt > 0) {
      const scriptAt = out.lastIndexOf('<script', apiAt);
      if (scriptAt >= 0) out = `${out.slice(0, scriptAt)}${runtimeTag}${out.slice(scriptAt)}`;
    }
  }
  const stamp = nativeBuildStamp();
  const stampAssign = stamp
    ? `window.LYANN_NATIVE_BUILD_ID=${JSON.stringify(stamp.id)};window.LYANN_NATIVE_BUILD_AT=${JSON.stringify(stamp.at)};`
    : '';
  const tag = `    <script>window.LYANN_SUPABASE_URL=${JSON.stringify(url)};window.LYANN_SUPABASE_ANON_KEY=${JSON.stringify(anon)};window.LYANN_SUPABASE_LOCK=${JSON.stringify(lock || projectRef)};window.LYANN_BACKEND_ORIGIN=${JSON.stringify(backend)};${stampAssign}</script>\n`;
  const apiClientAt = out.indexOf('api-client.js');
  if (apiClientAt > 0) {
    const scriptAt = out.lastIndexOf('<script', apiClientAt);
    if (scriptAt >= 0) return `${out.slice(0, scriptAt)}${tag}${out.slice(scriptAt)}`;
  }
  return out.includes('</head>') ? out.replace('</head>', `${tag}</head>`) : `${tag}${out}`;
}

function lazyLoadImages(html) {
  let seen = 0;
  return String(html || '').replace(/<img\b([^>]*)>/gi, (tag, attrs) => {
    seen += 1;
    if (seen <= 4 || /\bloading=|\bfetchpriority=|logo|hero|lyannBootSplash/i.test(attrs)) return tag;
    return `<img loading="lazy" decoding="async"${attrs}>`;
  });
}

const BUILT_MARKER = 'window.LYANN_ASSET_VERSION=';

function buildHtml(html) {
  if (String(html || '').includes(BUILT_MARKER)) return String(html);
  return lazyLoadImages(enforceScriptCacheBusting(rootAuthCallbackAssets(injectBootSplash(injectSharedStylesheet(injectProductionHygiene(injectSharedRuntime(injectDataCache(sanitizeStaticHtml(html)))))))));
}

function buildHtmlFile(sourcePath, destinationPath = sourcePath) {
  // Preview/isolated builds inject Staging config into static HTML because
  // Vercel serves built files before /api/render rewrites. Production
  // (VERCEL_ENV=production) is a no-op inside injectIsolatedSupabaseConfig.
  const html = injectIsolatedSupabaseConfig(buildHtml(fs.readFileSync(sourcePath, 'utf8')));
  fs.writeFileSync(destinationPath, html, 'utf8');
  return html;
}

module.exports = {
  MOBILE_AUTH_GATE_TAG,
  injectMobileAuthGate,
  HYGIENE_SCRIPT_TAG,
  SHARED_RUNTIME_TAGS,
  SHARED_RUNTIME_ANCHORS,
  sanitizeStaticHtml,
  injectSharedRuntime,
  injectProductionHygiene,
  injectIsolatedSupabaseConfig,
  injectRuntimeConfigScript,
  injectBootSplash,
  resolveInjectedBackendOrigin,
  nativeBuildIdentity,
  assertRecipeNativeBundle,
  stripHistoricNativeFallback,
  nativeBuildStamp,
  buildHtml,
  buildHtmlFile
};
