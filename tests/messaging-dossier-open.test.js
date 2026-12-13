'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
const chat = fs.readFileSync(path.join(root, 'chat-logic.js'), 'utf8');
const revision = require('../quote-revision.js');

function bootRepository(client) {
    const context = { console };
    context.window = context;
    vm.createContext(context);
    vm.runInContext(fs.readFileSync(path.join(root, 'data-cache.js'), 'utf8'), context);
    context.LYANN_QUOTE_REVISION = revision;
    context.LYANN_API_CLIENT = client;
    vm.runInContext(fs.readFileSync(path.join(root, 'messaging-repository.js'), 'utf8'), context);
    return context.LYANN_MESSAGING_REPOSITORY;
}

function supabaseFor(rows, started, gates) {
    return {
        from(table) {
            const query = {
                select(columns) {
                    started.push({ table, columns, at: gates.phase });
                    return query;
                },
                eq() { return query; },
                in() { return query; },
                or() { return query; },
                order() { return query; },
                then(onOk, onErr) {
                    return Promise.resolve(rows(table)).then(onOk, onErr);
                }
            };
            return query;
        }
    };
}

test('a known dossier reads the quote with its milestones and payments in one wave', async () => {
    const started = [];
    const gates = { phase: 'build' };
    const requestId = '35fcb641-2a3a-4b26-ad37-0a62a07c9dd5';
    const invitationId = '71955679-d79e-4678-a616-6db36e8f1bd1';
    const rows = (table) => {
        if (table === 'quotes') {
            return { data: [{ id: 'q1', request_id: requestId, request_invitation_id: invitationId, status: 'ACCEPTED', requester_id: 'user-a', provider_id: 'user-b', version: 1 }], error: null };
        }
        if (table === 'request_invitations') {
            return { data: [{ id: invitationId, request_id: requestId, status: 'ACCEPTED' }], error: null };
        }
        return { data: [], error: null };
    };
    const client = {
        supabase: supabaseFor(rows, started, gates),
        listMissionsBetween() {
            started.push({ table: 'missions', columns: 'pair', at: gates.phase });
            return Promise.resolve([]);
        }
    };
    const repo = bootRepository(client);
    const quotes = await repo.getQuoteContext('user-a', 'user-b', { requestId, invitationId, fresh: true });
    const paymentIndex = started.findIndex((row) => row.table === 'payments');
    const beforePayments = started.slice(0, paymentIndex).map((row) => row.table);
    assert.ok(beforePayments.includes('quotes'));
    assert.ok(beforePayments.includes('request_invitations'));
    assert.ok(beforePayments.includes('missions'));
    assert.equal(quotes.length, 1);
    assert.equal(quotes[0].id, 'q1');
    const paymentReads = started.filter((row) => row.table === 'payments');
    assert.equal(paymentReads.length, 1);
    assert.match(paymentReads[0].columns, /stripe_funds/);
    assert.match(paymentReads[0].columns, /fee_policy_version/);
    const enrichTables = started.filter((row) => row.at === 'build' || row.table === 'milestones' || row.table === 'payments').map((row) => row.table);
    assert.ok(enrichTables.includes('milestones'));
    assert.equal(started.filter((row) => row.columns === 'id,stripe_funds').length, 0);
    assert.equal(started.filter((row) => row.columns === 'id,fee_policy_version').length, 0);
});

test('the second open of the same dossier reuses the quote context', async () => {
    let quoteReads = 0;
    const requestId = '35fcb641-2a3a-4b26-ad37-0a62a07c9dd5';
    const invitationId = '71955679-d79e-4678-a616-6db36e8f1bd1';
    const client = {
        supabase: {
            from(table) {
                const query = {
                    select() {
                        if (table === 'quotes') quoteReads += 1;
                        return query;
                    },
                    eq() { return query; },
                    in() { return query; },
                    or() { return query; },
                    order() { return query; },
                    then(onOk, onErr) {
                        const data = table === 'quotes'
                            ? [{ id: 'q1', request_id: requestId, request_invitation_id: invitationId, status: 'SENT', requester_id: 'user-a', provider_id: 'user-b' }]
                            : (table === 'request_invitations' ? [{ id: invitationId, request_id: requestId, status: 'ACCEPTED' }] : []);
                        return Promise.resolve({ data, error: null }).then(onOk, onErr);
                    }
                };
                return query;
            }
        },
        listMissionsBetween() { return Promise.resolve([]); }
    };
    const api = bootRepository(client);
    const first = await api.getQuoteContext('user-a', 'user-b', { requestId, invitationId });
    const second = await api.getQuoteContext('user-a', 'user-b', { requestId, invitationId });
    assert.equal(first.length, 1);
    assert.equal(second.length, 1);
    assert.equal(quoteReads, 1);
});

test('opening a thread does not wait on the profile or the payment configuration to fetch the dossier', () => {
    const open = chat.slice(chat.indexOf('window.__LYANN_CHAT_CORE_OPEN'), chat.indexOf('let chatRefreshInFlight'));
    const profileAwait = open.indexOf('await Promise.all([supportPromise, profilePromise, requestPromise])');
    const flight = open.indexOf("openingDealFlight = refreshDealContext('thread-open')");
    assert.ok(flight > 0);
    assert.ok(profileAwait > flight);
    const painter = chat.slice(chat.indexOf('async function paintDealContextFromServer'), chat.indexOf('function dossierHistoryLines'));
    assert.match(painter, /void stripeTestCheckoutAllowed\(\)/);
    assert.doesNotMatch(painter, /await stripeTestCheckoutAllowed\(\)/);
    const card = chat.slice(chat.indexOf('function paintActiveDossierCard'), chat.indexOf('async function refreshDealContext'));
    assert.match(card, /: 'unknown'/);
    assert.match(card, /securePaymentsOpen !== true/);
    assert.match(card, /action\.id === 'pay' \|\| action\.id === 'release' \|\| action\.id === 'confirm_partial' \|\| action\.id === 'refund'/);
    const refresh = chat.slice(chat.indexOf('window.refreshChatUI = async function'), chat.indexOf('const quoteActionLocks'));
    const deal = refresh.indexOf("refreshDealContext('thread-open')");
    const catalog = refresh.indexOf('await loadPairDossiers');
    assert.ok(deal > 0 && catalog > deal);
    assert.match(refresh, /await Promise\.all\(\[messagesPromise, cardDone\]\)/);
});
