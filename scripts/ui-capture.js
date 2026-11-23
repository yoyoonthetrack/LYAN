#!/usr/bin/env node
'use strict';
/*
 * Captures du banc visuel hors ligne (données synthétiques, aucun projet hébergé).
 *   node scripts/ui-capture.js --out=artifacts/ui-refonte/before [--widths=375,390,430,1280] [--screens=discover,...] [--member] [--native] [--engine=webkit] [--scrollto=<sélecteur>] [--click=<sel>|<sel>] [--tag=<suffixe>] [--full]
 */
const fs = require('fs');
const path = require('path');
const { startHarness } = require('./ui-offline-harness');

const arg = (name, def) => { const hit = process.argv.slice(2).find((a) => a.startsWith(`--${name}=`)); return hit ? hit.split('=').slice(1).join('=') : def; };
const flag = (name) => process.argv.slice(2).includes(`--${name}`);
const out = path.resolve(arg('out', 'artifacts/ui-refonte/before'));
const widths = arg('widths', '390').split(',').map(Number);
const engine = arg('engine', 'webkit');
const screens = arg('screens', 'discover').split(',');
const scrollTo = arg('scrollto', '');
const clicks = arg('click', '').split('|').filter(Boolean);
const tag = arg('tag', '');

const SCREEN = {
    discover: { path: 'discover.html', waitFor: () => document.querySelector('#discoverNeeds')?.getAttribute('aria-busy') !== 'true' },
    annonces: { path: 'results.html?mode=annonces', waitFor: () => document.querySelector('#explorerResults')?.getAttribute('aria-busy') !== 'true' },
    // Messagerie : onglet Messages, puis la conversation de test (deux dossiers de mission). Utiliser --member.
    messagerie: { path: 'discover.html', waitFor: () => document.querySelector('#discoverNeeds')?.getAttribute('aria-busy') !== 'true', steps: ['#tab-messages', '.chat-contact-item', 'text=Rénovation de la salle de bain'] },
    'messagerie-bureau': { path: 'discover.html', waitFor: () => document.querySelector('#discoverNeeds')?.getAttribute('aria-busy') !== 'true', steps: ['.nav-msg-btn', '.chat-contact-item', 'text=Rénovation de la salle de bain'] },
    'messagerie-liste': { path: 'discover.html', waitFor: () => document.querySelector('#discoverNeeds')?.getAttribute('aria-busy') !== 'true', steps: ['#tab-messages'] },
    lyanneurs: { path: 'results.html?mode=lyanneurs', waitFor: () => document.querySelector('#explorerResults')?.getAttribute('aria-busy') !== 'true' }
};

(async () => {
    const h = await startHarness({ engine });
    const checks = [];
    for (const width of widths) {
        const mobile = width < 700;
        for (const name of screens) {
            const spec = SCREEN[name];
            if (!spec) throw new Error(`écran inconnu : ${name}`);
            for (const member of flag('member') ? [true] : flag('both') ? [false, true] : [false]) {
                const s = await h.open({ width, height: Number(arg('height', 0)) || (mobile ? 844 : 900), native: mobile && !flag('web'), member, path: spec.path, waitFor: spec.waitFor });
                const metrics = await s.page.evaluate(() => { const d = document.documentElement; return { overflowX: d.scrollWidth - d.clientWidth, scrollHeight: d.scrollHeight }; });
                const dir = path.join(out, String(width));
                fs.mkdirSync(dir, { recursive: true });
                for (const sel of spec.steps || []) { await s.page.locator(sel).first().click(); await s.page.waitForTimeout(1600); }
                for (const sel of clicks) { await s.page.locator(sel).first().click(); await s.page.waitForTimeout(450); }
                if (scrollTo) {
                    await s.page.evaluate((sel) => { const el = document.querySelector(sel); if (el) window.scrollTo(0, Math.max(0, el.getBoundingClientRect().top + window.scrollY - 84)); }, scrollTo);
                    await s.page.waitForTimeout(250);
                }
                const file = `${name}${member ? '-membre' : ''}${scrollTo ? '-scroll' : ''}${tag ? `-${tag}` : ''}`;
                await s.page.screenshot({ path: path.join(dir, `${file}.png`), fullPage: flag('full') });
                checks.push({ width, screen: file, ...metrics, errors: s.errors });
                await s.close();
            }
        }
    }
    h.assertIsolated();
    fs.writeFileSync(path.join(out, 'checks.json'), JSON.stringify({ forbiddenRequests: h.forbidden.length, externalHosts: [...new Set(h.external)], checks }, null, 2));
    console.log(JSON.stringify({ out, forbiddenRequests: h.forbidden.length, externalHosts: [...new Set(h.external)], checks }, null, 1));
    await h.close();
})().catch((e) => { console.error(e); process.exit(1); });
