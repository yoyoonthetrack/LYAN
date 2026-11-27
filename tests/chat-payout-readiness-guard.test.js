'use strict';

// Garde de source : la peinture des actions d'un dossier ne doit pas se relancer tant que l'état de versement du Lyanneur est inconnu.
// Constat (reproduit en navigateur, sans le module de versement) : sans cette garde, chaque peinture relançait la vérification, qui se
// résolvait aussitôt sans rien mémoriser, et l'onglet bouclait sans fin (page figée). Avec la garde, la page reste réactive.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

test('paintDossierActions ne se repeint pas tant que l’état de versement est inconnu', () => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'chat-logic.js'), 'utf8');
    const start = source.indexOf('if (checking) {');
    assert.ok(start > 0);
    const block = source.slice(start, source.indexOf('}).catch(() => {});', start));
    const guard = block.indexOf('if (!payoutReadinessByUser.has(providerId)) return;');
    const repaint = block.indexOf('paintDossierActions(host, dossier, quotes);');
    assert.ok(guard > 0 && repaint > guard, 'la garde précède la nouvelle peinture');
});
