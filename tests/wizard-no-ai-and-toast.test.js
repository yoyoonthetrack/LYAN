'use strict';

// 1. Sans service IA (/v1/* répond 404 dans le banc, 503 en QA) : le titre reprend les mots de l'auteur et le dit, la catégorie reste
//    « Autre / Je ne trouve pas · Demande libre », jamais une catégorie inventée.
// 2. Un toast reste entièrement lisible au-dessus de la barre du bas (navigation native ou pied d'une fenêtre).
// WebKit ici n'est pas un iPhone physique.

const test = require('node:test');
const assert = require('node:assert/strict');
let playwright = null;
try { playwright = require('playwright'); } catch (_) { /* absent */ }
const SKIP = playwright ? false : 'Playwright absent';

for (const engine of ['chromium', 'webkit']) {
    test(`sans service IA et toast au-dessus des barres (${engine})`, { skip: SKIP, timeout: 120000 }, async (t) => {
        const { startHarness } = require('../scripts/ui-offline-harness');
        const harness = await startHarness({ engine, mobile: true });
        t.after(() => harness.close());
        const session = await harness.open({ width: 390, height: 844, native: true, platform: 'ios', member: true, path: 'discover.html', settle: 3000 });
        const page = session.page;

        await t.test('titre issu des mots de l\'auteur et annoncé comme tel ; catégorie non classée, jamais inventée', async () => {
            await page.evaluate(() => window.openLyannWizard());
            await page.waitForTimeout(1000);
            await page.fill('#wizardDescInput', 'Besoin d\'aide pour un truc particulier chez moi, je ne sais pas comment le décrire');
            await page.locator('#wizardBtnNext').click();
            await page.waitForFunction(() => document.getElementById('ai-classification-banner'), null, { timeout: 15000 });
            const seen = await page.evaluate(() => ({
                status: document.getElementById('wizardTitleStatus')?.innerText || '',
                banner: document.getElementById('ai-classification-banner')?.innerText.replace(/\s+/g, ' ') || '',
                domain: document.getElementById('wizardDomain')?.value,
                category: document.getElementById('wizardCategory')?.value,
                title: document.getElementById('wizardTitleInput')?.value || ''
            }));
            assert.match(seen.status, /indisponibles\. Ce titre reprend vos mots/);
            assert.match(seen.banner, /Catégorie à préciser/);
            assert.match(seen.banner, /Autre besoin · Demande à classer/);
            assert.equal(seen.domain, 'Autres Besoins');
            assert.equal(seen.category, 'Autre / Je ne trouve pas');
            assert.ok(seen.title.length >= 3 && 'besoin d\'aide pour un truc particulier chez moi, je ne sais pas comment le décrire'.includes(seen.title.toLowerCase().replace(/…$/, '').slice(0, 20)), 'le titre vient du texte saisi');
        });

        await t.test('toast : au-dessus de la barre de navigation puis au-dessus d\'un pied de fenêtre', async () => {
            await page.goto(`${harness.origin}/discover.html`, { waitUntil: 'domcontentloaded' });
            await page.waitForTimeout(2500);
            const measure = () => page.evaluate(() => {
                const toast = document.querySelector('#lyanToastContainer > div:last-child');
                const rect = toast.getBoundingClientRect();
                const nav = document.querySelector('.mobile-bottom-nav');
                const navTop = nav && nav.getClientRects().length ? nav.getBoundingClientRect().top : window.innerHeight;
                const footer = document.getElementById('qaSyntheticFooter');
                const footerTop = footer ? footer.getBoundingClientRect().top : window.innerHeight;
                return { bottom: rect.bottom, top: rect.top, navTop, footerTop, height: window.innerHeight };
            });
            await page.evaluate(() => window.lyannToast('Votre annonce a été envoyée et attend sa validation.', 'success'));
            await page.waitForTimeout(500);
            const onNav = await measure();
            assert.ok(onNav.bottom <= onNav.navTop - 4, `toast (${onNav.bottom}) au-dessus de la navigation (${onNav.navTop})`);
            assert.ok(onNav.top >= 0);

            await page.evaluate(() => {
                const overlay = document.createElement('div');
                overlay.className = 'modal-overlay active';
                overlay.style.cssText = 'position:fixed;left:0;right:0;top:0;bottom:0;z-index:100;display:flex;flex-direction:column;justify-content:flex-end;align-items:stretch;pointer-events:none;opacity:1;transform:none;';
                overlay.innerHTML = '<div id="qaSyntheticFooter" class="modal-footer" style="position:fixed;left:0;right:0;bottom:0;height:150px;background:#fff;padding:16px;pointer-events:none;">Pied de fenêtre</div>';
                document.body.appendChild(overlay);
            });
            await page.evaluate(() => window.lyannToast('Deuxième message', 'success'));
            await page.waitForTimeout(500);
            const onFooter = await measure();
            assert.ok(onFooter.bottom <= onFooter.footerTop - 4, `toast (${onFooter.bottom}) au-dessus du pied de fenêtre (${onFooter.footerTop})`);
            assert.deepEqual(session.errors, []);
        });
    });
}
