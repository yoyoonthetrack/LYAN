'use strict';

// À charger avec NODE_OPTIONS="--require ..." par la pile QA locale UNIQUEMENT : redirige require('stripe') vers la doublure locale
// (http://127.0.0.1:$LYANN_QA_STRIPE_STUB_PORT). Sans cette variable, ou avec une clé qui n'est pas sk_test_, le module est laissé intact.
const Module = require('module');
const original = Module._load;
Module._load = function patchedLoad(request, parent, isMain) {
    const loaded = original.apply(this, arguments);
    const port = process.env.LYANN_QA_STRIPE_STUB_PORT;
    if (request !== 'stripe' || !port || loaded.__lyannStubbed) return loaded;
    const Real = loaded;
    function Stripe(key, config) {
        if (!/^sk_test_/.test(String(key || ''))) throw new Error('doublure Stripe locale : seule une clé sk_test_ est admise');
        return Real(key, { host: '127.0.0.1', port: Number(port), protocol: 'http', maxNetworkRetries: 0, ...(config || {}) });
    }
    Object.setPrototypeOf(Stripe, Real);
    Object.assign(Stripe, Real);
    Stripe.__lyannStubbed = true;
    return Stripe;
};
