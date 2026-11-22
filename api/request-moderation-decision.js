'use strict';

// Décision de modération manuelle d'une annonce (table requests).
//
// `requests` n'a pas les colonnes human_moderation_lock, human_decision et
// previous_public_status : elles n'existent que sur bokantaj_posts et
// bokantaj_comments (migration 73). Une annonce n'est donc décidée que par
// public_moderation_status, sans verrou humain.
//
// Garanties :
//  - une décision répétée ne réécrit rien et ne produit ni audit ni doublon ;
//  - la mise à jour est conditionnée à l'état lu : une décision concurrente
//    est refusée (409) au lieu d'être écrasée ;
//  - un contenu déjà approuvé est retiré par la fonction admin_withdraw_request
//    (migration 101). Si la base la refuse ou ne l'a pas, la décision est un
//    échec, jamais un faux succès ;
//  - le job de vérification est clos après la décision, et aussi lors d'une
//    répétition, pour qu'un échec partiel se répare en relançant la même décision.

const DECISIONS = Object.freeze(['approved', 'rejected']);
const OPEN_JOB_STATUSES = Object.freeze(['queued', 'running', 'retry', 'held']);

function isMissingFunction(error) {
    const text = `${error && error.code || ''} ${error && error.message || ''}`;
    return /42883|PGRST202|could not find the function|function .* does not exist/i.test(text);
}

async function decideRequestModeration({ supabaseAdmin, id, decision, now = () => new Date() }) {
    if (!DECISIONS.includes(decision)) {
        return { ok: false, status: 400, error: 'Décision attendue pour une annonce : approuver ou refuser.' };
    }
    if (!supabaseAdmin || !id) return { ok: false, status: 400, error: 'Annonce attendue.' };

    const existing = await supabaseAdmin.from('requests').select('id, public_moderation_status').eq('id', id).maybeSingle();
    if (existing.error) return { ok: false, status: 500, error: 'Lecture du contenu impossible.' };
    if (!existing.data) return { ok: false, status: 404, error: 'Contenu introuvable.' };

    const before = existing.data.public_moderation_status == null ? null : existing.data.public_moderation_status;
    let changed = false;

    if (before === 'approved' && decision === 'rejected' && typeof supabaseAdmin.rpc === 'function') {
        // Retrait d'une annonce déjà visible : le déclencheur annule un simple UPDATE du service, seule la fonction
        // réservée (migration 101) le permet. Tant qu'elle n'existe pas sur la base, on retombe sur l'UPDATE, refusé en 409.
        const withdrawn = await supabaseAdmin.rpc('admin_withdraw_request', { p_request_id: id });
        if (!withdrawn.error) {
            if (withdrawn.data === 'not_found') return { ok: false, status: 404, error: 'Contenu introuvable.' };
            if (withdrawn.data !== 'rejected') {
                return { ok: false, status: 409, error: 'L’annonce a changé pendant la décision. Rechargez puis recommencez.' };
            }
            changed = true;
        } else if (!isMissingFunction(withdrawn.error)) {
            return { ok: false, status: 500, error: 'Retrait non enregistré.' };
        }
    }

    if (!changed && before !== decision) {
        let update = supabaseAdmin.from('requests').update({ public_moderation_status: decision }).eq('id', id);
        update = before === null ? update.is('public_moderation_status', null) : update.eq('public_moderation_status', before);
        const written = await update.select('id, public_moderation_status').maybeSingle();
        if (written.error) return { ok: false, status: 500, error: 'Décision non enregistrée.' };
        if (!written.data) {
            return { ok: false, status: 409, error: 'L’annonce a changé pendant la décision. Rechargez puis recommencez.' };
        }
        if (written.data.public_moderation_status !== decision) {
            return {
                ok: false,
                status: 409,
                error: decision === 'rejected'
                    ? 'Le retrait d’une annonce déjà visible n’est pas encore activé sur cette base (migration 101 en attente) : la base l’a refusé.'
                    : 'La base a refusé la publication de cette annonce.'
            };
        }
        changed = true;
    }

    const closed = await supabaseAdmin.from('moderation_jobs').update({
        status: 'done',
        reason_code: `admin_${decision === 'approved' ? 'approved' : 'rejected'}`,
        finished_at: now().toISOString()
    }).eq('subject_type', 'request').eq('subject_id', id).in('status', OPEN_JOB_STATUSES);
    if (closed && closed.error) {
        return {
            ok: false,
            status: 500,
            error: 'Décision enregistrée, mais la file de vérification n’a pas été mise à jour. Relancez la même décision.',
            changed
        };
    }

    return { ok: true, status: 200, changed, before, after: decision };
}

module.exports = { decideRequestModeration, OPEN_JOB_STATUSES };
