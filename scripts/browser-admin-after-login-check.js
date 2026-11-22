// Contrôle en LECTURE SEULE, à coller dans la console développeur de VOTRE navigateur, sur /admin, juste après
// la connexion Google OWNER (depuis /admin ou depuis /admin-login). Aucun clic, aucun appel émis par ce script :
// il lit l'état de la page et les entrées de performance déjà enregistrées (chemins sans paramètres, statuts).
// Il n'affiche ni jeton, ni adresse, ni donnée de la base : seulement des états, des comptes et des statuts.
//   Chrome : tapez « allow pasting » la première fois, puis collez ce fichier.
(() => {
    const entries = (typeof performance !== 'undefined' ? performance.getEntriesByType('resource') : [])
        .filter((e) => /\/v1\/|supabase\.co\/(rest|auth|functions)/.test(e.name))
        .map((e) => ({
            path: String(e.name).replace(location.origin, '').replace(/^https:\/\/[^/]+/, 'SB').split('?')[0],
            status: e.responseStatus
        }));
    const count = (re) => entries.filter((e) => re.test(e.path));
    const usersCalls = count(/^\/v1\/admin\/ops$/);
    const body = document.getElementById('usersAdminTableBody');
    const rows = body ? body.querySelectorAll('tr').length : -1;
    const bodyText = body ? String(body.textContent || '') : '';
    const checks = [
        ['Console autorisée (AUTH_STATE)', window.AUTH_STATE === 'AUTHORIZED', String(window.AUTH_STATE)],
        ['Lectures initiales lancées une fois', window.adminDataLoaded === true, String(window.adminDataLoaded)],
        ['Section Utilisateurs chargée au démarrage', window.adminAuxLoaded === true, String(window.adminAuxLoaded)],
        ['Appel /v1/admin/me en 200', count(/^\/v1\/admin\/me$/).some((e) => e.status === 200), count(/^\/v1\/admin\/me$/).map((e) => e.status).join(',') || 'aucun'],
        ['Appels /v1/admin/ops en 200', usersCalls.length > 0 && usersCalls.every((e) => e.status === 200), usersCalls.map((e) => e.status).join(',') || 'aucun'],
        ['Tableau Utilisateurs rempli ou vide lisible', rows >= 1 && !/indisponible|erreur/i.test(bodyText), `${rows} ligne(s)`],
        ['Aucun 401/403/5xx parmi les appels', entries.every((e) => !(e.status === 401 || e.status === 403 || e.status >= 500)), entries.filter((e) => e.status === 401 || e.status === 403 || e.status >= 500).map((e) => `${e.status} ${e.path}`).join(' ; ') || 'aucun'],
        ['Aucune erreur de démarrage', !window.__ADMIN_BOOT_ERROR, window.__ADMIN_BOOT_ERROR ? 'oui' : 'non']
    ];
    console.table(checks.map(([controle, ok, detail]) => ({ controle, resultat: ok ? 'OK' : 'ÉCHEC', detail })));
    const failed = checks.filter((c) => !c[1]).map((c) => c[0]);
    console.log(failed.length ? `RÉSULTAT : à examiner : ${failed.join(' ; ')}` : 'RÉSULTAT : connexion OWNER et chargement initial OK.');
})();
