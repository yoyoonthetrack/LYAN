'use strict';
/* Cartes saisonnières de Découvrir : visibles dans leur fenêtre de dates, section masquée sans trou après leur fin.
 * Banc hors ligne uniquement (aucune donnée hébergée) : node scripts/ui-verify-seasonal.js [--engines=webkit,chromium] */
const { startHarness } = require('./ui-offline-harness');
const arg = (name, fallback) => { const hit = process.argv.find((a) => a.startsWith(`--${name}=`)); return hit ? hit.split('=')[1] : fallback; };
const engines = arg('engines', 'webkit,chromium').split(',');
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: Boolean(ok), detail }); console.log(`  ${ok ? '✓' : '✗'} ${name} ${detail}`); };

(async () => {
    for (const engine of engines) {
        const harness = await startHarness({ engine });
        try {
            for (const [label, fakeNow, expectVisible] of [['dans la fenêtre (23 nov. 2026)', null, true], ['après la fin (28 déc. 2026)', '2026-12-28T12:00:00-04:00', false], ['avant le début (1 nov. 2026)', '2026-11-01T12:00:00-04:00', false]]) {
                for (const width of [390, 1280]) {
                    const s = await harness.open({ width, member: true, fakeNow, waitFor: () => document.querySelector('#discoverNeeds')?.getAttribute('aria-busy') !== 'true' });
                    const state = await s.page.evaluate(() => {
                        const section = document.getElementById('discoverHighlights');
                        const box = section.getBoundingClientRect();
                        const main = document.querySelector('main#discover');
                        const heads = [...document.querySelectorAll('.discover-section-title')].map((n) => n.textContent.trim());
                        return { hidden: section.hidden, height: Math.round(box.height), cards: section.querySelectorAll('.discover-highlight, [class*="highlight-card"], article').length, heads, overflow: document.documentElement.scrollWidth - window.innerWidth, mainGap: main ? 0 : null };
                    });
                    const visible = !state.hidden && state.height > 0;
                    check(`${engine} ${width}px ${label} : section ${expectVisible ? 'visible' : 'masquée sans espace'}`, visible === expectVisible && (expectVisible || state.height === 0), JSON.stringify({ hidden: state.hidden, height: state.height, cards: state.cards }));
                    check(`${engine} ${width}px ${label} : pas de débordement horizontal`, state.overflow <= 0, `overflow=${state.overflow}`);
                    check(`${engine} ${width}px ${label} : aucune erreur console`, !s.errors.filter((e) => !/Transition was aborted/.test(e)).length, s.errors.slice(0, 2).join(' | '));
                    await s.close();
                }
            }
        } finally { await harness.close(); }
    }
    const failed = results.filter((r) => !r.ok);
    console.log(JSON.stringify({ total: results.length, passed: results.length - failed.length, failed: failed.map((f) => f.name) }, null, 1));
    process.exit(failed.length ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
