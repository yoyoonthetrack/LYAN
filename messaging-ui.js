// LYANN canonical messaging controller.
// One shared messaging owner for Web and Capacitor.
(function () {
    'use strict';

    if (window.LYANN_MESSAGING && window.LYANN_MESSAGING.__canonical) return;

    const CHAT_SURFACE = 'messaging';
    const CHILD_SURFACES = [
        ['chat-actions', 'chatActionChoicesOverlay'],
        ['chat-direct-price', 'chatDirectPriceForm'],
        ['chat-milestone-quote', 'chatMilestoneDevisForm'],
        ['chat-checkout', 'chatCheckoutOverlay'],
        ['chat-tracking', 'chatTrackingOverlay'],
        ['chat-mission-picker', 'chatMissionPickerOverlay'],
        ['chat-proof', 'chatSubmitProofOverlay'],
        ['chat-date', 'chatProposeDateForm'],
        ['chat-review', 'chatLeaveReviewForm']
    ];

    function getLegacyHydrator() {
        return typeof window.__LYANN_CHAT_CORE_OPEN === 'function'
            ? window.__LYANN_CHAT_CORE_OPEN.bind(window)
            : null;
    }

    function modal() { return document.getElementById('chatModal'); }
    function layout() { return modal()?.querySelector('.chat-modal-layout') || null; }
    function mainArea() { return modal()?.querySelector('.chat-main-area') || null; }
    function surfaces() { return window.LYANN_SURFACES || null; }

    function withTimeout(promise, ms, label) {
        let timer;
        return Promise.race([
            promise,
            new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${label || 'operation'} timeout`)), ms); })
        ]).finally(() => clearTimeout(timer));
    }

    function ensureHydrationGuardStyle() {
        if (document.getElementById('lyannMessagingHydrationGuard')) return;
        const style = document.createElement('style');
        style.id = 'lyannMessagingHydrationGuard';
        style.textContent = '#chatModal.lyann-canonical-hydrating .chat-thread-pending{opacity:1}'
            + '#chatModal.lyann-canonical-hydrating .chat-input-area,#chatModal.lyann-canonical-hydrating #chatReplyBar,#chatModal.lyann-canonical-hydrating .chat-action-panel{pointer-events:none;opacity:.55;transition:opacity .15s}';
        document.head.appendChild(style);
    }

    function registerSurfaces() {
        const manager = surfaces();
        if (!manager) return false;

        manager.register(CHAT_SURFACE, {
            element: 'chatModal',
            mode: 'major',
            hideBottomNav: true,
            lockBody: true,
            onOpen() {
                document.body.classList.add('in-chat-active', 'lyann-messaging-open');
            },
            onClose() {
                document.body.classList.remove('in-chat-active', 'lyann-messaging-open', 'lyann-messaging-child-open', 'lyann-messaging-transition');
            }
        });

        CHILD_SURFACES.forEach(([name, id]) => {
            manager.register(name, {
                element: id,
                mode: 'child',
                hideBottomNav: true,
                lockBody: true,
                onOpen() { syncChildSurfaceState(); },
                onClose() { syncChildSurfaceState(); }
            });
        });
        return true;
    }

    function defaultAvatar() {
        return typeof window.getLyannDefaultAvatar === 'function' ? window.getLyannDefaultAvatar() : 'lyann-avatar-placeholder.svg';
    }

    async function resolveCurrentUserId() {
        const authState = window.LYANN_AUTH_STATE;
        if (authState) {
            try {
                await withTimeout(authState.ready(), 4000, 'auth state');
                const uid = authState.getSnapshot?.().userId;
                if (uid) return uid;
            } catch (error) {
                console.warn('[MESSAGING] auth-state resolution failed', error);
            }
        }

        if (window.CURRENT_USER_ID) return window.CURRENT_USER_ID;
        if (window.LYANN_CURRENT_USER?.id) return window.LYANN_CURRENT_USER.id;

        const session = window.LYANN_SESSION;
        if (session) {
            try {
                const user = await withTimeout(session.getUser(), 4000, 'session');
                if (user?.id) return user.id;
            } catch (error) {
                console.warn('[MESSAGING] session resolution failed', error);
            }
        }

        return null;
    }

    function dismissAccountChrome() {
        try {
            if (window.LYANN_SURFACES?.isOpen?.('account')) {
                window.LYANN_SURFACES.close('account', { reason: 'messaging' });
            }
        } catch (_) { /* ignore */ }
        try {
            if (typeof window.closeUserAccountModal === 'function') window.closeUserAccountModal();
        } catch (_) { /* ignore */ }
        const account = document.getElementById('userAccountModal');
        if (account) {
            account.classList.remove('active', 'lyann-surface-active');
            account.style.setProperty('display', 'none', 'important');
            account.setAttribute('aria-hidden', 'true');
        }
        const hamburger = document.getElementById('mobileHamburgerDrawerOverlay');
        if (hamburger?.classList.contains('active')) {
            hamburger.classList.remove('active');
            hamburger.setAttribute('aria-hidden', 'true');
        }
    }

    function setShellVisible(visible, epoch) {
        if (epoch != null && epoch !== window.__lyannNavEpoch) return false;
        const manager = surfaces();
        const el = modal();
        if (visible) {
            document.documentElement.classList.add('lyann-destination-messages');
            ['discover', 'explorer'].forEach((id) => {
                const node = document.getElementById(id);
                if (!node) return;
                node.setAttribute('inert', '');
                node.setAttribute('aria-hidden', 'true');
            });
            document.body.classList.add('in-chat-active', 'lyann-messaging-open');
            document.body.style.overflow = 'hidden';
            // Mon Compte / menu must never frame the inbox (card-over-account bug).
            dismissAccountChrome();
            if (el) {
                el.classList.add('active', 'lyann-surface-active');
                el.style.setProperty('display', 'flex', 'important');
                el.setAttribute('aria-hidden', 'false');
            }
            if (manager) {
                if (!manager.getElement(CHAT_SURFACE)) registerSurfaces();
                manager.open(CHAT_SURFACE);
            }
            // Surfaces.open closes other majors, but re-assert account is gone after.
            dismissAccountChrome();
        } else {
            if (el) {
                el.classList.remove('active', 'lyann-surface-active');
                el.style.setProperty('display', 'none', 'important');
                el.setAttribute('aria-hidden', 'true');
            }
            if (manager) manager.close(CHAT_SURFACE);
            document.documentElement.classList.remove('lyann-destination-messages');
            if (!document.documentElement.classList.contains('lyann-destination-profile')) {
                ['discover', 'explorer'].forEach((id) => {
                    const node = document.getElementById(id);
                    if (!node) return;
                    node.removeAttribute('inert');
                    node.removeAttribute('aria-hidden');
                });
            }
            try {
                const params = new URLSearchParams(window.location.search);
                if (params.get('action') === 'messages' || params.get('action') === 'openchat') {
                    ['action', 'contact', 'name', 'chat', 'member'].forEach((key) => params.delete(key));
                    const next = window.location.pathname + (params.toString() ? `?${params}` : '') + (window.location.hash || '');
                    history.replaceState(null, '', next);
                }
            } catch (_) { /* keep the current address */ }
            document.body.classList.remove('in-chat-active', 'lyann-messaging-open', 'lyann-messaging-child-open', 'lyann-messaging-transition');
            document.body.style.removeProperty('overflow');
            if (window.LYANN_ROUTER && typeof window.LYANN_ROUTER.restorePageTab === 'function') {
                window.LYANN_ROUTER.restorePageTab();
            }
        }
        return true;
    }

    function childSurfaceNameForElement(el) {
        const found = CHILD_SURFACES.find(([, id]) => id === el?.id);
        return found?.[0] || null;
    }

    function hideAllChildSurfaces() {
        const manager = surfaces();
        CHILD_SURFACES.forEach(([name, id]) => {
            if (manager) manager.close(name);
            const el = document.getElementById(id);
            if (!el) return;
            el.classList.remove('is-open', 'active', 'lyann-surface-active');
            el.style.setProperty('display', 'none', 'important');
            el.setAttribute('aria-hidden', 'true');
        });
        syncChildSurfaceState();
    }

    function openChildSurface(id) {
        const el = document.getElementById(id);
        if (!el) return false;
        const name = childSurfaceNameForElement(el);
        const manager = surfaces();
        if (manager && name) manager.open(name);
        el.classList.add('is-open');
        el.style.setProperty('display', 'flex');
        syncChildSurfaceState();
        return true;
    }

    function syncChildSurfaceState() {
        const manager = surfaces();
        const openName = CHILD_SURFACES.find(([name, id]) => manager?.isOpen(name) || isElementVisible(document.getElementById(id)))?.[0] || '';
        const active = !!openName;
        const main = mainArea();
        if (main) {
            main.classList.toggle('lyann-child-surface-open', active);
            main.dataset.lyannChildSurface = openName;
        }
        document.body.classList.toggle('lyann-messaging-child-open', active);
    }

    function isElementVisible(el) {
        if (!el) return false;
        return getComputedStyle(el).display !== 'none';
    }

    function setListEmptyState(listContainer) {
        if (!listContainer) return;
        listContainer.innerHTML = `
            <div class="chat-empty-state" style="padding:48px 20px;text-align:center;">
                <i class="ph ph-chat-circle-dots" style="font-size:2.4rem;color:#cbd5e1;"></i>
                <h4 style="font-weight:800;margin:12px 0 6px;">Aucune conversation pour le moment.</h4>
                <p style="color:#64748b;margin:0;">Vos échanges autour d’un besoin apparaîtront ici.</p>
            </div>`;
    }

    function lastActiveFallback() {
        try {
            const parsed = JSON.parse(localStorage.getItem('lyann_last_active_contact') || 'null');
            return parsed?.id ? parsed : null;
        } catch (_) { return null; }
    }

    function formatInboxTime(value) {
        if (!value) return '';
        const date = new Date(value);
        if (Number.isNaN(date.getTime())) return '';
        const now = new Date();
        if (date.toDateString() === now.toDateString()) return date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
        return date.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
    }

    function escapeInboxSelector(value) {
        return typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(String(value)) : String(value).replace(/"/g, '');
    }

    function inboxQuoteLabel(status) {
        if (status === 'COMPLETED') return 'Terminé';
        if (status === 'CANCELLED') return 'Annulée';
        if (status === 'SENT' || status === 'VIEWED' || status === 'REVISED') return 'En attente';
        if (status === 'ACCEPTED') return 'Accepté';
        if (status === 'REJECTED' || status === 'DECLINED') return 'Refusé';
        return '';
    }

    function inboxMissionLabel(status) {
        const code = String(status || '').toUpperCase();
        if (code === 'AGREED') return 'Convenue';
        if (code === 'IN_PROGRESS') return 'En cours';
        if (code === 'WORK_MARKED_COMPLETE') return 'Prestation terminée';
        if (code === 'COMPLETED') return 'Terminée';
        if (code === 'CANCELLED' || code === 'CANCELED') return 'Annulée';
        return '';
    }

    function inboxChoiceHeading(dossier) {
        const title = String(dossier && dossier.title || '').trim();
        if (title) return title;
        const time = Date.parse(dossier && dossier.activityAt || '');
        if (!Number.isFinite(time)) return '';
        return new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(time));
    }

    function paintInboxNewMark(row, on) {
        if (!row) return;
        let mark = row.querySelector('.lyann-inbox-new');
        if (!on) {
            if (mark) mark.remove();
            row.classList.remove('is-live-new');
            return;
        }
        if (!mark) {
            mark = document.createElement('span');
            mark.className = 'lyann-inbox-new';
            mark.textContent = 'Nouveau';
            const nameRow = row.querySelector('.chat-contact-name-row');
            const time = row.querySelector('.chat-contact-time');
            if (nameRow && time) nameRow.insertBefore(mark, time);
            else if (nameRow) nameRow.appendChild(mark);
            else row.appendChild(mark);
        }
        row.classList.add('is-live-new');
    }

    function findInboxRow(list, detail) {
        if (!list || !detail) return null;
        if (detail.contactId) {
            const byContact = list.querySelector('[data-chat-member-id="' + escapeInboxSelector(detail.contactId) + '"]');
            if (byContact) return byContact;
        }
        if (detail.conversationId) {
            return list.querySelector('[data-conversation-id="' + escapeInboxSelector(detail.conversationId) + '"]');
        }
        return null;
    }

    function createConversationRow(conversation) {
        const row = document.createElement('div');
        row.className = 'chat-contact-item';
        row.dataset.chatMemberId = conversation.contactId || conversation.id || '';
        row.setAttribute('data-chat-member-id', row.dataset.chatMemberId);
        if (conversation.conversationId) row.dataset.conversationId = conversation.conversationId;
        if (conversation.pinned) row.dataset.pinned = '1';
        row.dataset.unread = conversation.unread ? '1' : '0';
        row.dataset.annonce = conversation.hasAnnonce ? '1' : '0';
        row.dataset.devis = conversation.hasDevis ? '1' : '0';
        row.dataset.favorite = window.isContactFavorite?.(conversation.contactId || conversation.id) ? '1' : '0';
        if (conversation.unread) row.classList.add('is-unread');
        const activeId = window.LYANN_ACTIVE_CHAT_CONTACT?.id;
        if (activeId && String(activeId) === String(row.dataset.chatMemberId)) row.classList.add('active');
        row.style.cssText = '';
        const avatarWrap = document.createElement('div');
        avatarWrap.className = 'chat-contact-avatar-wrap';
        if (conversation.isSupport) {
            avatarWrap.classList.add('is-support');
            const mark = document.createElement('img');
            mark.className = 'chat-contact-avatar lyann-support-mark';
            mark.alt = '';
            mark.src = 'logo-app-256.png';
            avatarWrap.appendChild(mark);
        } else {
            const img = document.createElement('img');
            img.className = 'chat-contact-avatar';
            img.alt = conversation.name || 'Contact';
            img.src = conversation.avatar || defaultAvatar();
            avatarWrap.appendChild(img);
        }

        const info = document.createElement('div');
        info.className = 'chat-contact-info';
        const nameRow = document.createElement('div');
        nameRow.className = 'chat-contact-name-row';
        const name = document.createElement('div');
        name.className = 'chat-contact-name';
        name.textContent = conversation.name || 'Membre LYANN';
        nameRow.appendChild(name);
        if (conversation.isSupport) {
            const support = document.createElement('span');
            support.className = 'lyann-inbox-role';
            support.textContent = 'Support officiel';
            nameRow.appendChild(support);
        } else {
            if (conversation.isProVerified) {
                const pro = document.createElement('span');
                pro.className = 'lyann-inbox-role';
                pro.textContent = 'Pro';
                nameRow.appendChild(pro);
            }
            if (conversation.isVerified) {
                const verified = document.createElement('span');
                verified.className = 'lyann-inbox-role is-verified';
                verified.textContent = 'Vérifié';
                nameRow.appendChild(verified);
            }
        }
        const time = document.createElement('span');
        time.className = 'chat-contact-time';
        time.textContent = formatInboxTime(conversation.lastMessageAt);
        nameRow.appendChild(time);
        info.appendChild(nameRow);
        if (conversation.preview) {
            const preview = document.createElement('div');
            preview.className = 'chat-contact-preview';
            preview.textContent = conversation.preview;
            info.appendChild(preview);
        }
        if (conversation.threadHint) {
            const hint = document.createElement('div');
            hint.className = 'lyann-inbox-thread-hint';
            hint.textContent = conversation.threadHint;
            info.appendChild(hint);
        }
        const quoteLabel = inboxQuoteLabel(conversation.quoteStatus);
        if (conversation.annonceTitle || quoteLabel || conversation.pendingAction) {
            const context = document.createElement('div');
            context.className = 'lyann-inbox-context';
            if (conversation.annonceTitle) {
                const annonce = document.createElement('span');
                annonce.textContent = conversation.annonceTitle;
                context.appendChild(annonce);
            }
            if (quoteLabel) {
                const quote = document.createElement('span');
                quote.textContent = 'Devis · ' + quoteLabel;
                context.appendChild(quote);
            }
            if (conversation.pendingAction) {
                const pending = document.createElement('span');
                pending.className = 'lyann-inbox-pending';
                pending.textContent = 'Action en attente';
                context.appendChild(pending);
            }
            info.appendChild(context);
        }
        const dossierTitles = (conversation.dossiers || []).map((dossier) => dossier && dossier.title).filter(Boolean).join(' ');
        row.dataset.context = [conversation.annonceTitle || '', quoteLabel || '', dossierTitles].join(' ').toLowerCase();
        row.dataset.search = [conversation.searchText || '', conversation.name || '', conversation.preview || '', dossierTitles].join(' ').toLowerCase();
        const dot = document.createElement('span');
        dot.className = 'chat-unread-dot lyann-inbox-unread';
        dot.setAttribute('aria-hidden', 'true');
        const unreadCount = Number(conversation.unreadCount) || (conversation.unread ? 1 : 0);
        dot.hidden = unreadCount < 1;
        if (unreadCount) dot.textContent = String(unreadCount);
        const dossierCount = (conversation.dossiers || []).filter((dossier) => dossier && dossier.requestId).length;
        row.dataset.dossiers = dossierCount >= 1 ? '1' : '0';
        const open = document.createElement('button');
        open.type = 'button';
        open.className = 'chat-contact-open';
        open.setAttribute('aria-label', 'Ouvrir la conversation avec ' + (conversation.name || 'ce membre'));
        open.append(avatarWrap, info, dot);
        open.addEventListener('click', () => openInboxRow(row, conversation, 'thread'));
        row.appendChild(open);
        if (dossierCount >= 1) {
            const dossiers = document.createElement('button');
            dossiers.type = 'button';
            dossiers.className = 'lyann-inbox-dossiers';
            const icon = document.createElement('i');
            icon.className = 'ph ph-briefcase';
            icon.setAttribute('aria-hidden', 'true');
            const label = document.createElement('span');
            label.textContent = dossierCount > 1 ? (dossierCount + ' dossiers') : '1 dossier';
            const caret = document.createElement('i');
            caret.className = 'ph ph-caret-right';
            caret.setAttribute('aria-hidden', 'true');
            dossiers.append(icon, label, caret);
            dossiers.setAttribute('aria-label', 'Ouvrir les dossiers avec ' + (conversation.name || 'ce membre') + ', ' + dossierCount);
            dossiers.setAttribute('aria-expanded', 'false');
            const openDossiers = (event) => {
                event.preventDefault();
                event.stopPropagation();
                openInboxRow(row, conversation, 'dossiers');
            };
            dossiers.addEventListener('click', openDossiers);
            row.appendChild(dossiers);
        }
        if (conversation.unread) paintInboxNewMark(row, true);
        return row;
    }

    function inboxViewerId() {
        return window.CURRENT_USER_ID
            || (window.LYANN_AUTH_STATE && window.LYANN_AUTH_STATE.getSnapshot && window.LYANN_AUTH_STATE.getSnapshot().userId)
            || null;
    }

    function persistedDossierPayload(plan) {
        if (!plan || plan.action !== 'choose' || !Array.isArray(plan.dossiers)) return null;
        let stored = null;
        try { stored = JSON.parse(localStorage.getItem('lyann_last_active_contact') || 'null'); } catch (_) { stored = null; }
        if (!stored || !stored.id || !stored.requestId) return null;
        const match = plan.dossiers.find((dossier) => dossier && dossier.payload
            && String(dossier.payload.contactId || '') === String(stored.id)
            && String(dossier.payload.requestId || '') === String(stored.requestId));
        return match ? match.payload : null;
    }

    function inboxThreadPayload(conversation) {
        return {
            contactId: conversation.contactId || conversation.id,
            name: conversation.name,
            avatar: conversation.avatar,
            conversationId: conversation.conversationId || null,
            requestId: null,
            invitationId: null,
            missionId: null
        };
    }

    function setInboxDossierExpanded(row, open) {
        const button = row && row.querySelector('.lyann-inbox-dossiers');
        if (button) button.setAttribute('aria-expanded', open ? 'true' : 'false');
    }

    function openInboxRow(row, conversation, mode) {
        const api = window.LYANN_CONVERSATION_RESUME;
        const plan = api && typeof api.inboxOpenPlan === 'function'
            ? api.inboxOpenPlan(conversation, inboxViewerId())
            : { action: 'thread', payload: inboxThreadPayload(conversation) };
        if (plan.action === 'wait') return;
        if (mode === 'dossiers') {
            if (plan.action === 'choose') {
                const resumed = persistedDossierPayload(plan);
                if (resumed) {
                    openConversation(resumed);
                    return;
                }
                toggleInboxChoices(row, conversation, plan);
                return;
            }
            if (plan.action === 'open') openConversation(plan.payload || {});
            return;
        }
        if (plan.action === 'choose') {
            openConversation(plan.thread || inboxThreadPayload(conversation));
            return;
        }
        if (plan.action === 'open') {
            openConversation(inboxThreadPayload(conversation));
            return;
        }
        if (plan.action === 'thread') openConversation(plan.payload || {});
    }

    function toggleInboxChoices(row, conversation, plan) {
        const existing = row.nextElementSibling;
        if (existing && existing.classList.contains('lyann-inbox-choices')) {
            existing.remove();
            setInboxDossierExpanded(row, false);
            return;
        }
        if (row.parentElement) {
            row.parentElement.querySelectorAll('.lyann-inbox-choices').forEach((node) => node.remove());
            row.parentElement.querySelectorAll('.lyann-inbox-dossiers[aria-expanded="true"]').forEach((button) => {
                if (!row.contains(button)) button.setAttribute('aria-expanded', 'false');
            });
        }
        const box = document.createElement('div');
        box.className = 'lyann-inbox-choices';
        box.setAttribute('role', 'group');
        box.setAttribute('aria-label', 'Demandes avec ' + (conversation.name || 'ce membre'));
        (plan.dossiers || []).forEach((dossier) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'lyann-inbox-choice';
            const heading = inboxChoiceHeading(dossier);
            if (heading) {
                const title = document.createElement('span');
                title.className = 'lyann-inbox-choice-title';
                title.textContent = heading;
                button.appendChild(title);
            }
            const details = [];
            const quote = inboxQuoteLabel(dossier.quoteStatus);
            if (quote) details.push('Devis · ' + quote);
            const mission = inboxMissionLabel(dossier.missionStatus);
            if (mission) details.push('Mission · ' + mission);
            if (details.length) {
                const meta = document.createElement('span');
                meta.className = 'lyann-inbox-choice-meta';
                meta.textContent = details.join(' · ');
                button.appendChild(meta);
            }
            if (!heading && !details.length) button.textContent = 'Sans titre';
            button.addEventListener('click', (event) => {
                event.stopPropagation();
                box.remove();
                setInboxDossierExpanded(row, false);
                openConversation(dossier.payload || {});
            });
            box.appendChild(button);
        });
        const plain = document.createElement('button');
        plain.type = 'button';
        plain.className = 'lyann-inbox-choice is-plain';
        plain.textContent = 'Fil sans dossier';
        plain.addEventListener('click', (event) => {
            event.stopPropagation();
            box.remove();
            setInboxDossierExpanded(row, false);
            openConversation(plan.thread || {});
        });
        box.appendChild(plain);
        row.insertAdjacentElement('afterend', box);
        setInboxDossierExpanded(row, true);
    }

    function bumpInboxRow(row) {
        const list = row.parentElement;
        if (!list) return;
        const pinned = [...list.querySelectorAll('.chat-contact-item[data-pinned="1"]')].filter((item) => item !== row);
        if (row.dataset.pinned === '1') {
            list.insertBefore(row, list.firstChild);
            return;
        }
        const anchor = pinned[pinned.length - 1];
        if (anchor) anchor.after(row);
        else list.insertBefore(row, list.firstChild);
    }

    let inboxConversations = [];
    function markDistinctThreads(rows) {
        const counts = new Map();
        (rows || []).forEach((row) => {
            if (!row || !row.contactId || row.isSupport) return;
            counts.set(String(row.contactId), (counts.get(String(row.contactId)) || 0) + 1);
        });
        (rows || []).forEach((row) => {
            if (!row) return;
            if ((counts.get(String(row.contactId)) || 0) < 2) {
                delete row.threadHint;
                return;
            }
            const title = (row.dossiers || []).map((dossier) => dossier && String(dossier.title || '').trim()).filter(Boolean)[0];
            const time = Date.parse(row.lastMessageAt || '');
            const when = Number.isFinite(time)
                ? new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short' }).format(new Date(time))
                : '';
            row.threadHint = title || (when ? ('Conversation du ' + when) : 'Autre conversation');
        });
    }

    function renderConversationRows(listContainer, conversations) {
        inboxConversations = Array.isArray(conversations) ? conversations.slice() : [];
        markDistinctThreads(inboxConversations);
        listContainer.innerHTML = '';
        inboxConversations.forEach((conversation) => listContainer.appendChild(createConversationRow(conversation)));
        applyInboxView();
    }

    function withSupportRow(rows) {
        const list = Array.isArray(rows) ? rows.slice() : [];
        const supportId = window.LYANN_SUPPORT_USER_ID;
        if (supportId && !list.some((row) => row.contactId === supportId)) {
            list.unshift({
                contactId: supportId,
                name: 'Support LYANN',
                preview: 'Écrivez-nous ici pour toute question ou aide sur l’application.',
                pinned: true,
                isSupport: true
            });
        }
        return list;
    }

    function latestConversation(rows) {
        return [...(rows || [])]
            .filter((row) => row && row.contactId)
            .sort((a, b) => new Date(b.lastMessageAt || 0) - new Date(a.lastMessageAt || 0))[0] || null;
    }

    let conversationListLoading = false;
    let inboxRenderGeneration = 0;
    async function renderConversationList() {
        if (conversationListLoading) return;
        conversationListLoading = true;
        try {
        const startedAt = performance.now();
        const listContainer = document.getElementById('chatContactsList');
        const repo = window.LYANN_MESSAGING_REPOSITORY;
        const sessionAt = performance.now();
        const userId = await resolveCurrentUserId();
        const sessionMs = Math.round(performance.now() - sessionAt);
        if (!listContainer) return;

        const keepVisible = listContainer.querySelector('.chat-contact-item');
        const warmed = userId && repo?.peekConversations?.(userId);
        if (Array.isArray(warmed) && warmed.length) {
            renderConversationRows(listContainer, withSupportRow(warmed));
        } else if (!keepVisible) {
            listContainer.innerHTML = '<div style="padding:28px;text-align:center;color:#64748b;">Chargement des conversations…</div>';
        }
        if (!userId) {
            setListEmptyState(listContainer);
            return;
        }
        if (!repo || typeof repo.listConversations !== 'function') {
            listContainer.innerHTML = '<div class="chat-empty-state" style="padding:48px 20px;text-align:center;"><strong>Impossible de charger les conversations.</strong><p>Vérifiez votre connexion, puis réessayez.</p><button type="button" class="btn btn-outline" id="chatRetryConversations" style="margin-top:16px;min-height:44px;">Réessayer</button></div>';
            listContainer.querySelector('#chatRetryConversations')?.addEventListener('click', () => renderConversationList());
            return;
        }

        const generation = ++inboxRenderGeneration;
        let paintedThisGeneration = false;
        const queryAt = performance.now();
        const pending = repo.listConversations(userId, { fresh: true });
        const publishTrace = (extra) => {
            const trace = Object.assign({
                sessionMs,
                rows: 0,
                totalMs: Math.round(performance.now() - startedAt)
            }, extra);
            window.__lyannInboxTrace = trace;
            console.info('[INBOX_TRACE]', JSON.stringify(trace));
            let node = document.getElementById('lyannInboxTrace');
            if (!node) {
                node = document.createElement('p');
                node.id = 'lyannInboxTrace';
                node.setAttribute('aria-hidden', 'true');
                node.style.cssText = 'position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0);';
                document.body.appendChild(node);
            }
            node.textContent = 'inbox session=' + trace.sessionMs + ' query=' + (trace.queryMs ?? '-') + ' paint=' + (trace.paintMs ?? '-') + ' rows=' + trace.rows + ' total=' + trace.totalMs + (trace.dropped ? ' dropped' : '') + (trace.failed ? ' failed' : '');
        };
        const paintInbox = (conversations) => {
            if (generation !== inboxRenderGeneration) return false;
            if (paintedThisGeneration) return true;
            const box = document.getElementById('chatContactsList');
            if (!box || !Array.isArray(conversations)) return false;
            paintedThisGeneration = true;
            const paintAt = performance.now();
            if (conversations.length) renderConversationRows(box, withSupportRow(conversations));
            else setListEmptyState(box);
            if (typeof window.bindInboxChatFanouts === 'function') {
                window.bindInboxChatFanouts((conversations || []).map((row) => row && row.conversationId).filter(Boolean));
            }
            publishTrace({
                queryMs: Math.round(paintAt - queryAt),
                paintMs: Math.round(performance.now() - paintAt),
                rows: conversations.length
            });
            return true;
        };
        pending.then((conversations) => {
            const painted = paintInbox(conversations);
            if (!painted) publishTrace({ queryMs: Math.round(performance.now() - queryAt), dropped: true, rows: Array.isArray(conversations) ? conversations.length : 0 });
        }).catch((error) => {
            publishTrace({ queryMs: Math.round(performance.now() - queryAt), failed: true, error: String(error && error.message || error).slice(0, 80) });
        });
        try {
            paintInbox(await withTimeout(pending, 15000, 'conversation list'));
        } catch (error) {
            console.warn('[MESSAGING] canonical conversation list failed', error);
            // Navigation memory is only a degraded-network fallback, never a second data source.
            const recent = lastActiveFallback();
            if (recent) {
                renderConversationRows(listContainer, [{
                    contactId: recent.id,
                    name: recent.name || 'Membre LYANN',
                    avatar: recent.avatar || defaultAvatar(),
                    preview: 'Conversation récente',
                    requestId: recent.requestId || null
                }]);
            } else {
                const detail = String((error && (error.message || error)) || 'erreur inconnue').replace(/[<>"']/g, '').slice(0, 180);
                const hint = /timeout/i.test(detail) ? 'Le chargement a pris trop de temps.' : 'Vérifiez votre connexion, puis réessayez.';
                listContainer.innerHTML = '<div class="chat-empty-state" style="padding:48px 20px;text-align:center;"><strong>Impossible de charger les conversations.</strong><p>' + hint + '</p><button type="button" class="btn btn-outline" id="chatRetryConversations" style="margin-top:16px;min-height:44px;" aria-label="Réessayer : ' + detail + '">Réessayer</button></div>';
                listContainer.querySelector('#chatRetryConversations')?.addEventListener('click', () => renderConversationList());
            }
        }
        } finally {
            conversationListLoading = false;
        }
    }

    function syncInboxNavOffset() {
        const nav = document.querySelector('.navbar');
        if (!nav) return;
        const bottom = Math.ceil(nav.getBoundingClientRect().bottom);
        if (bottom > 0) document.documentElement.style.setProperty('--lyann-inbox-nav-offset', bottom + 'px');
    }

    let inboxScrollTop = 0;
    let threadHistoryPushed = false;
    let threadBackLock = 0;
    // Set when the thread was opened from a listing rather than from the inbox.
    let threadOrigin = null;

    function captureInboxScroll() {
        const list = document.getElementById('chatContactsList');
        if (list) inboxScrollTop = list.scrollTop;
    }

    function resetInboxScroll() {
        inboxScrollTop = 0;
        const list = document.getElementById('chatContactsList');
        if (list) list.scrollTop = 0;
    }

    function noteThreadHistory(contactId) {
        const state = { lyannMessaging: 'thread', contactId: String(contactId || '') };
        if (threadHistoryPushed) {
            history.replaceState(state, '');
            return;
        }
        history.pushState(state, '');
        threadHistoryPushed = true;
    }

    async function openList(options = {}) {
        const epoch = window.__lyannNavEpoch;
        document.documentElement.classList.add('lyann-destination-messages');
        if (!await window.LYANN_ROUTER.requireAuthForInteraction('messages')) {
            if (epoch === window.__lyannNavEpoch) {
                document.documentElement.classList.remove('lyann-destination-messages');
            }
            return false;
        }
        if (epoch !== window.__lyannNavEpoch) return false;
        window.__lyannOpenToken = (window.__lyannOpenToken || 0) + 1;
        document.body.classList.remove('lyann-messaging-transition');
        registerSurfaces();
        if (!setShellVisible(true, epoch)) return false;
        document.body.classList.remove('in-chat-active', 'chat-conversation-open');
        document.body.classList.add('chat-list-open');
        syncInboxNavOffset();
        requestAnimationFrame(syncInboxNavOffset);
        document.querySelectorAll('.mobile-bottom-nav .nav-tab').forEach((tab) => {
            const selected = tab.id === 'tab-messages';
            tab.classList.toggle('active', selected);
            tab.setAttribute('aria-selected', selected ? 'true' : 'false');
            if (selected) tab.setAttribute('aria-current', 'page');
            else tab.removeAttribute('aria-current');
        });
        hideAllChildSurfaces();
        const l = layout();
        if (l) {
            l.classList.remove('mobile-conversation-active', 'has-active-conversation');
        }
        document.querySelectorAll('#chatModal .chat-contacts-sidebar').forEach((node) => node.style.removeProperty('display'));
        document.querySelectorAll('#chatInputForm button[type="submit"]').forEach((button) => {
            if (!button.getAttribute('aria-label')) button.setAttribute('aria-label', 'Envoyer le message');
        });
        const list = document.getElementById('chatContactsList');
        if (options.scrollTop) inboxScrollTop = 0;
        const keepRows = !options.scrollTop && options.restore && list && list.querySelector('.chat-contact-item');
        if (!keepRows) await renderConversationList();
        if (epoch !== window.__lyannNavEpoch) return false;
        if (options.scrollTop && list) list.scrollTop = 0;
        else if (keepRows) {
            applyInboxView();
            list.scrollTop = inboxScrollTop;
        }
        try {
            const params = new URLSearchParams(window.location.search);
            if (!params.get('contact') && params.get('action') !== 'messages') {
                params.set('action', 'messages');
                const next = window.location.pathname + `?${params}` + (window.location.hash || '');
                history.replaceState({ lyannDestination: 'messages' }, '', next);
            }
        } catch (_) { /* the inbox is already the visible destination */ }
    }

    async function openInbox() {
        if (!await window.LYANN_ROUTER.requireAuthForInteraction('messages')) return false;
        document.body.classList.remove('lyann-messaging-transition');
        registerSurfaces();
        if (!setShellVisible(true)) {
            window.location.href = 'discover.html?action=messages';
            return false;
        }
        hideAllChildSurfaces();
        const userId = await resolveCurrentUserId();
        const repo = window.LYANN_MESSAGING_REPOSITORY;
        let rows = userId && repo?.peekConversations?.(userId);
        const listContainer = document.getElementById('chatContactsList');
        if (Array.isArray(rows) && rows.length && listContainer) {
            renderConversationRows(listContainer, withSupportRow(rows));
        }
        const refreshList = () => {
            if (!userId || typeof repo?.listConversations !== 'function') return Promise.resolve(rows || []);
            return repo.listConversations(userId, { fresh: true }).then((fresh) => {
                const box = document.getElementById('chatContactsList');
                if (box) {
                    if (fresh.length) renderConversationRows(box, withSupportRow(fresh));
                    else setListEmptyState(box);
                }
                return fresh;
            });
        };
        if (!Array.isArray(rows) || !rows.length) {
            try {
                rows = repo?.warmInbox ? await repo.warmInbox(userId) : await refreshList();
                if (listContainer && Array.isArray(rows)) {
                    if (rows.length) renderConversationRows(listContainer, withSupportRow(rows));
                    else setListEmptyState(listContainer);
                }
            } catch (_) {
                rows = [];
            }
        } else {
            refreshList().catch(() => {});
        }
        const last = latestConversation(rows);
        if (!last) return true;
        const l = layout();
        if (l) l.classList.add('mobile-conversation-active', 'has-active-conversation');
        return openConversation({ contactId: last.contactId, name: last.name, avatar: last.avatar });
    }

    function resolveRequestId(options = {}) {
        const contactId = options.contactId || options.id || options.memberId;
        if (contactId && window.LYANN_SUPPORT_USER_ID && String(contactId) === String(window.LYANN_SUPPORT_USER_ID)) {
            return null;
        }
        if (options.name === 'Support LYANN' || options.name === 'Aide LYANN') return null;
        return options.requestId
            || options.initialNeed?.requestId
            || null;
    }

    async function openConversation(options = {}) {
        const epoch = window.__lyannNavEpoch;
        if (!await window.LYANN_ROUTER.requireAuthForInteraction(options.requestId ? 'requestHelp' : 'messages', options)) return false;
        if (epoch !== window.__lyannNavEpoch) return false;
        console.log('[MESSAGING openConversation] called with:', JSON.stringify({
            contactId: options.contactId, id: options.id, name: options.name,
            requestId: options.requestId, memberId: options.memberId,
            initialNeed: options.initialNeed
        }));

        // Resolve contactId from available options. All callers (router extractPayload,
        // conversation row click, openChatWithUser compat) already supply the correct
        // user UUID. Request UUID → user UUID resolution is handled downstream by
        // __LYANN_CHAT_CORE_OPEN so we must NOT duplicate it here.
        const contactId = options.contactId || options.requesterId
            || options.initialNeed?.requesterId || options.memberId
            || options.id || null;
        const viewerId = window.LYANN_AUTH_STATE?.getSnapshot?.().userId || window.CURRENT_USER_ID || null;
        const warmRows = viewerId && window.LYANN_MESSAGING_REPOSITORY?.peekConversations
            ? window.LYANN_MESSAGING_REPOSITORY.peekConversations(viewerId)
            : null;
        const known = Array.isArray(warmRows)
            ? warmRows.find((row) => row && contactId && String(row.contactId) === String(contactId))
            : null;
        const name = (options.name && options.name !== 'Membre LYANN')
            ? options.name
            : ((known && known.name) || options.name || 'Membre LYANN');
        const avatar = options.avatar || defaultAvatar();

        console.log('[MESSAGING openConversation] contactId:', contactId, 'name:', name);

        if (!contactId) {
            console.warn('[MESSAGING openConversation] no contactId, falling back to list');
            return openList();
        }

        threadOrigin = options.origin === 'explorer' ? 'explorer' : null;

        if (typeof window.armDealRecapOpenBump === 'function') window.armDealRecapOpenBump(contactId);
        else if (typeof armDealRecapOpenBump === 'function') armDealRecapOpenBump(contactId);

        const legacyOpenConversation = getLegacyHydrator();
        registerSurfaces();
        hideAllChildSurfaces();

        if (!legacyOpenConversation) {
            console.error('[MESSAGING] conversation hydrator unavailable');
            setShellVisible(true, epoch);
            return true;
        }

        ensureHydrationGuardStyle();
        const shell = modal();
        const openToken = (window.__lyannOpenToken = (window.__lyannOpenToken || 0) + 1);
        const openedAt = performance.now();
        captureInboxScroll();
        const warmThread = Boolean(viewerId && window.LYANN_MESSAGING_REPOSITORY?.peekMessages?.(viewerId, contactId));
        const headerName = document.getElementById('chatHeaderName');
        const headerAvatar = document.getElementById('chatHeaderAvatar');
        if (headerName) headerName.textContent = name;
        if (headerAvatar && avatar) headerAvatar.src = avatar;
        const threadLayout = layout();
        if (threadLayout) threadLayout.classList.add('mobile-conversation-active', 'has-active-conversation');
        document.querySelectorAll('#chatModal .chat-main-area, #chatModal .chat-main-pane').forEach((node) => node.style.removeProperty('display'));
        document.body.classList.add('in-chat-active', 'chat-conversation-open');
        document.body.classList.remove('chat-list-open');
        if (shell) shell.classList.add('lyann-canonical-hydrating');
        document.body.classList.remove('lyann-messaging-transition');
        noteThreadHistory(contactId);
        const main = mainArea();
        if (main) main.setAttribute('aria-busy', 'true');
        window.__LYANN_THREAD_TIMING = { shellMs: Math.round(performance.now() - openedAt), warm: warmThread };

        const revealShell = () => {
            if (openToken !== window.__lyannOpenToken || epoch !== window.__lyannNavEpoch) return;
            setShellVisible(true, epoch);
        };
        window.__lyannRevealChatShell = revealShell;
        // Show the thread right away; the composer stays locked by the hydrating class until the server side is ready.
        revealShell();
        try {
            console.log('[MESSAGING openConversation] calling legacyOpenConversation with:', name, contactId);
            if (!window.LYANN_SUPPORT_USER_ID && window.LYANN_API_CLIENT?.getSupportUserId && !warmThread) {
                window.LYANN_API_CLIENT.getSupportUserId().catch(() => {});
            }
            const supportThread = Boolean(window.LYANN_SUPPORT_USER_ID && String(contactId) === String(window.LYANN_SUPPORT_USER_ID));
            // E1: top-level requestId/invitationId/missionId must reach chat-logic even without initialNeed.
            const threadNeed = supportThread
                ? null
                : (options.initialNeed
                    || ((options.requestId || options.invitationId || options.missionId || options.conversationId)
                        ? {
                            requestId: options.requestId || null,
                            invitationId: options.invitationId || null,
                            missionId: options.missionId || null,
                            conversationId: options.conversationId || null,
                            requesterId: options.requesterId || null,
                            title: options.title || null,
                            quoteStatus: options.quoteStatus || null,
                            missionStatus: options.missionStatus || null,
                            consult: options.consult === true || options.resume === true,
                            resume: options.resume === true
                        }
                        : null)
                    || (options.direct ? { direct: true } : null));
            await legacyOpenConversation(name, avatar, contactId, threadNeed, supportThread ? options.supportLink || null : null);
            if (openToken !== window.__lyannOpenToken || !document.body.classList.contains('chat-conversation-open')) return true;
            if (!supportThread && options.scopeSource === 'notification' && (options.requestId || options.missionId || options.milestoneId)) {
                const surfaces = window.LYANN_MISSION_SURFACES;
                if (surfaces && typeof surfaces.openDossier === 'function') {
                    try {
                        await surfaces.openDossier({
                            requestId: options.requestId || null,
                            invitationId: options.invitationId || null,
                            missionId: options.missionId || null,
                            milestoneId: options.milestoneId || null
                        });
                    } catch (_) {}
                }
            }
            const l = layout();
            if (l) {
                l.classList.add('mobile-conversation-active', 'has-active-conversation');
            }
            const enriched = window.LYANN_ACTIVE_CHAT_CONTACT || {};
            const fromNotification = options.scopeSource === 'notification';
            const resolvedRequestId = supportThread
                ? null
                : (resolveRequestId(options) || (fromNotification ? null : (enriched.requestId || null)));
            const active = Object.assign({}, enriched, {
                id: contactId,
                name: supportThread ? 'Support LYANN' : (enriched.name || name),
                avatar: enriched.avatar || avatar,
                requestId: resolvedRequestId
            });
            window.LYANN_ACTIVE_CHAT_CONTACT = active;
            try {
                const record = window.LYANN_CONVERSATION_RESUME && window.LYANN_CONVERSATION_RESUME.persistableContact
                    ? window.LYANN_CONVERSATION_RESUME.persistableContact(active, viewerId, { support: supportThread })
                    : null;
                if (record) localStorage.setItem('lyann_last_active_contact', JSON.stringify(record));
            } catch (_) {}
        } finally {
            if (window.__lyannRevealChatShell === revealShell) window.__lyannRevealChatShell = null;
            if (main) main.removeAttribute('aria-busy');
            document.body.classList.remove('lyann-messaging-transition');
            if (epoch === window.__lyannNavEpoch) setShellVisible(true, epoch);
            if (shell) shell.classList.remove('lyann-canonical-hydrating');
        }
        return true;
    }

    async function open(options = {}) {
        const mode = options.mode || (options.contactId || options.id || options.memberId ? 'conversation' : 'list');
        return mode === 'conversation' ? openConversation(options) : openInbox();
    }

    // A thread reached from the Lyanneurs or Annonces listing belongs to that
    // listing, not to the inbox: leaving it puts the member back where they were.
    // The surface manager restores the page scroll position on close.
    function leaveThread() {
        if (threadOrigin !== 'explorer') return openList({ restore: true });
        threadOrigin = null;
        return close();
    }

    function backToList(event) {
        event?.preventDefault?.();
        event?.stopPropagation?.();
        const now = Date.now();
        if (now - threadBackLock < 350) return false;
        threadBackLock = now;
        const pushed = threadHistoryPushed;
        threadHistoryPushed = false;
        const shown = leaveThread();
        if (pushed) history.back();
        return shown;
    }

    function close(event) {
        event?.preventDefault?.();
        event?.stopPropagation?.();
        threadOrigin = null;
        hideAllChildSurfaces();
        document.body.classList.remove('chat-list-open', 'chat-conversation-open');
        return setShellVisible(false);
    }

    let inboxFilter = 'all';
    let inboxViewMode = 'conversations';
    function dossierBucket(dossier) {
        const mission = String(dossier && dossier.missionStatus || '').toUpperCase();
        const quote = String(dossier && dossier.quoteStatus || '').toUpperCase();
        if (mission === 'COMPLETED' || mission === 'CANCELLED' || mission === 'CANCELED' || quote === 'CANCELLED' || quote === 'REJECTED' || quote === 'REFUNDED') return 'done';
        if (quote === 'SENT' || quote === 'VIEWED' || quote === 'REVISED' || mission === 'WORK_MARKED_COMPLETE') return 'action';
        if (mission === 'AGREED' || mission === 'IN_PROGRESS' || quote === 'ACCEPTED') return 'active';
        return 'quiet';
    }
    function liveDossierCount(rows) {
        let count = 0;
        (rows || []).forEach((conversation) => {
            (conversation && conversation.dossiers || []).forEach((dossier) => {
                if (!dossier || !dossier.requestId) return;
                const bucket = dossierBucket(dossier);
                if (bucket === 'action' || bucket === 'active') count += 1;
            });
        });
        return count;
    }
    function paintDossierDirectory() {
        const list = document.getElementById('chatContactsList');
        if (!list) return;
        let directory = document.getElementById('lyannDossierDirectory');
        if (!directory) {
            directory = document.createElement('div');
            directory.id = 'lyannDossierDirectory';
            directory.className = 'lyann-dossier-directory';
            list.appendChild(directory);
        }
        directory.hidden = false;
        directory.replaceChildren();
        const query = (document.getElementById('chatSearchInput')?.value || '').trim().toLowerCase();
        const groups = { action: [], active: [], done: [], quiet: [] };
        inboxConversations.forEach((conversation) => {
            (conversation.dossiers || []).forEach((dossier) => {
                if (!dossier || !dossier.requestId) return;
                const title = String(dossier.title || 'Mission').trim();
                const name = String(conversation.name || '').trim();
                const haystack = (title + ' ' + name + ' ' + (dossier.missionStatus || '') + ' ' + (dossier.quoteStatus || '')).toLowerCase();
                if (query && !haystack.includes(query)) return;
                groups[dossierBucket(dossier)].push({ conversation, dossier, title, name });
            });
        });
        const sections = [
            ['action', 'À traiter'],
            ['active', 'En cours'],
            ['done', 'Terminés, annulés ou remboursés'],
            ['quiet', 'En discussion']
        ];
        let shown = 0;
        sections.forEach((entry) => {
            const items = groups[entry[0]];
            if (!items.length) return;
            shown += items.length;
            const section = document.createElement('section');
            section.className = 'lyann-dossier-group';
            const heading = document.createElement('h3');
            heading.textContent = entry[1] + ' · ' + items.length;
            section.appendChild(heading);
            items.forEach((item) => {
                const card = document.createElement('article');
                card.className = 'lyann-dossier-card';
                const title = document.createElement('strong');
                title.textContent = item.title;
                const who = document.createElement('span');
                who.textContent = item.name || 'Membre LYANN';
                const state = document.createElement('span');
                const mission = inboxMissionLabel(item.dossier.missionStatus);
                const quote = inboxQuoteLabel(item.dossier.quoteStatus);
                state.textContent = mission || (quote ? ('Devis · ' + quote) : 'En discussion');
                const next = document.createElement('span');
                next.className = 'lyann-dossier-next';
                if (entry[0] === 'action') next.textContent = String(item.dossier.missionStatus || '').toUpperCase() === 'WORK_MARKED_COMPLETE'
                    ? 'La prestation attend une validation.'
                    : 'Une réponse est attendue.';
                else if (entry[0] === 'active') next.textContent = 'Le dossier est en cours.';
                else if (entry[0] === 'done') next.textContent = 'Ce dossier est clos.';
                else next.textContent = 'Aucun paiement n’est engagé.';
                const actions = document.createElement('div');
                actions.className = 'lyann-dossier-card-actions';
                const talk = document.createElement('button');
                talk.type = 'button';
                talk.className = 'btn btn-outline';
                talk.textContent = 'Discuter';
                talk.setAttribute('aria-label', 'Discuter avec ' + (item.name || 'ce membre'));
                talk.addEventListener('click', () => openConversation(inboxThreadPayload(item.conversation)));
                const see = document.createElement('button');
                see.type = 'button';
                see.className = 'btn btn-primary';
                see.textContent = 'Voir le dossier';
                see.setAttribute('aria-label', 'Voir le dossier ' + item.title);
                see.addEventListener('click', () => openDirectoryMission(item.conversation, item.dossier));
                actions.append(talk, see);
                card.append(title, who, state, next, actions);
                section.appendChild(card);
            });
            directory.appendChild(section);
        });
        if (!shown) {
            const empty = document.createElement('p');
            empty.className = 'lyann-inbox-filter-empty';
            empty.textContent = query ? 'Aucun dossier ne correspond à votre recherche.' : 'Vous n’avez pas encore de dossier de mission.';
            directory.appendChild(empty);
        }
        const count = liveDossierCount(inboxConversations);
        document.querySelectorAll('[data-inbox-mode="dossiers"] .lyann-inbox-switch-count').forEach((node) => {
            node.textContent = count ? String(count) : '';
            node.hidden = !count;
        });
    }
    function openDirectoryMission(conversation, dossier) {
        const contact = Object.assign(inboxThreadPayload(conversation), {
            dossiers: Array.isArray(conversation.dossiers) && conversation.dossiers.length ? conversation.dossiers : [dossier],
            requestId: dossier.requestId || null,
            invitationId: dossier.invitationId || null,
            missionId: dossier.missionId || null
        });
        window.LYANN_ACTIVE_CHAT_CONTACT = contact;
        const surfaces = window.LYANN_MISSION_SURFACES;
        const opening = openConversation(Object.assign({}, contact, {
            title: dossier.title || null,
            quoteStatus: dossier.quoteStatus || null,
            missionStatus: dossier.missionStatus || null,
            consult: true
        }));
        if (surfaces && typeof surfaces.openDossier === 'function') {
            surfaces.openDossier({ requestId: dossier.requestId, invitationId: dossier.invitationId, missionId: dossier.missionId });
        }
        return opening;
    }
    function openDirectoryDossier(conversation, dossier) {
        const api = window.LYANN_CONVERSATION_RESUME;
        const plan = api && typeof api.inboxOpenPlan === 'function'
            ? api.inboxOpenPlan(conversation, inboxViewerId())
            : null;
        if (plan && plan.action === 'choose') {
            const match = (plan.dossiers || []).find((item) => item && String(item.requestId || '') === String(dossier.requestId || ''));
            if (match && match.payload) {
                openConversation(match.payload);
                return;
            }
        }
        if (plan && plan.action === 'open' && plan.payload) {
            openConversation(plan.payload);
            return;
        }
        openConversation(inboxThreadPayload(conversation));
    }
    function applyInboxView() {
        const query = (document.getElementById('chatSearchInput')?.value || '').trim().toLowerCase();
        const items = [...document.querySelectorAll('#chatContactsList .chat-contact-item')];
        const dossiersMode = inboxViewMode === 'dossiers';
        const inboxModal = document.getElementById('chatModal');
        if (inboxModal) inboxModal.classList.toggle('is-dossiers', dossiersMode);
        document.querySelectorAll('.lyann-inbox-filters').forEach((bar) => { bar.hidden = dossiersMode; });
        document.querySelectorAll('.lyann-inbox-switch-btn').forEach((button) => {
            const on = button.dataset.inboxMode === inboxViewMode;
            button.classList.toggle('is-active', on);
            button.setAttribute('aria-selected', on ? 'true' : 'false');
        });
        if (dossiersMode) {
            items.forEach((item) => { item.hidden = true; });
            paintDossierDirectory();
            const list = document.getElementById('chatContactsList');
            const note = list && list.querySelector('.lyann-inbox-filter-empty');
            if (note && note.parentElement === list) note.hidden = true;
            return;
        }
        const directory = document.getElementById('lyannDossierDirectory');
        if (directory) directory.hidden = true;
        let visible = 0;
        items.forEach((item) => {
            const name = item.querySelector('.chat-contact-name')?.textContent.toLowerCase() || '';
            const preview = item.querySelector('.chat-contact-preview')?.textContent.toLowerCase() || '';
            const context = item.dataset.context || '';
            const haystack = item.dataset.search || [name, preview, context].join(' ');
            const matchesQuery = !query || haystack.includes(query) || name.includes(query) || preview.includes(query) || context.includes(query);
            const memberId = item.dataset.chatMemberId;
            let matchesFilter = true;
            if (inboxFilter === 'unread') matchesFilter = item.dataset.unread === '1';
            else if (inboxFilter === 'annonces') matchesFilter = item.dataset.annonce === '1';
            else if (inboxFilter === 'devis') matchesFilter = item.dataset.devis === '1';
            else if (inboxFilter === 'favoris') matchesFilter = item.dataset.favorite === '1' || !!window.isContactFavorite?.(memberId);
            else if (inboxFilter === 'dossiers') matchesFilter = item.dataset.dossiers === '1';
            const show = matchesQuery && matchesFilter;
            item.hidden = !show;
            if (show) visible += 1;
        });
        const list = document.getElementById('chatContactsList');
        if (!list) return;
        let note = list.querySelector('.lyann-inbox-filter-empty');
        if (!note) {
            note = document.createElement('p');
            note.className = 'lyann-inbox-filter-empty';
            list.appendChild(note);
        }
        note.hidden = visible > 0 || !items.length;
        note.textContent = query ? 'Aucune conversation ne correspond à votre recherche.' : 'Aucune conversation dans ce filtre.';
    }
    window.applyLyannInboxView = applyInboxView;
    document.addEventListener('click', (event) => {
        const modeButton = event.target.closest('.lyann-inbox-switch-btn');
        if (modeButton) {
            inboxViewMode = modeButton.dataset.inboxMode === 'dossiers' ? 'dossiers' : 'conversations';
            applyInboxView();
            return;
        }
        const pill = event.target.closest('.lyann-inbox-pill');
        if (pill) {
            inboxFilter = pill.dataset.inboxFilter || 'all';
            document.querySelectorAll('.lyann-inbox-pill').forEach((node) => {
                const on = node === pill;
                node.classList.toggle('is-active', on);
                node.setAttribute('aria-pressed', on ? 'true' : 'false');
            });
            applyInboxView();
            return;
        }
        if (event.target.closest('.lyann-inbox-compose')) {
            window.location.href = 'results.html?mode=lyanneurs';
        }
    });

    function openMissionFromChat(event, source) {
        event?.preventDefault?.();
        event?.stopPropagation?.();
        const requestId = source?.dataset?.requestId || window.__lyannChatRequestId || resolveRequestId();
        if (!requestId) {
            console.warn('[MESSAGING] no request id available for mission detail');
            return false;
        }
        if (window.LYANN_ROUTER) return window.LYANN_ROUTER.go('mission', { requestId });
        if (typeof window.openLyannDetailModal === 'function') {
            window.openLyannDetailModal(requestId);
            return true;
        }
        return false;
    }

    function installFeatureInternalInterception() {
        document.addEventListener('click', (event) => {
            const cancelReply = event.target.closest('#chatCancelReplyBtn, .chat-reply-cancel-btn');
            if (cancelReply) {
                event.stopImmediatePropagation?.();
                const preview = document.getElementById('chatReplyPreview') || document.querySelector('.chat-reply-preview');
                if (preview) preview.style.display = 'none';
                return;
            }
            const mission = event.target.closest('#chatViewMissionBtn, #btnViewLyannFromChat, #chatDropViewMission');
            if (!mission) return;
            event.stopImmediatePropagation?.();
            openMissionFromChat(event, mission);
        }, true);
    }

    const api = {
        __canonical: true,
        open,
        openList,
        openInbox,
        openConversation,
        backToList,
        close,
        syncChildSurfaceState,
        hideAllChildSurfaces,
        openChildSurface,
        renderConversationList,
        openMissionFromChat,
        resetInboxScroll
    };
    window.LYANN_MESSAGING = api;

    // Compatibility aliases only. All public navigation should enter through LYANN_ROUTER.
    window.openLyannMessagesModal = () => window.LYANN_ROUTER ? window.LYANN_ROUTER.go('messages') : api.openList();
    window.openChatWithUser = (name, avatar, contactId = name, initialNeed = null) => api.openConversation({
        name, avatar, contactId, initialNeed, requestId: initialNeed?.requestId || null
    });
    window.backToChatContacts = (event) => api.backToList(event);
    window.closeLyannChatModal = (event) => api.close(event);

    function warmCurrentInbox(userId) {
        const snapshot = window.LYANN_AUTH_STATE?.getSnapshot?.() || {};
        const id = userId || snapshot.userId;
        if (!id) return;
        if (!userId && snapshot.authenticated === false) return;
        window.LYANN_API_CLIENT?.getSupportUserId?.().catch(() => {});
        window.LYANN_MESSAGING_REPOSITORY?.warmInbox?.(id);
    }

    function installPullToRefresh() {
        const ptr = window.LYANN_PULL_TO_REFRESH;
        if (!ptr || installPullToRefresh.done) return;
        const list = document.getElementById('chatContactsList');
        const thread = document.getElementById('chatMessagesContainer');
        if (!list && !thread) return;
        installPullToRefresh.done = true;
        if (list) ptr.attach(list, () => api.renderConversationList());
        if (thread) ptr.attach(thread, () => window.refreshChatUI?.());
    }

    function ensureInboxSwitch() {
        document.querySelectorAll('.chat-contacts-sidebar').forEach((sidebar) => {
            if (sidebar.querySelector('.lyann-inbox-switch')) return;
            const nav = document.createElement('div');
            nav.className = 'lyann-inbox-switch';
            nav.setAttribute('role', 'tablist');
            nav.setAttribute('aria-label', 'Conversations et dossiers');
            const conversations = document.createElement('button');
            conversations.type = 'button';
            conversations.className = 'lyann-inbox-switch-btn is-active';
            conversations.dataset.inboxMode = 'conversations';
            conversations.setAttribute('role', 'tab');
            conversations.setAttribute('aria-selected', 'true');
            conversations.textContent = 'Conversations';
            const dossiers = document.createElement('button');
            dossiers.type = 'button';
            dossiers.className = 'lyann-inbox-switch-btn';
            dossiers.dataset.inboxMode = 'dossiers';
            dossiers.setAttribute('role', 'tab');
            dossiers.setAttribute('aria-selected', 'false');
            const icon = document.createElement('i');
            icon.className = 'ph ph-briefcase';
            icon.setAttribute('aria-hidden', 'true');
            const label = document.createElement('span');
            label.textContent = 'Mes dossiers';
            const count = document.createElement('span');
            count.className = 'lyann-inbox-switch-count';
            count.hidden = true;
            dossiers.append(icon, label, count);
            nav.append(conversations, dossiers);
            const filters = sidebar.querySelector('.lyann-inbox-filters');
            if (filters) filters.before(nav);
            else sidebar.querySelector('#chatContactsList')?.before(nav);
        });
    }

    function boot() {
        ensureHydrationGuardStyle();
        ensureInboxSwitch();
        registerSurfaces();
        installFeatureInternalInterception();
        installPullToRefresh();
        warmCurrentInbox();
        window.addEventListener('resize', () => {
            if (document.body.classList.contains('chat-list-open')) syncInboxNavOffset();
        });
        window.addEventListener('popstate', () => {
            if (!threadHistoryPushed) return;
            threadHistoryPushed = false;
            threadBackLock = Date.now();
            if (document.body.classList.contains('chat-conversation-open')) leaveThread();
        });
        const threadSurface = document.getElementById('chatModal');
        let edgeStart = null;
        threadSurface?.addEventListener('touchstart', (event) => {
            if (!document.body.classList.contains('chat-conversation-open')) return;
            const touch = event.changedTouches && event.changedTouches[0];
            edgeStart = touch && touch.clientX <= 28 ? touch.clientX : null;
        }, { passive: true });
        threadSurface?.addEventListener('touchend', (event) => {
            if (edgeStart == null) return;
            const touch = event.changedTouches && event.changedTouches[0];
            const dx = touch ? touch.clientX - edgeStart : 0;
            edgeStart = null;
            // Écouteur passif : pas d'événement transmis, preventDefault y est interdit (Chromium/Android le signale en erreur).
            if (dx > 72) backToList();
        }, { passive: true });
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
    else boot();

    window.addEventListener('lyann:auth-ready', (event) => warmCurrentInbox(event.detail?.userId));
    window.addEventListener('lyann:auth-state', (event) => {
        if (event.detail?.authenticated) warmCurrentInbox(event.detail.userId);
    });

    window.addEventListener('lyann:chat-activity', (event) => {
        inboxRenderGeneration += 1;
        const detail = event.detail || {};
        const list = document.getElementById('chatContactsList');
        if (!list || (!detail.contactId && !detail.conversationId)) return;
        [...list.children].forEach((child) => {
            if (!child.classList?.contains('chat-contact-item')) child.remove();
        });
        let row = findInboxRow(list, detail);
        if (!row) {
            if (!detail.contactId) return;
            row = createConversationRow({
                contactId: detail.contactId,
                conversationId: detail.conversationId,
                name: detail.name || 'Membre LYANN',
                avatar: detail.avatar,
                preview: detail.preview,
                lastMessageAt: detail.lastMessageAt,
                unread: !!detail.unread,
                unreadCount: detail.unreadCount || (detail.unread ? 1 : 0)
            });
            list.appendChild(row);
        } else {
            const preview = row.querySelector('.chat-contact-preview');
            if (detail.preview) {
                if (preview) preview.textContent = detail.preview;
                else {
                    const info = row.querySelector('.chat-contact-info');
                    const node = document.createElement('div');
                    node.className = 'chat-contact-preview';
                    node.textContent = detail.preview;
                    info?.appendChild(node);
                }
            }
            const time = row.querySelector('.chat-contact-time');
            if (time && detail.lastMessageAt) time.textContent = formatInboxTime(detail.lastMessageAt);
            if (Object.prototype.hasOwnProperty.call(detail, 'unread')) {
                row.dataset.unread = detail.unread ? '1' : '0';
                row.classList.toggle('is-unread', !!detail.unread);
                const dot = row.querySelector('.chat-unread-dot');
                if (dot) {
                    if (detail.unread) {
                        const next = Number(detail.unreadCount) > 0
                            ? Number(detail.unreadCount)
                            : Math.max(1, (Number(dot.textContent) || 0) + 1);
                        dot.textContent = String(next);
                        dot.hidden = false;
                    } else {
                        dot.textContent = '';
                        dot.hidden = true;
                    }
                }
                paintInboxNewMark(row, !!detail.unread);
            }
            if (detail.conversationId) row.dataset.conversationId = detail.conversationId;
            if (detail.contactId) row.dataset.chatMemberId = detail.contactId;
        }
        bumpInboxRow(row);
        applyInboxView();
    });

    document.addEventListener('input', (event) => {
        if (event.target && event.target.id === 'chatSearchInput') applyInboxView();
    });
    document.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.repeat) return;
        const input = event.target;
        if (!input || input.id !== 'chatSearchInput') return;
        event.preventDefault();
        const native = window.Capacitor?.isNativePlatform?.() === true
            || document.body?.classList?.contains('is-native-app')
            || document.body?.classList?.contains('is-android-app');
        if (!native) return;
        input.blur();
        document.body?.classList?.remove('keyboard-open');
        const keyboard = window.Capacitor?.Plugins?.Keyboard;
        if (keyboard && typeof keyboard.hide === 'function') keyboard.hide().catch(() => {});
    }, true);

    window.addEventListener('lyann:chat-read', (event) => {
        const detail = event.detail || {};
        const list = document.getElementById('chatContactsList');
        if (!list) return;
        const selector = detail.conversationId
            ? '[data-conversation-id="' + escapeInboxSelector(detail.conversationId) + '"]'
            : detail.contactId
                ? '[data-chat-member-id="' + escapeInboxSelector(detail.contactId) + '"]'
                : '';
        if (!selector) return;
        list.querySelectorAll(selector).forEach((row) => {
            row.classList.remove('is-unread');
            row.dataset.unread = '0';
            const dot = row.querySelector('.chat-unread-dot');
            if (dot) {
                dot.hidden = true;
                dot.textContent = '';
            }
            paintInboxNewMark(row, false);
        });
        applyInboxView();
    });

    window.addEventListener('lyann:quote-status', (event) => {
        const detail = event.detail || {};
        const label = inboxQuoteLabel(detail.status);
        if (!detail.contactId || !label) return;
        const selector = '[data-chat-member-id="' + escapeInboxSelector(detail.contactId) + '"]';
        document.querySelectorAll('#chatContactsList ' + selector).forEach((row) => {
            row.dataset.devis = '1';
            let context = row.querySelector('.lyann-inbox-context');
            if (!context) {
                context = document.createElement('div');
                context.className = 'lyann-inbox-context';
                row.querySelector('.chat-contact-info')?.appendChild(context);
            }
            let quote = context.querySelector('[data-quote-status]');
            if (!quote) {
                quote = document.createElement('span');
                quote.dataset.quoteStatus = '1';
                context.appendChild(quote);
            }
            quote.textContent = 'Devis · ' + label;
            row.dataset.context = ((row.dataset.context || '') + ' ' + label).toLowerCase();
        });
        applyInboxView();
    });
})();