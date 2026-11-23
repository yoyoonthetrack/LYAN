'use strict';
/* Vérification FONCTIONNELLE des filtres dans un vrai navigateur (WebKit puis Chromium), données synthétiques hors ligne.
 * On pilote la feuille « Filtres » comme un utilisateur et on compare les résultats réellement affichés à un oracle calculé à part
 * (même référentiel, mais sans passer par explorer-ui.js). Aucun service hébergé n'est contacté.
 *
 *   node scripts/ui-verify-filters.js [--engines=webkit,chromium] [--widths=390,1280]
 */
const { startHarness } = require('./ui-offline-harness');
const fixtures = require('./ui-offline-fixtures');
const V2 = require('../marketplace-taxonomy.js');

const arg = (name, fallback) => { const hit = process.argv.find((a) => a.startsWith(`--${name}=`)); return hit ? hit.slice(name.length + 3) : fallback; };
const engines = arg('engines', 'webkit,chromium').split(',');
const widths = arg('widths', '390,1280').split(',').map(Number);

// ── Oracle ────────────────────────────────────────────────────────────────
const T = require('./ui-offline-taxonomy');
const index = V2.buildIndex(T.nodes, T.groups, [], []);
const ctx = { index, leaves: T.leaves };
const TERRITORY_CODE = { Guadeloupe: '971', Martinique: '972' };
const territoryOfLocation = (location) => Object.keys(TERRITORY_CODE).find((t) => String(location).includes(`(${TERRITORY_CODE[t]})`)) || '';
const communeOfLocation = (location) => String(location).replace(/\s*\(\d+\)/, '').trim();

const openRequests = fixtures.tables.requests.filter((r) => r.visibility === 'PUBLIC' && r.status === 'OPEN' && r.safety_status === 'SAFE' && !r.target_user_id);
const pros = fixtures.tables.public_profiles.filter((p) => fixtures.tables.services.some((s) => s.owner_id === p.id));
const fold = (v) => V2.fold(v);

function expectedAnnonces(f) {
    return openRequests.filter((r) => V2.rowMatches(r, { family: f.family || '', groups: [], job: f.job || '', specialty: f.specialty || '' }, ctx)
        && (!f.territory || territoryOfLocation(r.location) === f.territory)
        && (!f.commune || communeOfLocation(r.location) === f.commune)
        && (!f.query || fold(`${r.title} ${r.description}`).includes(fold(f.query)))).map((r) => r.id).sort();
}
function expectedLyanneurs(f) {
    return pros.filter((p) => {
        const rows = fixtures.tables.services.filter((s) => s.owner_id === p.id);
        return rows.some((s) => V2.rowMatches(s, { family: f.family || '', groups: [], job: f.job || '', specialty: f.specialty || '' }, ctx))
            && (!f.territory || fold(p.territory) === fold(f.territory))
            && (!f.commune || p.city === f.commune);
    }).map((p) => p.id).sort();
}

// ── Pilotage de l'interface ───────────────────────────────────────────────
const results = [];
const verbose = process.argv.includes('--verbose');
const check = (name, ok, detail = '') => { results.push({ name, ok: Boolean(ok), detail }); if (!ok) console.error(`  ✗ ${name} ${detail}`); else if (verbose) console.log(`  ✓ ${name} ${detail}`); };

async function shown(page, mode) {
    await page.waitForFunction(() => document.querySelector('#explorerResults')?.getAttribute('aria-busy') !== 'true');
    await page.waitForTimeout(250);
    return page.evaluate((m) => [...document.querySelectorAll(m === 'annonces' ? '#explorerResults [data-request-id]' : '#explorerResults [data-member-id]')]
        .map((el) => el.getAttribute(m === 'annonces' ? 'data-request-id' : 'data-member-id')).filter((v, i, a) => a.indexOf(v) === i).sort(), mode);
}
const openSheet = async (page) => { await page.locator('#explorerFiltersIcon:visible, #explorerFiltersButton:visible').first().click(); await page.waitForSelector('#explorerFilters[open]'); await page.waitForTimeout(200); };
const closeSheet = async (page) => { await page.locator('#explorerFilterForm button[value="apply"]').click(); await page.waitForTimeout(250); };
let lastStep = '';
const click = async (page, selector) => { lastStep = selector; await page.locator(selector).first().click({ timeout: 6000 }); await page.waitForTimeout(350); };
async function pickDrawer(page, selectId, label) {
    lastStep = `drawer ${selectId} → ${label}`;
    await page.locator(`[data-drawer="${selectId}"] .explorer-drawer-btn`).click({ timeout: 6000 });
    await page.locator(`[data-drawer="${selectId}"] .explorer-drawer-option`, { hasText: label }).first().click({ timeout: 6000 });
    await page.waitForTimeout(350);
}
const url = (page) => new URL(page.url()).searchParams;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

async function scenarioSet(engine, width, mode) {
    const label = `${engine} ${width}px ${mode}`;
    const h = await startHarness({ engine });
    const expected = mode === 'annonces' ? expectedAnnonces : expectedLyanneurs;
    const s = await h.open({ width, height: width < 700 ? 844 : 900, native: width < 700, member: true, path: `results.html?mode=${mode}`,
        waitFor: () => document.querySelector('#explorerResults')?.getAttribute('aria-busy') !== 'true' });
    const page = s.page;
    const expect = async (name, filters) => {
        const got = await shown(page, mode);
        const want = expected(filters);
        check(`${label} · ${name}`, same(got, want), `affiché=${got.length} attendu=${want.length}`);
        return got;
    };
    try {
        await openSheet(page);
        // 1. catégorie seule
        await click(page, '[data-sheet-family="maison"]');
        await expect('catégorie seule (Maison)', { family: 'maison' });
        check(`${label} · URL family=maison`, url(page).get('family') === 'maison');
        // 2. catégorie + sous-catégorie, puis compétence facultative
        await click(page, '[data-sheet-job="plomberie"]');
        await expect('catégorie + sous-catégorie (Plomberie)', { family: 'maison', job: 'plomberie' });
        await click(page, '[data-sheet-specialty="plomberie_fuite"]');
        await expect('compétence (Fuite & recherche de fuite)', { family: 'maison', job: 'plomberie', specialty: 'plomberie_fuite' });
        check(`${label} · fil d'Ariane à trois niveaux`, (await page.locator('.sheet-crumbs li').count()) === 3);
        // 3. retour au niveau précédent
        await click(page, '[data-sheet-crumb="job"]');
        await expect('retour : compétence retirée', { family: 'maison', job: 'plomberie' });
        await click(page, '[data-sheet-crumb="family"]');
        await expect('retour : sous-catégorie retirée', { family: 'maison' });
        check(`${label} · niveau 3 masqué sans sous-catégorie`, (await page.locator('#sheetLevel3').count()) === 0);
        // 4. changement de catégorie : le métier d'avant disparaît
        await click(page, '[data-sheet-job="plomberie"]');
        await click(page, '[data-sheet-family="jardin"]');
        await expect('changement de catégorie (Jardin) sans métier résiduel', { family: 'jardin' });
        check(`${label} · métier retiré de l'URL`, !url(page).get('job'));
        // 5. « Autres » (entrée de Découvrir, sans sous-catégorie du référentiel) : état propre, aucun niveau 2
        await closeSheet(page);
        await page.goto(new URL(`results.html?mode=${mode}&family=autres`, page.url()).href);
        await page.waitForTimeout(1500);
        await expect('catégorie sans sous-catégorie (Autres, par l\'adresse)', { family: 'autres' });
        await openSheet(page);
        check(`${label} · Autres : pas de niveau 2, fil d'Ariane présent`, (await page.locator('#sheetLevel2').count()) === 0 && (await page.locator('.sheet-crumbs li').count()) === 1);
        // 6. effacer
        await click(page, '[data-sheet-action="clear"]');
        const all = await shown(page, mode);
        check(`${label} · Effacer rend toute la liste`, all.length >= expected({}).length, `affiché=${all.length}`);
        check(`${label} · Effacer vide l'URL`, !url(page).get('family') && !url(page).get('job'));
        // 7. recherche dans les sous-catégories (liste longue)
        await click(page, '[data-sheet-family="maison"]');
        await page.fill('#sheetTradeSearch', 'plomb');
        await page.waitForTimeout(250);
        const visibleRows = await page.locator('.sheet-trades:not(.sheet-specialties) .sheet-row:visible').count();
        check(`${label} · recherche dans les sous-catégories`, visibleRows >= 1 && visibleRows <= 3, `lignes=${visibleRows}`);
        await page.fill('#sheetTradeSearch', 'zzzz');
        await page.waitForTimeout(200);
        check(`${label} · recherche sans résultat : message`, await page.locator('.sheet-empty-search:visible').count() === 1);
        await page.fill('#sheetTradeSearch', '');
        // 8. territoire + commune cohérents
        await click(page, '[data-sheet-family="maison"]');
        await pickDrawer(page, 'explorerTerritory', 'Martinique');
        await expect('catégorie + territoire (Martinique)', { family: 'maison', territory: 'Martinique' });
        await pickDrawer(page, 'explorerCommune', 'Le Lamentin');
        await expect('catégorie + territoire + commune (Le Lamentin)', { family: 'maison', territory: 'Martinique', commune: 'Le Lamentin' });
        await pickDrawer(page, 'explorerTerritory', 'Guadeloupe');
        const communeAfter = await page.locator('#explorerCommune').inputValue();
        check(`${label} · changer de territoire retire la commune incompatible`, communeAfter === '', `commune="${communeAfter}"`);
        await expect('changement de territoire (Guadeloupe) sans commune résiduelle', { family: 'maison', territory: 'Guadeloupe' });
        // 9. commune sans territoire : le territoire est retrouvé
        await pickDrawer(page, 'explorerTerritory', 'Tous les territoires');
        await pickDrawer(page, 'explorerCommune', 'Les Abymes');
        const inferred = await page.locator('#explorerTerritory').inputValue();
        check(`${label} · commune choisie : territoire retrouvé`, /guadeloupe/i.test(inferred), `territoire="${inferred}"`);
        await expect('commune seule (Les Abymes)', { family: 'maison', territory: 'Guadeloupe', commune: 'Les Abymes' });
        // 10. le bouton du bas montre le nombre, ne ré-applique rien
        const label10 = (await page.locator('#explorerFilterForm button[value="apply"]').textContent()).trim();
        check(`${label} · bouton « Voir N … »`, /^(Voir \d+|Aucun résultat)/.test(label10), label10);
        await closeSheet(page);
        const afterClose = await shown(page, mode);
        check(`${label} · fermer la feuille ne change pas les résultats`, same(afterClose, expected({ family: 'maison', territory: 'Guadeloupe', commune: 'Les Abymes' })));
        // 11. recherche textuelle combinée (annonces)
        if (mode === 'annonces') {
            await page.evaluate(() => document.querySelector('#explorerFilters')?.open && document.querySelector('#explorerFilters').close());
            await openSheet(page);
            await click(page, '[data-sheet-action="clear"]');
            await pickDrawer(page, 'explorerTerritory', 'Tous les territoires');
            await pickDrawer(page, 'explorerCommune', 'Toutes les communes');
            await closeSheet(page);
            await page.fill('#explorerSearchInput', 'fuite');
            await page.press('#explorerSearchInput', 'Enter');
            await page.waitForTimeout(500);
            const query = await shown(page, mode);
            check(`${label} · recherche textuelle`, same(query, expectedAnnonces({ query: 'fuite' })), `affiché=${query.length}`);
            await openSheet(page);
            await click(page, '[data-sheet-family="maison"]');
            const combo = await shown(page, mode);
            check(`${label} · recherche + catégorie`, same(combo, expectedAnnonces({ query: 'fuite', family: 'maison' })), `affiché=${combo.length}`);
            await click(page, '[data-sheet-family="jardin"]');
            const none = await shown(page, mode);
            check(`${label} · recherche + catégorie sans résultat : état vide`, none.length === 0 && await page.locator('#explorerResults .explorer-state').count() >= 1);
            await closeSheet(page);
            // 12. Liste → Carte → Liste : les filtres suivent
            await page.fill('#explorerSearchInput', '');
            await page.press('#explorerSearchInput', 'Enter');
            await page.waitForTimeout(400);
            await openSheet(page);
            await click(page, '[data-sheet-family="maison"]');
            await closeSheet(page);
            const mapToggle = page.locator('#explorerViewToggle [data-view="map"]');
            if (await mapToggle.isVisible()) {
                await mapToggle.click(); await page.waitForTimeout(900);
                check(`${label} · filtre conservé en passant à la Carte`, url(page).get('family') === 'maison' && url(page).get('view') === 'map');
                await page.locator('#explorerViewToggle [data-view="list"]').click(); await page.waitForTimeout(700);
                const back = await shown(page, mode);
                check(`${label} · filtre conservé au retour sur la Liste`, same(back, expectedAnnonces({ family: 'maison' })), `affiché=${back.length}`);
            }
        }
        // 13. réinitialisation depuis la feuille
        if (!(await page.locator('#explorerFilters[open]').count())) await openSheet(page);
        await click(page, '#explorerReset');
        await page.waitForTimeout(500);
        check(`${label} · Réinitialiser vide tous les filtres`, ![...url(page).keys()].some((k) => ['family', 'job', 'specialty', 'territory', 'commune', 'query'].includes(k)), page.url());
        // 14. navigation aller-retour : on quitte la page, on revient, les filtres mémorisés sont rejoués
        await openSheet(page);
        await click(page, '[data-sheet-family="jardin"]');
        await closeSheet(page);
        await page.goto(new URL('discover.html', page.url()).href); await page.waitForTimeout(800);
        await page.goBack(); await page.waitForTimeout(1200);
        const restored = await shown(page, mode);
        check(`${label} · retour arrière : filtre rejoué depuis l'URL`, same(restored, expected({ family: 'jardin' })), `affiché=${restored.length} url=${page.url().split('?')[1]}`);
        const errors = s.errors.filter((e) => !/Failed to load resource|net::ERR|dicebear|fonts\.g/i.test(String(e)));
        // Message d'information Chromium émis quand une navigation programmée interrompt la transition inter-document : non applicatif.
        const realErrors = errors.filter((e) => !/Transition was aborted because of invalid state/.test(e));
        check(`${label} · aucune erreur console`, realErrors.length === 0, realErrors.slice(0, 2).join(' | '));
    } catch (error) {
        check(`${label} · scénario terminé`, false, `après « ${lastStep} » : ${String(error.message || error).split('\n')[0]}`);
    }
    h.assertIsolated();
    await s.close();
    await h.close();
}

(async () => {
    for (const engine of engines) for (const width of widths) for (const mode of ['annonces', 'lyanneurs']) {
        console.log(`→ ${engine} ${width}px ${mode}`);
        await scenarioSet(engine, width, mode);
    }
    const failed = results.filter((r) => !r.ok);
    console.log(JSON.stringify({ total: results.length, passed: results.length - failed.length, failed: failed.map((f) => `${f.name} ${f.detail}`) }, null, 1));
    process.exit(failed.length ? 1 : 0);
})();
