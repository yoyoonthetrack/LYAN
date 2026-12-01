/**
 * Product switches shared by the web pages, the native shells and the API.
 * Bokantaj is closed in this version of LYANN: its code and its data stay, nothing leads to it.
 * Reopening it takes three switches together: `bokantaj: true` below, LYANN_BOKANTAJ_ENABLED=true
 * on the API, and public.lyann_feature_flags (126_bokantaj_feature_gate.sql) for the database writes.
 */
(function attachLyannFeatures(root) {
  var FLAGS = { bokantaj: false };

  var BOKANTAJ_NOTIFICATION_TYPES = ['BOKANTAJ', 'BOKANTAJ_LIKE', 'BOKANTAJ_COMMENT'];
  var BOKANTAJ_ENTITY_TYPES = ['post', 'bokantaj_post'];
  // Parameters that only mean something on the Bokantaj feed; the others (action, chat, connect…) are kept.
  var BOKANTAJ_PARAMS = ['post', 'post_id', 'comment', 'topic', 'bokantaj'];

  function bokantajEnabled(env) {
    if (env && typeof env === 'object' && Object.prototype.hasOwnProperty.call(env, 'LYANN_BOKANTAJ_ENABLED')) {
      return String(env.LYANN_BOKANTAJ_ENABLED) === 'true';
    }
    return FLAGS.bokantaj === true;
  }

  function isBokantajNotification(row) {
    if (!row) return false;
    var type = String(row.type || row.eventType || '').toUpperCase();
    var entity = String(row.entity_type || row.entityType || '').toLowerCase();
    return BOKANTAJ_NOTIFICATION_TYPES.indexOf(type) !== -1 || BOKANTAJ_ENTITY_TYPES.indexOf(entity) !== -1;
  }

  function isBokantajPath(pathname) {
    return /(^|\/)feed(\.html)?$/.test(String(pathname || ''));
  }

  // Where a Bokantaj address lands while the feature is closed: Découvrir, with the non-Bokantaj parameters.
  function bokantajFallbackUrl(search, hash) {
    var params = new URLSearchParams(String(search || ''));
    BOKANTAJ_PARAMS.forEach(function (name) { params.delete(name); });
    var query = params.toString();
    var fragment = String(hash || '');
    if (/^#(post|comment)-/.test(fragment)) fragment = '';
    return 'discover.html' + (query ? '?' + query : '') + fragment;
  }

  var api = {
    flags: Object.freeze(Object.assign({}, FLAGS)),
    bokantajEnabled: bokantajEnabled,
    isBokantajNotification: isBokantajNotification,
    isBokantajPath: isBokantajPath,
    bokantajFallbackUrl: bokantajFallbackUrl,
    BOKANTAJ_NOTIFICATION_TYPES: BOKANTAJ_NOTIFICATION_TYPES.slice()
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (!root || typeof root.document === 'undefined') return;

  root.LYANN_FLAGS = Object.freeze(api);
  if (bokantajEnabled()) return;
  root.document.documentElement.setAttribute('data-bokantaj', 'off');
  if (isBokantajPath(root.location && root.location.pathname)) {
    root.location.replace(bokantajFallbackUrl(root.location.search, root.location.hash));
  }
})(typeof window !== 'undefined' ? window : globalThis);
