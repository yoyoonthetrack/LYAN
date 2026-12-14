'use strict';

// Actions financières encore non exercées. Chromium, pile locale, doublure Stripe.
// Ne rejoue pas payer, confirmer, démarrer, déclarer, libérer, ni le 0/100.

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

test('boutons financiers restants : devis, annulation, historique, décisions', { skip: SKIP, timeout: 240000 }, async (t) => {
    const { setupJourney, PASSWORD } = require('../scripts/qa/lib/journey');
    const { startHarness } = require('../scripts/ui-offline-harness');
    const j = await setupJourney();
    let harness;
    t.after(async () => {
        try { await harness?.close(); } finally { await j.stop(); }
    });
    await require('../scripts/qa/polish-stack').prepareUiMembers(j);
    const { A, B, C, stack, stub, call, post, webhook, intentEvent, connect } = j;
    connect(B.user.id, true);

    const financeEmail = 'qa.finance.suite@example.test';
    stack.db.query(`INSERT INTO public.lyann_qa_signup_allowlist(email, label, expires_at) VALUES ('${financeEmail}', 'qa-local', now() + interval '2 days')`);
    stack.createUser({ email: financeEmail, password: PASSWORD, userMetadata: { full_name: 'QA Finance Suite' } });
    const finance = await j.login(financeEmail);
    stack.db.query(`INSERT INTO public.admin_members (user_id, role_id, status) SELECT '${finance.user.id}', id, 'ACTIVE' FROM public.admin_roles WHERE code = 'FINANCE'`);

    const me = await call('GET', '/v1/admin/me', finance.token);
    assert.equal(me.status, 200, JSON.stringify(me.body));
    assert.equal(me.body.role, 'FINANCE');
    assert.equal(me.body.is_owner, false);
    assert.equal(me.body.permissions.includes('*'), false);
    assert.ok(me.body.permissions.includes('finance.read'));
    assert.ok(me.body.permissions.includes('disputes.manage'));
    assert.equal((await call('GET', '/v1/admin/me', C.token)).status, 403);
    assert.equal((await call('GET', '/v1/admin/ops?resource=users', finance.token)).status, 403);
    assert.equal((await call('GET', '/v1/admin/ops?resource=payments', finance.token)).status, 200);

    async function invited(label) {
        const request = await A.client.from('requests').insert({
            requester_id: A.user.id, visibility: 'PUBLIC', title: label, description: 'Devis local, aucun paiement.',
            category: 'Jardinage', location: 'Le Gosier', urgency: 'Normale', status: 'OPEN', price_mode: 'QUOTE', date_mode: 'FLEXIBLE'
        }).select('id').single();
        assert.equal(request.error, null, request.error && request.error.message);
        assert.equal((await A.client.rpc('send_request_invitations', { p_request_id: request.data.id, p_recipient_ids: [B.user.id] })).error, null);
        const found = await A.client.from('request_invitations').select('id').eq('request_id', request.data.id).eq('recipient_id', B.user.id).limit(1);
        assert.equal((await B.client.rpc('accept_request_invitation', { p_invitation_id: found.data[0].id })).error, null);
        return { requestId: request.data.id, invitationId: found.data[0].id };
    }
    async function sentQuote(label) {
        const row = await invited(label);
        const quote = await B.client.rpc('create_request_quote', {
            p_invitation_id: row.invitationId,
            p_description: label,
            p_valid_until: null,
            p_milestones_json: [{ title: 'Prestation', description: label, amount: 40, percentage: 100 }]
        });
        assert.equal(quote.error, null, quote.error && quote.error.message);
        return { requestId: row.requestId, quoteId: quote.data.quote_id || quote.data.id };
    }

    async function payMilestone(milestoneId) {
        const pay = await post('/v1/payments/create-milestone-intent', A.token, { milestone_id: milestoneId });
        assert.equal(pay.status, 200, JSON.stringify(pay.body));
        stub.pay(pay.body.payment_intent_id);
        assert.equal((await webhook(intentEvent('payment_intent.succeeded', pay.body.payment_intent_id))).status, 200);
        assert.equal(stack.db.value(`SELECT payment_status FROM public.payments WHERE milestone_id = '${milestoneId}'`), 'SUCCEEDED');
    }

    const blank = await invited('Invitation sans devis');
    const reviseDeal = await sentQuote('Devis à modifier');
    const withdrawDeal = await sentQuote('Devis à retirer');
    const refuseDeal = await j.deal('Annulation refusée', [{ title: 'Refus', description: 'Sans remboursement', amount: 80, percentage: 100 }]);
    const acceptDeal = await j.deal('Annulation acceptée', [{ title: 'Accord', description: 'Sans remboursement', amount: 90, percentage: 100 }]);
    await payMilestone(refuseDeal.milestoneId);
    await payMilestone(acceptDeal.milestoneId);
    assert.equal((await post('/v1/milestones/start-work', B.token, { milestone_id: refuseDeal.milestoneId })).status, 200);
    assert.equal((await post('/v1/milestones/start-work', B.token, { milestone_id: acceptDeal.milestoneId })).status, 200);
    const shares = [70, 50, 30];
    const disputeDeals = [];
    for (const pct of shares) {
        const row = await j.deal('Litige ' + pct, [{ title: 'Part ' + pct, description: 'Décision sans exécution', amount: 100, percentage: 100 }]);
        await payMilestone(row.milestoneId);
        const raised = await post('/v1/milestones/raise-dispute', A.token, { milestone_id: row.milestoneId, reason: 'Décision ' + pct });
        assert.equal(raised.status, 200, JSON.stringify(raised.body));
        row.disputeId = stack.db.value(`SELECT id FROM public.disputes WHERE milestone_id = '${row.milestoneId}'`);
        row.pct = pct;
        disputeDeals.push(row);
    }
    const refundsBefore = stub.state.refunds.size;
    const transfersBefore = stub.state.transfers.size;

    const phone = process.env.LYANN_UI_ENGINE === 'webkit';
    harness = await startHarness({ engine: phone ? 'webkit' : 'chromium', live: { stackUrl: stack.url, anonKey: stack.anonKey, apiUrl: stack.apiUrl } });

    async function login(email, pagePath) {
        const session = await harness.open({ width: phone ? 390 : 1400, height: phone ? 844 : 1200, path: pagePath, settle: 400 });
        session.page.setDefaultTimeout(8000);
        return session;
    }
    async function member(email) {
        const session = await login(email, 'bienvenue.html');
        if (phone) {
            await session.page.locator('#openMobileDrawerBtn').click();
            await session.page.locator('#mobileHamburgerDrawerOverlay .open-login-trigger').click();
        } else {
            await session.page.locator('a,button').filter({ hasText: /^\s*Connexion\s*$/ }).first().click();
        }
        await session.page.fill('#loginEmail', email);
        await session.page.fill('#loginPassword', PASSWORD);
        await session.page.locator('#loginPassword').press('Enter');
        await session.page.waitForFunction(() => Object.keys(localStorage).some((k) => /^sb-.*-auth-token$/.test(k)), null, { timeout: 20000 });
        return session;
    }
    async function openThread(session, contactId, requestId) {
        const { page } = session;
        await page.goto(`${harness.origin}/discover.html`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => !!(window.LYANN_MESSAGING && window.LYANN_MESSAGING.openConversation), null, { timeout: 15000 });
        // Le harnais sert le HTML source sans les scripts injectés par shared-html-build.
        if (!await page.evaluate(() => !!window.LYANN_PAYOUT_ACCOUNT?.fetchReadiness)) {
            await page.addScriptTag({ url: `${harness.origin}/payout-account.js` });
        }
        let opened = false;
        for (let attempt = 0; attempt < 4 && !opened; attempt += 1) {
            await page.evaluate(async ({ id, requestId }) => {
                const open = window.LYANN_MESSAGING.openConversation({ contactId: id, requestId, name: 'QA', initialNeed: { requestId } });
                await Promise.race([Promise.resolve(open).catch(() => {}), new Promise((resolve) => setTimeout(resolve, 5000))]);
            }, { id: contactId, requestId });
            opened = await page.locator('#chatModal').isVisible().catch(() => false);
            if (!opened) await page.waitForTimeout(400);
        }
        assert.ok(opened, 'la conversation s’ouvre');
    }
    async function openDossier(page, requestId) {
        await page.evaluate(async (requestId) => {
            if (typeof window.refreshDealContext === 'function') {
                await Promise.race([window.refreshDealContext('suite'), new Promise((resolve) => setTimeout(resolve, 4000))]);
            }
            const surfaces = window.LYANN_MISSION_SURFACES;
            if (surfaces && typeof surfaces.openDossier === 'function') {
                await Promise.race([
                    surfaces.openDossier(requestId ? { requestId } : undefined),
                    new Promise((resolve) => setTimeout(resolve, 4000))
                ]);
            }
        }, requestId || null);
        await page.waitForFunction(() => {
            const overlay = document.querySelector('#chatTrackingOverlay');
            const open = overlay && (overlay.classList.contains('is-open') || overlay.getAttribute('aria-hidden') === 'false');
            return open && (overlay.innerText || '').length > 20;
        }, null, { timeout: 15000 });
    }
    async function clickButton(page, pattern) {
        const clicked = await page.evaluate((source) => {
            const re = new RegExp(source);
            const list = [...document.querySelectorAll('button')].filter((button) => re.test(button.innerText || ''));
            const button = list.find((item) => item.getClientRects().length) || list[0];
            if (!button) {
                const labels = [...document.querySelectorAll('button')].map((item) => (item.innerText || '').trim()).filter(Boolean).slice(0, 40);
                throw new Error('bouton absent : ' + source + ' | ' + labels.join(' · '));
            }
            button.scrollIntoView({ block: 'center' });
            button.click();
            return true;
        }, pattern);
        assert.equal(clicked, true);
    }
    async function confirmLyann(page) {
        await page.locator('#lyannDialogOverlay').getByRole('button', { name: 'Confirmer', exact: true }).click();
    }

    const provider = await member(j.emails.provider);
    const requester = await member(j.emails.requester);

    console.log('STEP propose-regression');
    await openThread(provider, A.user.id, blank.requestId);
    await openDossier(provider.page, blank.requestId);
    await provider.page.locator(`#chatTrackingOverlay [data-dossier-request="${blank.requestId}"] button[data-deal-action="propose"]`).click();
    await provider.page.locator('button:visible').filter({ hasText: /Tarif Direct/ }).first().waitFor({ timeout: 8000 });

    console.log('STEP revise');
    await openThread(provider, A.user.id, reviseDeal.requestId);
    await openDossier(provider.page, reviseDeal.requestId);
    const revised = provider.page.waitForResponse((r) => r.url().includes('revise_sent_quote'), { timeout: 15000 });
    await clickButton(provider.page, 'Modifier ma proposition');
    await provider.page.locator('#quoteRevisionOverlay [data-field="amount"]').fill('55');
    await provider.page.locator('#quoteRevisionOverlay button[type="submit"]').click();
    assert.equal((await revised).ok(), true);
    assert.equal(Number(stack.db.value(`SELECT amount FROM public.milestones WHERE quote_id = '${reviseDeal.quoteId}'`)), 55);
    assert.equal(stack.db.value(`SELECT status FROM public.quotes WHERE id = '${reviseDeal.quoteId}'`), 'SENT');

    console.log('STEP withdraw');
    await openThread(provider, A.user.id, withdrawDeal.requestId);
    await openDossier(provider.page, withdrawDeal.requestId);
    const withdrawn = provider.page.waitForResponse((r) => r.url().includes('withdraw_sent_quote'), { timeout: 15000 });
    await clickButton(provider.page, '^Retirer ma proposition$');
    await confirmLyann(provider.page);
    assert.equal((await withdrawn).ok(), true);
    assert.equal(stack.db.value(`SELECT status FROM public.quotes WHERE id = '${withdrawDeal.quoteId}'`), 'WITHDRAWN');

    console.log('STEP cancel-refuse');
    await openThread(requester, B.user.id, refuseDeal.requestId);
    await openDossier(requester.page, refuseDeal.requestId);
    const cancelHits = [];
    requester.page.on('response', (res) => {
        if (res.url().includes('/v1/milestones/request-cancel')) cancelHits.push(res.status());
    });
    await clickButton(requester.page, 'Demander l[’\']annulation');
    await confirmLyann(requester.page);
    await requester.page.waitForFunction(() => true, null, { timeout: 1000 }).catch(() => {});
    await clickButton(requester.page, 'Demander l[’\']annulation').catch(() => {});
    if (await requester.page.locator('#lyannDialogOverlay').getByRole('button', { name: 'Confirmer', exact: true }).isVisible().catch(() => false)) {
        await confirmLyann(requester.page);
    }
    await requester.page.waitForTimeout(400);
    assert.equal(stack.db.value(`SELECT cancellation_status FROM public.milestones WHERE id = '${refuseDeal.milestoneId}'`), 'REQUESTED');
    assert.ok(cancelHits.every((status) => status === 200));
    assert.equal(stack.db.value(`SELECT count(*) FROM public.notifications WHERE title = 'Annulation demandée' AND user_id = '${B.user.id}'`), '1');
    await openThread(provider, A.user.id, refuseDeal.requestId);
    await openDossier(provider.page, refuseDeal.requestId);
    const refused = provider.page.waitForResponse((r) => r.url().includes('/v1/milestones/decide-cancel'), { timeout: 15000 });
    await clickButton(provider.page, '^Je continue$');
    assert.equal((await refused).ok(), true);
    assert.equal(stack.db.value(`SELECT cancellation_status FROM public.milestones WHERE id = '${refuseDeal.milestoneId}'`), 'REFUSED');
    assert.equal(stack.db.value(`SELECT status FROM public.milestones WHERE id = '${refuseDeal.milestoneId}'`), 'IN_PROGRESS');

    console.log('STEP cancel-accept');
    await openThread(requester, B.user.id, acceptDeal.requestId);
    await openDossier(requester.page, acceptDeal.requestId);
    await clickButton(requester.page, 'Demander l[’\']annulation');
    await confirmLyann(requester.page);
    await requester.page.waitForTimeout(400);
    assert.equal(stack.db.value(`SELECT cancellation_status FROM public.milestones WHERE id = '${acceptDeal.milestoneId}'`), 'REQUESTED');
    await openThread(provider, A.user.id, acceptDeal.requestId);
    await openDossier(provider.page, acceptDeal.requestId);
    const accepted = provider.page.waitForResponse((r) => r.url().includes('/v1/milestones/decide-cancel'), { timeout: 15000 });
    await clickButton(provider.page, 'Accepter l[’\']annulation');
    await confirmLyann(provider.page);
    assert.equal((await accepted).ok(), true);
    assert.equal(stack.db.value(`SELECT cancellation_status FROM public.milestones WHERE id = '${acceptDeal.milestoneId}'`), 'ACCEPTED');
    await openThread(requester, B.user.id, acceptDeal.requestId);
    await openDossier(requester.page, acceptDeal.requestId);
    // Après accord, seul le demandeur peut confirmer. Aucun débit de la doublure ici.
    const refund = requester.page.locator(`#chatTrackingOverlay [data-dossier-request="${acceptDeal.requestId}"] button[data-deal-action="refund"]`);
    try {
        await refund.waitFor({ state: 'visible' });
    } catch (error) {
        const sheet = requester.page.locator('#chatTrackingOverlay .chat-dossier-sheet');
        console.log('État après accord', await sheet.allInnerTexts(), j.state(acceptDeal.milestoneId));
        throw error;
    }
    assert.match(await refund.innerText(), /^Confirmer l[’']annulation \(90,00\s*€\)$/);
    assert.equal(stub.state.refunds.size, refundsBefore);

    console.log('STEP evidence');
    await openThread(requester, B.user.id, disputeDeals[0].requestId);
    await openDossier(requester.page, disputeDeals[0].requestId);
    const evidenceButton = await requester.page.evaluate(() => [...document.querySelectorAll('button, a, label')].some((el) => /preuve|justificatif|pièce jointe/i.test(el.innerText || '')));

    stack.db.query(`UPDATE public.payments SET payment_status = 'REFUNDED' WHERE milestone_id = '${acceptDeal.milestoneId}'`);
    stack.db.query(`UPDATE public.payments SET transfer_status = 'TRANSFERRED', stripe_transfer_id = 'tr_local_affichage' WHERE milestone_id = '${refuseDeal.milestoneId}'`);
    assert.equal(stub.state.transfers.size, transfersBefore);

    async function openFinances(session) {
        const { page } = session;
        await page.goto(`${harness.origin}/discover.html`, { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => {
            const auth = window.LYANN_AUTH_STATE;
            return document.body.classList.contains('user-is-logged-in') || (auth && typeof auth.isAuthenticated === 'function' && auth.isAuthenticated());
        }, null, { timeout: 15000 });
        await page.locator('.nav-profile-btn').click();
        const finances = page.locator('#userAccountModal .sidebar-nav-btn').filter({ hasText: /Finances/ });
        try {
            await finances.waitFor({ timeout: 20000 });
        } catch (err) {
            const snap = await page.locator('#userAccountModal').innerText().catch(() => '');
            throw new Error('finances absentes | ' + snap.slice(0, 400) + ' | ' + err.message);
        }
        const financeLoad = page.waitForResponse((r) => r.url().includes('/payments') && r.request().method() === 'GET', { timeout: 15000 });
        await finances.click();
        assert.equal((await financeLoad).ok(), true);
    }

    console.log('STEP history');
    await openFinances(requester);
    await requester.page.locator('[data-unified-finance]').getByRole('button', { name: 'Dépenses', exact: true }).click();
    await requester.page.waitForFunction(() => /Remboursé/.test(document.querySelector('[data-unified-finance]')?.innerText || ''), null, { timeout: 8000 });
    await requester.page.locator('[data-unified-finance]').getByRole('button', { name: 'Gains', exact: true }).click();
    await requester.page.waitForFunction(() => /Pas encore de gain/.test(document.querySelector('[data-unified-finance]')?.innerText || ''), null, { timeout: 8000 });
    await requester.page.locator('[data-unified-finance]').getByRole('button', { name: 'Tout', exact: true }).click();
    const requesterLedger = await requester.page.locator('[data-unified-finance]').innerText();
    assert.match(requesterLedger, /Remboursé/);
    assert.match(requesterLedger, /Paiement sécurisé|Dépenses sécurisées/);

    await openFinances(provider);
    await provider.page.locator('[data-unified-finance]').getByRole('button', { name: 'Gains', exact: true }).click();
    await provider.page.waitForFunction(() => /Transfert Stripe créé|À recevoir/.test(document.querySelector('[data-unified-finance]')?.innerText || ''), null, { timeout: 8000 });
    const providerLedger = await provider.page.locator('[data-unified-finance]').innerText();
    assert.match(providerLedger, /Transfert Stripe créé/);
    assert.match(providerLedger, /tr_local_affichage|commission|net /);

    console.log('STEP bell');
    await provider.page.evaluate(() => { if (typeof window.closeUserAccountModal === 'function') window.closeUserAccountModal(); });
    await provider.page.locator('#navNotifBtn').click({ timeout: 8000 });
    await provider.page.waitForFunction(() => /Annulation demandée/.test(document.getElementById('notificationsModal')?.innerText || ''), null, { timeout: 15000 });

    console.log('STEP admin');
    const admin = await login(financeEmail, 'admin.html');
    admin.page.on('dialog', async (dialog) => {
        if (dialog.type() === 'prompt') await dialog.accept('Décision locale, aucun argent');
        else await dialog.accept();
    });
    await admin.page.fill('#adminEmail', financeEmail);
    await admin.page.fill('#adminPassword', PASSWORD);
    await admin.page.waitForFunction(() => window.AUTH_STATE && window.AUTH_STATE !== 'LOADING', null, { timeout: 15000 });
    await admin.page.locator('#btnAdminSubmit').click();
    await admin.page.waitForFunction(() => window.AUTH_STATE === 'AUTHORIZED', null, { timeout: 20000 });
    const stayed = await admin.page.evaluate(async () => {
        window.runAdminAuthCheck('BOOT');
        window.runAdminAuthCheck('SIGNED_IN_EVENT');
        const start = Date.now();
        while (window.AUTH_STATE === 'LOADING' && Date.now() - start < 8000) {
            await new Promise((resolve) => setTimeout(resolve, 100));
        }
        const user = window.currentAdminUser || {};
        return { state: window.AUTH_STATE, role: user.role, star: (user.permissions || []).includes('*') };
    });
    assert.equal(stayed.state, 'AUTHORIZED');
    assert.equal(stayed.role, 'FINANCE');
    assert.equal(stayed.star, false);

    async function openSection(sectionId) {
        await admin.page.locator(`.admin-nav-item[data-section="${sectionId}"]`).evaluate((el) => {
            const group = el.closest('details');
            if (group) group.open = true;
            el.click();
        });
    }
    const feeCents = Number(stack.db.value(`SELECT customer_fee_cents FROM public.payments WHERE milestone_id = '${refuseDeal.milestoneId}'`));
    await openSection('sec-finances');
    await admin.page.waitForFunction((cents) => {
        const text = document.getElementById('paymentsAdminTableBody')?.innerText || '';
        const euros = (Number(cents) / 100).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });
        return text.includes(euros) && /REFUNDED|SUCCEEDED/.test(text);
    }, feeCents, { timeout: 15000 });
    await openSection('sec-payouts');
    await admin.page.waitForFunction(() => /tr_local_affichage/.test(document.getElementById('payoutsAdminTableBody')?.innerText || ''), null, { timeout: 15000 });
    await openSection('sec-invoices');
    await admin.page.waitForFunction(() => /encaissé|SUCCEEDED/.test(document.getElementById('invoicesAdminTableBody')?.innerText || ''), null, { timeout: 15000 });
    await admin.page.locator('#openCommandPaletteBtn').click();
    await admin.page.locator('#commandPaletteInput').fill('versement');
    await admin.page.locator('#commandPaletteResults .command-palette-item').filter({ hasText: /Versement/i }).first().click();
    await admin.page.waitForFunction(() => /tr_local_affichage/.test(document.getElementById('payoutsAdminTableBody')?.innerText || ''), null, { timeout: 15000 });

    console.log('STEP settlements');
    await openSection('sec-disputes');
    for (const row of disputeDeals) {
        const button = admin.page.locator(`button[onclick*="${row.disputeId}"]`).filter({ hasText: row.pct + '/' + (100 - row.pct) });
        await button.waitFor({ timeout: 15000 });
        await admin.page.evaluate(() => {
            const notice = document.getElementById('adminGlobalNotice');
            if (notice) notice.textContent = '';
        });
        const saved = admin.page.waitForResponse((res) => res.url().includes('/settlement') && res.request().method() === 'POST', { timeout: 15000 });
        await button.click();
        const response = await saved;
        const body = await response.json().catch(() => ({}));
        assert.equal(response.ok(), true, JSON.stringify(body));
        assert.equal(stack.db.value(`SELECT provider_share_pct FROM public.disputes WHERE id = '${row.disputeId}'`), String(row.pct));
        assert.equal(stack.db.value(`SELECT settlement_status FROM public.disputes WHERE id = '${row.disputeId}'`), 'PLANNED');
    }
    assert.equal(stub.state.refunds.size, refundsBefore);
    assert.equal(stub.state.transfers.size, transfersBefore);
    assert.equal(evidenceButton, false);
    console.log('EVIDENCE absent du dossier');
});
