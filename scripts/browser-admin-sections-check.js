// Parcours en LECTURE SEULE des sections de la console admin, à coller dans la console développeur
// de VOTRE navigateur, sur la page /admin de la Preview, une fois connecté avec le compte OWNER.
//   Chrome : tapez « allow pasting » la première fois, puis collez ce fichier.
// Le script clique chaque entrée de menu, attend l'affichage, et note seulement : section affichée ou non,
// erreurs JavaScript, statuts des appels /v1/* (chemins sans paramètres). Il n'affiche ni jeton, ni donnée.
// Garde-fou : tout appel /v1/* autre que GET est refusé côté page (réponse 499 locale) et compté.
// Limite connue : les lectures/écritures directes du client Supabase ne passent pas par ce garde-fou ;
// cliquer un menu ne fait que lire.
(async () => {
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const state = { calls: [], refused: [], errors: [] };
    const nativeFetch = window.fetch.bind(window);
    const pathOf = (input) => String((input && input.url) || input).replace(location.origin, '').split('?')[0];
    window.fetch = (input, init) => {
        const method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
        const path = pathOf(input);
        if (/^\/v1\//.test(path) && method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') {
            state.refused.push(`${method} ${path}`);
            return Promise.resolve(new Response('{"blocked":"qa-readonly"}', { status: 499 }));
        }
        const record = (status) => { if (/^\/v1\//.test(path)) state.calls.push({ path, status }); };
        return nativeFetch(input, init).then((response) => { record(response.status); return response; }, (error) => { record('ERR'); throw error; });
    };
    const onError = (event) => state.errors.push(String((event && event.message) || 'error').slice(0, 120));
    const onRejection = (event) => state.errors.push(String((event && event.reason && event.reason.message) || 'rejection').slice(0, 120));
    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onRejection);
    const nativeConsoleError = console.error;
    console.error = (...args) => { state.errors.push(args.map((a) => String((a && a.message) || a)).join(' ').slice(0, 120)); };

    const items = Array.from(document.querySelectorAll('.admin-nav-item[data-section]'));
    const rows = [];
    try {
        for (const item of items) {
            const id = item.getAttribute('data-section');
            const before = { calls: state.calls.length, errors: state.errors.length };
            item.click();
            await wait(1400);
            const section = document.getElementById(id);
            const shown = Boolean(section && section.classList.contains('active') && section.offsetParent !== null);
            const calls = state.calls.slice(before.calls);
            rows.push({
                section: id,
                affichee: shown ? 'OUI' : 'NON',
                appels: calls.length,
                statuts: Array.from(new Set(calls.map((c) => c.status))).join(','),
                refus_401_403: calls.filter((c) => c.status === 401 || c.status === 403).length,
                erreurs_5xx: calls.filter((c) => typeof c.status === 'number' && c.status >= 500).length,
                erreurs_js: state.errors.length - before.errors
            });
        }
    } finally {
        console.error = nativeConsoleError;
        window.removeEventListener('error', onError);
        window.removeEventListener('unhandledrejection', onRejection);
        window.fetch = nativeFetch;
    }
    console.table(rows);
    const hidden = rows.filter((r) => r.affichee === 'NON').map((r) => r.section);
    const failing = rows.filter((r) => r.erreurs_5xx || r.refus_401_403 || r.erreurs_js).map((r) => r.section);
    console.log(`Sections parcourues : ${rows.length} ; non affichées : ${hidden.join(', ') || 'aucune'}`);
    console.log(`Sections avec 401/403, 5xx ou erreur JS : ${failing.join(', ') || 'aucune'}`);
    console.log(`Écritures /v1 refusées par le garde-fou : ${state.refused.length}${state.refused.length ? ' (' + Array.from(new Set(state.refused)).join(', ') + ')' : ''}`);
    console.log(rows.length && !hidden.length && !failing.length ? 'RÉSULTAT : sections admin OK (lecture seule).' : 'RÉSULTAT : à examiner, voir le tableau.');
})();
