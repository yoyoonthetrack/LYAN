/* ==========================================================================
   LYANN DOM — UNIFIED ADMIN AUTH CONTROLLER & STATE MACHINE
   ========================================================================== */

let authCheckInProgress = false;
let authCheckQueued = null;

function adminPermissionsFromMe(meData) {
    if (meData && (meData.is_owner || meData.role === 'OWNER' || meData.role === 'SUPER_ADMIN')) return ['*'];
    return Array.isArray(meData && meData.permissions) ? meData.permissions.filter((code) => typeof code === 'string') : [];
}
window.AUTH_STATE = "LOADING";
window.currentAdminUser = null;
window.adminDataLoaded = false;
let editorialCollectInFlight = false;

window.adminEscape = function(value) {
    return String(value ?? '').replace(/[&<>"']/g, (char) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[char]));
};

window.adminShowOutcome = function(message, isError) {
    const text = String(message || '').trim();
    if (!text) return;
    if (typeof window.showModNotice === 'function' && document.getElementById('modNotice')) {
        window.showModNotice(text, !!isError);
    }
    let bar = document.getElementById('adminGlobalNotice');
    if (!bar) {
        bar = document.createElement('p');
        bar.id = 'adminGlobalNotice';
        bar.className = 'admin-global-notice';
        const header = document.querySelector('.admin-header');
        if (header) header.insertAdjacentElement('afterend', bar);
        else document.body.prepend(bar);
    }
    bar.hidden = false;
    bar.textContent = text;
    bar.classList.toggle('is-error', !!isError);
};

window.adminMarkUnavailable = function(el, reason) {
    if (!el) return;
    const why = String(reason || 'Fonction non branchée. Aucun changement n’est effectué.');
    el.setAttribute('data-unavailable', why);
    el.setAttribute('title', why);
    el.setAttribute('aria-disabled', 'true');
    if ('disabled' in el) el.disabled = true;
    el.classList.add('is-unavailable');
    el.removeAttribute('onclick');
};

window.adminMarkWired = function(el) {
    if (el) el.setAttribute('data-admin-wired', '1');
};

window.adminSealDeadControls = function(root) {
    const scope = root || document;
    scope.querySelectorAll('button, [role="button"], a.admin-nav-item, .chip-btn, .mod-tab, input[type="submit"], .admin-icon-btn').forEach((el) => {
        if (el.closest('#adminLoginView, #adminAuthLoadingView')) return;
        if (el.hasAttribute('data-unavailable')) return;
        const onclick = el.getAttribute('onclick') || '';
        if (/alert\s*\(\s*['"`]🎁|Abonnement Pro offert à cet utilisateur avec succès/i.test(onclick)
            || /alert\s*\(\s*['"`]Fonction indisponible/i.test(onclick)
            || /alert\s*\(\s*['"`]Signalement classé sans suite/i.test(onclick)) {
            window.adminMarkUnavailable(el, 'Cette action n’est pas branchée. Aucun changement n’est effectué.');
            return;
        }
        if (el.hasAttribute('data-admin-wired') || el.matches('[data-section], [data-mod-tab], .admin-modal-close, .admin-context-tab')) {
            window.adminMarkWired(el);
            return;
        }
        if (onclick) {
            window.adminMarkWired(el);
            return;
        }
        if (el.disabled && (el.title || el.textContent)) {
            el.setAttribute('data-unavailable', el.title || String(el.textContent || '').trim());
            return;
        }
        if (el.id) {
            window.adminMarkWired(el);
            return;
        }
        if (!el.disabled && !onclick && !el.matches('[data-section], [data-mod-tab], .admin-modal-close, .admin-context-tab, .command-palette-item')) {
            window.adminMarkUnavailable(el, 'Contrôle non branché. Aucune action n’est exécutée.');
        }
    });
};

window.fetchWithAdminAuth = async function(url, options = {}) {
    const headers = Object.assign({}, options.headers || {});
    let token = '';
    if (window.LYANN_API_CLIENT && typeof window.LYANN_API_CLIENT.getSession === 'function') {
        try {
            const { data: sData } = await window.LYANN_API_CLIENT.getSession();
            token = sData?.session?.access_token || '';
        } catch (_) {}
    }
    if (!token && window.currentAdminUser && window.currentAdminUser.token) {
        token = window.currentAdminUser.token;
    }
    if (token) {
        headers.Authorization = `Bearer ${token}`;
        if (window.currentAdminUser) window.currentAdminUser.token = token;
    }
    // Dans l'application, un fetch vers le backend HTTP est bloqué. Le client
    // passe déjà par le pont natif : le back-office utilise le même chemin.
    if (typeof url === 'string' && url.startsWith('/v1/') && typeof window.lyannBackendFetch === 'function') {
        return window.lyannBackendFetch(url, { ...options, headers });
    }
    return fetch(url, { ...options, headers });
};

document.addEventListener('click', (event) => {
    if (event.target && event.target.closest && event.target.closest('#btnRunModerationOnce')) {
        window.fetchWithAdminAuth('/v1/admin/ops/moderation/run-once', { method: 'POST' }).catch(() => {});
    }
    const collectBtn = event.target && event.target.closest && event.target.closest('#editorialCollectBtn');
    if (!collectBtn || collectBtn.disabled || collectBtn.dataset.collectLock === '1') return;
    collectBtn.dataset.collectLock = '1';
    collectBtn.disabled = true;
    if (typeof window.runEditorialCollect === 'function') {
        window.runEditorialCollect().catch((err) => {
            const notice = document.getElementById('editorialNotice');
            if (notice) notice.textContent = err.message || 'Erreur serveur.';
        });
    }
});

window.runEditorialCollect = async function() {
    const button = document.getElementById('editorialCollectBtn');
    const notice = document.getElementById('editorialNotice');
    if (editorialCollectInFlight) return { success: true, skipped: 'in-flight', created: [] };
    editorialCollectInFlight = true;
    if (button) button.disabled = true;
    try {
        const res = await window.fetchWithAdminAuth('/v1/admin/editorial/collect', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: '{}'
        });
        const report = await res.json().catch(() => ({}));
        if (!res.ok || report.success === false) {
            const code = report && report.code;
            const message = (res.status === 401 || code === 'ADMIN_TOKEN_INVALID' || code === 'ADMIN_AUTH_REQUIRED')
                ? 'Session expirée.'
                : (report.error || 'Erreur serveur.');
            if (notice) notice.textContent = message;
            throw new Error(message);
        }
        const created = (report.created || []).length;
        if (notice) {
            notice.textContent = created
                ? `${created} proposition(s) générée(s).`
                : (report.error || 'Aucun contenu fiable disponible pour cette passe.');
        }
        if (typeof window.openEditorialDesk === 'function') {
            await window.openEditorialDesk();
        } else {
            const hist = document.getElementById('editorialHistory');
            const botsRes = await window.fetchWithAdminAuth('/v1/admin/editorial/bots');
            const bots = await botsRes.json().catch(() => ({}));
            if (hist && bots.history) {
                hist.innerHTML = '<p>Historique des collectes</p>' + (bots.history || []).map((row) =>
                    `<p>${window.adminEscape(row.event_type || '')} — ${window.adminEscape(row.description || '')}</p>`
                ).join('');
            }
        }
        return report;
    } finally {
        editorialCollectInFlight = false;
        if (button) {
            button.disabled = false;
            delete button.dataset.collectLock;
        }
    }
};

window.hydrateAdminSection = async function(sectionId) {
    const esc = window.adminEscape;
    const putRows = (tbodyId, html) => {
        const tbody = document.getElementById(tbodyId);
        if (tbody) tbody.innerHTML = html;
    };
    if (sectionId === 'sec-maison') {
        const res = await window.fetchWithAdminAuth('/v1/admin/maison/profiles');
        const data = await res.json().catch(() => ({}));
        const list = document.getElementById('maisonRosterList');
        if (list) {
            list.innerHTML = (data.profiles || []).map((p) =>
                `<button type="button" class="maison-profile-btn" data-maison-id="${esc(p.id)}"><strong>${esc(p.first_name || '')} ${esc(p.last_name || '')}</strong></button>`
            ).join('');
        }
        return data;
    }
    if (sectionId === 'sec-users') {
        const res = await window.fetchWithAdminAuth('/v1/admin/ops?resource=users');
        const data = await res.json().catch(() => ({}));
        putRows('usersAdminTableBody', (data.rows || []).map((row) => `<tr><td>${esc(row.first_name || '')} ${esc(row.last_name || '')}</td><td>${esc(row.email || '')}</td></tr>`).join(''));
        return data;
    }
    if (sectionId === 'sec-feature-flags') {
        const res = await window.fetchWithAdminAuth('/v1/admin/ops?resource=feature-flags');
        const data = await res.json().catch(() => ({}));
        putRows('featureFlagsTableBody', (data.rows || []).map((row) => `<tr><td>${esc(row.key || row.name || '')}</td></tr>`).join(''));
        return data;
    }
    if (sectionId === 'sec-content') {
        if (typeof window.loadAdminModerationCenter === 'function') {
            return window.loadAdminModerationCenter();
        }
        const res = await window.fetchWithAdminAuth('/v1/admin/ops/moderation');
        const data = await res.json().catch(() => ({}));
        putRows('adminModerationQueueBody', (data.posts || []).map((row) => `<tr><td>${esc(row.excerpt || row.id)}</td></tr>`).join(''));
        return data;
    }
    return null;
};

window.adminSaveSystemSetting = async function(key, value) {
    const res = await window.fetchWithAdminAuth('/v1/admin/system/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ [key]: value })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) {
        throw new Error(data.error || 'Paramètre non enregistré.');
    }
    return data;
};

window.adminSaveMissionCap = async function(event) {
    if (event && event.preventDefault) event.preventDefault();
    const input = document.getElementById('adminMissionCapInput');
    const status = document.getElementById('adminMissionCapStatus');
    const amount = Number(input && input.value);
    if (!Number.isFinite(amount) || amount < 1 || amount > 100000) {
        if (status) status.textContent = 'Indiquez un plafond entre 1 € et 100 000 €.';
        return;
    }
    try {
        await window.adminSaveSystemSetting('mission_prestation_cap_eur', Math.round(amount * 100) / 100);
        if (status) status.textContent = 'Plafond enregistré. Les devis déjà acceptés ne changent pas.';
    } catch (err) {
        if (status) status.textContent = (err && err.message) || 'Le plafond n’a pas été enregistré.';
    }
};

document.addEventListener('DOMContentLoaded', () => {
    const missionCapForm = document.getElementById('adminMissionCapForm');
    if (missionCapForm && missionCapForm.dataset.bound !== '1') {
        missionCapForm.dataset.bound = '1';
        missionCapForm.addEventListener('submit', window.adminSaveMissionCap);
    }
});

function updateAdminHeaderProfile(profile) {
    if (!profile) profile = { username: 'Administrateur', role: 'ADMIN', isOwner: true };
    const headerUserEl = document.getElementById('adminHeaderUsernameText');
    if (headerUserEl) {
        const crownIcon = profile.isOwner ? ' <i class="ph-fill ph-crown" style="color: #E5B345;"></i>' : '';
        headerUserEl.innerHTML = window.adminEscape(profile.username || 'Administrateur') + crownIcon;
    }

    const headerRoleEl = document.getElementById('adminHeaderUserRole');
    if (headerRoleEl) {
        const roleLabel = profile.role ? profile.role.toUpperCase() : 'ADMIN';
        const ownerLabel = profile.isOwner ? 'Owner (Droits Absolus)' : 'Membre Équipe';
        headerRoleEl.textContent = `${roleLabel} • ${ownerLabel}`;
    }

    const welcomeUserEl = document.getElementById('adminWelcomeUsername');
    if (welcomeUserEl) {
        welcomeUserEl.textContent = profile.username || 'Administrateur';
    }

    const tableOwnerNameEl = document.getElementById('adminTableOwnerName');
    if (tableOwnerNameEl && profile.username) {
        tableOwnerNameEl.textContent = profile.username;
    }

    const tableOwnerHandleEl = document.getElementById('adminTableOwnerHandle');
    if (tableOwnerHandleEl && profile.username) {
        tableOwnerHandleEl.textContent = profile.username;
    }
}

function showLoginAlert(type, message) {
    const banner = document.getElementById('loginAlertBanner');
    const icon = document.getElementById('loginAlertIcon');
    const msg = document.getElementById('loginAlertMessage');
    if (!banner || !icon || !msg) return;

    banner.className = `admin-alert-banner ${type}`;
    icon.className = type === 'error' ? 'ph-bold ph-warning-circle' : 'ph-bold ph-check-circle';
    msg.textContent = message;
    banner.style.display = 'flex';
}

function hideLoginAlert() {
    const banner = document.getElementById('loginAlertBanner');
    if (banner) banner.style.display = 'none';
}

function togglePasswordVisibility() {
    const passInput = document.getElementById('adminPassword');
    const toggleIcon = document.getElementById('togglePassIcon');
    if (passInput && toggleIcon) {
        if (passInput.type === 'password') {
            passInput.type = 'text';
            toggleIcon.className = 'ph-bold ph-eye-slash';
        } else {
            passInput.type = 'password';
            toggleIcon.className = 'ph-bold ph-eye';
        }
    }
}

window.handleForgotPassword = function() {
    const emailInput = document.getElementById('adminEmail');
    const email = emailInput ? emailInput.value.trim() : '';
    if (!email) {
        showLoginAlert('error', 'Veuillez saisir votre email administrateur pour réinitialiser votre mot de passe.');
        return;
    }
    if (window.LYANN_API_CLIENT && typeof window.LYANN_API_CLIENT.resetPassword === 'function') {
        window.LYANN_API_CLIENT.resetPassword(email)
            .then(() => showLoginAlert('success', 'Un lien de réinitialisation de mot de passe a été envoyé à votre adresse email.'))
            .catch(err => showLoginAlert('error', err.message || 'Erreur lors de l\'envoi du lien de réinitialisation.'));
    } else {
        showLoginAlert('error', 'Réinitialisation de mot de passe non disponible dans cet environnement.');
    }
};

window.forceAdminLogout = async function() {
    console.log("🔒 Execution de la deconnexion forcee du Back-Office...");
    try {
        if (window.LYANN_API_CLIENT && typeof window.LYANN_API_CLIENT.signOut === 'function') {
            await window.LYANN_API_CLIENT.signOut();
        }
    } catch (e) {
        console.warn("Avertissement signOut Supabase:", e);
    }

    try {
        localStorage.clear();
        sessionStorage.clear();
        document.cookie.split(";").forEach(function(c) {
            document.cookie = c.replace(/^ +/, "").replace(/=.*/, "=;expires=" + new Date().toUTCString() + ";path=/");
        });
    } catch (e) {
        console.warn("Avertissement nettoyage storage:", e);
    }

    window.currentAdminUser = null;
    window.adminDataLoaded = false;
    window.adminAuxLoaded = false;

    const loadingView = document.getElementById('adminAuthLoadingView');
    const loginView = document.getElementById('adminLoginView');
    const shellView = document.getElementById('adminShellView');
    if (loadingView) loadingView.style.display = 'none';
    if (shellView) shellView.style.display = 'none';
    if (loginView) loginView.style.display = 'flex';
    window.AUTH_STATE = 'UNAUTHENTICATED';
    showLoginAlert('success', '🔒 Vous avez été déconnecté en toute sécurité.');
};

window.runAdminAuthCheck = async function(reason = 'BOOT') {
    if (authCheckInProgress) {
        authCheckQueued = reason;
        console.log(`[AUTH ENGINE] Verification deja en cours, reprise demandee (${reason}).`);
        return;
    }
    authCheckInProgress = true;
    console.log(`[AUTH ENGINE] Startup check (${reason}) - Current State: ${window.AUTH_STATE}`);

    const loadingView = document.getElementById('adminAuthLoadingView');
    const loginView = document.getElementById('adminLoginView');
    const shellView = document.getElementById('adminShellView');
    const retryContainer = document.getElementById('adminRetryContainer');

    function setViewState(state, extraMsg = null) {
        window.AUTH_STATE = state;
        console.log(`[AUTH ENGINE] State Transition -> ${state}`);

        if (state === 'LOADING') {
            if (loadingView) loadingView.style.display = 'flex';
            if (loginView) loginView.style.display = 'none';
            if (shellView) shellView.style.display = 'none';
            if (retryContainer) retryContainer.style.display = 'none';
        } else if (state === 'AUTHORIZED') {
            if (loadingView) loadingView.style.display = 'none';
            if (loginView) loginView.style.display = 'none';
            if (shellView) shellView.style.display = 'flex';
            if (retryContainer) retryContainer.style.display = 'none';
            if (typeof window.adminOnAuthorized === 'function') window.adminOnAuthorized();
        } else if (state === 'UNAUTHENTICATED' || state === 'FORBIDDEN' || state === 'ERROR') {
            if (loadingView) loadingView.style.display = 'none';
            if (shellView) shellView.style.display = 'none';
            if (loginView) loginView.style.display = 'flex';

            if (state === 'FORBIDDEN') {
                showLoginAlert('error', extraMsg || "🚫 Accès refusé : Ce compte n'est pas autorisé à accéder au Back-Office LYANN.");
                if (retryContainer) retryContainer.style.display = 'none';
            } else if (state === 'ERROR') {
                showLoginAlert('error', extraMsg || "⚠️ Impossible de vérifier votre accès pour le moment. Réessayez.");
                if (retryContainer) retryContainer.style.display = 'block';
            } else {
                if (retryContainer) retryContainer.style.display = 'none';
            }
        }
    }

    try {
        if (!window.LYANN_API_CLIENT || !window.LYANN_API_CLIENT.supabase) {
            console.warn("[AUTH ENGINE] Supabase client non pret.");
            setViewState('UNAUTHENTICATED');
            return;
        }

        let sData = null;
        let sErr = null;
        try {
            const sessionResult = await Promise.race([
                window.LYANN_API_CLIENT.getSession(),
                new Promise((_, reject) => setTimeout(() => reject(new Error('auth-timeout')), 8000))
            ]);
            sData = sessionResult.data;
            sErr = sessionResult.error;
        } catch (waitErr) {
            console.warn("[AUTH ENGINE] Session timeout or failure:", waitErr);
            setViewState('ERROR', 'La vérification de session a pris trop de temps. Réessayez.');
            return;
        }

        if (sErr) {
            console.warn("[AUTH ENGINE] Erreur getSession:", sErr);
            setViewState('UNAUTHENTICATED');
            return;
        }

        const session = sData?.session;

        if (!session || !session.access_token) {
            console.log("[AUTH ENGINE] Aucune session active -> UNAUTHENTICATED");
            setViewState('UNAUTHENTICATED');
            return;
        }

        const token = session.access_token;
        console.log(`[AUTH ENGINE] Session trouvee. Interrogation /v1/admin/me...`);

        let meRes;
        try {
            meRes = await window.fetchWithAdminAuth('/v1/admin/me');
        } catch (netErr) {
            console.error("[AUTH ENGINE] Network error on /v1/admin/me:", netErr);
            setViewState('ERROR', "⚠️ Impossible de contacter le serveur d'administration. Problème réseau temporaire.");
            return;
        }

        if (meRes.ok) {
            const meData = await meRes.json();
            if (meData.success) {
                const adminProfile = {
                    userId: meData.user_id,
                    username: session.user.email,
                    fullName: session.user.email,
                    role: meData.role,
                    isOwner: meData.is_owner,
                    token: token,
                    permissions: adminPermissionsFromMe(meData)
                };
                window.currentAdminUser = adminProfile;
                updateAdminHeaderProfile(adminProfile);
                setViewState('AUTHORIZED');

                if (typeof loadAdminRealData === 'function' && !window.adminDataLoaded) {
                    window.adminDataLoaded = true;
                    loadAdminRealData();
                }
                if (window.location.hash === '#comptes-editoriaux') {
                    document.querySelector('.admin-nav-item[data-section="sec-editorial"]')?.click();
                }
                return;
            }
        }

        if (meRes.status === 401) {
            console.warn("[AUTH ENGINE] 401 - Tentative de refresh token...");
            const { data: refreshData } = await window.LYANN_API_CLIENT.supabase.auth.refreshSession();
            if (refreshData?.session?.access_token) {
                const newToken = refreshData.session.access_token;
                const meResRetry = await window.fetchWithAdminAuth('/v1/admin/me');
                if (meResRetry.ok) {
                    const meDataRetry = await meResRetry.json();
                    if (meDataRetry.success) {
                        const adminProfile = {
                            userId: meDataRetry.user_id,
                            username: refreshData.session.user.email,
                            fullName: refreshData.session.user.email,
                            role: meDataRetry.role,
                            isOwner: meDataRetry.is_owner,
                            token: newToken,
                            permissions: adminPermissionsFromMe(meDataRetry)
                        };
                        window.currentAdminUser = adminProfile;
                        updateAdminHeaderProfile(adminProfile);
                        setViewState('AUTHORIZED');

                        if (typeof loadAdminRealData === 'function' && !window.adminDataLoaded) {
                            window.adminDataLoaded = true;
                            loadAdminRealData();
                        }
                        if (window.location.hash === '#comptes-editoriaux') {
                            document.querySelector('.admin-nav-item[data-section="sec-editorial"]')?.click();
                        }
                        return;
                    }
                }
            }

            await window.LYANN_API_CLIENT.signOut();
            setViewState('UNAUTHENTICATED');
            return;
        }

        if (meRes.status === 403) {
            console.warn("[AUTH ENGINE] 403 Forbidden");
            await window.LYANN_API_CLIENT.signOut();
            setViewState('FORBIDDEN', "🚫 Accès refusé : Ce compte n'est pas autorisé à accéder au Back-Office LYANN.");
            return;
        }

        setViewState('ERROR', `Erreur serveur (${meRes.status}).`);

    } catch (e) {
        console.error("[AUTH ENGINE] Fatal error in auth check:", e);
        setViewState('ERROR', "Erreur inattendue lors de la vérification de session.");
    } finally {
        authCheckInProgress = false;
        const queued = authCheckQueued;
        authCheckQueued = null;
        if (queued) void window.runAdminAuthCheck(queued);
    }
};

window.handleInlineAdminLogin = async function(event) {
    if (event) event.preventDefault();
    hideLoginAlert();

    const emailInput = document.getElementById('adminEmail');
    const passwordInput = document.getElementById('adminPassword');
    const submitBtn = document.getElementById('btnAdminSubmit');
    const submitText = document.getElementById('btnSubmitText');
    const submitIcon = document.getElementById('btnSubmitIcon');

    if (!emailInput || !passwordInput) return;

    const email = emailInput.value.trim();
    const password = passwordInput.value.trim();

    if (!email || !password) {
        showLoginAlert('error', 'Veuillez saisir votre email et votre mot de passe administrateur.');
        return;
    }

    if (submitBtn) submitBtn.disabled = true;
    if (submitText) submitText.textContent = 'Vérification des accreditations...';
    if (submitIcon) submitIcon.className = 'ph-bold ph-spinner spinner-icon';

    try {
        if (!window.LYANN_API_CLIENT) throw new Error("Client API non disponible.");

        const authResult = await window.LYANN_API_CLIENT.login(email, password);
        if (authResult.error) {
            let errMsg = authResult.error.message || "Identifiants incorrects.";
            if (errMsg.includes('Invalid login credentials')) {
                errMsg = "Email ou mot de passe incorrect. Veuillez vérifier vos identifiants.";
            }
            throw new Error(errMsg);
        }

        await window.runAdminAuthCheck('FORM_SUBMIT');

    } catch (err) {
        console.error("[LOGIN] Login error:", err);
        showLoginAlert('error', err.message || "Erreur lors de la connexion.");
    } finally {
        if (submitBtn) submitBtn.disabled = false;
        if (submitText) submitText.textContent = 'Se Connecter au Back-Office';
        if (submitIcon) submitIcon.className = 'ph-bold ph-arrow-right';
    }
};

// Connexion Google du Back-Office. Google ne donne aucun droit : au retour, runAdminAuthCheck interroge /v1/admin/me,
// qui lit admin_members côté serveur (jamais profiles.role) et ferme la session si le compte n'y figure pas.
window.handleAdminGoogleLogin = async function() {
    hideLoginAlert();
    const button = document.getElementById('btnAdminGoogle');
    const label = document.getElementById('btnAdminGoogleText');
    const restore = () => {
        if (button) button.disabled = false;
        if (label) label.textContent = 'Se connecter avec Google';
    };
    if (button) button.disabled = true;
    if (label) label.textContent = 'Redirection vers Google…';
    try {
        const supabase = window.LYANN_API_CLIENT && window.LYANN_API_CLIENT.supabase;
        if (!supabase || !supabase.auth || typeof supabase.auth.signInWithOAuth !== 'function') {
            throw new Error('Client de connexion non disponible.');
        }
        const { error } = await supabase.auth.signInWithOAuth({
            provider: 'google',
            options: {
                redirectTo: window.location.origin + window.location.pathname,
                queryParams: { prompt: 'select_account' }
            }
        });
        if (error) throw error;
        // Succès : le navigateur quitte la page pour Google ; le bouton reste bloqué jusqu'à ce départ.
    } catch (err) {
        console.error('[LOGIN] Google login error:', err);
        showLoginAlert('error', 'Connexion Google impossible pour le moment. Réessayez.');
        restore();
    }
};

document.addEventListener('DOMContentLoaded', async () => {
    // Check URL params for logout
    const urlParams = new URLSearchParams(window.location.search);
    if (urlParams.get('action') === 'logout' || urlParams.get('logout') === 'true') {
        await window.forceAdminLogout();
        return;
    }

    // Attach onAuthStateChange listener ONCE
    try {
    if (window.LYANN_API_CLIENT && window.LYANN_API_CLIENT.supabase) {
        window.LYANN_API_CLIENT.supabase.auth.onAuthStateChange(async (event, session) => {
            console.log(`[AUTH ENGINE] Event onAuthStateChange: ${event}`);

            if (event === 'TOKEN_REFRESHED') {
                if (session?.access_token && window.currentAdminUser) {
                    window.currentAdminUser.token = session.access_token;
                }
                return;
            }

            if (event === 'SIGNED_OUT') {
                window.currentAdminUser = null;
                window.adminDataLoaded = false;
                window.adminAuxLoaded = false;
                const loadingView = document.getElementById('adminAuthLoadingView');
                const loginView = document.getElementById('adminLoginView');
                const shellView = document.getElementById('adminShellView');
                if (loadingView) loadingView.style.display = 'none';
                if (shellView) shellView.style.display = 'none';
                if (loginView) loginView.style.display = 'flex';
                window.AUTH_STATE = 'UNAUTHENTICATED';
                return;
            }

            if (event === 'SIGNED_IN') {
                if (window.AUTH_STATE === 'AUTHORIZED') return;
                window.runAdminAuthCheck('SIGNED_IN_EVENT');
            }
        });
    }
    } catch (clientErr) {
        console.warn('[ADMIN BOOT] Client auth indisponible.', clientErr);
    }

    window.checkAdminPermission = function(permissionCode) {
        if (!window.currentAdminUser) return false;
        const permissions = window.currentAdminUser.permissions || [];
        if (window.currentAdminUser.isOwner || permissions.includes('*')) {
            return true;
        }
        return permissions.includes(permissionCode);
    };

    window.adminSaveSystemSetting = async function(key, value) {
        const res = await window.fetchWithAdminAuth('/v1/admin/system/settings', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ [key]: value })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) {
            throw new Error(data.error || 'Paramètre non enregistré.');
        }
        return data;
    };

    // Run initial auth check
    window.runAdminAuthCheck('DOMContentLoaded');

    try {

    function recordAdminAuditLog(action, moduleName, resourceType, resourceId, accessReason = null, oldVals = null, newVals = null) {
        const username = window.currentAdminUser?.username || 'Administrateur';
        const role = window.currentAdminUser?.role || 'ADMIN';
        if (window.LYANN_API_CLIENT && typeof window.LYANN_API_CLIENT.logAuditAction === 'function') {
            window.LYANN_API_CLIENT.logAuditAction(
                username,
                action,
                moduleName,
                resourceType,
                resourceId,
                accessReason,
                oldVals,
                newVals
            );
        }

        // Prepend to audit log table if visible
        const auditTableBody = document.querySelector('#auditLogsAdminTable tbody');
        if (auditTableBody) {
            const tr = document.createElement('tr');
            const nowStr = new Date().toLocaleString('fr-FR');
            tr.innerHTML = `
                <td style="font-family: var(--admin-font-mono);">${window.adminEscape(nowStr)}</td>
                <td><strong style="color: var(--admin-brand-yellow);">${window.adminEscape(username)} (${window.adminEscape(role)})</strong></td>
                <td><span class="status-badge verified">${window.adminEscape(action)}</span></td>
                <td>${window.adminEscape(moduleName)}</td>
                <td>${window.adminEscape(resourceType)} (${window.adminEscape(resourceId || 'N/A')})</td>
                <td>${window.adminEscape(accessReason || 'Action administrative validée')}</td>
            `;
            auditTableBody.insertBefore(tr, auditTableBody.firstChild);
        }
    }
    window.recordAdminAuditLog = recordAdminAuditLog;

    // Le journal de début de session est écrit une fois la connexion autorisée (voir window.adminOnAuthorized) :
    // avant, il partait dès le chargement et recevait un 401 pour un visiteur non connecté.

    // --------------------------------------------------------------------------
    // 0.B COMMAND PALETTE (⌘ K / CTRL + K)
    // --------------------------------------------------------------------------
    const cmdPaletteModal = document.getElementById('adminCommandPaletteModal');
    const cmdPaletteInput = document.getElementById('commandPaletteInput');
    const openCmdBtn = document.getElementById('openCommandPaletteBtn');

    function toggleCommandPalette() {
        if (!cmdPaletteModal) return;
        cmdPaletteModal.classList.toggle('active');
        if (cmdPaletteModal.classList.contains('active') && cmdPaletteInput) {
            cmdPaletteInput.value = '';
            cmdPaletteInput.focus();
        }
    }

    if (openCmdBtn) {
        openCmdBtn.addEventListener('click', (e) => {
            e.preventDefault();
            toggleCommandPalette();
        });
    }

    document.addEventListener('keydown', (e) => {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
            e.preventDefault();
            toggleCommandPalette();
        }
        if (e.key === 'Escape' && cmdPaletteModal && cmdPaletteModal.classList.contains('active')) {
            cmdPaletteModal.classList.remove('active');
        }
    });

    if (cmdPaletteInput) {
        cmdPaletteInput.addEventListener('input', () => {
            const query = cmdPaletteInput.value.toLowerCase().trim();
            const resultsBox = document.getElementById('commandPaletteResults');
            if (!resultsBox) return;

            if (!query) {
                resultsBox.innerHTML = `
                    <div style="font-size: 0.75rem; color: var(--admin-text-muted); padding: 6px 12px; font-weight: 800; text-transform: uppercase;">Accès Rapide Pôles</div>
                    <div class="command-palette-item" onclick="document.querySelector('.admin-nav-item[data-section=\\'sec-overview\\']').click(); document.getElementById('adminCommandPaletteModal').classList.remove('active');"><i class="ph-bold ph-chart-line-up"></i> BI & Tableau de Bord</div>
                    <div class="command-palette-item" onclick="document.querySelector('.admin-nav-item[data-section=\\'sec-users\\']').click(); document.getElementById('adminCommandPaletteModal').classList.remove('active');"><i class="ph-bold ph-users"></i> Utilisateurs & KYC</div>
                    <div class="command-palette-item" onclick="document.querySelector('.admin-nav-item[data-section=\\'sec-maison\\']').click(); document.getElementById('adminCommandPaletteModal').classList.remove('active');"><i class="ph-bold ph-house-line"></i> Profils maison</div>
                    <div class="command-palette-item" onclick="document.querySelector('.admin-nav-item[data-section=\\'sec-finances\\']').click(); document.getElementById('adminCommandPaletteModal').classList.remove('active');"><i class="ph-bold ph-bank"></i> Finances & Stripe Connect</div>
                    <div class="command-palette-item" onclick="document.querySelector('.admin-nav-item[data-section=\\'sec-agents\\']').click(); document.getElementById('adminCommandPaletteModal').classList.remove('active');"><i class="ph-bold ph-robot"></i> Agents LYANN</div>
                `;
                return;
            }

            const matchingNavs = Array.from(document.querySelectorAll('.admin-nav-item')).filter(nav => nav.textContent.toLowerCase().includes(query));
            resultsBox.innerHTML = matchingNavs.map(nav => {
                const secId = window.adminEscape(nav.getAttribute('data-section') || '');
                return `<div class="command-palette-item" onclick="document.querySelector('.admin-nav-item[data-section=\\'${secId}\\']').click(); document.getElementById('adminCommandPaletteModal').classList.remove('active');"><i class="ph-bold ph-arrow-right"></i> ${window.adminEscape(nav.textContent.trim())}</div>`;
            }).join('') || `<div style="padding: 12px; font-size: 0.85rem; color: var(--admin-text-muted);">Aucun résultat trouvé pour "${window.adminEscape(query)}"</div>`;
        });
    }

    // --------------------------------------------------------------------------
    // 0.C MESSAGERIE PRIVÉE ENCADRÉE (AUDIT LOGGED MANDATORY REASON)
    // --------------------------------------------------------------------------
    const btnRequestChatAccess = document.getElementById('btnRequestChatAccess');
    if (btnRequestChatAccess) {
        btnRequestChatAccess.addEventListener('click', () => {
            const reason = prompt("Motif obligatoire pour consulter une conversation (litige, support, sécurité) :");
            if (reason && reason.trim().length >= 5) {
                const firstRow = document.querySelector('#conversationsAdminTableBody button[data-conversation-id]');
                if (firstRow) {
                    window.inspectAdminConversation(firstRow.getAttribute('data-conversation-id'), reason.trim());
                } else {
                    alert('Aucune conversation à consulter pour le moment.');
                }
            } else if (reason !== null) {
                alert('Le motif doit comporter au moins 5 caractères.');
            }
        });
    }

    // --------------------------------------------------------------------------
    // 1. NAVIGATION INTER-MODULES (25 PÔLES OPÉRATIONNELS)
    // --------------------------------------------------------------------------
    const navItems = document.querySelectorAll('.admin-nav-item');
    const sections = document.querySelectorAll('.admin-section');
    const toggleAdminSidebarMobileBtn = document.getElementById('toggleAdminSidebarMobileBtn');

    if (toggleAdminSidebarMobileBtn) {
        toggleAdminSidebarMobileBtn.addEventListener('click', (e) => {
            e.preventDefault();
            const sidebar = document.querySelector('.admin-sidebar');
            if (sidebar) {
                sidebar.classList.toggle('mobile-open');
            }
        });
    }

    const toggleAdminSidebarBtn = document.getElementById('toggleAdminSidebarBtn');
    if (toggleAdminSidebarBtn) {
        const applyCollapsed = (collapsed) => {
            document.body.classList.toggle('admin-sidebar-collapsed', collapsed);
            toggleAdminSidebarBtn.setAttribute('aria-pressed', collapsed ? 'true' : 'false');
            const label = toggleAdminSidebarBtn.querySelector('span');
            if (label) label.textContent = collapsed ? 'Menu' : 'Réduire';
        };
        applyCollapsed(window.localStorage.getItem('lyannAdminSidebarCollapsed') === '1');
        toggleAdminSidebarBtn.addEventListener('click', () => {
            const next = !document.body.classList.contains('admin-sidebar-collapsed');
            window.localStorage.setItem('lyannAdminSidebarCollapsed', next ? '1' : '0');
            applyCollapsed(next);
        });
    }

    const ADMIN_SECTION_META = {
        'sec-overview': { title: 'Centre de pilotage', crumb: 'Pilotage' },
        'sec-action': { title: 'À traiter', crumb: 'Pilotage' },
        'sec-marketplace': { title: 'Analytics marketplace', crumb: 'Pilotage' },
        'sec-editorial': { title: 'Comptes éditoriaux', crumb: 'Bokantaj & rédaction' },
        'sec-highlights': { title: 'À la une (Découvrir)', crumb: 'Bokantaj & rédaction' },
        'sec-users': { title: 'Utilisateurs', crumb: 'Communauté' },
        'sec-maison': { title: 'Profils maison', crumb: 'Communauté' },
        'sec-user-detail': { title: 'Fiche utilisateur', crumb: 'Communauté' },
        'sec-lyanneurs': { title: 'Lyanneurs', crumb: 'Communauté' },
        'sec-agents': { title: 'Agents LYANN', crumb: 'Bokantaj & rédaction' },
        'sec-mika': { title: 'Mika', crumb: 'Bokantaj & rédaction' },
        'sec-bokantaj': { title: 'Fil Bokantaj', crumb: 'Bokantaj & rédaction' },
        'sec-requests': { title: 'Demandes', crumb: 'Marketplace' },
        'sec-services': { title: 'Prestations', crumb: 'Marketplace' },
        'sec-quotes': { title: 'Devis', crumb: 'Marketplace' },
        'sec-missions': { title: 'Missions', crumb: 'Marketplace' },
        'sec-chat': { title: 'Messagerie', crumb: 'Marketplace' },
        'sec-finances': { title: 'Paiements', crumb: 'Business & finances' },
        'sec-invoices': { title: 'Facturation', crumb: 'Business & finances' },
        'sec-payouts': { title: 'Versements', crumb: 'Business & finances' },
        'sec-disputes': { title: 'Litiges', crumb: 'Confiance & support' },
        'sec-cancellations': { title: 'Annulations à traiter', crumb: 'Confiance & support' },
        'sec-subscriptions': { title: 'Abonnements', crumb: 'Business & finances' },
        'sec-protection': { title: 'Assurance', crumb: 'Business & finances' },
        'sec-reviews': { title: 'Avis', crumb: 'Confiance & support' },
        'sec-content': { title: 'Modération', crumb: 'Confiance & support' },
        'sec-notifications': { title: 'Notifications', crumb: 'Confiance & support' },
        'sec-support': { title: 'Support', crumb: 'Confiance & support' },
        'sec-team': { title: 'Équipe LYANN', crumb: 'Administration' },
        'sec-rbac': { title: 'Rôles & permissions', crumb: 'Administration' },
        'sec-audit-logs': { title: 'Journaux', crumb: 'Administration' },
        'sec-taxonomy': { title: 'Configuration', crumb: 'Administration' },
        'sec-feature-flags': { title: 'Feature flags', crumb: 'Administration' },
        'sec-territories': { title: 'Territoires', crumb: 'Administration' },
        'sec-health': { title: 'Santé système', crumb: 'Administration' }
    };

    function adminIsOwner() {
        const user = window.currentAdminUser || {};
        return !!(user.isOwner || user.role === 'OWNER' || user.role === 'SUPER_ADMIN' || (user.permissions || []).includes('*'));
    }

    function adminHas(code) {
        if (adminIsOwner()) return true;
        return (window.currentAdminUser && window.currentAdminUser.permissions || []).includes(code);
    }

    const ADMIN_SECTION_ANY = {
        'sec-finances': ['finance.read', 'finance.refund', 'finance.payout'],
        'sec-payouts': ['finance.read', 'finance.payout'],
        'sec-invoices': ['finance.read', 'finance.refund'],
        'sec-subscriptions': ['finance.read'],
        'sec-protection': ['finance.read'],
        'sec-disputes': ['disputes.read', 'disputes.manage'],
        'sec-cancellations': ['disputes.manage', 'finance.refund'],
        'sec-audit-logs': ['audit.read'],
        'sec-content': ['moderation.manage'],
        'sec-support': ['support.manage']
    };

    function adminCanSeeSection(sectionId) {
        if (adminIsOwner()) return true;
        const any = ADMIN_SECTION_ANY[sectionId];
        return Array.isArray(any) && any.some((code) => adminHas(code));
    }

    function adminCanSeeFinance() {
        return adminCanSeeSection('sec-finances');
    }

    function applyAdminRbacVisibility() {
        document.querySelectorAll('.admin-nav-item[data-section]').forEach((el) => {
            el.hidden = !adminCanSeeSection(el.getAttribute('data-section'));
        });
        const showFinance = adminCanSeeFinance();
        document.querySelectorAll('[data-rbac="finance"]').forEach((el) => {
            if (!el.classList.contains('admin-nav-item')) el.hidden = !showFinance;
        });
    }

    function renderAdminContextTabs(sectionId) {
        const tabs = document.getElementById('adminContextTabs');
        const item = document.querySelector(`.admin-nav-item[data-section="${sectionId}"]`);
        const pole = item?.getAttribute('data-pole');
        if (!tabs || !pole) {
            if (tabs) tabs.hidden = true;
            return;
        }
        const siblings = Array.from(document.querySelectorAll(`.admin-nav-item[data-pole="${pole}"]`))
            .filter((nav) => !nav.hidden);
        tabs.innerHTML = siblings.map((nav) => {
            const id = nav.getAttribute('data-section');
            const label = (nav.querySelector('span')?.textContent || id).trim();
            return `<button type="button" class="admin-context-tab${id === sectionId ? ' active' : ''}" data-section="${id}">${label}</button>`;
        }).join('');
        tabs.hidden = siblings.length < 2;
        tabs.querySelectorAll('.admin-context-tab').forEach((btn) => {
            btn.addEventListener('click', () => {
                document.querySelector(`.admin-nav-item[data-section="${btn.getAttribute('data-section')}"]`)?.click();
            });
        });
    }

    function syncAdminChrome(sectionId, item) {
        const meta = ADMIN_SECTION_META[sectionId] || {};
        const title = document.getElementById('adminHeaderTitle');
        const crumb = document.getElementById('adminHeaderCrumb');
        if (title) title.textContent = meta.title || (item?.querySelector('span')?.textContent || '').trim();
        if (crumb) crumb.textContent = meta.crumb || 'Back-office';
        document.querySelectorAll('details.admin-nav-group').forEach((group) => group.classList.remove('is-current'));
        const group = item?.closest('details.admin-nav-group');
        if (group) {
            group.open = true;
            group.classList.add('is-current');
        }
        renderAdminContextTabs(sectionId);
        applyAdminRbacVisibility();
        const filters = document.getElementById('adminInsightFilters');
        if (filters) filters.hidden = !['sec-overview', 'sec-action', 'sec-marketplace'].includes(sectionId);
    }

    navItems.forEach(item => {
        item.addEventListener('click', (e) => {
            e.preventDefault();
            const targetSectionId = item.getAttribute('data-section');
            if (!targetSectionId || item.hidden || !adminCanSeeSection(targetSectionId)) return;

            // Fermeture du drawer sur mobile
            const sidebar = document.querySelector('.admin-sidebar');
            if (sidebar) {
                sidebar.classList.remove('mobile-open');
            }

            // Mise à jour de la classe active sur le menu
            navItems.forEach(nav => nav.classList.remove('active'));
            item.classList.add('active');
            syncAdminChrome(targetSectionId, item);

            // Affichage de la section cible
            sections.forEach(sec => sec.classList.remove('active'));
            const targetSection = document.getElementById(targetSectionId);
            if (targetSection) {
                targetSection.classList.add('active');
                window.scrollTo({ top: 0, behavior: 'smooth' });
                if (targetSectionId === 'sec-maison' && typeof window.loadMaisonStudio === 'function') {
                    window.loadMaisonStudio();
                }
                if (targetSectionId === 'sec-editorial' && typeof window.openEditorialDesk === 'function') {
                    window.openEditorialDesk();
                }
                if (['sec-overview', 'sec-action', 'sec-marketplace'].includes(targetSectionId) && typeof window.loadAdminControlCenter === 'function') {
                    window.loadAdminControlCenter();
                }
                if (typeof window.loadAdminSection === 'function') {
                    window.loadAdminSection(targetSectionId);
                }
            }
        });
    });

    // Raccourci vers la section Bots IA
    document.querySelectorAll('.trigger-goto-aiops').forEach(btn => {
        btn.addEventListener('click', () => {
            const aiNavItem = document.querySelector('.admin-nav-item[data-section="sec-agents"]');
            if (aiNavItem) aiNavItem.click();
        });
    });

    // --------------------------------------------------------------------------
    // 2. MODALES & ACTIONS RAPIDES
    // --------------------------------------------------------------------------
    const adminModals = document.querySelectorAll('.admin-modal');
    const modalCloseBtns = document.querySelectorAll('.admin-modal-close');

    modalCloseBtns.forEach(btn => {
        btn.addEventListener('click', () => {
            adminModals.forEach(m => m.classList.remove('active'));
        });
    });

    adminModals.forEach(m => {
        m.addEventListener('click', (e) => {
            if (e.target === m) m.classList.remove('active');
        });
    });

    // Validation KYC
    document.querySelectorAll('.btn-approve-kyc').forEach(btn => {
        btn.addEventListener('click', () => {
            const userName = btn.getAttribute('data-user-name') || 'Lyanneur';
            const userId = btn.getAttribute('data-user-id');
            if (!userId) {
                alert('Ouvre la fiche membre depuis la liste Utilisateurs pour valider le KYC.');
                return;
            }
            if (confirm(`Approuver le dossier d'identité KYC et attribuer le badge VÉRIFIÉ à ${userName} ?`)) {
                window.adminApproveKyc(userId);
            }
        });
    });

    // Suspension Utilisateur
    document.querySelectorAll('.btn-suspend-user').forEach(btn => {
        btn.addEventListener('click', () => {
            const userName = btn.getAttribute('data-user-name') || 'l\'utilisateur';
            const userId = btn.getAttribute('data-user-id');
            if (!userId) {
                alert('Ouvre la fiche membre depuis la liste Utilisateurs pour modifier le statut.');
                return;
            }
            if (typeof window.openModerationUser === 'function') {
                window.openModerationUser(userId, userName);
                return;
            }
            alert('Ouvre l’onglet Modération → Utilisateurs pour une vraie suspension. is_verified n’est plus utilisé.');
        });
    });

    // Ouverture Fiche Utilisateur
    document.querySelectorAll('.btn-open-user-modal').forEach(btn => {
        btn.addEventListener('click', () => {
            const email = btn.getAttribute('data-user-email') || 'utilisateur@lyann.app';
            if (typeof window.openAdminUserDetailModal === 'function') {
                window.openAdminUserDetailModal(email);
            } else {
                const userModal = document.getElementById('adminUserModal');
                if (userModal) userModal.classList.add('active');
            }
        });
    });

    // Toggle Approval Center
    const btnApproval = document.getElementById('btnToggleApprovalCenter');
    if (btnApproval) {
        btnApproval.addEventListener('click', () => {
            const center = document.getElementById('adminApprovalCenterContainer');
            if (center) center.style.display = center.style.display === 'none' ? 'block' : 'none';
        });
    }

    // Modal Ajout Taxonomie
    const btnAddTax = document.getElementById('btnAdminAddTaxonomyModal');
    if (btnAddTax) {
        btnAddTax.addEventListener('click', () => {
            const modal = document.getElementById('modalAddTaxonomy');
            if (modal) modal.classList.add('active');
        });
    }

    // Toggle Flags
    document.querySelectorAll('.btn-toggle-flag').forEach(btn => {
        btn.addEventListener('click', () => {
            window.loadAdminSection('sec-feature-flags');
        });
    });

    // Modal Ajouter Planning
    const btnAddSched = document.getElementById('btnOpenAddScheduleForm');
    if (btnAddSched) {
        btnAddSched.addEventListener('click', () => {
            const modal = document.getElementById('modalAddSchedule');
            if (modal) modal.classList.add('active');
        });
    }

    // Prise de main conversation
    const btnTakeover = document.getElementById('btnTakeoverConversation');
    if (btnTakeover) {
        btnTakeover.addEventListener('click', () => {
            if (typeof window.mikaTakeover === 'function') {
                window.mikaTakeover();
            }
        });
    }

    // Déblocage Payout Prestataire
    document.querySelectorAll('.btn-release-payout').forEach(btn => {
        btn.addEventListener('click', () => {
            const amount = btn.getAttribute('data-amount') || '450 €';
            const provider = btn.getAttribute('data-provider') || 'Prestataire LYANN';
            alert('Action financière interdite depuis ce bouton. Les versements restent sous les verrous Stripe existants.');
        });
    });

    // Résolution de Ticket Support
    document.querySelectorAll('.btn-resolve-ticket').forEach(btn => {
        window.adminMarkUnavailable(btn, 'Aucun ticket Helpdesk n’est branché. Traite les signalements dans Modération.');
    });

    // Approbation / Rejet des Publications IA
    document.querySelectorAll('.btn-approve-ai').forEach(btn => {
        btn.addEventListener('click', () => {
            const postId = btn.getAttribute('data-post-id');
            if (confirm('Approuver cette proposition éditoriale ? Elle passera ensuite par la modération Bokantaj.')) {
                window.LYANN_AI_ECOSYSTEM.approvePendingPost(postId)
                    .then((body) => alert(body.message || 'Proposition traitée.'))
                    .catch((err) => alert(err.message));
            }
        });
    });

    document.querySelectorAll('.btn-reject-ai').forEach(btn => {
        btn.addEventListener('click', () => {
            const postId = btn.getAttribute('data-post-id');
            if (confirm('Refuser cette proposition éditoriale ?')) {
                window.LYANN_AI_ECOSYSTEM.rejectPendingPost(postId)
                    .then((body) => alert(body.message || 'Proposition refusée.'))
                    .catch((err) => alert(err.message));
            }
        });
    });

    // Toggle statut Agent IA (Actif / Pause)
    document.querySelectorAll('.btn-toggle-agent').forEach(btn => {
        btn.addEventListener('click', () => {
            const agentId = btn.getAttribute('data-agent-id');
            if (window.LYANN_AI_ECOSYSTEM) {
                window.LYANN_AI_ECOSYSTEM.toggleAgentStatus(agentId)
                    .then((newStatus) => {
                        btn.textContent = newStatus === 'SUSPENDED' || newStatus === 'PAUSED' ? 'Reprendre' : 'Mettre en pause';
                    })
                    .catch((err) => alert(err.message));
            }
        });
    });
    // Remboursement 1-Clic Litige
    document.querySelectorAll('.btn-refund-booking').forEach(btn => {
        btn.addEventListener('click', () => {
            const resId = btn.getAttribute('data-res-id') || '8820';
            alert('Remboursement interdit depuis ce bouton. Les trois verrous financiers restent inchangés.');
        });
    });

    // Actions Modération
    document.querySelectorAll('.btn-delete-content').forEach(btn => {
        btn.addEventListener('click', () => {
            const modId = btn.getAttribute('data-mod-id');
            if (!modId) {
                alert('Utilise la file de modération réelle ci-dessous.');
                return;
            }
            if (confirm('Supprimer cette publication Bokantaj (Staging uniquement) ?')) {
                window.adminDeleteBokantaj(modId);
            }
        });
    });

    document.querySelectorAll('.btn-ignore-mod').forEach(btn => {
        btn.addEventListener('click', () => {
            const modId = btn.getAttribute('data-mod-id');
            if (!modId || typeof window.adminUpdateReport !== 'function') {
                window.adminShowOutcome('Utilise l’onglet Signalements pour classer un dossier réel.', true);
                return;
            }
            window.adminUpdateReport(modId, 'user', 'DISMISSED');
        });
        window.adminMarkWired(btn);
    });

    // Bouton de Pause Générale d'Urgence IA
    const btnPauseAllAI = document.getElementById('btnPauseAllAI');
    if (btnPauseAllAI) {
        btnPauseAllAI.addEventListener('click', () => {
            document.getElementById('globalKillSwitchBtn')?.click();
        });
        window.adminMarkWired(btnPauseAllAI);
    }

    // Feature Flags Toggles
    document.querySelectorAll('.feature-flag-input').forEach(input => {
        input.addEventListener('change', () => {
            const flagId = input.getAttribute('data-flag-id');
            if (!flagId) {
                input.checked = !input.checked;
                alert('Ce flag n’est pas relié à la table feature_flags.');
                return;
            }
            window.adminToggleFeatureFlag(flagId, input.checked);
        });
    });

    // Mode Maintenance Global
    const maintenanceToggle = document.getElementById('globalMaintenanceToggle');
    if (maintenanceToggle) {
        maintenanceToggle.addEventListener('change', () => {
            window.adminSaveSystemSetting('maintenance_mode', { enabled: maintenanceToggle.checked })
                .catch((err) => {
                    alert(err.message);
                    maintenanceToggle.checked = !maintenanceToggle.checked;
                });
        });
    }

    // Lancement de Campagne Notification
    const newCampaignForm = document.getElementById('newCampaignForm');
        if (newCampaignForm) {
        newCampaignForm.addEventListener('submit', (e) => {
            e.preventDefault();
            alert('Aucun envoi. La diffusion push n’est pas branchée.');
        });
    }

    // --------------------------------------------------------------------------
    // 3. RECHERCHE ET FILTRAGE EN TEMPS RÉEL
    // --------------------------------------------------------------------------
    const globalSearchInput = document.getElementById('globalAdminSearch');
    if (globalSearchInput) {
        globalSearchInput.addEventListener('input', () => {
            const query = globalSearchInput.value.toLowerCase();
            const rows = document.querySelectorAll('.admin-table tbody tr');
            rows.forEach(row => {
                const text = row.textContent.toLowerCase();
                row.style.display = text.includes(query) ? '' : 'none';
            });
        });
    }

    // --------------------------------------------------------------------------
    // MOTEUR DE SIMULATION DE MATCHING TEMPS RÉEL DANS L'ADMIN
    // --------------------------------------------------------------------------
    const btnExecuteAdminSimulation = document.getElementById('btnExecuteAdminSimulation');
    const btnRunMatchingSimulation = document.getElementById('btnRunMatchingSimulation');
    const adminSimulationQuery = document.getElementById('adminSimulationQuery');
    const adminSimulationResultsContainer = document.getElementById('adminSimulationResultsContainer');

    function executeAdminMatchingSimulation() {
        if (!adminSimulationQuery || !adminSimulationResultsContainer) return;
        const queryText = adminSimulationQuery.value || "J'ai une fuite sous mon évier à Sainte-Anne";

        let classified = null;
        if (window.LyanAI) {
            try {
                const normText = queryText.toLowerCase();
                const matched = window.LyanAI.baselineTaxonomy.find(t =>
                    t.synonyms.some(s => normText.includes(s)) ||
                    normText.includes(t.category.toLowerCase()) ||
                    normText.includes(t.universe.toLowerCase())
                );
                if (matched) {
                    classified = {
                        raw_text: queryText,
                        title: queryText,
                        description: queryText,
                        domain: matched.universe,
                        category: matched.category,
                        subcategory: matched.subcategory,
                        classification_status: "CLASSIFIED",
                        safety_status: matched.safety_level === "PRO_REQUIRED" ? "PRO_REQUIRED" : "SAFE",
                        location: "Sainte-Anne"
                    };
                }
            } catch (err) {
                console.warn(err);
            }
        }

        if (!classified) {
            classified = {
                raw_text: queryText,
                title: queryText,
                description: queryText,
                domain: "Autres Besoins",
                category: "Général",
                classification_status: "UNCLASSIFIED",
                safety_status: "SAFE",
                location: "Sainte-Anne"
            };
        }

        const sampleCandidates = window.LYANN_MEMBERS || [
            { id: "cand_1", name: "Pascal A.", first_name: "Pascal", role: "Plombier Certifié", category: "Plomberie", skills: ["plomberie", "fuite", "sanitaire"], city: "Sainte-Anne", rating: 4.9, reviewsCount: 42, is_pro: true, kyc_verified: true, available: true, response_rate: 0.98 },
            { id: "cand_2", name: "Kevin M.", first_name: "Kevin", role: "Mécanicien Auto", category: "Mécanique Automobile", skills: ["auto", "mécanique", "batterie", "moteur", "démarrage"], city: "Saint-François", rating: 4.8, reviewsCount: 18, is_pro: true, kyc_verified: true, available: true, response_rate: 0.95 },
            { id: "cand_3", name: "Elodie T.", first_name: "Elodie", role: "Nouvelle Lyanneuse", category: "Mécanique Automobile", skills: ["auto", "mécanique", "batterie", "dépannage"], city: "Saint-François", rating: 5.0, reviewsCount: 0, bio: "Mécanicienne passionnée avec matériel de diagnostic", is_pro: false, kyc_verified: true, available: true, response_rate: 1.0 },
            { id: "cand_4", name: "Sarah B.", first_name: "Sarah", role: "Garde & Soutien", category: "Aide à la personne", skills: ["enfant", "cours", "cuisine"], city: "Le Gosier", rating: 4.7, reviewsCount: 12, is_pro: false, kyc_verified: true, available: true, response_rate: 0.90 }
        ];

        if (window.LyannSmartMatching) {
            const dispatchResult = window.LyannSmartMatching.runSmartMatchingDispatch(classified, sampleCandidates, { maxWaveCandidates: 5 });

            let html = `<div style="color: #38BDF8; font-weight: bold; margin-bottom: 8px;">[ANALYSE SMART MATCHING INSPECTOR]</div>`;
            html += `<div>• Besoin testé : <span style="color: #FACC15;">"${classified.raw_text}"</span></div>`;
            html += `<div>• Classification : <span style="color: #4ADE80;">${classified.domain} / ${classified.category}</span> (${classified.classification_status})</div>`;
            html += `<div>• Sécurité : <span style="color: ${classified.safety_status === 'PRO_REQUIRED' ? '#E5B345' : '#4ADE80'};">${classified.safety_status}</span></div>`;
            html += `<div>• Candidats évalués : <strong>${dispatchResult.evaluated_count}</strong> | Éligibles après Hard Filters : <strong>${dispatchResult.eligible_count}</strong></div>`;
            html += `<div>• Vague de dispatch : <span style="color: #38BDF8;">Vague #${dispatchResult.wave_number}</span> (${dispatchResult.dispatched_count} candidats notifiés)</div>`;

            html += `<div style="color: #38BDF8; font-weight: bold; margin-top: 14px; margin-bottom: 8px;">[CANDIDATS RETENUS & SCORE EXPLICABLE (0 à 100 PTS)]</div>`;

            if (dispatchResult.dispatched_candidates.length === 0) {
                html += `<div style="color: #F87171;">Aucun candidat éligible selon les filtres stricts.</div>`;
            } else {
                dispatchResult.dispatched_candidates.forEach((cand, idx) => {
                    const sb = cand.score_breakdown || {};
                    html += `<div style="background: rgba(255,255,255,0.05); padding: 10px 14px; margin-bottom: 8px; border-radius: 8px; border-left: 4px solid ${cand.is_newcomer ? '#38BDF8' : '#4ADE80'};">`;
                    html += `<div style="display: flex; justify-content: space-between;">`;
                    html += `<strong>#${idx + 1} ${cand.display_name}</strong> <span style="background: rgba(74, 222, 128, 0.2); color: #4ADE80; padding: 2px 8px; border-radius: 12px; font-weight: bold;">SCORE: ${cand.total_score}/100</span>`;
                    html += `</div>`;
                    html += `<small style="color: #94A3B8;">${cand.role} (${cand.city} · ${cand.distance_km} km) | Note: ${cand.rating} ★ (${cand.reviewsCount} avis) | ${cand.badge}</small><br>`;
                    html += `<div style="font-size: 0.78rem; color: #CBD5E1; margin-top: 4px; background: rgba(0,0,0,0.2); padding: 4px 8px; border-radius: 4px;">`;
                    html += `Pertinence: ${sb.relevance || 0}/40 | Géo: ${sb.geography || 0}/20 | Trust: ${sb.trust || 0}/15 | Nouveauté: ${sb.newcomer_fairness || 0}/10 | Équité: ${sb.fair_distribution || 0}/10 | Réponse: ${sb.responsiveness || 0}/5`;
                    html += `</div>`;
                    html += `<small style="color: #FACC15; margin-top: 4px; display: block;">Raisons humaines : ${cand.human_reasons.join(' · ')}</small>`;
                    html += `</div>`;
                });
            }

            adminSimulationResultsContainer.innerHTML = html;
        } else {
            adminSimulationResultsContainer.innerHTML = `<div style="color: #F87171;">Moteur Smart Matching non initialisé.</div>`;
        }
    }

    if (btnExecuteAdminSimulation) {
        btnExecuteAdminSimulation.addEventListener('click', (e) => {
            e.preventDefault();
            executeAdminMatchingSimulation();
        });
    }

    if (btnRunMatchingSimulation) {
        btnRunMatchingSimulation.addEventListener('click', (e) => {
            e.preventDefault();
            const taxonomyNav = document.querySelector('.admin-nav-item[data-section="sec-taxonomy"]');
            if (taxonomyNav) taxonomyNav.click();
            setTimeout(() => executeAdminMatchingSimulation(), 100);
        });
    }

    // --------------------------------------------------------------------------
    // DYNAMIC LYANN TAXONOMY & DISCOVERY ENGINE ADMIN MANAGEMENT
    // --------------------------------------------------------------------------
    async function loadAdminTaxonomyManagement() {
        const tbody = document.getElementById('adminTaxonomyTbody');
        const discoveryTbody = document.getElementById('adminDiscoveryQueueTbody');
        if (!tbody) return;

        let taxonomyData = [];
        if (window.LYANN_API_CLIENT && window.LYANN_API_CLIENT.supabase) {
            try {
                const { data, error } = await window.LYANN_API_CLIENT.supabase
                    .from('lyann_taxonomy')
                    .select('*')
                    .order('universe', { ascending: true });
                if (!error && data && data.length > 0) taxonomyData = data;
            } catch (err) {
                console.warn("[AdminTaxonomy] Error fetching lyann_taxonomy:", err);
            }
        }

        if (!taxonomyData.length) {
            try {
                const taxRes = await window.fetchWithAdminAuth('/v1/admin/taxonomy');
                const taxBody = await taxRes.json().catch(() => ({}));
                if (taxRes.ok && (taxBody.rows || taxBody.taxonomy || []).length) {
                    taxonomyData = taxBody.rows || taxBody.taxonomy || [];
                }
            } catch (_) {}
        }

        if (!taxonomyData.length) {
            tbody.innerHTML = '<tr><td colspan="6" class="admin-empty-cell">Taxonomie introuvable en base. Rien n’est inventé ici.</td></tr>';
            return;
        }

        if (tbody && taxonomyData.length > 0) {
            tbody.innerHTML = taxonomyData.map(item => `
                <tr>
                    <td><code>${window.adminEscape(item.universe)}</code></td>
                    <td><strong>${window.adminEscape(item.category)}</strong></td>
                    <td>${window.adminEscape(item.subcategory || '-')}</td>
                    <td><small style="color: #64748B;">${window.adminEscape((item.synonyms || []).slice(0, 5).join(', '))}${(item.synonyms || []).length > 5 ? '...' : ''}</small></td>
                    <td>${(item.tags || []).map(t => `<code style="font-size:0.75rem; background:#E2E8F0; padding:2px 4px; border-radius:4px;">${window.adminEscape(t)}</code>`).join(' ')}</td>
                    <td><span class="status-badge ${item.safety_level === 'PROHIBITED' ? 'danger' : (item.safety_level === 'PRO_REQUIRED' ? 'warning' : 'active')}">${window.adminEscape(item.safety_level || 'NORMAL')}</span></td>
                    <td><span class="status-badge ${item.active !== false ? 'verified' : 'inactive'}">${item.active !== false ? 'ACTIF' : 'INACTIF'}</span></td>
                    <td>
                        <button class="admin-btn admin-btn-secondary btnToggleTaxonomyActive" data-id="${window.adminEscape(item.id || '')}" style="padding: 2px 8px; font-size: 0.75rem;">
                            ${item.active !== false ? 'Désactiver' : 'Activer'}
                        </button>
                    </td>
                </tr>
            `).join('');
        }

        if (discoveryTbody && window.LYANN_API_CLIENT && window.LYANN_API_CLIENT.supabase) {
            try {
                const { data: unclassifiedReqs, error: unclassErr } = await window.LYANN_API_CLIENT.supabase
                    .from('requests')
                    .select('*')
                    .in('classification_status', ['UNCLASSIFIED', 'NEEDS_REVIEW'])
                    .order('created_at', { ascending: false });

                if (!unclassErr && unclassifiedReqs && unclassifiedReqs.length > 0) {
                    discoveryTbody.innerHTML = unclassifiedReqs.map(req => `
                        <tr>
                            <td>${window.adminEscape(new Date(req.created_at).toLocaleDateString('fr-FR'))}</td>
                            <td><strong>${window.adminEscape(req.description || req.title)}</strong></td>
                            <td>${window.adminEscape(req.location || req.city || 'Guadeloupe')}</td>
                            <td><span class="status-badge warning">${((req.classification_confidence || 0.3) * 100).toFixed(0)}%</span></td>
                            <td><span class="status-badge warning">${window.adminEscape(req.classification_status)}</span></td>
                            <td>
                                <button class="admin-btn admin-btn-primary btnClassifyRequestModal" data-id="${window.adminEscape(req.id)}" data-desc="${window.adminEscape(req.description || req.title)}" style="padding: 2px 8px; font-size: 0.75rem;">
                                    <i class="ph ph-check"></i> Classer
                                </button>
                            </td>
                        </tr>
                    `).join('');
                } else {
                    discoveryTbody.innerHTML = `
                        <tr>
                            <td colspan="6" style="text-align: center; color: #4A7C59; padding: 16px;">
                                <i class="ph-bold ph-check-circle" style="font-size: 1.2rem;"></i> Aucun besoin en attente de catégorisation. Toutes les demandes sont traitées !
                            </td>
                        </tr>
                    `;
                }
            } catch (queueErr) {
                console.warn("[AdminTaxonomy] Error fetching Discovery Queue:", queueErr);
            }
        }
    }

    const taxonomySectionNav = document.querySelector('.admin-nav-item[data-section="sec-taxonomy"]');
    if (taxonomySectionNav) {
        taxonomySectionNav.addEventListener('click', () => {
            loadAdminTaxonomyManagement();
        });
    }

    // Call on initial load if taxonomy section is active
    setTimeout(() => {
        if (document.getElementById('sec-taxonomy')?.classList.contains('active')) {
            loadAdminTaxonomyManagement();
        }
    }, 500);

    // --------------------------------------------------------------------------
    // 4. MOTEUR ANALYTIQUE BI ET SÉLECTEUR DE PÉRIODE DYNAMIQUE
    // --------------------------------------------------------------------------
    const PERIOD_DATASETS = {
        'today': {
            gmv: '2,450 €', gmvTrend: '+8.2%',
            comm: '367 €', commTrend: '+5.1%',
            mrr: '4,190 €/m', mrrTrend: '+0.5%',
            aov: '41.20 €', aovTrend: '+1.0%',
            users: '1,840', usersTrend: '+42 aujourd\'hui',
            newUsers: '+18', newUsersTrend: '+12%',
            deals: '58', dealsTrend: '100% conclues',
            conv: '5.12%', convTrend: '+0.8%',
            kyc: '94.2%', kycTrend: 'Certifié',
            sla: '11 min', slaTrend: '-4 min',
            disputes: '0.00%', disputesTrend: '0 litige',
            retention: '76.2%', retentionTrend: '+2.1%',
            subtitle: 'Données analytiques enregistrées aujourd\'hui (4 août 2026)',
            chartLabels: ['08h', '10h', '12h', '14h', '16h', 'Actuel'],
            chartGmvVals: ['180€', '420€', '890€', '1.4k€', '1.9k€', '2.45k€'],
            chartGmvHeights: ['20%', '40%', '60%', '75%', '88%', '100%'],
            domGuadeloupe: '44% • 1,078 € (810 membres)', domGuadeloupeBar: '44%',
            domMartinique: '34% • 833 € (625 membres)', domMartiniqueBar: '34%',
            domGuyane: '14% • 343 € (257 membres)', domGuyaneBar: '14%',
            domReunion: '8% • 196 € (148 membres)', domReunionBar: '8%',
            cat1Vol: '920 €', cat1Count: '22 demandes', cat1Pct: '37.5%',
            cat2Vol: '640 €', cat2Count: '16 demandes', cat2Pct: '26.1%',
            cat3Vol: '450 €', cat3Count: '11 demandes', cat3Pct: '18.3%',
            cat4Vol: '270 €', cat4Count: '7 demandes', cat4Pct: '11.0%'
        },
        '7d': {
            gmv: '14,820 €', gmvTrend: '+14.5%',
            comm: '2,223 €', commTrend: '+11.0%',
            mrr: '4,190 €/m', mrrTrend: '+3.2%',
            aov: '42.10 €', aovTrend: '+2.4%',
            users: '5,620', usersTrend: '+112 cette semaine',
            newUsers: '+124', newUsersTrend: '+15%',
            deals: '352', dealsTrend: '99.1%',
            conv: '4.95%', convTrend: '+0.4%',
            kyc: '94.2%', kycTrend: 'Certifié',
            sla: '13 min', slaTrend: '-2 min',
            disputes: '0.28%', disputesTrend: '-0.05%',
            retention: '75.1%', retentionTrend: '+3.4%',
            subtitle: 'Données analytiques consolidées des 7 derniers jours',
            chartLabels: ['J-6', 'J-5', 'J-4', 'J-3', 'J-2', 'Hier'],
            chartGmvVals: ['1.8k€', '2.1k€', '2.3k€', '2.6k€', '2.8k€', '3.2k€'],
            chartGmvHeights: ['45%', '58%', '65%', '76%', '85%', '100%'],
            domGuadeloupe: '41% • 6,076 € (2,304 membres)', domGuadeloupeBar: '41%',
            domMartinique: '37% • 5,483 € (2,079 membres)', domMartiniqueBar: '37%',
            domGuyane: '13% • 1,926 € (730 membres)', domGuyaneBar: '13%',
            domReunion: '9% • 1,333 € (507 membres)', domReunionBar: '9%',
            cat1Vol: '5,550 €', cat1Count: '132 demandes', cat1Pct: '37.4%',
            cat2Vol: '3,920 €', cat2Count: '93 demandes', cat2Pct: '26.4%',
            cat3Vol: '2,680 €', cat3Count: '64 demandes', cat3Pct: '18.1%',
            cat4Vol: '1,640 €', cat4Count: '39 demandes', cat4Pct: '11.1%'
        },
        '30d': {
            gmv: '48,920 €', gmvTrend: '+18.4%',
            comm: '7,338 €', commTrend: '+12.1%',
            mrr: '4,190 €/m', mrrTrend: '+15.2%',
            aov: '42.50 €', aovTrend: '+3.2%',
            users: '12,480', usersTrend: '+240 membres',
            newUsers: '+485', newUsersTrend: '+8.4%',
            deals: '1,420', dealsTrend: '98.6%',
            conv: '4.82%', convTrend: '+0.6%',
            kyc: '94.2%', kycTrend: 'Certifié',
            sla: '14 min', slaTrend: '-3 min',
            disputes: '0.42%', disputesTrend: '-0.12%',
            retention: '74.5%', retentionTrend: '+4.1%',
            subtitle: 'Commissions & Volume d\'Affaires sur les 30 derniers jours',
            chartLabels: ['Sem 1', 'Sem 2', 'Sem 3', 'Sem 4', 'Sem 5', 'Actuel'],
            chartGmvVals: ['18.2k€', '24.5k€', '31.0k€', '36.8k€', '42.1k€', '48.9k€'],
            chartGmvHeights: ['45%', '55%', '68%', '78%', '88%', '100%'],
            domGuadeloupe: '42% • 20,546 € (5,241 membres)', domGuadeloupeBar: '42%',
            domMartinique: '36% • 17,611 € (4,492 membres)', domMartiniqueBar: '36%',
            domGuyane: '14% • 6,848 € (1,747 membres)', domGuyaneBar: '14%',
            domReunion: '8% • 3,915 € (998 membres)', domReunionBar: '8%',
            cat1Vol: '18,420 €', cat1Count: '482 demandes', cat1Pct: '37.6%',
            cat2Vol: '12,980 €', cat2Count: '340 demandes', cat2Pct: '26.5%',
            cat3Vol: '8,850 €', cat3Count: '295 demandes', cat3Pct: '18.1%',
            cat4Vol: '5,400 €', cat4Count: '180 demandes', cat4Pct: '11.0%'
        },
        'this_month': {
            gmv: '54,200 €', gmvTrend: '+21.0%',
            comm: '8,130 €', commTrend: '+16.4%',
            mrr: '4,190 €/m', mrrTrend: '+15.2%',
            aov: '43.10 €', aovTrend: '+4.0%',
            users: '12,480', usersTrend: '+510 ce mois',
            newUsers: '+510', newUsersTrend: '+11.2%',
            deals: '1,560', dealsTrend: '98.9%',
            conv: '5.04%', convTrend: '+0.9%',
            kyc: '95.1%', kycTrend: 'Certifié',
            sla: '12 min', slaTrend: '-4 min',
            disputes: '0.35%', disputesTrend: '-0.15%',
            retention: '75.8%', retentionTrend: '+4.8%',
            subtitle: 'Analytics financiers consolidés pour le mois d\'Août 2026',
            chartLabels: ['Sem 1', 'Sem 2', 'Sem 3', 'Sem 4', 'En cours', 'Proj.'],
            chartGmvVals: ['10k€', '22k€', '34k€', '45k€', '54.2k€', '62k€'],
            chartGmvHeights: ['30%', '50%', '70%', '82%', '90%', '100%'],
            domGuadeloupe: '43% • 23,306 € (5,366 membres)', domGuadeloupeBar: '43%',
            domMartinique: '35% • 18,970 € (4,368 membres)', domMartiniqueBar: '35%',
            domGuyane: '14% • 7,588 € (1,747 membres)', domGuyaneBar: '14%',
            domReunion: '8% • 4,336 € (998 membres)', domReunionBar: '8%',
            cat1Vol: '20,400 €', cat1Count: '520 demandes', cat1Pct: '37.6%',
            cat2Vol: '14,300 €', cat2Count: '370 demandes', cat2Pct: '26.4%',
            cat3Vol: '9,800 €', cat3Count: '310 demandes', cat3Pct: '18.1%',
            cat4Vol: '5,900 €', cat4Count: '195 demandes', cat4Pct: '10.9%'
        },
        'quarter': {
            gmv: '138,400 €', gmvTrend: '+34.2%',
            comm: '20,760 €', commTrend: '+28.5%',
            mrr: '4,190 €/m', mrrTrend: '+22.4%',
            aov: '44.00 €', aovTrend: '+5.5%',
            users: '12,480', usersTrend: '+1,420 au Q3',
            newUsers: '+1,420', newUsersTrend: '+24.1%',
            deals: '4,120', dealsTrend: '98.8%',
            conv: '5.20%', convTrend: '+1.2%',
            kyc: '95.1%', kycTrend: 'Certifié',
            sla: '12 min', slaTrend: '-5 min',
            disputes: '0.32%', disputesTrend: '-0.20%',
            retention: '77.2%', retentionTrend: '+5.6%',
            subtitle: 'Synthèse trimestrielle de la plateforme pour le Troisième Trimestre (Q3 2026)',
            chartLabels: ['Juin', 'Juillet', 'Août', 'Sept (P)', 'Oct (P)', 'Bilan Q3'],
            chartGmvVals: ['38k€', '44k€', '54.2k€', '60k€', '68k€', '138.4k€'],
            chartGmvHeights: ['40%', '52%', '65%', '75%', '85%', '100%'],
            domGuadeloupe: '42% • 58,128 € (5,241 membres)', domGuadeloupeBar: '42%',
            domMartinique: '36% • 49,824 € (4,492 membres)', domMartiniqueBar: '36%',
            domGuyane: '14% • 19,376 € (1,747 membres)', domGuyaneBar: '14%',
            domReunion: '8% • 11,072 € (998 membres)', domReunionBar: '8%',
            cat1Vol: '52,100 €', cat1Count: '1,320 demandes', cat1Pct: '37.6%',
            cat2Vol: '36,600 €', cat2Count: '940 demandes', cat2Pct: '26.4%',
            cat3Vol: '25,000 €', cat3Count: '780 demandes', cat3Pct: '18.1%',
            cat4Vol: '15,200 €', cat4Count: '480 demandes', cat4Pct: '11.0%'
        },
        'year2026': {
            gmv: '420,800 €', gmvTrend: '+68.4%',
            comm: '63,120 €', commTrend: '+58.0%',
            mrr: '4,190 €/m', mrrTrend: '+45.0%',
            aov: '42.80 €', aovTrend: '+6.1%',
            users: '12,480', usersTrend: '+8,400 en 2026',
            newUsers: '+8,400', newUsersTrend: '+68.4%',
            deals: '12,840', dealsTrend: '99.0%',
            conv: '5.10%', convTrend: '+1.4%',
            kyc: '95.1%', kycTrend: 'Certifié',
            sla: '13 min', slaTrend: '-6 min',
            disputes: '0.38%', disputesTrend: '-0.25%',
            retention: '78.0%', retentionTrend: '+7.2%',
            subtitle: 'Analytics financiers et croissance annuelle globale sur l\'Année 2026',
            chartLabels: ['Q1 2026', 'Q2 2026', 'Q3 (Actuel)', 'Q4 (Est.)', 'Objectif', 'Total 2026'],
            chartGmvVals: ['82k€', '118k€', '138k€', '160k€', '400k€', '420.8k€'],
            chartGmvHeights: ['35%', '50%', '65%', '78%', '90%', '100%'],
            domGuadeloupe: '42% • 176,736 € (5,241 membres)', domGuadeloupeBar: '42%',
            domMartinique: '36% • 151,488 € (4,492 membres)', domMartiniqueBar: '36%',
            domGuyane: '14% • 58,912 € (1,747 membres)', domGuyaneBar: '14%',
            domReunion: '8% • 33,664 € (998 membres)', domReunionBar: '8%',
            cat1Vol: '158,200 €', cat1Count: '4,120 demandes', cat1Pct: '37.6%',
            cat2Vol: '111,500 €', cat2Count: '2,940 demandes', cat2Pct: '26.5%',
            cat3Vol: '76,100 €', cat3Count: '2,480 demandes', cat3Pct: '18.1%',
            cat4Vol: '46,300 €', cat4Count: '1,420 demandes', cat4Pct: '11.0%'
        }
    };

    async function updateAnalyticsDashboard(periodKey, territory) {
        let live = null;
        try {
            const mapped = periodKey === 'today' ? '7d' : (periodKey === 'this_month' || periodKey === 'quarter' ? '90d' : (periodKey === 'year2026' ? '12m' : periodKey));
            const terr = territory || document.getElementById('analyticsTerritorySelect')?.value || '';
            const res = await window.fetchWithAdminAuth(`/v1/admin/kpis?period=${encodeURIComponent(mapped)}&territory=${encodeURIComponent(terr === 'all' ? '' : terr)}`);
            const body = await res.json().catch(() => ({}));
            if (res.ok && body.success) live = body;
        } catch (e) {}
        const money = (n) => Number(n || 0).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });
        const emptyKpi = {
            gmv: '—', gmvTrend: '—',
            comm: '—', commTrend: '—',
            mrr: '—', mrrTrend: '—',
            aov: '—', aovTrend: '—',
            users: '—', usersTrend: '—',
            newUsers: '—', newUsersTrend: '—',
            deals: '—', dealsTrend: '—',
            conv: '—', convTrend: '—',
            kyc: '—', kycTrend: '—',
            sla: '—', slaTrend: '—',
            disputes: '—', disputesTrend: '—',
            retention: '—', retentionTrend: '—',
            subtitle: 'KPI live indisponibles — aucun chiffre de démonstration affiché',
            chartLabels: ['—', '—', '—', '—', '—', '—'],
            chartGmvVals: ['—', '—', '—', '—', '—', '—'],
            chartGmvHeights: ['8%', '8%', '8%', '8%', '8%', '8%'],
            domGuadeloupe: '—', domGuadeloupeBar: '0%',
            domMartinique: '—', domMartiniqueBar: '0%',
            domGuyane: '—', domGuyaneBar: '0%',
            domReunion: '—', domReunionBar: '0%',
            cat1Vol: '—', cat1Count: '—', cat1Pct: '—',
            cat2Vol: '—', cat2Count: '—', cat2Pct: '—',
            cat3Vol: '—', cat3Count: '—', cat3Pct: '—',
            cat4Vol: '—', cat4Count: '—', cat4Pct: '—'
        };
        const data = live ? {
            ...emptyKpi,
            gmv: money(live.gmvMonth),
            comm: money(live.mrrCommissions),
            users: String(live.activeMembers || 0),
            deals: String(live.activeMissions || 0),
            disputes: String(live.openDisputes || 0),
            kyc: live.activeMembers ? `${Math.round(((live.kycVerified || 0) / live.activeMembers) * 1000) / 10}%` : '—',
            subtitle: `Données réelles ${live.period || periodKey} · territoire ${live.territory || 'tous'}`,
            gmvTrend: 'base réelle',
            commTrend: 'base réelle',
            usersTrend: `${live.realMembers || 0} comptes réels`,
            dealsTrend: `${live.openRequests || 0} demandes ouvertes`
        } : emptyKpi;

        const elMap = {
            'kpiGmvVal': data.gmv, 'kpiGmvTrend': data.gmvTrend,
            'kpiCommVal': data.comm, 'kpiCommTrend': data.commTrend,
            'kpiMrrVal': data.mrr, 'kpiMrrTrend': data.mrrTrend,
            'kpiAovVal': data.aov, 'kpiAovTrend': data.aovTrend,
            'kpiUsersVal': data.users, 'kpiUsersTrend': data.usersTrend,
            'kpiNewUsersVal': data.newUsers, 'kpiNewUsersTrend': data.newUsersTrend,
            'kpiDealsVal': data.deals, 'kpiDealsTrend': data.dealsTrend,
            'kpiConvVal': data.conv, 'kpiConvTrend': data.convTrend,
            'kpiKycVal': data.kyc, 'kpiKycTrend': data.kycTrend,
            'kpiSlaVal': data.sla, 'kpiSlaTrend': data.slaTrend,
            'kpiDisputesVal': data.disputes, 'kpiDisputesTrend': data.disputesTrend,
            'kpiRetentionVal': data.retention, 'kpiRetentionTrend': data.retentionTrend,

            'domGuadeloupeVal': data.domGuadeloupe,
            'domMartiniqueVal': data.domMartinique,
            'domGuyaneVal': data.domGuyane,
            'domReunionVal': data.domReunion,

            'cat1Vol': data.cat1Vol, 'cat1Count': data.cat1Count, 'cat1Pct': data.cat1Pct + ' du volume',
            'cat2Vol': data.cat2Vol, 'cat2Count': data.cat2Count, 'cat2Pct': data.cat2Pct + ' du volume',
            'cat3Vol': data.cat3Vol, 'cat3Count': data.cat3Count, 'cat3Pct': data.cat3Pct + ' du volume',
            'cat4Vol': data.cat4Vol, 'cat4Count': data.cat4Count, 'cat4Pct': data.cat4Pct + ' du volume'
        };

        for (const [id, val] of Object.entries(elMap)) {
            const el = document.getElementById(id);
            if (el) {
                if (id.includes('Trend')) {
                    const isUp = val.includes('+') || val.includes('Certifié') || val.includes('100%');
                    el.innerHTML = `<i class="ph-bold ${isUp ? 'ph-trend-up' : 'ph-trend-down'}"></i> ${val}`;
                } else {
                    el.textContent = val;
                }
            }
        }

        const barMap = {
            'domGuadeloupeBar': data.domGuadeloupeBar,
            'domMartiniqueBar': data.domMartiniqueBar,
            'domGuyaneBar': data.domGuyaneBar,
            'domReunionBar': data.domReunionBar
        };
        for (const [id, pct] of Object.entries(barMap)) {
            const bar = document.getElementById(id);
            if (bar) bar.style.width = pct;
        }

        const subtitleEl = document.getElementById('financialChartSubtitle');
        if (subtitleEl) subtitleEl.textContent = data.subtitle;

        const chartWrap = document.getElementById('analyticsBarChartWrap');
        if (chartWrap) {
            const cols = chartWrap.querySelectorAll('.analytics-bar-col');
            cols.forEach((col, idx) => {
                const labelEl = col.querySelector('.analytics-bar-label');
                const valEl = col.querySelector('.analytics-bar-val');
                const fillEl = col.querySelector('.analytics-bar-fill');

                if (labelEl && data.chartLabels[idx]) labelEl.textContent = data.chartLabels[idx];
                if (valEl && data.chartGmvVals[idx]) valEl.textContent = data.chartGmvVals[idx];
                if (fillEl && data.chartGmvHeights[idx]) fillEl.style.height = data.chartGmvHeights[idx];
            });
        }
    }

    const periodPills = document.querySelectorAll('.period-pill');
    const customDateContainer = document.getElementById('customDateRangeContainer');

    periodPills.forEach(pill => {
        pill.addEventListener('click', () => {
            periodPills.forEach(p => p.classList.remove('active'));
            pill.classList.add('active');

            const periodKey = pill.getAttribute('data-period');
            if (periodKey === 'custom') {
                if (customDateContainer) customDateContainer.classList.add('active');
            } else {
                if (customDateContainer) customDateContainer.classList.remove('active');
                updateAnalyticsDashboard(periodKey);
            }
        });
    });

    const applyCustomDateBtn = document.getElementById('applyCustomDateBtn');
    if (applyCustomDateBtn) {
        applyCustomDateBtn.addEventListener('click', () => {
            const start = document.getElementById('startDateInput')?.value || '2026-07-01';
            const end = document.getElementById('endDateInput')?.value || '2026-08-04';
            updateAnalyticsDashboard('30d');
        });
    }

    const analyticsTerritorySelect = document.getElementById('analyticsTerritorySelect');
    if (analyticsTerritorySelect) {
        analyticsTerritorySelect.addEventListener('change', (e) => {
            const activePill = document.querySelector('.period-pill.active');
            updateAnalyticsDashboard(activePill ? activePill.getAttribute('data-period') : '30d', e.target.value);
        });
    }

    const exportBiReportBtn = document.getElementById('exportBiReportBtn');
    if (exportBiReportBtn) {
        exportBiReportBtn.addEventListener('click', () => {
            window.exportAdminReportCSV('payments');
        });
    }

    const refreshAnalyticsBtn = document.getElementById('refreshAnalyticsBtn');
    if (refreshAnalyticsBtn) {
        refreshAnalyticsBtn.addEventListener('click', () => {
            const activePill = document.querySelector('.period-pill.active');
            const key = activePill ? activePill.getAttribute('data-period') : '30d';
            updateAnalyticsDashboard(key);
            refreshDashboardData();
        });
    }

    // ==========================================================================
    // MODULE FINANCIER & ARBITRAGE DES LITIGES (DYNAMIQUE)
    // ==========================================================================
    let activeArbitrationTxId = null;

    function renderAdminTransactions() {
        const body = document.getElementById('adminTransactionsTableBody');
        if (!body || !window.LYANN_PAYMENTS || typeof window.LYANN_PAYMENTS.getTransactions !== 'function') return;
        
        const txs = window.LYANN_PAYMENTS.getTransactions();
        body.innerHTML = '';
        
        txs.forEach(t => {
            const row = document.createElement('tr');
            let statusLabel = '';
            if (t.status === 'en_cours') {
                statusLabel = '<span class="status-badge active" style="background:#3182CE; color:white;">EN COURS</span>';
            } else if (t.status === 'termine') {
                statusLabel = '<span class="status-badge verified" style="background:#4A7C59; color:white;">TERMINÉ ✔</span>';
            } else if (t.status === 'litige') {
                statusLabel = '<span class="status-badge suspended" style="background:#E76F51; color:white; font-weight:800;">LITIGE ⚠️</span>';
            } else if (t.status === 'rembourse') {
                statusLabel = '<span class="status-badge suspended" style="background:#718096; color:white;">REMBOURSÉ</span>';
            } else {
                statusLabel = `<span class="status-badge open">${t.status}</span>`;
            }

            const validsCount = t.milestones.filter(m => m.status === 'approved').length;
            const milestonesText = t.requiresMilestones ? `${validsCount} / ${t.milestones.length}` : 'Prestation unique';

            row.innerHTML = `
                <td><strong>#${t.id}</strong></td>
                <td>${t.customerName}</td>
                <td>${t.providerName}</td>
                <td>${t.title}</td>
                <td style="font-family: monospace; font-weight:700;">${t.amount.toFixed(2)} €</td>
                <td style="font-family: monospace;">${t.commissionAmount.toFixed(2)} €</td>
                <td>${statusLabel}</td>
                <td>${milestonesText}</td>
            `;
            body.appendChild(row);
        });
    }

    function renderAdminWallets() {
        const body = document.getElementById('adminWalletsTableBody');
        if (!body || !window.LYANN_PAYMENTS || typeof window.LYANN_PAYMENTS.getWallets !== 'function') return;
        
        const wallets = window.LYANN_PAYMENTS.getWallets();
        const members = {
            1: "Prestataire LYANN",
            2: "Marie-Line Popotte",
            3: "Jean-Michel Télèphe"
        };
        body.innerHTML = '';
        
        Object.entries(wallets).forEach(([id, w]) => {
            const row = document.createElement('tr');
            let kycBadge = '';
            if (w.kycStatus === 'verified') {
                kycBadge = '<span class="status-badge verified" style="background:#4A7C59; color:white;">VÉRIFIÉ ✔</span>';
            } else if (w.kycStatus === 'pending') {
                kycBadge = '<span class="status-badge open" style="background:#D69E2E; color:white;">EN COURS ⏳</span>';
            } else {
                kycBadge = '<span class="status-badge suspended" style="background:#E53E3E; color:white;">INCOMPLET ❌</span>';
            }

            row.innerHTML = `
                <td><strong>${members[id] || 'Prestataire #' + id}</strong></td>
                <td style="font-family: monospace; font-size: 0.8rem;">${w.stripeAccountId}</td>
                <td>${kycBadge}</td>
                <td style="font-family: monospace; font-weight:700;">${w.pendingBalance.toFixed(2)} €</td>
                <td style="font-family: monospace; font-weight:700; color:#81E6D9;">${w.availableBalance.toFixed(2)} €</td>
            `;
            body.appendChild(row);
        });
    }

    function updateAdminFinancesSummary() {
        if (!window.LYANN_PAYMENTS || typeof window.LYANN_PAYMENTS.getBIReport !== 'function') {
            return;
        }
        const metrics = window.LYANN_PAYMENTS.getBIReport();
        const elGmv = document.getElementById('adminGmvDisplay');
        const elEscrow = document.getElementById('adminEscrowDisplay');
        const elCom = document.getElementById('adminCommissionsDisplay');
        const elProt = document.getElementById('adminProtectionsDisplay');

        if (elGmv) elGmv.textContent = `${metrics.gmv.toFixed(2)} €`;
        if (elEscrow) elEscrow.textContent = `${metrics.pendingEscrowFunds.toFixed(2)} €`;
        if (elCom) elCom.textContent = `${metrics.platformFeeRevenue.toFixed(2)} €`;
        if (elProt) elProt.textContent = `${metrics.protectionRevenue.toFixed(2)} €`;

        // Écraser les KPIs BI du haut de page
        const biGmv = document.getElementById('kpiGmvVal');
        const biCom = document.getElementById('kpiCommVal');
        if (biGmv) biGmv.textContent = `${metrics.gmv.toFixed(2)} €`;
        if (biCom) biCom.textContent = `${metrics.platformFeeRevenue.toFixed(2)} €`;
    }

    function checkActiveDisputes() {
        const card = document.getElementById('adminDisputeArbitrationCard');
        if (!card || !window.LYANN_PAYMENTS || typeof window.LYANN_PAYMENTS.getTransactions !== 'function') return;

        const txs = window.LYANN_PAYMENTS.getTransactions();
        const disputeTx = txs.find(t => t.status === 'litige' && t.dispute && t.dispute.status === 'open');

        if (!disputeTx) {
            card.style.display = 'none';
            activeArbitrationTxId = null;
            return;
        }

        activeArbitrationTxId = disputeTx.id;
        card.style.display = 'block';

        // Détails
        const details = document.getElementById('arbitrationDisputeDetails');
        const disp = disputeTx.dispute;
        details.innerHTML = `
            <div><strong>ID Prestation :</strong> #${disputeTx.id}</div>
            <div><strong>Nom Litige :</strong> ${disp.id}</div>
            <div><strong>Projet :</strong> ${disputeTx.title}</div>
            <div><strong>Client (Demandeur) :</strong> ${disputeTx.customerName}</div>
            <div><strong>Prestataire :</strong> ${disputeTx.providerName}</div>
            <div><strong>Motif :</strong> <span style="color:#FC8181; font-weight:700;">${disp.reason}</span></div>
            <div style="margin-top: 8px; font-style: italic; background:rgba(0,0,0,0.1); padding:8px; border-radius:4px;">"${disp.description}"</div>
        `;

        // Preuves
        const evidence = document.getElementById('arbitrationEvidenceList');
        evidence.innerHTML = '';
        if (disp.evidenceFiles.length === 0) {
            evidence.innerHTML = '<span style="font-size:0.8rem; color:var(--admin-text-muted);">Aucune preuve photo.</span>';
        } else {
            disp.evidenceFiles.forEach(file => {
                if (file.url && file.url !== '#') {
                    const img = document.createElement('img');
                    img.src = file.url;
                    img.alt = file.name;
                    img.style.width = '65px';
                    img.style.height = '65px';
                    img.style.objectFit = 'cover';
                    img.style.borderRadius = '6px';
                    img.style.border = '1px solid var(--admin-border)';
                    evidence.appendChild(img);
                } else {
                    const span = document.createElement('span');
                    span.textContent = `📎 ${file.name}`;
                    span.style.fontSize = '0.78rem';
                    evidence.appendChild(span);
                }
            });
        }

        // Dialogue
        const chat = document.getElementById('arbitrationChatBox');
        chat.innerHTML = '';
        disp.messages.forEach(msg => {
            const bubble = document.createElement('div');
            bubble.style.padding = '6px 10px';
            bubble.style.borderRadius = '6px';
            bubble.style.marginBottom = '6px';
            bubble.style.lineHeight = '1.3';
            if (msg.sender === 'client') {
                bubble.style.background = 'rgba(123, 197, 227, 0.12)';
                bubble.style.alignSelf = 'flex-start';
                bubble.innerHTML = `<span style="color:#7BC5E3; font-weight:700;">Client:</span> ${msg.text}`;
            } else {
                bubble.style.background = 'rgba(229, 179, 69, 0.12)';
                bubble.style.alignSelf = 'flex-end';
                bubble.innerHTML = `<span style="color:#E5B345; font-weight:700;">Prestataire:</span> ${msg.text}`;
            }
            chat.appendChild(bubble);
        });
        chat.scrollTop = chat.scrollHeight;
    }

    function refreshDashboardData() {
        renderAdminTransactions();
        renderAdminWallets();
        updateAdminFinancesSummary();
        checkActiveDisputes();
    }

    // Enregistrement des configurations
    const configForm = document.getElementById('adminFinancesConfigForm');
    if (configForm) {
        if (window.LYANN_PAYMENTS && typeof window.LYANN_PAYMENTS.getConfig === 'function') {
            const rates = window.LYANN_PAYMENTS.getConfig();
            const commissionInput = document.getElementById('configCommissionRate');
            const protectionInput = document.getElementById('configProtectionFee');
            if (commissionInput) commissionInput.value = rates.commissionRate;
            if (protectionInput) protectionInput.value = rates.protectionFee;
        }
        configForm.addEventListener('submit', (e) => {
            e.preventDefault();
            alert('Les commissions et verrous financiers ne peuvent pas être modifiés depuis le back-office.');
        });
    }

    // Arbitration Actions
    document.getElementById('btnArbitrateRefundClient')?.addEventListener('click', () => {
        if (activeArbitrationTxId && confirm("Marquer la médiation comme terminée et procéder au remboursement du client ?")) {
            alert('Arbitrage financier interdit depuis cet écran. Les verrous Stripe restent actifs.');
        }
    });

    document.getElementById('btnArbitratePayProvider')?.addEventListener('click', () => {
        if (activeArbitrationTxId && confirm("Valider les travaux et libérer les fonds restants au prestataire ?")) {
            alert('Libération de fonds interdite depuis cet écran.');
        }
    });

    document.getElementById('btnArbitrateSplit50')?.addEventListener('click', () => {
        if (activeArbitrationTxId && confirm("Fermer le litige avec une répartition amiable de 50/50 ?")) {
            alert('Arbitrage 50/50 interdit depuis cet écran.');
        }
    });

    // Événements de synchronisation en direct avec le simulateur
    window.addEventListener('lyann_payment_tx_changed', refreshDashboardData);
    window.addEventListener('lyann_payment_wallets_changed', refreshDashboardData);
    window.addEventListener('lyann_payment_config_changed', refreshDashboardData);

    // Rendu dynamique du journal des notifications
    function renderNotificationsLogTable() {
        const tableBody = document.getElementById('notificationsLogTableBody');
        if (!tableBody) return;

        if (!window.LYANN_NOTIFICATIONS) {
            tableBody.innerHTML = `<tr><td colspan="6" style="text-align: center; color: var(--admin-text-muted); padding: 24px;">Module de notification indisponible.</td></tr>`;
            return;
        }

        const logs = window.LYANN_NOTIFICATIONS.getLogs();
        if (logs.length === 0) {
            tableBody.innerHTML = `<tr><td colspan="6" style="text-align: center; color: var(--admin-text-muted); padding: 24px;">Aucune notification automatique transmise pour le moment.</td></tr>`;
            return;
        }

        tableBody.innerHTML = logs.map(log => {
            const date = new Date(log.timestamp);
            const timeStr = date.toLocaleDateString('fr-FR') + ' ' + date.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
            
            const isEmail = log.channel === 'email';
            const channelBadge = isEmail 
                ? '<span class="status-badge" style="background: rgba(59, 130, 246, 0.15); color: #3B82F6;"><i class="ph ph-envelope"></i> EMAIL</span>' 
                : '<span class="status-badge" style="background: rgba(16, 185, 129, 0.15); color: #10B981;"><i class="ph ph-chat-text"></i> SMS</span>';
            
            const isSent = log.status === 'sent';
            const statusBadge = isSent 
                ? '<span class="status-badge active">TWILIO / SENDGRID ✅</span>' 
                : '<span class="status-badge" style="background: rgba(229, 175, 47, 0.15); color: #E5AF2F;"><i class="ph ph-monitor"></i> SIMULÉ 🖥️</span>';

            const cleanContent = log.content ? log.content.replace(/<[^>]*>/g, '').trim().substring(0, 80) + '...' : '';

            return `
                <tr>
                    <td>${timeStr}</td>
                    <td><strong>${log.recipientName}</strong></td>
                    <td style="font-family: monospace; font-size: 0.82rem;">${log.recipientContact}</td>
                    <td>${channelBadge}</td>
                    <td>
                        <div style="font-weight: 700; font-size: 0.85rem; margin-bottom: 2px;">${log.subject}</div>
                        <div style="font-size: 0.78rem; color: var(--admin-text-muted); max-width: 320px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis;" title="${cleanContent}">${cleanContent}</div>
                    </td>
                    <td>${statusBadge}</td>
                </tr>
            `;
        }).join('');
    }

    // --------------------------------------------------------------------------
    // REGISTRE DE MODÉRATION & SIGNALEMENTS EN DIRECT
    // --------------------------------------------------------------------------
    function renderAdminReports() {
        if (typeof window.loadAdminSection === 'function') window.loadAdminSection('sec-content');
    }

    window.adminSanctionUser = function() {
        alert('Le blocage d’un membre se fait depuis son profil. Ce registre ne sanctionne personne tout seul.');
    };

    window.adminDismissReport = function(repId) {
        if (typeof window.adminUpdateReport === 'function') return window.adminUpdateReport(repId, 'user', 'DISMISSED');
    };

    // --------------------------------------------------------------------------
    // AGENTS LYANN & REAL DB API ENDPOINTS INTEGRATION (STRICT REAL DATA ONLY)
    // --------------------------------------------------------------------------
    let globalKillSwitchActive = false;

    function adminMetricText(metric, format) {
        if (!metric || metric.available === false || metric.value == null) return 'Indisponible';
        if (format === 'euro') return Number(metric.value).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });
        if (format === 'pct') return `${Math.round(Number(metric.value) * 100)} %`;
        if (format === 'hours') return `${Number(metric.value).toFixed(1)} h`;
        return String(metric.value);
    }

    function renderActionRows(items, containerId, queue) {
        const el = document.getElementById(containerId);
        if (!el) return;
        if (queue && queue.available === false && !(items && items.length)) {
            el.innerHTML = '<p class="maison-muted">File d’action indisponible. Les compteurs n’ont pas pu être lus.</p>';
            return;
        }
        const warning = queue && queue.partial
            ? '<p class="maison-muted">Certaines sources n’ont pas répondu. Les alertes ci-dessous sont partielles.</p>'
            : '';
        if (!items || !items.length) {
            el.innerHTML = `${warning}<p class="maison-muted">Rien à traiter pour le moment.</p>`;
            return;
        }
        el.innerHTML = warning + items.map((item) => `
            <button type="button" class="admin-action-row" data-action-section="${window.adminEscape(item.section)}" data-action-filter="${window.adminEscape(item.filter || '')}">
                <span><strong>${window.adminEscape(item.title)}</strong></span>
                <span class="status-badge pending">${window.adminEscape(item.count)}</span>
            </button>
        `).join('');
        el.querySelectorAll('[data-action-section]').forEach((btn) => {
            btn.addEventListener('click', () => {
                const section = btn.getAttribute('data-action-section');
                const filter = btn.getAttribute('data-action-filter');
                document.querySelector(`.admin-nav-item[data-section="${section}"]`)?.click();
                if (filter === 'unanswered') {
                    const status = document.getElementById('requestStatusFilter');
                    if (status) {
                        status.value = 'OPEN';
                        status.dispatchEvent(new Event('change'));
                    }
                }
            });
        });
    }

    window.loadAdminControlCenter = async function loadAdminControlCenter() {
        const period = document.getElementById('adminPeriodFilter')?.value || '30d';
        const territory = document.getElementById('adminTerritoryFilter')?.value || 'all';
        const qs = `period=${encodeURIComponent(period)}&territory=${encodeURIComponent(territory)}`;
        try {
            const res = await window.fetchWithAdminAuth(`/v1/admin/control-center?${qs}`);
            const data = await res.json().catch(() => ({}));
            if (!res.ok || !data.success) {
                renderUnavailableState('kpiContainer');
                renderActionRows([], 'pilotageActionList', { available: false });
                renderActionRows([], 'actionCenterList', { available: false });
                return;
            }
            const kpis = data.kpis || {};
            const metrics = kpis.metrics || {};
            const set = (id, metric, format) => {
                const node = document.getElementById(id);
                if (!node) return;
                node.textContent = adminMetricText(metric, format);
                node.classList.toggle('admin-metric-unavailable', !metric || metric.available === false);
            };
            set('kpiTotalUsers', metrics.realMembers);
            set('kpiOpenRequests', metrics.openRequests);
            set('kpiGmv', metrics.gmvPeriod, 'euro');
            set('kpiRevenue', metrics.collectedCommissions, 'euro');
            set('kpiBokantajApproved', metrics.bokantajApproved);
            set('kpiActiveBots', metrics.editorialPending);
            set('kpiOpenDisputes', metrics.openDisputes);
            const usersSub = document.getElementById('kpiUsersSub');
            if (usersSub) usersSub.textContent = `Maison : ${adminMetricText(metrics.seedMembers)} · agents : ${adminMetricText(metrics.editorialAgents)} · KYC : ${adminMetricText(metrics.kycVerified)} · nouveaux : ${adminMetricText(metrics.newRealMembers)}`;
            const recent = document.getElementById('attentionRecent');
            if (recent) recent.textContent = `Période ${kpis.period || period} (${kpis.period_kind || ''}). Membres actifs : non mesurables.`;
            const mix = document.getElementById('kpiActivityMix');
            if (mix) mix.textContent = `Organique ${adminMetricText(metrics.bokantajOrganic)} · maison ${adminMetricText(metrics.bokantajAdministered)} · agents ${adminMetricText(metrics.bokantajEditorial)} · auteur inconnu ${adminMetricText(metrics.bokantajUnknown)}`;
            const freshness = document.getElementById('adminDataFreshness');
            if (freshness) freshness.textContent = `Dernière actualisation : ${new Date(data.generated_at || Date.now()).toLocaleString('fr-FR')}`;
            const actionBadge = document.getElementById('sidebarActionBadge');
            if (actionBadge) actionBadge.textContent = String((data.actions || []).length);
            const editorialBadge = document.getElementById('sidebarEditorialBadge');
            if (editorialBadge && metrics.editorialPending?.available) editorialBadge.textContent = String(metrics.editorialPending.value);
            const disputeBadge = document.getElementById('sidebarDisputeBadge');
            if (disputeBadge && metrics.openDisputes?.available) disputeBadge.textContent = String(metrics.openDisputes.value);
            const maisonBadge = document.getElementById('sidebarMaisonBadge');
            if (maisonBadge && metrics.seedMembers?.available) maisonBadge.textContent = String(metrics.seedMembers.value);
            renderActionRows(data.actions || [], 'pilotageActionList', data.actionQueue);
            renderActionRows(data.actions || [], 'actionCenterList', data.actionQueue);
        } catch (error) {
            console.warn('control-center', error);
            renderUnavailableState('kpiContainer');
            renderActionRows([], 'pilotageActionList', { available: false });
            renderActionRows([], 'actionCenterList', { available: false });
        }
        try {
            const market = await window.fetchWithAdminAuth(`/v1/admin/marketplace-stats?${qs}`);
            const body = await market.json().catch(() => ({}));
            if (!market.ok || !body.success) {
                const grid = document.getElementById('marketplaceKpiGrid');
                if (grid) grid.innerHTML = '<p class="maison-muted">Statistiques marketplace indisponibles.</p>';
                return;
            }
            const grid = document.getElementById('marketplaceKpiGrid');
            if (grid) {
                const cards = [
                    ['Membres réels', body.metrics.realMembers],
                    ['Profils maison', body.metrics.seedMembers],
                    ['Agents éditoriaux', body.metrics.editorialAgents],
                    ['Nouveaux membres', body.metrics.newRealMembers],
                    ['Profils complétés', body.metrics.completedProfiles],
                    ['Membres actifs', body.metrics.activeMembers],
                    ['Annonces (période)', body.metrics.requestsInPeriod],
                    ['Sans devis 24 h', body.metrics.unanswered24h],
                    ['Sans devis 48 h', body.metrics.unanswered48h],
                    ['Sans premier contact', body.metrics.noFirstContact],
                    ['Sans mission confirmée', body.metrics.noConfirmedMission],
                    ['Délai 1er devis', body.metrics.medianFirstQuoteHours, 'hours'],
                    ['Devis émis (période)', body.metrics.quotesIssued],
                    ['Acceptations datées', body.metrics.quotesAcceptedInPeriod],
                    ['Missions créées', body.metrics.missionsCreated],
                    ['Missions terminées', body.metrics.missionsCompleted],
                    ['Conversion annonce → devis', body.metrics.conversionRequestToQuote, 'pct'],
                    ['Conversion devis → accepté', body.metrics.conversionQuoteToAccept, 'pct'],
                    ['Bokantaj organique', body.metrics.bokantajOrganic],
                    ['Bokantaj maison', body.metrics.bokantajAdministered],
                    ['Bokantaj agents', body.metrics.bokantajEditorial],
                    ['Bokantaj auteur inconnu', body.metrics.bokantajUnknown]
                ];
                grid.innerHTML = cards.map(([label, metric, format]) => `
                    <div class="admin-card kpi-card">
                        <div class="kpi-data">
                            <div class="kpi-label">${label}</div>
                            <div class="kpi-value">${adminMetricText(metric, format)}</div>
                            <div class="kpi-sub">${window.adminEscape((metric && metric.kind) || '')} — ${window.adminEscape((metric && (metric.error || metric.definition)) || '')}</div>
                        </div>
                    </div>
                `).join('');
            }
            const table = document.getElementById('marketplaceTerritoryTable');
            if (table) {
                if (body.byTerritoryAvailable === false) {
                    table.innerHTML = `<p class="maison-muted">Répartition territoriale indisponible : ${window.adminEscape(body.byTerritoryError || 'jeu incomplet')}</p>`;
                } else {
                    const rows = body.byTerritory || [];
                    table.innerHTML = rows.length
                        ? `<table class="admin-table"><thead><tr><th>Territoire</th><th>Annonces (période)</th><th>Ouvertes</th></tr></thead><tbody>${rows.map((row) => `<tr><td>${window.adminEscape(row.territory)}</td><td>${row.requests}</td><td>${row.open == null ? '—' : row.open}</td></tr>`).join('')}</tbody></table>`
                        : '<p class="maison-muted">Aucune annonce dans cette fenêtre.</p>';
                }
            }
            const missing = document.getElementById('marketplaceMissing');
            if (missing) {
                missing.innerHTML = (body.missingInstrumentation || []).map((row) => `<li><strong>${window.adminEscape(row.event)}</strong> — ${window.adminEscape(row.why)}</li>`).join('');
            }
        } catch (_error) {
            /* marketplace is optional if KPIs already loaded */
        }
    };

    document.getElementById('adminPeriodFilter')?.addEventListener('change', () => window.loadAdminControlCenter());
    document.getElementById('adminTerritoryFilter')?.addEventListener('change', () => window.loadAdminControlCenter());
    document.getElementById('gotoActionCenterBtn')?.addEventListener('click', () => {
        document.querySelector('.admin-nav-item[data-section="sec-action"]')?.click();
    });

    async function loadAdminRealData() {
        // 1. Fetch persistent Kill Switch state from DB
        try {
            const res = await window.fetchWithAdminAuth('/v1/admin/kill-switch/global');
            if (res.ok) {
                const data = await res.json();
                globalKillSwitchActive = !!data.suspended;
                const kpiStatus = document.getElementById('kpiKillSwitchStatus');
                const btnKill = document.getElementById('globalKillSwitchBtn');
                if (kpiStatus) {
                    kpiStatus.textContent = globalKillSwitchActive ? 'SUSPENDU 🛑' : 'OPÉRATIONNEL';
                    kpiStatus.style.color = globalKillSwitchActive ? '#EF4444' : '#4A7C59';
                }
                if (btnKill) {
                    btnKill.innerHTML = globalKillSwitchActive ?
                        '<i class="ph-bold ph-play"></i> Réactiver les agents' :
                        '<i class="ph-bold ph-power"></i> Suspendre les agents';
                    btnKill.style.background = '';
                }
            }
        } catch (e) {
            console.warn("API /v1/admin/kill-switch/global fetch error:", e);
        }

        if (typeof window.loadAdminControlCenter === 'function') {
            await window.loadAdminControlCenter();
        }

        // 3. Load Agents from /v1/admin/agents
        try {
            const res = await window.fetchWithAdminAuth('/v1/admin/agents');
            if (res.ok) {
                const data = await res.json();
                if (data.success && data.data_available && Array.isArray(data.agents)) {
                    renderAgentsGrid(data.agents);
                } else {
                    renderUnavailableAgentsState();
                }
            } else {
                renderUnavailableAgentsState();
            }
        } catch (e) {
            console.warn("API /v1/admin/agents error:", e);
            renderUnavailableAgentsState();
        }

        // 4. Load Agent Tasks & Approvals from /v1/admin/agent-tasks
        try {
            const res = await window.fetchWithAdminAuth('/v1/admin/agent-tasks');
            if (res.ok) {
                const data = await res.json();
                if (data.success && data.data_available && Array.isArray(data.tasks)) {
                    renderAgentTasksTable(data.tasks);
                    renderApprovalCenter(data.tasks.filter(t => t.requires_approval && t.approval_status === 'PENDING'));
                } else {
                    renderUnavailableTasksState();
                }
            } else {
                renderUnavailableTasksState();
            }
        } catch (e) {
            console.warn("API /v1/admin/agent-tasks error:", e);
            renderUnavailableTasksState();
        }

        // 5. Load Audit Logs from /v1/admin/audit-logs
        try {
            const res = await window.fetchWithAdminAuth('/v1/admin/audit-logs');
            if (res.ok) {
                const data = await res.json();
                if (data.success && data.data_available && Array.isArray(data.logs)) {
                    renderAuditLogsTable(data.logs);
                } else {
                    renderUnavailableAuditState();
                }
            } else {
                renderUnavailableAuditState();
            }
        } catch (e) {
            console.warn("API /v1/admin/audit-logs error:", e);
            renderUnavailableAuditState();
        }
    }
    function renderUnavailableState(containerId) {
        const ids = ['kpiTotalUsers', 'kpiOpenRequests', 'kpiGmv', 'kpiRevenue', 'kpiBokantajApproved', 'kpiActiveBots', 'kpiOpenDisputes'];
        let marked = false;
        ids.forEach((id) => {
            const node = document.getElementById(id);
            if (!node) return;
            node.textContent = 'Indisponible';
            node.classList.add('admin-metric-unavailable');
            marked = true;
        });
        if (marked) return;
        const container = document.getElementById(containerId);
        if (!container) return;
        container.innerHTML = `
            <div style="padding: 16px; text-align: center; color: var(--admin-brand-yellow); font-size: 0.85rem;">
                <i class="ph-bold ph-warning"></i> Métriques temporairement indisponibles
            </div>
        `;
    }

    function renderUnavailableAgentsState() {
        const container = document.getElementById('agentsContainer');
        if (!container) return;
        container.innerHTML = `
            <div style="grid-column: 1 / -1; padding: 28px; text-align: center; background: rgba(229,179,69,0.06); border: 1px dashed rgba(229,179,69,0.3); border-radius: 14px;">
                <i class="ph-bold ph-warning-circle" style="font-size: 2.2rem; color: var(--admin-brand-yellow); margin-bottom: 8px;"></i>
                <h3 style="color: var(--admin-brand-yellow); font-size: 1.05rem; margin-bottom: 6px;">Données temporairement indisponibles</h3>
                <p style="font-size: 0.85rem; color: var(--admin-text-muted); margin-bottom: 14px; max-width: 500px; margin-left: auto; margin-right: auto;">
                    La table des Agents LYANN est en cours d'initialisation en base de données Production (Migration 12 requise sur Supabase).
                </p>
                <button type="button" class="admin-btn admin-btn-sm admin-btn-secondary" data-admin-wired="1" onclick="window.loadAdminRealData()"><i class="ph-bold ph-arrows-clockwise"></i> Réessayer la connexion DB</button>
            </div>
        `;
    }

    function renderUnavailableTasksState() {
        const tbody = document.getElementById('agentTasksTableBody');
        if (tbody) {
            tbody.innerHTML = `<tr><td colspan="8" style="text-align: center; color: var(--admin-brand-yellow); padding: 18px;"><i class="ph-bold ph-warning"></i> Données temporairement indisponibles <button class="admin-btn admin-btn-sm admin-btn-secondary" style="margin-left: 10px;" onclick="window.loadAdminRealData()"><i class="ph-bold ph-arrows-clockwise"></i> Réessayer</button></td></tr>`;
        }
    }

    function renderUnavailableAuditState() {
        const tbody = document.querySelector('#auditLogsAdminTable tbody');
        if (tbody) {
            tbody.innerHTML = `<tr><td colspan="6" style="text-align: center; color: var(--admin-brand-yellow); padding: 18px;"><i class="ph-bold ph-warning"></i> Données temporairement indisponibles <button class="admin-btn admin-btn-sm admin-btn-secondary" style="margin-left: 10px;" onclick="window.loadAdminRealData()"><i class="ph-bold ph-arrows-clockwise"></i> Réessayer</button></td></tr>`;
        }
    }

    function renderAgentsGrid(agents) {
        const container = document.getElementById('agentsContainer');
        if (!container) return;

        const kpiCount = document.getElementById('kpiAgentsCount');
        if (kpiCount) kpiCount.textContent = agents.length;

        container.innerHTML = agents.map(agent => {
            const autonomyLabels = ['L0 — Observation', 'L1 — Assisté', 'L2 — Autonome Limité', 'L3 — Autonome'];
            const autonomyText = autonomyLabels[agent.autonomy_level || 0] || 'L0';
            const statusClass = agent.status === 'ACTIF' ? 'active' : (agent.status === 'PAUSE' || agent.status === 'SUSPENDU' ? 'suspended' : 'pending');
            const tagsHtml = (agent.specialities || []).map(t => `<span class="status-badge" style="background: rgba(123, 197, 227, 0.15); color: var(--admin-brand-sky); border: 1px solid rgba(123, 197, 227, 0.3); font-size: 0.7rem;">${window.adminEscape(t)}</span>`).join(' ');

            return `
                <div class="admin-card editorial-bot" style="cursor: pointer;" onclick="window.openAgentDetailDrawer('${window.adminEscape(agent.id)}')">
                    <div class="editorial-bot-head">
                        <img src="${window.adminEscape(agent.avatar || 'lyann-avatar-placeholder.svg')}" alt="">
                        <div>
                            <h3>${window.adminEscape(agent.agent_name)}</h3>
                            <p class="maison-muted" style="margin:2px 0 0;">${window.adminEscape(agent.zones ? (Array.isArray(agent.zones) ? agent.zones.join(', ') : agent.zones) : 'DOM')}</p>
                        </div>
                        <span class="status-badge ${statusClass}">${window.adminEscape(agent.status)}</span>
                    </div>
                    <p class="maison-muted" style="margin:0;">Autonomie : <strong>${window.adminEscape(autonomyText)}</strong></p>
                    <p class="maison-muted" style="margin:0;">Mission : ${window.adminEscape(agent.current_mission || 'Animation réseau')}</p>
                    <div style="display: flex; gap: 4px; flex-wrap: wrap;">${tagsHtml}</div>
                    <div class="maison-muted">Dernière activité : ${window.adminEscape(agent.last_activity_at || 'Récemment')}</div>
                </div>
            `;
        }).join('');
    }

    function renderAgentTasksTable(tasks) {
        const tbody = document.getElementById('agentTasksTableBody');
        if (!tbody) return;

        if (!tasks || tasks.length === 0) {
            tbody.innerHTML = `<tr><td colspan="8" style="text-align: center; color: var(--admin-text-muted); padding: 16px;">Aucune tâche programmée dans le moteur.</td></tr>`;
            return;
        }

        tbody.innerHTML = tasks.map(task => {
            const statusClass = task.status === 'COMPLETED' ? 'verified' : (task.status === 'WAITING_APPROVAL' ? 'pending' : 'active');
            return `
                <tr>
                    <td style="font-family: var(--admin-font-mono); font-size: 0.8rem; color: var(--admin-brand-yellow);">${window.adminEscape(task.id || '#TSK-101')}</td>
                    <td><strong>${window.adminEscape(task.agent_name || 'Agent LYANN')}</strong></td>
                    <td style="max-width: 250px;">${window.adminEscape(task.instruction || task.title)}</td>
                    <td><span class="status-badge" style="background: rgba(255,255,255,0.1); color: #FFF;">${window.adminEscape(task.task_type || 'BOKANTAJ_POST')}</span></td>
                    <td><span class="status-badge active">L${window.adminEscape(task.autonomy_level || 1)}</span></td>
                    <td><span class="status-badge ${statusClass}">${window.adminEscape(task.status)}</span></td>
                    <td style="font-size: 0.8rem;">${window.adminEscape(new Date(task.scheduled_at || Date.now()).toLocaleString('fr-FR'))}</td>
                    <td>
                        ${task.requires_approval && task.status === 'WAITING_APPROVAL' ?
                            `<button class="admin-btn admin-btn-sm admin-btn-primary" onclick="window.approveAgentTask('${window.adminEscape(task.id)}', 'APPROVED')"><i class="ph-bold ph-check"></i> Approuver</button>
                             <button class="admin-btn admin-btn-sm admin-btn-danger" onclick="window.approveAgentTask('${window.adminEscape(task.id)}', 'REJECTED')"><i class="ph-bold ph-x"></i> Refuser</button>`
                            : `<button type="button" class="admin-btn admin-btn-sm admin-btn-secondary" data-admin-wired="1" onclick="window.openAgentTaskPanel('${window.adminEscape(task.id)}')"><i class="ph-bold ph-eye"></i> Détails</button>
                             <button type="button" class="admin-btn admin-btn-sm admin-btn-secondary" data-admin-wired="1" onclick="window.openAgentTaskPanel('${window.adminEscape(task.id)}', true)"><i class="ph-bold ph-pencil"></i> Modifier</button>`
                        }
                    </td>
                </tr>
            `;
        }).join('');
    }

    function renderApprovalCenter(pendingTasks) {
        const container = document.getElementById('approvalItemsList');
        const countSpan = document.getElementById('pendingApprovalsCount');
        const badgeCount = document.getElementById('approvalsBadgeCount');

        if (countSpan) countSpan.textContent = pendingTasks ? pendingTasks.length : 0;
        if (badgeCount) badgeCount.textContent = pendingTasks ? pendingTasks.length : 0;

        if (!container) return;

        if (!pendingTasks || pendingTasks.length === 0) {
            container.innerHTML = `<div style="padding: 20px; text-align: center; color: var(--admin-text-muted);">🎉 Aucune validation en attente dans le Centre d'Approbation.</div>`;
            return;
        }

        container.innerHTML = pendingTasks.map(task => `
            <div style="background: var(--admin-bg); border: 1px solid var(--admin-border); padding: 14px; border-radius: 10px; margin-bottom: 10px; display: flex; justify-content: space-between; align-items: center;">
                <div>
                    <div style="font-size: 0.78rem; color: var(--admin-brand-yellow); font-family: var(--admin-font-mono);">Action préparée par ${window.adminEscape(task.agent_name || 'Agent LYANN')}</div>
                    <strong style="font-size: 0.95rem; color: var(--admin-text-main);">${window.adminEscape(task.title || task.instruction)}</strong>
                    <div style="font-size: 0.82rem; color: var(--admin-text-muted); margin-top: 4px;">Périmètre : ${window.adminEscape(task.metadata?.territory || 'Guadeloupe')}</div>
                </div>
                <div style="display: flex; gap: 8px;">
                    <button class="admin-btn admin-btn-sm admin-btn-primary" onclick="window.approveAgentTask('${window.adminEscape(task.id)}', 'APPROVED')"><i class="ph-bold ph-check"></i> Approuver & Publier</button>
                    <button type="button" class="admin-btn admin-btn-sm admin-btn-secondary" data-admin-wired="1" onclick="window.openAgentTaskPanel('${window.adminEscape(task.id)}', true)"><i class="ph-bold ph-pencil"></i> Modifier</button>
                    <button class="admin-btn admin-btn-sm admin-btn-danger" onclick="window.approveAgentTask('${window.adminEscape(task.id)}', 'REJECTED')"><i class="ph-bold ph-x"></i> Refuser</button>
                </div>
            </div>
        `).join('');
    }

    function renderAuditLogsTable(logs) {
        const tbody = document.querySelector('#auditLogsAdminTable tbody');
        if (!tbody) return;

        if (!logs || logs.length === 0) return;

        tbody.innerHTML = logs.map(log => `
            <tr>
                <td style="font-family: var(--admin-font-mono); font-size: 0.8rem;">${window.adminEscape(new Date(log.created_at || Date.now()).toLocaleString('fr-FR'))}</td>
                <td><strong style="color: var(--admin-brand-yellow);">${window.adminEscape(log.actor_type)}: ${window.adminEscape(log.actor_id)}</strong></td>
                <td><span class="status-badge verified">${window.adminEscape(log.action)}</span></td>
                <td>${window.adminEscape(log.target_type || 'Système')}</td>
                <td>${window.adminEscape(log.target_id || 'N/A')}</td>
                <td>${window.adminEscape(log.reason || 'Operation administrative enregistree')}</td>
            </tr>
        `).join('');
    }

    // Global Kill Switch Event Handler
    const globalKillSwitchBtn = document.getElementById('globalKillSwitchBtn');
    if (globalKillSwitchBtn) {
        globalKillSwitchBtn.addEventListener('click', async () => {
            const nextState = !globalKillSwitchActive;
            const confirmMsg = nextState ?
                "🚨 URGENT — SUSPENDRE TOUS LES AGENTS LYANN ?\n\nCette action va arrêter immédiatement toutes les tâches automatiques, réponses et publications programmées." :
                "🟢 RÉACTIVER LA FLOTTE D'AGENTS LYANN ?\n\nLes agents reprendront leurs tâches selon leurs niveaux d'autonomie.";

            if (confirm(confirmMsg)) {
                try {
                    const res = await window.fetchWithAdminAuth('/v1/admin/kill-switch/global', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ suspended: nextState, reason: 'Command Center Kill Switch Toggle' })
                    });
                    if (res.ok) {
                        const data = await res.json();
                        globalKillSwitchActive = data.suspended;
                    } else {
                        alert('Interrupteur d’urgence non modifié. L’état réel des agents n’a pas changé.');
                        return;
                    }
                } catch(e) {
                    alert('Interrupteur d’urgence non modifié. L’état réel des agents n’a pas changé.');
                    return;
                }

                if (globalKillSwitchActive) {
                    globalKillSwitchBtn.innerHTML = '<i class="ph-bold ph-play"></i> 🟢 RÉACTIVER LES AGENTS';
                    globalKillSwitchBtn.style.background = 'linear-gradient(135deg, #16A34A, #15803D)';
                    const kpiStatus = document.getElementById('kpiKillSwitchStatus');
                    if (kpiStatus) { kpiStatus.textContent = 'SUSPENDU 🛑'; kpiStatus.style.color = '#EF4444'; }
                    recordAdminAuditLog('GLOBAL_KILL_SWITCH_ACTIVATED', 'Agents LYANN', 'System', 'ALL_AGENTS', 'Suspension conservatoire globale');
                    alert('🛑 Interrupteur d\'urgence ACTIVÉ. Tous les Agents LYANN ont été mis en pause conservatoire.');
                } else {
                    globalKillSwitchBtn.innerHTML = '<i class="ph-bold ph-power"></i> ⚡ SUSPENDRE LES AGENTS';
                    globalKillSwitchBtn.style.background = 'linear-gradient(135deg, #DC2626, #991B1B)';
                    const kpiStatus = document.getElementById('kpiKillSwitchStatus');
                    if (kpiStatus) { kpiStatus.textContent = 'OPÉRATIONNEL'; kpiStatus.style.color = '#4A7C59'; }
                    recordAdminAuditLog('GLOBAL_KILL_SWITCH_DEACTIVATED', 'Agents LYANN', 'System', 'ALL_AGENTS', 'Réactivation de la flotte');
                    alert('🟢 Interrupteur d\'urgence DÉSACTIVÉ. Les Agents LYANN sont de nouveau opérationnels.');
                }
            }
        });
    }

    // Modal creation Agent LYANN
    const btnOpenCreateAgentModal = document.getElementById('btnOpenCreateAgentModal');
    const createAgentModal = document.getElementById('createAgentModal');
    const createAgentForm = document.getElementById('createAgentForm');

    if (btnOpenCreateAgentModal && createAgentModal) {
        btnOpenCreateAgentModal.addEventListener('click', () => {
            createAgentModal.classList.add('active');
        });
    }

    if (createAgentForm) {
        createAgentForm.addEventListener('submit', async (e) => {
            e.preventDefault();
            const name = document.getElementById('newAgentName')?.value || 'Agent LYANN';
            const autonomy = parseInt(document.getElementById('newAgentAutonomy')?.value || '1');
            const zones = (document.getElementById('newAgentZones')?.value || 'Guadeloupe').split(',').map(s => s.trim());
            const tags = (document.getElementById('newAgentTags')?.value || '').split(',').map(s => s.trim());
            const instructions = document.getElementById('newAgentInstructions')?.value || '';

            try {
                const res = await window.fetchWithAdminAuth('/v1/admin/agents', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        agent_name: name,
                        autonomy_level: autonomy,
                        zones: zones,
                        specialities: tags,
                        system_instructions: instructions
                    })
                });
                if (res.ok) {
                    const body = await res.json().catch(() => ({}));
                    alert(body.message || `Agent « ${name} » enregistré.`);
                } else {
                    const body = await res.json().catch(() => ({}));
                    alert(body.error || 'Création d’agent refusée ou indisponible.');
                    return;
                }
            } catch (e) {
                alert(e.message || 'Création d’agent impossible.');
                return;
            }

            if (createAgentModal) createAgentModal.classList.remove('active');
            recordAdminAuditLog('AGENT_CREATED', 'Agents LYANN', 'Agent', name, `Création d'un agent LEVEL ${autonomy}`);
            loadAdminRealData();
        });
    }

    // Agent Studio Drawer & Control Center Logic
    window.currentStudioAgentId = null;

    const studioTabsMap = {
        'drawerTabOverview': 'drawerSectionOverview',
        'drawerTabPersonality': 'drawerSectionPersonality',
        'drawerTabTerritory': 'drawerSectionTerritory',
        'drawerTabMatrix': 'drawerSectionMatrix',
        'drawerTabCommander': 'drawerSectionCommander',
        'drawerTabScheduler': 'drawerSectionScheduler',
        'drawerTabMemory': 'drawerSectionMemory',
        'drawerTabPerformance': 'drawerSectionPerformance',
        'drawerTabTakeover': 'drawerSectionTakeover'
    };

    Object.keys(studioTabsMap).forEach(tabId => {
        const btn = document.getElementById(tabId);
        if (btn) {
            btn.addEventListener('click', () => {
                Object.keys(studioTabsMap).forEach(t => {
                    const b = document.getElementById(t);
                    const sec = document.getElementById(studioTabsMap[t]);
                    if (b) b.classList.remove('active');
                    if (sec) sec.style.display = 'none';
                });
                btn.classList.add('active');
                const targetSec = document.getElementById(studioTabsMap[tabId]);
                if (targetSec) targetSec.style.display = 'block';
            });
        }
    });

    window.openAgentDetailDrawer = async function(agentId) {
        window.currentStudioAgentId = agentId;
        const drawer = document.getElementById('agentDetailDrawer');
        if (!drawer) return;

        const nameEl = document.getElementById('drawerAgentName');
        if (nameEl) nameEl.textContent = `Agent Studio — ${agentId}`;

        // Load Studio Profile Data
        try {
            const res = await window.fetchWithAdminAuth(`/v1/admin/agents/${agentId}/studio`);
            if (res.ok) {
                const data = await res.json();
                if (data.success) {
                    const iden = data.identity || {};
                    const pers = data.personality || {};
                    const perim = data.perimeter || {};
                    const perms = data.permissions || {};

                    if (nameEl && iden.public_name) nameEl.textContent = `${iden.public_name} (${agentId})`;

                    // Identity Form
                    const fName = document.getElementById('studioFirstName'); if (fName) fName.value = iden.first_name || '';
                    const pName = document.getElementById('studioPublicName'); if (pName) pName.value = iden.public_name || '';
                    const iName = document.getElementById('studioInternalName'); if (iName) iName.value = iden.internal_name || '';
                    const avUrl = document.getElementById('studioAvatarUrl'); if (avUrl) avUrl.value = iden.avatar_url || '';
                    const bShort = document.getElementById('studioBioShort'); if (bShort) bShort.value = iden.bio_short || '';
                    const bFull = document.getElementById('studioBioFull'); if (bFull) bFull.value = iden.bio_full || '';
                    const tDom = document.getElementById('studioTerritoryDom'); if (tDom) tDom.value = iden.territory_dom || '971';
                    const pComm = document.getElementById('studioPrimaryCommune'); if (pComm) pComm.value = iden.primary_commune || '';
                    const langs = document.getElementById('studioLanguages'); if (langs) langs.value = Array.isArray(iden.languages) ? iden.languages.join(', ') : (iden.languages || '');

                    // Personality Form
                    const tone = document.getElementById('studioTone'); if (tone) tone.value = pers.tone || 'chaleureux';
                    const form = document.getElementById('studioFormality'); if (form) form.value = pers.formality_level || 'naturel';
                    const addr = document.getElementById('studioAddressing'); if (addr) addr.value = pers.addressing || 'adaptatif';
                    const sStyle = document.getElementById('studioSentenceStyle'); if (sStyle) sStyle.value = pers.sentence_style || 'normales';
                    const eUsage = document.getElementById('studioEmojiUsage'); if (eUsage) eUsage.value = pers.emoji_usage || 'léger';
                    const cUsage = document.getElementById('studioCreoleUsage'); if (cUsage) cUsage.value = pers.creole_usage || 'occasionnel';
                    const pInst = document.getElementById('studioPermanentInstructions'); if (pInst) pInst.value = pers.permanent_instructions || '';

                    // Territory & Tags Form
                    const comms = document.getElementById('studioCommunes'); if (comms) comms.value = Array.isArray(perim.allowed_communes) ? perim.allowed_communes.join(', ') : '';
                    const rad = document.getElementById('studioRadius'); if (rad) rad.value = perim.radius_km || 25;
                    const pZones = document.getElementById('studioPriorityZones'); if (pZones) pZones.value = Array.isArray(perim.priority_zones) ? perim.priority_zones.join(', ') : '';
                    const cats = document.getElementById('studioCategories'); if (cats) cats.value = Array.isArray(perim.categories) ? perim.categories.join(', ') : '';

                    if (data.internal_tags && Array.isArray(data.internal_tags)) {
                        const tagsContainer = document.getElementById('studioInternalTagsList');
                        if (tagsContainer) {
                            tagsContainer.innerHTML = data.internal_tags.map(t => `<span class="status-badge" style="background: rgba(74,124,89,0.2); color: #8FD6A5;">${t}</span>`).join(' ');
                        }
                    }

                    // Autonomy Matrix Table
                    renderMatrixTable(perms);
                }
            }
        } catch(e) {
            console.warn("Studio load warning:", e);
        }

        // Load Performance, Timeline, Schedules, Memories
        loadStudioSubsections(agentId);

        drawer.classList.add('active');
    };

    function renderMatrixTable(permissions) {
        const matrixContainer = document.getElementById('studioMatrixTableBody');
        if (!matrixContainer) return;

        const actions = [
            { key: 'READ_BOKANTAJ', label: 'Lire Bokantaj' },
            { key: 'PREPARE_BOKANTAJ', label: 'Préparer publication' },
            { key: 'PUBLISH_BOKANTAJ', label: 'Publier Bokantaj' },
            { key: 'COMMENT', label: 'Commenter' },
            { key: 'CHAT_RESPONSE', label: 'Répondre Chat' },
            { key: 'INITIATE_CONVERSATION', label: 'Initier conversation' },
            { key: 'RESPOND_DEMAND', label: 'Répondre à une demande' },
            { key: 'CREATE_PROPOSAL', label: 'Créer proposition' },
            { key: 'MODIFY_CONTENT', label: 'Modifier contenu' },
            { key: 'ADD_PHOTO', label: 'Ajouter photo' },
            { key: 'SCHEDULE_POST', label: 'Programmer publication' }
        ];

        matrixContainer.innerHTML = actions.map(act => {
            const val = permissions[act.key] || 'APPROBATION';
            return `
                <tr>
                    <td style="font-weight: 600; color: var(--admin-text-main);">${act.label}</td>
                    <td style="text-align: center;">
                        <input type="radio" name="perm_${act.key}" value="INTERDIT" ${val === 'INTERDIT' ? 'checked' : ''}>
                    </td>
                    <td style="text-align: center;">
                        <input type="radio" name="perm_${act.key}" value="APPROBATION" ${val === 'APPROBATION' ? 'checked' : ''}>
                    </td>
                    <td style="text-align: center;">
                        <input type="radio" name="perm_${act.key}" value="AUTORISE" ${val === 'AUTORISE' ? 'checked' : ''}>
                    </td>
                </tr>
            `;
        }).join('');
    }

    window.applyMatrixPreset = function(presetName) {
        let perms = {};
        if (presetName === 'level_0') {
            perms = { READ_BOKANTAJ: 'AUTORISE', PREPARE_BOKANTAJ: 'APPROBATION', PUBLISH_BOKANTAJ: 'INTERDIT', CHAT_RESPONSE: 'APPROBATION', CREATE_PROPOSAL: 'INTERDIT' };
        } else if (presetName === 'level_1') {
            perms = { READ_BOKANTAJ: 'AUTORISE', PREPARE_BOKANTAJ: 'AUTORISE', PUBLISH_BOKANTAJ: 'APPROBATION', CHAT_RESPONSE: 'AUTORISE', CREATE_PROPOSAL: 'INTERDIT' };
        } else if (presetName === 'level_2') {
            perms = { READ_BOKANTAJ: 'AUTORISE', PREPARE_BOKANTAJ: 'AUTORISE', PUBLISH_BOKANTAJ: 'AUTORISE', CHAT_RESPONSE: 'AUTORISE', CREATE_PROPOSAL: 'APPROBATION' };
        }
        renderMatrixTable(perms);
    };

    async function loadStudioSubsections(agentId) {
        // 1. Performance
        try {
            const perfRes = await window.fetchWithAdminAuth(`/v1/admin/agents/${agentId}/performance`);
            if (perfRes.ok) {
                const perf = await perfRes.json();
                if (perf.success && perf.kpis) {
                    const tComp = document.getElementById('studioKpiTasksCompleted'); if (tComp) tComp.textContent = perf.kpis.tasks_completed;
                    const aRate = document.getElementById('studioKpiApprovalRate'); if (aRate) aRate.textContent = `${perf.kpis.approval_rate_percent}%`;
                    const pCnt = document.getElementById('studioKpiPostsCount'); if (pCnt) pCnt.textContent = perf.kpis.posts_created;
                    const mSent = document.getElementById('studioKpiMessagesSent'); if (mSent) mSent.textContent = perf.kpis.messages_sent;
                }
            }
        } catch(e){}

        // 2. Timeline
        try {
            const timeRes = await window.fetchWithAdminAuth(`/v1/admin/agents/${agentId}/timeline`);
            if (timeRes.ok) {
                const timeData = await timeRes.json();
                const timelineContainer = document.getElementById('studioActivityTimeline');
                if (timelineContainer && timeData.success && Array.isArray(timeData.timeline)) {
                    timelineContainer.innerHTML = timeData.timeline.map(ev => `
                        <div style="font-size: 0.8rem; border-left: 2px solid var(--admin-brand-yellow); padding-left: 10px; margin-bottom: 4px;">
                            <span style="color: var(--admin-text-muted); font-size: 0.75rem;">${new Date(ev.timestamp).toLocaleTimeString('fr-FR', {hour: '2-digit', minute:'2-digit'})}</span> —
                            <strong style="color: var(--admin-brand-sky);">${ev.action_type}</strong> : ${ev.description}
                        </div>
                    `).join('');
                }
            }
        } catch(e){}

        // 3. Schedules
        try {
            const schedRes = await window.fetchWithAdminAuth(`/v1/admin/agents/${agentId}/schedules`);
            if (schedRes.ok) {
                const sData = await schedRes.json();
                const schedBody = document.getElementById('studioSchedulerTableBody');
                if (schedBody && sData.success && Array.isArray(sData.schedules)) {
                    schedBody.innerHTML = sData.schedules.map(s => `
                        <tr>
                            <td style="font-weight: 700; color: var(--admin-brand-yellow);">${s.schedule_expression} (${s.schedule_type})</td>
                            <td>${s.action}</td>
                            <td>${s.timezone}</td>
                            <td>${new Date(s.next_run_at).toLocaleDateString('fr-FR')} ${new Date(s.next_run_at).toLocaleTimeString('fr-FR', {hour:'2-digit', minute:'2-digit'})}</td>
                            <td><span class="status-badge ${s.enabled ? 'active' : 'suspended'}">${s.enabled ? 'ACTIF' : 'DESACTIVÉ'}</span></td>
                        </tr>
                    `).join('');
                }
            }
        } catch(e){}

        // 4. Memory
        try {
            const memRes = await window.fetchWithAdminAuth(`/v1/admin/agents/${agentId}/memory`);
            if (memRes.ok) {
                const mData = await memRes.json();
                const memList = document.getElementById('studioMemoryList');
                if (memList && mData.success && Array.isArray(mData.memories)) {
                    if (mData.memories.length === 0) {
                        memList.innerHTML = `<div style="font-size: 0.82rem; color: var(--admin-text-muted); text-align: center; padding: 12px;">Aucune entrée mémoire pour cet agent.</div>`;
                    } else {
                        memList.innerHTML = mData.memories.map(m => `
                            <div style="display: flex; justify-content: space-between; align-items: center; background: var(--admin-bg); padding: 10px; border-radius: 8px; margin-bottom: 6px;">
                                <div>
                                    <strong style="color: var(--admin-brand-sky); font-size: 0.85rem;">[${m.category}] ${m.memory_key}</strong>
                                    <div style="font-size: 0.8rem; color: var(--admin-text-main);">${m.summary}</div>
                                </div>
                                <button class="admin-btn admin-btn-xs admin-btn-danger" onclick="deleteAgentMemory('${agentId}', '${m.id}')"><i class="ph-bold ph-trash"></i></button>
                            </div>
                        `).join('');
                    }
                }
            }
        } catch(e){}
    }

    // Save Handlers
    document.getElementById('btnSaveAgentIdentity')?.addEventListener('click', async () => {
        if (!window.currentStudioAgentId) return;
        const identity = {
            first_name: document.getElementById('studioFirstName')?.value,
            public_name: document.getElementById('studioPublicName')?.value,
            internal_name: document.getElementById('studioInternalName')?.value,
            avatar_url: document.getElementById('studioAvatarUrl')?.value,
            bio_short: document.getElementById('studioBioShort')?.value,
            bio_full: document.getElementById('studioBioFull')?.value,
            territory_dom: document.getElementById('studioTerritoryDom')?.value,
            primary_commune: document.getElementById('studioPrimaryCommune')?.value,
            languages: document.getElementById('studioLanguages')?.value.split(',').map(s=>s.trim())
        };

        const res = await window.fetchWithAdminAuth(`/v1/admin/agents/${window.currentStudioAgentId}/studio`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ type: 'identity', identity })
        });
        if (res.ok) alert("✅ Identité mise à jour en DB.");
    });

    document.getElementById('btnSaveAgentPersonality')?.addEventListener('click', async () => {
        if (!window.currentStudioAgentId) return;
        const personality = {
            tone: document.getElementById('studioTone')?.value,
            formality_level: document.getElementById('studioFormality')?.value,
            addressing: document.getElementById('studioAddressing')?.value,
            sentence_style: document.getElementById('studioSentenceStyle')?.value,
            emoji_usage: document.getElementById('studioEmojiUsage')?.value,
            creole_usage: document.getElementById('studioCreoleUsage')?.value,
            permanent_instructions: document.getElementById('studioPermanentInstructions')?.value
        };

        const res = await window.fetchWithAdminAuth(`/v1/admin/agents/${window.currentStudioAgentId}/studio`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ type: 'personality', personality })
        });
        if (res.ok) alert("✅ Personnalité enregistrée en DB.");
    });

    document.getElementById('btnSaveAgentTerritory')?.addEventListener('click', async () => {
        if (!window.currentStudioAgentId) return;
        const perimeter = {
            allowed_communes: document.getElementById('studioCommunes')?.value.split(',').map(s=>s.trim()),
            radius_km: parseInt(document.getElementById('studioRadius')?.value || '25', 10),
            priority_zones: document.getElementById('studioPriorityZones')?.value.split(',').map(s=>s.trim()),
            categories: document.getElementById('studioCategories')?.value.split(',').map(s=>s.trim())
        };
        const rawTags = document.getElementById('studioNewTagInput')?.value || '';
        const internal_tags = rawTags.split(',').map(s=>s.trim()).filter(s=>s.length > 0);

        const res = await window.fetchWithAdminAuth(`/v1/admin/agents/${window.currentStudioAgentId}/studio`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ type: 'territory', perimeter, internal_tags })
        });
        if (res.ok) alert("✅ Périmètre et Tags enregistrés.");
    });

    document.getElementById('btnSaveAutonomyMatrix')?.addEventListener('click', async () => {
        if (!window.currentStudioAgentId) return;
        const keys = ['READ_BOKANTAJ', 'PREPARE_BOKANTAJ', 'PUBLISH_BOKANTAJ', 'COMMENT', 'CHAT_RESPONSE', 'INITIATE_CONVERSATION', 'RESPOND_DEMAND', 'CREATE_PROPOSAL', 'MODIFY_CONTENT', 'ADD_PHOTO', 'SCHEDULE_POST'];
        const permissions = {};
        keys.forEach(k => {
            const rad = document.querySelector(`input[name="perm_${k}"]:checked`);
            if (rad) permissions[k] = rad.value;
        });

        const res = await window.fetchWithAdminAuth(`/v1/admin/agents/${window.currentStudioAgentId}/studio`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ type: 'permissions', permissions })
        });
        if (res.ok) alert("✅ Autonomy Matrix sauvegardée en DB.");
    });

    // Task Commander Prompt Parser & Execution
    document.getElementById('btnParseCommanderPrompt')?.addEventListener('click', async () => {
        if (!window.currentStudioAgentId) return;
        const prompt = document.getElementById('commanderPromptInput')?.value;
        if (!prompt) return alert("Veuillez entrer une instruction pour l'agent.");

        const res = await window.fetchWithAdminAuth(`/v1/admin/agents/${window.currentStudioAgentId}/tasks/commander`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ prompt, mode: 'parse' })
        });
        if (res.ok) {
            const data = await res.json();
            if (data.success && data.parsed_task) {
                document.getElementById('prevAgentName').textContent = window.currentStudioAgentId;
                document.getElementById('prevAction').textContent = data.parsed_task.action;
                document.getElementById('prevTerritory').textContent = data.parsed_task.territory_dom;
                document.getElementById('prevCategory').textContent = data.parsed_task.category;
                document.getElementById('prevRecurrence').textContent = data.parsed_task.recurrence;
                document.getElementById('prevApproval').textContent = data.parsed_task.approval_required ? 'APPROBATION REQUISE' : 'AUTONOME';
                document.getElementById('prevInstructions').textContent = data.parsed_task.instructions;
                document.getElementById('commanderPreviewBox').style.display = 'block';
            }
        }
    });

    document.getElementById('btnConfirmCommanderTask')?.addEventListener('click', async () => {
        if (!window.currentStudioAgentId) return;
        const prompt = document.getElementById('commanderPromptInput')?.value;

        const res = await window.fetchWithAdminAuth(`/v1/admin/agents/${window.currentStudioAgentId}/tasks/commander`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ prompt, mode: 'create' })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) {
            window.adminShowOutcome(data.error || 'Tâche non créée.', true);
            return;
        }
        window.adminShowOutcome(`Tâche ${data.task && data.task.id ? data.task.id : ''} créée (${data.task && data.task.status ? data.task.status : 'enregistrée'}).`);
        document.getElementById('commanderPreviewBox').style.display = 'none';
        if (document.getElementById('commanderPromptInput')) document.getElementById('commanderPromptInput').value = '';
        loadAdminRealData();
    });

    // Takeover Release Button
    document.getElementById('btnReleaseTakeoverConversation')?.addEventListener('click', async () => {
        if (!window.currentStudioAgentId) return;
        const res = await window.fetchWithAdminAuth(`/v1/admin/conversations/takeover/release`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ agent_id: window.currentStudioAgentId })
        });
        if (res.ok) window.adminShowOutcome('Main rendue à l’agent.');
        else window.adminShowOutcome('Prise de main non levée.', true);
    });

    // Suspend/Resume Agent
    document.getElementById('btnPauseIndividualAgent')?.addEventListener('click', async () => {
        if (!window.currentStudioAgentId) return;
        const res = await window.fetchWithAdminAuth(`/v1/admin/agents/${window.currentStudioAgentId}/suspend`, { method: 'POST' });
        if (res.ok) window.adminShowOutcome('Agent suspendu.');
        else window.adminShowOutcome('Agent non suspendu.', true);
    });

    window.deleteAgentMemory = async function(agentId, memoryId) {
        if (!confirm("Supprimer cette mémoire opérationnelle ?")) return;
        const res = await window.fetchWithAdminAuth(`/v1/admin/agents/${agentId}/memory?memory_id=${memoryId}`, { method: 'DELETE' });
        if (res.ok) {
            alert("✅ Entrée mémoire supprimée.");
            loadStudioSubsections(agentId);
        }
    };

    // Approval Agent Task Handler
    window.approveAgentTask = async function(taskId, decision) {
        try {
            const res = await window.fetchWithAdminAuth(`/v1/admin/agent-tasks/${taskId}/approve`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ decision })
            });
            const body = await res.json().catch(() => ({}));
            if (!res.ok || body.success === false) {
                throw new Error(editorialFailureMessage(body, res.status));
            }
            const notice = document.getElementById('editorialNotice');
            const message = body.message || (decision === 'APPROVED' ? 'Publication enregistrée.' : 'Brouillon refusé.');
            if (notice) notice.textContent = message;
            else alert(message);
        } catch (e) {
            const notice = document.getElementById('editorialNotice');
            const message = e.message || 'Erreur serveur.';
            if (notice) notice.textContent = message;
            else alert(message);
        }
        if (typeof loadAdminRealData === 'function') loadAdminRealData();
        if (typeof window.openEditorialDesk === 'function') window.openEditorialDesk();
    };

    function formatDuration(ms) {
        if (ms == null) return '—';
        const hours = Math.floor(Number(ms) / 3600000);
        const minutes = Math.floor((Number(ms) % 3600000) / 60000);
        if (hours > 48) return `${Math.floor(hours / 24)} j`;
        if (hours > 0) return `${hours} h ${minutes} min`;
        return `${minutes} min`;
    }

    window.openAgentTaskPanel = async function(taskId, edit) {
        const panel = document.getElementById('agentTaskPanel');
        const empty = document.getElementById('agentTaskPanelEmpty');
        const body = document.getElementById('agentTaskPanelBody');
        if (panel) panel.hidden = false;
        if (empty) empty.hidden = true;
        if (body) {
            body.hidden = false;
            body.textContent = 'Chargement…';
        }
        const res = await window.fetchWithAdminAuth(`/v1/admin/operations/tasks/${taskId}`);
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) {
            if (body) body.textContent = data.error || 'Tâche indisponible.';
            return;
        }
        const task = data.task || {};
        const runs = data.runs || [];
        const history = data.history || [];
        if (body) {
            body.innerHTML = `
                <p class="maison-muted">Agent ${adminEscape(task.agent_id || '—')} · ${adminEscape(task.status || '')}</p>
                <label>Titre<input class="admin-input" id="agentTaskTitle" value="${adminEscape(task.title || '')}"></label>
                <label>Instructions<textarea class="admin-input" id="agentTaskInstruction" rows="5">${adminEscape(task.instruction || '')}</textarea></label>
                <p>Dernière erreur : ${adminEscape(task.error || 'aucune')}</p>
                <div class="mod-actions">
                    <button type="button" class="admin-btn admin-btn-primary" id="agentTaskSaveBtn">Enregistrer</button>
                    <button type="button" class="admin-btn admin-btn-secondary" id="agentTaskSuspendBtn">${task.status === 'SUSPENDED' ? 'Réactiver' : 'Suspendre'}</button>
                    <button type="button" class="admin-btn admin-btn-secondary" id="agentTaskRetryBtn">Relancer</button>
                    <button type="button" class="admin-btn admin-btn-danger" id="agentTaskArchiveBtn">Archiver</button>
                </div>
                <h4>Exécutions</h4>
                <ul>${runs.length ? runs.map((run) => `<li>${adminEscape(run.status)} · ${adminEscape(run.error || '')}</li>`).join('') : '<li>Aucune exécution enregistrée.</li>'}</ul>
                <h4>Historique</h4>
                <ul>${history.length ? history.map((row) => `<li>${adminEscape(row.action)} · ${adminDate(row.created_at)}</li>`).join('') : '<li>Aucun changement administrateur.</li>'}</ul>
            `;
            document.getElementById('agentTaskSaveBtn')?.addEventListener('click', () => window.saveAgentTask(taskId));
            document.getElementById('agentTaskSuspendBtn')?.addEventListener('click', () => window.toggleAgentTask(taskId, task.status === 'SUSPENDED' ? 'resume' : 'suspend'));
            document.getElementById('agentTaskRetryBtn')?.addEventListener('click', () => window.retryAgentTask(taskId));
            document.getElementById('agentTaskArchiveBtn')?.addEventListener('click', () => window.archiveAgentTask(taskId));
            if (edit) document.getElementById('agentTaskInstruction')?.focus();
        }
    };

    window.saveAgentTask = async function(taskId) {
        const res = await window.fetchWithAdminAuth(`/v1/admin/operations/tasks/${taskId}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                title: document.getElementById('agentTaskTitle')?.value,
                instruction: document.getElementById('agentTaskInstruction')?.value
            })
        });
        const data = await res.json().catch(() => ({}));
        window.adminShowOutcome(data.success ? 'Tâche enregistrée.' : (data.error || 'Tâche non enregistrée.'), !data.success);
        if (data.success) window.openAgentTaskPanel(taskId);
    };

    window.toggleAgentTask = async function(taskId, action) {
        const res = await window.fetchWithAdminAuth(`/v1/admin/operations/tasks/${taskId}/${action}`, { method: 'POST' });
        const data = await res.json().catch(() => ({}));
        window.adminShowOutcome(data.success ? 'Statut de la tâche mis à jour.' : (data.error || 'Statut non modifié.'), !data.success);
        if (data.success) window.openAgentTaskPanel(taskId);
        if (typeof loadAdminRealData === 'function') loadAdminRealData();
    };

    window.retryAgentTask = async function(taskId) {
        const res = await window.fetchWithAdminAuth(`/v1/admin/operations/tasks/${taskId}/retry`, { method: 'POST' });
        const data = await res.json().catch(() => ({}));
        window.adminShowOutcome(data.success
            ? (data.executed ? 'Tâche exécutée.' : 'Relance enregistrée. Le worker n’a pas encore terminé.')
            : (data.error || 'Relance impossible.'), !data.success);
        if (data.success) window.openAgentTaskPanel(taskId);
    };

    window.archiveAgentTask = async function(taskId) {
        if (!confirm('Archiver cette tâche ? Elle ne pourra plus s’exécuter.')) return;
        const res = await window.fetchWithAdminAuth(`/v1/admin/operations/tasks/${taskId}/archive`, { method: 'POST' });
        const data = await res.json().catch(() => ({}));
        window.adminShowOutcome(data.success ? 'Tâche archivée.' : (data.error || 'Archive impossible.'), !data.success);
        if (typeof loadAdminRealData === 'function') loadAdminRealData();
    };

    // Tab Task Engine vs Approval Center toggle inside sec-agents
    const btnTabTasksList = document.getElementById('btnTabTasksList');
    const btnTabApprovalsList = document.getElementById('btnTabApprovalsList');
    const tasksTableContainer = document.getElementById('tasksTableContainer');
    const approvalCenterContainer = document.getElementById('approvalCenterContainer');

    if (btnTabTasksList && btnTabApprovalsList && tasksTableContainer && approvalCenterContainer) {
        btnTabTasksList.addEventListener('click', () => {
            btnTabTasksList.classList.add('active');
            btnTabApprovalsList.classList.remove('active');
            tasksTableContainer.style.display = 'block';
            approvalCenterContainer.style.display = 'none';
        });

        btnTabApprovalsList.addEventListener('click', () => {
            btnTabApprovalsList.classList.add('active');
            btnTabTasksList.classList.remove('active');
            tasksTableContainer.style.display = 'none';
            approvalCenterContainer.style.display = 'block';
        });
    }

    // ==========================================================
    // MIKA CONTROL ROOM FRONTEND LOGIC (STEP 7)
    // ==========================================================

    window.loadMikaControlRoom = async function() {
        try {
            const res = await window.fetchWithAdminAuth('/v1/admin/agents/mika');
            if (!res.ok) return;
            const data = await res.json();
            if (!data.success) return;

            // Update Metrics
            const m = data.metrics_today || {};
            if (document.getElementById('mikaKpiTasksToday')) document.getElementById('mikaKpiTasksToday').textContent = m.tasks_total || 0;
            if (document.getElementById('mikaKpiPostsPrepared')) document.getElementById('mikaKpiPostsPrepared').textContent = m.posts_prepared || 0;
            if (document.getElementById('mikaKpiRepliesPrepared')) document.getElementById('mikaKpiRepliesPrepared').textContent = m.replies_prepared || 0;
            if (document.getElementById('mikaKpiPendingValidation')) document.getElementById('mikaKpiPendingValidation').textContent = m.pending_validation || 0;
            if (document.getElementById('mikaKpiAlerts')) document.getElementById('mikaKpiAlerts').textContent = m.alerts_count || 0;

            // Update Tasks List
            window.renderMikaTasks(data.tasks || []);
        } catch (e) {
            console.error("Erreur chargement Mika Control Room:", e);
        }
    };

    window.renderMikaTasks = function(tasks) {
        const container = document.getElementById('mikaTasksList');
        if (!container) return;

        if (tasks.length === 0) {
            container.innerHTML = `
                <div style="text-align: center; padding: 30px; color: var(--admin-text-muted);">
                    <i class="ph-bold ph-tray" style="font-size: 2rem; color: #E5B345; margin-bottom: 8px;"></i>
                    <p>Aucune tâche en attente dans le Control Room de Mika.</p>
                    <button class="admin-btn primary" onclick="initMikaTestTasks()"><i class="ph-bold ph-plus"></i> Générer les 5 tâches test</button>
                </div>`;
            return;
        }

        container.innerHTML = tasks.map(t => {
            const payloadContent = t.payload ? (t.payload.content || t.payload.draft_reply || t.payload.summary || JSON.stringify(t.payload)) : t.description;
            const statusBadge = t.status === 'WAITING_APPROVAL' 
                ? '<span class="admin-badge warning" style="background: rgba(229,179,69,0.2); color: #E5B345; border: 1px solid #E5B345;">EN ATTENTE DE VALIDATION</span>'
                : `<span class="admin-badge success">${window.adminEscape(t.status)}</span>`;

            return `
                <div class="mika-task-item" style="background: rgba(18, 30, 24, 0.6); border: 1px solid rgba(74, 124, 89, 0.3); border-radius: 10px; padding: 16px; margin-bottom: 12px;">
                    <div style="display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; margin-bottom: 8px;">
                        <div>
                            <span style="font-weight: 700; color: #FFFFFF; font-size: 0.95rem;">${window.adminEscape(t.title || 'Tâche Mika')}</span>
                            <span style="margin-left: 8px; font-size: 0.75rem; color: #4A7C59; font-weight: 600;">[${window.adminEscape(t.task_type || 'TASK')}]</span>
                        </div>
                        ${statusBadge}
                    </div>
                    <div style="background: rgba(0,0,0,0.3); border-left: 3px solid #E5B345; padding: 10px 12px; font-size: 0.85rem; color: #E0E7E1; margin-bottom: 12px; white-space: pre-wrap;">
                        ${window.adminEscape(payloadContent)}
                    </div>
                    <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px;">
                        <!-- Feedback buttons -->
                        <div style="display: flex; gap: 6px; align-items: center;">
                            <span style="font-size: 0.75rem; color: var(--admin-text-muted); margin-right: 4px;">Avis Owner :</span>
                            <button class="chip-btn" onclick="sendMikaFeedback('${window.adminEscape(t.id)}', 'GOOD')" style="background: rgba(46,204,113,0.15); border-color: #2ECC71; color: #2ECC71;">👍 BON</button>
                            <button class="chip-btn" onclick="sendMikaFeedback('${window.adminEscape(t.id)}', 'CORRECT')" style="background: rgba(241,196,15,0.15); border-color: #F1C40F; color: #F1C40F;">✏️ À CORRIGER</button>
                            <button class="chip-btn" onclick="sendMikaFeedback('${window.adminEscape(t.id)}', 'BAD')" style="background: rgba(231,76,60,0.15); border-color: #E74C3C; color: #E74C3C;">👎 MAUVAIS</button>
                        </div>
                        <!-- Approve actions -->
                        <div style="display: flex; gap: 8px;">
                            <button class="admin-btn success" style="padding: 4px 12px; font-size: 0.8rem;" onclick="approveAgentTask('${window.adminEscape(t.id)}', 'APPROVED')"><i class="ph-bold ph-check"></i> Valider</button>
                            <button class="admin-btn danger" style="padding: 4px 12px; font-size: 0.8rem;" onclick="approveAgentTask('${window.adminEscape(t.id)}', 'REJECTED')"><i class="ph-bold ph-x"></i> Refuser</button>
                        </div>
                    </div>
                </div>
            `;
        }).join('');
    };

    window.sendMikaChatMessage = async function() {
        const input = document.getElementById('mikaChatInput');
        if (!input) return;
        const msg = input.value.trim();
        if (!msg) return;

        const messagesBox = document.getElementById('mikaChatMessages');
        // Append user bubble
        const userBubble = document.createElement('div');
        userBubble.style.cssText = 'align-self: flex-end; max-width: 85%; background: rgba(229, 179, 69, 0.2); border: 1px solid rgba(229, 179, 69, 0.4); border-radius: 12px 12px 2px 12px; padding: 12px; font-size: 0.9rem; color: #FFFFFF;';
        userBubble.innerHTML = `👑 <strong>Owner :</strong> ${window.adminEscape(msg)}`;
        messagesBox.appendChild(userBubble);
        input.value = '';
        messagesBox.scrollTop = messagesBox.scrollHeight;

        try {
            const res = await window.fetchWithAdminAuth('/v1/admin/agents/mika/chat', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ message: msg })
            });
            const data = await res.json();
            
            const mikaBubble = document.createElement('div');
            mikaBubble.style.cssText = 'align-self: flex-start; max-width: 85%; background: rgba(74, 124, 89, 0.2); border: 1px solid rgba(74, 124, 89, 0.4); border-radius: 12px 12px 12px 2px; padding: 12px; font-size: 0.9rem; color: #E0E7E1; white-space: pre-wrap;';
            
            if (data.escalated) {
                mikaBubble.style.borderColor = '#E74C3C';
                mikaBubble.style.background = 'rgba(231, 76, 60, 0.15)';
                mikaBubble.innerHTML = `⚠️ <strong>Mika (Alerte Sécurité) :</strong> ${window.adminEscape(data.reply)}`;
            } else {
                mikaBubble.innerHTML = `💬 <strong>Mika :</strong> ${window.adminEscape(data.reply)}`;
            }
            messagesBox.appendChild(mikaBubble);
            messagesBox.scrollTop = messagesBox.scrollHeight;

            if (data.action_proposed && data.action_proposed.type === 'CREATE_TASKS') {
                window.loadMikaControlRoom();
            }
        } catch (e) {
            console.error("Erreur envoi chat Mika:", e);
        }
    };

    window.sendQuickMikaMsg = function(text) {
        const input = document.getElementById('mikaChatInput');
        if (input) {
            input.value = text;
            window.sendMikaChatMessage();
        }
    };

    window.setCommandCenterText = function(text) {
        const input = document.getElementById('commandCenterInput');
        if (input) input.value = text;
    };

    window.parseCommandCenterInput = async function() {
        const input = document.getElementById('commandCenterInput');
        if (!input) return;
        const cmd = input.value.trim();
        if (!cmd) return;

        try {
            const res = await window.fetchWithAdminAuth('/v1/admin/agents/mika/command', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ command: cmd })
            });
            const data = await res.json();
            if (!res.ok || !data.success) {
                window.adminShowOutcome(data.error || 'Commande non interprétée.', true);
                return;
            }

            const interp = data.interpretation || {};
            document.getElementById('cmdInterpAgent').textContent = interp.agent || 'Mika';
            document.getElementById('cmdInterpAction').textContent = interp.action || '-';
            document.getElementById('cmdInterpPerimeter').textContent = interp.perimeter || '-';
            document.getElementById('cmdInterpDuration').textContent = interp.duration || '-';
            document.getElementById('cmdInterpApproval').textContent = interp.approval || '-';
            document.getElementById('cmdInterpImpact').textContent = interp.impact || '-';

            document.getElementById('commandInterpretationResult').style.display = 'block';
        } catch (e) {
            window.adminShowOutcome('Commande non interprétée.', true);
        }
    };

    window.confirmCommandExecution = function() {
        document.getElementById('commandInterpretationResult').style.display = 'none';
        document.querySelector('.admin-nav-item[data-section="sec-agents"]')?.click();
        document.getElementById('btnToggleApprovalCenter')?.click();
        window.adminShowOutcome('Interprétation ouverte dans le centre de validations. Rien n’est publié automatiquement.');
    };

    window.cancelCommandExecution = function() {
        document.getElementById('commandInterpretationResult').style.display = 'none';
    };

    window.sendMikaFeedback = async function(taskId, type) {
        const note = prompt(`Feedback Owner pour la tâche ${taskId} (${type}) :\nExpliquez ce qui doit être ajusté (ex: 'Trop commercial', 'Plus naturel', 'Très bien') :`);
        if (note === null) return; // User cancelled prompt

        try {
            const res = await window.fetchWithAdminAuth('/v1/admin/agents/mika/feedback', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ task_id: taskId, feedback_type: type, note: note })
            });
            if (res.ok) {
                alert(`👍 Feedback [${type}] enregistré dans la mémoire de Mika !`);
            } else {
                const body = await res.json().catch(() => ({}));
                window.adminShowOutcome(body.error || 'Feedback non enregistré.', true);
            }
        } catch (e) {
            window.adminShowOutcome('Feedback non enregistré.', true);
        }
    };

    window.initMikaTestTasks = async function() {
        try {
            const res = await window.fetchWithAdminAuth('/v1/admin/agents/mika/init-test-tasks', { method: 'POST' });
            if (res.ok) {
                alert("🚀 5 tâches TEST créées dans l'Approval Center de Mika !");
                window.loadMikaControlRoom();
            } else {
                const body = await res.json().catch(() => ({}));
                window.adminShowOutcome(body.error || 'Tâches test non créées.', true);
            }
        } catch (e) {
            window.adminShowOutcome('Tâches test non créées.', true);
        }
    };

    window.toggleMikaSuspension = async function() {
        const badge = document.getElementById('mikaHeaderStatusBadge');
        const btn = document.getElementById('btnMikaSuspend');
        const currentlyActive = !badge || badge.textContent === 'ACTIF';
        try {
            const list = await window.fetchWithAdminAuth('/v1/admin/agents/mika');
            const payload = await list.json().catch(() => ({}));
            const agentId = payload.agent?.id || payload.id;
            if (!list.ok || !agentId) {
                window.adminShowOutcome(payload.error || 'Suspension Mika impossible.', true);
                return;
            }
            const path = currentlyActive ? `/v1/admin/agents/${agentId}/suspend` : `/v1/admin/agents/${agentId}/resume`;
            const res = await window.fetchWithAdminAuth(path, { method: 'POST' });
            const data = await res.json().catch(() => ({}));
            if (!res.ok || !data.success) {
                window.adminShowOutcome(data.error || 'Suspension Mika impossible.', true);
                return;
            }
            if (badge) {
                badge.textContent = currentlyActive ? 'SUSPENDU' : 'ACTIF';
                badge.style.background = currentlyActive ? 'rgba(231,76,60,0.2)' : 'rgba(46,204,113,0.2)';
                badge.style.color = currentlyActive ? '#E74C3C' : '#2ECC71';
                badge.style.borderColor = currentlyActive ? '#E74C3C' : '#2ECC71';
            }
            if (btn) {
                btn.innerHTML = currentlyActive
                    ? '<i class="ph-bold ph-play-circle"></i> RÉACTIVER'
                    : '<i class="ph-bold ph-pause-circle"></i> SUSPENDRE';
            }
        } catch (_) {
            window.adminShowOutcome('Suspension Mika impossible.', true);
        }
    };

    window.mikaGiveTaskModal = function() {
        const promptText = prompt("Donner une tâche directe à Mika :");
        if (promptText) {
            setCommandCenterText(`Mika, ${promptText}`);
            window.parseCommandCenterInput();
        }
    };

    window.mikaTakeover = async function() {
        await window.openAgentStudioModal();
        document.getElementById('drawerTabTakeover')?.click();
        window.adminShowOutcome('Studio agent ouvert sur la prise de main. Choisis une conversation, puis confirme.');
    };

    window.openAgentStudioModal = async function(agentId) {
        document.querySelector('.admin-nav-item[data-section="sec-agents"]')?.click();
        let id = agentId && agentId !== 'mika-001' ? agentId : '';
        if (!id) {
            try {
                const res = await window.fetchWithAdminAuth('/v1/admin/agents/mika');
                const body = await res.json().catch(() => ({}));
                id = body.agent?.id || body.id || '';
            } catch (_) {
                id = '';
            }
        }
        if (id && typeof window.openAgentDetailDrawer === 'function') {
            await window.openAgentDetailDrawer(id);
            return;
        }
        window.adminShowOutcome('Liste des agents ouverte. Sélectionne un agent pour ouvrir le studio.');
    };

    window.exportAdminReportCSV = function(type = 'accounting') {
        const rows = window.__adminPaymentsCache || [];
        const filename = `lyann_export_${type}_${new Date().toISOString().slice(0, 10)}.csv`;
        const header = 'ID,Demandeur,Prestataire,TotalClient,Commission,Payout,Statut,Date\n';
        const body = rows.map((row) => [
            row.id,
            `"${(row.requester_name || '').replace(/"/g, '')}"`,
            `"${(row.provider_name || '').replace(/"/g, '')}"`,
            row.customer_total,
            row.lyann_revenue,
            row.provider_net,
            row.payment_status,
            row.created_at || ''
        ].join(',')).join('\n');
        const encodedUri = encodeURI('data:text/csv;charset=utf-8,' + header + body);
        const link = document.createElement('a');
        link.setAttribute('href', encodedUri);
        link.setAttribute('download', filename);
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
    };

    window.previewAdminInvoicePDF = function() {
        alert('Aucun PDF généré : pas de facture en base pour le moment.');
    };

    window.openInviteTeamMemberModal = async function() {
        const userId = prompt('UUID du compte déjà existant à ajouter dans admin_members :');
        if (!userId) return;
        const role = prompt('Rôle (SUPPORT, MODERATION, ADMIN, FINANCE) :', 'SUPPORT') || 'SUPPORT';
        const res = await window.fetchWithAdminAuth('/v1/admin/ops/team', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ user_id: userId.trim(), role_code: role })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) {
            alert(data.error || 'Collaborateur non ajouté.');
            return;
        }
        window.loadAdminSection('sec-team');
    };

    window.adminUpdateTeam = async function(memberId, status) {
        const res = await window.fetchWithAdminAuth(`/v1/admin/ops/team/${memberId}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ status })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) {
            alert(data.error || 'Équipe non mise à jour.');
            return;
        }
        window.loadAdminSection('sec-team');
    };

    // Auto-load Mika Control Room when nav section clicked or init
    const mikaNav = document.querySelector('.admin-nav-item[data-section="sec-mika"]');
    if (mikaNav) {
        mikaNav.addEventListener('click', () => {
            window.loadMikaControlRoom();
        });
    }

    const maisonEsc = (value) => String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    const maisonName = (profile) => `${profile?.first_name || ''} ${profile?.last_name || ''}`.trim() || 'Profil maison';
    let maisonProfilesCache = [];
    let maisonSelectedId = null;

    function editorialFailureMessage(body, status) {
        const code = body && body.code;
        if (status === 401 || code === 'ADMIN_AUTH_REQUIRED' || code === 'ADMIN_TOKEN_INVALID') return 'Session expirée.';
        if (code === 'environment' || code === 'ORIGIN_NOT_ALLOWED') return 'Erreur d’environnement.';
        if (status === 403 || code === 'ADMIN_ACCESS_DENIED') return 'Accès refusé.';
        if (code === 'already_published') return 'Publication déjà effectuée.';
        if (code === 'therapeutic') return 'Publication impossible : affirmation thérapeutique insuffisamment vérifiée. Modifiez le texte avant validation.';
        if (code === 'quality' || code === 'not_pending') return (body && body.error) || 'Texte non conforme.';
        if (status >= 500) return 'Erreur serveur.';
        return (body && body.error) || 'Erreur serveur.';
    }
    async function maisonJson(url, options = {}) {
        const res = await window.fetchWithAdminAuth(url, {
            ...options,
            headers: {
                'Content-Type': 'application/json',
                ...(options.headers || {})
            }
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok || body.success === false) {
            throw new Error(editorialFailureMessage(body, res.status));
        }
        return body;
    }

    function renderMaisonRoster(profiles) {
        const list = document.getElementById('maisonRosterList');
        const badge = document.getElementById('sidebarMaisonBadge');
        if (badge) badge.textContent = String(profiles.length);
        if (!list) return;
        if (!profiles.length) {
            list.innerHTML = '<p class="maison-muted">Aucun profil maison pour l’instant. Dès que les comptes relais seront créés (account_type = seed), ils apparaîtront ici.</p>';
            return;
        }
        list.innerHTML = profiles.map((p) => `
            <button type="button" class="maison-profile-btn${p.id === maisonSelectedId ? ' active' : ''}" data-maison-id="${maisonEsc(p.id)}">
                <img class="maison-avatar" src="${maisonEsc(p.avatar_url || 'lyann-avatar-placeholder.svg')}" alt="">
                <span>
                    <strong style="display:block;">${maisonEsc(maisonName(p))}</strong>
                    <span class="maison-muted">${maisonEsc(p.city || p.territory || 'Territoire à préciser')}</span>
                </span>
            </button>
        `).join('');
        list.querySelectorAll('[data-maison-id]').forEach((btn) => {
            btn.addEventListener('click', () => window.openMaisonDesk(btn.getAttribute('data-maison-id')));
        });
    }

    function renderMaisonDesk(payload) {
        const desk = document.getElementById('maisonDesk');
        if (!desk) return;
        if (window.__maisonPlaceListener) {
            window.removeEventListener('lyann-bokantaj-place-change', window.__maisonPlaceListener);
            window.__maisonPlaceListener = null;
        }
        window.LYANN_BOKANTAJ_MAP?.releaseComposerPlace?.();
        window.LYANN_BOKANTAJ_MAP?.resetComposerPlace?.();
        const profile = payload.profile;
        const quotes = payload.quotes || [];
        const conversations = payload.conversations || [];
        const missions = payload.missions || [];
        const posts = payload.posts || [];
        desk.innerHTML = `
            <div class="maison-desk-grid">
                <div style="display:flex; gap:12px; align-items:center;">
                    <img class="maison-avatar" style="width:48px;height:48px;" src="${maisonEsc(profile.avatar_url || 'lyann-avatar-placeholder.svg')}" alt="">
                    <div>
                        <h2 style="margin:0; font-size:1.2rem;">${maisonEsc(maisonName(profile))}</h2>
                        <p class="maison-muted">${maisonEsc(profile.city || '')} ${maisonEsc(profile.territory || '')}</p>
                        <p class="maison-muted" id="maisonAvatarNote">${profile.avatar_moderation_status === 'pending' ? 'Photo en cours de vérification.' : ''}</p>
                    </div>
                </div>
                <form id="maisonProfileForm" class="admin-card" style="padding:12px;">
                    <h3 style="margin:0 0 8px; font-size:1rem;">Modifier le profil</h3>
                    <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px;">
                        <input id="maisonFirstName" class="admin-input" value="${maisonEsc(profile.first_name || '')}" placeholder="Prénom" required>
                        <input id="maisonLastName" class="admin-input" value="${maisonEsc(profile.last_name || '')}" placeholder="Nom" required>
                        <input id="maisonCity" class="admin-input" value="${maisonEsc(profile.city || '')}" placeholder="Ville">
                        <select id="maisonTerritory" class="admin-input">
                            <option value="guadeloupe"${profile.territory === 'guadeloupe' ? ' selected' : ''}>Guadeloupe</option>
                            <option value="martinique"${profile.territory === 'martinique' ? ' selected' : ''}>Martinique</option>
                            <option value="guyane"${profile.territory === 'guyane' ? ' selected' : ''}>Guyane</option>
                            <option value="reunion"${profile.territory === 'reunion' ? ' selected' : ''}>La Réunion</option>
                        </select>
                    </div>
                    <input id="maisonSkill" class="admin-input" value="${maisonEsc(profile.professional_status || '')}" placeholder="Métier" style="margin-top:8px; width:100%;">
                    <textarea id="maisonBio" class="admin-input" rows="3" placeholder="Présentation" style="margin-top:8px; width:100%;">${maisonEsc(profile.bio || '')}</textarea>
                    <button type="submit" class="admin-btn admin-btn-secondary" style="margin-top:10px;">Enregistrer le profil</button>
                </form>
                <div>
                    <h3 style="margin:0 0 8px; font-size:1rem;">Publier dans Bokantaj au nom de ${maisonEsc(maisonName(profile))}</h3>
                    <p class="maison-muted" id="maisonPublishNotice">Un enregistrement n’est pas une publication visible tant que la modération n’a pas approuvé.</p>
                    <textarea id="maisonBokantajInput" class="admin-input" rows="3" placeholder="Écrire un Lyann…" style="width:100%;"></textarea>
                    <aside class="bokantaj-preview" style="margin-top:10px;">
                        <div class="bokantaj-preview-label">Aperçu public</div>
                        <div class="bokantaj-preview-author">
                            <img src="${maisonEsc(profile.avatar_url || 'lyann-avatar-placeholder.svg')}" alt="" class="user-avatar-sm">
                            <span>${maisonEsc(maisonName(profile))}</span>
                        </div>
                        <div class="bokantaj-preview-body" id="maisonBokantajPreview">Le texte apparaîtra ici avant soumission.</div>
                        <p class="maison-muted" style="margin:8px 0 0;">Tant que la modération n’a pas approuvé, ce post n’est pas visible sur le fil public.</p>
                    </aside>
                    <div class="maison-post-fields">
                        <select id="maisonPostType" class="admin-input">
                            <option value="info">Info</option>
                            <option value="dispo">Dispo</option>
                            <option value="besoin">Besoin</option>
                        </select>
                        <input id="maisonPostCity" class="admin-input" value="${maisonEsc(profile.city || '')}" placeholder="Commune">
                        <select id="maisonPostTerritory" class="admin-input">
                            <option value="guadeloupe"${profile.territory === 'guadeloupe' ? ' selected' : ''}>Guadeloupe</option>
                            <option value="martinique"${profile.territory === 'martinique' ? ' selected' : ''}>Martinique</option>
                            <option value="guyane"${profile.territory === 'guyane' ? ' selected' : ''}>Guyane</option>
                            <option value="reunion"${profile.territory === 'reunion' ? ' selected' : ''}>La Réunion</option>
                        </select>
                    </div>
                    <div class="bokantaj-place-composer">
                        <p class="maison-muted" id="maisonPlaceSummary">Aucune localisation. La publication reste dans le fil.</p>
                        <label class="bokantaj-place-name" for="maisonPlaceSearch">Localisation
                            <input type="search" id="maisonPlaceSearch" class="admin-input" placeholder="Ville, commune ou quartier" autocomplete="off">
                        </label>
                        <ul id="maisonPlaceResults" class="maison-place-results" hidden></ul>
                        <button type="button" id="bokantajPlaceTrigger" class="bokantaj-place-trigger" aria-expanded="false" aria-controls="bokantajPlacePicker"><i class="ph ph-map-pin" aria-hidden="true"></i> <span id="bokantajPlaceTriggerLabel">Ajouter une localisation</span></button>
                        <div id="bokantajPlacePicker" class="bokantaj-place-picker" hidden>
                            <div class="bokantaj-picker-map-wrap">
                                <div id="bokantajPickerMap" class="bokantaj-picker-map" aria-label="Choisir un lieu sur la carte"></div>
                                <button type="button" id="bokantajLocateMe" class="bokantaj-picker-locate" aria-label="Me localiser"><i class="ph ph-navigation-arrow" aria-hidden="true"></i></button>
                            </div>
                            <p class="bokantaj-place-status" id="bokantajPickerStatus" role="status">Touchez la carte, puis choisissez comment la partager.</p>
                            <label class="bokantaj-place-name" for="bokantajPlaceName">Nom du lieu
                                <input type="text" id="bokantajPlaceName" maxlength="90" autocomplete="off">
                            </label>
                            <div class="bokantaj-place-share" role="group" aria-label="Comment partager ce lieu">
                                <button type="button" id="bokantajShareQuarter" class="bokantaj-place-share-btn is-quarter">Partager le nom du quartier</button>
                                <button type="button" id="bokantajShareExact" class="bokantaj-place-share-btn is-exact">Partager la localisation précise</button>
                            </div>
                            <button type="button" id="bokantajPlaceRemove" class="bokantaj-place-clear">Retirer le lieu</button>
                            <button type="button" id="bokantajPickOnMap" hidden aria-pressed="true">Choisir sur la carte</button>
                            <input type="checkbox" id="bokantajPlaceExact" hidden>
                            <button type="button" id="bokantajPlaceSave" hidden>Confirmer</button>
                            <button type="button" id="bokantajPlaceMove" hidden>Déplacer</button>
                            <div hidden>
                                <strong id="bokantajPlaceSummaryTitle">Position actuelle</strong>
                                <span id="bokantajPlaceSummaryMeta"></span>
                                <span id="bokantajPlaceSummaryPrecision">Les autres verront le quartier, pas votre position exacte.</span>
                            </div>
                        </div>
                    </div>
                    <div style="display:flex; gap:8px; flex-wrap:wrap; margin-top:8px;">
                        <label class="admin-btn admin-btn-secondary">Photo<input id="maisonPhotoInput" type="file" accept="image/jpeg,image/png,image/webp" hidden></label>
                        <label class="admin-btn admin-btn-secondary">Vidéo<input id="maisonVideoInput" type="file" accept="video/mp4,video/quicktime,video/webm" hidden></label>
                        <span class="maison-muted" id="maisonMediaLabel">Aucune photo ni vidéo</span>
                    </div>
                    <div style="display:flex; gap:8px; flex-wrap:wrap; margin-top:10px;">
                        <button type="button" class="admin-btn admin-btn-secondary" id="maisonDraftBtn">Enregistrer le brouillon</button>
                        <button type="button" class="admin-btn admin-btn-primary" id="maisonPublishBtn"><i class="ph-bold ph-paper-plane-tilt"></i> Soumettre à la modération</button>
                    </div>
                    ${posts.length ? `<div style="margin-top:12px;">${posts.map((p) => `<div class="admin-card" style="padding:10px;margin-bottom:8px;"><strong>${maisonEsc(p.lifecycle_label || p.moderation_status || 'Statut inconnu')}</strong><p style="margin:6px 0 0;">${maisonEsc((p.content || '').slice(0, 160))}</p><p class="maison-muted">Lieu : ${maisonEsc(p.place_label || 'aucune localisation')}</p><div style="display:flex; gap:8px; flex-wrap:wrap; margin-top:8px;"><button type="button" class="admin-btn admin-btn-secondary admin-btn-sm" data-maison-place-edit="${maisonEsc(p.id)}" data-place-lat="${p.place_lat == null ? '' : maisonEsc(p.place_lat)}" data-place-lng="${p.place_lng == null ? '' : maisonEsc(p.place_lng)}" data-place-label="${maisonEsc(p.place_label || '')}">Modifier le lieu</button>${p.place_label ? `<button type="button" class="admin-btn admin-btn-secondary admin-btn-sm" data-maison-place-clear="${maisonEsc(p.id)}">Retirer le lieu</button>` : ''}</div>${p.moderation_reason ? `<p class="maison-muted">${maisonEsc(p.moderation_reason)}</p>` : ''}</div>`).join('')}</div>` : ''}
                </div>
                <form id="maisonRequestForm" class="admin-card" style="padding:12px;">
                    <h3 style="margin:0 0 8px; font-size:1rem;">Publier une annonce</h3>
                    <input id="maisonRequestTitle" class="admin-input" placeholder="Titre de l’annonce" required style="width:100%;">
                    <input id="maisonRequestCategory" class="admin-input" placeholder="Métier, par exemple Plomberie" style="margin-top:8px; width:100%;">
                    <textarea id="maisonRequestDescription" class="admin-input" rows="3" placeholder="Décris le service proposé" required style="margin-top:8px; width:100%;"></textarea>
                    <button type="submit" class="admin-btn admin-btn-primary" style="margin-top:10px;">Publier l’annonce</button>
                </form>
                <div>
                    <h3 style="margin:0 0 8px; font-size:1rem;">Répondre à la place de ${maisonEsc(maisonName(profile))}</h3>
                    ${conversations.length ? conversations.map((c) => `
                        <div class="admin-card" style="padding:12px; margin-bottom:10px;" data-maison-conv="${maisonEsc(c.id)}">
                            <strong>${maisonEsc(c.counterpart?.name || 'Membre')}</strong>
                            <div class="maison-thread">
                                ${(c.messages || []).map((m) => `
                                    <div class="maison-bubble${m.sender_id === profile.id ? ' own' : ''}">${maisonEsc(m.content || '')}</div>
                                `).join('') || '<p class="maison-muted">Pas encore de messages.</p>'}
                            </div>
                            <div style="display:flex; gap:8px;">
                                <input type="text" class="admin-input maison-reply-input" placeholder="Répondre en son nom…" style="flex:1;">
                                <button type="button" class="admin-btn admin-btn-secondary maison-reply-btn">Répondre</button>
                            </div>
                        </div>
                    `).join('') : '<p class="maison-muted">Aucune conversation pour ce profil.</p>'}
                </div>
                <div>
                    <h3 style="margin:0 0 8px; font-size:1rem;">Missions & propositions</h3>
                    ${quotes.length ? quotes.map((q) => {
                        const asRequester = q.requester_id === profile.id;
                        return `
                        <div class="admin-card" style="padding:12px; margin-bottom:10px;">
                            <div style="font-weight:700;">Proposition ${maisonEsc(q.id.slice(0, 8))}</div>
                            <p class="maison-muted">Montant : ${q.total_amount != null ? maisonEsc(q.total_amount) : '—'} · rôle : ${asRequester ? 'demandeur' : 'Lyanneur'}</p>
                            <div style="display:flex; gap:8px; flex-wrap:wrap;">
                                ${asRequester ? `
                                    <button type="button" class="admin-btn admin-btn-primary admin-btn-sm" data-maison-quote="${maisonEsc(q.id)}" data-maison-quote-action="accept">Accepter</button>
                                    <button type="button" class="admin-btn admin-btn-danger admin-btn-sm" data-maison-quote="${maisonEsc(q.id)}" data-maison-quote-action="reject">Refuser</button>
                                ` : `
                                    <button type="button" class="admin-btn admin-btn-secondary admin-btn-sm" data-maison-quote="${maisonEsc(q.id)}" data-maison-quote-action="withdraw">Retirer</button>
                                `}
                            </div>
                        </div>`;
                    }).join('') : '<p class="maison-muted">Aucune proposition en attente.</p>'}
                    ${missions.length ? `<p class="maison-muted">Missions : ${missions.map((m) => maisonEsc(m.title || m.status)).join(' · ')}</p>` : ''}
                </div>
            </div>
        `;
        const mediaLabel = document.getElementById('maisonMediaLabel');
        const photoInput = document.getElementById('maisonPhotoInput');
        const videoInput = document.getElementById('maisonVideoInput');
        const refreshMediaLabel = () => {
            if (!mediaLabel) return;
            const parts = [];
            if (photoInput?.files?.[0]) parts.push(photoInput.files[0].name);
            if (videoInput?.files?.[0]) parts.push(videoInput.files[0].name);
            mediaLabel.textContent = parts.length ? parts.join(' · ') : 'Aucune photo ni vidéo';
        };
        photoInput?.addEventListener('change', refreshMediaLabel);
        videoInput?.addEventListener('change', refreshMediaLabel);
        const maisonPreview = document.getElementById('maisonBokantajPreview');
        document.getElementById('maisonBokantajInput')?.addEventListener('input', (event) => {
            if (maisonPreview) maisonPreview.textContent = event.target.value.trim() || 'Le texte apparaîtra ici avant soumission.';
        });
        const readDataUrl = (file) => new Promise((resolve, reject) => {
            if (!file) return resolve('');
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result || ''));
            reader.onerror = () => reject(new Error('Lecture du fichier impossible.'));
            reader.readAsDataURL(file);
        });
        document.getElementById('maisonProfileForm')?.addEventListener('submit', async (event) => {
            event.preventDefault();
            try {
                await maisonJson(`/v1/admin/maison/profiles/${profile.id}`, {
                    method: 'PATCH',
                    body: JSON.stringify({
                        first_name: document.getElementById('maisonFirstName')?.value || '',
                        last_name: document.getElementById('maisonLastName')?.value || '',
                        city: document.getElementById('maisonCity')?.value || '',
                        territory: document.getElementById('maisonTerritory')?.value || '',
                        professional_status: document.getElementById('maisonSkill')?.value || '',
                        bio: document.getElementById('maisonBio')?.value || ''
                    })
                });
                await window.loadMaisonStudio();
                await window.openMaisonDesk(profile.id);
            } catch (err) {
                alert(err.message);
            }
        });
        document.getElementById('maisonRequestForm')?.addEventListener('submit', async (event) => {
            event.preventDefault();
            try {
                await maisonJson(`/v1/admin/maison/profiles/${profile.id}/requests`, {
                    method: 'POST',
                    body: JSON.stringify({
                        title: document.getElementById('maisonRequestTitle')?.value || '',
                        category: document.getElementById('maisonRequestCategory')?.value || '',
                        description: document.getElementById('maisonRequestDescription')?.value || ''
                    })
                });
                await window.openMaisonDesk(profile.id);
            } catch (err) {
                alert(err.message);
            }
        });
        const publishMaison = async (draft) => {
            const input = document.getElementById('maisonBokantajInput');
            const button = document.getElementById(draft ? 'maisonDraftBtn' : 'maisonPublishBtn');
            const notice = document.getElementById('maisonPublishNotice');
            try {
                if (button) button.disabled = true;
                const photo = photoInput?.files?.[0] ? await readDataUrl(photoInput.files[0]) : '';
                const video = videoInput?.files?.[0] ? await readDataUrl(videoInput.files[0]) : '';
                if (desk.dataset.placeEdit) {
                    if (notice) notice.textContent = 'Terminez ou retirez la modification du lieu avant de publier un nouveau Lyann.';
                    if (button) button.disabled = false;
                    return;
                }
                const body = await maisonJson(`/v1/admin/maison/profiles/${profile.id}/bokantaj`, {
                    method: 'POST',
                    body: JSON.stringify({
                        content: input?.value || '',
                        type: document.getElementById('maisonPostType')?.value || 'info',
                        city: document.getElementById('maisonPostCity')?.value || profile.city,
                        territory: document.getElementById('maisonPostTerritory')?.value || profile.territory,
                        photo,
                        video,
                        place: window.LYANN_BOKANTAJ_MAP?.getComposerPlace?.() || null,
                        draft
                    })
                });
                if (notice) notice.textContent = body.message || body.lifecycle_label || 'Enregistré.';
                if (draft) {
                    if (button) button.disabled = false;
                    return;
                }
                await window.openMaisonDesk(profile.id);
            } catch (err) {
                if (button) button.disabled = false;
                alert(err.message);
            }
        };
        document.getElementById('maisonDraftBtn')?.addEventListener('click', () => publishMaison(true));
        document.getElementById('maisonPublishBtn')?.addEventListener('click', () => publishMaison(false));
        window.LYANN_BOKANTAJ_MAP?.bindComposerPlace?.();
        if (profile.avatar_moderation_status === 'pending' && desk.dataset.avatarReview !== profile.id) {
            desk.dataset.avatarReview = profile.id;
            maisonJson(`/v1/admin/maison/profiles/${profile.id}/avatar/review`, { method: 'POST', body: '{}' })
                .then((body) => {
                    const note = document.getElementById('maisonAvatarNote');
                    if (body && body.needs_human) {
                        if (note) note.textContent = body.message || 'Cette photo doit être regardée par l’équipe avant d’être publiée.';
                        return null;
                    }
                    return window.openMaisonDesk(profile.id);
                })
                .catch(() => {});
        }
        const placeSummary = document.getElementById('maisonPlaceSummary');
        const writePlaceSummary = (place) => {
            if (!placeSummary) return;
            const editing = desk.dataset.placeEdit;
            if (editing) {
                placeSummary.textContent = place
                    ? `Modification du lieu : ${place.label}. Confirmez sur la carte.`
                    : 'Modification du lieu : aucun lieu. Confirmez pour le retirer.';
                return;
            }
            placeSummary.textContent = place
                ? `Lieu sélectionné : ${place.label}${place.exact ? ' · position exacte' : ' · quartier'}.`
                : 'Aucune localisation. La publication reste dans le fil.';
        };
        window.__maisonPlaceListener = async (event) => {
            const place = event.detail ? event.detail.place : null;
            const editing = desk.dataset.placeEdit || '';
            if (!editing) {
                writePlaceSummary(place);
                return;
            }
            desk.dataset.placeEdit = '';
            try {
                await maisonJson(`/v1/admin/maison/profiles/${profile.id}/bokantaj/${editing}/place`, {
                    method: 'PATCH',
                    body: JSON.stringify({ place })
                });
                await window.openMaisonDesk(profile.id);
            } catch (err) {
                alert(err.message);
            }
        };
        window.addEventListener('lyann-bokantaj-place-change', window.__maisonPlaceListener);
        const search = document.getElementById('maisonPlaceSearch');
        const results = document.getElementById('maisonPlaceResults');
        const dept = { guadeloupe: '971', martinique: '972', guyane: '973', reunion: '974' }[String(profile.territory || '').toLowerCase()] || '';
        search?.addEventListener('input', () => {
            const needle = search.value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
            if (!results) return;
            const geo = window.LYANN_COMMUNE_GEO || {};
            const found = needle.length < 2 ? [] : Object.entries(geo).filter(([key]) => {
                const [code, name] = key.split('|');
                return (!dept || code === dept) && name.includes(needle);
            }).slice(0, 6);
            results.hidden = found.length === 0;
            results.innerHTML = found.map(([key, coords]) => {
                const raw = key.split('|')[1];
                const name = raw.replace(/(^|[\s-])([a-z])/g, (all, sep, ch) => sep + ch.toUpperCase());
                return `<li><button type="button" data-place-lat="${coords[0]}" data-place-lng="${coords[1]}" data-place-name="${maisonEsc(name)}">${maisonEsc(name)}</button></li>`;
            }).join('');
        });
        results?.addEventListener('click', (event) => {
            const button = event.target.closest('button');
            if (!button || !window.LYANN_BOKANTAJ_MAP?.focusComposerPlace) return;
            window.LYANN_BOKANTAJ_MAP.focusComposerPlace({
                lat: Number(button.dataset.placeLat),
                lng: Number(button.dataset.placeLng),
                label: button.dataset.placeName || ''
            });
            if (results) results.hidden = true;
        });
        const patchPlace = async (postId, place) => {
            await maisonJson(`/v1/admin/maison/profiles/${profile.id}/bokantaj/${postId}/place`, {
                method: 'PATCH',
                body: JSON.stringify({ place })
            });
            await window.openMaisonDesk(profile.id);
        };
        desk.querySelectorAll('[data-maison-place-edit]').forEach((button) => {
            button.addEventListener('click', () => {
                desk.dataset.placeEdit = button.getAttribute('data-maison-place-edit') || '';
                const lat = button.getAttribute('data-place-lat');
                const lng = button.getAttribute('data-place-lng');
                const label = button.getAttribute('data-place-label') || '';
                if (lat && lng && label) {
                    window.LYANN_BOKANTAJ_MAP?.setComposerPlace?.({ lat: Number(lat), lng: Number(lng), label });
                } else {
                    window.LYANN_BOKANTAJ_MAP?.setComposerPlace?.(null);
                }
                writePlaceSummary(window.LYANN_BOKANTAJ_MAP?.getComposerPlace?.() || null);
                window.LYANN_BOKANTAJ_MAP?.openComposerPlace?.();
                document.getElementById('bokantajPlacePicker')?.scrollIntoView({ block: 'nearest' });
            });
        });
        desk.querySelectorAll('[data-maison-place-clear]').forEach((button) => {
            button.addEventListener('click', async () => {
                try {
                    await patchPlace(button.getAttribute('data-maison-place-clear'), null);
                } catch (err) {
                    alert(err.message);
                }
            });
        });
        desk.querySelectorAll('.maison-reply-btn').forEach((btn) => {
            btn.addEventListener('click', async () => {
                const card = btn.closest('[data-maison-conv]');
                const input = card?.querySelector('.maison-reply-input');
                try {
                    await maisonJson(`/v1/admin/maison/profiles/${profile.id}/messages`, {
                        method: 'POST',
                        body: JSON.stringify({ conversation_id: card.getAttribute('data-maison-conv'), content: input?.value || '' })
                    });
                    await window.openMaisonDesk(profile.id);
                } catch (err) {
                    alert(err.message);
                }
            });
        });
        desk.querySelectorAll('[data-maison-quote]').forEach((btn) => {
            btn.addEventListener('click', async () => {
                const action = btn.getAttribute('data-maison-quote-action');
                const quoteId = btn.getAttribute('data-maison-quote');
                try {
                    await maisonJson(`/v1/admin/maison/profiles/${profile.id}/quotes/${quoteId}/${action}`, { method: 'POST', body: '{}' });
                    await window.openMaisonDesk(profile.id);
                } catch (err) {
                    alert(err.message);
                }
            });
        });
    }

    window.loadMaisonStudio = async function() {
        const list = document.getElementById('maisonRosterList');
        if (list) list.innerHTML = '<p class="maison-muted">Chargement des profils maison…</p>';
        try {
            const data = await maisonJson('/v1/admin/maison/profiles');
            maisonProfilesCache = data.profiles || [];
            const query = (document.getElementById('maisonSearchInput')?.value || '').trim().toLowerCase();
            const filtered = query
                ? maisonProfilesCache.filter((p) => maisonName(p).toLowerCase().includes(query) || (p.city || '').toLowerCase().includes(query))
                : maisonProfilesCache;
            renderMaisonRoster(filtered);
            if (maisonSelectedId && filtered.some((p) => p.id === maisonSelectedId)) {
                await window.openMaisonDesk(maisonSelectedId);
            }
        } catch (err) {
            if (list) list.innerHTML = `<p class="maison-muted">${maisonEsc(err.message)}</p>`;
        }
    };

    window.openMaisonDesk = async function(profileId) {
        maisonSelectedId = profileId;
        renderMaisonRoster(maisonProfilesCache);
        const desk = document.getElementById('maisonDesk');
        if (desk) desk.innerHTML = '<p class="maison-muted">Ouverture du bureau…</p>';
        try {
            const payload = await maisonJson(`/v1/admin/maison/profiles/${profileId}/desk`);
            renderMaisonDesk(payload);
        } catch (err) {
            if (desk) desk.innerHTML = `<p class="maison-muted">${maisonEsc(err.message)}</p>`;
        }
    };

    document.getElementById('maisonSearchInput')?.addEventListener('input', () => {
        const query = (document.getElementById('maisonSearchInput')?.value || '').trim().toLowerCase();
        const filtered = query
            ? maisonProfilesCache.filter((p) => maisonName(p).toLowerCase().includes(query) || (p.city || '').toLowerCase().includes(query))
            : maisonProfilesCache;
        renderMaisonRoster(filtered);
    });

    async function loadEditorialDesk() {
        const botsEl = document.getElementById('editorialBots');
        const listEl = document.getElementById('editorialProposals');
        if (!botsEl || !listEl) return;
        botsEl.innerHTML = '<p class="maison-muted">Chargement…</p>';
        try {
            const bots = await maisonJson('/v1/admin/editorial/bots');
            const proposals = await maisonJson('/v1/admin/editorial/proposals');
            const rows = proposals.proposals || [];
            const agentFilter = document.getElementById('editorialAgentFilter');
            if (agentFilter && agentFilter.options.length <= 1) {
                (bots.bots || []).forEach((bot) => {
                    const opt = document.createElement('option');
                    opt.value = bot.agent_name;
                    opt.textContent = bot.agent_name;
                    agentFilter.appendChild(opt);
                });
            }
            const envEl = document.getElementById('editorialEnv');
            const metrics = bots.metrics || {};
            const lastRun = metrics.lastRun || {};
            if (envEl) {
                const allowed = bots.collectionAllowed;
                const when = (value) => value ? new Date(value).toLocaleString('fr-FR') : 'aucune';
                envEl.innerHTML = `<strong>${maisonEsc(bots.environment || 'staging')}</strong> · Collecte ${allowed ? 'autorisée' : 'bloquée (Production)'} · IA ${bots.aiProvider?.configured ? maisonEsc(bots.aiProvider.model || bots.aiProvider.mode) : 'non configurée'}${bots.aiProvider?.error ? ' · ' + maisonEsc(bots.aiProvider.error) : ''} · Planning ${bots.schedule?.enabled === false ? 'inactif' : (bots.schedule?.passes || []).join(' · ')}<br>Dernière collecte ${maisonEsc(when(metrics.lastCollectAt))} · Dernière réussite ${maisonEsc(when(metrics.lastSuccessAt))} · Durée moyenne ${metrics.averageDurationMs == null ? '—' : maisonEsc(String(Math.round(metrics.averageDurationMs / 1000)) + ' s')} · Trouvés ${maisonEsc(lastRun.found ?? '—')} · Propositions ${maisonEsc(lastRun.created ?? '—')} · Doublons ${maisonEsc(lastRun.duplicates ?? '—')} · Erreurs ${maisonEsc(lastRun.errors ?? '—')} · Prochain passage ${maisonEsc(metrics.nextPassLabel || '07:00, 12:00, 17:00')}`;
            }
            const histEl = document.getElementById('editorialHistory');
            if (histEl) {
                const history = bots.history || [];
                histEl.innerHTML = '<h3 style="margin:0 0 10px;">Historique des collectes</h3>' + (history.length
                    ? history.map((h) => `<p class="maison-muted" style="margin:0 0 6px;">${maisonEsc(h.created_at || '')} · ${maisonEsc(h.agent_name || '')} · ${maisonEsc(h.event_type || '')} · ${maisonEsc(h.description || '')}</p>`).join('')
                    : '<p class="maison-muted">Aucun passage enregistré.</p>');
            }
            const nothing = (item) => item.metadata && (item.metadata.outcome === 'nothing_to_propose' || item.metadata.outcome === 'pass_started');
            const collectionError = (item) => item.status === 'FAILED' || (item.metadata && item.metadata.outcome === 'collection_error');
            const pending = rows.filter((item) => item.approval_status === 'PENDING' && item.status !== 'CANCELLED' && !nothing(item) && !collectionError(item));
            const approved = rows.filter((item) => item.approval_status === 'APPROVED');
            const rejected = rows.filter((item) => (item.approval_status === 'REJECTED' || item.status === 'CANCELLED') && !nothing(item) && !collectionError(item));
            const errors = rows.filter(collectionError);
            const badge = document.getElementById('sidebarEditorialBadge');
            if (badge) badge.textContent = String(pending.length);
            const summary = document.getElementById('editorialSummary');
            const activeCount = (bots.bots || []).filter((bot) => bot.status === 'ACTIVE').length;
            if (summary) {
                summary.innerHTML = [
                    ['En attente', pending.length],
                    ['Validées', approved.length],
                    ['Agents actifs', `${activeCount}/5`],
                    ['Passages', '07:00 · 12:00 · 17:00']
                ].map(([label, value]) => `<div class="admin-card metric-tile"><h3>${maisonEsc(label)}</h3><div class="tile-value">${maisonEsc(value)}</div></div>`).join('');
            }
            const attentionEditorial = document.getElementById('attentionEditorial');
            if (attentionEditorial) attentionEditorial.textContent = String(pending.length);
            const domainOf = (bot) => bot.domain || bot.profile?.domain || bot.rubric || ({
                'lyann-actu': 'Actualité',
                'lyann-rimed': 'Santé',
                'lyann-jardinaj': 'Jardin',
                'lyann-trafik': 'Circulation',
                'lyann-kilti': 'Culture'
            }[bot.id] || bot.agent_name);
            const lastCollect = (bot) => {
                const hit = (bots.history || []).find((h) => h.agent_name === bot.agent_name);
                return hit?.created_at ? new Date(hit.created_at).toLocaleString('fr-FR') : 'Pas encore de collecte';
            };
            botsEl.innerHTML = (bots.bots || []).map((bot) => {
                const waiting = pending.filter((item) => item.agent_name === bot.agent_name).length;
                const active = bot.status === 'ACTIVE';
                const territories = Array.isArray(bot.territories) ? bot.territories.join(', ') : (bot.profile?.territory || bot.zones || 'Antilles & Guyane');
                return `
                <article class="admin-card editorial-bot">
                    <div class="editorial-bot-head">
                        <img src="${maisonEsc(bot.profile?.avatar_url || 'lyann-avatar-placeholder.svg')}" alt="">
                        <div style="min-width:0;">
                            <h3>${maisonEsc(bot.agent_name)}</h3>
                            <p class="maison-muted" style="margin:2px 0 0;">${maisonEsc(domainOf(bot))} · ${active ? 'Actif' : 'Suspendu'}</p>
                        </div>
                        <span class="status-badge ${active ? 'active' : 'suspended'}">${active ? 'Actif' : 'Suspendu'}</span>
                    </div>
                    <p class="maison-muted" style="margin:0;">Territoires : ${maisonEsc(String(territories))}</p>
                    <p class="maison-muted" style="margin:0;">Dernière collecte : ${maisonEsc(lastCollect(bot))}</p>
                    <p style="margin:0; font-weight:700;">${waiting ? `${waiting} proposition${waiting > 1 ? 's' : ''} en attente` : 'Aucune proposition en attente'}</p>
                    <div style="display:flex; gap:8px; flex-wrap:wrap;">
                        <button type="button" class="admin-btn admin-btn-primary editorial-open-bot" data-editorial-agent="${maisonEsc(bot.agent_name)}">Voir les propositions</button>
                        <button type="button" class="admin-btn admin-btn-secondary" data-editorial-status="${maisonEsc(bot.id)}" data-next="${active ? 'SUSPENDED' : 'ACTIVE'}">${active ? 'Suspendre' : 'Activer'}</button>
                    </div>
                </article>`;
            }).join('') || '<p class="maison-muted">Aucun compte éditorial.</p>';
            const versionOf = (item) => {
                const siblings = rows.filter((other) => other.agent_id === item.agent_id && other.metadata && item.metadata && other.metadata.source_url === item.metadata.source_url);
                const newerPending = siblings.some((other) => other.id !== item.id && other.approval_status === 'PENDING' && other.status !== 'CANCELLED' && new Date(other.created_at) > new Date(item.created_at));
                if (newerPending) return 'Ancienne version';
                const hasOlder = siblings.some((other) => other.id !== item.id && new Date(other.created_at) < new Date(item.created_at));
                return hasOlder ? 'Nouvelle proposition' : 'Proposition actuelle';
            };
            const selectedAgent = document.getElementById('editorialAgentFilter')?.value || 'all';
            const selectedStatus = document.getElementById('editorialStatusFilter')?.value || 'all';
            let visible = pending.concat(approved, rejected);
            if (selectedAgent !== 'all') visible = visible.filter((item) => item.agent_name === selectedAgent);
            if (selectedStatus === 'PENDING') visible = pending.filter((item) => selectedAgent === 'all' || item.agent_name === selectedAgent);
            if (selectedStatus === 'APPROVED') visible = approved.filter((item) => selectedAgent === 'all' || item.agent_name === selectedAgent);
            if (selectedStatus === 'REJECTED') visible = rejected.filter((item) => selectedAgent === 'all' || item.agent_name === selectedAgent);
            const statusLabel = (item) => {
                if (item.approval_status === 'PENDING' && item.status !== 'CANCELLED') return 'En attente — ignorée, elle reste ici';
                if (item.approval_status === 'APPROVED') {
                    if (item.post_visible) return 'Validée — Publié et visible';
                    if (item.post_moderation_status === 'rejected') return 'Validée — Refusée par la modération Bokantaj';
                    return 'Validée — En attente de modération';
                }
                return 'Refusée — conservée';
            };
            listEl.innerHTML = `<h3 style="margin:0 0 12px;">Salle de validation</h3>` + (errors.length ? `<p class="maison-muted">Collecte sans texte : ${errors.map((item) => `${maisonEsc(item.agent_name || '')}`).join(' · ')}. Rien n’est inventé.</p>` : '') + (visible.map((item) => {
                const pendingItem = item.approval_status === 'PENDING' && item.status !== 'CANCELLED';
                const body = item.instruction || '';
                return `
                <article class="admin-card editorial-proposal" data-proposal="${maisonEsc(item.id)}">
                    <div>
                        <div class="editorial-proposal-meta">
                            <strong>${maisonEsc(item.agent_name || '')}</strong>
                            <span class="status-badge ${pendingItem ? 'pending' : (item.approval_status === 'APPROVED' ? 'verified' : 'suspended')}">${maisonEsc(statusLabel(item))}</span>
                        </div>
                        <p style="margin:8px 0 4px; font-weight:700;">${maisonEsc(item.title || '')}</p>
                        <p class="maison-muted" style="margin:0 0 8px;">${maisonEsc(versionOf(item))} · Rubrique : ${maisonEsc(item.agent_name || '')} · Source : <a href="${maisonEsc(item.metadata?.source_url || '#')}" target="_blank" rel="noopener">${maisonEsc(item.metadata?.source_name || 'Lien d’origine')}</a>${item.metadata?.collected_at ? ' · Collecté le ' + maisonEsc(new Date(item.metadata.collected_at).toLocaleString('fr-FR')) : ''}</p>
                        ${pendingItem ? `<label class="maison-muted">Territoire <select class="admin-select editorial-territory">${['guadeloupe','martinique','guyane','reunion'].map((code) => `<option value="${code}"${item.metadata?.territory === code ? ' selected' : ''}>${code}</option>`).join('')}</select></label>` : `<p class="maison-muted" style="margin:0 0 8px;">Territoire : ${maisonEsc(item.metadata?.territory || '—')}</p>`}
                        ${(item.controls && !item.controls.ok && (item.controls.reasons || []).some((reason) => /affirmation thérapeutique/.test(reason))) ? '<p class="editorial-warning">Publication impossible : affirmation thérapeutique insuffisamment vérifiée. Modifie le texte avant validation.</p>' : ''}
                        <textarea class="admin-input editorial-text" rows="6" style="width:100%;"${pendingItem ? '' : ' readonly'}>${maisonEsc(body)}</textarea>
                        <div style="display:flex; gap:8px; margin-top:10px; flex-wrap:wrap;">
                            ${pendingItem ? '<button type="button" class="admin-btn admin-btn-secondary editorial-save">Enregistrer</button><button type="button" class="admin-btn admin-btn-primary editorial-publish">Valider</button><button type="button" class="admin-btn admin-btn-danger editorial-reject">Refuser</button>' : ''}
                            <button type="button" class="admin-btn admin-btn-secondary editorial-delete">Supprimer</button>
                        </div>
                    </div>
                    <aside class="bokantaj-preview">
                        <div class="bokantaj-preview-label">Aperçu du futur post</div>
                        <div class="bokantaj-preview-author">
                            <img src="${maisonEsc(item.agent_avatar || item.metadata?.avatar_url || 'lyann-avatar-placeholder.svg')}" alt="" class="user-avatar-sm">
                            <span>${maisonEsc(item.agent_name || 'Agent')}</span>
                        </div>
                        <div class="bokantaj-preview-body">${maisonEsc(body)}</div>
                    </aside>
                </article>`;
            }).join('') || '<p class="maison-muted">Aucune proposition pour le moment. Le prochain passage en prépare s’il y a une source réelle.</p>');
            botsEl.querySelectorAll('.editorial-open-bot').forEach((button) => {
                button.addEventListener('click', () => {
                    const filter = document.getElementById('editorialAgentFilter');
                    if (filter) {
                        filter.value = button.getAttribute('data-editorial-agent') || 'all';
                        filter.dispatchEvent(new Event('change'));
                    }
                    document.getElementById('editorialProposals')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                });
            });
            botsEl.querySelectorAll('[data-editorial-status]').forEach((button) => {
                button.addEventListener('click', async () => {
                    await maisonJson(`/v1/admin/editorial/bots/${button.getAttribute('data-editorial-status')}/status`, {
                        method: 'POST',
                        body: JSON.stringify({ status: button.getAttribute('data-next') })
                    });
                    await loadEditorialDesk();
                });
            });
            listEl.querySelectorAll('[data-proposal]').forEach((card) => {
                const preview = card.querySelector('.bokantaj-preview-body');
                const area = card.querySelector('.editorial-text');
                area?.addEventListener('input', () => {
                    if (preview) preview.textContent = area.value;
                });
                const notice = document.getElementById('editorialNotice');
                const show = (message) => { if (notice) notice.textContent = message; };
                const run = (button, pendingLabel, action) => async () => {
                    const previous = button.textContent;
                    button.disabled = true;
                    button.textContent = pendingLabel;
                    show(pendingLabel);
                    try {
                        const result = await action();
                        show(result.message || 'Enregistré.');
                        await loadEditorialDesk();
                        const nextNotice = document.getElementById('editorialNotice');
                        if (nextNotice) nextNotice.textContent = result.message || 'Enregistré.';
                    } catch (err) {
                        show(err.message || 'Erreur serveur.');
                        button.disabled = false;
                        button.textContent = previous;
                    }
                };
                const id = card.getAttribute('data-proposal');
                const text = () => card.querySelector('.editorial-text')?.value || '';
                const territory = () => card.querySelector('.editorial-territory')?.value || '';
                card.querySelector('.editorial-save')?.addEventListener('click', run(card.querySelector('.editorial-save'), 'Enregistrement…', () => maisonJson(`/v1/admin/editorial/proposals/${id}/revise`, {
                    method: 'POST',
                    body: JSON.stringify({ content: text(), territory: territory() })
                }).then((body) => ({ message: body.message || 'Modification enregistrée.' }))));
                card.querySelector('.editorial-publish')?.addEventListener('click', run(card.querySelector('.editorial-publish'), 'Publication…', async () => {
                    await maisonJson(`/v1/admin/editorial/proposals/${id}/revise`, {
                        method: 'POST',
                        body: JSON.stringify({ content: text(), territory: territory() })
                    });
                    return maisonJson(`/v1/admin/editorial/proposals/${id}/publish`, {
                        method: 'POST',
                        body: JSON.stringify({ content: text() })
                    });
                }));
                card.querySelector('.editorial-reject')?.addEventListener('click', run(card.querySelector('.editorial-reject'), 'Refus…', () => maisonJson(`/v1/admin/editorial/proposals/${id}/reject`, { method: 'POST', body: JSON.stringify({ reason: 'Refus administrateur' }) }).then((body) => ({ message: body.message || 'Proposition refusée.' }))));
                card.querySelector('.editorial-delete')?.addEventListener('click', run(card.querySelector('.editorial-delete'), 'Suppression…', () => maisonJson(`/v1/admin/editorial/proposals/${id}/delete`, { method: 'POST', body: '{}' }).then((body) => ({ message: body.message || 'Proposition supprimée.' }))));
            });
        } catch (err) {
            botsEl.innerHTML = `<p class="maison-muted">${maisonEsc(err.message)}</p>`;
        }
    }
    document.getElementById('editorialAgentFilter')?.addEventListener('change', () => loadEditorialDesk());
    document.getElementById('editorialStatusFilter')?.addEventListener('change', () => loadEditorialDesk());
    window.openEditorialDesk = loadEditorialDesk;
    document.querySelector('.admin-nav-item[data-section="sec-editorial"]')?.addEventListener('click', () => {
        loadEditorialDesk();
    });
    if (window.location.hash === '#comptes-editoriaux') {
        document.querySelector('.admin-nav-item[data-section="sec-editorial"]')?.click();
    }

    window.loadAdminRealData = loadAdminRealData;

    function adminEscape(value) {
        return window.adminEscape(value);
    }
    function adminMoney(value) {
        return Number(value || 0).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });
    }
    function adminDate(iso) {
        if (!iso) return '—';
        const date = new Date(iso);
        return Number.isNaN(date.getTime()) ? String(iso) : date.toLocaleString('fr-FR');
    }
    function adminEmpty(colspan, text) {
        return `<tr><td colspan="${colspan}" class="admin-empty-cell">${adminEscape(text)}</td></tr>`;
    }
    function adminBadge(status) {
        const label = String(status || '—');
        const key = label.toUpperCase();
        let cls = 'pending';
        if (['OPEN','ACTIVE','SUCCEEDED','TRANSFERRED','RESOLVED','VERIFIED','ACCEPTED','COMPLETED','SEED','TRUE','NORMAL'].includes(key)) cls = 'verified';
        if (['WARNED','AVERTI'].includes(key)) cls = 'pending';
        if (['CANCELLED','FAILED','DISMISSED','SUSPENDED','DISPUTED','SUSPENDU','BANNED','BANNI'].includes(key) || key.includes('FAIL')) cls = 'suspended';
        return `<span class="status-badge ${cls}">${adminEscape(label)}</span>`;
    }

    async function fetchAdminOps(resource) {
        const res = await window.fetchWithAdminAuth(`/v1/admin/ops?resource=${encodeURIComponent(resource)}`);
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) throw new Error(data.error || 'Chargement impossible');
        return data;
    }

    window.adminToggleMapFeatured = async function(id, featured) {
        if (!/^[a-f0-9-]{36}$/i.test(String(id || ''))) return;
        if (!featured && !window.confirm('Retirer ce repère permanent de la carte LYANN ? Le post restera dans le Fil.')) return;
        const path = '/v1/admin/bokantaj/map-featured/' + encodeURIComponent(id);
        const response = await window.fetchWithAdminAuth(path, {
            method: featured ? 'PUT' : 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: featured ? JSON.stringify({ reason: 'Sélection éditoriale LYANN' }) : undefined
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok || !result.success) {
            window.alert(result.error || 'Impossible de modifier la sélection cartographique.');
            return;
        }
        if (typeof window.loadAdminSection === 'function') await window.loadAdminSection('sec-bokantaj');
    };

    function renderAdminUsers(rows, tbodyId, kind) {
        const tbody = document.getElementById(tbodyId);
        if (!tbody) return;
        if (!rows.length) {
            tbody.innerHTML = adminEmpty(kind === 'lyanneurs' ? 7 : 6, kind === 'lyanneurs' ? 'Aucun lyanneur (is_pro) pour le moment.' : 'Aucun membre pour le moment.');
            return;
        }
        tbody.innerHTML = rows.map((row) => {
            const name = `${row.first_name || ''} ${row.last_name || ''}`.trim() || row.email || 'Membre';
            const avatar = row.avatar_url || 'lyann-avatar-placeholder.svg';
            const account = row.account_type === 'seed' ? 'Maison' : (row.account_type || 'real');
            if (kind === 'lyanneurs') {
                return `<tr>
                    <td><div style="display:flex;align-items:center;gap:10px;"><img src="${adminEscape(avatar)}" class="user-avatar-sm" alt=""><strong>${adminEscape(name)}</strong></div></td>
                    <td>${adminEscape(row.city || '—')} • ${adminEscape(row.territory || '—')}</td>
                    <td>${adminEscape(row.professional_status || '—')}</td>
                    <td style="font-family:var(--admin-font-mono);font-size:0.78rem;">${adminEscape(row.stripe_account_id || '—')}</td>
                    <td>${adminEscape(account)}</td>
                    <td>${row.kyc_verified ? adminBadge('VÉRIFIÉ') : adminBadge('KYC À FAIRE')}</td>
                    <td>${row.kyc_verified ? '' : `<button class="admin-btn admin-btn-sm admin-btn-primary" onclick="window.adminApproveKyc('${row.id}')">Valider KYC</button>`}</td>
                </tr>`;
            }
            return `<tr>
                <td><div style="display:flex;align-items:center;gap:10px;"><img src="${adminEscape(avatar)}" class="user-avatar-sm" alt=""><div><div style="font-weight:800;">${adminEscape(name)}</div><div style="font-size:0.75rem;color:var(--admin-text-muted);">${adminEscape(account)} • ${adminDate(row.created_at)}</div></div></div></td>
                <td>${adminEscape(row.email || '—')}<div style="font-size:0.78rem;color:var(--admin-text-muted);">${adminEscape(row.city || '—')} • ${adminEscape(row.territory || '—')}</div></td>
                <td>${row.kyc_verified ? adminBadge('VÉRIFIÉ') : adminBadge('KYC À FAIRE')}</td>
                <td>${row.is_pro ? 'Lyanneur' : 'Membre'}</td>
                <td>${adminEscape(row.professional_status || 'Libre')}</td>
                <td>
                    ${row.kyc_verified ? '' : `<button class="admin-btn admin-btn-sm admin-btn-primary" onclick="window.adminApproveKyc('${row.id}')">Valider KYC</button>`}
                    <button class="admin-btn admin-btn-sm admin-btn-secondary" onclick="window.openAdminUserDetail('${row.id}')">Fiche</button>
                </td>
            </tr>`;
        }).join('');
    }

    window.adminUpdateUserStatus = async function(userId, patch) {
        const res = await window.fetchWithAdminAuth(`/v1/admin/ops/users/${userId}/status`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(patch || {})
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) {
            alert(data.error || 'Statut non mis à jour.');
            return;
        }
        window.loadAdminSection('sec-users');
    };

    window.adminToggleFeatureFlag = async function(flagId, enabled) {
        const res = await window.fetchWithAdminAuth(`/v1/admin/ops/feature-flags/${flagId}/toggle`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ enabled })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) {
            alert(data.error || 'Feature flag non modifié.');
            return;
        }
        window.loadAdminSection('sec-feature-flags');
    };

    window.adminSaveSystemSetting = async function(key, value) {
        const res = await window.fetchWithAdminAuth('/v1/admin/system/settings', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ [key]: value })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) {
            throw new Error(data.error || 'Paramètre non enregistré.');
        }
        return data;
    };

    window.adminDeleteBokantaj = async function(postId) {
        const res = await window.fetchWithAdminAuth(`/v1/admin/ops/bokantaj/${postId}/delete`, { method: 'POST' });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) {
            alert(data.error || 'Suppression impossible.');
            return;
        }
        window.loadAdminSection('sec-content');
        window.loadAdminSection('sec-bokantaj');
    };

    window.adminDecideModeration = async function(subject, id, decision) {
        const mapped = decision === 'approve' ? 'approved' : (decision === 'reject' ? 'rejected' : decision);
        const res = await window.fetchWithAdminAuth(`/v1/admin/moderation-center/content/${subject}/${id}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ decision: mapped })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) {
            window.showModNotice(data.error || 'Décision de modération impossible.', true);
            return false;
        }
        const label = data.row && data.row.status_label;
        window.showModNotice(
            data.visible
                ? 'Contenu visible après confirmation serveur.'
                : (label ? `${label}. Contenu retiré des flux publics.` : 'Contenu retiré des flux publics.'),
            false
        );
        await window.loadAdminModerationCenter();
        if (id) await window.openModerationDetail(subject, id);
        return true;
    };

    window.__modTab = window.__modTab || 'queue';

    window.showModNotice = function(message, isError) {
        const el = document.getElementById('modNotice');
        if (!el) {
            if (isError) alert(message);
            return;
        }
        el.hidden = !message;
        el.textContent = message || '';
        el.classList.toggle('is-error', !!isError);
        el.classList.toggle('is-ok', !isError && !!message);
    };

    window.switchModTab = function(tab) {
        window.__modTab = tab;
        document.querySelectorAll('.mod-tab').forEach((btn) => btn.classList.toggle('is-active', btn.getAttribute('data-mod-tab') === tab));
        document.querySelectorAll('.mod-pane').forEach((pane) => pane.classList.toggle('is-active', pane.getAttribute('data-mod-pane') === tab));
        Promise.resolve()
            .then(() => window.loadAdminModerationCenter())
            .catch((err) => window.showModNotice(err && err.message ? err.message : 'Console de modération indisponible.', true));
    };

    window.modActivateUsersPane = function() {
        window.__modTab = 'users';
        document.querySelectorAll('.mod-tab').forEach((btn) => btn.classList.toggle('is-active', btn.getAttribute('data-mod-tab') === 'users'));
        document.querySelectorAll('.mod-pane').forEach((pane) => pane.classList.toggle('is-active', pane.getAttribute('data-mod-pane') === 'users'));
    };

    window.modQuery = function() {
        const params = new URLSearchParams();
        params.set('tab', window.__modTab || 'queue');
        const q = document.getElementById('modSearch')?.value || '';
        const status = document.getElementById('modStatus')?.value || 'all';
        const territory = document.getElementById('modTerritory')?.value || 'all';
        const since = document.getElementById('modSince')?.value || '';
        if (q) params.set('q', q);
        if (status && status !== 'all') params.set('status', status);
        if (territory && territory !== 'all') params.set('territory', territory);
        if (since) params.set('since', new Date(since).toISOString());
        if (window.__modTab === 'users') {
            params.set('page', String(window.__modPage || 1));
            params.set('page_size', '40');
            if (window.__modSelectedUserId) params.set('selected', window.__modSelectedUserId);
        }
        return params.toString();
    };

        window.renderModEngine = function(engine) {
        const bar = document.getElementById('modEngineBar');
        if (!bar) return;
        if (!engine) return;
        if (engine.available === false) {
            bar.textContent = 'Moteur IA : état indisponible. En cas de panne, le contenu reste en attente.';
            return;
        }
        const delay = engine.median_delay_ms != null ? `${Math.round(engine.median_delay_ms / 1000)} s mesurées` : 'délai non mesuré';
        bar.textContent = `Moteur IA — analysés ${engine.counts?.analyzed || 0} · auto-approuvés ${engine.counts?.approved || 0} · refusés ${engine.counts?.rejected || 0} · file ${engine.counts?.pending || 0} · bloqués ${engine.counts?.held || 0} · erreurs ${engine.counts?.errors || 0} · ${delay}. ${engine.promise || ''}`;
    };

    window.modRowActions = function(row) {
        const subject = row.subject || row.subject_type || 'post';
        const buttons = [];
        if (row.status_key === 'pending' || row.public_moderation_status === 'pending') {
            buttons.push(`<button class="admin-btn admin-btn-sm admin-btn-primary" onclick="window.adminDecideModeration('${subject}','${row.id}','approved')">Approuver</button>`);
            buttons.push(`<button class="admin-btn admin-btn-sm admin-btn-danger" onclick="window.adminDecideModeration('${subject}','${row.id}','rejected')">Refuser</button>`);
        }
        if (subject === 'request') {
            // Les annonces n'ont ni masquage ni restauration (pas de verrou humain) : retrait = refus, réapprobation = approbation.
            if (row.visible || row.status_key === 'approved') {
                buttons.push(`<button class="admin-btn admin-btn-sm admin-btn-danger" onclick="window.adminDecideModeration('${subject}','${row.id}','rejected')">Retirer de la publication</button>`);
            } else if (row.status_key === 'rejected' || row.public_moderation_status === 'rejected') {
                buttons.push(`<button class="admin-btn admin-btn-sm admin-btn-primary" onclick="window.adminDecideModeration('${subject}','${row.id}','approved')">Réapprouver</button>`);
            }
        } else if (row.visible || row.status_key === 'approved') {
            buttons.push(`<button class="admin-btn admin-btn-sm admin-btn-danger" onclick="window.adminDecideModeration('${subject}','${row.id}','hide')">Masquer</button>`);
        }
        if (subject !== 'request' && (row.status_key === 'hidden' || row.human_decision === 'hide')) {
            buttons.push(`<button class="admin-btn admin-btn-sm admin-btn-secondary" onclick="window.adminDecideModeration('${subject}','${row.id}','restore')">Restaurer</button>`);
        }
        buttons.push(`<button class="admin-btn admin-btn-sm admin-btn-secondary" onclick="window.openModerationDetail('${subject}','${row.id}')">Détail</button>`);
        return buttons.join(' ');
    };

    window.openModerationDetail = async function(subject, id) {
        const panel = document.getElementById('modDetail');
        if (!panel) return;
        const res = await window.fetchWithAdminAuth(`/v1/admin/moderation-center/${subject}/${id}`);
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) {
            window.showModNotice(data.error || 'Détail indisponible.', true);
            return;
        }
        const row = data.row;
        const media = (row.media_urls || []).map((url) => `<a href="${adminEscape(url)}" target="_blank" rel="noopener">Média</a>`).join(' · ') || 'Aucun média';
        const history = (row.history || []).map((item) => `${adminEscape(item.status)} · ${adminEscape(item.reason_code || '')}`).join('<br>') || 'Aucun job IA.';
        const audit = (row.audit || []).map((item) => `${adminDate(item.created_at)} · ${adminEscape(item.action)} · ${adminEscape(item.reason || '')}`).join('<br>') || 'Aucun historique admin.';
        const reports = (row.reports || []).map((item) => `${adminEscape(item.status)} · ${adminEscape(item.reason || '')}`).join('<br>') || 'Aucun signalement lié.';
        panel.innerHTML = `
            <h3>${adminEscape(row.status_label || row.public_moderation_status)}</h3>
            <p class="mod-meta">${adminEscape(row.author_name || row.author_id || '—')} · ${adminDate(row.created_at)} · ${adminEscape(row.territory || '')}</p>
            <div class="mod-full">${adminEscape(row.content || row.excerpt || '')}</div>
            <p class="mod-meta">${media}</p>
            ${row.subject === 'post' ? `<p><a class="admin-btn admin-btn-sm admin-btn-secondary" href="/#bokantaj" target="_blank" rel="noopener">Ouvrir sur Bokantaj</a></p>` : ''}
            <h4>Signalements</h4><div class="mod-history">${reports}</div>
            <h4>Historique</h4><div class="mod-history">${history}<br>${audit}</div>
            <div class="mod-actions">${window.modRowActions(row)}</div>`;
    };

    window.modRestrictionBadge = function(restriction) {
        const label = restriction && restriction.label ? restriction.label : 'Normal';
        return adminBadge(label);
    };

    window.renderModerationUserPanel = function(user) {
        const panel = document.getElementById('modDetail');
        if (!panel || !user) return;
        const restriction = user.restriction || {};
        const until = restriction.until ? adminDate(restriction.until) : 'Sans échéance';
        const history = (user.sanctions || []).map((item) => {
            const end = item.ends_at ? ` · jusqu’au ${adminDate(item.ends_at)}` : '';
            return `${adminDate(item.created_at)} · ${adminEscape(item.kind)} · ${adminEscape(item.reason || '')}${end}`;
        }).join('<br>') || 'Aucun historique de sanction.';
        const savedReason = document.getElementById('modSanctionReason')?.value || '';
        const savedDuration = document.getElementById('modSanctionDuration')?.value || '24h';
        panel.innerHTML = `
            <h3 data-user-id="${adminEscape(user.id)}" data-user-status="${adminEscape(restriction.status || 'none')}">${adminEscape(user.name || 'Compte')}</h3>
            <p class="mod-meta" data-user-id="${adminEscape(user.id)}">${window.modRestrictionBadge(restriction)} · ${adminEscape(user.id)}</p>
            <p class="mod-meta" id="modUserUntil">${restriction.status === 'suspended' ? `Échéance : ${until}` : (restriction.status === 'banned' ? 'Bannissement durable' : 'Pas de restriction active')}</p>
            <p class="mod-meta" id="modUserReason">${restriction.reason ? `Motif : ${adminEscape(restriction.reason)}` : 'Aucun motif courant.'}</p>
            <textarea id="modSanctionReason" class="admin-input" rows="3" placeholder="Motif visible dans l’audit">${adminEscape(savedReason)}</textarea>
            <select id="modSanctionDuration" class="admin-select">
                <option value="24h"${savedDuration === '24h' ? ' selected' : ''}>24 heures</option>
                <option value="7d"${savedDuration === '7d' ? ' selected' : ''}>7 jours</option>
                <option value="30d"${savedDuration === '30d' ? ' selected' : ''}>30 jours</option>
            </select>
            <div class="mod-actions">
                <button type="button" class="admin-btn admin-btn-secondary" data-user-id="${adminEscape(user.id)}" data-sanction="warning" onclick="window.adminSanctionUser('${user.id}','warning')">Avertir</button>
                <button type="button" class="admin-btn admin-btn-danger" data-user-id="${adminEscape(user.id)}" data-sanction="suspend" onclick="window.adminSanctionUser('${user.id}','suspend')">Suspendre</button>
                <button type="button" class="admin-btn admin-btn-danger" data-user-id="${adminEscape(user.id)}" data-sanction="ban" onclick="window.adminSanctionUser('${user.id}','ban')">Bannir</button>
                <button type="button" class="admin-btn admin-btn-secondary" data-user-id="${adminEscape(user.id)}" data-sanction="lift" onclick="window.adminSanctionUser('${user.id}','lift')">Lever</button>
            </div>
            <h4>Historique</h4>
            <div class="mod-history" id="modUserHistory">${history}</div>`;
    };

    window.openModerationUser = async function(userId) {
        if (!userId) return;
        window.__modSelectedUserId = userId;
        try { sessionStorage.setItem('lyann-mod-user', userId); } catch (_) {}
        window.modActivateUsersPane();
        const panel = document.getElementById('modDetail');
        if (panel) panel.innerHTML = `<p class="mod-meta" data-user-id="${adminEscape(userId)}">Chargement du compte…</p>`;
        const res = await window.fetchWithAdminAuth(`/v1/admin/moderation-center/users/${userId}`);
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success || !data.user) {
            window.showModNotice(data.error || 'Fiche membre indisponible.', true);
            return;
        }
        window.renderModerationUserPanel(data.user);
        const row = document.querySelector(`#modUsersBody tr[data-user-id="${userId}"]`);
        if (row) {
            document.querySelectorAll('#modUsersBody tr').forEach((el) => el.classList.toggle('is-selected', el === row));
            const badge = row.querySelector('[data-restriction]');
            if (badge && data.user.restriction) badge.outerHTML = `<span data-restriction="${adminEscape(data.user.restriction.status)}">${window.modRestrictionBadge(data.user.restriction)}</span>`;
        }
    };

    window.adminSanctionUser = async function(userId, kind) {
        if (window.__modSanctionBusy) return;
        const reason = document.getElementById('modSanctionReason')?.value || '';
        const duration = document.getElementById('modSanctionDuration')?.value || '24h';
        if (!reason.trim()) {
            window.showModNotice('Un motif est obligatoire.', true);
            return;
        }
        const label = { warning: 'enregistrer un avertissement', suspend: 'suspendre ce compte', ban: 'bannir durablement ce compte', lift: 'lever la sanction' }[kind];
        if (!confirm(`Confirmer : ${label} ?`)) return;
        window.__modSanctionBusy = true;
        document.querySelectorAll('#modDetail [data-sanction]').forEach((btn) => { btn.disabled = true; });
        try {
            const res = await window.fetchWithAdminAuth(`/v1/admin/moderation-center/users/${userId}/sanction`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ kind, reason, duration })
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok || !data.success) {
                window.showModNotice(data.error || 'Sanction non appliquée.', true);
                return;
            }
            const partial = data.partial || data.complete === false;
            window.showModNotice(data.note || 'Mesure enregistrée.', partial);
            if (data.user) window.renderModerationUserPanel(data.user);
            window.__modSelectedUserId = userId;
            await window.loadAdminModerationCenter();
            if (window.__modSelectedUserId === userId) {
                if (data.user) window.renderModerationUserPanel(data.user);
                else await window.openModerationUser(userId);
            }
        } catch (_) {
            window.showModNotice('La mesure n’a pas abouti. Réessayez.', true);
        } finally {
            window.__modSanctionBusy = false;
            document.querySelectorAll('#modDetail [data-sanction]').forEach((btn) => { btn.disabled = false; });
        }
    };

    window.loadAdminModerationCenter = async function() {
        const tab = window.__modTab || 'queue';
        const res = await window.fetchWithAdminAuth(`/v1/admin/moderation-center?${window.modQuery()}`);
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) {
            window.showModNotice(data.error || 'Console de modération indisponible.', true);
            const failedBody = tab === 'users'
                ? document.getElementById('modUsersBody')
                : (tab === 'comments' ? document.getElementById('modCommentsBody') : null);
            if (failedBody) failedBody.innerHTML = adminEmpty(5, data.error || 'Chargement impossible.');
            return data;
        }
        window.renderModEngine(data.engine);
        const rows = data.rows || [];
        if (tab === 'queue') {
            const items = [...rows, ...(data.extra || [])];
            const body = document.getElementById('adminModerationQueueBody');
            if (body) {
                body.innerHTML = items.length ? items.map((item) => `<tr>
                    <td>${adminEscape(item.subject || 'post')}</td>
                    <td>${adminEscape(item.author_name || item.author_id || '—')}</td>
                    <td>${adminEscape(item.excerpt || '')}</td>
                    <td>${adminBadge(item.status_label || item.public_moderation_status)}</td>
                    <td>${window.modRowActions(item)}</td>
                </tr>`).join('') : adminEmpty(5, 'File de modération vide.');
            }
        }
        if (tab === 'posts' || tab === 'queue') {
            const body = document.getElementById('contentBokantajTableBody');
            if (body && tab === 'posts') {
                body.innerHTML = rows.length ? rows.map((row) => `<tr>
                    <td style="font-family:var(--admin-font-mono);">${adminEscape(row.id)}</td>
                    <td>${adminEscape(row.author_name || '—')}</td>
                    <td>${adminEscape(row.excerpt || '')}</td>
                    <td>${adminBadge(row.status_label)}</td>
                    <td>${window.modRowActions({ ...row, subject: 'post' })}</td>
                </tr>`).join('') : adminEmpty(5, 'Aucune publication.');
            }
        }
        if (tab === 'comments') {
            const body = document.getElementById('modCommentsBody');
            if (body) {
                body.innerHTML = rows.length ? rows.map((row) => `<tr>
                    <td>${adminEscape(row.excerpt || '')}</td>
                    <td>${adminEscape(row.author_name || '—')}</td>
                    <td>${adminEscape(row.post_id || '—')}</td>
                    <td>${adminBadge(row.status_label)}</td>
                    <td>${window.modRowActions({ ...row, subject: 'comment' })}</td>
                </tr>`).join('') : adminEmpty(5, 'Aucun commentaire.');
            }
        }
        if (tab === 'users') {
            if (!window.__modSelectedUserId) {
                try { window.__modSelectedUserId = sessionStorage.getItem('lyann-mod-user') || ''; } catch (_) {}
            }
            const body = document.getElementById('modUsersBody');
            if (body) {
                body.innerHTML = rows.length ? rows.map((row) => {
                    const selected = window.__modSelectedUserId === row.id;
                    const restriction = row.restriction || { status: 'none', label: 'Normal' };
                    return `<tr data-user-id="${adminEscape(row.id)}" class="${selected ? 'is-selected' : ''}">
                    <td>${adminEscape(row.name)}</td>
                    <td>${adminEscape(row.territory || row.city || '—')}</td>
                    <td><span data-restriction="${adminEscape(restriction.status)}">${window.modRestrictionBadge(restriction)}</span></td>
                    <td>${adminEscape(String((row.sanctions || []).length))}</td>
                    <td><button type="button" class="admin-btn admin-btn-sm admin-btn-secondary" data-user-id="${adminEscape(row.id)}" data-open-user="1" onclick="window.openModerationUser('${row.id}')">Mesures</button></td>
                </tr>`;
                }).join('') : adminEmpty(5, 'Aucun compte.');
            }
            const pager = document.getElementById('modUsersPager');
            if (pager) {
                const page = data.page || 1;
                const total = data.total || 0;
                const pageSize = data.page_size || 40;
                const pages = Math.max(1, Math.ceil(total / pageSize));
                window.__modPage = page;
                pager.hidden = false;
                pager.innerHTML = `<button type="button" class="admin-btn admin-btn-sm admin-btn-secondary" ${page <= 1 ? 'disabled' : ''} onclick="window.modUsersPage(${page - 1})">Précédent</button>
                    <span class="mod-meta">Page ${page} / ${pages} · ${total} compte${total > 1 ? 's' : ''}</span>
                    <button type="button" class="admin-btn admin-btn-sm admin-btn-secondary" ${page >= pages ? 'disabled' : ''} onclick="window.modUsersPage(${page + 1})">Suivant</button>`;
            }
            if (window.__modSelectedUserId) {
                const selectedRow = rows.find((row) => row.id === window.__modSelectedUserId);
                if (selectedRow && !document.querySelector('#modDetail [data-sanction]')) {
                    window.renderModerationUserPanel(selectedRow);
                } else if (selectedRow) {
                    const badge = document.querySelector(`#modUsersBody tr[data-user-id="${selectedRow.id}"] [data-restriction]`);
                    if (badge) badge.outerHTML = `<span data-restriction="${adminEscape(selectedRow.restriction.status)}">${window.modRestrictionBadge(selectedRow.restriction)}</span>`;
                }
            }
        }
        if (tab === 'reports') {
            const body = document.getElementById('adminReportsTableBody');
            const count = document.getElementById('adminReportsCount');
            if (count) count.textContent = String(rows.length);
            if (body) {
                body.innerHTML = rows.length ? rows.map((row) => `<tr>
                    <td style="font-family:var(--admin-font-mono);">${adminEscape(row.id)}</td>
                    <td>${adminEscape(row.reporter_name || '—')}</td>
                    <td>${adminEscape(row.target_name || row.target_type || '—')}</td>
                    <td>${adminEscape(row.reason || '—')}</td>
                    <td>${adminBadge(row.status_label || row.status)}</td>
                    <td>
                        ${row.target_type && row.target_id && row.target_type !== 'user' ? `<button class="admin-btn admin-btn-sm admin-btn-secondary" onclick="window.openModerationDetail('${row.target_type}','${row.target_id}')">Ouvrir</button>` : ''}
                        ${row.status === 'OPEN' || row.status === 'PENDING' ? `<button class="admin-btn admin-btn-sm admin-btn-primary" onclick="window.adminUpdateModReport('${row.id}','${row.source}','${row.source === 'bokantaj' ? 'IN_REVIEW' : 'IN_REVIEW'}')">Examiner</button>` : ''}
                        <button class="admin-btn admin-btn-sm admin-btn-secondary" onclick="window.adminUpdateModReport('${row.id}','${row.source}','RESOLVED')">Résoudre</button>
                        <button class="admin-btn admin-btn-sm admin-btn-secondary" onclick="window.adminUpdateModReport('${row.id}','${row.source}','DISMISSED')">Classer</button>
                    </td>
                </tr>`).join('') : adminEmpty(6, 'Aucun signalement.');
            }
        }
        return data;
    };

    window.modUsersPage = function(page) {
        window.__modPage = Math.max(1, Number(page) || 1);
        window.loadAdminModerationCenter();
    };

    window.adminUpdateModReport = async function(reportId, source, status) {
        const res = await window.fetchWithAdminAuth(`/v1/admin/moderation-center/reports/${reportId}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ source, status })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) {
            window.showModNotice(data.error || 'Signalement non mis à jour.', true);
            return;
        }
        window.showModNotice(`Signalement : ${data.status_label || status}.`, false);
        await window.loadAdminModerationCenter();
    };

    window.adminRunModerationOnce = async function() {
        const res = await window.fetchWithAdminAuth('/v1/admin/ops/moderation/run-once', { method: 'POST' });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) {
            alert(data.error || 'Passe de modération impossible.');
            return;
        }
        window.loadAdminSection('sec-content');
    };

    window.adminApproveKyc = async function(userId) {
        if (!confirm('Valider le KYC de ce membre ?')) return;
        const res = await window.fetchWithAdminAuth(`/v1/admin/ops/users/${userId}/kyc`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ verified: true })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) {
            alert(data.error || 'KYC non mis à jour.');
            return;
        }
        window.loadAdminSection('sec-users');
        window.loadAdminSection('sec-lyanneurs');
    };

    window.adminCloseRequest = async function(requestId) {
        if (!confirm('Retirer cette demande de la plateforme (statut CANCELLED) ?')) return;
        const res = await window.fetchWithAdminAuth(`/v1/admin/ops/requests/${requestId}/close`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' }
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) {
            alert(data.error || 'Demande non retirée.');
            return;
        }
        window.loadAdminSection('sec-requests');
    };

    window.adminViewReportEvidence = async function(reportId) {
        const res = await window.fetchWithAdminAuth(`/v1/admin/ops/reports/${reportId}/evidence`);
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) {
            alert(data.error || 'Preuves indisponibles.');
            return;
        }
        const files = data.files || [];
        if (!files.length) {
            alert('Aucune preuve jointe.');
            return;
        }
        files.forEach((file) => window.open(file.url, '_blank', 'noopener'));
    };

    window.adminUpdateReport = async function(reportId, source, status) {
        const res = await window.fetchWithAdminAuth(`/v1/admin/ops/reports/${reportId}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ source, status })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) {
            alert(data.error || 'Signalement non mis à jour.');
            return;
        }
        window.loadAdminSection('sec-content');
    };

    window.inspectAdminConversation = async function(conversationId, existingReason) {
        const reason = existingReason || prompt('Motif obligatoire de consultation (min. 5 caractères) :');
        if (!reason || reason.trim().length < 5) return;
        const res = await window.fetchWithAdminAuth(`/v1/admin/ops/conversations/${conversationId}/inspect`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ reason: reason.trim() })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) {
            alert(data.error || 'Consultation refusée.');
            return;
        }
        const messages = (data.messages || []).map((msg) => `${adminDate(msg.created_at)} — ${msg.sender_name}: ${msg.content || ''}`).join('\n');
        alert(messages || 'Aucun message dans cette conversation.');
    };

    window.__supportDeskQuery = window.__supportDeskQuery || { offset: 0, status: 'all', q: '' };

    function supportDeskEuro(cents) {
        const value = Number(cents);
        if (!Number.isFinite(value)) return '—';
        return (value / 100).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
    }

    function supportDeskAmount(value) {
        const number = Number(value);
        if (!Number.isFinite(number)) return '—';
        return number.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
    }

    window.loadAdminSupportInbox = async function(options) {
        const list = document.getElementById('supportInboxTableBody');
        if (!list) return;
        const incoming = options || {};
        const query = window.__supportDeskQuery;
        if (incoming.append) query.offset = incoming.offset || 0;
        else {
            query.offset = 0;
            if (incoming.status) query.status = incoming.status;
            if (Object.prototype.hasOwnProperty.call(incoming, 'q')) query.q = incoming.q;
        }
        const params = new URLSearchParams({
            offset: String(query.offset || 0),
            limit: '40',
            status: query.status || 'all',
            q: query.q || ''
        });
        const res = await window.fetchWithAdminAuth('/v1/admin/support/threads?' + params.toString());
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) {
            list.innerHTML = `<p>${adminEscape(data.error || 'Inbox Support LYANN indisponible.')}</p>`;
            return;
        }
        const counts = data.counts || {};
        const countHost = document.getElementById('supportDeskCounts');
        if (countHost) {
            const items = [
                ['open', 'Nouveau', counts.open || 0],
                ['in_progress', 'En cours', counts.in_progress || 0],
                ['waiting', 'En attente', counts.waiting || 0],
                ['resolved', 'Résolu', counts.resolved || 0]
            ];
            countHost.innerHTML = items.map(([status, label, count]) => `<button type="button" data-support-status="${status}" class="${query.status === status ? 'is-active' : ''}"><strong>${count}</strong><span>${label}</span></button>`).join('')
                + `<button type="button" data-support-status="all" class="${query.status === 'all' ? 'is-active' : ''}"><strong>${data.matched || data.total || 0}</strong><span>Tous</span></button>`;
            countHost.querySelectorAll('[data-support-status]').forEach((button) => {
                button.addEventListener('click', () => window.loadAdminSupportInbox({ status: button.getAttribute('data-support-status'), offset: 0 }));
            });
        }
        const unread = document.getElementById('supportDeskUnread');
        if (unread) unread.textContent = `${data.unread || 0} non lu${data.unread > 1 ? 's' : ''}`;
        const canned = document.getElementById('supportCanned');
        if (canned && canned.options.length < 2 && Array.isArray(data.replies)) {
            data.replies.forEach((reply) => {
                const option = document.createElement('option');
                option.value = reply.text;
                option.textContent = reply.label;
                canned.appendChild(option);
            });
        }
        const rows = data.rows || [];
        const markup = rows.map((row) => `<button type="button" class="support-desk-item" data-support-thread="${adminEscape(row.id)}" data-support-name="${adminEscape(row.member_name)}">
            <strong>${adminEscape(row.member_name)}</strong>
            <span>${adminEscape(row.status_label || 'Nouveau')}${row.unread ? ' · ' + row.unread + ' non lu' : ''}</span>
            <em>${adminEscape((row.last_message || '').slice(0, 90))}</em>
        </button>`).join('');
        list.innerHTML = (incoming.append ? list.innerHTML : '') + (markup || (incoming.append ? '' : '<p>Aucun message Support LYANN.</p>'));
        list.querySelectorAll('[data-support-thread]').forEach((button) => {
            button.addEventListener('click', () => window.openAdminSupportThread(button.getAttribute('data-support-thread'), button.getAttribute('data-support-name')));
        });
        const more = document.getElementById('supportDeskMore');
        if (more) {
            more.hidden = data.next_offset == null;
            more.onclick = () => window.loadAdminSupportInbox({ offset: data.next_offset, append: true });
        }
    };

    window.openAdminSupportThread = async function(conversationId, memberName) {
        const meta = document.getElementById('supportThreadMeta');
        const box = document.getElementById('supportThreadMessages');
        const hidden = document.getElementById('supportReplyConversationId');
        const ticketInput = document.getElementById('supportReplyTicketId');
        if (hidden) hidden.value = conversationId;
        if (ticketInput) ticketInput.value = '';
        window.__supportContext = null;
        window.renderSupportContext('thread');
        for (const id of ['supportContext','supportNotes','supportStatusBar']) document.getElementById(id)?.replaceChildren();
        if (meta) meta.textContent = memberName ? memberName : 'Support LYANN';
        if (box) box.textContent = 'Chargement…';
        const res = await window.fetchWithAdminAuth(`/v1/admin/support/threads/${conversationId}`);
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) {
            if (box) box.textContent = data.error || 'Impossible de charger les messages.';
            return;
        }
        if (hidden?.value !== conversationId) return;
        if (ticketInput) ticketInput.value = data.ticket?.id || '';
        const statusBar = document.getElementById('supportStatusBar');
        if (statusBar) {
            const current = data.ticket?.status || 'open';
            statusBar.innerHTML = ['open', 'in_progress', 'waiting', 'resolved'].map((status) => {
                const label = { open: 'Nouveau', in_progress: 'En cours', waiting: 'En attente', resolved: 'Résolu' }[status];
                return `<button type="button" data-support-set="${status}" class="${current === status ? 'is-active' : ''}">${label}</button>`;
            }).join('');
            statusBar.querySelectorAll('[data-support-set]').forEach((button) => {
                button.addEventListener('click', async () => {
                    const ticketId = document.getElementById('supportReplyTicketId')?.value;
                    if (!ticketId) return;
                    await window.fetchWithAdminAuth('/v1/admin/support/status', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ ticket_id: ticketId, status: button.getAttribute('data-support-set') })
                    });
                    await window.openAdminSupportThread(conversationId, memberName);
                    await window.loadAdminSupportInbox({ offset: 0 });
                });
            });
        }
        const notes = document.getElementById('supportNotes');
        if (notes) {
            notes.innerHTML = (data.notes || []).map((note) => `<p><strong>Note interne</strong> · ${adminDate(note.created_at)}<br>${adminEscape(note.body || '')}</p>`).join('');
        }
        if (box) {
            box.innerHTML = (data.messages || []).length
                ? data.messages.map((msg) => `<div class="support-desk-bubble ${msg.from_support ? 'is-support' : ''}">
                    <div>${adminEscape(msg.sender_name)} · ${adminDate(msg.created_at)}</div>
                    <p>${adminEscape(msg.content || '')}</p>
                    ${msg.attachment_url ? `<button type="button" data-support-file="${adminEscape(msg.attachment_url)}">${adminEscape(msg.attachment_name || 'Pièce jointe')}</button>` : ''}
                </div>`).join('')
                : 'Aucun message.';
            box.querySelectorAll('[data-support-file]').forEach((button) => {
                button.addEventListener('click', async () => {
                    const fileRes = await window.fetchWithAdminAuth('/v1/admin/support/attachment?path=' + encodeURIComponent(button.getAttribute('data-support-file')));
                    const fileData = await fileRes.json().catch(() => ({}));
                    if (fileData.url) window.open(fileData.url, '_blank', 'noopener');
                });
            });
            box.scrollTop = box.scrollHeight;
        }
        const ids = (data.messages || []).filter(m => !m.from_support).map(m => m.id);
        if (box && ids.length) window.fetchWithAdminAuth('/v1/admin/support/read', {
            method:'POST', headers:{'Content-Type':'application/json'},
            body:JSON.stringify({conversation_id:conversationId, ids})
        }).then(r => r.json()).then(r => { if (r.updated) window.loadAdminSupportInbox(); }).catch(() => {});
        const contextData = await window.fetchWithAdminAuth(`/v1/admin/support/threads/${conversationId}/context`)
            .then(res => res.json()).catch(() => ({}));
        if (hidden?.value !== conversationId) return;
        window.__supportContext = contextData;
        window.renderSupportContext(document.querySelector('#supportDeskTabs .is-active')?.dataset.supportPane || 'thread');
    };

    window.renderSupportContext = function(pane) {
        const context = document.getElementById('supportContext');
        const messages = document.getElementById('supportThreadMessages');
        const reply = document.getElementById('supportReplyForm');
        if (!context) return;
        document.querySelectorAll('#supportDeskTabs button').forEach((button) => {
            button.classList.toggle('is-active', button.getAttribute('data-support-pane') === pane);
        });
        const showThread = pane === 'thread';
        if (messages) messages.hidden = !showThread;
        if (reply) reply.hidden = !showThread;
        context.hidden = showThread;
        if (showThread) return;
        if (!window.__supportContext) {
            context.textContent = 'Chargement du dossier…';
            return;
        }
        const data = window.__supportContext;
        const member = data.member || {};
        if (pane === 'profile') {
            const name = `${member.first_name || ''} ${member.last_name || ''}`.trim() || 'Membre';
            context.innerHTML = `<p><strong>${adminEscape(name)}</strong><br>${adminEscape(member.city || 'Ville non renseignée')}</p>
                <button type="button" class="admin-btn" id="supportOpenProfile">Fiche membre</button>`;
            document.getElementById('supportOpenProfile')?.addEventListener('click', () => {
                if (!member.id) return;
                window.__adminUsersCache = (window.__adminUsersCache || []).filter((row) => row.id !== member.id).concat([member]);
                window.openAdminUserDetail(member.id);
            });
            return;
        }
        if (pane === 'requests') {
            context.innerHTML = (data.requests || []).map((row) => `<p><strong>${adminEscape(row.title || 'Annonce')}</strong><br>${adminEscape(row.status || '')}</p>`).join('') || '<p>Aucune annonce.</p>';
            return;
        }
        if (!data.success) {
            context.textContent = 'Contexte indisponible. Rouvrez la conversation pour réessayer.';
            return;
        }
        const renderSteps = row => (row.milestones || []).map(step =>
            `<li>${adminEscape(step.title || 'Étape')} · ${supportDeskAmount(step.amount)}<br>${adminEscape(step.description || '')}</li>`).join('');
        const renderArchive = (row,label) => `<details><summary>${adminEscape(label)} · ${supportDeskAmount(row.total_amount)} · ${adminDate(row.created_at)}</summary>
            <p>${adminEscape(row.description || '')}</p><ol>${renderSteps(row)}</ol></details>`;
        const lines = (data.linked_quotes || []).map(q => {
            const versions = (q.quote_versions || []).map(v =>
                `<li>Version ${adminEscape(String(v.version_number))} · ${supportDeskAmount(v.total_amount)} · ${adminDate(v.created_at)}</li>`).join('');
            return `<details open><summary><strong>Devis lié · ${adminEscape(q.quote_number || q.id)}</strong> · ${adminEscape(q.references.join(', '))}</summary>
                <p>${adminEscape(q.status)} · ${supportDeskAmount(q.total_amount)} · ${adminDate(q.created_at)}</p>
                <p>${adminEscape(q.description || '')}</p>
                <p>Référence · ${adminEscape(q.id)}<br>Annonce · ${adminEscape(q.request_id || '—')}<br>Mission · ${adminEscape(q.mission_id || '—')}</p>
                <p>Version actuelle · ${adminEscape(String(q.version ?? '—'))}</p><ol>${renderSteps(q)}</ol>
                ${q.accepted_prestation_amount != null ? `<p>Montant accepté · ${supportDeskAmount(q.accepted_prestation_amount)}</p>` : ''}
                <ul>${versions}</ul>
                ${(q.revisions || []).map(v => renderArchive(v, 'Version archivée ' + v.version)).join('')}
                ${(q.amendments || []).map(a => renderArchive(a, 'Avenant · ' + a.status)).join('')}
                <p>Document signé indisponible dans ce dossier.</p></details>`;
        })
            .concat((data.quotes || []).map((row) => `<p><strong>Devis</strong> · ${adminEscape(row.status || '')}<br>${supportDeskAmount(row.total_amount)}</p>`))
            .concat((data.missions || []).map((row) => `<p><strong>${adminEscape(row.title || 'Mission')}</strong> · ${adminEscape(row.status || '')}<br>${supportDeskAmount(row.total_amount)}</p>`))
            .concat((data.payments || []).map((row) => `<p><strong>Paiement</strong> · ${adminEscape(row.payment_status || '')}<br>Prestation ${supportDeskEuro(row.service_amount_cents)} · Commission ${supportDeskEuro(row.lyann_revenue_cents)} · Versement ${supportDeskEuro(row.provider_net_cents)} · ${adminEscape(row.transfer_status || '')}</p>`))
            .concat((data.disputes || []).map((row) => `<p><strong>Litige</strong> · ${adminEscape(row.status || '')}</p>`));
        context.innerHTML = lines.join('') || '<p>Aucun dossier lié.</p>';
        context.innerHTML += `<div class="support-desk-tools">
            <button type="button" class="admin-btn" data-support-tool="sec-disputes">Litiges</button>
            <button type="button" class="admin-btn" data-support-tool="sec-cancellations">Annulations</button>
            <button type="button" class="admin-btn" data-support-tool="sec-chat">Échanges privés audités</button>
        </div>`;
        context.querySelectorAll('[data-support-tool]').forEach((button) => {
            button.addEventListener('click', () => {
                document.querySelector(`.admin-nav-item[data-section="${button.getAttribute('data-support-tool')}"]`)?.click();
            });
        });
    };

    document.getElementById('supportDeskTabs')?.addEventListener('click', (event) => {
        const button = event.target.closest('[data-support-pane]');
        if (!button) return;
        window.renderSupportContext(button.getAttribute('data-support-pane'));
    });

    document.getElementById('supportCanned')?.addEventListener('change', (event) => {
        const input = document.getElementById('supportReplyInput');
        if (input && event.target.value) input.value = event.target.value;
    });

    document.getElementById('supportDeskSearch')?.addEventListener('input', (event) => {
        clearTimeout(window.__supportSearchTimer);
        window.__supportSearchTimer = setTimeout(() => {
            window.loadAdminSupportInbox({ q: event.target.value.trim(), offset: 0 });
        }, 250);
    });

    document.getElementById('supportReplyForm')?.addEventListener('submit', async (event) => {
        event.preventDefault();
        const conversationId = document.getElementById('supportReplyConversationId')?.value;
        const input = document.getElementById('supportReplyInput');
        const fileInput = document.getElementById('supportAttach');
        const content = (input?.value || '').trim();
        const file = fileInput?.files && fileInput.files[0];
        if (!conversationId || (!content && !file)) return;
        let attachment = null;
        if (file) {
            attachment = await new Promise((resolve) => {
                const reader = new FileReader();
                reader.onload = () => resolve({
                    name: file.name,
                    mime: file.type,
                    data_base64: String(reader.result || '').split(',')[1] || ''
                });
                reader.onerror = () => resolve(null);
                reader.readAsDataURL(file);
            });
            if (!attachment) return;
        }
        const res = await window.fetchWithAdminAuth('/v1/admin/support/reply', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ conversation_id: conversationId, content, attachment })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) {
            alert(data.error || 'Envoi impossible.');
            return;
        }
        if (input) input.value = '';
        if (fileInput) fileInput.value = '';
        await window.openAdminSupportThread(conversationId, document.getElementById('supportThreadMeta')?.textContent || '');
        await window.loadAdminSupportInbox({ offset: 0 });
    });

    document.getElementById('supportNoteForm')?.addEventListener('submit', async (event) => {
        event.preventDefault();
        const ticketId = document.getElementById('supportReplyTicketId')?.value;
        const input = document.getElementById('supportNoteInput');
        const body = (input?.value || '').trim();
        if (!ticketId || !body) return;
        const res = await window.fetchWithAdminAuth('/v1/admin/support/notes', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ticket_id: ticketId, body })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) {
            alert(data.error || 'Note non enregistrée.');
            return;
        }
        if (input) input.value = '';
        const conversationId = document.getElementById('supportReplyConversationId')?.value;
        if (conversationId) await window.openAdminSupportThread(conversationId, document.getElementById('supportThreadMeta')?.textContent || '');
    });

    if (!window.__lyannSupportInboxPoll) {
        window.__lyannSupportInboxPoll = setInterval(() => {
            const section = document.getElementById('sec-support');
            if (!section || section.offsetParent === null) return;
            const active = document.activeElement;
            if (active && (active.id === 'supportReplyInput' || active.id === 'supportNoteInput' || active.id === 'supportDeskSearch')) return;
            window.loadAdminSupportInbox();
        }, 8000);
    }

    function helpdeskNotice(message, isError) {
        const el = document.getElementById('helpdeskNotice');
        if (!el) {
            window.adminShowOutcome(message, isError);
            return;
        }
        el.hidden = !message;
        el.textContent = message || '';
        el.classList.toggle('is-error', !!isError);
    }

    function helpdeskSinceIso(value) {
        const now = Date.now();
        if (value === '24h') return new Date(now - 86400000).toISOString();
        if (value === '7d') return new Date(now - 7 * 86400000).toISOString();
        if (value === '30d') return new Date(now - 30 * 86400000).toISOString();
        return '';
    }

    window.loadAdminHelpdesk = async function() {
        const tbody = document.getElementById('helpdeskTableBody');
        if (!tbody) return;
        const params = new URLSearchParams();
        const q = document.getElementById('helpdeskSearch')?.value || '';
        const status = document.getElementById('helpdeskStatus')?.value || 'all';
        const priority = document.getElementById('helpdeskPriority')?.value || 'all';
        const since = helpdeskSinceIso(document.getElementById('helpdeskSince')?.value);
        if (q) params.set('q', q);
        if (status !== 'all') params.set('status', status);
        if (priority !== 'all') params.set('priority', priority);
        if (since) params.set('since', since);
        const res = await window.fetchWithAdminAuth(`/v1/admin/operations/helpdesk?${params.toString()}`);
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) {
            tbody.innerHTML = adminEmpty(6, data.error || 'Helpdesk indisponible.');
            return;
        }
        const rows = data.tickets || [];
        tbody.innerHTML = rows.length ? rows.map((row) => `<tr data-ticket-id="${adminEscape(row.id)}">
            <td>${adminEscape(row.reference)}</td>
            <td>${adminEscape(row.subject)}</td>
            <td>${adminEscape((row.member_id || '—').toString().slice(0, 8))}</td>
            <td>${adminEscape(row.priority)}</td>
            <td>${adminBadge(row.status)}</td>
            <td>${adminEscape(formatDuration(row.age_ms))}</td>
        </tr>`).join('') : adminEmpty(6, 'Aucun ticket pour ces filtres.');
        tbody.querySelectorAll('tr[data-ticket-id]').forEach((row) => {
            row.addEventListener('click', () => window.openHelpdeskTicket(row.getAttribute('data-ticket-id')));
        });
    };

    window.openHelpdeskTicket = async function(id) {
        const empty = document.getElementById('helpdeskDetailEmpty');
        const body = document.getElementById('helpdeskDetailBody');
        if (empty) empty.hidden = true;
        if (body) {
            body.hidden = false;
            body.textContent = 'Chargement…';
        }
        const res = await window.fetchWithAdminAuth(`/v1/admin/operations/helpdesk/${id}`);
        const data = await res.json().catch(() => ({}));
        if (!res.ok || !data.success) {
            if (body) body.textContent = data.error || 'Ticket indisponible.';
            return;
        }
        const ticket = data.ticket || {};
        const messages = data.messages || [];
        const events = data.events || [];
        if (body) {
            body.innerHTML = `
                <p><strong>${adminEscape(ticket.reference)}</strong> · ${adminEscape(ticket.status)} · priorité ${adminEscape(ticket.priority)}</p>
                <p>${adminEscape(ticket.subject)}</p>
                <p class="maison-muted">Âge ${adminEscape(formatDuration(ticket.age_ms))} · 1re réponse ${adminEscape(formatDuration(ticket.first_response_ms))} · résolution ${adminEscape(formatDuration(ticket.resolution_ms))}</p>
                ${ticket.member_id ? `<button type="button" class="admin-btn admin-btn-secondary" id="helpdeskOpenMember">Fiche membre</button>` : ''}
                <div id="helpdeskThread">${messages.length ? messages.map((msg) => `<div class="${msg.kind === 'internal' ? 'maison-muted' : ''}"><strong>${adminEscape(msg.kind)}</strong> ${adminEscape(msg.body)}</div>`).join('') : '<p>Aucun message.</p>'}</div>
                <textarea class="admin-input" id="helpdeskReply" rows="3" placeholder="Réponse visible par le membre"></textarea>
                <textarea class="admin-input" id="helpdeskNote" rows="2" placeholder="Note interne"></textarea>
                <div class="mod-actions">
                    <button type="button" class="admin-btn admin-btn-primary" id="helpdeskReplyBtn">Répondre</button>
                    <button type="button" class="admin-btn admin-btn-secondary" id="helpdeskNoteBtn">Note interne</button>
                    <button type="button" class="admin-btn admin-btn-secondary" id="helpdeskAssignBtn">M’attribuer</button>
                    <button type="button" class="admin-btn admin-btn-secondary" data-helpdesk-status="in_progress">En cours</button>
                    <button type="button" class="admin-btn admin-btn-secondary" data-helpdesk-status="waiting">En attente</button>
                    <button type="button" class="admin-btn admin-btn-primary" data-helpdesk-status="resolved">Résoudre</button>
                    <button type="button" class="admin-btn admin-btn-secondary" data-helpdesk-status="closed">Fermer</button>
                    <button type="button" class="admin-btn admin-btn-secondary" data-helpdesk-status="open">Rouvrir</button>
                </div>
                <h4>Historique</h4>
                <ul>${events.length ? events.map((ev) => `<li>${adminEscape(ev.action)} · ${adminDate(ev.created_at)}</li>`).join('') : '<li>Aucune action.</li>'}</ul>
            `;
            document.getElementById('helpdeskOpenMember')?.addEventListener('click', () => {
                if (typeof window.openAdminUserDetailModal === 'function') window.openAdminUserDetailModal(ticket.member_id);
                else document.querySelector('.admin-nav-item[data-section="sec-users"]')?.click();
            });
            document.getElementById('helpdeskReplyBtn')?.addEventListener('click', () => window.helpdeskPostMessage(id, 'public'));
            document.getElementById('helpdeskNoteBtn')?.addEventListener('click', () => window.helpdeskPostMessage(id, 'internal'));
            document.getElementById('helpdeskAssignBtn')?.addEventListener('click', async () => {
                const posted = await window.fetchWithAdminAuth(`/v1/admin/operations/helpdesk/${id}/assign`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ assigned_to: window.currentAdminUser && window.currentAdminUser.userId })
                });
                const payload = await posted.json().catch(() => ({}));
                helpdeskNotice(payload.success ? 'Ticket attribué.' : (payload.error || 'Attribution impossible.'), !payload.success);
                if (payload.success) window.openHelpdeskTicket(id);
            });
            body.querySelectorAll('[data-helpdesk-status]').forEach((btn) => {
                btn.addEventListener('click', async () => {
                    const posted = await window.fetchWithAdminAuth(`/v1/admin/operations/helpdesk/${id}/status`, {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ status: btn.getAttribute('data-helpdesk-status') })
                    });
                    const payload = await posted.json().catch(() => ({}));
                    helpdeskNotice(payload.success ? 'Statut mis à jour.' : (payload.error || 'Statut non modifié.'), !payload.success);
                    if (payload.success) {
                        await window.loadAdminHelpdesk();
                        window.openHelpdeskTicket(id);
                    }
                });
            });
        }
    };

    window.helpdeskPostMessage = async function(id, kind) {
        const field = document.getElementById(kind === 'internal' ? 'helpdeskNote' : 'helpdeskReply');
        const body = (field?.value || '').trim();
        if (!body) {
            helpdeskNotice(kind === 'internal' ? 'La note interne est vide.' : 'La réponse est vide.', true);
            return;
        }
        const res = await window.fetchWithAdminAuth(`/v1/admin/operations/helpdesk/${id}/messages`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ kind, body })
        });
        const data = await res.json().catch(() => ({}));
        helpdeskNotice(data.success ? (kind === 'internal' ? 'Note enregistrée.' : 'Réponse envoyée.') : (data.error || 'Message non enregistré.'), !data.success);
        if (data.success) {
            if (field) field.value = '';
            window.openHelpdeskTicket(id);
        }
    };

    window.createHelpdeskTicket = async function() {
        const form = document.getElementById('helpdeskCreateForm');
        if (form) form.hidden = !form.hidden;
        document.getElementById('helpdeskCreateSubject')?.focus();
    };

    document.getElementById('helpdeskCreateCancel')?.addEventListener('click', () => {
        const form = document.getElementById('helpdeskCreateForm');
        if (form) form.hidden = true;
    });
    document.getElementById('helpdeskCreateForm')?.addEventListener('submit', async (event) => {
        event.preventDefault();
        const subject = (document.getElementById('helpdeskCreateSubject')?.value || '').trim();
        const member = (document.getElementById('helpdeskCreateMember')?.value || '').trim();
        const body = (document.getElementById('helpdeskCreateBody')?.value || '').trim();
        const priority = document.getElementById('helpdeskCreatePriority')?.value || 'medium';
        const submit = document.getElementById('helpdeskCreateSubmit');
        if (subject.length < 3) {
            helpdeskNotice('Le sujet doit contenir au moins 3 caractères.', true);
            return;
        }
        if (submit) submit.disabled = true;
        helpdeskNotice('Enregistrement…', false);
        const res = await window.fetchWithAdminAuth('/v1/admin/operations/helpdesk', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ subject, member_id: member, body, priority })
        });
        const data = await res.json().catch(() => ({}));
        if (submit) submit.disabled = false;
        helpdeskNotice(data.success ? 'Ticket créé.' : (data.error || 'Création impossible.'), !data.success);
        if (!data.success || !data.ticket) return;
        const form = document.getElementById('helpdeskCreateForm');
        if (form) form.hidden = true;
        if (document.getElementById('helpdeskCreateSubject')) document.getElementById('helpdeskCreateSubject').value = '';
        if (document.getElementById('helpdeskCreateMember')) document.getElementById('helpdeskCreateMember').value = '';
        if (document.getElementById('helpdeskCreateBody')) document.getElementById('helpdeskCreateBody').value = '';
        await window.loadAdminHelpdesk();
        window.openHelpdeskTicket(data.ticket.id);
    });

    window.loadAdminSection = async function(sectionId) {
        const loaders = {
            'sec-overview': () => loadAdminRealData(),
            'sec-users': async () => {
                const data = await fetchAdminOps('users');
                window.__adminUsersCache = data.rows || [];
                renderAdminUsers(window.__adminUsersCache, 'usersAdminTableBody', 'users');
            },
            'sec-lyanneurs': async () => {
                const data = await fetchAdminOps('lyanneurs');
                renderAdminUsers(data.rows || [], 'lyanneursAdminTableBody', 'lyanneurs');
            },
            'sec-requests': async () => {
                const data = await fetchAdminOps('requests');
                const tbody = document.getElementById('requestsAdminTableBody');
                const rows = data.rows || [];
                tbody.innerHTML = rows.length ? rows.map((row) => `<tr>
                    <td><strong>${adminEscape(row.title || 'Demande')}</strong></td>
                    <td>${adminEscape(row.requester_name)}</td>
                    <td>${adminEscape(row.location || row.requester_city || '—')}</td>
                    <td>${adminEscape(row.category || '—')}</td>
                    <td>${adminBadge(row.status)}</td>
                    <td>${row.status === 'CANCELLED' ? '—' : `<button class="admin-btn admin-btn-sm admin-btn-danger" onclick="window.adminCloseRequest('${row.id}')">Retirer</button>`}</td>
                </tr>`).join('') : adminEmpty(6, 'Aucune demande pour le moment.');
            },
            'sec-services': async () => {
                const data = await fetchAdminOps('services');
                const tbody = document.getElementById('servicesAdminTableBody');
                const rows = data.rows || [];
                tbody.innerHTML = rows.length ? rows.map((row) => `<tr>
                    <td>${adminEscape(row.title)}</td>
                    <td>${adminEscape(row.owner_name)}</td>
                    <td>${adminEscape(row.price_type || '—')}</td>
                    <td>${row.base_price == null ? '—' : adminMoney(row.base_price)}</td>
                    <td>${row.is_active ? adminBadge('ACTIF') : adminBadge('INACTIF')}</td>
                    <td>${adminEscape(row.category || '—')}</td>
                </tr>`).join('') : adminEmpty(6, 'Aucune prestation en base.');
            },
            'sec-missions': async () => {
                const data = await fetchAdminOps('missions');
                const tbody = document.getElementById('missionsAdminTableBody');
                const rows = data.rows || [];
                tbody.innerHTML = rows.length ? rows.map((row) => `<tr>
                    <td style="font-family:var(--admin-font-mono);">${adminEscape(row.id)}</td>
                    <td>${adminEscape(row.requester_name)} → ${adminEscape(row.helper_name)}</td>
                    <td>${adminEscape(row.title || '—')}</td>
                    <td>${row.total_amount == null ? '—' : adminMoney(row.total_amount)}</td>
                    <td>${adminBadge(row.status)}</td>
                    <td>${adminDate(row.created_at)}</td>
                </tr>`).join('') : adminEmpty(6, 'Aucune mission pour le moment.');
            },
            'sec-quotes': async () => {
                const data = await fetchAdminOps('quotes');
                const tbody = document.getElementById('quotesAdminTableBody');
                const rows = data.rows || [];
                tbody.innerHTML = rows.length ? rows.map((row) => `<tr>
                    <td style="font-family:var(--admin-font-mono);">${adminEscape(row.id)}</td>
                    <td>${adminEscape(row.provider_name)}</td>
                    <td>${adminEscape(row.requester_name)}</td>
                    <td>${row.total_amount == null ? '—' : adminMoney(row.total_amount)}</td>
                    <td>—</td>
                    <td>${adminBadge(row.status)}</td>
                </tr>`).join('') : adminEmpty(6, 'Aucun devis pour le moment.');
            },
            'sec-finances': async () => {
                try {
                    const settingsRes = await window.fetchWithAdminAuth('/v1/admin/system/settings');
                    const settingsData = await settingsRes.json().catch(() => ({}));
                    const cap = settingsData && settingsData.settings && settingsData.settings.mission_prestation_cap_eur;
                    const input = document.getElementById('adminMissionCapInput');
                    if (input && cap != null && cap !== '') input.value = String(cap);
                } catch (_) {}
                const data = await fetchAdminOps('payments');
                window.__adminPaymentsCache = data.rows || [];
                const tbody = document.getElementById('paymentsAdminTableBody');
                const rows = data.rows || [];
                tbody.innerHTML = rows.length ? rows.map((row) => `<tr>
                    <td style="font-family:var(--admin-font-mono);">${adminEscape(row.id)}</td>
                    <td>${adminMoney(row.customer_total)}${Number(row.amount_refunded) > 0 ? '<br><span>remboursé ' + adminMoney(row.amount_refunded) + '</span>' : ''}</td>
                    <td>${adminMoney(row.lyann_revenue)}</td>
                    <td>${adminMoney(row.customer_fee)}</td>
                    <td>${adminMoney(row.provider_net)}</td>
                    <td style="font-family:var(--admin-font-mono);font-size:0.78rem;">${adminEscape(row.stripe_payment_intent_id || '—')}</td>
                    <td>${adminBadge(row.payment_status)}</td>
                </tr>`).join('') : adminEmpty(7, 'Aucun paiement encaissé.');
            },
            'sec-invoices': async () => {
                const data = await fetchAdminOps('invoices');
                const tbody = document.getElementById('invoicesAdminTableBody');
                const rows = data.rows || [];
                const business = data.source === 'lyann_business_invoices';
                tbody.innerHTML = rows.length ? rows.map((row) => business ? `<tr>
                    <td style="font-family:var(--admin-font-mono);">${adminEscape(row.number || row.id)}</td>
                    <td>${adminEscape(row.member_name)}</td>
                    <td>${adminEscape(row.kind || '—')}</td>
                    <td>—</td>
                    <td><strong>${adminMoney(row.total_euros)}</strong></td>
                    <td>${adminDate(row.created_at)}</td>
                </tr>` : `<tr>
                    <td style="font-family:var(--admin-font-mono);">${adminEscape(row.id)}</td>
                    <td>${adminEscape(row.requester_name)}</td>
                    <td>${adminEscape(row.invoice_label || 'Paiement encaissé')}</td>
                    <td>${adminMoney(row.customer_fee)}</td>
                    <td><strong>${adminMoney(row.customer_total)}</strong></td>
                    <td>${adminDate(row.created_at)}</td>
                </tr>`).join('') : adminEmpty(6, 'Aucune écriture facture / paiement SUCCEEDED.');
            },
            'sec-payouts': async () => {
                const data = await fetchAdminOps('payouts');
                const tbody = document.getElementById('payoutsAdminTableBody');
                const rows = data.rows || [];
                tbody.innerHTML = rows.length ? rows.map((row) => `<tr>
                    <td style="font-family:var(--admin-font-mono);">${adminEscape(row.stripe_transfer_id || '—')}</td>
                    <td>${adminEscape(row.mission_id || '—')}</td>
                    <td>${adminEscape(row.provider_name)}</td>
                    <td><strong>${adminMoney(row.provider_net)}</strong></td>
                    <td>—</td>
                    <td>${adminDate(row.created_at)}</td>
                    <td>${adminBadge(row.transfer_status)}</td>
                </tr>`).join('') : adminEmpty(7, 'Aucun versement pour le moment.');
            },
            'sec-disputes': async () => {
                const data = await fetchAdminOps('disputes');
                const tbody = document.getElementById('disputesAdminTableBody');
                const rows = data.rows || [];
                const openish = new Set(['OPEN', 'OPENED', 'UNDER_REVIEW', 'AWAITING_PROVIDER', 'UNDER_INVESTIGATION']);
                tbody.innerHTML = rows.length ? rows.map((row) => {
                    const statusCode = String(row.status || '').toUpperCase();
                    const open = openish.has(statusCode);
                    // Répartition partielle : mêmes lignes, mêmes boutons, quelques choix rapides en plus.
                    const settlement = row.settlement || null;
                    const canSettle = !settlement && (open || statusCode === 'RESOLVED_PARTIAL' || statusCode === 'RESOLVED_CLIENT');
                    const settleButtons = canSettle
                        ? [[70, '70/30'], [50, '50/50'], [30, '30/70'], [0, '0/100']].map(([pct, label]) =>
                            `<button class="admin-btn admin-btn-sm admin-btn-secondary" title="Part Lyanneur / part demandeur" onclick="window.adminSettleDispute('${row.id}',${pct})">${label}</button>`).join('')
                            + `<button class="admin-btn admin-btn-sm admin-btn-secondary" title="Pourcentage entier de 0 à 100" onclick="window.adminSettleDispute('${row.id}',null)">Autre %</button>`
                        : '';
                    const settlementStatusLabel = { PLANNED: 'Décidée, à exécuter', REFUND_DONE: 'Remboursement fait, versement à reprendre', DONE: 'Exécutée', REVIEW: 'Vérification manuelle requise' };
                    const settlementEuros = (cents) => adminMoney(Number(cents || 0) / 100);
                    const settlementSummary = settlement
                        ? `<div>Répartition ${adminEscape(settlement.provider_share_pct)}/${100 - Number(settlement.provider_share_pct)} : remboursé ${settlementEuros(settlement.settlement_refund_cents)}, versé ${settlementEuros(settlement.settlement_release_cents)}, conservé ${settlementEuros(settlement.settlement_retained_cents)}<br><span class="maison-muted">${adminEscape(settlementStatusLabel[settlement.settlement_status] || settlement.settlement_status)}</span></div>`
                            + ((settlement.settlement_status === 'PLANNED' || settlement.settlement_status === 'REFUND_DONE')
                                ? `<button class="admin-btn admin-btn-sm admin-btn-primary" onclick="window.adminExecuteSettlement('${row.id}')">${settlement.settlement_status === 'PLANNED' ? 'Exécuter le règlement' : 'Reprendre l’exécution'}</button>`
                                : '')
                        : '';
                    // Une décision enregistrée reste exécutable tant que Stripe n'a pas abouti, même si le litige est encore OPEN.
                    const settlementPending = settlement && (settlement.settlement_status === 'PLANNED' || settlement.settlement_status === 'REFUND_DONE');
                    const actions = settlementPending
                        ? `<div style="display:flex;flex-direction:column;gap:6px;">${settlementSummary}</div>`
                        : open
                        ? `<div style="display:flex;flex-wrap:wrap;gap:6px;">
                            <button class="admin-btn admin-btn-sm admin-btn-secondary" onclick="window.adminDecideDispute('${row.id}','keep_frozen')">Garder gelé</button>
                            <button class="admin-btn admin-btn-sm admin-btn-primary" onclick="window.adminSettleDispute('${row.id}',100)">Verser au Lyanneur</button>
                            <button class="admin-btn admin-btn-sm admin-btn-danger" onclick="window.adminSettleDispute('${row.id}',0)">Rembourser le demandeur</button>
                            ${settleButtons}
                          </div>`
                        : settlement
                            ? `<div style="display:flex;flex-direction:column;gap:6px;">${settlementSummary}</div>`
                            : canSettle
                                ? `<div style="display:flex;flex-direction:column;gap:6px;"><span>${adminEscape(row.resolution_note || row.resolution_type || '—')}</span><div style="display:flex;flex-wrap:wrap;gap:6px;">${settleButtons}</div></div>`
                                : adminEscape(row.resolution_note || row.resolution_type || '—');
                    return `<tr>
                    <td style="font-family:var(--admin-font-mono);">${adminEscape(row.dispute_number || row.id)}</td>
                    <td style="font-family:var(--admin-font-mono);">${adminEscape(row.mission_id || '—')}<br><span class="maison-muted">${adminEscape(row.requester_name)} / ${adminEscape(row.provider_name)}</span></td>
                    <td>${row.frozen_amount != null ? adminMoney(row.frozen_amount) : '—'}</td>
                    <td>${adminEscape(row.reason || row.description || '—')}</td>
                    <td>${adminBadge(row.status)}</td>
                    <td>${actions}</td>
                </tr>`;
                }).join('') : adminEmpty(6, 'Aucun litige ouvert.');
            },
            'sec-cancellations': async () => {
                const res = await window.fetchWithAdminAuth('/v1/admin/ops/cancellations');
                const data = await res.json().catch(() => ({}));
                const tbody = document.getElementById('cancellationsAdminTableBody');
                const rows = data.rows || [];
                const badge = document.getElementById('sidebarCancellationBadge');
                if (badge) badge.textContent = String(data.to_process || 0);
                const euro = (cents) => adminMoney((Number(cents) || 0) / 100);
                tbody.innerHTML = rows.length ? rows.map((row) => {
                    const actions = (row.actions || []).map((action) => {
                        if (action === 'take_charge') return `<button class="admin-btn admin-btn-sm admin-btn-primary" onclick="window.adminHandleCancellation('${row.milestone_id}','take_charge')">Prendre en charge</button>`;
                        if (action === 'note') return `<button class="admin-btn admin-btn-sm admin-btn-secondary" onclick="window.adminHandleCancellation('${row.milestone_id}','note')">Ajouter une note</button>`;
                        if (action === 'reconcile') return `<button class="admin-btn admin-btn-sm admin-btn-secondary" onclick="window.adminRunReconciliation()">Réconcilier</button>`;
                        return '';
                    }).join(' ');
                    const paymentLine = row.payment
                        ? `${adminEscape(row.payment.status)} / ${adminEscape(row.payment.transfer_status || '—')}`
                        : 'Aucun paiement';
                    const history = (row.handling || []).slice(0, 3).map((h) => `${adminDate(h.at)} · ${adminEscape(h.by || 'Admin')}${h.note ? ' : ' + adminEscape(h.note) : ''}`).join('<br>');
                    return `<tr>
                        <td>${adminEscape(row.requester_name)} <span class="maison-muted">(demandeur)</span><br>${adminEscape(row.provider_name)} <span class="maison-muted">(Lyanneur)</span></td>
                        <td>${adminEscape(row.mission_title || row.request_title || '—')}<br><span class="maison-muted" style="font-family:var(--admin-font-mono);">devis ${adminEscape(row.quote_id || '—')}</span></td>
                        <td>${adminEscape(row.milestone_title || 'Jalon')} · ${adminMoney(row.milestone_amount)}<br><span class="maison-muted">${adminEscape(row.milestone_status)} · ${paymentLine}</span></td>
                        <td>${euro(row.funds && row.funds.secured_cents)} · ${euro(row.funds && row.funds.released_cents)} · ${euro(row.funds && row.funds.refunded_cents)}</td>
                        <td>${adminDate(row.requested_at)}<br><span class="maison-muted">par ${adminEscape(row.requested_by_name)}</span><br>${adminEscape(row.reason || 'Motif non renseigné')}</td>
                        <td><strong>${adminEscape(row.status_label)}</strong>${history ? '<br><span class="maison-muted">' + history + '</span>' : ''}</td>
                        <td>${actions || '—'}</td>
                    </tr>`;
                }).join('') : adminEmpty(7, 'Aucune annulation à traiter.');
            },
            'sec-subscriptions': async () => {
                const data = await fetchAdminOps('subscriptions');
                const plansRoot = document.getElementById('subscriptionsPlansGrid');
                const tbody = document.getElementById('subscriptionsAdminTableBody');
                const plans = data.plans || [];
                if (plansRoot) {
                    plansRoot.innerHTML = plans.length ? plans.map((plan) => `
                        <div class="admin-card" style="border-top: 3px solid var(--admin-brand-primary);">
                            <h3>${adminEscape(plan.name)}</h3>
                            <div style="font-size: 1.5rem; font-weight: 800; margin: 10px 0;">${adminMoney(plan.price_monthly || 0)}${Number(plan.price_monthly) > 0 ? ' / mois' : ''}</div>
                            <p style="font-size: 0.8rem; color: var(--admin-text-muted);">${adminEscape(plan.description || '')}</p>
                            <p>${adminBadge(plan.active ? 'ACTIF' : 'INACTIF')}</p>
                        </div>`).join('') : '<p class="maison-muted">Aucun plan en base.</p>';
                }
                const rows = data.rows || [];
                if (tbody) {
                    tbody.innerHTML = rows.length ? rows.map((row) => `<tr>
                        <td>${adminEscape(row.member_name)}</td>
                        <td>${adminEscape(row.provider || '—')}</td>
                        <td>${adminEscape(row.plan || row.product_id || '—')}</td>
                        <td>${adminBadge(row.status)}</td>
                        <td>${adminDate(row.expires_at)}</td>
                        <td>${adminEscape(row.environment || '—')}</td>
                    </tr>`).join('') : adminEmpty(6, 'Aucun abonnement store enregistré.');
                }
            },
            'sec-protection': async () => {
                const data = await fetchAdminOps('protection');
                const tbody = document.getElementById('protectionAdminTableBody');
                const rows = data.rows || [];
                tbody.innerHTML = rows.length ? rows.map((row) => `<tr>
                    <td style="font-family:var(--admin-font-mono);">${adminEscape(row.claim_number || row.id)}</td>
                    <td style="font-family:var(--admin-font-mono);">${adminEscape(row.mission_id || '—')}</td>
                    <td>${adminEscape(row.claimant_name)}</td>
                    <td>${adminEscape(row.description || '—')}</td>
                    <td>${adminBadge(row.status)}</td>
                    <td>
                        <button class="admin-btn admin-btn-sm admin-btn-secondary" onclick="window.adminDecideProtection('${row.id}','IN_REVIEW')">Examiner</button>
                        <button class="admin-btn admin-btn-sm admin-btn-primary" onclick="window.adminDecideProtection('${row.id}','APPROVED')">Approuver</button>
                        <button class="admin-btn admin-btn-sm admin-btn-danger" onclick="window.adminDecideProtection('${row.id}','REJECTED')">Refuser</button>
                    </td>
                </tr>`).join('') : adminEmpty(6, 'Aucun dossier d’assurance pour le moment.');
            },
            'sec-notifications': async () => {
                const data = await fetchAdminOps('notifications');
                const tbody = document.getElementById('notificationsAdminTableBody');
                const rows = data.rows || [];
                if (tbody) {
                    tbody.innerHTML = rows.length ? rows.map((row) => `<tr>
                        <td>${adminDate(row.created_at)}</td>
                        <td>${adminEscape(row.member_name)}</td>
                        <td>${adminEscape(row.type || '—')}</td>
                        <td><strong>${adminEscape(row.title || '')}</strong><br><span class="maison-muted">${adminEscape((row.body || '').slice(0, 140))}</span></td>
                        <td>${adminBadge(row.read ? 'LU' : 'NON LU')}</td>
                    </tr>`).join('') : adminEmpty(5, 'Aucune notification en base.');
                }
            },
            'sec-rbac': async () => {
                const data = await fetchAdminOps('rbac');
                const thead = document.getElementById('rbacAdminTableHead');
                const tbody = document.getElementById('rbacAdminTableBody');
                const roles = data.roles || [];
                if (thead) {
                    thead.innerHTML = `<tr><th>Permission</th>${roles.map((role) => `<th>${adminEscape(role.code || role.name)}</th>`).join('')}</tr>`;
                }
                if (tbody) {
                    const matrix = data.matrix || [];
                    tbody.innerHTML = matrix.length ? matrix.map((row) => `<tr>
                        <td>${adminEscape(row.label)} <span class="maison-muted">(${adminEscape(row.code)})</span></td>
                        ${(row.roles || []).map((cell) => `<td>${cell.granted ? '<i class="ph-bold ph-check" style="color:#A3E635;"></i>' : '<i class="ph-bold ph-x" style="color:#E76F51;"></i>'}</td>`).join('')}
                    </tr>`).join('') : adminEmpty(Math.max(roles.length + 1, 2), 'Matrice RBAC indisponible.');
                }
            },
            'sec-audit-logs': async () => {
                const data = await fetchAdminOps('audit-logs');
                const tbody = document.querySelector('#auditLogsAdminTable tbody');
                const rows = data.rows || [];
                if (tbody) {
                    tbody.innerHTML = rows.length ? rows.map((row) => `<tr>
                        <td>${adminDate(row.created_at)}</td>
                        <td>${adminEscape(row.actor_name || row.actor_id || '—')}</td>
                        <td>${adminEscape(row.action)}</td>
                        <td>${adminEscape(row.module_name || '—')}</td>
                        <td style="font-family:var(--admin-font-mono);">${adminEscape(row.target_type || '')} ${adminEscape(row.target_id || '')}</td>
                        <td>${adminEscape(row.reason || (row.metadata ? JSON.stringify(row.metadata).slice(0, 120) : '—'))}</td>
                    </tr>`).join('') : adminEmpty(6, 'Aucun événement d’audit.');
                }
            },
            'sec-reviews': async () => {
                const data = await fetchAdminOps('reviews');
                const tbody = document.getElementById('reviewsAdminTableBody');
                const rows = data.rows || [];
                tbody.innerHTML = rows.length ? rows.map((row) => `<tr>
                    <td>${adminEscape(row.author_name)}</td>
                    <td>${adminEscape(row.target_name)}</td>
                    <td>${row.rating != null ? `${row.rating}/5` : '—'}</td>
                    <td>${adminEscape(row.comment || '—')}</td>
                    <td>${adminDate(row.created_at)}</td>
                    <td>${adminBadge('PUBLIÉ')}</td>
                </tr>`).join('') : adminEmpty(6, 'Aucun avis pour le moment.');
            },
            'sec-bokantaj': async () => {
                const data = await fetchAdminOps('bokantaj');
                const tbody = document.getElementById('bokantajAdminTableBody');
                const rows = data.rows || [];
                let featured = null;
                try {
                    const response = await window.fetchWithAdminAuth('/v1/admin/bokantaj/map-featured');
                    const body = await response.json();
                    if (response.ok && body.success) featured = new Set((body.rows || []).map((row) => row.post_id));
                } catch (_) { /* no administrative edits if the curated pin service is unavailable */ }
                tbody.innerHTML = rows.length ? rows.map((row) => {
                    const geo = row.place_lat != null && row.place_lng != null && row.place_label;
                    const eligible = row.public_moderation_status === 'approved' && geo;
                    const fixed = featured?.has(row.id) || false;
                    const control = eligible && featured && /^[a-f0-9-]{36}$/i.test(row.id)
                        ? `<button class="admin-btn admin-btn-sm ${fixed ? 'admin-btn-secondary' : 'admin-btn-primary'}"
                            type="button" onclick="window.adminToggleMapFeatured('${row.id}', ${fixed ? 'false' : 'true'})">
                            ${fixed ? '📌 Retirer de la carte permanente' : '📌 Conserver sur la carte'}
                          </button>`
                        : (geo ? '—' : 'Sans localisation');
                    return `<tr>
                    <td style="font-family:var(--admin-font-mono);">${adminEscape(row.id)}</td>
                    <td>${adminEscape(row.author_name)}</td>
                    <td>${adminEscape(row.city || row.territory || '—')}</td>
                    <td>${adminEscape((row.content || '').slice(0, 120))}</td>
                    <td>${adminDate(row.created_at)}</td>
                    <td>${adminBadge(row.account_type === 'seed' ? 'MAISON' : row.type || 'LYANN')}</td>
                    <td>${adminBadge(row.public_moderation_status || row.lifecycle_label || '—')}</td>
                    <td>${fixed ? '<strong>Permanent · équipe LYANN</strong>' : ''} ${control}</td>
                </tr>`;
                }).join('') : adminEmpty(8, 'Aucun Lyann publié.');
            },
                        'sec-content': async () => {
                if (typeof window.loadAdminModerationCenter === 'function') {
                    await window.loadAdminModerationCenter();
                    return;
                }
                const data = await fetchAdminOps('reports');
                const tbody = document.getElementById('adminReportsTableBody');
                const rows = data.rows || [];
                const count = document.getElementById('adminReportsCount');
                if (count) count.textContent = String(rows.length);
                tbody.innerHTML = rows.length ? rows.map((row) => `<tr>
                    <td style="font-family:var(--admin-font-mono);">${adminEscape(row.id)}</td>
                    <td>${adminEscape(row.reporter_name)}</td>
                    <td>${adminEscape(row.target_name)}</td>
                    <td>${adminEscape(row.reason)}</td>
                    <td>${adminEscape(row.details || '—')}</td>
                    <td>${adminDate(row.created_at)}</td>
                    <td>${adminBadge(row.status)}</td>
                    <td>
                        ${row.source === 'user' && row.evidence_count ? `<button class="admin-btn admin-btn-sm admin-btn-secondary" onclick="window.adminViewReportEvidence('${row.id}')">Preuves (${row.evidence_count})</button>` : ''}
                        ${row.source === 'user' && row.status === 'OPEN' ? `<button class="admin-btn admin-btn-sm admin-btn-primary" onclick="window.adminUpdateReport('${row.id}','user','IN_REVIEW')">Prendre en charge</button>` : ''}
                        <button class="admin-btn admin-btn-sm admin-btn-secondary" onclick="window.adminUpdateReport('${row.id}','${row.source}','RESOLVED')">Classer</button>
                    </td>
                </tr>`).join('') : adminEmpty(8, 'Aucun signalement.');
                const bok = await fetchAdminOps('bokantaj');
                const bokBody = document.getElementById('contentBokantajTableBody');
                if (bokBody) {
                    const posts = bok.rows || [];
                    bokBody.innerHTML = posts.length ? posts.map((row) => `<tr>
                        <td style="font-family:var(--admin-font-mono);">${adminEscape(row.id)}</td>
                        <td>${adminEscape(row.author_name)}</td>
                        <td>${adminEscape((row.content || '').slice(0, 140))}</td>
                        <td>${adminBadge(row.lifecycle_label || row.moderation_status)}</td>
                        <td>${row.visible ? '—' : `<button class="admin-btn admin-btn-sm admin-btn-primary" onclick="window.adminDecideModeration('post','${row.id}','approve')">Approuver et rendre visible</button>`}</td>
                    </tr>`).join('') : adminEmpty(5, 'Aucune publication à modérer.');
                }
                const queueBody = document.getElementById('adminModerationQueueBody');
                if (queueBody) {
                    const queueRes = await window.fetchWithAdminAuth('/v1/admin/ops/moderation');
                    const queue = await queueRes.json().catch(() => ({}));
                    const items = [
                        ...(queue.posts || []).map((row) => ({ ...row, subject_type: 'post', content: row.excerpt })),
                        ...(queue.requests || []).map((row) => ({ ...row, subject_type: 'request', content: row.excerpt })),
                        ...(queue.comments || []).map((row) => ({ ...row, subject_type: 'comment', content: row.excerpt })),
                        ...(queue.profiles || []).map((row) => ({ ...row, subject_type: 'profile', content: row.excerpt, author_name: row.name }))
                    ];
                    queueBody.innerHTML = items.length ? items.map((item) => `<tr>
                        <td>${adminEscape(item.subject_type || 'post')}</td>
                        <td>${adminEscape(item.author_name || item.author_id || item.requester_id || '—')}</td>
                        <td>${adminEscape((item.content || item.title || '').slice(0, 120))}</td>
                        <td>${adminBadge(item.lifecycle_label || item.public_moderation_status || item.status)}</td>
                        <td>
                            <button class="admin-btn admin-btn-sm admin-btn-primary" onclick="window.adminDecideModeration('${item.subject_type || 'post'}','${item.id}','approve')">Approuver et rendre visible</button>
                            <button class="admin-btn admin-btn-sm admin-btn-danger" onclick="window.adminDecideModeration('${item.subject_type || 'post'}','${item.id}','reject')">Refuser</button>
                        </td>
                    </tr>`).join('') : adminEmpty(5, 'File de modération vide.');
                }
            },
            'sec-feature-flags': async () => {
                const data = await fetchAdminOps('feature-flags');
                const tbody = document.getElementById('featureFlagsTableBody');
                const rows = data.rows || [];
                if (tbody) {
                    tbody.innerHTML = rows.length ? rows.map((row) => `<tr>
                        <td><strong>${adminEscape(row.name || row.key)}</strong></td>
                        <td style="font-family:var(--admin-font-mono);">${adminEscape(row.key)}</td>
                        <td>${adminEscape(row.target_audience || '—')}</td>
                        <td>${adminBadge(row.enabled ? 'ACTIVÉ' : 'DÉSACTIVÉ')}</td>
                        <td><button class="admin-btn admin-btn-sm admin-btn-secondary" onclick="window.adminToggleFeatureFlag('${row.id}', ${row.enabled ? 'false' : 'true'})">${row.enabled ? 'Désactiver' : 'Activer'}</button></td>
                    </tr>`).join('') : adminEmpty(5, 'Aucun feature flag en base.');
                }
            },
            'sec-taxonomy': async () => {
                if (typeof loadAdminTaxonomyManagement === 'function') loadAdminTaxonomyManagement();
            },
            'sec-support': () => {
                window.loadAdminHelpdesk();
                window.loadAdminSupportInbox({ offset: 0 });
            },
            'sec-chat': async () => {
                const data = await fetchAdminOps('conversations');
                const tbody = document.getElementById('conversationsAdminTableBody');
                const rows = data.rows || [];
                tbody.innerHTML = rows.length ? rows.map((row) => `<tr>
                    <td style="font-family:var(--admin-font-mono);">${adminEscape(row.id)}</td>
                    <td>${adminEscape((row.participants || []).join(' • '))}</td>
                    <td>${adminDate(row.updated_at || row.created_at)}</td>
                    <td><button class="admin-btn admin-btn-sm admin-btn-primary" data-conversation-id="${adminEscape(row.id)}" onclick="window.inspectAdminConversation('${row.id}')">Consulter</button></td>
                </tr>`).join('') : adminEmpty(4, 'Aucune conversation.');
            },
            'sec-team': async () => {
                const data = await fetchAdminOps('team');
                const tbody = document.getElementById('teamAdminTableBody');
                const rows = data.rows || [];
                tbody.innerHTML = rows.length ? rows.map((row) => `<tr>
                    <td><strong>${adminEscape(row.name)}</strong></td>
                    <td style="font-family:var(--admin-font-mono);">${adminEscape(row.email || row.user_id)}</td>
                    <td>${adminBadge(row.role || row.role_name)}</td>
                    <td>${adminBadge(row.status)}</td>
                    <td>${row.status === 'ACTIVE'
                        ? `<button class="admin-btn admin-btn-sm admin-btn-danger" onclick="window.adminUpdateTeam('${row.id}','SUSPENDED')">Suspendre</button>`
                        : `<button class="admin-btn admin-btn-sm admin-btn-primary" onclick="window.adminUpdateTeam('${row.id}','ACTIVE')">Réactiver</button>`}</td>
                </tr>`).join('') : adminEmpty(5, 'Aucun membre admin_members.');
            },
            'sec-health': async () => {
                const data = await fetchAdminOps('health');
                const supabaseEl = document.getElementById('healthSupabaseStatus');
                const stripeEl = document.getElementById('healthStripeStatus');
                const profilesEl = document.getElementById('healthProfilesStatus');
                if (supabaseEl) supabaseEl.textContent = data.supabase_ok ? `OK (${data.supabase_ms} ms)` : (data.error || 'Indisponible');
                if (stripeEl) stripeEl.textContent = data.stripe_configured ? 'Clé Stripe configurée' : 'Clé Stripe absente';
                if (profilesEl) profilesEl.textContent = `${data.profiles || 0} profils`;
            },
            'sec-territories': async () => {
                const data = await fetchAdminOps('territories');
                const counts = data.counts || {};
                document.querySelectorAll('.territory-count').forEach((el) => {
                    const key = el.getAttribute('data-territory');
                    const n = Object.keys(counts).filter((k) => k.includes(key)).reduce((sum, k) => sum + counts[k], 0);
                    el.textContent = `Comptes : ${n}`;
                });
            },
            'sec-agents': () => loadAdminRealData(),
            'sec-mika': () => window.loadMikaControlRoom && window.loadMikaControlRoom()
        };
        const loader = loaders[sectionId];
        if (!loader) return;
        try {
            await loader();
        } catch (e) {
            console.warn('Admin section load failed', sectionId, e);
        }
    };

    document.getElementById('userSearchInput')?.addEventListener('input', () => {
        const query = (document.getElementById('userSearchInput')?.value || '').trim().toLowerCase();
        const rows = window.__adminUsersCache || [];
        const filtered = query
            ? rows.filter((row) => `${row.first_name || ''} ${row.last_name || ''} ${row.email || ''} ${row.city || ''}`.toLowerCase().includes(query))
            : rows;
        renderAdminUsers(filtered, 'usersAdminTableBody', 'users');
    });
    window.openAdminUserDetail = function(userId) {
        const rows = window.__adminUsersCache || [];
        const user = rows.find((row) => row.id === userId);
        if (!user) return;
        const name = `${user.first_name || ''} ${user.last_name || ''}`.trim() || user.email || 'Membre';
        const nameEl = document.getElementById('adminDetailUserName');
        const emailEl = document.getElementById('adminDetailUserEmail');
        const phoneEl = document.getElementById('adminDetailUserPhone');
        if (nameEl) nameEl.textContent = name;
        if (emailEl) emailEl.textContent = user.email || '—';
        if (phoneEl) phoneEl.textContent = user.city || '—';
        document.querySelectorAll('#sec-user-detail .btn-approve-kyc').forEach((btn) => btn.setAttribute('data-user-id', user.id));
        document.querySelectorAll('#sec-user-detail .btn-suspend-user').forEach((btn) => btn.setAttribute('data-user-id', user.id));
        document.querySelector('.admin-nav-item[data-section="sec-user-detail"]')?.click();
        const detail = document.getElementById('sec-user-detail');
        if (detail && !document.querySelector('.admin-nav-item[data-section="sec-user-detail"]')) {
            document.querySelectorAll('.admin-section').forEach((sec) => sec.classList.remove('active'));
            detail.classList.add('active');
        }
    };
    document.getElementById('userStatusFilter')?.addEventListener('change', () => {
        const status = document.getElementById('userStatusFilter')?.value || 'all';
        const rows = window.__adminUsersCache || [];
        const filtered = status === 'all' ? rows : rows.filter((row) => {
            if (status === 'verified') return row.kyc_verified || row.is_verified;
            if (status === 'pending') return !row.kyc_verified;
            if (status === 'suspended') return row.is_verified === false;
            if (status === 'pro') return row.is_pro;
            if (status === 'seed') return row.account_type === 'seed';
            return true;
        });
        renderAdminUsers(filtered, 'usersAdminTableBody', 'users');
    });
    document.getElementById('helpdeskCreateBtn')?.addEventListener('click', () => window.createHelpdeskTicket());
    ['helpdeskSearch', 'helpdeskStatus', 'helpdeskPriority', 'helpdeskSince'].forEach((id) => {
        document.getElementById(id)?.addEventListener('change', () => window.loadAdminHelpdesk());
    });
    document.getElementById('helpdeskSearch')?.addEventListener('input', () => {
        clearTimeout(window.__helpdeskSearchTimer);
        window.__helpdeskSearchTimer = setTimeout(() => window.loadAdminHelpdesk(), 250);
    });
    document.getElementById('btnRunModerationOnce')?.addEventListener('click', () => window.adminRunModerationOnce());
    document.querySelectorAll('.mod-tab').forEach((btn) => {
        btn.addEventListener('click', () => window.switchModTab(btn.getAttribute('data-mod-tab')));
    });
    ['modSearch', 'modStatus', 'modTerritory', 'modSince'].forEach((id) => {
        document.getElementById(id)?.addEventListener('change', () => {
            window.__modPage = 1;
            window.loadAdminModerationCenter();
        });
    });
    document.getElementById('modSearch')?.addEventListener('input', () => {
        clearTimeout(window.__modSearchTimer);
        window.__modSearchTimer = setTimeout(() => {
            window.__modPage = 1;
            window.loadAdminModerationCenter();
        }, 250);
    });
    window.adminDecideDispute = async function(disputeId, action) {
        const note = window.prompt(action === 'keep_frozen'
            ? 'Note interne (optionnel) :'
            : 'Note de médiation (obligatoire pour trancher) :') || '';
        if ((action === 'resolve_client' || action === 'resolve_partial') && !note.trim()) {
            window.adminShowOutcome('Note obligatoire pour cette décision.', true);
            return;
        }
        const res = await window.fetchWithAdminAuth(`/v1/admin/ops/disputes/${disputeId}/decide`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action, note })
        });
        const body = await res.json().catch(() => ({}));
        window.adminShowOutcome(body.message || body.error || (res.ok ? 'Décision enregistrée.' : 'Échec'), !res.ok);
        if (res.ok) window.loadAdminSection('sec-disputes');
    };
    const SETTLEMENT_MESSAGES = {
        EXECUTION_DISABLED: 'Exécution désactivée sur cet environnement. La décision reste enregistrée, aucun mouvement d’argent n’a eu lieu.',
        STRIPE_TEST_ONLY: 'Exécution refusée : seul Stripe en mode Test est autorisé.',
        PRODUCTION_FORBIDDEN: 'Exécution refusée sur la cible de production.',
        SETTLEMENT_IN_PROGRESS: 'Un règlement est déjà en cours d’exécution (autre administrateur ou double clic).',
        CONNECT_NOT_READY: 'Le compte de versement du Lyanneur n’est pas prêt. Aucun remboursement n’a été créé.',
        CONNECT_REQUIRED: 'Le Lyanneur n’a pas de compte de versement. Aucun remboursement n’a été créé.',
        CONNECT_CHECK_FAILED: 'Le compte de versement du Lyanneur n’a pas pu être vérifié. Aucun remboursement n’a été créé.',
        REFUND_UNCERTAIN: 'Réponse Stripe incertaine pour le remboursement. Relancez l’exécution : elle reprend sans doublon.',
        TRANSFER_UNCERTAIN: 'Réponse Stripe incertaine pour le versement. Relancez l’exécution : elle reprend sans doublon.',
        REFUND_REFUSED: 'Stripe a refusé le remboursement. Rien n’a été remboursé.',
        TRANSFER_REFUSED: 'Stripe a refusé le versement. Le remboursement est fait ; relancez l’exécution pour le versement.',
        REVIEW_REQUIRED: 'Vérification manuelle requise avant toute nouvelle opération.',
        REFUND_TO_VERIFY: 'Un remboursement inattendu existe chez Stripe : vérification manuelle requise.',
        TRANSFER_TO_VERIFY: 'Un versement existant doit être vérifié : vérification manuelle requise.',
        NOTE_REQUIRED: 'Une justification est obligatoire.',
        INVALID_PERCENT: 'Le pourcentage doit être un entier de 0 à 100.',
        USE_STANDARD_RELEASE: '100/0 passe par « Verser au Lyanneur ».',
        LIVE_NOT_READY: 'Exécution Live fermée : une condition d’armement manque. Aucun mouvement d’argent.',
        LIVE_BETA_FORBIDDEN: 'Ce paiement n’est pas un paiement de la bêta Live. Aucune opération.',
        LIVE_CEILING_EXCEEDED: 'Le montant dépasse le plafond d’exécution Live. Aucune opération.',
        LIVE_CEILING_MISSING: 'Le plafond d’exécution Live n’est pas défini. Aucune opération.',
        ALREADY_DECIDED: 'Une répartition est déjà enregistrée pour ce litige.',
        DISPUTE_CLOSED: 'Ce litige est clos : aucune répartition possible.',
        PAYMENT_STATE: 'Le paiement n’est plus gelé : aucune répartition possible.',
        TRANSFER_EXISTS: 'Un versement existe déjà pour ce paiement.',
        REFUND_EXISTS: 'Un remboursement existe déjà pour ce paiement.',
        SHARE_TOO_SMALL: 'Cette part est trop petite pour un versement.',
        REFUND_TOO_SMALL: 'Cette part laisse un remboursement trop petit.',
        CHARGE_DISPUTED: 'Le paiement est contesté chez Stripe : aucune opération.',
        CHARGE_MISMATCH: 'Le paiement Stripe ne correspond plus au dossier : aucune opération.',
        CHARGE_LIVEMODE: 'Paiement hors mode Test : aucune opération.',
        CHARGE_REFUND_STATE: 'Les remboursements Stripe ne correspondent pas à la décision : aucune opération.',
        PLAN_MISMATCH: 'Les montants ne correspondent plus à la décision : aucune opération.',
        NO_DECISION: 'Aucune répartition décidée pour ce litige.',
        FORBIDDEN: 'Droits insuffisants pour cette action.'
    };
    window.adminSettleDispute = async function(disputeId, pctArg) {
        let pct = pctArg;
        if (pct === null || pct === undefined) {
            const raw = window.prompt('Part du Lyanneur en % (entier de 0 à 100) :');
            if (raw === null) return;
            if (!/^\d{1,3}$/.test(String(raw).trim())) {
                window.adminShowOutcome(SETTLEMENT_MESSAGES.INVALID_PERCENT, true);
                return;
            }
            pct = Number(String(raw).trim());
        }
        if (!Number.isInteger(pct) || pct < 0 || pct > 100) {
            window.adminShowOutcome(SETTLEMENT_MESSAGES.INVALID_PERCENT, true);
            return;
        }
        const previewRes = await window.fetchWithAdminAuth(`/v1/admin/ops/disputes/${disputeId}/settlement-preview?pct=${pct}`);
        const preview = await previewRes.json().catch(() => ({}));
        if (!previewRes.ok || !preview.plan) {
            window.adminShowOutcome(SETTLEMENT_MESSAGES[preview.code] || preview.error || 'Aperçu impossible.', true);
            return;
        }
        if (preview.eligible === false) {
            window.adminShowOutcome(SETTLEMENT_MESSAGES[preview.eligibility_code] || 'Répartition impossible pour ce litige.', true);
            return;
        }
        const plan = preview.plan;
        const eur = (cents) => (Number(cents || 0) / 100).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
        const summary = [
            `Répartition : ${plan.provider_share_pct} % Lyanneur / ${plan.requester_share_pct} % demandeur`,
            `Remboursé au demandeur : ${eur(plan.refund_cents)}`,
            `Versé au Lyanneur : ${eur(plan.transfer_cents)} (commission LYANN${plan.commission_percent != null ? ' de ' + plan.commission_percent + ' %' : ''} : ${eur(plan.commission_cents)})`,
            `Conservé par LYANN : ${eur(plan.retained_cents)}`,
            `Total payé par le demandeur : ${eur(plan.total_cents)}`,
            '',
            preview.execution && preview.execution.open
                ? 'Les fonds restent gelés jusqu’à l’exécution du règlement.'
                : 'L’exécution Stripe est fermée sur cet environnement : seule la décision sera enregistrée.'
        ].join('\n');
        if (!window.confirm(summary)) return;
        const note = window.prompt('Justification de la décision (obligatoire) :') || '';
        if (!note.trim()) {
            window.adminShowOutcome(SETTLEMENT_MESSAGES.NOTE_REQUIRED, true);
            return;
        }
        const res = await window.fetchWithAdminAuth(`/v1/admin/ops/disputes/${disputeId}/settlement`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ pct, note, confirm: true })
        });
        const body = await res.json().catch(() => ({}));
        window.adminShowOutcome(res.ok
            ? 'Répartition enregistrée. Aucun mouvement d’argent tant que le règlement n’est pas exécuté.'
            : (SETTLEMENT_MESSAGES[body.code] || body.error || 'Échec'), !res.ok);
        if (res.ok) window.loadAdminSection('sec-disputes');
    };
    window.adminExecuteSettlement = async function(disputeId) {
        if (!window.confirm('Exécuter maintenant le règlement ? Le remboursement puis le versement prévus seront créés chez Stripe. Cette action ne se rejoue pas à la main : en cas d’interruption, relancez-la, elle reprend sans doublon.')) return;
        const res = await window.fetchWithAdminAuth(`/v1/admin/ops/disputes/${disputeId}/settlement/execute`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ confirm: true })
        });
        const body = await res.json().catch(() => ({}));
        window.adminShowOutcome(res.ok
            ? (body.idempotent ? 'Règlement déjà exécuté.' : 'Règlement exécuté.')
            : (SETTLEMENT_MESSAGES[body.code] || body.error || 'Échec'), !res.ok);
        window.loadAdminSection('sec-disputes');
    };
    window.adminHandleCancellation = async function(milestoneId, action) {
        const note = action === 'note' ? (window.prompt('Note interne (obligatoire) :') || '') : (window.prompt('Note interne (optionnel) :') || '');
        if (action === 'note' && !note.trim()) {
            window.adminShowOutcome('Note obligatoire.', true);
            return;
        }
        const res = await window.fetchWithAdminAuth(`/v1/admin/ops/cancellations/${milestoneId}/handle`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action, note })
        });
        const body = await res.json().catch(() => ({}));
        window.adminShowOutcome(body.error || (res.ok ? 'Traitement enregistré.' : 'Échec'), !res.ok);
        if (res.ok) window.loadAdminSection('sec-cancellations');
    };
    window.adminRunReconciliation = async function() {
        const res = await window.fetchWithAdminAuth('/v1/admin/ops/finance-reconciliation/run', { method: 'POST' });
        const body = await res.json().catch(() => ({}));
        const applied = (body.rows || []).filter((row) => row.applied).length;
        window.adminShowOutcome(body.error || (res.ok ? `Réconciliation terminée : ${applied} jalon(s) synchronisé(s). Aucun fonds déplacé.` : 'Échec'), !res.ok);
        if (res.ok) window.loadAdminSection('sec-cancellations');
    };
    window.adminDecideProtection = async function(claimId, status) {
        const note = window.prompt('Note de décision (optionnel) :') || '';
        const res = await window.fetchWithAdminAuth(`/v1/admin/ops/protection/${claimId}/decide`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ status, decision_notes: note })
        });
        const body = await res.json().catch(() => ({}));
        window.adminShowOutcome(body.error || (res.ok ? 'Dossier assurance mis à jour.' : 'Échec'), !res.ok);
        if (res.ok) window.loadAdminSection('sec-protection');
    };
    window.adminGrantProBadge = async function(userId) {
        if (!userId) return;
        if (!window.confirm('Activer le badge Pro sur ce profil ? Aucun prélèvement Stripe ne sera créé.')) return;
        const res = await window.fetchWithAdminAuth(`/v1/admin/ops/users/${userId}/grant-pro`, { method: 'POST' });
        const body = await res.json().catch(() => ({}));
        window.adminShowOutcome(body.message || body.error || (res.ok ? 'Badge Pro activé.' : 'Échec'), !res.ok);
        if (res.ok) {
            window.loadAdminSection('sec-users');
            window.loadAdminSection('sec-lyanneurs');
        }
    };
    window.adminSendNotificationTest = async function() {
        const title = document.getElementById('campTitle')?.value?.trim() || '';
        const userId = document.getElementById('campUserId')?.value?.trim() || '';
        const bodyText = document.getElementById('campBody')?.value?.trim() || title;
        const res = await window.fetchWithAdminAuth('/v1/admin/ops/notifications/test', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ title, body: bodyText, user_id: userId })
        });
        const body = await res.json().catch(() => ({}));
        window.adminShowOutcome(body.message || body.error || (res.ok ? 'Notification créée.' : 'Échec'), !res.ok);
        if (res.ok) window.loadAdminSection('sec-notifications');
    };
    document.querySelectorAll('.btn-grant-subscription').forEach((btn) => {
        window.adminMarkWired(btn);
        btn.disabled = false;
        btn.removeAttribute('data-unavailable');
        btn.classList.remove('is-unavailable');
        btn.onclick = () => {
            const userId = btn.getAttribute('data-user-id') || document.querySelector('#sec-user-detail .btn-approve-kyc')?.getAttribute('data-user-id');
            window.adminGrantProBadge(userId);
        };
    });
    document.getElementById('btnAdminQuickNotifications')?.addEventListener('click', () => {
        document.querySelector('.admin-nav-item[data-section="sec-notifications"]')?.click();
    });
    document.getElementById('newCampaignForm')?.addEventListener('submit', (event) => {
        event.preventDefault();
        window.adminSendNotificationTest();
    });
    document.getElementById('userTerritoryFilter')?.addEventListener('change', () => {
        const territory = document.getElementById('userTerritoryFilter')?.value || 'all';
        const rows = window.__adminUsersCache || [];
        const filtered = territory === 'all'
            ? rows
            : rows.filter((row) => String(row.territory || '').toLowerCase().includes(territory));
        renderAdminUsers(filtered, 'usersAdminTableBody', 'users');
    });
    document.getElementById('exportBiReportBtn')?.addEventListener('click', async () => {
        try { await window.loadAdminSection('sec-finances'); } catch (e) {}
        window.exportAdminReportCSV('payments');
    });

    // Chargement initial
    refreshDashboardData();
    renderNotificationsLogTable();
    // Les lectures du back-office ne partent qu'une fois la connexion autorisée : un visiteur non connecté
    // n'émet plus aucun appel admin (il recevait huit 401). setViewState('AUTHORIZED') appelle ce crochet.
    window.adminOnAuthorized = function adminOnAuthorized() {
        if (!window.adminDataLoaded) {
            window.adminDataLoaded = true;
            loadAdminRealData();
        }
        if (!window.adminAuxLoaded) {
            window.adminAuxLoaded = true;
            if (typeof window.loadAdminSection === 'function') {
                const first = adminCanSeeSection('sec-users')
                    ? 'sec-users'
                    : (adminCanSeeSection('sec-disputes') ? 'sec-disputes' : (adminCanSeeSection('sec-finances') ? 'sec-finances' : null));
                if (first) window.loadAdminSection(first);
            }
            if (typeof applyAdminRbacVisibility === 'function') applyAdminRbacVisibility();
            window.loadMikaControlRoom();
            recordAdminAuditLog('ADMIN_SESSION_START', 'Système Admin', 'Session', window.currentAdminUser ? window.currentAdminUser.username : 'Admin', 'Connexion Administrateur Habilité');
            // Journal central : écrit par le serveur (une ligne par fenêtre de 10 minutes), jamais dans audit_logs depuis le navigateur.
            window.fetchWithAdminAuth('/v1/admin/session/start', { method: 'POST' }).catch(() => {});
        }
    };
    if (window.AUTH_STATE === 'AUTHORIZED') window.adminOnAuthorized();

    document.querySelectorAll('button[id], .admin-icon-btn[id], .admin-nav-item, .mod-tab, .admin-modal-close, .command-palette-item, [onclick], [data-section], [data-mod-tab]').forEach((el) => {
        if (!el.hasAttribute('data-unavailable')) window.adminMarkWired(el);
    });
    window.adminSealDeadControls();
    console.log('Back-office LYANN initialisé.');
    } catch (bootErr) {
        console.error('[ADMIN BOOT]', bootErr);
        window.__ADMIN_BOOT_ERROR = String(bootErr && bootErr.message || bootErr);
    }
});

