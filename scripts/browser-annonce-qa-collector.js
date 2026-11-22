// Collecteur d'observation (COMPTAGE SEUL) pour le scénario d'annonce [QA], à coller dans la console développeur de
// VOTRE navigateur, sur la page où s'ouvre l'assistant (Explorer, « Besoin d'un coup de main »), AVANT de publier.
//   Chrome : tapez « allow pasting » la première fois, puis collez ce fichier. Ne rechargez pas la page ensuite.
// Il n'émet aucun appel, ne bloque et ne modifie rien. Il note seulement : méthode (appels du serveur LYANN), chemin sans
// paramètres ni identifiants, statut, erreurs JavaScript. Ni jeton, ni corps de requête, ni texte saisi.
// Les écritures du client Supabase (rest/v1/...) n'ont pas de méthode visible ici : leur preuve est le relevé SQL.
// Après la publication, tapez :  __qaAnnonceReport()
(() => {
    if (window.__qaAnnonce) { console.log('Collecteur déjà actif.'); return; }
    const mask = (value) => String(value)
        .replace(location.origin, '')
        .replace(/^https:\/\/([a-z0-9]{20})\.supabase\.co/i, 'SB')
        .split('?')[0]
        .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, '<uuid>');
    const state = { calls: [], observed: [], errors: [], rejections: [], consoleErrors: [], start: new Date().toISOString() };
    window.__qaAnnonce = state;

    const nativeFetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
        const method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
        const path = mask((input && input.url) || input);
        const record = (status) => { if (/^\/v1\//.test(path)) state.calls.push({ method, path, status }); };
        return nativeFetch(input, init).then((response) => { record(response.status); return response; }, (error) => { record('ERR'); throw error; });
    };
    try {
        new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) {
                const path = mask(entry.name);
                if (/^SB\/(rest|auth|storage|functions)\//.test(path)) state.observed.push({ path, status: entry.responseStatus });
            }
        }).observe({ type: 'resource', buffered: false });
    } catch (_) { /* navigateur sans PerformanceObserver : le relevé SQL fait foi */ }
    window.addEventListener('error', (event) => state.errors.push(String((event && event.message) || 'error').slice(0, 120)));
    window.addEventListener('unhandledrejection', (event) => state.rejections.push(String((event && event.reason && event.reason.message) || 'rejection').slice(0, 120)));
    const nativeConsoleError = console.error;
    console.error = (...args) => { state.consoleErrors.push(args.map((a) => String((a && a.message) || a)).join(' ').slice(0, 120)); return nativeConsoleError.apply(console, args); };

    const group = (rows) => {
        const counts = new Map();
        rows.forEach((row) => { const key = `${row.method || '?'} ${row.path} -> ${row.status}`; counts.set(key, (counts.get(key) || 0) + 1); });
        return Array.from(counts, ([appel, nombre]) => ({ appel, nombre }));
    };
    window.__qaAnnonceReport = () => {
        console.log('Appels du serveur LYANN (méthode, chemin, statut) :');
        console.table(group(state.calls));
        console.log('Appels Supabase observés (méthode non visible) :');
        console.table(group(state.observed));
        const financial = state.calls.filter((c) => /payments|milestones|stripe/i.test(c.path));
        const bad = state.calls.concat(state.observed).filter((c) => (typeof c.status === 'number' && c.status >= 400) || c.status === 'ERR');
        console.log(`Erreurs JS : ${state.errors.length} ; rejets : ${state.rejections.length} ; console.error : ${state.consoleErrors.length}`);
        console.log(`Appels financiers : ${financial.length} ; réponses 4xx/5xx : ${bad.length}${bad.length ? ' (' + Array.from(new Set(bad.map((b) => `${b.status} ${b.path}`))).join(' ; ') + ')' : ''}`);
        console.log('Rappel : la preuve des écritures est le relevé SQL (sh scripts/qa-annonce-snapshot.sh).');
    };
    console.log('Collecteur actif (comptage seul). Publiez l\'annonce, puis tapez __qaAnnonceReport().');
})();
