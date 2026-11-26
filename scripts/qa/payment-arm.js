#!/usr/bin/env node
'use strict';

/*
 * Arme / désarme le verrou financier du backend de test QA (voir money-gate.js). À n'exécuter qu'après confirmation explicite de l'utilisateur.
 *   node scripts/qa/payment-arm.js status
 *   node scripts/qa/payment-arm.js arm payment-intent [--ttl 10m] [--uses 1] [--note "jalon 1"]
 *   node scripts/qa/payment-arm.js arm connect-account,connect-onboarding-link --ttl 15m --uses 3
 *   node scripts/qa/payment-arm.js disarm
 * Identifiants : connect-account, connect-onboarding-link, customer-session, payment-intent, transfer, refund.
 */

const { FENCE_IDS, readArm, writeArm, disarm, ARM_FILE } = require('./money-gate');

function parseDuration(text) {
    const m = /^(\d+)\s*(s|m|h)$/.exec(String(text || '10m'));
    if (!m) throw new Error('durée illisible (exemples : 90s, 10m, 1h)');
    return Number(m[1]) * { s: 1000, m: 60000, h: 3600000 }[m[2]];
}

function main(argv = process.argv.slice(2)) {
    const [cmd, ids] = argv;
    const arg = (n, d) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : d; };
    if (cmd === 'status' || !cmd) {
        const arm = readArm();
        console.log(arm
            ? 'ARMÉ : ' + arm.routes.join(', ') + ' — ' + arm.uses + ' usage(s), expire ' + new Date(arm.expiresAt).toISOString() + (arm.note ? ' — ' + arm.note : '')
            : 'NON ARMÉ : toute opération financière du backend QA est refusée (403 QA_MONEY_NOT_ARMED).');
        return 0;
    }
    if (cmd === 'disarm') { console.log(disarm() ? 'désarmé' : 'déjà non armé'); return 0; }
    if (cmd === 'arm') {
        writeArm({ routes: String(ids || '').split(',').map((s) => s.trim()).filter(Boolean), ttlMs: parseDuration(arg('--ttl', '10m')), uses: Number(arg('--uses', '1')), note: arg('--note', '') });
        console.log('armé (' + ARM_FILE + ') : ' + String(ids) + ' — voir « status »');
        return 0;
    }
    console.error('usage : status | arm <' + FENCE_IDS.join('|') + '> [--ttl 10m] [--uses 1] [--note …] | disarm');
    return 2;
}

if (require.main === module) { try { process.exitCode = main(); } catch (e) { console.error('refusé : ' + e.message); process.exitCode = 2; } }
module.exports = { main, parseDuration };
