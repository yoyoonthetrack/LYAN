'use strict';

// Boutons financiers réels, Chromium, pile locale, doublure Stripe. Aucun PaymentIntent Stripe.
// Ignoré si PostgreSQL 17, PostgREST ou Playwright manquent.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { findPgBin } = require('./helpers/pg-bin');

const POSTGREST = process.env.LYANN_POSTGREST_BIN || path.join(os.homedir(), '.lyann-qa', 'bin', 'postgrest');
let playwright = null;
try { playwright = require('playwright'); } catch (_) { /* absent */ }
const SKIP = !findPgBin() ? 'PostgreSQL 17 absent' : !fs.existsSync(POSTGREST) ? 'PostgREST absent' : !playwright ? 'Playwright absent' : false;

const STRIPE_STUB_JS = `window.Stripe = function () {
    return {
        elements() {
            return { create() { return {
                mount() {}, unmount() {},
                on(event, fn) { if (event === 'change') setTimeout(() => fn({ complete: true }), 0); }
            }; } };
        },
        confirmCardPayment(secret) {
            const id = String(secret).split('_secret_')[0];
            return window.qaConfirmLocalIntent(id).then(() => ({ paymentIntent: { id, status: 'succeeded' } }));
        },
        retrievePaymentIntent(secret) {
            const id = String(secret).split('_secret_')[0];
            return Promise.resolve({ paymentIntent: { id, status: 'succeeded' } });
        }
    };
};`;

test('boutons financiers : dossier, paiement local, litige, back-office FINANCE', { skip: SKIP, timeout: 180000 }, async (t) => {
    const { setupJourney, PASSWORD } = require('../scripts/qa/lib/journey');
    const { startHarness } = require('../scripts/ui-offline-harness');
    const j = await setupJourney({ testBetaPair: true });
    let harness;
    t.after(async () => {
        try { await harness?.close(); } finally { await j.stop(); }
    });
    await require('../scripts/qa/polish-stack').prepareUiMembers(j);
    const { A, B, C, stack, stub, call, post, webhook, intentEvent, connect } = j;
    connect(B.user.id, true);
    const config = await call('GET', '/v1/payments/config', A.token);
    assert.equal(config.status, 200);
    assert.equal(config.body.stripe_mode, 'test');
    assert.equal(config.body.payments_audience, 'stripe_test_beta');
    assert.equal(config.body.test_notice, 'Mode test — Aucun argent réel');
    assert.equal((await call('GET', '/v1/payments/config', C.token)).status, 503);

    const financeEmail = 'qa.finance.ui@example.test';
    stack.db.query(`INSERT INTO public.lyann_qa_signup_allowlist(email, label, expires_at) VALUES ('${financeEmail}', 'qa-local', now() + interval '2 days')`);
    stack.createUser({ email: financeEmail, password: PASSWORD, userMetadata: { full_name: 'QA Finance UI' } });
    const finance = await j.login(financeEmail);
    stack.db.query(`INSERT INTO public.admin_members (user_id, role_id, status) SELECT '${finance.user.id}', id, 'ACTIVE' FROM public.admin_roles WHERE code = 'FINANCE'`);

    const me = await call('GET', '/v1/admin/me', finance.token);
    assert.equal(me.status, 200, JSON.stringify(me.body));
    assert.equal(me.body.role, 'FINANCE');
    assert.equal(me.body.is_owner, false);
    assert.ok(me.body.permissions.includes('disputes.manage'));
    assert.ok(me.body.permissions.includes('finance.refund'));
    assert.equal(me.body.permissions.includes('team.manage'), false);
    assert.equal((await call('GET', '/v1/admin/me', C.token)).status, 403);
    assert.equal((await call('GET', '/v1/admin/ops?resource=users', finance.token)).status, 403);
    assert.equal((await call('GET', '/v1/admin/ops?resource=payments', finance.token)).status, 200);
    assert.equal((await call('GET', '/v1/admin/ops?resource=disputes', finance.token)).status, 200);
    assert.equal((await call('GET', '/v1/admin/editorial/bots', finance.token)).status, 403);

    const request = await A.client.from('requests').insert({
        requester_id: A.user.id, visibility: 'PUBLIC', title: 'QA boutons financiers', description: 'Parcours local. Aucun paiement Stripe.',
        category: 'Jardinage', location: 'Le Gosier', urgency: 'Normale', status: 'OPEN', price_mode: 'QUOTE', date_mode: 'FLEXIBLE'
    }).select('id').single();
    assert.equal(request.error, null, request.error && request.error.message);
    const invite = await A.client.rpc('send_request_invitations', { p_request_id: request.data.id, p_recipient_ids: [B.user.id] });
    assert.equal(invite.error, null, invite.error && invite.error.message);
    const found = await A.client.from('request_invitations').select('id').eq('request_id', request.data.id).eq('recipient_id', B.user.id).limit(1);
    const invitationId = found.data[0].id;
    assert.equal((await B.client.rpc('accept_request_invitation', { p_invitation_id: invitationId })).error, null);

    harness = await startHarness({ engine: 'chromium', live: { stackUrl: stack.url, anonKey: stack.anonKey, apiUrl: stack.apiUrl } });

    async function login(email, pagePath) {
        const session = await harness.open({ width: 1400, height: 1200, path: pagePath, settle: 400 });
        session.page.setDefaultTimeout(8000);
        await session.page.route('https://js.stripe.com/**', (route) => route.fulfill({ status: 200, contentType: 'text/javascript', body: STRIPE_STUB_JS }));
        return session;
    }
    async function member(email) {
        const session = await login(email, 'bienvenue.html');
        await session.page.locator('a,button').filter({ hasText: /^\s*Connexion\s*$/ }).first().click();
        await session.page.fill('#loginEmail', email);
        await session.page.fill('#loginPassword', PASSWORD);
        await session.page.locator('#loginPassword').press('Enter');
        await session.page.waitForFunction(() => Object.keys(localStorage).some((k) => /^sb-.*-auth-token$/.test(k)), null, { timeout: 20000 });
        await session.page.waitForLoadState('networkidle').catch(() => {});
        return session;
    }
    async function openThread(session, contactId, requestId) {
        const { page } = session;
        await page.goto(`${harness.origin}/discover.html`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => !!(window.LYANN_MESSAGING && window.LYANN_MESSAGING.openConversation), null, { timeout: 15000 });
        await page.addScriptTag({ url: `${harness.origin}/payout-account.js` }).catch(() => {});
        let opened = false;
        for (let attempt = 0; attempt < 4 && !opened; attempt += 1) {
            await page.evaluate(async ({ id, requestId }) => {
                const open = window.LYANN_MESSAGING.openConversation({ contactId: id, requestId, name: 'QA', initialNeed: { requestId } });
                await Promise.race([Promise.resolve(open).catch(() => {}), new Promise((resolve) => setTimeout(resolve, 5000))]);
            }, { id: contactId, requestId });
            opened = await page.locator('#chatModal').isVisible().catch(() => false)
                || await page.getByText(/Dossiers \(/).first().isVisible().catch(() => false);
            if (!opened) await page.waitForTimeout(400);
        }
        assert.ok(opened, 'la conversation s’ouvre');
    }
    async function openDossier(page) {
        await page.evaluate(async () => {
            if (typeof window.refreshDealContext === 'function') {
                await Promise.race([
                    window.refreshDealContext('audit'),
                    new Promise((resolve) => setTimeout(resolve, 4000))
                ]);
            }
            const surfaces = window.LYANN_MISSION_SURFACES;
            if (surfaces && typeof surfaces.openDossier === 'function') {
                await Promise.race([
                    surfaces.openDossier(),
                    new Promise((resolve) => setTimeout(resolve, 4000))
                ]);
            }
        });
        const together = page.locator('#chatMissionsTogetherBtn');
        if (await together.isVisible().catch(() => false)) await together.click();
        const pick = page.locator('.chat-mission-pick-next').first();
        if (await pick.isVisible().catch(() => false)) await pick.click();
        await page.waitForFunction(() => {
            const overlay = document.querySelector('#chatTrackingOverlay');
            const open = overlay && (overlay.classList.contains('is-open') || overlay.getAttribute('aria-hidden') === 'false');
            return open && /Devis|Payer |J’ai commencé|Signaler|sécuris|Net prévu|commission/i.test(overlay.innerText || '');
        }, null, { timeout: 15000 });
    }
    function dossier(page) { return page.locator('#chatTrackingOverlay, #chatActiveDossier'); }
    async function clickButton(page, pattern) {
        const clicked = await page.evaluate((source) => {
            const re = new RegExp(source);
            const list = [...document.querySelectorAll('button')].filter((button) => re.test(button.innerText || ''));
            const button = list.find((item) => item.getClientRects().length) || list[0];
            if (!button) {
                const labels = [...document.querySelectorAll('button')].map((item) => (item.innerText || '').trim()).filter(Boolean).slice(0, 30);
                throw new Error('bouton absent : ' + source + ' | ' + labels.join(' · '));
            }
            button.scrollIntoView({ block: 'center' });
            button.click();
            return true;
        }, pattern);
        assert.equal(clicked, true);
    }

    const provider = await member(j.emails.provider);
    const requester = await member(j.emails.requester);
    await openThread(provider, A.user.id, request.data.id);
    await provider.page.locator('button:visible').filter({ hasText: /^Faire une proposition$/ }).first().click();
    await provider.page.locator('button:visible').filter({ hasText: /Tarif Direct/ }).first().click();
    await provider.page.locator('#dpDescription').fill('Taille de haie QA');
    await provider.page.locator('#dpAmount').fill('40');
    console.log('STEP propose');
    const created = provider.page.waitForResponse((r) => r.url().includes('/rpc/create_request_quote'), { timeout: 10000 });
    await provider.page.locator('#directPriceForm button[type="submit"]').click();
    assert.equal((await created).ok(), true);
    const quoteId = stack.db.value(`SELECT id FROM public.quotes WHERE request_id = '${request.data.id}'`);
    assert.ok(quoteId);
    assert.equal(stack.db.value(`SELECT status FROM public.quotes WHERE id = '${quoteId}'`), 'SENT');
    const intentsBefore = stub.state.intents.size;

    console.log('STEP requester');
    await openThread(requester, B.user.id, request.data.id);
    await openDossier(requester.page);
    const viewQuote = requester.page.locator(
        `#chatTrackingOverlay .chat-dossier-sheet[data-dossier-request="${request.data.id}"] button[data-deal-action="view"]`
    );
    await viewQuote.click();
    const reviewBox = await requester.page.evaluate(() => {
        const el = document.querySelector('#quoteReviewOverlay [data-deal-action="accept"]');
        const overlay = document.getElementById('quoteReviewOverlay');
        const style = el ? getComputedStyle(el) : null;
        const overlayStyle = overlay ? getComputedStyle(overlay) : null;
        return JSON.stringify({
            display: style && style.display,
            visibility: style && style.visibility,
            opacity: style && style.opacity,
            overlayDisplay: overlayStyle && overlayStyle.display,
            rect: el ? el.getBoundingClientRect() : null,
            htmlHidden: overlay && overlay.hidden
        });
    });
    console.log('REVIEW ' + reviewBox);
    await requester.page.locator('#quoteReviewOverlay [data-deal-action="accept"]').click();
    await requester.page.locator('#lyannDialogOverlay').getByRole('button', { name: 'Confirmer', exact: true }).click();
    const payButton = requester.page.locator(
        `#chatTrackingOverlay .chat-dossier-sheet[data-dossier-request="${request.data.id}"] button[data-deal-action="pay"]`
    );
    // L’acceptation ouvre le dossier. Attendre sa mise à jour avant le double clic.
    await payButton.waitFor({ state: 'visible', timeout: 15000 });
    assert.equal(stack.db.value(`SELECT count(*) FROM public.quotes WHERE id = '${quoteId}' AND status = 'ACCEPTED'`), '1');
    console.log('STEP pay');
    const [intentResponse] = await Promise.all([
        requester.page.waitForResponse((r) => r.url().includes('/v1/payments/create-milestone-intent'), { timeout: 10000 }),
        payButton.dblclick()
    ]);
    assert.equal(intentResponse.ok(), true);
    const intentBody = await intentResponse.json();
    assert.equal(stub.state.intents.size, intentsBefore + 1);
    const milestoneId = stack.db.value(`SELECT id FROM public.milestones WHERE quote_id = '${quoteId}'`);
    // La doublure n’encaisse qu’après le clic sur la carte prête, jamais à la création de l’intention.
    let confirmations = 0;
    await requester.page.exposeFunction('qaConfirmLocalIntent', async (id) => {
        assert.equal(id, intentBody.payment_intent_id);
        assert.equal(++confirmations, 1);
        stub.pay(id);
        const response = await webhook(intentEvent('payment_intent.succeeded', id));
        assert.equal(response.status, 200);
    });
    const confirmPay = requester.page.locator('#btnConfirmCheckoutPay');
    try {
        await requester.page.locator('#lyannCardPaymentElement[data-complete="true"]').waitFor({ state: 'visible' });
        assert.equal(confirmations, 0);
        await confirmPay.click();
        await requester.page.waitForFunction(() => window.LYANN_STRIPE?.lastResult != null, null, { timeout: 15000 });
        assert.equal(confirmations, 1);
    } catch (error) {
        console.log('Checkout local', await requester.page.evaluate(() => ({
            open: [...document.querySelectorAll('.chat-overlay-pane')].filter(el => el.getClientRects().length).map(el => el.id),
            cardReady: document.querySelector('#lyannCardPaymentElement')?.dataset.complete,
            checkout: document.querySelector('#chatCheckoutOverlay')?.className
        })));
        throw error;
    }
    assert.equal(stack.db.value(`SELECT status FROM public.milestones WHERE id = '${milestoneId}'`), 'FUNDED');
    assert.equal(stack.db.value(`SELECT payment_status FROM public.payments WHERE milestone_id = '${milestoneId}'`), 'SUCCEEDED');
    assert.equal(stub.state.intents.size, intentsBefore + 1);

    await openThread(provider, A.user.id, request.data.id);
    await openDossier(provider.page);
    const net = await provider.page.locator(`#chatActiveDossier[data-quote-id="${quoteId}"] .chat-dossier-compact-amount`).innerText();
    const netCents = Number(j.payments(milestoneId)[0].provider_net_cents);
    assert.equal(netCents, 3880, '40 € au tarif historique de 3 %');
    assert.match(net, /Rémunération prévue\s*38,80\s*€/);
    assert.equal(await dossier(provider.page).locator('button[data-deal-action="pay"]').count(), 0);
    console.log('STEP start');
    const started = provider.page.waitForResponse((r) => r.url().includes('/v1/milestones/start-work'), { timeout: 10000 });
    await clickButton(provider.page, 'J’ai commencé');
    assert.equal((await started).ok(), true);
    assert.equal(stack.db.value(`SELECT status FROM public.milestones WHERE id = '${milestoneId}'`), 'IN_PROGRESS');

    await openDossier(requester.page);
    assert.match(await requester.page.locator('#chatActiveDossier').innerText(), /sécuris/i);
    console.log('STEP dispute');
    const reported = requester.page.waitForResponse((r) => r.url().includes('/v1/milestones/raise-dispute'), { timeout: 10000 });
    await clickButton(requester.page, 'Signaler un problème');
    await clickButton(requester.page, 'Signaler un problème').catch(() => {});
    await requester.page.locator('#lyannDialogInput').fill('Travail incomplet');
    await requester.page.locator('#lyannDialogOverlay').getByRole('button', { name: 'Valider', exact: true }).click();
    assert.equal((await reported).ok(), true);
    await requester.page.waitForTimeout(500);
    assert.equal(stack.db.value(`SELECT count(*) FROM public.disputes WHERE milestone_id = '${milestoneId}'`), '1');
    assert.equal(stack.db.value(`SELECT payment_status FROM public.payments WHERE milestone_id = '${milestoneId}'`), 'DISPUTED');
    assert.equal(await dossier(requester.page).getByRole('button', { name: 'Valider et libérer le paiement' }).count(), 0);

    console.log('STEP admin');
    const admin = await login(financeEmail, 'admin.html');
    const adminNotes = [];
    admin.page.on('console', (msg) => adminNotes.push(msg.type() + ' ' + msg.text().slice(0, 180)));
    admin.page.on('response', (res) => {
        const url = res.url();
        if (url.includes('/v1/admin') || url.includes('/auth/v1/token')) adminNotes.push(res.status() + ' ' + url.slice(0, 140));
    });
    admin.page.on('dialog', async (dialog) => {
        if (dialog.type() === 'prompt') await dialog.accept('Décision locale, aucun argent');
        else await dialog.accept();
    });
    await admin.page.fill('#adminEmail', financeEmail);
    await admin.page.fill('#adminPassword', PASSWORD);
    await admin.page.waitForFunction(() => window.AUTH_STATE && window.AUTH_STATE !== 'LOADING', null, { timeout: 15000 });
    await admin.page.locator('#btnAdminSubmit').click();
    try {
        await admin.page.waitForFunction(() => window.AUTH_STATE === 'AUTHORIZED', null, { timeout: 20000 });
    } catch (err) {
        const snap = await admin.page.evaluate(() => ({
            state: window.AUTH_STATE,
            alert: document.getElementById('loginAlertMessage') && document.getElementById('loginAlertMessage').textContent,
            boot: window.__ADMIN_BOOT_ERROR || ''
        }));
        throw new Error(JSON.stringify(snap) + ' | ' + adminNotes.slice(-12).join(' || ') + ' | ' + err.message);
    }
    assert.equal(await admin.page.locator('.admin-nav-item[data-section="sec-users"]').getAttribute('hidden'), '');
    assert.equal(await admin.page.locator('.admin-nav-item[data-section="sec-disputes"]').getAttribute('hidden'), null);
    await admin.page.locator('.admin-nav-item[data-section="sec-finances"]').evaluate((el) => {
        const group = el.closest('details');
        if (group) group.open = true;
        el.click();
    });
    await admin.page.waitForFunction(() => /SUCCEEDED|DISPUTED|encaissé|paiement/i.test(document.body.innerText), null, { timeout: 15000 });
    await admin.page.locator('.admin-nav-item[data-section="sec-disputes"]').evaluate((el) => {
        const group = el.closest('details');
        if (group) group.open = true;
        el.click();
    });
    const settle = admin.page.getByRole('button', { name: '0/100' });
    await settle.waitFor({ timeout: 15000 });
    const refundsBefore = stub.state.refunds.size;
    const transfersBefore = stub.state.transfers.size;
    await settle.click();
    await admin.page.waitForFunction(() => /Répartition enregistrée|Aucun mouvement/.test(document.getElementById('adminGlobalNotice')?.innerText || ''), null, { timeout: 15000 });
    assert.equal(stack.db.value(`SELECT settlement_status FROM public.disputes WHERE milestone_id = '${milestoneId}'`), 'PLANNED');
    await admin.page.getByRole('button', { name: 'Exécuter le règlement' }).click();
    await admin.page.waitForFunction(() => /Exécution désactivée/.test(document.getElementById('adminGlobalNotice')?.innerText || ''), null, { timeout: 15000 });
    await admin.page.getByRole('button', { name: 'Exécuter le règlement' }).click();
    await admin.page.waitForTimeout(600);
    assert.equal(stub.state.refunds.size, refundsBefore);
    assert.equal(stub.state.transfers.size, transfersBefore);
    assert.notEqual(stack.db.value(`SELECT settlement_status FROM public.disputes WHERE milestone_id = '${milestoneId}'`), 'DONE');

    const doneDeal = await j.deal('Libération UI', [{ title: 'Fin', description: 'Sans litige', amount: 30, percentage: 100 }]);
    const pay = await post('/v1/payments/create-milestone-intent', A.token, { milestone_id: doneDeal.milestoneId });
    assert.equal(pay.status, 200, JSON.stringify(pay.body));
    stub.pay(pay.body.payment_intent_id);
    assert.equal((await webhook(intentEvent('payment_intent.succeeded', pay.body.payment_intent_id))).status, 200);
    console.log('STEP release-open');
    await openThread(provider, A.user.id, doneDeal.requestId);
    await openDossier(provider.page);
    console.log('STEP release-start');
    const startedDone = provider.page.waitForResponse((r) => r.url().includes('/v1/milestones/start-work'), { timeout: 15000 });
    await clickButton(provider.page, 'J’ai commencé');
    assert.equal((await startedDone).ok(), true);
    await openDossier(provider.page);
    console.log('STEP release-done');
    const completed = provider.page.waitForResponse((r) => r.url().includes('/v1/milestones/submit-completion'), { timeout: 15000 });
    await clickButton(provider.page, 'Déclarer la prestation terminée');
    assert.equal((await completed).ok(), true);
    assert.equal(stack.db.value(`SELECT status FROM public.milestones WHERE id = '${doneDeal.milestoneId}'`), 'COMPLETED');
    await openThread(requester, B.user.id, doneDeal.requestId);
    await openDossier(requester.page);
    console.log('STEP release');
    const release = requester.page.waitForResponse((r) => r.url().includes('/v1/milestones/release-payment'), { timeout: 10000 });
    await clickButton(requester.page, 'Valider et libérer le paiement');
    await requester.page.locator('#lyannDialogOverlay').getByRole('button', { name: 'Confirmer', exact: true }).click();
    assert.equal((await release).ok(), true);
    const transfersAfterRelease = stub.state.transfers.size;
    const again = await post('/v1/milestones/release-payment', A.token, { milestone_id: doneDeal.milestoneId, validation_comment: 'encore' });
    assert.ok(again.status === 200 || again.status === 409 || again.status === 400, 'rejeu ' + again.status);
    assert.equal(stub.state.transfers.size, transfersAfterRelease);
    assert.equal(stack.db.value(`SELECT count(*) FROM public.payments WHERE milestone_id = '${doneDeal.milestoneId}' AND stripe_transfer_id IS NOT NULL`), '1');
    harness.assertIsolated();
});
