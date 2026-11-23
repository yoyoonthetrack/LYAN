'use strict';
/* Carte dossier de la messagerie : bouton de paiement (total du jalon, frais inclus) et récapitulatif par état de jalon.
 * Banc hors ligne uniquement : node scripts/ui-verify-payment.js [--engines=webkit,chromium] [--widths=375,390,430] [--shots=dir] */
const fs = require('fs');
const path = require('path');
const { startHarness } = require('./ui-offline-harness');
const arg = (name, fallback) => { const hit = process.argv.find((a) => a.startsWith(`--${name}=`)); return hit ? hit.split('=')[1] : fallback; };
const engines = arg('engines', 'webkit,chromium').split(',');
const widths = arg('widths', '375,390,430').split(',').map(Number);
const shots = arg('shots', '');
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: Boolean(ok), detail }); console.log(`  ${ok ? '✓' : '✗'} ${name} ${ok ? '' : detail}`); };
const NBSP = /[\u00a0\u202f]/g;
const norm = (text) => String(text || '').replace(NBSP, ' ').replace(/\s+/g, ' ').trim();

(async () => {
    for (const engine of engines) {
        const harness = await startHarness({ engine });
        try {
            for (const width of widths) {
                const label = `${engine} ${width}px`;
                const s = await harness.open({ width, native: true, member: true, path: 'discover.html', waitFor: () => document.querySelector('#discoverNeeds')?.getAttribute('aria-busy') !== 'true' });
                for (const sel of ['#tab-messages', '.chat-contact-item', 'text=Rénovation de la salle de bain']) { await s.page.locator(sel).first().click(); await s.page.waitForTimeout(1600); }
                const card = s.page.locator('#chatActiveDossier');
                await card.waitFor({ timeout: 8000 });
                const text = norm(await card.innerText());
                const button = s.page.locator('#chatActiveDossier .chat-todo-action.btn-primary').first();
                const buttonText = norm(await button.innerText());
                check(`${label} · le bouton annonce le total du jalon, frais inclus`, /Payer 206,00 € · paiement 3 sur 3/.test(buttonText), buttonText);
                check(`${label} · le bouton détaille prestation + frais et « confirmé avant validation »`, /200,00 € de prestation \+ 6,00 € de frais de protection · total confirmé avant validation/.test(buttonText), buttonText);
                check(`${label} · le bouton ne propose jamais le total du dossier`, !/978,50/.test(buttonText) && !/950/.test(buttonText), buttonText);
                check(`${label} · prestation / frais / total du dossier distincts`, /Prestation 950,00 €/.test(text) && /Frais de protection 28,50 €/.test(text) && /Total à payer 978,50 €/.test(text), text.slice(0, 200));
                check(`${label} · sécurisé 450 € · libéré 300 € · remboursé 120 € · reste 200 € (206 € frais inclus)`, /Déjà sécurisé \(prestation\) 450,00 €/.test(text) && /Déjà libéré au Lyanneur \(prestation\) 300,00 €/.test(text) && /Déjà remboursé 120,00 €/.test(text) && /Reste à financer \(prestation\) 200,00 €/.test(text) && /Reste à payer, frais inclus 206,00 €/.test(text), text);
                check(`${label} · le jalon libéré se lit « Paiement libéré »`, /Dépose et préparation 300 € Paiement libéré/.test(text), text);
                check(`${label} · le jalon sécurisé se lit « Paiement sécurisé »`, /Plomberie et carrelage 450 € Paiement sécurisé/.test(text), text);
                const history = await s.page.locator('.chat-dossier-cancelled-line').allTextContents();
                const historyText = norm(history.join(' | '));
                check(`${label} · historique : jalon annulé payé puis remboursé reste visible`, /Option terrasse · 120 €\s*Annulé · Payé 123,60 € · remboursé 120,00 € \(frais de protection de 3,60 € conservés\)/.test(historyText), historyText);
                check(`${label} · historique : jalon annulé avant paiement reste visible`, /Peinture du couloir · 80 €\s*Annulé avant tout paiement/.test(historyText), historyText);
                check(`${label} · les jalons annulés ne comptent pas dans le total à payer`, !/978,50 €.*Peinture/.test(text) && /Total à payer 978,50 €/.test(text));
                const overflow = await s.page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
                check(`${label} · pas de débordement horizontal`, overflow <= 0, `overflow=${overflow}`);
                const box = await button.boundingBox();
                check(`${label} · bouton large et haut d'au moins 48 px`, box && box.height >= 48 && box.width >= Math.min(280, width - 80), JSON.stringify(box));
                if (shots) {
                    fs.mkdirSync(path.join(shots, String(width)), { recursive: true });
                    await s.page.locator('.chat-dossier-cancelled summary').click();
                    await s.page.locator('#chatMessagesContainer').evaluate((el) => { el.scrollTop = 0; });
                    await s.page.screenshot({ path: path.join(shots, String(width), `${engine}-dossier-historique.png`) });
                    await button.evaluate((el) => el.scrollIntoView({ block: 'center' }));
                    await s.page.waitForTimeout(250);
                    await s.page.screenshot({ path: path.join(shots, String(width), `${engine}-bouton-paiement.png`) });
                }
                const realErrors = s.errors.filter((e) => !/Transition was aborted/.test(e));
                check(`${label} · aucune erreur console`, realErrors.length === 0, realErrors.slice(0, 2).join(' | '));
                await s.close();
            }
            harness.assertIsolated();
        } finally { await harness.close(); }
    }
    const failed = results.filter((r) => !r.ok);
    console.log(JSON.stringify({ total: results.length, passed: results.length - failed.length, failed: failed.map((f) => f.name) }, null, 1));
    process.exit(failed.length ? 1 : 0);
})().catch((error) => { console.error(error); process.exit(1); });
