'use strict';

/*
 * Verrou « opérations financières » du backend de test QA.
 *
 * Aucune route qui crée une ressource Stripe (compte Connect, lien d'onboarding, PaymentIntent, session client), déplace de l'argent
 * (libération, transfert) ou rembourse n'est transmise à l'application tant qu'elle n'a pas été ARMÉE explicitement, pour un temps limité
 * et un nombre d'usages limité (1 par défaut). Un clic involontaire dans une application installée, un test automatique ou une relecture
 * de requête ne peut donc pas déclencher de transaction : il reçoit 403 QA_MONEY_NOT_ARMED.
 *
 * L'armement vit dans ~/.lyann-qa/money-arm.json (0600), écrit par scripts/qa/payment-arm.js UNIQUEMENT après une confirmation explicite
 * de l'utilisateur. Les webhooks, le statut Connect et la configuration publique ne sont jamais verrouillés. Rien ici n'écrit chez Stripe.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');

// LYANN_QA_MONEY_ARM_FILE : réservé aux tests, pour qu'un test automatique ne consomme jamais un armement réel.
const ARM_FILE = process.env.LYANN_QA_MONEY_ARM_FILE || path.join(os.homedir(), '.lyann-qa', 'money-arm.json');
const MAX_TTL_MS = 60 * 60 * 1000;
const MAX_USES = 5;

const FENCED = [
    { id: 'connect-account', re: /^\/v1\/payments\/connect\/account$/ },
    { id: 'connect-onboarding-link', re: /^\/v1\/payments\/connect\/(onboarding-link|account-session|express-dashboard-link)$/ },
    { id: 'customer-session', re: /^\/v1\/payments\/customer-session$/ },
    // create-intent et validate-and-transfer (historiques) sont déjà fermés (410) par la passerelle ; ils ne sont donc pas listés ici.
    { id: 'payment-intent', re: /^\/v1\/payments\/create-milestone-intent$/ },
    { id: 'transfer', re: /^\/v1\/milestones\/(release-payment|claim-transfer)$/ },
    { id: 'refund', re: /^\/v1\/(payments\/(refund-untransferred|post-transfer-refund-requests(\/[^/]+\/reply)?)|milestones\/decide-cancel)$/ }
];
const FENCE_IDS = FENCED.map((f) => f.id);
const WRITE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function fenceFor(method, pathname) {
    if (!WRITE.has(String(method || '').toUpperCase())) return null;
    const clean = String(pathname || '').split('?')[0].replace(/\/+$/, '');
    const hit = FENCED.find((f) => f.re.test(clean));
    return hit ? hit.id : null;
}

function readArm(file = ARM_FILE, now = Date.now()) {
    let st;
    try { st = fs.statSync(file); } catch (_) { return null; }
    if (st.mode & 0o077) return null; // fichier lisible par d'autres : ignoré
    let raw;
    try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return null; }
    const expires = Date.parse(raw && raw.expires_at);
    const uses = Number(raw && raw.uses);
    const routes = Array.isArray(raw && raw.routes) ? raw.routes.filter((r) => FENCE_IDS.includes(r)) : [];
    if (!Number.isFinite(expires) || expires <= now || expires - now > MAX_TTL_MS + 1000 || !Number.isInteger(uses) || uses < 1 || uses > MAX_USES || !routes.length) return null;
    return { routes, uses, expiresAt: expires, note: String(raw.note || '').slice(0, 120) };
}

function writeArm({ routes, ttlMs, uses = 1, note = '' }, file = ARM_FILE, now = Date.now()) {
    const bad = (routes || []).filter((r) => !FENCE_IDS.includes(r));
    if (!routes || !routes.length || bad.length) throw new Error('identifiants inconnus : ' + (bad.join(', ') || '(aucun)') + ' — valides : ' + FENCE_IDS.join(', '));
    if (!Number.isFinite(ttlMs) || ttlMs < 30 * 1000 || ttlMs > MAX_TTL_MS) throw new Error('durée hors limites (30 s à 1 h)');
    if (!Number.isInteger(uses) || uses < 1 || uses > MAX_USES) throw new Error('nombre d\'usages hors limites (1 à ' + MAX_USES + ')');
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const body = JSON.stringify({ routes, uses, expires_at: new Date(now + ttlMs).toISOString(), note }, null, 2);
    fs.writeFileSync(file, body, { mode: 0o600 });
    fs.chmodSync(file, 0o600);
}

function disarm(file = ARM_FILE) {
    try { fs.unlinkSync(file); return true; } catch (_) { return false; }
}

// Porte du backend : decide(method, pathname) -> { allowed, fence?, reason? }. Consomme un usage quand elle autorise une route verrouillée.
function createMoneyGate({ file = ARM_FILE, now = () => Date.now(), log = () => {} } = {}) {
    return function decide(method, pathname) {
        const fence = fenceFor(method, pathname);
        if (!fence) return { allowed: true };
        const arm = readArm(file, now());
        if (!arm || !arm.routes.includes(fence)) {
            log(`money-gate: ${fence} refusé (non armé)`);
            return { allowed: false, fence, reason: 'NOT_ARMED' };
        }
        if (arm.uses <= 1) disarm(file);
        else fs.writeFileSync(file, JSON.stringify({ routes: arm.routes, uses: arm.uses - 1, expires_at: new Date(arm.expiresAt).toISOString(), note: arm.note }, null, 2), { mode: 0o600 });
        log(`money-gate: ${fence} autorisé (${arm.uses - 1} usage(s) restant(s))`);
        return { allowed: true, fence };
    };
}

module.exports = { ARM_FILE, FENCE_IDS, fenceFor, readArm, writeArm, disarm, createMoneyGate };
