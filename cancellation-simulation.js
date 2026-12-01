(function (root, factory) {
    const api = factory();
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    root.LYANN_CANCELLATION_SIMULATION = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
    'use strict';

    function contractKind(providerStatus, requesterStatus) {
        const known = (value) => value === 'individual' || value === 'professional';
        if (!known(providerStatus) || !known(requesterStatus)) return 'unspecified';
        if (providerStatus === 'individual' && requesterStatus === 'individual') return 'peer';
        if (providerStatus === 'professional' && requesterStatus === 'individual') return 'professional_consumer';
        return 'professional_requester';
    }

    function simulateFromBreakdown(input) {
        const breakdown = input && input.breakdown;
        const status = String((input && input.milestoneStatus) || '').toUpperCase();
        const started = status !== 'FUNDED' && status !== 'PENDING';
        const contract = contractKind(input && input.providerLegalStatus, input && input.requesterLegalStatus);
        const base = {
            executed: false,
            stripe_refund: false,
            contract: contract,
            intermediation: 'lyann',
            early_execution_at: (input && input.earlyExecutionAt) || null,
            prorata: false
        };
        if (started) {
            return Object.assign({}, base, { regime: 'existing_after_start', simulated_refund_cents: null });
        }
        if (!breakdown || breakdown.consistent !== true) {
            return Object.assign({}, base, {
                regime: 'before_start',
                fee_decision: 'not_recorded',
                decided_refund_cents: null,
                automatic_refund: false,
                ordinary: { applies_when: 'fee_retention_authorized', simulated_refund_cents: null },
                legal_withdrawal: { applies_when: 'fee_refund_mandatory', simulated_refund_cents: null, prorata: false }
            });
        }
        const service = breakdown.remaining_service_cents;
        const fee = breakdown.customer_fee_cents - breakdown.refunded_fee_cents;
        const total = breakdown.remaining_total_cents;
        const retentionRecorded = input && input.feeRetentionAuthorized === true;
        const obligationRecorded = input && input.feeRefundMandatory === true;
        const ordinary = {
            applies_when: 'fee_retention_authorized',
            service_refund_cents: service,
            fees_retained_cents: fee,
            fee_refund_cents: 0,
            simulated_refund_cents: service
        };
        const withdrawal = {
            applies_when: 'fee_refund_mandatory',
            service_refund_cents: service,
            fee_refund_cents: fee,
            simulated_refund_cents: total,
            early_execution: Boolean(input && input.earlyExecutionAt),
            prorata: false
        };
        let decided = null;
        let feeDecision = 'not_recorded';
        if (retentionRecorded && obligationRecorded) {
            feeDecision = 'conflict';
        } else if (retentionRecorded) {
            feeDecision = 'retain_authorized';
            decided = service;
        } else if (obligationRecorded) {
            feeDecision = 'refund_mandatory';
            decided = total;
        }
        return Object.assign({}, base, {
            regime: 'before_start',
            fee_decision: feeDecision,
            decided_refund_cents: decided,
            automatic_refund: false,
            ordinary: ordinary,
            legal_withdrawal: withdrawal
        });
    }

    function euros(cents) {
        if (!Number.isInteger(cents)) return null;
        return (cents / 100).toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
    }

    function linesFor(simulation) {
        const lines = ['Simulation. Aucun remboursement n’est envoyé.'];
        if (!simulation || simulation.regime === 'existing_after_start') {
            lines.push('Cette étape n’est plus en attente de démarrage. La demande déjà prévue s’applique.');
            return lines;
        }
        const ordinary = simulation.ordinary || {};
        const withdrawal = simulation.legal_withdrawal || {};
        lines.push('Annulation ordinaire : si la conservation des frais est légalement autorisée, la prestation serait rendue (' + euros(ordinary.simulated_refund_cents) + ') et les frais LYANN (' + euros(ordinary.fees_retained_cents) + ') resteraient acquis.');
        lines.push('Rétractation légale : si le remboursement des frais est légalement obligatoire, la prestation et les frais seraient rendus (' + euros(withdrawal.simulated_refund_cents) + '). Aucune quote-part n’est calculée.');
        if (simulation.fee_decision === 'retain_authorized') lines.push('La conservation des frais est enregistrée.');
        else if (simulation.fee_decision === 'refund_mandatory') lines.push('Le remboursement des frais est enregistré comme obligatoire.');
        else if (simulation.fee_decision === 'conflict') lines.push('L’autorisation et l’obligation se contredisent. Aucun montant n’est décidé.');
        else lines.push('Aucune autorisation ni obligation n’est enregistrée. Le montant n’est pas décidé.');
        if (withdrawal.early_execution) lines.push('Une demande d’exécution anticipée est déjà conservée.');
        if (simulation.contract === 'peer') lines.push('Contrat entre particuliers. L’intermédiation LYANN reste distincte.');
        if (simulation.contract === 'professional_consumer') lines.push('Contrat professionnel-consommateur. L’intermédiation LYANN reste distincte.');
        return lines;
    }

    function paint(client) {
        const hosts = typeof document === 'undefined' ? [] : document.querySelectorAll('[data-cancellation-simulation]');
        if (!hosts.length || !client) return Promise.resolve();
        hosts.forEach((host) => { host.textContent = 'Préparation de la simulation…'; });
        return client.rpc('lyann_my_cancellation_preview').then((result) => {
            hosts.forEach((host) => {
                if (result.error) {
                    host.textContent = 'La simulation n’a pas pu être préparée.';
                    return;
                }
                const rows = Array.isArray(result.data) ? result.data : [];
                host.innerHTML = '<h4 class="account-section-heading">ANNULATION AVANT DÉMARRAGE</h4>'
                    + '<p>Simulation. Aucun remboursement n’est envoyé.</p>'
                    + (rows.length ? rows.map((row) => rowView(row)).join('') : '<p>Aucune prestation payée n’attend encore son démarrage.</p>');
                host.querySelectorAll('[data-cancellation-kind]').forEach((button) => {
                    button.addEventListener('click', () => record(client, button));
                });
            });
        });
    }

    function rowView(row) {
        const lines = linesFor(row.simulation).map((line) => '<p>' + line + '</p>').join('');
        const before = row.simulation && row.simulation.regime === 'before_start';
        return '<article>'
            + '<strong>' + escapeText(row.title || 'Prestation') + '</strong>'
            + lines
            + (before ? '<button type="button" class="btn btn-primary" data-cancellation-kind="ordinary_before_start" data-payment="' + row.payment_id + '">Conserver l’annulation ordinaire</button>' : '')
            + (before ? '<button type="button" class="btn btn-outline" data-cancellation-kind="legal_withdrawal" data-payment="' + row.payment_id + '">Conserver la demande de rétractation</button>' : '')
            + (before ? '<button type="button" class="btn btn-outline" data-cancellation-kind="early_execution" data-payment="' + row.payment_id + '">Demander l’exécution anticipée</button>' : '')
            + '<p data-cancellation-proof></p>'
            + '</article>';
    }

    function escapeText(value) {
        return String(value == null ? '' : value)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');
    }

    function record(client, button) {
        button.disabled = true;
        client.rpc('lyann_record_cancellation_declaration', {
            p_payment: button.getAttribute('data-payment'),
            p_kind: button.getAttribute('data-cancellation-kind')
        }).then((saved) => {
            button.disabled = false;
            const note = button.parentElement.querySelector('[data-cancellation-proof]');
            if (!saved || saved.error || !saved.data || !saved.data.declared_at) {
                if (note) note.textContent = 'La demande n’a pas été conservée.';
                return;
            }
            const when = new Date(saved.data.declared_at);
            if (note) note.textContent = 'Demande conservée le ' + when.toLocaleString('fr-FR') + '. Aucun remboursement n’est envoyé.';
        });
    }

    return {
        contractKind: contractKind,
        simulateFromBreakdown: simulateFromBreakdown,
        linesFor: linesFor,
        euros: euros,
        paint: paint
    };
});
