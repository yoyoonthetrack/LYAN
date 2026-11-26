'use strict';

/**
 * LYANN — ANCIEN SERVEUR RACINE, NEUTRALISÉ (ne démarre plus).
 *
 * Ce fichier portait une tarification concurrente (commission de 3,5 % en destination charge, route create-intent),
 * un webhook qui marquait des paiements « SUCCEEDED » sans passer par la politique tarifaire versionnée, et servait
 * tout le dépôt (dotfiles compris) en statique. Rien de cela ne doit pouvoir créer ou valider un paiement.
 *
 * Le seul serveur financier est api/server.js (politique tarifaire versionnée par devis, garde-fous SQL) :
 *     npm start        → node api/server.js
 * Vercel exécute api/index.js, qui charge api/server.js ; ce fichier n'est ni déployé ni embarqué (.vercelignore, build_mobile).
 */

const message = [
    'server.js (racine) est désactivé : il portait une ancienne tarification (3,5 % / 3 % + 4,90 €).',
    'Utilisez « npm start » (api/server.js), le seul serveur de paiement qui applique la politique tarifaire versionnée.'
].join('\n');

if (require.main === module) {
    console.error(message);
    process.exit(1);
}

throw new Error(message);
