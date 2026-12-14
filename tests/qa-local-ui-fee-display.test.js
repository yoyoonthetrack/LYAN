'use strict';

// Interface réelle (Chromium et WebKit) sur la PILE QA LOCALE : ce que le Demandeur et le Lyanneur VOIENT selon la politique du devis.
// Un devis créé avant l'activation de la V2 s'affiche en 3 % + 3 % (185,40 €), un devis créé après en 5 % + 5 % (189,00 €), dans le même
// fil de discussion, par le même Demandeur. Aucun trafic hébergé (le banc échoue sinon). Aucun appel Stripe.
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
const ONE = (amount) => [{ title: 'Prestation', description: 'Affichage', amount, percentage: 100 }];

for (const engine of ['chromium', 'webkit']) {
    test(`interface (${engine}) : devis historique en 3 % + 3 %, devis récent en 5 % + 5 %, Demandeur et Lyanneur`, { skip: SKIP, timeout: 600000 }, async (t) => {
        const { setupJourney } = require('../scripts/qa/lib/journey');
        const { startHarness } = require('../scripts/ui-offline-harness');
        const j = await setupJourney();
        let harness;
        t.after(async () => {
            try { await harness?.close(); } finally { await j.stop(); }
        });
        await require('../scripts/qa/polish-stack').prepareUiMembers(j);
        const { A, B, stack, deal, connect, emails, PASSWORD } = j;
        connect(B.user.id, true);

        await deal('Historique UI', ONE(180));
        stack.db.query(fs.readFileSync(path.join(__dirname, '..', '110_fee_policy_activate_v2_5_5.sql'), 'utf8'));
        await deal('Nouveau UI', ONE(180));

        harness = await startHarness({ engine, live: { stackUrl: stack.url, anonKey: stack.anonKey, apiUrl: stack.apiUrl } });

        async function login(email) {
            const session = await harness.open({ width: 1280, height: 900, path: 'bienvenue.html', settle: 1000 });
            await session.page.locator('a,button').filter({ hasText: /^\s*Connexion\s*$/ }).first().click();
            await session.page.fill('#loginEmail', email);
            await session.page.fill('#loginPassword', PASSWORD);
            await session.page.locator('#loginPassword').press('Enter');
            await session.page.waitForFunction(() => Object.keys(localStorage).some((k) => /^sb-.*-auth-token$/.test(k)), null, { timeout: 20000 });
            await session.page.waitForLoadState('networkidle').catch(() => {});
            return session;
        }
        // Ouvre la conversation, puis le dossier n° `index` de la liste « Dossiers ensemble » (0 = le plus récent) ; retourne le texte du dossier.
        async function readDossier(session, contactId, index) {
            const { page } = session;
            await page.goto(`${harness.origin}/discover.html`, { waitUntil: 'domcontentloaded' });
            await page.waitForTimeout(2000);
            // En production le module de versement est ajouté par le build ; le banc sert les pages sources.
            await page.addScriptTag({ url: `${harness.origin}/payout-account.js` });
            let opened = false;
            for (let attempt = 0; attempt < 6 && !opened; attempt += 1) {
                await page.evaluate(async (id) => { try { await window.LYANN_MESSAGING.openConversation({ contactId: id, name: 'x' }); } catch (_) { /* nouvel essai */ } }, contactId);
                opened = await page.waitForFunction(() => /Dossiers \(\d+\)/.test(document.body.innerText), null, { timeout: 6000 }).then(() => true).catch(() => false);
            }
            assert.ok(opened, 'la conversation s’ouvre');
            await page.locator('#chatMissionsTogetherBtn').click();
            await page.waitForFunction(() => document.querySelectorAll('.chat-mission-pick-next').length >= 2, null, { timeout: 15000 });
            await page.locator('.chat-mission-pick-next').nth(index).evaluate((el) => el.click());
            await page.waitForFunction(() => { const e = document.querySelector('#chatActiveDossier'); return !!e && /Prestation/.test(e.innerText); }, null, { timeout: 15000 });
            await page.waitForTimeout(600);
            return (await page.evaluate(() => document.querySelector('#chatActiveDossier').innerText)).replace(/\s+/g, ' ');
        }

        const requester = await login(emails.requester);
        const provider = await login(emails.provider);

        await t.test('Demandeur : le devis récent affiche 9,00 € de frais et 189,00 € ; l’historique 5,40 € et 185,40 €', async () => {
            const recent = await readDossier(requester, B.user.id, 0);
            assert.match(recent, /Frais de protection LYANN\s*9,00 €/);
            assert.match(recent, /Total à payer\s*189,00 €/);
            assert.match(recent, /Payer 189,00 €/);
            assert.doesNotMatch(recent, /185,40 €/);
            const historic = await readDossier(requester, B.user.id, 1);
            assert.match(historic, /Frais de protection LYANN\s*5,40 €/);
            assert.match(historic, /Total à payer\s*185,40 €/);
            assert.match(historic, /Payer 185,40 €/);
            assert.doesNotMatch(historic, /189,00 €/);
        });

        await t.test('Lyanneur : chaque dossier annonce le net de SA politique, sans mélange', async () => {
            const recent = await readDossier(provider, A.user.id, 0);
            const historic = await readDossier(provider, A.user.id, 1);
            assert.match(recent, /Commission LYANN\s*− 9,00 €\s*Net prévu après commission\s*171,00 €/, recent);
            assert.match(historic, /Commission LYANN\s*− 5,40 €\s*Net prévu après commission\s*174,60 €/, historic);
            assert.doesNotMatch(recent, /185,40 €|174,60 €/, recent);
            assert.doesNotMatch(historic, /189,00 €|171,00 €/, historic);
        });

        harness.assertIsolated();
        assert.equal(harness.forbidden.length, 0, 'aucune requête vers une autre base');
    });
}
