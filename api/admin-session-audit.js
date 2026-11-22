// Journal de début de session du back-office, écrit par le SERVEUR dans admin_audit_events (le journal central lu par
// GET /v1/admin/audit-logs). Le navigateur n'écrit jamais dans audit_logs : la table n'a aucune politique d'insertion
// (refus voulu par la RLS), et aucun droit n'est ajouté pour anon ou authenticated.
// Une même personne ne produit qu'une ligne par fenêtre, pour qu'un rechargement de page ne remplisse pas le journal.

const ACTION = 'ADMIN_SESSION_START';
const WINDOW_MS = 10 * 60 * 1000;

function createAdminSessionStartHandler({ supabaseAdmin, verifyAdminPermission, now = () => Date.now() }) {
    return async function adminSessionStart(req, res) {
        const auth = await verifyAdminPermission(req);
        if (!auth.authorized) {
            return res.status(auth.status).json({ success: false, error: auth.error });
        }
        try {
            const since = new Date(now() - WINDOW_MS).toISOString();
            const recent = await supabaseAdmin
                .from('admin_audit_events')
                .select('id')
                .eq('actor_id', auth.userId)
                .eq('action', ACTION)
                .gte('created_at', since)
                .limit(1);
            if (recent.error) throw recent.error;
            if (Array.isArray(recent.data) && recent.data.length > 0) {
                return res.json({ success: true, recorded: false, reason: 'ALREADY_RECORDED' });
            }
            const inserted = await supabaseAdmin.from('admin_audit_events').insert({
                actor_type: 'ADMIN',
                actor_id: auth.userId,
                actor_name: auth.role || 'ADMIN',
                action: ACTION,
                module_name: 'Système Admin',
                target_type: 'session',
                target_id: auth.userId,
                reason: 'Connexion Administrateur Habilité',
                user_agent: String(req.headers['user-agent'] || '').slice(0, 200) || null,
                metadata: { role: auth.role || null },
                created_at: new Date(now()).toISOString()
            });
            if (inserted.error) throw inserted.error;
            return res.json({ success: true, recorded: true });
        } catch (error) {
            // Le journal est un effet de bord : son échec ne doit pas bloquer l'ouverture de la console.
            console.warn('Admin session audit skipped:', error && error.message ? error.message : error);
            return res.json({ success: true, recorded: false, reason: 'AUDIT_UNAVAILABLE' });
        }
    };
}

module.exports = { createAdminSessionStartHandler, ACTION, WINDOW_MS };
