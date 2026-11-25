'use strict';

// Carte des annonces (Chromium et WebKit, profil natif iOS) : les annonces approuvées et localisables sont sur la carte, jamais une annonce en
// attente, une annonce sans commune n'est pas placée, les filtres (territoire, commune, catégorie) et le passage Liste → Carte → Liste gardent
// les mêmes résultats, et un clic sur un repère ouvre la bonne annonce. Le banc est hors ligne : le fond de carte est indisponible, les repères
// ne dépendent pas de lui. WebKit ici n'est PAS un iPhone physique : la validation sur appareil reste à faire.

const test = require('node:test');
const assert = require('node:assert/strict');
let playwright = null;
try { playwright = require('playwright'); } catch (_) { /* absent */ }
const SKIP = playwright ? false : 'Playwright absent';

const base = require('../scripts/ui-offline-fixtures');

const ME = base.users.me.id;
const row = (id, over) => ({
    id, requester_id: ME, category: 'Plomberie', title: 'Annonce', description: 'Annonce de test', budget: 50, location: 'Le Gosier (971 - Guadeloupe)',
    urgency: 'NORMAL', created_at: new Date().toISOString(), date_mode: 'FLEXIBLE', price_mode: 'FIXED', taxonomy_id: null, taxonomy_node_code: null,
    visibility: 'PUBLIC', status: 'OPEN', safety_status: 'SAFE', target_user_id: null, classification_status: 'UNCLASSIFIED', public_moderation_status: 'approved', ...over
});
const PENDING = 'aaaaaaa1-0000-4000-8000-0000000000b1';
const APPROVED = 'aaaaaaa1-0000-4000-8000-0000000000b2';
const NO_PLACE = 'aaaaaaa1-0000-4000-8000-0000000000b3';
const mine = [
    row(PENDING, { title: 'MON ANNONCE EN ATTENTE', public_moderation_status: 'pending' }),
    row(APPROVED, { title: 'MON ANNONCE APPROUVEE' }),
    row(NO_PLACE, { title: 'ANNONCE SANS COMMUNE', location: '12 rue des Lilas' })
];
const fixtures = { ...base, tables: { ...base.tables, requests: [...base.tables.requests, ...mine] } };
// Un visiteur lit /v1/explorer/requests : le serveur ne renvoie que l'approuvé. Une ligne en attente qui s'y glisserait ne doit pas atteindre la carte.
const leaked = { ...row('aaaaaaa1-0000-4000-8000-0000000000c1', { title: 'FUITE EN ATTENTE', public_moderation_status: 'pending' }), requester: { display_name: 'Qa.D' } };
const visitorFixtures = { ...base, publicRequests: [...base.publicRequests, leaked] };

const territory = (name) => `territory=${encodeURIComponent(name)}`;

for (const engine of ['chromium', 'webkit']) {
    test(`carte des annonces (${engine})`, { skip: SKIP, timeout: 240000 }, async (t) => {
        const { startHarness } = require('../scripts/ui-offline-harness');
        const memberHarness = await startHarness({ engine, mobile: true, fixtures });
        const visitorHarness = await startHarness({ engine, mobile: true, fixtures: visitorFixtures });
        t.after(async () => { await memberHarness.close(); await visitorHarness.close(); });

        const open = (harness, member, query) => harness.open({ width: 390, height: 844, native: true, platform: 'ios', member, path: `results.html?mode=annonces${query}`, settle: 4500 });
        const state = (page) => page.evaluate(() => ({
            summary: document.querySelector('.needs-map-summary')?.innerText || '',
            line: document.getElementById('explorerSummary')?.innerText || '',
            pins: [...document.querySelectorAll('.needs-map-pin')].map((pin) => pin.getAttribute('aria-label')),
            shell: document.querySelector('.needs-map')?.dataset.state || '',
            cards: [...document.querySelectorAll('.explorer-card')].map((card) => card.innerText),
            search: location.search
        }));
        const waitMap = (page) => page.waitForFunction(() => document.querySelector('.needs-map')?.dataset.state === 'ready' && document.querySelectorAll('.needs-map-pin').length > 0, null, { timeout: 20000 });

        await t.test('membre : sa propre annonce en attente n\'est ni dans la liste publique ni sur la carte, les comptes concordent', async () => {
            const session = await open(memberHarness, true, '');
            const list = await state(session.page);
            assert.ok(list.cards.some((text) => text.includes('MON ANNONCE APPROUVEE')));
            assert.equal(list.cards.some((text) => text.includes('MON ANNONCE EN ATTENTE')), false, 'une annonce en attente n\'est pas dans la liste publique');
            await session.page.locator('#explorerViewToggle button[data-view="map"]').click();
            await waitMap(session.page);
            const map = await state(session.page);
            const mapped = Number(/^(\d+)/.exec(map.summary)[1]);
            const listed = Number(/^(\d+)/.exec(map.line)[1]);
            assert.equal(mapped + Number(/\+(\d+) dans la liste/.exec(map.summary)?.[1] || 0), listed, 'carte + hors carte = total annoncé');
            assert.ok(map.pins.some((label) => label.startsWith('Le Gosier : ')));
            assert.deepEqual(session.errors, []);
        });

        await t.test('visiteur : une ligne en attente qui parviendrait au client n\'est jamais placée sur la carte', async () => {
            const session = await open(visitorHarness, false, '&view=map');
            await waitMap(session.page);
            const map = await state(session.page);
            const gosier = map.pins.find((label) => label.startsWith('Le Gosier : '));
            assert.equal(gosier, 'Le Gosier : 2 annonces', 'seules les deux annonces approuvées du Gosier');
            assert.equal(await session.page.evaluate(() => document.body.innerText.includes('FUITE EN ATTENTE')), false);
        });

        await t.test('annonce sans commune : jamais placée, signalée comme restant dans la liste', async () => {
            const session = await open(memberHarness, true, '&view=map');
            await waitMap(session.page);
            const map = await state(session.page);
            assert.match(map.summary, /\+1 dans la liste/);
            assert.equal(await session.page.evaluate(() => document.querySelector('.needs-map-canvas')?.innerHTML.includes('ANNONCE SANS COMMUNE')), false);
            assert.equal(map.pins.some((label) => /rue des Lilas/i.test(label)), false);
        });

        await t.test('territoire : les repères suivent le territoire choisi, Liste → Carte → Liste garde le filtre', async () => {
            const session = await open(memberHarness, true, '&view=map');
            const page = session.page;
            await waitMap(page);
            await page.selectOption('#explorerTerritoryQuick', 'Martinique (972)');
            await page.waitForFunction(() => [...document.querySelectorAll('.needs-map-pin')].every((pin) => /Fort-de-France|Lamentin/.test(pin.getAttribute('aria-label'))) && document.querySelectorAll('.needs-map-pin').length > 0, null, { timeout: 15000 });
            const martinique = await state(page);
            assert.deepEqual(martinique.pins.sort(), ['Fort-de-France : 1 annonce', 'Le Lamentin : 2 annonces']);

            await page.locator('#explorerViewToggle button[data-view="list"]').click();
            await page.waitForFunction(() => document.querySelectorAll('.explorer-card').length > 0, null, { timeout: 10000 });
            const list = await state(page);
            assert.match(list.search, /territory=Martinique/);
            assert.equal(list.cards.length, 3, 'la liste montre les mêmes 3 annonces de Martinique');

            await page.locator('#explorerViewToggle button[data-view="map"]').click();
            await waitMap(page);
            assert.deepEqual((await state(page)).pins.sort(), martinique.pins.sort());

            await page.selectOption('#explorerTerritoryQuick', 'Guadeloupe (971)');
            await page.waitForFunction(() => [...document.querySelectorAll('.needs-map-pin')].some((pin) => /Gosier/.test(pin.getAttribute('aria-label'))), null, { timeout: 15000 });
            const guadeloupe = await state(page);
            assert.ok(guadeloupe.pins.every((label) => /Gosier|Abymes|Sainte-Anne/.test(label)));
            assert.deepEqual(session.errors, []);
        });

        await t.test('commune et catégorie combinées', async () => {
            const gosier = await open(memberHarness, true, `&view=map&${territory('Guadeloupe (971)')}&commune=${encodeURIComponent('Le Gosier')}`);
            await waitMap(gosier.page);
            const gosierPins = (await state(gosier.page)).pins;
            assert.equal(gosierPins.length, 1);
            assert.match(gosierPins[0], /^Le Gosier : 3 annonces$/);

            const combined = await open(memberHarness, true, `&view=map&${territory('Guadeloupe (971)')}&commune=${encodeURIComponent('Le Gosier')}&category=Jardinage`);
            await waitMap(combined.page);
            assert.deepEqual((await state(combined.page)).pins, ['Le Gosier : 1 annonce']);

            const empty = await open(memberHarness, true, `&view=map&${territory('Guadeloupe (971)')}&category=${encodeURIComponent('Rénovation')}`);
            await empty.page.waitForFunction(() => document.querySelector('.needs-map')?.dataset.state === 'empty', null, { timeout: 15000 });
            assert.equal((await state(empty.page)).pins.length, 0);
            assert.equal(await empty.page.evaluate(() => document.querySelector('.needs-map-state')?.innerText.includes('Aucune annonce')), true);
        });

        await t.test('un clic sur un repère ouvre la bonne annonce', async () => {
            const session = await open(memberHarness, true, `&view=map&${territory('Guadeloupe (971)')}&commune=${encodeURIComponent('Le Gosier')}`);
            const page = session.page;
            await waitMap(page);
            await page.evaluate(() => { window.__opened = []; const original = window.openLyannDetailModal; window.openLyannDetailModal = (id, record) => { window.__opened.push({ id, title: record && record.title }); return undefined; }; window.__restore = original; });
            await page.locator('.needs-map-pin').first().click();
            await page.waitForSelector('.needs-map-panel:not([hidden])');
            const panelTitles = await page.evaluate(() => [...document.querySelectorAll('.needs-map-item-title')].map((node) => node.textContent.trim()));
            assert.ok(panelTitles.includes('MON ANNONCE APPROUVEE'));
            assert.equal(panelTitles.includes('MON ANNONCE EN ATTENTE'), false);
            await page.locator('.needs-map-item', { hasText: 'MON ANNONCE APPROUVEE' }).locator('[data-needs-map-open]').click();
            const opened = await page.evaluate(() => window.__opened);
            assert.deepEqual(opened.map((item) => item.id), [APPROVED]);
        });
    });
}
