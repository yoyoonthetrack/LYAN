'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const chat = fs.readFileSync(path.join(__dirname, '../chat-logic.js'), 'utf8');
const css = fs.readFileSync(path.join(__dirname, '../style.css'), 'utf8');
const header = fs.readFileSync(path.join(__dirname, '../universe-header.css'), 'utf8');

test('a shared star control paints the chosen note and leaves the stored value alone', () => {
    assert.match(chat, /window\.mountLyannStars = function/);
    assert.match(chat, /role', 'radiogroup'/);
    assert.match(chat, /aria-label', note \+ ' sur 5'/);
    assert.match(chat, /value\.textContent = shown \+ '\/5'/);
    assert.match(chat, /select\.value = String\(note\)/);
    assert.match(chat, /ArrowRight/);
    assert.match(chat, /upgradeLyannStarSelects/);
    assert.match(chat, /publishPeerReview\(picker\.value/);
    assert.match(css, /lyann-stars button\.is-on/);
    assert.match(css, /color: #E5B345/);
    assert.match(css, /color: #B7AFA3/);
});

test('the three universe titles share one Newsreader cut', () => {
    assert.doesNotMatch(header, /banner-title-j/);
    assert.doesNotMatch(header, /"WONK"/);
    assert.doesNotMatch(header, /font-family: 'Gelasio'/);
    assert.doesNotMatch(header, /font-family: 'Fraunces'/);
    assert.match(header, /\.banner-title \{[^}]*font-family: 'Newsreader'/);
    const feed = fs.readFileSync(path.join(__dirname, '../feed.html'), 'utf8');
    const results = fs.readFileSync(path.join(__dirname, '../results.html'), 'utf8');
    assert.match(feed, /<h1 class="banner-title">Bokantaj<\/h1>/);
    // Phase 3.1A: Lyanneurs / Annonces use one compact photo header; the visible title is #explorerTitle (copy set by explorer-ui.js).
    assert.match(results, /<h1 id="explorerTitle" class="sr-only">Lyanneurs<\/h1>/);
    assert.match(fs.readFileSync(path.join(__dirname, '../explorer-ui.js'), 'utf8'), /title: 'Annonces', subtitle: 'Des besoins réels autour de vous'/);
    // Newsreader 700 est servie par l'application (vendor/fonts), plus par Google Fonts.
    assert.match(feed, /href="vendor\/fonts\/lyann-fonts\.css"/);
    assert.match(results, /href="vendor\/fonts\/lyann-fonts\.css"/);
    assert.match(fs.readFileSync(path.join(__dirname, '../vendor/fonts/lyann-fonts.css'), 'utf8'), /font-family: 'Newsreader';\s*font-style: normal;\s*font-weight: 700;/);
    assert.match(feed, /Territoire :/);
    assert.match(feed, /<option value="all">Tous<\/option>/);
});
