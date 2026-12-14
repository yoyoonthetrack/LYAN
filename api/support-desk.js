'use strict';

const DOSSIER_TYPES = Object.freeze(['request', 'quote', 'mission', 'milestone', 'payment', 'dispute']);
const STATUS_LABELS = Object.freeze({
    open: 'Nouveau',
    in_progress: 'En cours',
    waiting: 'En attente',
    resolved: 'Résolu',
    closed: 'Résolu'
});
const CANNED_REPLIES = Object.freeze([
    { id: 'ack', label: 'Accusé', text: 'Bonjour, l’équipe LYANN a bien reçu votre message.' },
    { id: 'detail', label: 'Précision', text: 'Pouvez-vous préciser ce qui bloque, et le dossier concerné ?' },
    { id: 'done', label: 'Traité', text: 'C’est traité de notre côté. Écrivez-nous si la situation n’est pas réglée.' }
]);
const PHOTO_MIMES = Object.freeze({
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/heic': 'heic',
    'image/heif': 'heif'
});
const DOC_MIMES = Object.freeze({ 'application/pdf': 'pdf' });
const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
const MAX_DOC_BYTES = 20 * 1024 * 1024;

function isUuid(value) {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value || '').trim());
}

function statusLabel(status) {
    return STATUS_LABELS[status] || 'Nouveau';
}

function countStatuses(tickets) {
    const counts = { open: 0, in_progress: 0, waiting: 0, resolved: 0 };
    (tickets || []).forEach((ticket) => {
        if (!ticket) return;
        if (ticket.status === 'resolved' || ticket.status === 'closed') counts.resolved += 1;
        else if (Object.prototype.hasOwnProperty.call(counts, ticket.status)) counts[ticket.status] += 1;
        else counts.open += 1;
    });
    return counts;
}

function pageRows(rows, query) {
    const start = Math.max(0, Number(query && query.offset) || 0);
    const size = Math.min(100, Math.max(1, Number(query && query.limit) || 40));
    const list = rows || [];
    return {
        rows: list.slice(start, start + size),
        total: list.length,
        offset: start,
        limit: size,
        next_offset: start + size < list.length ? start + size : null
    };
}

function dossierEvents(events) {
    return (events || []).filter((event) => event && event.action === 'dossier' && event.payload);
}

function ticketHasDossier(events, type, id) {
    return dossierEvents(events).some((event) => event.payload.entity_type === type && String(event.payload.entity_id) === String(id));
}

function chooseTicket(tickets, eventsByTicket, dossier) {
    const list = (tickets || []).slice().sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')));
    if (dossier && dossier.type && dossier.id) {
        return list.find((ticket) => ticketHasDossier(eventsByTicket && eventsByTicket[ticket.id], dossier.type, dossier.id)) || null;
    }
    const general = list.filter((ticket) => dossierEvents(eventsByTicket && eventsByTicket[ticket.id]).length === 0);
    return general[0] || null;
}

function nextThreadStatus(ticket, last, memberId, before) {
    return reopenStatus(ticket, Boolean(!before && memberId && last?.sender_id === memberId &&
        Date.parse(last.created_at) > Date.parse(ticket?.resolved_at || ticket?.updated_at)));
}

function pendingSupportIds(messages, supportId, known) {
    return messages.filter(m => m.is_read === false && m.sender_id && m.sender_id !== supportId &&
        !known.has(m.id)).map(m => m.id);
}

function reopenStatus(ticket, memberJustWrote) {
    if (!memberJustWrote || !ticket) return null;
    if (ticket.status === 'resolved' || ticket.status === 'closed') return 'waiting';
    return null;
}

function supportReplyRow(conversationId, supportId, content, attachment) {
    const row = {
        conversation_id: conversationId,
        sender_id: supportId,
        content: String(content || '').trim() || (attachment ? attachment.label : '')
    };
    if (attachment && attachment.path) {
        row.attachment_url = attachment.path;
        row.attachment_type = attachment.kind;
        row.attachment_name = attachment.name;
    }
    return row;
}

function dangerousPrefix(buffer) {
    if (!buffer || buffer.length < 2) return false;
    const head = buffer.slice(0, 8).toString('utf8').toLowerCase();
    if (head.startsWith('<') || head.startsWith('mz') || head.startsWith('pk')) return true;
    return false;
}

function validateSupportAttachment(file) {
    const name = String(file && file.name || 'fichier').slice(0, 180);
    const mime = String(file && file.mime || '').toLowerCase();
    const buffer = file && file.buffer;
    const size = buffer ? buffer.length : Number(file && file.size) || 0;
    const ext = (name.match(/\.([a-z0-9]+)$/i) || [, ''])[1].toLowerCase();
    if (['svg', 'html', 'htm', 'js', 'exe', 'zip', 'sh'].includes(ext)) {
        return { ok: false, error: 'Ce type de fichier n’est pas accepté.' };
    }
    if (dangerousPrefix(buffer)) return { ok: false, error: 'Ce fichier n’est pas accepté.' };
    if (buffer && !size) return { ok: false, error: 'Fichier vide.' };
    if (Object.hasOwn(PHOTO_MIMES, mime)) {
        if (buffer) {
            const prefix = buffer.subarray(0, 12).toString('hex');
            const valid = (mime === 'image/jpeg' && prefix.startsWith('ffd8ff')) ||
                (mime === 'image/png' && prefix.startsWith('89504e47')) ||
                (mime === 'image/webp' && prefix.startsWith('52494646') && prefix.endsWith('57454250')) ||
                (['image/heic','image/heif'].includes(mime) &&
                    /^ftyp(heic|heix|hevc|hevx|mif1|msf1)$/.test(buffer.subarray(4,12).toString('ascii')));
            if (!valid) return { ok: false, error: 'Format de photo incohérent.' };
        }
        if (size > MAX_PHOTO_BYTES) return { ok: false, error: 'Cette photo dépasse 10 Mo.' };
        return { ok: true, kind: 'photo', mime, ext: PHOTO_MIMES[mime], name, label: 'Photo' };
    }
    if (DOC_MIMES[mime] || ext === 'pdf') {
        if (mime && mime !== 'application/pdf') return { ok: false, error: 'Le justificatif doit être un PDF.' };
        if (buffer && buffer.slice(0, 4).toString('utf8') !== '%PDF') return { ok: false, error: 'Ce PDF n’est pas valide.' };
        if (size > MAX_DOC_BYTES) return { ok: false, error: 'Ce document dépasse 20 Mo.' };
        return { ok: true, kind: 'document', mime: 'application/pdf', ext: 'pdf', name, label: 'Document' };
    }
    return { ok: false, error: 'Choisissez une photo JPEG, PNG, WebP, HEIC ou un PDF.' };
}

function consolidationPlan(threads) {
    const list = (threads || []).filter((thread) => thread && thread.id);
    if (list.length < 2) return { keep_id: list[0] ? list[0].id : null, copies: [], delete: false };
    const stamped = list.map((thread) => {
        const messages = thread.messages || [];
        const latest = messages.reduce((max, message) => Math.max(max, Date.parse(message.created_at) || 0), 0);
        return { thread, latest };
    }).sort((a, b) => b.latest - a.latest);
    const keep = stamped[0].thread;
    const keepKeys = new Set((keep.messages || []).map((message) => [message.sender_id, message.created_at, message.content].join('|')));
    const copies = [];
    stamped.slice(1).forEach(({ thread }) => {
        (thread.messages || []).forEach((message) => {
            const key = [message.sender_id, message.created_at, message.content].join('|');
            if (keepKeys.has(key)) return;
            keepKeys.add(key);
            copies.push({
                into: keep.id,
                from: thread.id,
                sender_id: message.sender_id,
                content: message.content,
                created_at: message.created_at,
                message_id: message.id
            });
        });
    });
    return { keep_id: keep.id, copies, delete: false };
}

// Aucune signature déduite d'un statut ACCEPTED. Les anciennes versions
// sont les instantanés de quote_revisions, pas les jalons actuels.
function supportQuoteHistory(quote, memberId, references) {
    if (!memberId || ![quote.requester_id, quote.provider_id].includes(memberId) || !references.length) return null;
    const steps = list => (Array.isArray(list) ? list : []).filter(Boolean)
        .map(({title, description, amount, display_order}) => ({title, description, amount, display_order}))
        .sort((a,b) => a.display_order - b.display_order);
    const history = items => (items || []).map(({milestones, ...fields}) => ({...fields, milestones: steps(milestones)}));
    const {requester_id, provider_id, quote_revisions, quote_amendments, milestones, ...base} = quote;
    return {...base, references, milestones:steps(milestones),
        revisions:history(quote_revisions).sort((a,b) => a.version-b.version),
        amendments:history(quote_amendments).sort((a,b) => Date.parse(a.created_at)-Date.parse(b.created_at))};
}

module.exports = {
    supportQuoteHistory,
    DOSSIER_TYPES,
    STATUS_LABELS,
    CANNED_REPLIES,
    isUuid,
    statusLabel,
    countStatuses,
    pageRows,
    chooseTicket,
    ticketHasDossier,
    reopenStatus,
    nextThreadStatus,
    pendingSupportIds,
    supportReplyRow,
    validateSupportAttachment,
    consolidationPlan
};
