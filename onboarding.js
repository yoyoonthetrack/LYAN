/**
 * LYANN - Onboarding Logic (Single Account Flow)
 */

function runOnDomReady(fn) {
    if (document.readyState === 'interactive' || document.readyState === 'complete') {
        fn();
    } else {
        document.addEventListener('DOMContentLoaded', fn);
    }
}

runOnDomReady(() => {

    // === ELEMENTS ===
    const onboardingModal = document.getElementById('onboardingModal');
    const closeOnboardingBtn = document.getElementById('closeOnboardingBtn');
    
    // Login Modal Elements
    const loginModal = document.getElementById('loginModal');
    const closeLoginModalBtn = document.getElementById('closeLoginModalBtn');
    const switchToSignupBtn = document.getElementById('switchToSignupBtn');
    const loginForm = document.getElementById('loginForm');

    // Global Login toggle function
    window.openLogin = function() {
        if (loginModal) {
            loginModal.classList.add('active');
            document.body.style.overflow = 'hidden';
        }
    };

    // Attach Login Triggers
    const loginTriggers = document.querySelectorAll('.open-login-trigger, .open-login-modal, #btnWelcomeLogin');
    loginTriggers.forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            window.openLogin();
        });
    });

    if (closeLoginModalBtn) {
        closeLoginModalBtn.addEventListener('click', () => {
            if (loginModal) {
                loginModal.classList.remove('active');
                document.body.style.overflow = '';
            }
        });
    }

    // Registered users database helper
    function getRegisteredUsers() {
        try {
            const raw = localStorage.getItem('lyan_registered_users');
            return raw ? JSON.parse(raw) : [];
        } catch (e) {
            return [];
        }
    }

    function registerUser(userData) {
        const users = getRegisteredUsers();
        const existingIdx = users.findIndex(u => u.email.toLowerCase() === userData.email.toLowerCase());
        if (existingIdx >= 0) {
            users[existingIdx] = { ...users[existingIdx], ...userData };
        } else {
            users.push(userData);
        }
        localStorage.setItem('lyan_registered_users', JSON.stringify(users));
    }

    if (switchToSignupBtn) {
        switchToSignupBtn.addEventListener('click', (e) => {
            e.preventDefault();
            if (loginModal) loginModal.classList.remove('active');
            window.openOnboarding();
        });
    }

    // Note: #loginForm submit handling is authoritatively managed in script.js to avoid duplicate auth calls or page reloads.

    // Canonical Native OAuth Callback URL
    const CANONICAL_NATIVE_CALLBACK = 'app.lyann.dom://google-auth';

    function appleWebCallbackUrl() {
        const host = window.location.hostname;
        if (host === 'lyann.app' || host === 'www.lyann.app') return 'https://lyann.app/auth/callback';
        return window.location.origin + '/auth/callback';
    }

    async function startNativeAppleSignIn() {
        const plugin = window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.LyannAppleSignIn;
        if (!plugin || typeof plugin.authorize !== 'function') {
            showOAuthFailure({ message: 'provider' }, 'Apple');
            return;
        }
        let result;
        try {
            result = await plugin.authorize();
        } catch (err) {
            showOAuthFailure(err, 'Apple');
            return;
        }
        if (!result || result.canceled) {
            showOAuthFailure({ message: 'access_denied' }, 'Apple');
            return;
        }
        if (!result.identityToken || !window.LYANN_API_CLIENT || !window.LYANN_API_CLIENT.supabase) {
            showOAuthFailure({ message: 'provider' }, 'Apple');
            return;
        }
        const { data, error } = await window.LYANN_API_CLIENT.supabase.auth.signInWithIdToken({
            provider: 'apple',
            token: result.identityToken,
            nonce: result.nonce
        });
        if (error) {
            showOAuthFailure(error, 'Apple');
            return;
        }
        const user = data?.user || data?.session?.user;
        const named = await window.LYANN_API_CLIENT.rememberAppleIdentity(user, {
            givenName: result.givenName,
            familyName: result.familyName
        });
        if (!named.hasRealName) {
            try { sessionStorage.setItem('lyann_open_profile_completion', '1'); } catch (_) {}
        }
        if (typeof window.updateHeaderAuthState === 'function') await window.updateHeaderAuthState();
    }

    function explainOAuthFailure(error, providerName) {
        const raw = String(error?.message || error?.error_description || '');
        const msg = raw.toLowerCase();
        if (providerName === 'Apple' && (msg.includes('cancel') || msg.includes('annul') || msg.includes('access_denied'))) {
            return 'La connexion Apple a été annulée.';
        }
        if (msg.includes('provider') || msg.includes('not enabled') || msg.includes('unsupported')) {
            return `La connexion ${providerName} n’est pas disponible pour le moment. Inscris-toi avec ton email et un mot de passe.`;
        }
        if (msg.includes('redirect') || msg.includes('invalid request')) {
            return `La connexion ${providerName} n’a pas pu revenir sur LYANN. Réessaie, ou utilise ton email.`;
        }
        return `La connexion ${providerName} n’a pas abouti. Réessaie, ou inscris-toi avec ton email et un mot de passe.`;
    }

    function showOAuthFailure(error, providerName) {
        const text = explainOAuthFailure(error, providerName);
        if (window.lyannAlert) window.lyannAlert(text);
        else alert(text);
    }

    function explainGoogleFailure(error) {
        return explainOAuthFailure(error, 'Google');
    }

    function showGoogleFailure(error) {
        showOAuthFailure(error, 'Google');
    }

    function ensureAppleSignInButtons() {
        document.querySelectorAll('.btn-google, .btn-google-auth').forEach((googleBtn) => {
            if (googleBtn.dataset.applePaired === 'true') return;
            if (googleBtn.previousElementSibling?.classList?.contains('btn-apple-auth')) {
                googleBtn.dataset.applePaired = 'true';
                return;
            }
            const appleBtn = document.createElement('button');
            appleBtn.type = 'button';
            appleBtn.className = 'btn btn-apple-auth';
            appleBtn.innerHTML = '<i class="ph-fill ph-apple-logo" aria-hidden="true"></i> Continuer avec Apple';
            googleBtn.parentElement?.insertBefore(appleBtn, googleBtn);
            googleBtn.dataset.applePaired = 'true';
        });
    }
    window.ensureAppleSignInButtons = ensureAppleSignInButtons;
    ensureAppleSignInButtons();

    try {
        const search = new URLSearchParams(window.location.search);
        const hash = new URLSearchParams((window.location.hash || '').replace(/^#/, ''));
        const desc = search.get('error_description') || hash.get('error_description');
        const code = search.get('error') || hash.get('error');
        const haystack = `${desc || ''} ${code || ''} ${window.location.href}`.toLowerCase();
        if ((desc || code) && (haystack.includes('oauth') || haystack.includes('google') || haystack.includes('apple') || haystack.includes('provider'))) {
            const providerName = haystack.includes('apple') && !haystack.includes('google') ? 'Apple' : 'Google';
            showOAuthFailure({ message: desc || code }, providerName);
        }
    } catch (_) { /* A missing callback must not block the page. */ }

    // Google OAuth Handler (Delegated Event Listener for static & dynamic buttons)
    if (!window.__googleAuthDelegatorBound__) {
        window.__googleAuthDelegatorBound__ = true;
        document.addEventListener('click', async (e) => {
            const btn = e.target.closest('.btn-apple-auth, .btn-google-auth, #btnGoogleLogin, #btnGoogleSignup, #googleAuthBtn, .btn-google, #btnWelcomeGoogle');
            if (btn) {
                e.preventDefault();
                const provider = btn.classList.contains('btn-apple-auth') ? 'apple' : 'google';
                const providerName = provider === 'apple' ? 'Apple' : 'Google';
                if (window.LYANN_API_CLIENT && window.LYANN_API_CLIENT.supabase) {
                    try {
                        const isNative = (typeof window.isNativePlatform === 'function' && window.isNativePlatform()) || (window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
                        if (provider === 'apple' && isNative) {
                            await startNativeAppleSignIn();
                            return;
                        }
                        // Google web : l'origine exacte, sans barre finale. GoTrue n'accepte
                        // https://hôte/ que si cette forme, ou /** , figure dans la liste.
                        // Sinon il remplace le retour par la Site URL.
                        const redirectUrl = provider === 'apple'
                            ? appleWebCallbackUrl()
                            : (isNative ? CANONICAL_NATIVE_CALLBACK : window.location.origin);
                        const options = {
                            redirectTo: redirectUrl,
                            skipBrowserRedirect: provider === 'apple' ? false : isNative
                        };
                        if (provider === 'google') options.queryParams = { prompt: 'select_account' };
                        const { data, error } = await window.LYANN_API_CLIENT.supabase.auth.signInWithOAuth({
                            provider,
                            options
                        });
                        if (error) {
                            showOAuthFailure(error, providerName);
                        } else if (isNative && data?.url) {
                            let providerPage = null;
                            try {
                                providerPage = await fetch(data.url, { method: 'GET', redirect: 'manual' });
                            } catch (_) { providerPage = null; }
                            if (providerPage && providerPage.status >= 400) {
                                const detail = await providerPage.text().catch(() => '');
                                showOAuthFailure({ message: detail || 'provider' }, providerName);
                                return;
                            }
                            const opened = window.open(data.url, '_blank');
                            if (!opened) window.location.assign(data.url);
                        } else if (isNative) {
                            showOAuthFailure({ message: 'redirect' }, providerName);
                        }
                    } catch (err) {
                        showOAuthFailure(err, providerName);
                    }
                } else {
                    showOAuthFailure({ message: 'provider' }, providerName);
                }
            }
        });
    }

    // Native Capacitor App Deep Link Listener for Google OAuth Return
    if (!window.__nativeOAuthListenerBound__ && window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.App) {
        window.__nativeOAuthListenerBound__ = true;
        try {
            window.Capacitor.Plugins.App.addListener('appUrlOpen', async (data) => {
                if (data && data.url && String(data.url).indexOf('session-probe') !== -1) return;
                console.log('[NATIVE_OAUTH] appUrlOpen received URL:', data?.url);
                if (data && data.url && window.LYANN_PAYOUT_ACCOUNT && typeof window.LYANN_PAYOUT_ACCOUNT.handleExternalReturn === 'function') {
                    const returned = await window.LYANN_PAYOUT_ACCOUNT.handleExternalReturn(data.url);
                    if (returned && (returned.ok || returned.code === 'PRODUCTION_URL_IGNORED')) return;
                }
                if (data && data.url && (data.url.includes('google-auth') || data.url.includes('confirm-signup') || data.url.startsWith('app.lyann.dom'))) {
                    try {
                        const normalizedUrl = data.url.replace(/^app\.lyann\.dom:\/\//i, 'https://app.lyann.dom/');
                        const urlObj = new URL(normalizedUrl);
                        const code = urlObj.searchParams.get('code');
                        const tokenHash = urlObj.searchParams.get('token_hash');
                        const linkError = urlObj.searchParams.get('error_description') || urlObj.searchParams.get('error')
                            || new URLSearchParams((urlObj.hash || '').replace(/^#/, '')).get('error_description');
                        // A recovery link signs the member in to let them choose a password: keep the welcome page open
                        // until the password form is done (mobile-auth-gate).
                        if (/reset_password|type=recovery/i.test(data.url)) window.__lyannRecoveryPending = true;
                        
                        if (code && window.LYANN_API_CLIENT && window.LYANN_API_CLIENT.supabase) {
                            console.log('[NATIVE_OAUTH] Exchanging PKCE code for session...');
                            const { data: sessionData, error: sessionErr } = await window.LYANN_API_CLIENT.supabase.auth.exchangeCodeForSession(code);
                            if (sessionErr) {
                                console.error('[NATIVE_OAUTH] exchangeCodeForSession error:', sessionErr);
                                showGoogleFailure(sessionErr);
                            } else {
                                console.log('[NATIVE_OAUTH] Session established via PKCE code exchange!', sessionData?.session?.user?.id);
                            }
                        } else if (linkError && /google-auth/i.test(data.url)) {
                            // Google refused or was cancelled: say so. The e-mail confirmation offer below is for e-mail links only.
                            showGoogleFailure({ message: linkError });
                        } else if (linkError) {
                            window.__lyannRecoveryPending = false;
                            if (typeof window.lyannOfferConfirmationResend === 'function') window.lyannOfferConfirmationResend('expired');
                        } else if (tokenHash && window.LYANN_API_CLIENT && window.LYANN_API_CLIENT.supabase) {
                            // E-mail confirmation or recovery link opened in the app (universal link or custom scheme).
                            const allowed = ['signup', 'email', 'recovery', 'magiclink', 'invite', 'email_change'];
                            const requested = urlObj.searchParams.get('type') || 'email';
                            const { error: otpError } = await window.LYANN_API_CLIENT.supabase.auth.verifyOtp({
                                token_hash: tokenHash,
                                type: allowed.includes(requested) ? requested : 'email'
                            });
                            if (otpError) {
                                window.__lyannRecoveryPending = false;
                                console.error('[NATIVE_OAUTH] verifyOtp error:', otpError);
                                if (typeof window.lyannOfferConfirmationResend === 'function') window.lyannOfferConfirmationResend('expired');
                            }
                        } else if (urlObj.hash && window.LYANN_API_CLIENT && window.LYANN_API_CLIENT.supabase) {
                            const hashParams = new URLSearchParams(urlObj.hash.substring(1));
                            const accessToken = hashParams.get('access_token');
                            const refreshToken = hashParams.get('refresh_token');
                            if (accessToken && refreshToken) {
                                console.log('[NATIVE_OAUTH] Setting Supabase session from hash tokens...');
                                await window.LYANN_API_CLIENT.supabase.auth.setSession({
                                    access_token: accessToken,
                                    refresh_token: refreshToken
                                });
                            }
                        }

                        if (/reset_password|type=recovery/i.test(data.url) && typeof window.openLyannPasswordRecovery === 'function') {
                            window.openLyannPasswordRecovery();
                        }
                        if (typeof window.updateHeaderAuthState === 'function') {
                            await window.updateHeaderAuthState();
                        } else if (typeof window.checkAuthState === 'function') {
                            await window.checkAuthState();
                        }
                    } catch (err) {
                        console.error('[NATIVE_OAUTH] Error processing callback URL:', err);
                    }
                }
            });
            console.log('[NATIVE_OAUTH] Capacitor appUrlOpen listener successfully attached.');
        } catch (err) {
            console.warn('[NATIVE_OAUTH] Failed to attach Capacitor appUrlOpen listener:', err);
        }
    }

    // Expired or already used confirmation link, or "resend" requested from a deep link: ask for the address and resend.
    window.lyannOfferConfirmationResend = async function (reason) {
        const intro = reason === 'expired'
            ? 'Ce lien n’est plus valide : il a expiré ou a déjà été utilisé. Indique ton adresse email pour recevoir un nouveau lien de confirmation (si ton compte est déjà confirmé, connecte-toi simplement) :'
            : 'Indique ton adresse email pour recevoir un nouveau lien de confirmation :';
        const email = window.lyannPrompt ? await window.lyannPrompt(intro) : null;
        if (!email) return;
        const res = await window.LYANN_API_CLIENT.resendSignupConfirmation(email);
        if (res.error) {
            if (window.lyannAlert) window.lyannAlert(res.error.message);
            return;
        }
        if (window.lyannAlert) window.lyannAlert('Si cette adresse attend une confirmation, un nouveau lien vient d’être envoyé.');
    };

    const LYANN_CGU_VERSION = '1.0';

    function cguAlreadyAccepted(profile) {
        return !!(profile && profile.cgu_version === LYANN_CGU_VERSION && profile.cgu_accepted_at);
    }
    window.lyannCguAlreadyAccepted = cguAlreadyAccepted;

    function ensureCguGate() {
        if (document.getElementById('lyannCguGate')) return;
        const gate = document.createElement('div');
        gate.id = 'lyannCguGate';
        gate.hidden = true;
        gate.innerHTML = `
            <div class="lyann-cgu-gate-card" role="dialog" aria-modal="true" aria-labelledby="lyannCguTitle">
                <h2 id="lyannCguTitle">Conditions générales</h2>
                <div id="lyannCguChoice">
                    <p>Avant d'utiliser LYANN, lis et accepte les conditions en vigueur (version ${LYANN_CGU_VERSION}).</p>
                    <button type="button" class="btn btn-outline" id="lyannCguRead">Lire les CGU</button>
                </div>
                <div id="lyannCguReader" hidden>
                    <button type="button" class="btn btn-outline" id="lyannCguReaderBack">Fermer la lecture</button>
                    <div id="lyannCguReaderBody" class="lyann-cgu-reader-body"></div>
                </div>
                <div class="lyann-cgu-gate-actions">
                    <button type="button" class="btn btn-primary" id="lyannCguAccept">J'accepte</button>
                    <button type="button" class="btn" id="lyannCguDecline">Revenir en arrière</button>
                </div>
            </div>`;
        document.body.appendChild(gate);
        document.getElementById('lyannCguRead').addEventListener('click', openCguReader);
        document.getElementById('lyannCguReaderBack').addEventListener('click', closeCguReader);
    }

    function closeCguReader() {
        const choice = document.getElementById('lyannCguChoice');
        const reader = document.getElementById('lyannCguReader');
        if (choice) choice.hidden = false;
        if (reader) reader.hidden = true;
    }

    async function openCguReader() {
        const choice = document.getElementById('lyannCguChoice');
        const reader = document.getElementById('lyannCguReader');
        const body = document.getElementById('lyannCguReaderBody');
        if (!reader || !body) return;
        if (choice) choice.hidden = true;
        reader.hidden = false;
        if (body.dataset.loaded === '1') return;
        body.textContent = 'Chargement des CGU…';
        try {
            const res = await fetch('legal.html');
            if (!res.ok) throw new Error('cgu');
            const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
            const source = doc.querySelector('#cgu .legal-drawer-body');
            if (!source) throw new Error('cgu');
            const copy = document.importNode(source, true);
            copy.querySelectorAll('a[href]').forEach((link) => {
                const href = link.getAttribute('href') || '';
                if (href.startsWith('mailto:') || href.startsWith('tel:')) return;
                link.removeAttribute('href');
                link.removeAttribute('target');
            });
            body.replaceChildren(copy);
            body.dataset.loaded = '1';
        } catch (_) {
            body.textContent = 'Les CGU n’ont pas pu s’afficher. Tu peux quand même accepter ou revenir en arrière.';
        }
    }
    ensureCguGate();

    function ensureAdultSignupBox() {
        const step = document.getElementById('obStep3');
        if (!step || document.getElementById('obAdultDeclared')) return;
        const label = document.createElement('label');
        label.className = 'lyann-adult-signup';
        label.innerHTML = '<input type="checkbox" id="obAdultDeclared"> <span>Je confirme avoir 18 ans ou plus.</span>';
        step.appendChild(label);
    }
    ensureAdultSignupBox();

    window.lyannDeclaredStatusLabel = function (status) {
        if (status === 'individual') return 'Particulier';
        if (status === 'professional') return 'Professionnel déclaré';
        return '';
    };

    function ensureAdultGate() {
        if (document.getElementById('lyannAdultGate')) return;
        const gate = document.createElement('div');
        gate.id = 'lyannAdultGate';
        gate.hidden = true;
        gate.innerHTML = `
            <div class="lyann-cgu-gate-card" role="dialog" aria-modal="true" aria-labelledby="lyannAdultTitle">
                <h2 id="lyannAdultTitle">Tu es connecté</h2>
                <p>Ta connexion a réussi. Avant d’ouvrir LYANN, confirme que tu as 18 ans ou plus. Cette étape est demandée une seule fois.</p>
                <label class="lyann-adult-signup" for="lyannAdultCheck">
                    <input type="checkbox" id="lyannAdultCheck">
                    <span>Je confirme avoir 18 ans ou plus.</span>
                </label>
                <div class="lyann-cgu-gate-actions">
                    <button type="button" class="btn btn-primary" id="lyannAdultConfirm">Continuer</button>
                    <button type="button" class="btn" id="lyannAdultDecline">Me déconnecter</button>
                </div>
            </div>`;
        document.body.appendChild(gate);
    }

    let adultPrompt = null;
    window.lyannEnsureAdultDeclaration = function (profile) {
        if (profile && profile.adult_declared_at) {
            const open = document.getElementById('lyannAdultGate');
            if (open) open.hidden = true;
            document.body.classList.remove('lyann-cgu-blocking');
            return Promise.resolve(true);
        }
        if (adultPrompt) return adultPrompt;
        ensureAdultGate();
        const gate = document.getElementById('lyannAdultGate');
        const box = document.getElementById('lyannAdultCheck');
        if (box) box.checked = false;
        gate.hidden = false;
        document.body.classList.add('lyann-cgu-blocking');
        adultPrompt = new Promise((resolve) => {
            const confirmBtn = document.getElementById('lyannAdultConfirm');
            const declineBtn = document.getElementById('lyannAdultDecline');
            const finish = (ok) => {
                confirmBtn.removeEventListener('click', onConfirm);
                declineBtn.removeEventListener('click', onDecline);
                adultPrompt = null;
                resolve(ok);
            };
            async function onConfirm() {
                if (!box || !box.checked) {
                    const text = 'Coche la confirmation pour continuer.';
                    if (window.lyannAlert) window.lyannAlert(text);
                    else alert(text);
                    return;
                }
                confirmBtn.disabled = true;
                try {
                    const client = window.LYANN_API_CLIENT && window.LYANN_API_CLIENT.supabase;
                    const { error } = await client.rpc('lyann_declare_adult');
                    if (error) throw error;
                    if (profile) profile.adult_declared_at = new Date().toISOString();
                    gate.hidden = true;
                    document.body.classList.remove('lyann-cgu-blocking');
                    finish(true);
                } catch (err) {
                    confirmBtn.disabled = false;
                    const text = 'La confirmation n’a pas pu être enregistrée. Réessaie.';
                    if (window.lyannAlert) window.lyannAlert(text);
                    else alert(text);
                }
            }
            async function onDecline() {
                gate.hidden = true;
                document.body.classList.remove('lyann-cgu-blocking');
                try {
                    if (window.LYANN_API_CLIENT && typeof window.LYANN_API_CLIENT.logout === 'function') {
                        await window.LYANN_API_CLIENT.logout();
                    }
                } catch (_) {}
                finish(false);
            }
            confirmBtn.addEventListener('click', onConfirm);
            declineBtn.addEventListener('click', onDecline);
        });
        return adultPrompt;
    };

    function ensureLegalStatusGate() {
        if (document.getElementById('lyannLegalStatusGate')) return;
        const gate = document.createElement('div');
        gate.id = 'lyannLegalStatusGate';
        gate.hidden = true;
        gate.innerHTML = `
            <div class="lyann-cgu-gate-card" role="dialog" aria-modal="true" aria-labelledby="lyannLegalTitle">
                <h2 id="lyannLegalTitle">Ton statut</h2>
                <p>Avant de proposer une prestation, indique si tu interviens en particulier ou en professionnel. Ce choix est indépendant des formules Plus et Pro. Il ne constitue pas une vérification.</p>
                <div class="lyann-cgu-gate-actions">
                    <button type="button" class="btn btn-primary" id="lyannLegalIndividual">Particulier</button>
                    <button type="button" class="btn btn-outline" id="lyannLegalProfessional">Professionnel</button>
                    <button type="button" class="btn" id="lyannLegalLater">Plus tard</button>
                </div>
            </div>`;
        document.body.appendChild(gate);
    }

    let legalPrompt = null;
    const declaredLegalStatus = new Map();
    const isLegalStatus = (value) => value === 'individual' || value === 'professional';
    function legalStatusUserId() {
        return (window.LYANN_AUTH_STATE && window.LYANN_AUTH_STATE.getSnapshot && window.LYANN_AUTH_STATE.getSnapshot()?.userId)
            || window.CURRENT_USER_ID
            || (window.LYANN_CURRENT_USER_PROFILE && window.LYANN_CURRENT_USER_PROFILE.id)
            || null;
    }
    function rememberLegalStatus(userId, status) {
        if (userId) declaredLegalStatus.set(String(userId), status);
        [window.LYANN_CURRENT_USER_PROFILE, window.LYANN_CURRENT_USER].forEach((target) => {
            if (target && (!userId || !target.id || String(target.id) === String(userId))) target.legal_status = status;
        });
    }
    // The prompt only appears when the server confirms that no status was declared yet.
    async function knownLegalStatus(profile) {
        const userId = legalStatusUserId();
        const candidates = [
            profile && profile.legal_status,
            userId ? declaredLegalStatus.get(String(userId)) : null,
            window.LYANN_CURRENT_USER_PROFILE && window.LYANN_CURRENT_USER_PROFILE.legal_status
        ];
        const local = candidates.find(isLegalStatus);
        if (local) return local;
        const client = window.LYANN_API_CLIENT;
        if (!userId || !client || typeof client.getUserProfile !== 'function') return null;
        try {
            const fresh = await client.getUserProfile(userId, { withLegalStatus: true });
            if (fresh && isLegalStatus(fresh.legal_status)) {
                rememberLegalStatus(userId, fresh.legal_status);
                return fresh.legal_status;
            }
        } catch (_) {}
        return null;
    }
    window.lyannEnsureLegalStatus = async function (profile) {
        const current = await knownLegalStatus(profile);
        if (current) return current;
        if (legalPrompt) return legalPrompt;
        ensureLegalStatusGate();
        const gate = document.getElementById('lyannLegalStatusGate');
        const individual = document.getElementById('lyannLegalIndividual');
        const professional = document.getElementById('lyannLegalProfessional');
        individual.disabled = false;
        professional.disabled = false;
        gate.hidden = false;
        legalPrompt = new Promise((resolve) => {
            const later = document.getElementById('lyannLegalLater');
            const finish = (value) => {
                individual.removeEventListener('click', onIndividual);
                professional.removeEventListener('click', onProfessional);
                later.removeEventListener('click', onLater);
                individual.disabled = false;
                professional.disabled = false;
                gate.hidden = true;
                legalPrompt = null;
                resolve(value);
            };
            async function choose(status) {
                individual.disabled = true;
                professional.disabled = true;
                try {
                    const client = window.LYANN_API_CLIENT && window.LYANN_API_CLIENT.supabase;
                    if (!client) throw new Error('Supabase indisponible');
                    const { error } = await client.rpc('lyann_declare_legal_status', { p_status: status });
                    if (error) throw error;
                    if (profile) profile.legal_status = status;
                    rememberLegalStatus(legalStatusUserId(), status);
                    finish(status);
                } catch (err) {
                    individual.disabled = false;
                    professional.disabled = false;
                    const text = 'Le statut n’a pas pu être enregistré. Réessaie.';
                    if (window.lyannAlert) window.lyannAlert(text);
                    else alert(text);
                }
            }
            function onIndividual() { choose('individual'); }
            function onProfessional() { choose('professional'); }
            function onLater() { finish(null); }
            individual.addEventListener('click', onIndividual);
            professional.addEventListener('click', onProfessional);
            later.addEventListener('click', onLater);
        });
        return legalPrompt;
    };

    window.lyannSaveLegalStatusFromAccount = async function () {
        const picked = document.querySelector('input[name="lyannLegalStatus"]:checked');
        if (!picked) {
            if (window.lyannAlert) window.lyannAlert('Choisis Particulier ou Professionnel.');
            return;
        }
        try {
            const client = window.LYANN_API_CLIENT && window.LYANN_API_CLIENT.supabase;
            const { error } = await client.rpc('lyann_declare_legal_status', { p_status: picked.value });
            if (error) throw error;
            rememberLegalStatus(legalStatusUserId(), picked.value);
            const note = document.getElementById('lyannLegalStatusNote');
            if (note) {
                note.textContent = picked.value === 'professional'
                    ? (window.LYANN_PRO_SPACE_AVAILABLE === true
                        ? 'Professionnel déclaré. Renseigne tes informations légales dans Mon activité professionnelle, sans abonnement. Ce n’est pas une vérification.'
                        : 'Professionnel déclaré. Ce n’est pas une vérification.')
                    : 'Particulier déclaré. Ce choix est indépendant des formules Plus et Pro.';
            }
            if (window.lyannToast) window.lyannToast('Statut enregistré.', 'success');
        } catch (err) {
            if (window.lyannAlert) window.lyannAlert('Le statut n’a pas pu être enregistré. Réessaie.');
        }
    };

    let cguPrompt = null;
    window.lyannEnsureCguAcceptance = function (profile) {
        if (cguAlreadyAccepted(profile)) {
            const open = document.getElementById('lyannCguGate');
            if (open) open.hidden = true;
            document.body.classList.remove('lyann-cgu-blocking');
            return Promise.resolve(true);
        }
        if (cguPrompt) return cguPrompt;
        ensureCguGate();
        const gate = document.getElementById('lyannCguGate');
        closeCguReader();
        gate.hidden = false;
        document.body.classList.add('lyann-cgu-blocking');
        cguPrompt = new Promise((resolve) => {
            const acceptBtn = document.getElementById('lyannCguAccept');
            const declineBtn = document.getElementById('lyannCguDecline');
            const finish = (accepted) => {
                acceptBtn.removeEventListener('click', onAccept);
                declineBtn.removeEventListener('click', onDecline);
                cguPrompt = null;
                resolve(accepted);
            };
            async function onAccept() {
                acceptBtn.disabled = true;
                try {
                    const client = window.LYANN_API_CLIENT && window.LYANN_API_CLIENT.supabase;
                    const { error } = await client.rpc('lyann_accept_current_cgu');
                    if (error) throw error;
                    if (profile) {
                        profile.cgu_version = LYANN_CGU_VERSION;
                        profile.cgu_accepted_at = new Date().toISOString();
                    }
                    gate.hidden = true;
                    document.body.classList.remove('lyann-cgu-blocking');
                    finish(true);
                } catch (err) {
                    acceptBtn.disabled = false;
                    const text = 'L\'acceptation n\'a pas pu être enregistrée. Réessaie.';
                    if (window.lyannAlert) window.lyannAlert(text);
                    else alert(text);
                }
            }
            async function onDecline() {
                gate.hidden = true;
                document.body.classList.remove('lyann-cgu-blocking');
                try {
                    if (window.LYANN_API_CLIENT && typeof window.LYANN_API_CLIENT.logout === 'function') {
                        await window.LYANN_API_CLIENT.logout();
                    }
                } catch (_) {}
                if (typeof window.updateHeaderAuthState === 'function') {
                    await window.updateHeaderAuthState();
                }
                finish(false);
            }
            acceptBtn.addEventListener('click', onAccept);
            declineBtn.addEventListener('click', onDecline);
        });
        return cguPrompt;
    };

    // Attach Signup Triggers
    const signupTriggers = document.querySelectorAll('.open-signup-trigger, .open-register-modal, #btnWelcomeSignup');
    signupTriggers.forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.preventDefault();
            window.openOnboarding();
        });
    });
    
    // Steps (Single unified profile: starts at Personal Info -> Engagement -> Finalisation)
    const steps = [
        document.getElementById('obStep2'),
        document.getElementById('obStep3'),
        document.getElementById('obStep4')
    ].filter(Boolean);

    // Hide old obStep1 if present
    const oldStep1 = document.getElementById('obStep1');
    if (oldStep1) oldStep1.style.display = 'none';

    const obStepCountText = document.getElementById('obStepCountText');
    const obProgressBarFill = document.getElementById('obProgressBarFill');
    const obNextBtn = document.getElementById('obNextBtn');
    const obPrevBtn = document.getElementById('obPrevBtn');
    const obModalFooter = document.getElementById('obModalFooter');
    
    // State
    let currentStep = 0; // 0: Infos, 1: Engagement, 2: Succès
    let onboardingData = {
        intent: 'unified_profile',
        firstName: '',
        lastName: '',
        email: '',
        password: ''
    };

    // Global toggle function
    function showJoinChooser() {
        const chooser = document.getElementById('obJoinChooser');
        const footer = document.getElementById('obModalFooter');
        const progress = document.querySelector('#onboardingModal .step-indicator');
        const bar = document.querySelector('#onboardingModal .progress-bar-track');
        if (chooser) chooser.hidden = false;
        if (footer) footer.style.display = 'none';
        if (progress) progress.style.display = 'none';
        if (bar) bar.style.display = 'none';
        document.querySelectorAll('#onboardingModal .modal-step').forEach((step) => {
            step.style.display = 'none';
        });
    }

    function hideJoinChooser() {
        const chooser = document.getElementById('obJoinChooser');
        const progress = document.querySelector('#onboardingModal .step-indicator');
        const bar = document.querySelector('#onboardingModal .progress-bar-track');
        if (chooser) chooser.hidden = true;
        if (progress) progress.style.display = '';
        if (bar) bar.style.display = '';
        updateStepsUI();
    }

    window.openOnboarding = function(options) {
        const loginModal = document.getElementById('loginModal');
        const passwordResetModal = document.getElementById('passwordResetModal');
        if (loginModal) loginModal.classList.remove('active');
        if (passwordResetModal) passwordResetModal.classList.remove('active');
        if (onboardingModal) {
            onboardingModal.style.removeProperty('display');
            onboardingModal.classList.add('active');
            onboardingModal.setAttribute('aria-hidden', 'false');
            if (loginModal) loginModal.setAttribute('aria-hidden', 'true');
            document.body.style.overflow = 'hidden';
            resetOnboarding();
            ensureCguAcceptRow();
            if (options && options.chooser) showJoinChooser();
            else hideJoinChooser();
        }
    };

    document.getElementById('btnJoinEmail')?.addEventListener('click', () => hideJoinChooser());
    document.getElementById('btnJoinHasAccount')?.addEventListener('click', () => {
        if (onboardingModal) onboardingModal.classList.remove('active');
        if (typeof window.openLoginModal === 'function') window.openLoginModal();
        else document.querySelector('.open-login-trigger')?.click();
    });
    
    if (closeOnboardingBtn) {
        closeOnboardingBtn.addEventListener('click', () => {
            if (onboardingModal) onboardingModal.classList.remove('active');
            document.body.style.overflow = '';
        });
    }

    function isNativeRuntime() {
        return (typeof window.isNativePlatform === 'function' && window.isNativePlatform())
            || !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
    }

    function escapeHtml(value) {
        return String(value || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    }

    function removeEmailPending() {
        const panel = document.getElementById('obEmailPending');
        if (panel) panel.remove();
    }

    // "Check your mailbox" state after an e-mail sign-up that needs confirmation (mobile app).
    function showEmailPending(email) {
        const body = document.getElementById('obModalBody');
        if (!body) return;
        removeEmailPending();
        steps.forEach((step) => { step.classList.remove('active'); step.style.display = 'none'; });
        if (obModalFooter) obModalFooter.style.display = 'none';
        if (obStepCountText) obStepCountText.textContent = 'Confirmation';
        if (obProgressBarFill) obProgressBarFill.style.width = '100%';
        const panel = document.createElement('div');
        panel.id = 'obEmailPending';
        panel.className = 'success-screen';
        panel.style.cssText = 'text-align:center;padding:1.5rem 1rem;display:grid;gap:12px;';
        panel.innerHTML = `
            <div style="margin:0 auto;width:64px;height:64px;border-radius:50%;background:rgba(74,124,89,.1);display:flex;align-items:center;justify-content:center;color:var(--primary);">
                <i class="ph-fill ph-envelope-simple-open" style="font-size:2rem;" aria-hidden="true"></i>
            </div>
            <h3 class="step-title" style="margin:0;">Vérifie ta boîte mail</h3>
            <p class="step-desc" style="margin:0;">Nous avons envoyé un lien de confirmation à <strong>${escapeHtml(email)}</strong>. Ouvre-le : tu reviens directement dans LYANN, connecté.</p>
            <p class="step-desc" style="margin:0;font-size:.85rem;">Rien reçu ? Regarde dans les courriers indésirables, ou renvoie le lien. Si tu as déjà un compte avec cette adresse, connecte-toi.</p>
            <p id="obResendStatus" role="status" style="margin:0;min-height:1.2em;font-size:.88rem;color:#4A5568;"></p>
            <button type="button" class="btn btn-primary btn-lg" id="obResendBtn" style="width:100%;justify-content:center;">Renvoyer le lien</button>
            <button type="button" class="btn btn-outline" id="obEditEmailBtn" style="width:100%;justify-content:center;">Modifier l’adresse</button>
            <a href="#" id="obPendingLogin" style="color:var(--primary);font-weight:700;">J’ai confirmé, me connecter</a>`;
        body.appendChild(panel);

        const resendBtn = panel.querySelector('#obResendBtn');
        const status = panel.querySelector('#obResendStatus');
        let timer = null;
        const cooldown = (seconds) => {
            clearInterval(timer);
            let left = seconds;
            resendBtn.disabled = true;
            const tick = () => {
                if (left <= 0) { clearInterval(timer); resendBtn.disabled = false; resendBtn.textContent = 'Renvoyer le lien'; return; }
                resendBtn.textContent = `Renvoyer le lien (${left} s)`;
                left -= 1;
            };
            tick();
            timer = setInterval(tick, 1000);
        };
        cooldown(60);
        resendBtn.addEventListener('click', async () => {
            resendBtn.disabled = true;
            status.textContent = 'Envoi…';
            const res = await window.LYANN_API_CLIENT.resendSignupConfirmation(email);
            if (res.error) {
                status.textContent = res.error.message;
                if (res.error.code === 'cooldown') cooldown(res.error.retryAfter || 60);
                else if (res.error.code === 'too_many') resendBtn.disabled = true;
                else resendBtn.disabled = false;
                return;
            }
            status.textContent = 'Un nouveau lien vient d’être envoyé.';
            cooldown(60);
        });
        panel.querySelector('#obEditEmailBtn').addEventListener('click', () => {
            clearInterval(timer);
            removeEmailPending();
            currentStep = 0;
            updateStepsUI();
        });
        panel.querySelector('#obPendingLogin').addEventListener('click', (event) => {
            event.preventDefault();
            clearInterval(timer);
            removeEmailPending();
            if (onboardingModal) onboardingModal.classList.remove('active');
            window.openLogin();
            const loginEmail = document.getElementById('loginEmail');
            if (loginEmail) loginEmail.value = email;
        });
    }

    // === NAVIGATION LOGIC ===
    function updateStepsUI() {
        removeEmailPending();
        // Hide all steps
        steps.forEach((step, idx) => {
            if (step) {
                if (idx === currentStep) {
                    step.classList.add('active');
                    step.style.display = 'block';
                    step.style.opacity = '0';
                    setTimeout(() => { step.style.opacity = '1'; }, 50);
                } else {
                    step.classList.remove('active');
                    step.style.display = 'none';
                }
            }
        });

        // Update progress bar & indicator text (2-step registration)
        if (currentStep === 0) {
            if (obProgressBarFill) obProgressBarFill.style.width = '50%';
            if (obStepCountText) obStepCountText.textContent = 'Étape 1 sur 2';
            if (obPrevBtn) obPrevBtn.style.visibility = 'hidden';
            if (obNextBtn) obNextBtn.textContent = 'Continuer';
            if (obModalFooter) obModalFooter.style.display = 'flex';
        } else if (currentStep === 1) {
            if (obProgressBarFill) obProgressBarFill.style.width = '100%';
            if (obStepCountText) obStepCountText.textContent = 'Étape 2 sur 2';
            if (obPrevBtn) obPrevBtn.style.visibility = 'visible';
            if (obNextBtn) obNextBtn.textContent = 'Créer mon compte';
            if (obModalFooter) obModalFooter.style.display = 'flex';
        } else if (currentStep === 2) {
            if (obProgressBarFill) obProgressBarFill.style.width = '100%';
            if (obStepCountText) obStepCountText.textContent = 'Finalisation';
            if (obModalFooter) obModalFooter.style.display = 'none';
            const nameSpan = document.getElementById('obSuccessName');
            if (nameSpan) nameSpan.textContent = onboardingData.firstName || 'Membre';
        }
    }

    if (obNextBtn) {
        obNextBtn.addEventListener('click', async () => {
            // Validation Step 1 (Personal Info)
            if (currentStep === 0) {
                const fnEl = document.getElementById('obFirstName');
                const lnEl = document.getElementById('obLastName');
                const emEl = document.getElementById('obEmail');
                const pwEl = document.getElementById('obPassword');

                let fn = fnEl ? fnEl.value.trim() : '';
                let ln = lnEl ? lnEl.value.trim() : '';
                let em = emEl ? emEl.value.trim() : '';
                let pw = pwEl ? pwEl.value.trim() : '';

                if (!fn) {
                    if (window.lyannAlert) window.lyannAlert('Veuillez indiquer votre prénom.');
                    else alert('Veuillez indiquer votre prénom.');
                    if (fnEl) fnEl.focus();
                    return;
                }

                const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
                if (!em || !emailRegex.test(em)) {
                    if (window.lyannAlert) window.lyannAlert('Veuillez indiquer une adresse e-mail valide (ex: vous@domaine.com).');
                    else alert('Veuillez indiquer une adresse e-mail valide (ex: vous@domaine.com).');
                    if (emEl) emEl.focus();
                    return;
                }

                if (!pw || pw.length < 8) {
                    if (window.lyannAlert) window.lyannAlert('Le mot de passe doit comporter au moins 8 caractères.');
                    else alert('Le mot de passe doit comporter au moins 8 caractères.');
                    if (pwEl) pwEl.focus();
                    return;
                }

                // Check duplicate email
                const users = getRegisteredUsers();
                const duplicate = users.find(u => u.email.toLowerCase() === em.toLowerCase());
                if (duplicate) {
                    if (window.lyannAlert) window.lyannAlert(`L'adresse email ${em} est déjà enregistrée. Veuillez vous connecter.`);
                    else alert(`L'adresse email ${em} est déjà enregistrée. Veuillez vous connecter.`);
                    if (emEl) emEl.focus();
                    return;
                }

                onboardingData.firstName = fn;
                onboardingData.lastName = ln || 'Lyann';
                onboardingData.email = em;
                onboardingData.password = pw;

                currentStep = 1;
                updateStepsUI();
                return;
            }

            // Submit on Step 2 (Engagement) -> Click "Créer mon compte"
            if (currentStep === 1) {
                ensureAdultSignupBox();
                const adultBox = document.getElementById('obAdultDeclared');
                if (!adultBox || !adultBox.checked) {
                    if (window.lyannAlert) window.lyannAlert('Confirme avoir 18 ans ou plus pour créer ton compte.');
                    else alert('Confirme avoir 18 ans ou plus pour créer ton compte.');
                    if (adultBox) adultBox.focus();
                    return;
                }
                obNextBtn.disabled = true;
                obNextBtn.textContent = 'Création en cours...';

                try {
                    if (window.LYANN_API_CLIENT && window.LYANN_API_CLIENT.supabase) {
                        const { data, error } = await window.LYANN_API_CLIENT.signUp(
                            onboardingData.email, 
                            onboardingData.password, 
                            { 
                                first_name: onboardingData.firstName, 
                                last_name: onboardingData.lastName,
                                adult_declared: true
                            }
                        );

                        if (error) throw error;

                        // E-mail confirmation is mandatory on every platform (Phase 3.0B): the address is confirmed only by the
                        // official Supabase link, never by the app or a server route. No session yet -> "check your mailbox".
                        if (!data?.session) {
                            showEmailPending(onboardingData.email);
                            return;
                        }
                        if (typeof window.updateHeaderAuthState === 'function') {
                            await window.updateHeaderAuthState();
                        }
                    }

                    const userProfile = {
                        firstName: onboardingData.firstName || 'Membre',
                        lastName: onboardingData.lastName || '',
                        email: onboardingData.email || '',
                        avatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=200&q=80',
                        role: 'unified_member',
                        createdAt: new Date().toISOString()
                    };

                    if (typeof safeStorage !== 'undefined') {
                        safeStorage.setItem('lyan_user_profile', JSON.stringify(userProfile));
                    }
                    localStorage.setItem('lyan_user_profile', JSON.stringify(userProfile));

                    const reminder = 'Compte créé. Bienvenue sur LYANN !';
                    if (window.NotificationService && typeof window.NotificationService.showToast === 'function') {
                        window.NotificationService.showToast('info', reminder);
                    } else if (window.lyannAlert) {
                        window.lyannAlert(reminder);
                    }

                    currentStep = 2;
                    updateStepsUI();
                } catch (err) {
                    // Same screen whether or not the address already has an account: sign-up must not reveal it.
                    if (/already registered|already exists|already in use|user_already_exists/i.test(String(err?.message || '') + ' ' + String(err?.code || ''))) {
                        showEmailPending(onboardingData.email);
                        return;
                    }
                    const normErr = (window.LYANN_API_CLIENT && window.LYANN_API_CLIENT.normalizeAuthError)
                        ? window.LYANN_API_CLIENT.normalizeAuthError(err)
                        : err;
                    if (normErr.code === 'email_address_invalid') {
                        currentStep = 0;
                        updateStepsUI();
                        await (window.lyannAlert ? window.lyannAlert(normErr.message) : alert(normErr.message));
                        document.getElementById('obEmail')?.focus();
                        return;
                    }
                    if (window.lyannAlert) window.lyannAlert('Erreur lors de l’inscription : ' + (normErr.message || err.message));
                    else alert('Erreur lors de l’inscription : ' + (normErr.message || err.message));
                } finally {
                    obNextBtn.disabled = false;
                    obNextBtn.textContent = currentStep === 0 ? 'Continuer' : 'Créer mon compte';
                }
                return;
            }
        });
    }

    if (obPrevBtn) {
        obPrevBtn.addEventListener('click', () => {
            if (currentStep > 0) {
                currentStep--;
                updateStepsUI();
            }
        });
    }

    function resetOnboarding() {
        currentStep = 0;
        const fnEl = document.getElementById('obFirstName');
        const lnEl = document.getElementById('obLastName');
        const emEl = document.getElementById('obEmail');
        const pwEl = document.getElementById('obPassword');

        if (fnEl) fnEl.value = '';
        if (lnEl) lnEl.value = '';
        if (emEl) emEl.value = '';
        if (pwEl) pwEl.value = '';

        onboardingData = { intent: 'unified_profile', firstName: '', lastName: '', email: '', password: '' };
        updateStepsUI();
    }

    // Final actions
    const finalizeOnboarding = async () => {
        if (onboardingModal) {
            onboardingModal.classList.remove('active');
            onboardingModal.style.display = 'none';
        }
        document.body.style.overflow = '';
        
        if (typeof window.updateHeaderAuthState === 'function') {
            await window.updateHeaderAuthState();
        } else {
            window.dispatchEvent(new Event('lyann_auth_changed'));
        }
    };

    const obBtnFinalAction = document.getElementById('obBtnFinalAction');
    const obBtnFinalProfile = document.getElementById('obBtnFinalProfile');

    if (obBtnFinalAction) {
        obBtnFinalAction.addEventListener('click', (e) => {
            e.preventDefault();
            finalizeOnboarding();
            if (window.NotificationService) {
                window.NotificationService.showToast('info', 'Profil complété à 40%. N\'oubliez pas d\'ajouter vos compétences dans Mon Espace.');
            } else if (window.lyannAlert) {
                window.lyannAlert('Profil complété à 40%. N\'oubliez pas d\'ajouter vos compétences dans Mon Espace.');
            }
        });
    }

    if (obBtnFinalProfile) {
        obBtnFinalProfile.addEventListener('click', (e) => {
            e.preventDefault();
            finalizeOnboarding();
            setTimeout(() => {
                if (typeof window.openCompleteProfileModal === 'function') {
                    window.openCompleteProfileModal();
                } else {
                    const userAccountModal = document.getElementById('userAccountModal');
                    if (userAccountModal) {
                        userAccountModal.style.display = 'flex';
                        userAccountModal.classList.add('active');
                        document.body.style.overflow = 'hidden';
                    }
                }
            }, 50);
        });
    }

});
