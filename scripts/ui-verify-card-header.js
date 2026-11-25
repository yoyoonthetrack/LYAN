'use strict';
/* En-tête des cartes Annonces : nom d'auteur jamais coupé par « … », « Votre annonce » entier, catégorie compacte à droite (ellipse si trop longue), favori visible, sans débordement.
 * Banc hors ligne uniquement : node scripts/ui-verify-card-header.js [--engines=webkit,chromium] [--shots=dossier] */
const fs = require('fs');
const path = require('path');
const { startHarness } = require('./ui-offline-harness');
const arg = (name, fallback) => { const hit = process.argv.find((a) => a.startsWith(`--${name}=`) || a === `--${name}`); return hit ? (hit.split('=')[1] || '1') : fallback; };
const engines = arg('engines', 'webkit,chromium').split(',');
const widths = arg('widths', '320,375,390,430,768,1280').split(',').map(Number);
const shots = arg('shots', '');
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: Boolean(ok), detail }); if (!ok) console.log(`  ✗ ${name} ${detail}`); };

const STRESS = [
    { label: 'cas signalé (Yoann D., catégorie courte, annonce à moi)', name: 'Yoann D.', category: 'Mécanique automobile', own: true, age: 'il y a 22 h' },
    { label: 'prénom composé + annonce à moi', name: 'Jean-Baptiste M.', category: 'Plomberie', own: true, age: 'il y a 3 jours' },
    { label: 'catégorie très longue (ellipse)', name: 'Marie L.', category: 'Rénovation, électricité, plomberie et petits travaux de finition pour appartement ancien', own: false, age: 'il y a 1 h' },
    { label: 'prénom composé + catégorie longue + à moi', name: 'Anne-Sophie C.', category: 'Beauté, coiffure et bien-être à domicile', own: true, age: 'il y a 12 jours' }
];

(async () => {
    for (const engine of engines) {
        const harness = await startHarness({ engine });
        try {
            for (const width of widths) {
                const s = await harness.open({ width, member: true, path: 'results.html?mode=annonces', waitFor: () => document.querySelector('#explorerResults')?.getAttribute('aria-busy') !== 'true' && document.querySelector('.explorer-annonce-compact') });
                const tag = `${engine} ${width}px`;
                await s.page.evaluate(() => document.fonts && document.fonts.ready);
                await s.page.waitForTimeout(400);
                // 1. Données du banc : aucune carte réelle n'a d'en-tête coupé ou débordant.
                const real = await s.page.evaluate(() => [...document.querySelectorAll('.explorer-annonce-compact')].map((card) => {
                    const cr = card.getBoundingClientRect();
                    const name = card.querySelector('.explorer-person-name');
                    const tagEl = card.querySelector('.explorer-annonce-taxonomy');
                    const clippedWidth = (n) => n && n.scrollWidth > n.clientWidth + 1;
                    const lines = (n) => { if (!n) return 0; const cs = getComputedStyle(n); const pad = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) + parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth); return Math.round((n.getBoundingClientRect().height - pad) / parseFloat(cs.lineHeight)); };
                    const inside = [...card.querySelectorAll('.explorer-annonce-top > *')].every((n) => { const b = n.getBoundingClientRect(); return b.right <= cr.right + 1 && b.left >= cr.left - 1; });
                    return { nameClippedW: clippedWidth(name), nameLines: lines(name), tagClippedW: clippedWidth(tagEl), inside, text: name.textContent.trim(), ellipsis: getComputedStyle(name).textOverflow === 'ellipsis' };
                }));
                check(`${tag} : cartes du banc présentes`, real.length > 0, String(real.length));
                check(`${tag} : aucun nom d'auteur coupé horizontalement`, real.every((c) => !c.nameClippedW), JSON.stringify(real.filter((c) => c.nameClippedW).map((c) => c.text)));
                check(`${tag} : nom d'auteur sans « … »`, real.every((c) => !c.ellipsis));
                check(`${tag} : en-tête contenu dans la carte`, real.every((c) => c.inside));
                check(`${tag} : nom sur 3 lignes au plus`, real.every((c) => c.nameLines <= 3), JSON.stringify(real.map((c) => c.nameLines)));
                // 2. Cas limites rejoués dans le vrai rendu : on remplace les textes de la première carte, sans toucher à la structure.
                for (const [i, c] of STRESS.entries()) {
                    const m = await s.page.evaluate((c) => {
                        const card = document.querySelector('.explorer-annonce-compact');
                        const name = card.querySelector('.explorer-person-name');
                        const byline = card.querySelector('.explorer-annonce-byline');
                        const pill = card.querySelector('.explorer-annonce-taxonomy');
                        name.textContent = c.name;
                        pill.textContent = c.category;
                        byline.querySelectorAll('.explorer-annonce-own').forEach((n) => n.remove());
                        if (c.own) { const own = document.createElement('span'); own.className = 'explorer-annonce-own'; own.textContent = 'Votre annonce'; byline.prepend(own); }
                        const ownEl = byline.querySelector('.explorer-annonce-own');
                        const ownOk = !ownEl || (ownEl.getBoundingClientRect().right <= byline.getBoundingClientRect().right + 1 && ownEl.scrollWidth <= ownEl.clientWidth + 1);
                        const pillBox = pill.getBoundingClientRect();
                        const noOverlap = !ownEl || ownEl.getBoundingClientRect().right <= pillBox.left + 1 || ownEl.getBoundingClientRect().bottom <= pillBox.top + 1;
                        const age = byline.querySelector('.explorer-annonce-age'); if (age) age.textContent = c.age;
                        const cr = card.getBoundingClientRect();
                        const fav = card.querySelector('.explorer-annonce-top > .btn-fav-toggle, .explorer-annonce-top > .lyann-favorite-btn');
                        const L = (n) => { const cs = getComputedStyle(n); const pad = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) + parseFloat(cs.borderTopWidth) + parseFloat(cs.borderBottomWidth); return Math.round((n.getBoundingClientRect().height - pad) / parseFloat(cs.lineHeight)); };
                        const nameFull = name.scrollHeight <= name.clientHeight + 1;
                        const pillW = pill.getBoundingClientRect().width;
                        const pillFull = pill.scrollHeight <= pill.clientHeight + 1;
                        const parts = [...card.querySelectorAll('.explorer-annonce-top > *')].map((n) => n.getBoundingClientRect());
                        const favBox = fav ? fav.getBoundingClientRect() : null;
                        return { pillW, cardW: cr.width, nameLines: L(name), pillLines: L(pill), nameFull, pillFull, overflow: document.documentElement.scrollWidth - innerWidth, inside: parts.every((b) => b.right <= cr.right + 1 && b.left >= cr.left - 1), favVisible: !favBox || (favBox.right <= cr.right && favBox.width >= 16), ownOk, noOverlap, ownShown: c.own ? Boolean(byline.querySelector('.explorer-annonce-own')) && !name.textContent.includes('Votre annonce') : true, byline: byline.textContent.replace(/\s+/g, ' ').trim(), cardH: Math.round(cr.height) };
                    }, c);
                    check(`${tag} · ${c.label} : nom entier visible`, m.nameFull && m.nameLines <= 3, JSON.stringify({ lines: m.nameLines, full: m.nameFull }));
                    check(`${tag} · ${c.label} : catégorie compacte à droite (une ligne, ≤ 40 % de la carte)`, m.pillLines <= 1 && (width <= 360 || m.pillW <= m.cardW * 0.4 + 1), JSON.stringify({ lines: m.pillLines, w: Math.round(m.pillW), card: Math.round(m.cardW) }));
                    check(`${tag} · ${c.label} : « Votre annonce » séparé du nom`, m.ownShown, m.byline);
                    check(`${tag} · ${c.label} : « Votre annonce » entier, sans chevaucher la catégorie`, m.ownOk && m.noOverlap, JSON.stringify({ ownOk: m.ownOk, noOverlap: m.noOverlap }));
                    check(`${tag} · ${c.label} : en-tête et favori dans la carte, sans débordement`, m.inside && m.favVisible && m.overflow <= 0, JSON.stringify({ inside: m.inside, fav: m.favVisible, overflow: m.overflow }));
                    if (shots && i === 0 && [375, 390].includes(width)) {
                        fs.mkdirSync(shots, { recursive: true });
                        const card = s.page.locator('.explorer-annonce-compact').first();
                        await card.scrollIntoViewIfNeeded();
                        await card.screenshot({ path: path.join(shots, `${engine}-${width}-entete-annonce.png`) });
                    }
                }
                check(`${tag} : aucune erreur console`, !s.errors.filter((e) => !/Transition was aborted/.test(e)).length, s.errors.slice(0, 2).join(' | '));
                await s.close();
            }
        } finally { await harness.close(); }
    }
    const failed = results.filter((r) => !r.ok);
    console.log(JSON.stringify({ total: results.length, passed: results.length - failed.length, failed: failed.map((f) => f.name) }, null, 1));
    process.exit(failed.length ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
