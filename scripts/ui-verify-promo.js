'use strict';
/* Carte promotionnelle de Découvrir : composants, lien, tactile/clavier, Web et mobile (natif).
 * Banc hors ligne uniquement : node scripts/ui-verify-promo.js [--engines=webkit,chromium] */
const { startHarness } = require('./ui-offline-harness');
const arg = (name, fallback) => { const hit = process.argv.find((a) => a.startsWith(`--${name}=`)); return hit ? hit.split('=')[1] : fallback; };
const engines = arg('engines', 'webkit,chromium').split(',');
const widths = arg('widths', '320,375,390,430,768,1280,1920').split(',').map(Number);
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: Boolean(ok), detail }); if (!ok) console.log(`  ✗ ${name} ${detail}`); };

(async () => {
    for (const engine of engines) {
        const harness = await startHarness({ engine });
        try {
            for (const native of [false, true]) {
                for (const width of widths) {
                    const tag = `${engine} ${native ? 'app' : 'web'} ${width}px`;
                    const s = await harness.open({ width, native, member: true, waitFor: () => document.querySelector('#discoverNeeds')?.getAttribute('aria-busy') !== 'true' });
                    const info = await s.page.evaluate(() => {
                        const a = document.querySelector('a.discover-map-promo');
                        if (!a) return null;
                        a.scrollIntoView({ block: 'center' });
                        const r = a.getBoundingClientRect();
                        const img = a.querySelector('.discover-map-promo-art');
                        const cta = a.querySelector('.discover-map-promo-cta');
                        const title = a.querySelector('.discover-map-promo-title');
                        const desc = a.querySelector('.discover-map-promo-desc');
                        const cr = cta.getBoundingClientRect();
                        const clipped = [title, desc, cta].some((n) => { const b = n.getBoundingClientRect(); return b.left < r.left - 1 || b.right > r.right + 1 || b.top < r.top - 1 || b.bottom > r.bottom + 1; });
                        const nav = document.querySelector('.bottom-nav, nav.mobile-nav, #bottomNav, .app-tabbar');
                        const navTop = nav && getComputedStyle(nav).display !== 'none' ? nav.getBoundingClientRect().top : null;
                        return {
                            href: a.getAttribute('href'), label: a.getAttribute('aria-labelledby'), desc: a.getAttribute('aria-describedby'),
                            title: title.textContent.trim(), ctaText: cta.textContent.trim().replace(/\s+/g, ' '),
                            imgLoaded: img.complete && img.naturalWidth > 0, imgAlt: img.getAttribute('alt'),
                            ctaH: Math.round(cr.height), cardH: Math.round(r.height), clipped, keys: a.querySelectorAll('.discover-map-promo-key').length,
                            overflow: document.documentElement.scrollWidth - window.innerWidth, navTop, ctaBottom: Math.round(cr.bottom)
                        };
                    });
                    check(`${tag} : carte présente`, info);
                    if (info) {
                        check(`${tag} : lien vers la carte des annonces`, info.href === 'results.html?mode=annonces&view=map', info.href);
                        check(`${tag} : nom accessible + description`, info.label === 'discoverMapTitle' && info.desc === 'discoverMapDesc' && /activités près de chez vous/.test(info.title));
                        check(`${tag} : illustration chargée et décorative`, info.imgLoaded && info.imgAlt === '');
                        check(`${tag} : bouton « Explorer la carte » visible et tactile (≥ 40 px)`, /Explorer la carte/.test(info.ctaText) && info.ctaH >= 40, `h=${info.ctaH}`);
                        check(`${tag} : légende de 4 catégories`, info.keys === 4, String(info.keys));
                        check(`${tag} : texte et bouton contenus dans la carte`, !info.clipped);
                        check(`${tag} : pas de débordement horizontal`, info.overflow <= 0, String(info.overflow));
                        if (info.navTop != null) check(`${tag} : bouton non masqué par la navigation du bas`, info.ctaBottom <= info.navTop + 1, `${info.ctaBottom}/${info.navTop}`);
                    }
                    check(`${tag} : aucune erreur console`, !s.errors.filter((e) => !/Transition was aborted/.test(e)).length, s.errors.slice(0, 2).join(' | '));
                    await s.close();
                }
                // Navigation : clic sur la carte (zone illustration) puis sur le bouton, et clavier.
                for (const width of [390, 1280]) {
                    const tag = `${engine} ${native ? 'app' : 'web'} ${width}px`;
                    for (const how of ['bouton', 'illustration', 'clavier']) {
                        const s = await harness.open({ width, native, member: true, waitFor: () => document.querySelector('#discoverNeeds')?.getAttribute('aria-busy') !== 'true' });
                        const link = s.page.locator('a.discover-map-promo');
                        await link.scrollIntoViewIfNeeded();
                        const nav = s.page.waitForURL(/results\.html\?.*view=map/, { timeout: 8000 }).then(() => true, () => false);
                        if (how === 'bouton') await link.locator('.discover-map-promo-cta').click();
                        else if (how === 'illustration') { const b = await link.boundingBox(); await s.page.mouse.click(b.x + b.width * 0.5, b.y + b.height * 0.25); }
                        else { await link.focus(); await s.page.keyboard.press('Enter'); }
                        const ok = await nav;
                        const url = new URL(s.page.url());
                        check(`${tag} : ${how} → carte des annonces`, ok && url.searchParams.get('mode') === 'annonces' && url.searchParams.get('view') === 'map', s.page.url());
                        if (ok) {
                            await s.page.waitForTimeout(600);
                            const landed = await s.page.evaluate(() => ({ title: document.title, overflow: document.documentElement.scrollWidth - window.innerWidth, hasMapHost: Boolean(document.getElementById('explorerMap')) }));
                            check(`${tag} : ${how} → page d'arrivée sans débordement`, landed.overflow <= 0 && landed.hasMapHost, JSON.stringify(landed));
                        }
                        await s.close();
                    }
                }
            }
        } finally { await harness.close(); }
    }
    const failed = results.filter((r) => !r.ok);
    console.log(JSON.stringify({ total: results.length, passed: results.length - failed.length, failed: failed.map((f) => f.name) }, null, 1));
    process.exit(failed.length ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
