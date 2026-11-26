/**
 * LYANN — politique tarifaire versionnée (source de vérité unique du calcul des commissions).
 *
 * Chaque devis est rattaché, à sa création, à UNE version de politique, qui ne change plus jamais. Chaque paiement
 * garde la version et les centimes calculés au moment où il a été créé. Les versions sont immuables : on n'édite jamais
 * une version existante, on en ajoute une.
 *
 *   v1_3_3 : frais demandeur 3 % (minimum 1,49 € par jalon) + retenue Lyanneur 3 %   — devis et paiements historiques
 *   v2_5_5 : frais demandeur 5 % (minimum 1,49 € par jalon) + retenue Lyanneur 5 %   — nouveaux devis après activation
 *
 * Une ligne sans version (créée avant le versionnement) est v1_3_3. Une version inconnue est REFUSÉE, jamais devinée :
 * calculer au mauvais taux modifierait un montant sans le consentement de la personne qui paie.
 *
 * Quelle version s'applique aux NOUVEAUX devis est décidé côté base (table fee_policy_settings, migration 110), pas ici.
 * Ce fichier ne porte que les règles. Les mêmes valeurs sont graînées dans la table SQL fee_policies ; un test de
 * non-régression compare les deux.
 *
 * Arrondi : centime le plus proche, moitié vers le haut ((centimes × pourcentage + 50) / 100, en entiers).
 */
(function (root, factory) {
    const api = factory();
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    root.LYANN_FEE_POLICY = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
    'use strict';

    const LEGACY_VERSION = 'v1_3_3';

    const POLICIES = Object.freeze({
        v1_3_3: Object.freeze({ version: 'v1_3_3', customerPercent: 3, providerPercent: 3, customerMinimumCents: 149 }),
        v2_5_5: Object.freeze({ version: 'v2_5_5', customerPercent: 5, providerPercent: 5, customerMinimumCents: 149 })
    });

    function normalizeVersion(version) {
        if (version == null || version === '') return LEGACY_VERSION;
        return String(version);
    }

    /** Politique de la version, ou null si elle est inconnue. Une version absente vaut v1_3_3. */
    function find(version) {
        const key = normalizeVersion(version);
        return Object.prototype.hasOwnProperty.call(POLICIES, key) ? POLICIES[key] : null;
    }

    /** Comme find, mais lève une erreur de code FEE_POLICY_UNKNOWN pour une version inconnue. */
    function resolve(version) {
        const policy = find(version);
        if (!policy) {
            const error = new Error('Politique tarifaire inconnue : ' + normalizeVersion(version));
            error.code = 'FEE_POLICY_UNKNOWN';
            throw error;
        }
        return policy;
    }

    function halfUpPercent(cents, percent) {
        return (cents * BigInt(percent) + 50n) / 100n;
    }

    function toBigIntCents(value) {
        if (typeof value === 'bigint') return value;
        const n = Number(value);
        if (!Number.isSafeInteger(n)) throw new Error('Montant en centimes illisible.');
        return BigInt(n);
    }

    /** Calcul exact, en centimes entiers. Retourne des nombres (jamais de flottant intermédiaire). */
    function calculate(serviceCents, version) {
        const policy = resolve(version);
        const service = toBigIntCents(serviceCents);
        if (service <= 0n) throw new Error('Le montant de la partie doit être supérieur à 0 centime.');
        const providerFee = halfUpPercent(service, policy.providerPercent);
        const rawCustomerFee = halfUpPercent(service, policy.customerPercent);
        const minimum = BigInt(policy.customerMinimumCents);
        const customerFee = rawCustomerFee > minimum ? rawCustomerFee : minimum;
        return {
            fee_policy_version: policy.version,
            service_amount_cents: Number(service),
            customer_fee_cents: Number(customerFee),
            customer_total_cents: Number(service + customerFee),
            provider_fee_cents: Number(providerFee),
            provider_net_cents: Number(service - providerFee),
            lyann_revenue_cents: Number(customerFee + providerFee),
            customer_minimum_applied: rawCustomerFee < minimum
        };
    }

    /** Commission Lyanneur (en %) de la version : sert aux règlements de litige, jamais un taux fixe. */
    function providerPercent(version) {
        return resolve(version).providerPercent;
    }

    function customerPercent(version) {
        return resolve(version).customerPercent;
    }

    function formatCents(cents) {
        return (Number(cents) / 100).toFixed(2).replace('.', ',') + ' €';
    }

    function percentText(value) {
        return String(value) + ' %';
    }

    /** Textes affichés : « 5 %, min. 1,49 € » pour le demandeur, « 5 % » pour le Lyanneur. null si version inconnue. */
    function describe(version) {
        const policy = find(version);
        if (!policy) return null;
        return {
            version: policy.version,
            customerPercent: policy.customerPercent,
            providerPercent: policy.providerPercent,
            customerMinimumCents: policy.customerMinimumCents,
            customerRule: percentText(policy.customerPercent) + ', min. ' + formatCents(policy.customerMinimumCents),
            providerRule: percentText(policy.providerPercent),
            label: policy.customerPercent + ' % + ' + policy.providerPercent + ' %'
        };
    }

    return {
        LEGACY_VERSION: LEGACY_VERSION,
        POLICIES: POLICIES,
        normalizeVersion: normalizeVersion,
        find: find,
        resolve: resolve,
        calculate: calculate,
        providerPercent: providerPercent,
        customerPercent: customerPercent,
        describe: describe,
        halfUpPercent: halfUpPercent
    };
});
