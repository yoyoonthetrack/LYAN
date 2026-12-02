const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const chat = fs.readFileSync(path.join(root, 'chat-logic.js'), 'utf8');
const stack = fs.readFileSync(path.join(root, 'chat-surface-stack.js'), 'utf8');
const handler = chat.slice(chat.indexOf('async function handleDirectPriceFormSubmit'), chat.indexOf('async function handleProposeDateFormSubmit'));

test('one tap sends the direct offer and a second tap does not start another send', () => {
    assert.match(handler, /if \(directOfferSendLock\) return;/);
    assert.match(handler, /directOfferSendLock = true;/);
    assert.ok(handler.indexOf('ensureOfferLegalStatus') < handler.indexOf('setDirectOfferBusy(true)'));
    assert.match(chat, /directOfferButtonEl\.type = 'button'/);
    assert.match(chat, /addEventListener\('click', \(event\) => \{\s*console\.warn\('\[LYANN\] offer-click'\);\s*handleDirectPriceFormSubmit\(event\);/);
    assert.doesNotMatch(chat, /document\.addEventListener\('submit', \(e\) => \{\s*if \(e\.target && \(e\.target\.id === 'directPriceForm'/);
});

test('the sender sees a pending state, then either a confirmation or the reason it failed', () => {
    assert.match(handler, /setDirectOfferStatus\('Envoi de l’offre…', 'pending'\)/);
    assert.match(handler, /setDirectOfferStatus\('Offre envoyée\.', 'ok'\)/);
    assert.match(handler, /Une offre est déjà en attente/);
    assert.match(chat, /node\.setAttribute\('role', 'status'\)/);
    assert.match(stack, /Indiquez le montant proposé avant d’envoyer l’offre\./);
    assert.doesNotMatch(stack, /Indique le montant proposé/);
});

test('the annonce that was opened stays the one that receives the offer', () => {
    const apply = chat.slice(chat.indexOf('function applyDossierToContact'), chat.indexOf('function cancelDealContextRefresh'));
    assert.match(apply, /const openedRequestId = contact\.requestId \|\| null;/);
    assert.match(apply, /if \(contact\.missionAmbiguous && !openedRequestId\)/);
    assert.match(apply, /String\(dossier\.requestId\) !== String\(openedRequestId\)/);
    const creator = chat.slice(chat.indexOf('async function createProductionQuoteForContact'), chat.indexOf('function invalidateActiveQuoteContext'));
    assert.match(creator, /openedRequest && openedRequest\.id/);
    assert.match(creator, /dataset\.offerRequestId/);
    assert.match(creator, /publishedId/);
    assert.doesNotMatch(creator, /\(contact && contact\.requestId\)/);
    const starter = chat.slice(chat.indexOf('async function beginAnytimeQuote'), chat.indexOf('function paintChatPairButtons'));
    assert.match(starter, /publishedRequestOnContact/);
    assert.match(starter, /contact\.direct = false/);
    assert.match(starter, /keepOpened/);
});
