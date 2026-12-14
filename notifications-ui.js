/** LYANN notifications UI — extracted from legacy script.js without behavior changes. */

// === NOTIFICATIONS MODAL & BADGE SYSTEM ===
function updateHeaderNotificationBadge(options = {}) {
    const currentUserId = window.LYANN_AUTH_STATE?.getSnapshot?.().userId || window.LYANN_CURRENT_USER?.id || null;
    const badge = document.querySelector('.notif-badge-count');
    if (badge) {
        if (!currentUserId || !window.LyannNotificationEngine) {
            badge.style.display = 'none';
        } else {
            const unreadCount = window.LyannNotificationEngine.getUnreadCount(currentUserId, currentUserId);
            if (unreadCount > 0) {
                badge.textContent = unreadCount > 99 ? '99+' : unreadCount;
                badge.style.display = 'inline-flex';
            } else {
                badge.style.display = 'none';
            }
        }
    }
    if (options.messages !== false) refreshMessageBadge(currentUserId);
}

function paintMessageBadge(count) {
    document.querySelectorAll('#tab-messages, #btnHeaderChat, .nav-msg-btn').forEach((el) => {
        if (el.id === 'btnHeaderNotif') return;
        if (!el.querySelector('.msg-badge-count')) {
            const span = document.createElement('span');
            span.className = 'msg-badge-count';
            span.setAttribute('aria-hidden', 'true');
            el.appendChild(span);
        }
    });
    const total = Number(count) || 0;
    document.querySelectorAll('.msg-badge-count').forEach((badge) => {
        if (total > 0) {
            badge.textContent = total > 99 ? '99+' : String(total);
            badge.classList.add('is-on');
            badge.style.display = 'inline-flex';
        } else {
            badge.textContent = '';
            badge.classList.remove('is-on');
            badge.style.display = 'none';
        }
    });
}

async function refreshMessageBadge(currentUserId) {
    const userId = currentUserId || window.LYANN_AUTH_STATE?.getSnapshot?.().userId || window.LYANN_CURRENT_USER?.id || null;
    if (!userId || !window.LYANN_API_CLIENT?.supabase) {
        paintMessageBadge(0);
        return;
    }
    try {
        const { data: parts, error: partsError } = await window.LYANN_API_CLIENT.supabase.from('conversation_participants').select('conversation_id').eq('user_id', userId);
        if (partsError) throw partsError;
        const ids = (parts || []).map((row) => row.conversation_id).filter(Boolean);
        if (!ids.length) {
            paintMessageBadge(0);
            return;
        }
        const { data: unread, error } = await window.LYANN_API_CLIENT.supabase.from('messages').select('conversation_id').in('conversation_id', ids).eq('is_read', false).neq('sender_id', userId);
        if (error) throw error;
        paintMessageBadge(new Set((unread || []).map((row) => row.conversation_id)).size);
    } catch (err) {
        console.warn('[messages] badge', err?.message || err);
    }
}
window.refreshMessageBadge = refreshMessageBadge;

function bumpMessageBadge() {
    const badge = document.querySelector('#tab-messages .msg-badge-count, #btnHeaderChat .msg-badge-count, .nav-msg-btn .msg-badge-count');
    const current = badge && badge.classList.contains('is-on') ? parseInt(badge.textContent, 10) : 0;
    const next = (Number.isFinite(current) ? current : 0) + 1;
    paintMessageBadge(Math.max(1, next));
}
window.bumpMessageBadge = bumpMessageBadge;
window.paintMessageBadge = paintMessageBadge;

let lyannNotifEscapeHandler = null;
let notificationListFilter = 'all';

function notificationFacts() {
    return {
        quotes: window.__lyannReminderQuotes || [],
        readiness: window.__lyannReminderReadiness || {}
    };
}

function notificationNeedsAction(notif, facts) {
    const policy = window.LYANN_DEAL_NOTIFICATION_POLICY;
    if (policy && typeof policy.actionStillPending === 'function') {
        return policy.actionStillPending(notif, facts || notificationFacts());
    }
    const type = String(notif && notif.type || '').toUpperCase();
    if (type.startsWith('REMINDER_')) return true;
    return [
        'QUOTE_RECEIVED', 'WORK_TO_VALIDATE', 'PAYMENT_FAILED', 'PAYMENT_REQUESTED',
        'PAYOUT_READY', 'PAYOUT_INCOMPLETE', 'PAYOUT_BANK_FAILED',
        'REVIEW_REQUEST', 'MISSION_CANCEL_REQUESTED', 'CANCELLATION_REQUESTED', 'AGREEMENT_PROPOSED'
    ].includes(type);
}

function notificationDayLabel(iso) {
    const date = new Date(iso || 0);
    if (Number.isNaN(date.getTime())) return 'Plus tôt';
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const day = new Date(date);
    day.setHours(0, 0, 0, 0);
    const diff = Math.round((start - day) / 86400000);
    if (diff <= 0) return 'Aujourd’hui';
    if (diff === 1) return 'Hier';
    return 'Plus tôt';
}

function clearNotificationEscape() {
    if (!lyannNotifEscapeHandler) return;
    document.removeEventListener('keydown', lyannNotifEscapeHandler);
    lyannNotifEscapeHandler = null;
}

function lyannNotificationUserId() {
    return window.LYANN_AUTH_STATE?.getSnapshot?.().userId || window.LYANN_CURRENT_USER?.id || null;
}

function lyannNotificationsSignedIn() {
    return document.body.classList.contains('user-is-logged-in')
        || window.LYANN_AUTH_STATE?.isAuthenticated?.() === true;
}

function escapeNotificationText(value) {
    if (typeof window.escapeHtmlAttr === 'function') return window.escapeHtmlAttr(value);
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

function notificationKind(type) {
    const key = String(type || '').toUpperCase();
    const presented = window.LYANN_DEAL_NOTIFICATION_POLICY
        && window.LYANN_DEAL_NOTIFICATION_POLICY.notificationPresentation
        && window.LYANN_DEAL_NOTIFICATION_POLICY.notificationPresentation(key);
    if (presented) return { label: presented.label, icon: presented.icon, cta: presented.cta, category: presented.category };
    const exact = {
        LIKE: ['J’aime', 'ph-heart'],
        POST_LIKE: ['J’aime', 'ph-heart'],
        BOKANTAJ_LIKE: ['J’aime', 'ph-heart'],
        REACTION: ['J’aime', 'ph-heart'],
        COMMENT: ['Commentaire', 'ph-chat-circle'],
        POST_COMMENT: ['Commentaire', 'ph-chat-circle'],
        BOKANTAJ_COMMENT: ['Commentaire', 'ph-chat-circle'],
        OPPORTUNITY: ['Mission correspondante', 'ph-handshake'],
        MATCHING_REQUEST: ['Mission correspondante', 'ph-handshake'],
        QUOTE: ['Proposition de devis', 'ph-file-text'],
        QUOTE_SENT: ['Proposition de devis', 'ph-file-text'],
        QUOTE_PROPOSAL: ['Proposition de devis', 'ph-file-text'],
        QUOTE_REVISED: ['Proposition de devis', 'ph-file-text'],
        QUOTE_RECEIVED: ['Proposition de devis', 'ph-file-text'],
        QUOTE_ACCEPTED: ['Proposition acceptée', 'ph-check-circle'],
        MISSION_ACCEPTED: ['Mission acceptée', 'ph-flag-checkered'],
        WORK_TO_VALIDATE: ['Travail à valider', 'ph-flag-checkered'],
        BOKANTAJ: ['Bokantaj', 'ph-broadcast'],
        NEW_MESSAGE: ['Message', 'ph-chat-circle-dots'],
        REQUEST_CLOSING: ['Annonce', 'ph-clock'],
        MILESTONE: ['Mission', 'ph-flag-checkered'],
        MISSION_UPDATE: ['Mission', 'ph-flag-checkered'],
        REVIEW: ['Avis', 'ph-star'],
        SAFETY_REPORT_CONFIRMATION: ['Signalement', 'ph-warning-circle'],
        SANCTION_NOTICE: ['Modération', 'ph-warning-circle'],
        SYSTEM: ['LYANN', 'ph-bell'],
        PAYOUT_READY: ['Compte de versement', 'ph-bank']
    };
    if (exact[key]) return { label: exact[key][0], icon: exact[key][1] };
    if (key.startsWith('REMINDER_')) return { label: 'Rappel', icon: 'ph-bell-ringing' };
    if (key.startsWith('PAYMENT')) return { label: 'Paiement', icon: 'ph-credit-card' };
    if (key.startsWith('QUOTE')) return { label: 'Proposition de devis', icon: 'ph-file-text' };
    if (key.startsWith('MISSION')) return { label: 'Mission', icon: 'ph-flag-checkered' };
    if (key.includes('LIKE')) return { label: 'J’aime', icon: 'ph-heart' };
    if (key.includes('COMMENT')) return { label: 'Commentaire', icon: 'ph-chat-circle' };
    return null;
}

async function openNotificationTarget(notif) {
    const entityType = String(notif?.entity_type || '').toLowerCase();
    const entityId = notif?.entity_id ? String(notif.entity_id) : '';
    const nType = String(notif?.type || '');
    if (nType === 'REQUEST_CLOSING') return false;
    if (typeof window.openLyannNotification === 'function') {
        const result = await window.openLyannNotification(notif, { source: 'bell' });
        return Boolean(result && result.opened);
    }
    const policy = window.LYANN_DEAL_NOTIFICATION_POLICY;
    if (policy && typeof policy.planNotificationNavigation === 'function') {
        const plan = policy.planNotificationNavigation(notif, { viewerId: lyannNotificationUserId() });
        if (!plan.open) return false;
        if (plan.route === 'finances') {
            window.LYANN_ROUTER?.go?.('finances');
            return true;
        }
        if (plan.route === 'messages' && plan.payload && plan.payload.contactId && window.LYANN_ROUTER) {
            window.LYANN_ROUTER.go('messages', {
                ...plan.payload,
                name: plan.payload.contactId === window.LYANN_SUPPORT_USER_ID ? 'Support LYANN' : undefined
            });
            return true;
        }
        if (plan.route === 'mission' && plan.payload && plan.payload.requestId) {
            if (window.LYANN_ROUTER) window.LYANN_ROUTER.go('mission', plan.payload);
            else if (typeof window.openLyannDetailModal === 'function') window.openLyannDetailModal(plan.payload.requestId);
            else if (typeof window.openRequestDetails === 'function') window.openRequestDetails(plan.payload.requestId);
            return true;
        }
        if (plan.route === 'bokantaj') {
            const onFeed = /(?:^|\/)feed(?:\.html)?\/?$/i.test(window.location.pathname);
            const postId = plan.payload && plan.payload.postId;
            const card = entityId ? document.getElementById(entityId) : null;
            if (onFeed && card) {
                card.scrollIntoView({ behavior: 'smooth', block: 'center' });
                return true;
            }
            if (window.LYANN_ROUTER) {
                return Boolean(await window.LYANN_ROUTER.go('bokantaj', plan.payload || { postId }));
            }
            return false;
        }
        return false;
    }
    if (nType === 'PAYOUT_READY') {
        window.LYANN_ROUTER?.go?.('finances');
        return true;
    }
    if (nType === 'QUOTE_RECEIVED' || nType === 'MISSION_ACCEPTED' || nType === 'WORK_TO_VALIDATE') {
        const parts = entityId.split(':');
        const contactId = parts[0];
        const requestId = parts[2] || window.LYANN_DEAL_NOTIFICATION_POLICY?.requestIdFromNotification?.(notif);
        if (contactId && window.LYANN_ROUTER) {
            window.LYANN_ROUTER.go('messages', { contactId, requestId: requestId || undefined, scopeSource: 'notification' });
            return true;
        }
    }
    if ((entityType === 'conversation' || nType === 'NEW_MESSAGE') && entityId) {
        window.LYANN_ROUTER?.go?.('messages', {
            contactId: entityId,
            name: entityId === window.LYANN_SUPPORT_USER_ID ? 'Support LYANN' : undefined,
            scopeSource: 'notification'
        });
        return true;
    }
    if (entityType === 'request' && entityId) {
        if (window.LYANN_ROUTER) window.LYANN_ROUTER.go('mission', { requestId: entityId });
        else if (typeof window.openLyannDetailModal === 'function') window.openLyannDetailModal(entityId);
        else if (typeof window.openRequestDetails === 'function') window.openRequestDetails(entityId);
        return true;
    }
    if (entityType === 'post' || entityType === 'bokantaj_post' || nType === 'BOKANTAJ') {
        const onFeed = /(?:^|\/)feed(?:\.html)?\/?$/i.test(window.location.pathname);
        const card = entityId ? document.getElementById(entityId) : null;
        if (onFeed && card) {
            card.scrollIntoView({ behavior: 'smooth', block: 'center' });
            return true;
        }
        if (window.LYANN_ROUTER) {
            return Boolean(await window.LYANN_ROUTER.go('bokantaj', { postId: entityId, scopeSource: 'notification' }));
        }
        return false;
    }
    if (entityType === 'mission' && entityId) {
        if (typeof window.openMissionDetailsModal === 'function') window.openMissionDetailsModal(entityId);
        else if (typeof window.openMissionDetails === 'function') window.openMissionDetails(entityId);
        return true;
    }
    return false;
}

function openNotificationsModal() {
    const currentUserId = lyannNotificationUserId();
    if (!lyannNotificationsSignedIn() || !currentUserId) {
        if (typeof window.openLoginModal === 'function') window.openLoginModal();
        else document.querySelector('.open-login-trigger')?.click();
        return;
    }
    // The bell stays a list. Reading one item, or Tout marquer lu, clears it.
    // Opening the sheet must not zero the counter before the member has read.
    const engine = window.LyannNotificationEngine;
    renderNotificationsModal();
    updateHeaderNotificationBadge({ messages: false });

    if (window.LYANN_MISSION_REMINDERS?.loadContext) {
        window.LYANN_MISSION_REMINDERS.loadContext(currentUserId).then(() => {
            if (lyannNotificationUserId() === currentUserId && document.getElementById('notificationsModal')?.classList.contains('active')) {
                renderNotificationsModal();
            }
        }).catch(() => {});
    }

    if (engine?.hydrateFromServer) {
        engine.hydrateFromServer(currentUserId).then(() => {
            if (lyannNotificationUserId() !== currentUserId) return;
            if (document.getElementById('notificationsModal')?.classList.contains('active')) {
                renderNotificationsModal();
            }
            updateHeaderNotificationBadge({ messages: false });
        }).catch((error) => {
            console.warn('[notifications] Bell sync failed:', error?.message || error);
        });
    }
}

function notificationCardHtml(n) {
                    const presented = window.LYANN_QUOTE_PAYMENT && typeof window.LYANN_QUOTE_PAYMENT.presentDealNotification === 'function'
                        ? window.LYANN_QUOTE_PAYMENT.presentDealNotification(n)
                        : null;
                    const kind = notificationKind(n.type);
                    const icon = kind?.icon || 'ph-bell';
                    const timeAgo = escapeNotificationText(formatRelativeTime(n.created_at));
                    const isUnread = !n.read;
                    const storedTitle = String(n.title || '').trim();
                    const title = escapeNotificationText((presented && presented.title) || (storedTitle && storedTitle !== 'LYANN' ? storedTitle : '') || kind?.label || 'Notification');
                    const body = escapeNotificationText((presented && presented.body) || n.body || '');
                    const categoryName = kind && kind.category === 'action' ? 'Action' : (kind && kind.category === 'important' ? 'Important' : (kind && kind.category === 'info' ? 'Info' : ''));
                    const kindLabel = [categoryName, (presented && presented.label) || (kind && kind.label) || ''].filter(Boolean).join(' · ');
                    const pending = notificationNeedsAction(n);
                    const cta = n.cta?.label ? escapeNotificationText(n.cta.label) : (pending && kind && kind.cta ? escapeNotificationText(kind.cta) : '');
                    const notifId = escapeNotificationText(n.id);
                    const entityType = escapeNotificationText(n.entity_type || '');
                    const entityId = escapeNotificationText(n.entity_id || '');
                    const notifType = escapeNotificationText(n.type || '');
                    const requestId = escapeNotificationText(n.request_id || '');
                    const invitationId = escapeNotificationText(n.invitation_id || '');
                    const contactId = escapeNotificationText(n.contact_id || '');
                    const grouped = n.grouped ? '1' : '';
                    const action = pending ? ' is-action' : '';
                    return `
                        <div class="notif-item-card${isUnread ? ' is-unread' : ''}${action}" role="button" tabindex="0" data-notif-id="${notifId}" data-notif-type="${notifType}" data-entity-type="${entityType}" data-entity-id="${entityId}" data-request-id="${requestId}" data-invitation-id="${invitationId}" data-contact-id="${contactId}" data-grouped="${grouped}">
                            <span class="lyann-notif-icon" aria-hidden="true"><i class="ph ${icon}"></i></span>
                            <div class="lyann-notif-copy">
                                ${kindLabel ? `<span class="lyann-notif-kind">${escapeNotificationText(kindLabel)}</span>` : ''}
                                <div class="lyann-notif-title-row">
                                    <strong>${title}</strong>
                                    <span>${timeAgo}</span>
                                </div>
                                ${body ? `<p>${body}</p>` : ''}
                                ${cta ? `<span class="lyann-notif-cta">${cta}</span>` : ''}
                                ${n.type === 'REQUEST_CLOSING' && n.entity_id ? `
                                    <div class="request-lifecycle-actions">
                                        <button type="button" data-lifecycle="reopen" data-request-id="${entityId}">Rouvrir</button>
                                        <button type="button" data-lifecycle="pause" data-request-id="${entityId}">Mettre en pause</button>
                                        <button type="button" data-lifecycle="leave" data-request-id="${entityId}">Laisser fermer</button>
                                    </div>
                                ` : ''}
                            </div>
                        </div>
                    `;
}

function renderNotificationsModal() {
    const currentUserId = lyannNotificationUserId();
    if (!lyannNotificationsSignedIn() || !currentUserId) {
        if (typeof window.openLoginModal === 'function') window.openLoginModal();
        return;
    }

    const previous = document.getElementById('notificationsModal');
    const wasOpen = !!previous?.classList.contains('active');
    clearNotificationEscape();
    previous?.remove();

    const modal = document.createElement('div');
    modal.className = 'sheet-backdrop lyann-notif-backdrop';
    modal.id = 'notificationsModal';
    document.body.appendChild(modal);

    let notifs = [];
    try {
        notifs = window.LyannNotificationEngine
            ? window.LyannNotificationEngine.getUserNotifications(currentUserId, currentUserId)
            : [];
    } catch (_) {
        notifs = [];
    }
    notifs = notifs
        .filter((n) => n && n.user_id === currentUserId && n.type !== 'NEW_MESSAGE')
        .sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));
    const reminderApi = window.LYANN_MISSION_REMINDERS;
    if (reminderApi && typeof reminderApi.reminderCandidates === 'function') {
        let prefs = {};
        try { prefs = window.LyannNotificationEngine?.getUserPreferences?.(currentUserId) || {}; } catch (_) {}
        const candidates = reminderApi.reminderCandidates({
            userId: currentUserId,
            quotes: window.__lyannReminderQuotes || [],
            readiness: window.__lyannReminderReadiness || {},
            prefs,
            now: Date.now()
        });
        const view = reminderApi.visibleReminders(notifs, candidates);
        const reminders = view.extra.map((item) => ({
                id: 'reminder:' + item.kind + ':' + item.entityId,
                user_id: currentUserId,
                type: item.type,
                title: item.title,
                body: item.body,
                entity_type: 'request',
                entity_id: item.entityId,
                request_id: item.requestId,
                invitation_id: item.invitationId,
                contact_id: item.contactId,
                grouped: item.grouped === true,
                read: false,
                created_at: new Date().toISOString(),
                cta: { label: 'Ouvrir le dossier' }
        }));
        notifs = reminders.concat(view.persisted);
    }
    const facts = notificationFacts();
    const unreadCount = notifs.filter((n) => !n.read && String(n.type || '').indexOf('REMINDER_') !== 0).length;
    const visible = notifs.filter((n) => {
        if (notificationListFilter === 'unread') return !n.read;
        if (notificationListFilter === 'todo') return notificationNeedsAction(n, facts);
        return true;
    });
    let lastDay = '';
    const cards = visible.map((n) => {
        const day = notificationDayLabel(n.created_at);
        const heading = day === lastDay ? '' : `<p class="lyann-notif-day">${day}</p>`;
        lastDay = day;
        return heading + notificationCardHtml(n);
    }).join('');
    const emptyCopy = notificationListFilter === 'unread'
        ? ['Tout est lu.', 'Les nouvelles notifications non lues s’afficheront ici.']
        : notificationListFilter === 'todo'
            ? ['Rien à faire pour le moment.', 'Les actions en attente s’afficheront ici.']
            : ['Aucune notification pour le moment.', 'Les messages, missions et devis apparaîtront ici.'];

    modal.innerHTML = `
        <div class="lyann-notif-sheet" role="dialog" aria-modal="true" aria-labelledby="lyannNotifTitle">
            <div class="lyann-notif-handle" aria-hidden="true"></div>
            <div class="lyann-notif-head">
                <div class="lyann-notif-head-row">
                    <h3 id="lyannNotifTitle">Notifications</h3>
                    ${unreadCount > 0 ? `<span class="lyann-notif-unread">${unreadCount} non lue${unreadCount > 1 ? 's' : ''}</span>` : ''}
                    <button type="button" id="closeNotificationsModalBtn" class="modal-close-btn" aria-label="Fermer"><i class="ph ph-x"></i></button>
                </div>
                <div class="lyann-notif-filters" role="tablist" aria-label="Filtrer les notifications">
                    <button type="button" data-notif-filter="all" aria-pressed="${notificationListFilter === 'all' ? 'true' : 'false'}">Toutes</button>
                    <button type="button" data-notif-filter="unread" aria-pressed="${notificationListFilter === 'unread' ? 'true' : 'false'}">Non lues</button>
                    <button type="button" data-notif-filter="todo" aria-pressed="${notificationListFilter === 'todo' ? 'true' : 'false'}">À faire</button>
                </div>
                ${unreadCount > 0 ? `<button type="button" id="btnMarkAllNotifsRead" class="lyann-notif-mark-all">Tout marquer comme lu</button>` : ''}
            </div>
            <div class="notifications-list lyann-notif-list">
                ${visible.length === 0 ? `
                    <div class="lyann-notif-empty">
                        <i class="ph ph-bell" aria-hidden="true"></i>
                        <p>${emptyCopy[0]}</p>
                        <span>${emptyCopy[1]}</span>
                    </div>
                ` : cards}
            </div>
        </div>
    `;

    const closeModal = () => {
        clearNotificationEscape();
        modal.classList.remove('active');
        if (typeof window.unlockBodyScroll === 'function') window.unlockBodyScroll();
        else document.body.style.overflow = '';
        updateHeaderNotificationBadge();
        window.setTimeout(() => {
            if (!modal.classList.contains('active')) modal.remove();
        }, 220);
    };
    lyannNotifEscapeHandler = (event) => {
        if (event.key === 'Escape') closeModal();
    };
    document.addEventListener('keydown', lyannNotifEscapeHandler);

    document.getElementById('closeNotificationsModalBtn')?.addEventListener('click', closeModal);
    modal.addEventListener('click', (e) => {
        if (e.target === modal) closeModal();
    });
    modal.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') closeModal();
    });

    modal.querySelectorAll('[data-lifecycle]').forEach(btn => {
        btn.addEventListener('click', async (event) => {
            event.preventDefault();
            event.stopPropagation();
            const client = window.LYANN_API_CLIENT || window.apiClient;
            const requestId = btn.dataset.requestId;
            const action = btn.dataset.lifecycle;
            if (!client?.applyRequestLifecycle || !requestId || !action) return;
            try {
                await client.applyRequestLifecycle(requestId, action);
                const notifId = btn.closest('.notif-item-card')?.getAttribute('data-notif-id');
                if (window.LyannNotificationEngine && notifId) {
                    window.LyannNotificationEngine.markAsRead(notifId, currentUserId);
                }
                const label = action === 'reopen' ? 'Annonce rouverte.' : (action === 'pause' ? 'Annonce laissée en pause.' : 'Elle se fermera à la date prévue.');
                if (window.NotificationService) window.NotificationService.showToast('success', label);
                closeModal();
            } catch (err) {
                if (window.lyannAlert) window.lyannAlert(err.message || 'Action impossible pour le moment.');
            }
        });
    });

    modal.querySelectorAll('[data-notif-filter]').forEach((button) => {
        button.addEventListener('click', () => {
            notificationListFilter = button.getAttribute('data-notif-filter') || 'all';
            renderNotificationsModal();
        });
    });

    document.getElementById('btnMarkAllNotifsRead')?.addEventListener('click', () => {
        if (window.LyannNotificationEngine) {
            window.LyannNotificationEngine.markAllAsRead(currentUserId);
            renderNotificationsModal();
            updateHeaderNotificationBadge();
        }
    });

    // Deep link action handler for item clicks
    modal.querySelectorAll('.notif-item-card').forEach(card => {
        card.addEventListener('keydown', (event) => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            card.click();
        });
        card.addEventListener('click', async () => {
            const notifId = card.getAttribute('data-notif-id');
            const entityType = card.getAttribute('data-entity-type');
            const entityId = card.getAttribute('data-entity-id');
            const nType = card.getAttribute('data-notif-type')
                || (window.LyannNotificationEngine?.getUserNotifications?.(currentUserId, currentUserId) || [])
                    .find((item) => String(item.id) === String(notifId))?.type;

            if (String(nType || '').indexOf('REMINDER_') === 0 && card.getAttribute('data-grouped') === '1') {
                closeModal();
                const userId = currentUserId;
                window.__lyannMissionAction = String(nType).replace(/^REMINDER_/, '').toLowerCase();
                window.__lyannMissionBucket = 'open';
                window.__lyannMissionQuery = '';
                const openMissions = window.openAccountModalSubView
                    ? window.openAccountModalSubView('activity')
                    : Promise.resolve();
                Promise.resolve(openMissions).then(() => {
                    if (typeof window.switchActivityTab === 'function') window.switchActivityTab('missions', userId);
                }).catch(() => {});
                return;
            }

            if (String(nType || '').indexOf('REMINDER_') === 0) {
                const requestId = card.getAttribute('data-request-id');
                const invitationId = card.getAttribute('data-invitation-id');
                const contactId = card.getAttribute('data-contact-id');
                closeModal();
                const openReminder = async () => {
                    if (contactId && window.LYANN_MESSAGING && typeof window.LYANN_MESSAGING.openConversation === 'function') {
                        try { await window.LYANN_MESSAGING.openConversation({ contactId, requestId: requestId || null }); } catch (_) {}
                    }
                    const surfaces = window.LYANN_MISSION_SURFACES;
                    if (surfaces && typeof surfaces.openDossier === 'function' && (requestId || invitationId)) {
                        try { await surfaces.openDossier({ requestId: requestId || null, invitationId: invitationId || null }); } catch (_) {}
                    }
                };
                openReminder();
                return;
            }

            if (nType === 'REQUEST_CLOSING') return;

            if (window.LyannNotificationEngine && notifId) {
                window.LyannNotificationEngine.markAsRead(notifId, currentUserId);
            }

            const notif = (window.LyannNotificationEngine?.getUserNotifications?.(currentUserId, currentUserId) || [])
                .find((item) => String(item.id) === String(notifId));

            if (entityType === 'request' && entityId && window.LyannNotificationEngine) {
                const oppState = window.LyannNotificationEngine.getOpportunityState(entityId, card.getAttribute('data-request-status') || 'ACTIVE');
                if (!oppState.available) {
                    closeModal();
                    if (typeof window.showLyanToast === 'function') window.showLyanToast(oppState.human_message, 'ℹ️');
                    else alert(oppState.human_message);
                    return;
                }
            }

            const notifTarget = notif || { type: nType, entity_type: entityType, entity_id: entityId };
            const result = typeof window.openLyannNotification === 'function'
                ? await window.openLyannNotification(notifTarget, { source: 'bell' })
                : { opened: await openNotificationTarget(notifTarget) };
            if ((result && (result.opened || result.announced)) || document.querySelector('.bokantaj-reveal-miss')) closeModal();
            else renderNotificationsModal();
        });
    });

    // Keep notifications above messaging / account chrome (portal to body + max z-index).
    if (modal.parentElement !== document.body) document.body.appendChild(modal);
    else document.body.appendChild(modal);
    modal.style.setProperty('z-index', '2147483002', 'important');
    modal.classList.add('active');
    if (!wasOpen) {
        if (typeof window.lockBodyScroll === 'function') window.lockBodyScroll();
        else document.body.style.overflow = 'hidden';
    }
}

function formatRelativeTime(isoString) {
    if (!isoString) return 'Récemment';
    const date = new Date(isoString);
    const now = new Date();
    const diffMin = Math.floor((now - date) / 60000);
    if (diffMin < 1) return 'À l\'instant';
    if (diffMin < 60) return `Il y a ${diffMin} min`;
    const diffHours = Math.floor(diffMin / 60);
    if (diffHours < 24) return `Il y a ${diffHours}h`;
    return date.toLocaleDateString('fr-FR');
}

function mountNotificationPreferenceControls() {
    document.querySelectorAll('#tab-acc-settings-sec .profile-section-card').forEach((card) => {
        const title = card.querySelector('.profile-section-title');
        if (!title || !/Notifications/.test(title.textContent || '')) return;
        if (card.querySelector('.lyann-pref-messages')) return;
        card.innerHTML = `
            <h4 class="profile-section-title">🔔 Notifications</h4>
            <p style="font-size:0.8rem;color:var(--text-muted);margin:0 0 12px;">Choisissez ce que LYANN vous signale dans l’application.</p>
            <label style="display:flex;align-items:center;gap:10px;font-size:0.88rem;margin-bottom:8px;">
                <input type="checkbox" class="lyann-pref-messages"> Messages reçus
            </label>
            <label style="display:flex;align-items:center;gap:10px;font-size:0.88rem;margin-bottom:8px;">
                <input type="checkbox" class="lyann-pref-matching"> Besoins qui correspondent à mes compétences
            </label>
            <label data-bokantaj-entry style="display:flex;align-items:center;gap:10px;font-size:0.88rem;">
                <input type="checkbox" class="lyann-pref-bokantaj"> Nouveaux lyann sur Bokantaj
            </label>
        `;
    });
    bindNotificationPreferenceControls();
}

function bindNotificationPreferenceControls() {
    const userId = window.LYANN_AUTH_STATE?.getSnapshot?.().userId || window.LYANN_CURRENT_USER?.id || null;
    const engine = window.LyannNotificationEngine;
    const prefs = engine && userId ? engine.getUserPreferences(userId) : null;
    const enabled = (key) => {
        const value = prefs?.[key];
        if (typeof value === 'boolean') return value;
        if (value && typeof value === 'object') return value.in_app !== false;
        return true;
    };
    const persistFrom = (root) => {
        if (!engine || !userId) return;
        const messages = root.querySelector('.lyann-pref-messages');
        const matching = root.querySelector('.lyann-pref-matching');
        const bokantaj = root.querySelector('.lyann-pref-bokantaj');
        if (!messages || !matching || !bokantaj) return;
        engine.updateUserPreferences(userId, userId, {
            messages: { in_app: messages.checked, push: messages.checked, email: messages.checked },
            matching_requests: { in_app: matching.checked },
            opportunities: { in_app: matching.checked, push: matching.checked, email: matching.checked },
            bokantaj: { in_app: bokantaj.checked },
            news: { in_app: bokantaj.checked, push: false, email: false }
        });
    };
    document.querySelectorAll('.lyann-pref-messages').forEach((input) => {
        const root = input.closest('.profile-section-card, .account-group-box, section') || input.parentElement;
        const matching = root.querySelector('.lyann-pref-matching');
        const bokantaj = root.querySelector('.lyann-pref-bokantaj');
        input.checked = enabled('messages');
        if (matching) matching.checked = enabled('matching_requests') && enabled('opportunities');
        if (bokantaj) bokantaj.checked = enabled('bokantaj') && enabled('news');
        [input, matching, bokantaj].filter(Boolean).forEach((el) => {
            el.onchange = () => persistFrom(root);
        });
    });
}

async function syncLyannNotificationsFromServer() {
    const userId = window.LYANN_AUTH_STATE?.getSnapshot?.().userId || null;
    const client = window.LYANN_API_CLIENT || window.apiClient;
    if (client?.getSupportUserId) {
        try { await client.getSupportUserId(); } catch (_) {}
    }
    if (userId && window.LyannNotificationEngine?.hydrateFromServer) {
        await window.LyannNotificationEngine.hydrateFromServer(userId);
    }
    updateHeaderNotificationBadge();
    bindNotificationPreferenceControls();
}

let lyannNotificationChannel = null;
let lyannNotificationPoll = null;
let lyannNotificationChannelLive = false;
const notificationRealtimeSlot = window.LYANN_REALTIME_SESSION
    ? window.LYANN_REALTIME_SESSION.createRealtimeSlot()
    : null;

async function stopLyannNotificationLiveFeed() {
    const client = window.LYANN_API_CLIENT || window.apiClient;
    lyannNotificationChannel = null;
    lyannNotificationChannelLive = false;
    window.LYANN_NOTIFICATION_LIVE = false;
    if (lyannNotificationPoll) {
        clearInterval(lyannNotificationPoll);
        lyannNotificationPoll = null;
    }
    if (notificationRealtimeSlot) {
        await notificationRealtimeSlot.release((channel) => (
            client?.supabase?.removeChannel ? client.supabase.removeChannel(channel) : null
        ));
        return;
    }
}

async function startLyannNotificationLiveFeed(options) {
    const userId = window.LYANN_AUTH_STATE?.getSnapshot?.().userId || null;
    const client = window.LYANN_API_CLIENT || window.apiClient;
    const generation = notificationRealtimeSlot
        ? await notificationRealtimeSlot.release((channel) => (
            client?.supabase?.removeChannel ? client.supabase.removeChannel(channel) : null
        ), options)
        : 0;
    if (lyannNotificationPoll) {
        clearInterval(lyannNotificationPoll);
        lyannNotificationPoll = null;
    }
    lyannNotificationChannelLive = false;
    window.LYANN_NOTIFICATION_LIVE = false;
    if (!userId || !client?.supabase) return;
    if (notificationRealtimeSlot && notificationRealtimeSlot.generation() !== generation) return;

    const channel = client.supabase
        .channel('lyann-user-notifications')
        .on('postgres_changes', {
            event: 'INSERT',
            schema: 'public',
            table: 'notifications',
            filter: `user_id=eq.${userId}`
        }, (payload) => {
            const row = payload.new;
            if (window.LyannNotificationEngine?.ingestServerNotification) {
                window.LyannNotificationEngine.ingestServerNotification(row, userId, { chime: true });
            }
            const policy = window.LYANN_DEAL_NOTIFICATION_POLICY;
            const activeId = window.LYANN_ACTIVE_CHAT_CONTACT?.id || window.LYANN_ACTIVE_CHAT_CONTACT?.contactId;
            if (policy?.shouldRefreshOpenDeal?.(row, activeId)) {
                window.refreshDealContext?.('notif-deal');
            }
            updateHeaderNotificationBadge();
        });
    lyannNotificationChannel = channel;
    if (notificationRealtimeSlot) notificationRealtimeSlot.hold(channel);
    let notificationJoined = false;
    channel.subscribe((status) => {
        if (notificationRealtimeSlot && notificationRealtimeSlot.current() !== channel) return;
        if (status === 'SUBSCRIBED') {
            notificationJoined = true;
            lyannNotificationChannelLive = true;
            window.LYANN_NOTIFICATION_LIVE = true;
            if (notificationRealtimeSlot) notificationRealtimeSlot.markHealthy();
            return;
        }
        lyannNotificationChannelLive = false;
        window.LYANN_NOTIFICATION_LIVE = false;
        if (status === 'CLOSED' && !notificationJoined) return;
        if (status !== 'CHANNEL_ERROR' && status !== 'TIMED_OUT' && status !== 'CLOSED') return;
        if (!notificationRealtimeSlot) return;
        notificationRealtimeSlot.scheduleRetry(() => {
            if (window.LYANN_AUTH_STATE?.getSnapshot?.().userId !== userId) return;
            return startLyannNotificationLiveFeed({ keepAttempt: true });
        });
    });

    // Realtime is the primary path; the poll only covers a channel that is down.
    lyannNotificationPoll = setInterval(() => {
        if (document.hidden || lyannNotificationChannelLive) return;
        hydrateLyannNotifications(userId);
    }, 30000);
}

function hydrateLyannNotifications(userId) {
    if (!userId || !window.LyannNotificationEngine?.hydrateFromServer) return;
    window.LyannNotificationEngine.hydrateFromServer(userId).then(() => updateHeaderNotificationBadge({ messages: false }));
}

function unlockLyannNotificationSound() {
    window.LyannNotificationEngine?.primeNotificationSound?.();
}

// auth-state.js publishes 'lyann:auth-state' on window: a listener on document
// never receives it, so the hydrate and the live feed would not start at load.
let lyannNotificationBootUser = null;
function applyNotificationAuthState(authenticated, userId) {
    mountNotificationPreferenceControls();
    if (authenticated) {
        const key = userId || '';
        const alreadyBooting = lyannNotificationBootUser === key && (lyannNotificationChannel || lyannNotificationBootPending);
        if (alreadyBooting) return;
        lyannNotificationBootUser = key;
        lyannNotificationBootPending = true;
        syncLyannNotificationsFromServer()
            .then(() => startLyannNotificationLiveFeed())
            .catch(() => {})
            .finally(() => { lyannNotificationBootPending = false; });
    } else {
        lyannNotificationBootUser = null;
        void stopLyannNotificationLiveFeed();
    }
}
let lyannNotificationBootPending = false;
window.addEventListener('lyann:auth-state', (event) => {
    applyNotificationAuthState(event.detail?.authenticated === true, event.detail?.userId || null);
});
{
    // The auth state may already be published when this script runs.
    const initial = window.LYANN_AUTH_STATE?.getSnapshot?.();
    if (initial?.authenticated === true && initial.userId) applyNotificationAuthState(true, initial.userId);
}
document.addEventListener('lyann_notifications_updated', () => updateHeaderNotificationBadge());
window.addEventListener('focus', () => updateHeaderNotificationBadge({ messages: false }));
document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    // Badge only on tab return — hydrate is silent (no notification chime).
    updateHeaderNotificationBadge();
    const userId = window.LYANN_AUTH_STATE?.getSnapshot?.().userId || null;
    hydrateLyannNotifications(userId);
    if (userId && !lyannNotificationChannelLive && notificationRealtimeSlot && !notificationRealtimeSlot.hasRetry()) {
        void startLyannNotificationLiveFeed();
    }
});
document.addEventListener('pointerdown', unlockLyannNotificationSound, { once: true, capture: true });
document.addEventListener('keydown', unlockLyannNotificationSound, { once: true, capture: true });
if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', mountNotificationPreferenceControls);
} else {
    mountNotificationPreferenceControls();
}
