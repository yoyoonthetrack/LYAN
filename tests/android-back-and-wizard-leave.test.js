'use strict';

// Retour système Android et fermeture du formulaire d'annonce : jamais de perte silencieuse de saisie,
// pas d'empilement de l'historique entre onglets, Découvrir quitte l'application.

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');
const test = require('node:test');
const { chromium } = require('playwright');

const root = path.join(__dirname, '..');

function staticServer() {
    const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.json': 'application/json', '.woff2': 'font/woff2', '.woff': 'font/woff' };
    return new Promise((resolve) => {
        const server = http.createServer((req, res) => {
            const url = new URL(req.url, 'http://127.0.0.1');
            const filePath = path.normalize(path.join(root, decodeURIComponent(url.pathname)));
            if (!filePath.startsWith(root)) { res.writeHead(403); res.end(); return; }
            fs.readFile(filePath, (err, body) => {
                if (err) { res.writeHead(404); res.end(); return; }
                res.writeHead(200, { 'Content-Type': types[path.extname(filePath)] || 'application/octet-stream' });
                res.end(body);
            });
        });
        server.listen(0, '127.0.0.1', () => resolve(server));
    });
}

// Capacitor Android simulé avant le chargement des scripts de la page.
function androidShell() {
    // Configuration factice, les requêtes externes sont bloquées par openPage.
    window.LYANN_SUPABASE_LOCK = 'fixture';
    window.LYANN_SUPABASE_URL = 'https://fixture.invalid';
    window.LYANN_SUPABASE_ANON_KEY = 'fixture';
    window.LYANN_BACKEND_ORIGIN = 'https://fixture.invalid';
    window.__exited = 0;
    window.__backListeners = [];
    window.Capacitor = {
        getPlatform: () => 'android',
        isNativePlatform: () => true,
        Plugins: { App: { addListener: (name, cb) => { if (name === 'backButton') window.__backListeners.push(cb); return Promise.resolve({ remove() {} }); }, exitApp: () => { window.__exited += 1; } } }
    };
    window.__pressBack = () => window.__backListeners.forEach((cb) => cb({ canGoBack: true }));
}

async function openPage(browser, origin, file) {
    const page = await browser.newPage({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } });
    const errors = [];
    page.on('pageerror', (err) => errors.push(err.stack || err.message));
    await page.addInitScript(androidShell);
    await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    await page.goto(`${origin}/${file}`, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => typeof window.platform === 'undefined' && window.__backListeners && window.__backListeners.length > 0);
    return { page, errors };
}

async function stubSession(page) {
    await page.evaluate(() => {
        window.LYANN_AUTH_STATE = window.LYANN_AUTH_STATE || {};
        window.LYANN_AUTH_STATE.isAuthenticated = () => true;
        window.LYANN_ROUTER = window.LYANN_ROUTER || {};
        window.LYANN_ROUTER.requireAuthForInteraction = async () => true;
        window.LyanAI = window.LyanAI || {};
        window.LyanAI.fetchTaxonomyFromDB = async () => [];
        window.syncWizardTaxonomyDropdowns = async () => {};
    });
}

const dialogActive = (page) => page.evaluate(() => document.getElementById('lyannDialogOverlay')?.classList.contains('active') === true);
const wizardActive = (page) => page.evaluate(() => document.getElementById('modal-request-help').classList.contains('active'));
const press = async (page) => { await page.evaluate(() => window.__pressBack()); await page.waitForTimeout(250); };

test('une seule installation du retour système, sans le démarrage natif historique', { timeout: 120000 }, async () => {
    const server = await staticServer();
    const origin = `http://127.0.0.1:${server.address().port}`;
    const browser = await chromium.launch({ headless: true });
    try {
        const { page } = await openPage(browser, origin, 'results.html?mode=annonces');
        assert.equal(await page.evaluate(() => window.__backListeners.length), 1);
        await page.close();
    } finally {
        await browser.close();
        await new Promise((resolve) => server.close(resolve));
    }
});

test('formulaire d\'annonce : retour = étape précédente, confirmation si saisie, rien sans saisie', { timeout: 120000 }, async () => {
    const server = await staticServer();
    const origin = `http://127.0.0.1:${server.address().port}`;
    const browser = await chromium.launch({ headless: true });
    try {
        const { page, errors } = await openPage(browser, origin, 'results.html?mode=annonces');
        await page.waitForFunction(() => typeof window.openLyannWizard === 'function', null, {timeout: 12000})
            .catch(error => { throw new Error(errors.join('\n') || error.message); });
        await stubSession(page);

        // Formulaire ouvert sans saisie : se ferme tout de suite.
        await page.evaluate(() => window.openLyannWizard());
        assert.equal(await wizardActive(page), true);
        await press(page);
        assert.equal(await wizardActive(page), false);
        assert.equal(await dialogActive(page), false);

        // Saisie à l'étape 1 : le retour demande confirmation.
        await page.evaluate(() => window.openLyannWizard());
        await page.locator('#wizardDescInput').fill('Besoin d aide pour poser une terrasse en bois.');
        await press(page);
        assert.equal(await dialogActive(page), true);
        const text = await page.locator('#lyannDialogOverlay').innerText();
        assert.match(text, /Quitter sans publier/);
        assert.match(text, /sera perdu/);
        // Retour pendant la boîte de dialogue = « Continuer » : le formulaire et la saisie restent.
        await press(page);
        assert.equal(await dialogActive(page), false);
        assert.equal(await wizardActive(page), true);
        assert.equal(await page.locator('#wizardDescInput').inputValue(), 'Besoin d aide pour poser une terrasse en bois.');

        // Étape 2 : le retour revient à l'étape 1 sans rien demander.
        await page.locator('#wizardBtnNext').click();
        await page.waitForFunction(() => document.querySelector('.wizard-step[data-step="2"]')?.style.display === 'block');
        await press(page);
        assert.equal(await dialogActive(page), false);
        assert.equal(await wizardActive(page), true);
        await page.waitForFunction(() => document.querySelector('.wizard-step[data-step="1"]')?.style.display === 'block');

        // Étape 1 : confirmer « Quitter » ferme et efface la saisie.
        await press(page);
        assert.equal(await dialogActive(page), true);
        await page.locator('#lyannDialogActions button', { hasText: 'Quitter' }).click();
        assert.equal(await wizardActive(page), false);
        assert.equal(await page.locator('#wizardDescInput').inputValue(), '');

        // La croix demande aussi confirmation quand il y a une saisie.
        await page.evaluate(() => window.openLyannWizard());
        await page.locator('#wizardDescInput').fill('Autre besoin de test.');
        await page.locator('#modal-request-help .modal-close-btn').click();
        assert.equal(await dialogActive(page), true);
        await page.locator('#lyannDialogActions button', { hasText: 'Continuer' }).click();
        assert.equal(await wizardActive(page), true);
        assert.deepEqual(errors, []);
        await page.close();
    } finally {
        await browser.close();
        await new Promise((resolve) => server.close(resolve));
    }
});

test('onglets : retour depuis Annonces rejoint Découvrir sans empiler, Découvrir quitte l\'application', { timeout: 120000 }, async () => {
    const server = await staticServer();
    const origin = `http://127.0.0.1:${server.address().port}`;
    const browser = await chromium.launch({ headless: true });
    try {
        const { page } = await openPage(browser, origin, 'results.html?mode=annonces');
        const before = await page.evaluate(() => history.length);
        await press(page);
        await page.waitForURL(/discover\.html/);
        // replace : l'historique n'a pas grandi.
        assert.equal(await page.evaluate(() => history.length), before);
        await page.waitForFunction(() => window.__backListeners && window.__backListeners.length > 0);
        assert.equal(await page.evaluate(() => window.__exited), 0);
        await press(page);
        assert.equal(await page.evaluate(() => window.__exited), 1);
        await page.close();
    } finally {
        await browser.close();
        await new Promise((resolve) => server.close(resolve));
    }
});
