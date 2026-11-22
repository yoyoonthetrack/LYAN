// Vérification LECTURE SEULE de la console OWNER, à coller dans la console développeur de la page /admin de la Preview
// (Chrome : onglet Console ; au premier collage, taper « allow pasting » puis Entrée).
// - Utilise uniquement la session déjà présente dans cette page, via le client de l'application (jamais lue ailleurs).
// - Le jeton reste dans cette page : il n'est ni affiché, ni stocké, ni copié, ni envoyé ailleurs que vers /v1/* de la même origine.
// - N'affiche que : statut HTTP, code d'erreur, is_owner, rôle administratif, noms de champs et tailles de listes.
// - Aucune écriture : GET uniquement sur l'administration ; les routes de paiement sont appelées SANS authentification
//   (elles sont refusées par la passerelle avant tout traitement).
(async () => {
    const client = window.LYANN_API_CLIENT;
    const rows = [];
    const shape = (json) => {
        if (!json || typeof json !== 'object') return '';
        if (Array.isArray(json)) return `liste(${json.length})`;
        return Object.keys(json).slice(0, 8).map((key) => (Array.isArray(json[key]) ? `${key}[${json[key].length}]` : key)).join(', ');
    };
    const call = async (label, method, path, token, body) => {
        try {
            const headers = {};
            if (token) headers.Authorization = `Bearer ${token}`;
            if (body) headers['Content-Type'] = 'application/json';
            const response = await fetch(path, { method, headers, body: body ? JSON.stringify(body) : undefined, credentials: 'same-origin' });
            let json = null;
            try { json = await response.json(); } catch (_) { /* corps non JSON */ }
            return { json, row: { contrôle: label, statut: response.status, code: (json && (json.code || (json.error && json.error.code))) || '', détail: '' } };
        } catch (error) {
            return { json: null, row: { contrôle: label, statut: 'ERREUR RÉSEAU', code: '', détail: '' } };
        }
    };
    const push = (result, detail) => { if (detail !== undefined) result.row.détail = detail; rows.push(result.row); return result; };

    let token = null;
    try {
        const session = client && (await client.getSession());
        token = session && session.data && session.data.session && session.data.session.access_token;
    } catch (_) { token = null; }
    if (!token) {
        console.warn('Aucune session dans cette page : connectez-vous d\'abord avec Google sur /admin, puis relancez.');
        return;
    }

    const me = await call('GET /v1/admin/me', 'GET', '/v1/admin/me', token);
    push(me, me.json ? `success=${me.json.success} is_owner=${me.json.is_owner} rôle=${me.json.role}` : '');

    // /v1/admin/ops exige ?resource= : sans ce paramètre le serveur répond 400 « Ressource admin inconnue » (comportement voulu).
    const resources = ['health', 'territories', 'feature-flags', 'team', 'users', 'requests', 'missions', 'reports', 'disputes'];
    for (const path of [...resources.map((name) => `/v1/admin/ops?resource=${name}&limit=5`), '/v1/admin/system/settings', '/v1/admin/kill-switch/global', '/v1/admin/taxonomy', '/v1/admin/audit-logs', '/v1/admin/ops/finance-reconciliation']) {
        const result = await call(`GET ${path}`, 'GET', path, token);
        push(result, shape(result.json));
    }

    const identity = await call('GET /v1/runtime/identity', 'GET', '/v1/runtime/identity');
    push(identity, identity.json ? `kind=${identity.json.kind} isolation=${identity.json.isolation} ref=${identity.json.supabase_ref} env=${identity.json.vercel_env}` : '');

    // Paiements : sans authentification, refus attendu 403 REBUILD_PAYMENTS_DISABLED avant tout traitement.
    const config = await call('GET /v1/payments/config (sans jeton)', 'GET', '/v1/payments/config');
    push(config, '');
    const intent = await call('POST /v1/payments/create-milestone-intent (sans jeton, corps vide)', 'POST', '/v1/payments/create-milestone-intent', null, {});
    push(intent, '');

    console.table(rows);
    const ok = me.row.statut === 200 && me.json && me.json.is_owner === true
        && config.row.code === 'REBUILD_PAYMENTS_DISABLED' && intent.row.code === 'REBUILD_PAYMENTS_DISABLED';
    console.log(ok ? 'RÉSULTAT : OWNER reconnu, paiements bloqués.' : 'RÉSULTAT : à examiner (voir le tableau).');
})();
