'use strict';
// Finalisation UI messagerie : filtres de missions visibles, récapitulatif financier lisible, bouton Envoyer cohérent.
// Contrôles statiques : aucune règle de paiement n'est modifiée (les montants viennent des fonctions existantes).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { test } = require('node:test');

const style = fs.readFileSync('style.css', 'utf8');
const chat = fs.readFileSync('chat-logic.js', 'utf8');
const surfaces = fs.readFileSync('mission-surfaces.js', 'utf8');
const rule = (css, selector) => {
    const at = css.indexOf(`${selector} {`);
    assert.ok(at >= 0, `rule ${selector} exists`);
    return css.slice(at, css.indexOf('}', at));
};

test('les cinq filtres « Dossiers ensemble » restent visibles : retour à la ligne, pas de défilement horizontal caché', () => {
    const filters = rule(style, '.chat-mission-picker-filters');
    assert.match(filters, /flex-wrap:\s*wrap/);
    assert.doesNotMatch(filters, /overflow-x:\s*auto/);
    for (const label of ['Ouvertes', 'En cours', 'En attente', 'Terminées', 'Annulées']) assert.match(surfaces, new RegExp(`>${label}<`));
    assert.match(surfaces, /chat-mission-filter-count/, 'chaque filtre affiche le nombre de missions');
    assert.match(surfaces, /aria-pressed/, 'état actif exposé aux lecteurs d\'écran');
    assert.match(rule(style, '.chat-mission-filter'), /min-height:\s*40px/);
});

test('la carte dossier distingue prestation, frais de protection, total à payer et avancement par jalon', () => {
    const money = chat.slice(chat.indexOf('function buildDossierMoney'), chat.indexOf('function paintActiveDossierCard'));
    for (const label of ['Prestation', 'Frais de protection', 'Total à payer', 'Déjà sécurisé (prestation)', 'Prestation libérée au Lyanneur (brut)', 'Prestation libérée (brut)', 'Versé sur votre compte (net de commission)', 'Déjà remboursé', 'Reste à financer (prestation)', 'Reste à payer, frais inclus', 'historique conservé']) {
        assert.ok(money.includes(label), label);
    }
    assert.ok(money.includes("'Versé sur votre compte (net de commission)', dossierEuros(breakdown.released.providerNetCents)"));
    assert.match(money, /forecastQuoteCharges\(liveMilestones, quote && quote\.fee_policy_version\)/, 'les totaux viennent de la fonction existante, sur les jalons non annulés');
    assert.match(money, /dossierBreakdown\(quote\)/, 'la répartition vient de la lecture seule des jalons et paiements');
    assert.match(money, /chaque paiement ne couvre que son jalon/);
    assert.match(money, /Annulé avant tout paiement/);
    assert.match(money, /remboursement non encore confirmé/);
    assert.doesNotMatch(money, /\*\s*0\.0|\* 1\.0|\/ 100 \*|Math\.(floor|ceil)\(.*fee/i, 'aucun nouveau calcul de frais');
    const card = chat.slice(chat.indexOf('function paintActiveDossierCard'), chat.indexOf('async function refreshDealContext'));
    assert.match(card, /À régler pour ce jalon :/);
    assert.match(card, /policy\.payableTotalForMilestone\(payMilestone, quote\.fee_policy_version\)/, 'le tarif est celui du devis, jamais un taux par défaut');
    assert.match(money, /Commission LYANN/, 'le Lyanneur voit sa commission, pas des frais demandeur');
    assert.match(money, /Net prévu après commission/);
    assert.match(card, /de prestation \+ ' \+ dossierEuros\(payable\.feeCents\) \+ ' de frais de protection LYANN · total confirmé avant validation/);
    assert.match(card, /Total à payer, frais de protection inclus, confirmé avant validation/, 'sans total calculable : aucune valeur inventée');
    assert.match(chat, /Payer & Bloquer ' \+ dossierEuros\(Number\(amounts\.customer_total_cents\)\)/, 'le bouton de validation répète le total confirmé par le serveur');
    assert.match(style, /\.chat-dossier-money-row\.is-total/);
    assert.match(style, /\.chat-dossier-cancelled/);
});

test('le libellé du bouton de paiement et les règles de paiement ne sont pas modifiés par la finalisation', () => {
    const eligibility = fs.readFileSync('quote-payment-eligibility.js', 'utf8');
    assert.match(eligibility, /'Sécuriser le ' \+ stepPrefix \+ ' \(' \+ euros\(milestone\.amount\) \+ '\)'/);
});

test('le bouton Envoyer utilise le vert plein des autres actions (pas de blanc sur or)', () => {
    const send = rule(style, '.chat-send-btn-mobile.btn-primary');
    assert.match(send, /--lyann-green-cta-start/);
    assert.match(send, /color:\s*#fff/);
    assert.match(style, /\.chat-send-btn-mobile\.btn-primary:focus-visible/);
});
