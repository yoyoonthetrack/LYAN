#!/usr/bin/env node
'use strict';

// Ajoute ou retire un bêta-testeur Stripe Test par e-mail.
// La liste est lue en base à chaque paiement : aucun redéploiement.
// Usage : node scripts/stripe-test-beta-user.js add|remove personne@example.com

const { execFileSync } = require('child_process');
const path = require('path');

const EMAIL = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i;
const action = String(process.argv[2] || '');
const email = String(process.argv[3] || '').trim().toLowerCase();
const psql = path.join(__dirname, 'new-production-psql.sh');

if ((action !== 'add' && action !== 'remove') || !EMAIL.test(email)) {
    console.error('Usage: node scripts/stripe-test-beta-user.js add|remove personne@example.com');
    process.exit(2);
}

function query(sql) {
    return execFileSync(psql, ['-v', 'email=' + email, '-At', '-c', sql], { encoding: 'utf8' }).trim();
}

const userId = query("SELECT id FROM auth.users WHERE lower(email) = lower(:'email') LIMIT 1;");
if (!userId) {
    console.error('Compte introuvable.');
    process.exit(1);
}

if (action === 'add') {
    query(`
        INSERT INTO public.lyann_stripe_test_beta (user_id)
        SELECT id FROM auth.users WHERE lower(email) = lower(:'email')
        ON CONFLICT (user_id) DO NOTHING;
    `);
    console.log('Bêta-testeur autorisé pour Stripe Test.');
} else {
    query(`
        DELETE FROM public.lyann_stripe_test_beta
        WHERE user_id = (SELECT id FROM auth.users WHERE lower(email) = lower(:'email'));
    `);
    console.log('Bêta-testeur retiré de Stripe Test.');
}
