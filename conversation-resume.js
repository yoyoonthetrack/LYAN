(function (root, factory) {
    const api = factory();
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    root.LYANN_CONVERSATION_RESUME = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
    'use strict';

    const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

    function text(value) {
        return value == null ? '' : String(value);
    }

    function uuid(value) {
        const raw = text(value);
        return UUID.test(raw) ? raw : null;
    }

    function same(left, right) {
        return Boolean(left && right && text(left) === text(right));
    }

    function isSupport(contact, options) {
        if (options && options.support) return true;
        if (!contact) return false;
        if (contact.support === true) return true;
        return contact.name === 'Support LYANN' || contact.name === 'Aide LYANN';
    }

    function persistableContact(contact, ownerId, options) {
        const id = uuid(contact && contact.id);
        if (!id || id === text(contact.name)) return null;
        const support = isSupport(contact, options);
        const direct = !support && contact.direct === true && !uuid(contact.requestId);
        const requestId = support || direct ? null : uuid(contact.requestId);
        return {
            id: id,
            name: text(contact.name),
            avatar: text(contact.avatar),
            requestId: requestId,
            invitationId: requestId ? uuid(contact.invitationId) : null,
            conversationId: uuid(contact.conversationId),
            missionId: requestId ? uuid(contact.missionId) : null,
            direct: direct,
            support: support,
            ownerId: uuid(ownerId)
        };
    }

    function readableMessage(message) {
        const raw = text(message);
        if (/statut actuel:\s*ACCEPTED/i.test(raw) || /^(?:ce devis est déjà accepté|cette proposition est déjà acceptée)\.?$/i.test(raw.trim())) {
            return 'Cette proposition est déjà acceptée.';
        }
        return null;
    }

    function explicitEntry(search, hash) {
        const params = new URLSearchParams(text(search).replace(/^\?/, ''));
        const hashParams = new URLSearchParams(text(hash).replace(/^#\??/, ''));
        const keys = ['contact', 'contactId', 'chat', 'conversation', 'conversationId'];
        for (let i = 0; i < keys.length; i += 1) {
            if (uuid(params.get(keys[i])) || uuid(hashParams.get(keys[i]))) return true;
        }
        return false;
    }

    function resumePlan(input) {
        const source = input || {};
        if (source.event === 'SIGNED_OUT') return { action: 'clear' };
        if (source.event !== 'INITIAL_SESSION') return { action: 'skip', reason: 'event' };
        if (!uuid(source.sessionUserId)) return { action: 'skip', reason: 'session' };
        if (source.conversationOpen) return { action: 'skip', reason: 'open' };
        if (source.alreadyAttempted) return { action: 'skip', reason: 'once' };
        if (source.leftForNavigation) return { action: 'skip', reason: 'navigation' };
        const stored = source.stored;
        if (!stored || !uuid(stored.id) || text(stored.id) === text(stored.name)) {
            return { action: 'skip', reason: 'stored' };
        }
        if (stored.ownerId && !same(stored.ownerId, source.sessionUserId)) {
            return { action: 'clear', reason: 'account' };
        }
        // A stored thread is a pointer for the next voluntary open. A launch
        // restores the session only. A conversation opens from a deep link
        // that names it, or from a tap in Messages.
        if (source.explicitEntry !== true) return { action: 'skip', reason: 'launch' };
        return { action: 'verify', contact: stored };
    }

    function openPayload(stored, row, extra) {
        return Object.assign({
            contactId: stored.id,
            name: stored.name || (row && row.name) || '',
            avatar: stored.avatar || (row && row.avatar) || '',
            conversationId: (row && row.conversationId) || stored.conversationId || null,
            requestId: null,
            invitationId: null,
            missionId: null,
            resume: true,
            consult: true
        }, extra || {});
    }

    function verifiedMission(stored, match, dossiers) {
        const saved = uuid(stored.missionId);
        if (!saved) return { missionId: null };
        if (!match || match.missionChecked !== true) return { missionId: null };
        if (same(match.missionId, saved)) return { missionId: saved };
        const attachedElsewhere = dossiers.some((dossier) => dossier
            && !same(dossier.requestId, stored.requestId)
            && same(dossier.missionId, saved));
        if (uuid(match.missionId) || attachedElsewhere) {
            return { action: 'inbox', clear: true, reason: 'mission' };
        }
        return { missionId: null };
    }

    function accessPlan(stored, rows, supportUserId) {
        const visible = (Array.isArray(rows) ? rows : []).filter((row) => row && same(row.contactId, stored && stored.id));
        if (!stored || !uuid(stored.id) || !visible.length) return { action: 'inbox', clear: true };
        if (stored.conversationId && !visible.some((row) => same(row.conversationId, stored.conversationId))) {
            return { action: 'inbox', clear: true };
        }
        const row = stored.conversationId
            ? visible.find((item) => same(item.conversationId, stored.conversationId))
            : visible[0];
        const support = isSupport(stored) || same(stored.id, supportUserId);
        if (support || stored.direct === true || !uuid(stored.requestId)) {
            return { action: 'open', payload: openPayload(stored, row) };
        }
        const dossiers = visible.reduce((list, item) => list.concat(item.dossiers || []), []);
        const match = dossiers.find((dossier) => same(dossier.requestId, stored.requestId))
            || (visible.some((item) => same(item.requestId, stored.requestId))
                ? { requestId: stored.requestId, invitationId: null, missionId: null, missionChecked: false }
                : null);
        if (!match) return { action: 'inbox', clear: true };
        const savedInvitation = uuid(stored.invitationId);
        if (savedInvitation && !same(match.invitationId, savedInvitation)) {
            return { action: 'inbox', clear: true, reason: 'invitation' };
        }
        const mission = verifiedMission(stored, match, dossiers);
        if (mission.action === 'inbox') return mission;
        return {
            action: 'open',
            payload: openPayload(stored, row, {
                requestId: match.requestId,
                invitationId: savedInvitation || uuid(match.invitationId),
                missionId: mission.missionId
            })
        };
    }

    function shortcutPayload(stored) {
        if (!stored || !uuid(stored.id) || text(stored.id) === text(stored.name)) return null;
        const support = isSupport(stored);
        const requestId = support || stored.direct === true ? null : uuid(stored.requestId);
        return {
            contactId: text(stored.id),
            name: text(stored.name),
            avatar: text(stored.avatar),
            requestId: requestId,
            invitationId: requestId ? uuid(stored.invitationId) : null,
            conversationId: uuid(stored.conversationId),
            missionId: null,
            consult: true,
            resume: false
        };
    }

    function resumeTriggersPayment(payload) {
        const keys = Object.keys(payload || {}).join(' ');
        return /pay|refund|stripe|accept/i.test(keys);
    }

    function dossierAccessible(dossier, viewerId) {
        const requestId = uuid(dossier && dossier.requestId);
        if (!requestId) return false;
        const viewer = uuid(viewerId);
        const requester = uuid(dossier.requesterId);
        const provider = uuid(dossier.providerId);
        if (!viewer || (!requester && !provider)) return false;
        return viewer === requester || viewer === provider;
    }

    function dossierPayload(conversation, dossier) {
        const requestId = uuid(dossier.requestId);
        const invitationId = uuid(dossier.invitationId);
        const missionId = dossier.missionChecked === true ? uuid(dossier.missionId) : null;
        return {
            contactId: uuid(conversation.contactId),
            name: text(conversation.name),
            avatar: text(conversation.avatar),
            conversationId: uuid(conversation.conversationId),
            requestId: requestId,
            invitationId: invitationId,
            missionId: missionId,
            title: text(dossier.title),
            quoteStatus: text(dossier.quoteStatus),
            missionStatus: text(dossier.missionStatus),
            consult: true,
            resume: false
        };
    }

    function threadPayload(conversation) {
        return {
            contactId: uuid(conversation.contactId),
            name: text(conversation.name),
            avatar: text(conversation.avatar),
            conversationId: uuid(conversation.conversationId),
            requestId: null,
            invitationId: null,
            missionId: null,
            consult: false,
            resume: false
        };
    }

    function activityTime(dossier) {
        const parsed = Date.parse(dossier && dossier.activityAt || '');
        return Number.isFinite(parsed) ? parsed : 0;
    }

    function inboxOpenPlan(conversation, viewerId) {
        if (!conversation || !uuid(conversation.contactId) || text(conversation.contactId) === text(conversation.name)) {
            return { action: 'ignore' };
        }
        const thread = threadPayload(conversation);
        if (!uuid(viewerId) && (Array.isArray(conversation.dossiers) ? conversation.dossiers : []).some((dossier) => uuid(dossier && dossier.requestId))) {
            return { action: 'wait', reason: 'viewer' };
        }
        if (isSupport(conversation) || conversation.isSupport === true) {
            return { action: 'thread', payload: thread };
        }
        const accessible = [];
        const seen = new Set();
        (Array.isArray(conversation.dossiers) ? conversation.dossiers : []).forEach((dossier) => {
            if (!dossierAccessible(dossier, viewerId)) return;
            const key = uuid(dossier.requestId) + '|' + (uuid(dossier.invitationId) || '');
            if (seen.has(key)) return;
            seen.add(key);
            accessible.push(dossier);
        });
        function needsDecision(dossier) {
            const quote = text(dossier.quoteStatus).toUpperCase();
            const mission = text(dossier.missionStatus).toUpperCase();
            return quote === 'ACCEPTED' && ['AGREED', 'IN_PROGRESS', 'WORK_MARKED_COMPLETE'].indexOf(mission) !== -1;
        }
        accessible.sort((left, right) => {
            const rank = Number(needsDecision(right)) - Number(needsDecision(left));
            if (rank) return rank;
            return activityTime(right) - activityTime(left);
        });
        if (!accessible.length) return { action: 'thread', payload: thread };
        if (accessible.length === 1) {
            return { action: 'open', payload: dossierPayload(conversation, accessible[0]) };
        }
        return {
            action: 'choose',
            dossiers: accessible.map((dossier) => ({
                requestId: uuid(dossier.requestId),
                invitationId: uuid(dossier.invitationId),
                missionId: dossier.missionChecked === true ? uuid(dossier.missionId) : null,
                title: text(dossier.title).trim(),
                quoteStatus: text(dossier.quoteStatus).trim(),
                missionStatus: text(dossier.missionStatus).trim(),
                activityAt: text(dossier.activityAt).trim(),
                payload: dossierPayload(conversation, dossier)
            })),
            thread: thread
        };
    }

    return {
        persistableContact: persistableContact,
        readableMessage: readableMessage,
        explicitEntry: explicitEntry,
        resumePlan: resumePlan,
        accessPlan: accessPlan,
        shortcutPayload: shortcutPayload,
        resumeTriggersPayment: resumeTriggersPayment,
        inboxOpenPlan: inboxOpenPlan
    };
});
