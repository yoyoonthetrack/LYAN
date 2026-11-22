// Journal de début de session du back-office, écrit par le SERVEUR dans admin_audit_events (le journal central lu par
// GET /v1/admin/audit-logs). Le navigateur n'écrit jamais dans audit_logs : la table n'a aucune politique d'insertion
// (refus voulu par la RLS), et aucun droit n'est ajouté pour anon ou authenticated.
//
// Identité : l'identifiant et le rôle viennent exclusivement de verifyAdminPermission (jeton vérifié, admin_members).
// Le corps de la requête n'est jamais lu.
//
// Une ligne au plus par administrateur et par fenêtre de 10 minutes :
//  - lecture préalable (fenêtre glissante) : un rechargement de page n'écrit rien ;
//  - identifiant de ligne déterministe (administrateur + fenêtre fixe) : deux appels simultanés visent la même clé primaire,
//    la base en refuse un (23505). Aucune migration : admin_audit_events refuse déjà toute modification ou suppression,
//    on ne peut donc pas dédoublonner après coup, il faut que le doublon ne puisse pas naître.

const crypto = require('node:crypto');

const ACTION = 'ADMIN_SESSION_START';
const WINDOW_MS = 10 * 60 * 1000;

// UUID version 5 (SHA-1) calculé localement, sans espace de noms externe.
function deterministicId(actorId, action, bucket) {
    const hash = crypto.createHash('sha1').update(`lyann-admin-audit|${actorId}|${action}|${bucket}`).digest();
    hash[6] = (hash[6] & 0x0f) | 0x50;
    hash[8] = (hash[8] & 0x3f) | 0x80;
    const hex = hash.subarray(0, 16).toString('hex');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

function isDuplicateKey(error) {
    return Boolean(error) && (error.code === '23505' || /duplicate key/i.test(String(error.message || '')));
}

function createAdminSessionStartHandler({ supabaseAdmin, verifyAdminPermission, now = () => Date.now() }) {
    return async function adminSessionStart(req, res) {
        const auth = await verifyAdminPermission(req);
        if (!auth.authorized) {
            return res.status(auth.status).json({ success: false, error: auth.error });
        }
        try {
            const at = now();
            const since = new Date(at - WINDOW_MS).toISOString();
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
                id: deterministicId(auth.userId, ACTION, Math.floor(at / WINDOW_MS)),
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
                created_at: new Date(at).toISOString()
            });
            if (isDuplicateKey(inserted.error)) {
                return res.json({ success: true, recorded: false, reason: 'ALREADY_RECORDED' });
            }
            if (inserted.error) throw inserted.error;
            return res.json({ success: true, recorded: true });
        } catch (error) {
            // Le journal est un effet de bord : son échec ne doit pas bloquer l'ouverture de la console.
            console.warn('Admin session audit skipped:', error && error.message ? error.message : error);
            return res.json({ success: true, recorded: false, reason: 'AUDIT_UNAVAILABLE' });
        }
    };
}

module.exports = { createAdminSessionStartHandler, deterministicId, ACTION, WINDOW_MS };
