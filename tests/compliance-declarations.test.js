const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');
const onboarding = read('onboarding.js');
const header = read('script.js');
const chat = read('chat-logic.js');
const sql = read('120_compliance_declarations.sql');
const business = read('business-ui.js');

test('Google et Apple n’envoient pas la majorité : elle est demandée après la connexion', () => {
    const nativeStart = onboarding.indexOf('async function startNativeAppleSignIn');
    const native = onboarding.slice(nativeStart, onboarding.indexOf('function explainOAuthFailure'));
    assert.match(native, /signInWithIdToken\(\{[\s\S]*provider: 'apple'/);
    assert.equal(native.includes('adult_declared'), false);
    assert.match(native, /updateHeaderAuthState/);

    const oauth = onboarding.slice(onboarding.indexOf('Google OAuth Handler'), onboarding.indexOf('Native Capacitor App Deep Link'));
    assert.match(oauth, /signInWithOAuth\(\{/);
    assert.match(oauth, /btn-apple-auth'\) \? 'apple' : 'google'/);
    assert.equal(oauth.includes('adult_declared'), false);
    assert.equal(oauth.includes('obAdultDeclared'), false);
    assert.equal(oauth.includes('signUp'), false);

    const signups = onboarding.match(/\.signUp\(/g) || [];
    assert.equal(signups.length, 1);
    assert.match(onboarding, /adult_declared: true/);
    assert.match(onboarding, /if \(profile && profile\.adult_declared_at\)/);
    assert.ok(header.indexOf('lyannEnsureCguAcceptance(profileData)') < header.indexOf('lyannEnsureAdultDeclaration(profileData)'));
    assert.match(sql, /raw_user_meta_data->>'adult_declared' = 'true'/);
});

test('l’inscription exige la majorité et le serveur l’enregistre', () => {
    assert.match(onboarding, /id="obAdultDeclared"/);
    assert.match(onboarding, /adult_declared: true/);
    assert.match(onboarding, /Confirme avoir 18 ans ou plus/);
    assert.match(onboarding, /lyann_declare_adult/);
    assert.match(onboarding, /id="lyannAdultTitle">Tu es connecté/);
    assert.match(onboarding, /Ta connexion a réussi/);
    assert.match(onboarding, /id="lyannAdultConfirm">Continuer/);
    assert.match(onboarding, /id="lyannAdultDecline">Me déconnecter/);
    assert.match(onboarding, /id="lyannAdultConfirm"/);
    assert.match(onboarding, /id="lyannAdultDecline"/);
    const decline = onboarding.slice(onboarding.indexOf('id="lyannAdultDecline"'), onboarding.indexOf('function ensureLegalStatusGate'));
    assert.match(decline, /LYANN_API_CLIENT\.logout/);
    assert.match(read('style.css'), /#lyannAdultGate,\s*#lyannLegalStatusGate \{[^}]*z-index: 2147483200/);
    assert.match(read('mobile-auth-gate.js'), /:not\(#lyannAdultGate\):not\(#lyannCguGate\)/);
    assert.match(header, /lyannEnsureAdultDeclaration\(profileData\)/);
    assert.ok(header.indexOf('lyannEnsureCguAcceptance(profileData)') < header.indexOf('lyannEnsureAdultDeclaration(profileData)'));
    assert.match(onboarding, /const LYANN_CGU_VERSION = '1\.0'/);
});

test('le statut juridique est déclaré, modifiable, et distinct des abonnements', () => {
    assert.match(onboarding, /lyann_declare_legal_status/);
    assert.match(onboarding, /id="lyannLegalIndividual"/);
    assert.match(onboarding, /id="lyannLegalProfessional"/);
    assert.match(onboarding, /indépendant des formules Plus et Pro/);
    assert.match(header, /name="lyannLegalStatus"/);
    assert.match(header, /lyannSaveLegalStatusFromAccount/);
    assert.match(header, /lyann-declared-status/);
    assert.match(chat, /lyannEnsureLegalStatus/);
    assert.ok(chat.indexOf('lyannEnsureLegalStatus') < chat.indexOf('createRequestQuote'));
    assert.match(chat, /Statut déclaré du Lyanneur/);
    assert.doesNotMatch(sql, /fee_policy|stripe|UPDATE public\.payments|UPDATE public\.missions|SET is_pro/i);
});

test('le serveur n’attribue aucun statut aux comptes existants et bloque une nouvelle proposition sans déclaration', () => {
    assert.match(sql, /ADD COLUMN IF NOT EXISTS adult_declared_at timestamptz/);
    assert.match(sql, /ADD COLUMN IF NOT EXISTS legal_status text/);
    const prelude = sql.split('CREATE OR REPLACE FUNCTION')[0];
    assert.doesNotMatch(prelude, /UPDATE public\.profiles/i);
    assert.match(sql, /legal_status IS NULL OR legal_status IN \('individual', 'professional'\)/);
    assert.match(sql, /lyann\.compliance_record/);
    assert.match(sql, /BEFORE INSERT ON public\.quotes/);
    assert.match(sql, /raw_user_meta_data->>'adult_declared' = 'true'/);
    assert.match(sql, /p\.legal_status/);
    assert.doesNotMatch(sql, /adult_declared_at[\s\S]{0,80}public_profiles/);
});

test('les informations professionnelles se saisissent sans abonnement et sans devenir une vérification', () => {
    assert.match(sql, /lyann_save_declared_professional_identity/);
    assert.match(sql, /v_status IS DISTINCT FROM 'professional'/);
    assert.match(sql, /submitted', 'approved', 'suspended'/);
    assert.match(business, /lyann_save_declared_professional_identity/);
    assert.match(business, /ne constituent pas une vérification/);
    assert.match(business, /aucun abonnement/);
    assert.match(read('professional.html'), /id="declaredLegalForm"/);
    assert.match(read('business-ui.js'), /data\.plan\.code==='PRO'/);
});
