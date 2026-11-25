'use strict';
/* Annonces et Lyanneurs en mode natif Capacitor (375/390/430), connecté et déconnecté :
 * espace sous l'en-tête, carte Annonce (annonces d'un OWNER à nom long / catégorie longue), barre du bas, safe-areas.
 * Banc hors ligne uniquement (données synthétiques) : node scripts/ui-verify-annonces-native.js [--engines=webkit,chromium] [--shots=dossier] [--measure] */
const fs = require('fs');
const path = require('path');
const fixtures = require('./ui-offline-fixtures');
const { startHarness } = require('./ui-offline-harness');
const arg = (name, fallback) => { const hit = process.argv.find((a) => a.startsWith(`--${name}=`) || a === `--${name}`); return hit ? (hit.split('=')[1] || '1') : fallback; };
const engines = arg('engines', 'webkit,chromium').split(',');
const widths = arg('widths', '375,390,430').split(',').map(Number);
const shots = arg('shots', '');
const measureOnly = Boolean(arg('measure', ''));
// iPhone récent : encoche 59 px en haut, barre d'accueil 34 px en bas (émulés par substitution de env(safe-area-inset-*)).
const SAFE = arg('safe', '1') === '0' ? null : { top: 59, bottom: 34 };
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: Boolean(ok), detail }); if (!ok) console.log(`  ✗ ${name} ${detail}`); };

// Annonces publiées par le membre connecté (OWNER) : nom court + catégorie courte, nom long + catégorie longue.
const ME = fixtures.users.me;
const own = (n, display, category, title) => ({
    id: `aaaaaaa1-0000-4000-8000-0000000001${n}`, requester_id: ME.id, category, title, description: 'Annonce synthétique publiée par le membre connecté.', budget: null, location: 'Le Gosier (971)', urgency: 'NORMAL',
    created_at: new Date(Date.now() - 22 * 3600e3).toISOString(), date_mode: 'FLEXIBLE', scheduled_at: null, price_mode: 'QUOTE', budget_max: null,
    taxonomy_id: null, taxonomy_node_code: null, visibility: 'PUBLIC', status: 'OPEN', safety_status: 'SAFE', target_user_id: null, classification_status: 'UNCLASSIFIED', public_moderation_status: 'approved',
    requester: { display_name: display, avatar_url: null, is_verified: false, is_pro_verified: false, average_rating: null, reviews_count: 0 }
});
const VARIANTS = [{ key: 'nom-court', label: 'nom court', first: 'Yoann', last: 'Danier' }, { key: 'nom-long', label: 'nom long', first: 'Anne-Sophie Marie-Laure', last: 'Chevalier-Montbrun' }];
const OWN_ROWS = [
    own('01', 'Yoann.D', 'Mécanique automobile', 'Fuite d’eau voiture'),
    own('02', 'Jean-Baptiste Marlin-Dorval-Lauret', 'Rénovation, électricité, plomberie et petits travaux de finition pour appartement ancien', 'Rénovation complète de ma maison avec une très longue description du besoin')
];
for (const row of OWN_ROWS) { fixtures.publicRequests.unshift(row); fixtures.tables.requests.unshift(row); }

const ANN = { path: 'results.html?mode=annonces', waitFor: () => document.querySelector('#explorerResults')?.getAttribute('aria-busy') !== 'true' && document.querySelector('.explorer-annonce-compact') };
const LYA = { path: 'results.html?mode=lyanneurs', waitFor: () => document.querySelector('#explorerResults')?.getAttribute('aria-busy') !== 'true' };

(async () => {
    for (const engine of engines) {
        const harness = await startHarness({ engine, safeArea: SAFE });
        try {
            for (const [member, variant] of [[true, VARIANTS[0]], [true, VARIANTS[1]], [false, null]]) {
                if (variant) {
                    const profile = fixtures.tables.public_profiles.find((p) => p.id === ME.id);
                    profile.first_name = variant.first; profile.last_name = variant.last;
                }
                for (const width of widths) {
                    for (const [screen, cfg] of [['annonces', ANN], ['lyanneurs', LYA]]) {
                        const tag = `${engine} ${width}px natif ${member ? 'connecté (' + variant.label + ')' : 'déconnecté'} ${screen}`;
                        const s = await harness.open({ width, native: true, member, path: cfg.path, waitFor: cfg.waitFor });
                        await s.page.evaluate(() => document.fonts && document.fonts.ready);
                        await s.page.waitForTimeout(500);
                        const m = await s.page.evaluate(() => {
                            const rect = (sel) => { const n = document.querySelector(sel); if (!n) return null; const b = n.getBoundingClientRect(); return { top: Math.round(b.top), bottom: Math.round(b.bottom), height: Math.round(b.height), left: Math.round(b.left), right: Math.round(b.right) }; };
                            const appHeader = document.querySelector('.mobile-header, #mobileHeader, .app-header, nav.navbar, .navbar, .native-header, #navbar, body > header');
                            const header = appHeader ? (() => { const b = appHeader.getBoundingClientRect(); return { top: Math.round(b.top), bottom: Math.round(b.bottom), height: Math.round(b.height), left: Math.round(b.left), right: Math.round(b.right), el: appHeader.tagName.toLowerCase() + (appHeader.id ? '#' + appHeader.id : '') + '.' + String(appHeader.className).trim().split(/\s+/).slice(0, 3).join('.') }; })() : null;
                            const hero = document.querySelector('main#explorer > header.lyann-universe-header');
                            const heroB = hero ? hero.getBoundingClientRect() : null;
                            const photoEl = [...document.querySelectorAll('main#explorer .results-v3-photo')].find((n) => getComputedStyle(n).display !== 'none');
                            const photo = photoEl ? (() => { const b = photoEl.getBoundingClientRect(); const c = getComputedStyle(photoEl); return { w: b.width, h: b.height, nw: photoEl.naturalWidth, nh: photoEl.naturalHeight, fit: c.objectFit, pos: c.objectPosition }; })() : null;
                            const main = document.querySelector('main#explorer') || document.querySelector('main');
                            const cs = (n) => { const c = getComputedStyle(n); return { pt: c.paddingTop, mt: c.marginTop }; };
                            const chain = []; for (let n = hero; n && n !== document.body.parentElement; n = n.parentElement) { const b = n.getBoundingClientRect(); const c = getComputedStyle(n); chain.push({ el: n.tagName.toLowerCase() + (n.id ? '#' + n.id : '') + (n.className && typeof n.className === 'string' ? '.' + n.className.trim().split(/\s+/).slice(0, 3).join('.') : ''), top: Math.round(b.top), pt: c.paddingTop, mt: c.marginTop, pos: c.position }); }
                            const nav = document.querySelector('.mobile-bottom-nav');
                            const navB = nav ? nav.getBoundingClientRect() : null;
                            const cards = [...document.querySelectorAll('.explorer-annonce-compact')].map((card) => {
                                const cr = card.getBoundingClientRect();
                                const name = card.querySelector('.explorer-person-name');
                                const nb = name ? name.getBoundingClientRect() : null;
                                const pill = card.querySelector('.explorer-annonce-taxonomy');
                                const pb = pill ? pill.getBoundingClientRect() : null;
                                const media = card.querySelector('.explorer-annonce-media');
                                const mb = media ? media.getBoundingClientRect() : null;
                                const fav = card.querySelector('.explorer-annonce-top > .btn-fav-toggle, .explorer-annonce-top > .lyann-favorite-btn');
                                const fb = fav ? fav.getBoundingClientRect() : null;
                                const lh = name ? parseFloat(getComputedStyle(name).lineHeight) : 16;
                                const title = card.querySelector('.explorer-annonce-title'); const tb = title ? title.getBoundingClientRect() : null;
                                const loc = card.querySelector('.explorer-fact-location'); const price = card.querySelector('.explorer-fact-price'); const date = card.querySelector('.explorer-fact-date');
                                const lb = loc ? loc.getBoundingClientRect() : null; const prb = price ? price.getBoundingClientRect() : null; const db = date ? date.getBoundingClientRect() : null;
                                const buttons = [...card.querySelectorAll('.explorer-annonce-actions a, .explorer-annonce-actions button, .explorer-card-actions a, .explorer-card-actions button')].map((b) => b.textContent.trim()).filter(Boolean);
                                const pillClipped = pill ? pill.scrollWidth > pill.clientWidth + 1 : false;
                                return { name: name ? name.textContent.trim() : '', pillText: pill ? pill.textContent.trim() : '', cardH: Math.round(cr.height), cardW: Math.round(cr.width), nameW: nb ? Math.round(nb.width) : 0, nameLines: nb ? Math.round(nb.height / lh) : 0, pillW: pb ? Math.round(pb.width) : 0, pillH: pb ? Math.round(pb.height) : 0, mediaLeft: mb ? Math.round(mb.left - cr.left) : null, pillRight: pb ? Math.round(cr.right - pb.right) : null, favRight: fb ? Math.round(cr.right - fb.right) : null, favW: fb ? Math.round(fb.width) : 0, nameLeftOfPill: nb && pb ? (nb.right <= pb.left + 1 || nb.bottom <= pb.top + 1) : true, ownBadge: Boolean(card.querySelector('.explorer-annonce-own')), titleW: tb ? Math.round(tb.width) : 0, locTop: lb ? Math.round(lb.top) : null, priceTop: prb ? Math.round(prb.top) : null, priceRight: prb ? Math.round(cr.right - prb.right) : null, dateTop: db ? Math.round(db.top) : null, dateLeft: db && lb ? Math.round(db.left - lb.left) : null, buttons, pillClipped, pillOneLine: pb ? pb.height <= 34 : true, top: card.querySelector('.explorer-annonce-top').className };
                            });
                            const people = [...document.querySelectorAll('.explorer-card .explorer-person-name')].map((n) => ({ w: Math.round(n.getBoundingClientRect().width), t: n.textContent.trim() }));
                            const peopleCards = [...document.querySelectorAll('.explorer-card')].map((n) => Math.round(n.getBoundingClientRect().height));
                            return { photo, people, peopleCards, header, heroTop: heroB ? Math.round(heroB.top) : null, heroH: heroB ? Math.round(heroB.height) : null, heroClass: hero ? hero.className : null, chain: chain.slice(0, 6), mainPt: main ? cs(main).pt : null, nav: navB ? { top: Math.round(navB.top), bottom: Math.round(navB.bottom), height: Math.round(navB.height) } : null, innerH: innerHeight, overflow: document.documentElement.scrollWidth - innerWidth, cards, bodyClass: document.body.className.slice(0, 160), safeTop: getComputedStyle(document.documentElement).getPropertyValue('--safe-area-top') || '', navText: nav ? nav.textContent.replace(/\s+/g, ' ').trim() : '' };
                        });
                        if (measureOnly) console.log(tag, JSON.stringify({ header: m.header, heroTop: m.heroTop, heroClass: m.heroClass, gap: m.header && m.heroTop != null ? m.heroTop - m.header.bottom : null, chain: m.chain, cards: m.cards.slice(0, 3).map((c) => ({ name: c.name, nameW: c.nameW, nameLines: c.nameLines, cardH: c.cardH, pillW: c.pillW, top: c.top })) }));
                        if (shots) {
                            const dir = path.join(shots, String(width), `${engine}-${member ? 'connecte-' + variant.key : 'deconnecte'}`);
                            fs.mkdirSync(dir, { recursive: true });
                            await s.page.screenshot({ path: path.join(dir, `${screen}-haut.png`) });
                            if (screen === 'annonces' && member) {
                                const c = s.page.locator('.explorer-annonce-compact', { hasText: 'Mécanique automobile' }).first(); await c.scrollIntoViewIfNeeded(); await s.page.evaluate(() => window.scrollBy(0, -170));
                                await s.page.screenshot({ path: path.join(dir, `${screen}-cartes-owner.png`) });
                            }
                        }
                        if (!measureOnly) {
                            // Photo du bandeau : ENTIÈRE. Les proportions affichées sont celles du fichier (aucune hauteur fixe, aucun recadrage).
                            check(`${tag} : photo du bandeau entière (proportions du fichier)`, m.photo && m.photo.nw > 0 && Math.abs(m.photo.w / m.photo.h - m.photo.nw / m.photo.nh) < 0.02, m.photo);
                            check(`${tag} : photo du bandeau pleine largeur (≥ 40 % de la largeur en hauteur)`, m.photo && m.photo.h >= m.photo.w * 0.4, m.photo);
                            if (m.header && m.heroTop != null) {
                                const gap = m.heroTop - m.header.bottom;
                                check(`${tag} : bandeau directement sous l'en-tête (écart ≤ 16 px)`, gap >= 0 && gap <= 16, `écart=${gap}`);
                            }
                            check(`${tag} : pas de débordement horizontal`, m.overflow <= 0, String(m.overflow));
                            if (m.nav) check(`${tag} : barre du bas collée au bas (fin ≥ hauteur − 1)`, m.nav.bottom >= m.innerH - 1, JSON.stringify(m.nav));
                            if (screen === 'annonces') {
                                check(`${tag} : cartes présentes`, m.cards.length > 0, String(m.cards.length));
                                for (const c of m.cards) {
                                    const label = `${tag} · « ${c.name} »`;
                                    check(`${label} : nom lisible horizontalement (≥ 60 px, ≤ 4 lignes)`, c.nameW >= 60 && c.nameLines <= 4, JSON.stringify({ w: c.nameW, lines: c.nameLines }));
                                    check(`${label} : hauteur de carte normale (≤ 340 px ; défaut corrigé : 375 à 565 px)`, c.cardH <= 340, String(c.cardH));
                                    check(`${label} : avatar à gauche`, c.mediaLeft != null && c.mediaLeft <= 20, String(c.mediaLeft));
                                    check(`${label} : favori dans la carte, taille normale`, c.favW >= 16 && c.favW <= 48 && c.favRight != null && c.favRight >= 0 && c.favRight <= 24, JSON.stringify({ w: c.favW, right: c.favRight }));
                                    check(`${label} : catégorie compacte à droite (≤ 40 % de la carte, une ligne), sans chevaucher le nom`, c.nameLeftOfPill && c.pillOneLine && c.pillW <= Math.round(c.cardW * 0.4) + 1, JSON.stringify({ pillW: c.pillW, pillH: c.pillH, cardW: c.cardW }));
                                    check(`${label} : titre sur toute la largeur`, c.titleW >= c.cardW - 40, JSON.stringify({ title: c.titleW, card: c.cardW }));
                                    check(`${label} : localisation et prix sur la même ligne, prix à droite, date dessous`, c.locTop != null && c.priceTop != null && Math.abs(c.locTop - c.priceTop) <= 4 && c.priceRight <= 24 && (c.dateTop == null || c.dateTop > c.locTop), JSON.stringify({ loc: c.locTop, price: c.priceTop, priceRight: c.priceRight, date: c.dateTop }));
                                }
                                if (member) {
                                    const mine = m.cards.filter((c) => c.ownBadge);
                                    check(`${tag} : annonces du membre connecté (nom court, nom long) avec la pastille « Votre annonce »`, mine.length >= 2, JSON.stringify(mine.map((c) => [c.name, c.pillText.slice(0, 20)])));
                                    check(`${tag} : annonce du membre, catégorie longue : terminée par « … » sans élargir la carte`, mine.some((c) => c.pillText.length > 40 && c.pillClipped && c.pillW <= Math.round(c.cardW * 0.4) + 1), JSON.stringify(mine.map((c) => [c.pillText.length, c.pillClipped, c.pillW])));
                                }
                            }
                            if (screen === 'lyanneurs') {
                                check(`${tag} : fiches Lyanneurs, noms lisibles et cartes de hauteur normale`, m.people.every((p) => p.w >= 40) && m.peopleCards.every((h) => h <= 360), JSON.stringify({ people: m.people.slice(0, 4), heights: m.peopleCards.slice(0, 6) }));
                            }
                        }
                        check(`${tag} : aucune erreur console`, !s.errors.filter((e) => !/Transition was aborted/.test(e)).length, s.errors.slice(0, 2).join(' | '));
                        await s.close();
                    }
                }
            }
        } finally { await harness.close(); }
    }
    const failed = results.filter((r) => !r.ok);
    console.log(JSON.stringify({ total: results.length, passed: results.length - failed.length, failed: failed.map((f) => f.name) }, null, 1));
    process.exit(failed.length && !measureOnly ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
