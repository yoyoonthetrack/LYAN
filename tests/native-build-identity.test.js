const test = require('node:test');
const assert = require('node:assert/strict');
const { nativeBuildIdentity, assertRecipeNativeBundle } = require('../shared-html-build');

test('a native build identity names the commit, version, backend and Supabase project', () => {
  const identity = nativeBuildIdentity({
    LYANN_NATIVE_BUILD_ID: 'ios-rc-1',
    LYANN_NATIVE_BUILD_AT: '2026-10-26T18:00:00.000Z',
    LYANN_NATIVE_GIT_SHA: 'abc123',
    LYANN_APP_VERSION: '1.0',
    LYANN_SUPABASE_LOCK: 'tdktfbtqceldlaeqjtow',
    backend: 'https://staging-bokantaj.lyann.app'
  });
  assert.deepEqual(identity, {
    id: 'ios-rc-1',
    at: '2026-10-26T18:00:00.000Z',
    sha: 'abc123',
    version: '1.0',
    supabase: 'tdktfbtqceldlaeqjtow',
    backend: 'https://staging-bokantaj.lyann.app'
  });
});

test('a recipe bundle refuses Production', () => {
  const previous = process.env.LYANN_RUNTIME;
  process.env.LYANN_RUNTIME = 'staging';
  assert.throws(() => assertRecipeNativeBundle({
    supabase: 'gzispjfoywklpqatjyop',
    lock: 'gzispjfoywklpqatjyop',
    backend: 'https://lyann.app'
  }, '<html></html>'), /Production/);
  assert.doesNotThrow(() => assertRecipeNativeBundle({
    supabase: 'tdktfbtqceldlaeqjtow',
    lock: 'tdktfbtqceldlaeqjtow',
    backend: 'https://staging-bokantaj.lyann.app'
  }, '<html>tdktfbtqceldlaeqjtow</html>'));
  if (previous == null) delete process.env.LYANN_RUNTIME;
  else process.env.LYANN_RUNTIME = previous;
});

test('an identity never invents a Supabase project or a backend', () => {
  const identity = nativeBuildIdentity({});
  assert.equal(identity.supabase, '');
  assert.equal(identity.backend, '');
  assert.equal(identity.sha, '');
  assert.equal(identity.version, '1.0');
});

test('un paquet QA Rebuild exige le verrou Rebuild, refuse Production, Staging et tout backend hors réseau local', () => {
  const ok = { supabase: 'bmbmdnytctdxktwjmmqn', lock: 'bmbmdnytctdxktwjmmqn', backend: 'http://192.168.1.27:8787' };
  const html = '<html>bmbmdnytctdxktwjmmqn</html>';
  const previous = process.env.LYANN_SUPABASE_LOCK;
  const previousCutover = process.env.LYANN_CUTOVER_NEW_PRODUCTION;
  process.env.LYANN_SUPABASE_LOCK = 'bmbmdnytctdxktwjmmqn';
  try {
    assert.doesNotThrow(() => assertRecipeNativeBundle(ok, html));
    assert.doesNotThrow(() => assertRecipeNativeBundle({ ...ok, backend: '' }, html));
    assert.throws(() => assertRecipeNativeBundle({ ...ok, lock: '' }, html), /verrouiller Supabase/);
    assert.throws(() => assertRecipeNativeBundle(ok, '<html>bmbmdnytctdxktwjmmqn gzispjfoywklpqatjyop</html>'), /Production/);
    assert.throws(() => assertRecipeNativeBundle(ok, '<html>bmbmdnytctdxktwjmmqn tdktfbtqceldlaeqjtow</html>'), /Staging/);
    assert.throws(() => assertRecipeNativeBundle(ok, '<html></html>'), /verrou Rebuild/);
    assert.throws(() => assertRecipeNativeBundle({ ...ok, backend: 'https://lyann.app' }, html), /réseau local/);
    assert.throws(() => assertRecipeNativeBundle({ ...ok, backend: 'http://8.8.8.8:80' }, html), /réseau local/);
    process.env.LYANN_CUTOVER_NEW_PRODUCTION = '1';
    assert.doesNotThrow(() => assertRecipeNativeBundle({ ...ok, backend: 'https://lyann.app' }, html));
    assert.throws(() => assertRecipeNativeBundle({ ...ok, backend: 'https://www.lyann.app' }, html), /lyann\.app/);
    assert.throws(() => assertRecipeNativeBundle(ok, '<html>bmbmdnytctdxktwjmmqn gzispjfoywklpqatjyop</html>'), /Production/);
  } finally {
    if (previous == null) delete process.env.LYANN_SUPABASE_LOCK;
    else process.env.LYANN_SUPABASE_LOCK = previous;
    if (previousCutover == null) delete process.env.LYANN_CUTOVER_NEW_PRODUCTION;
    else process.env.LYANN_CUTOVER_NEW_PRODUCTION = previousCutover;
  }
});
