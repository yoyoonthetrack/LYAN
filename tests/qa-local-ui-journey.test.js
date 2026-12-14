'use strict';

// Interface réelle (Chromium et WebKit) branchée sur la PILE QA LOCALE : connexion par le formulaire, deux sessions simultanées
// (demandeur et Lyanneur), annonce approuvée visible, annonce en attente invisible, déconnexion, mauvais mot de passe.
// Le navigateur croit parler au projet verrouillé ; chaque requête est servie par la pile locale (127.0.0.1). Aucun trafic hébergé :
// le banc échoue si une requête vise l'ancienne Production ou Staging.
// Ignoré (et signalé) si PostgreSQL 17, PostgREST ou Playwright sont absents.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { findPgBin } = require('./helpers/pg-bin');

const POSTGREST = process.env.LYANN_POSTGREST_BIN || path.join(os.homedir(), '.lyann-qa', 'bin', 'postgrest');
let playwright = null;
try { playwright = require('playwright'); } catch (_) { /* absent */ }
const SKIP = !findPgBin() ? 'PostgreSQL 17 absent' : !fs.existsSync(POSTGREST) ? 'PostgREST absent (docs/QA_LOCAL_STACK.md)' : !playwright ? 'Playwright absent' : false;

for (const engine of ['chromium', 'webkit']) {
    test(`interface (${engine}) : connexion, sessions simultanées, annonces visibles selon la modération, déconnexion`, { skip: SKIP, timeout: 300000 }, async (t) => {
        const { setupJourney } = require('../scripts/qa/lib/journey');
        const { startHarness } = require('../scripts/ui-offline-harness');
        const j = await setupJourney();
        let harness;
        t.after(async () => {
            try { await harness?.close(); } finally { await j.stop(); }
        });
        await require('../scripts/qa/polish-stack').prepareUiMembers(j);
        const { A, stack, post, PASSWORD, emails } = j;

        const owner = stack.createUser({ email: stack.ownerEmail, password: null, provider: 'google' });
        const grant = path.join(os.tmpdir(), `lyann-ui-grant-${process.pid}-${engine}.sql`);
        fs.writeFileSync(grant, `SET lyann.allow_owner_grant='on';\nSET lyann.owner_email='${stack.ownerEmail}';\nSET lyann.owner_user_id='${owner.id}';\n${fs.readFileSync(path.join(__dirname, '..', 'scripts', 'sql', 'production-grant-owner.sql'), 'utf8')}`);
        assert.equal(stack.db.applyFile(grant).status, 0);
        fs.rmSync(grant, { force: true });
        const admin = stack.sessionFor(owner.id).access_token;

        const publish = async (title) => (await A.client.from('requests').insert({
            requester_id: A.user.id, visibility: 'PUBLIC', title, description: 'Annonce QA interface', category: 'Jardinage', location: 'Le Gosier',
            urgency: 'Normale', status: 'OPEN', price_mode: 'QUOTE', date_mode: 'FLEXIBLE'
        }).select('id').single()).data;
        const visible = await publish(`QA UI ${engine} annonce visible`);
        await publish(`QA UI ${engine} annonce en attente`);
        assert.equal((await post(`/v1/admin/moderation-center/content/request/${visible.id}`, admin, { decision: 'approve' })).status, 200);

        harness = await startHarness({ engine, live: { stackUrl: stack.url, anonKey: stack.anonKey, apiUrl: stack.apiUrl } });

        async function loginThroughForm(session, email, password) {
            const { page } = session;
            await page.locator('a,button').filter({ hasText: /^\s*Connexion\s*$/ }).first().click();
            await page.fill('#loginEmail', email);
            await page.fill('#loginPassword', password);
            await page.locator('#loginPassword').press('Enter');
        }
        const tokenOf = (page) => page.evaluate(() => {
            const key = Object.keys(localStorage).find((k) => /^sb-.*-auth-token$/.test(k));
            return key ? JSON.parse(localStorage.getItem(key)) : null;
        });

        // waitForLoadState('networkidle') rend la main tout de suite (état déjà atteint au premier chargement) : on compte nous-mêmes
        // les requêtes en cours. Quitter la page pendant une requête de données ferait signaler par WebKit une requête interrompue.
        function trackRequests(session) {
            const pending = new Set();
            session.page.on('request', (r) => pending.add(r));
            session.page.on('requestfinished', (r) => pending.delete(r));
            session.page.on('requestfailed', (r) => pending.delete(r));
            session.quiet = async (calmMs = 500, timeoutMs = 15000) => {
                const end = Date.now() + timeoutMs;
                let calmSince = Date.now();
                while (Date.now() < end) {
                    if (pending.size) calmSince = Date.now();
                    else if (Date.now() - calmSince >= calmMs) return;
                    await session.page.waitForTimeout(50);
                }
                throw new Error(`requêtes toujours en cours : ${[...pending].map((r) => r.url()).join(', ')}`);
            };
            return session;
        }

        const requester = trackRequests(await harness.open({ width: 1280, height: 900, path: 'bienvenue.html', settle: 1000 }));
        const provider = trackRequests(await harness.open({ width: 1280, height: 900, path: 'bienvenue.html', settle: 1000 }));

        await t.test('mauvais mot de passe : refus visible, aucune session', async () => {
            await loginThroughForm(requester, emails.requester, 'mauvais-mot-de-passe');
            const dialog = requester.page.getByText('Adresse email ou mot de passe incorrect.');
            await dialog.waitFor({ state: 'visible', timeout: 10000 });
            assert.equal(await tokenOf(requester.page), null);
            await requester.page.getByRole('button', { name: 'Compris' }).click();
        });

        await t.test('deux sessions simultanées, chacune sa propre identité', async () => {
            // Le formulaire encore ouvert après l'échec est réutilisé.
            await requester.page.fill('#loginEmail', emails.requester);
            await requester.page.fill('#loginPassword', PASSWORD);
            await requester.page.locator('#loginPassword').press('Enter');
            await loginThroughForm(provider, emails.provider, PASSWORD);
            await requester.page.waitForFunction(() => Object.keys(localStorage).some((k) => /^sb-.*-auth-token$/.test(k)), null, { timeout: 15000 });
            await provider.page.waitForFunction(() => Object.keys(localStorage).some((k) => /^sb-.*-auth-token$/.test(k)), null, { timeout: 15000 });
            const a = await tokenOf(requester.page);
            const b = await tokenOf(provider.page);
            assert.equal(a.user.email, emails.requester);
            assert.equal(b.user.email, emails.provider);
            assert.notEqual(a.user.id, b.user.id);
            assert.equal(a.user.app_metadata.provider, 'email');
        });

        await t.test('annonces : l approuvée est visible du Lyanneur, celle en attente non', async () => {
            await provider.quiet();
            await provider.page.goto(`${harness.origin}/results.html?mode=annonces`, { waitUntil: 'domcontentloaded' });
            await provider.page.waitForFunction((title) => document.body.innerText.includes(title), `QA UI ${engine} annonce visible`, { timeout: 20000 });
            const text = await provider.page.evaluate(() => document.body.innerText);
            assert.ok(text.includes(`QA UI ${engine} annonce visible`));
            assert.equal(text.includes(`QA UI ${engine} annonce en attente`), false);
        });

        await t.test('la session du Lyanneur est isolée de celle du demandeur (en-tête connecté, aucune erreur JavaScript)', async () => {
            await requester.quiet();
            await provider.quiet();
            await requester.page.goto(`${harness.origin}/discover.html`, { waitUntil: 'domcontentloaded' });
            await requester.page.waitForTimeout(1500);
            const state = await requester.page.evaluate(() => ({ loggedIn: document.querySelectorAll('.logged-in-only').length > 0, out: [...document.querySelectorAll('.logged-out-only')].filter((e) => e.offsetParent !== null).length }));
            assert.equal(state.loggedIn, true);
            assert.equal(state.out, 0, 'aucun bouton « Connexion » visible pour un membre connecté');
            // Aucune erreur tolérée : réseau, CORS (« access control checks ») ou API.
            assert.deepEqual(requester.errors, []);
            assert.deepEqual(provider.errors, []);
        });

        await t.test('déconnexion par le menu : jeton retiré, retour visiteur', async () => {
            await provider.page.goto(`${harness.origin}/discover.html`, { waitUntil: 'domcontentloaded' });
            await provider.page.waitForTimeout(1200);
            await provider.page.locator('#openMobileDrawerBtn').click();
            await provider.page.locator('.drawer-logout-btn').click();
            await provider.page.waitForFunction(() => !Object.keys(localStorage).some((k) => /^sb-.*-auth-token$/.test(k)), null, { timeout: 15000 });
            // L'autre session n'est pas touchée.
            assert.ok(await tokenOf(requester.page));
        });

        harness.assertIsolated();
        assert.equal(harness.forbidden.length, 0, 'aucune requête vers une autre base');
    });
}
