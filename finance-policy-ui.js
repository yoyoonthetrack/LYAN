'use strict';

(function (root) {
    function cents(value) {
        const n = Number(value);
        if (!Number.isFinite(n)) return '—';
        return (n / 100).toFixed(2).replace('.', ',') + ' €';
    }

    function classifyFinanceDisplay({ payment, milestone, mission }) {
        const pay = payment || {};
        const ms = milestone || {};
        const missionStatus = mission && mission.status;
        if (!pay.id) {
            return { code: 'ABSENT', title: 'Aucun paiement', autoRefund: false, path: 'NONE', funds: 'inconnu' };
        }
        if (pay.payment_status === 'REFUNDED') {
            return { code: 'REFUNDED', title: 'Remboursé', autoRefund: false, path: 'DONE', funds: 'rendus au client' };
        }
        if (pay.payment_status === 'PARTIALLY_REFUNDED') {
            return { code: 'PARTIAL_SETTLEMENT', title: 'Mission clôturée partiellement', autoRefund: false, path: 'DONE', funds: 'règlement partiel enregistré' };
        }
        if (ms.status === 'DISPUTED' || pay.payment_status === 'DISPUTED') {
            return { code: 'DISPUTED', title: 'Litige — fonds bloqués', autoRefund: false, path: 'DISPUTE', funds: 'gelés' };
        }
        if (pay.transfer_status === 'TRANSFERRED' || pay.stripe_transfer_id) {
            return {
                code: 'POST_TRANSFER',
                title: 'Transfer Stripe créé',
                autoRefund: false,
                path: 'POST_TRANSFER',
                funds: 'Transfer Stripe enregistré — le versement bancaire n’est pas confirmé comme réalisé'
            };
        }
        if (pay.client_validated_at) {
            return { code: 'VALIDATED', title: 'Validation client enregistrée', autoRefund: false, path: 'HOLD', funds: 'conservés par Stripe' };
        }
        if (ms.status === 'COMPLETED') {
            return { code: 'WORK_DONE', title: 'Prestation déclarée terminée', autoRefund: false, path: 'NEEDS_ADMIN', funds: 'conservés par Stripe' };
        }
        if (ms.status === 'IN_PROGRESS') {
            return { code: 'WORK_STARTED', title: 'Prestation commencée', autoRefund: false, path: 'NEEDS_PROVIDER_OR_ADMIN', funds: 'conservés par Stripe' };
        }
        if (missionStatus === 'CANCELLED' || missionStatus === 'CANCELED') {
            return { code: 'MISSION_CANCELLED', title: 'Mission annulée', autoRefund: false, path: 'NEEDS_ADMIN', funds: 'conservés par Stripe' };
        }
        if (pay.payment_status === 'SUCCEEDED' && (ms.status === 'FUNDED' || ms.status === 'PENDING')) {
            return {
                code: 'FUNDED_NOT_STARTED',
                title: 'Fonds reçus, prestation non commencée',
                autoRefund: true,
                path: 'AUTO_ELIGIBLE',
                funds: 'reçus par Stripe',
                note: 'FUNDED est un état technique. Un remboursement automatique n’est possible que si les conditions d’annulation sont remplies. L’exécution Stripe reste désactivée dans cet aperçu.'
            };
        }
        if (pay.payment_status === 'SUCCEEDED') {
            return { code: 'FUNDED_HOLD', title: 'Fonds reçus', autoRefund: false, path: 'HOLD', funds: 'reçus par Stripe' };
        }
        return { code: 'OTHER', title: 'État à instruire', autoRefund: false, path: 'NEEDS_ADMIN', funds: 'en attente' };
    }

    function policyCopy(code) {
        const map = {
            FUNDED_NOT_STARTED: 'Remboursement automatique possible seulement si les conditions d’annulation sont remplies. Pas de droit automatique du seul fait que le paiement par étape est FUNDED.',
            FUNDED_HOLD: 'Les fonds sont reçus et conservés. Ce n’est pas un versement au prestataire.',
            WORK_STARTED: 'Accord du prestataire ou arbitrage LYANN obligatoire.',
            WORK_DONE: 'Pas de remboursement automatique.',
            DISPUTED: 'Les fonds restent bloqués jusqu’à résolution.',
            POST_TRANSFER: 'Un Transfer Stripe existe. Cela ne confirme pas un virement bancaire reçu.',
            REFUNDED: 'Le client a déjà été remboursé.',
            PARTIAL_SETTLEMENT: 'Le règlement partiel est terminé. Les montants affichés sont ceux du grand livre, pas un pourcentage recalculé.',
            VALIDATED: 'Le client a validé la partie : le versement n’est plus une annulation simple.',
            MISSION_CANCELLED: 'Arbitrage LYANN requis.',
            ABSENT: 'Aucun dossier paiement pour cette mission.',
            OTHER: 'Ce cas n’est pas couvert par un remboursement automatique.'
        };
        return map[code] || map.OTHER;
    }

    function fundLabel(code) {
        const map = {
            FUNDED_NOT_STARTED: 'Fonds reçus',
            FUNDED_HOLD: 'Fonds reçus',
            WORK_STARTED: 'Fonds en attente du transfert',
            WORK_DONE: 'Fonds en attente du transfert',
            VALIDATED: 'Fonds en attente du transfert',
            POST_TRANSFER: 'Transfer Stripe créé — versement bancaire non confirmé',
            REFUNDED: 'Remboursement confirmé',
            PARTIAL_SETTLEMENT: 'Règlement partiel terminé',
            DISPUTED: 'Litige ouvert — fonds bloqués',
            MISSION_CANCELLED: 'Fonds en attente',
            ABSENT: 'Aucun paiement',
            OTHER: 'Fonds en attente'
        };
        return map[code] || map.OTHER;
    }

    function missionBucket(mission, classified) {
        const status = String((mission && mission.status) || '').toUpperCase();
        if ((classified && classified.code) === 'DISPUTED' || status === 'DISPUTED') return 'dispute';
        if (status === 'CANCELLED' || status === 'CANCELED') return 'cancelled';
        if (status === 'COMPLETED' || status === 'RELEASED' || status === 'CLOSED') return 'done';
        if (status === 'AGREED') {
            const code = classified && classified.code;
            if (code === 'FUNDED_HOLD' || code === 'WORK_STARTED' || code === 'WORK_DONE' || code === 'VALIDATED') return 'ready';
            return 'pending';
        }
        if (status === 'IN_PROGRESS' || status === 'FUNDED' || status === 'WORK_MARKED_COMPLETE' || status === 'ASSIGNED') return 'active';
        return 'pending';
    }

    function euroOrDash(value) {
        if (value == null || value === '') return '—';
        const n = Number(value);
        if (!Number.isFinite(n)) return String(value);
        return String(n).replace('.', ',') + ' €';
    }

    function rowAmounts(row) {
        const pay = (row && row.payment) || {};
        const quote = (row && row.quote) || {};
        if (pay.id && Number.isFinite(Number(pay.customer_total_cents))) {
            return {
                service: cents(pay.service_amount_cents),
                fee: cents(pay.customer_fee_cents),
                total: cents(pay.customer_total_cents),
                sourced: 'payment'
            };
        }
        if (quote.total_amount != null && quote.total_amount !== '') {
            return {
                service: euroOrDash(quote.total_amount),
                fee: '—',
                total: euroOrDash(quote.total_amount),
                sourced: 'quote'
            };
        }
        return { service: '—', fee: '—', total: '—', sourced: 'absent' };
    }

    function eventTimeline(row) {
        const events = [];
        const quote = (row && row.quote) || {};
        const pay = (row && row.payment) || {};
        const ms = (row && row.milestone) || {};
        const cls = classifyFinanceDisplay(row || {});
        if (quote.status === 'ACCEPTED') events.push({ at: 'Proposition acceptée', detail: quote.description || '' });
        if (pay.payment_status === 'SUCCEEDED' || pay.payment_status === 'REFUNDED' || pay.payment_status === 'DISPUTED') {
            events.push({ at: 'Paiement confirmé', detail: cents(pay.customer_total_cents) });
        }
        events.push({ at: 'État des fonds', detail: fundLabel(cls.code) });
        if (ms.status === 'IN_PROGRESS') events.push({ at: 'Début de prestation', detail: '' });
        if (ms.status === 'COMPLETED' || ms.status === 'VALIDATED' || ms.status === 'RELEASED') {
            events.push({ at: 'Fin de prestation', detail: '' });
        }
        if (pay.client_validated_at) events.push({ at: 'Validation client', detail: '' });
        if (pay.stripe_transfer_id || pay.transfer_status === 'TRANSFERRED') {
            events.push({ at: 'Versement déclenché', detail: 'Transfer Stripe créé — pas un virement bancaire confirmé' });
        }
        if (row && row.cancellation && row.cancellation.requested) {
            events.push({ at: 'Demande d’annulation', detail: row.cancellation.accepted ? 'acceptée' : 'demandée' });
        }
        if (row && row.refundRequest && row.refundRequest.status) {
            const st = row.refundRequest.status;
            events.push({
                at: st === 'CONFIRMED' ? 'Remboursement confirmé' : 'Remboursement demandé',
                detail: cents(row.refundRequest.amount_cents)
            });
        }
        if (row && row.dispute) events.push({ at: 'Litige ouvert', detail: row.dispute.status || 'OPEN' });
        return events;
    }

    function trackingNextStep(row) {
        const quote = (row && row.quote) || {};
        const pay = (row && row.payment) || {};
        const ms = (row && row.milestone) || {};
        if (quote.status === 'REJECTED') return 'La proposition a été refusée. Une nouvelle proposition peut être envoyée.';
        if (quote.status !== 'ACCEPTED') return 'En attente d’une proposition acceptée.';
        if (!(pay.id && (pay.payment_status === 'SUCCEEDED' || pay.payment_status === 'REFUNDED' || pay.payment_status === 'DISPUTED'))) {
            return 'Prochaine étape : sécuriser le paiement.';
        }
        if (ms.status === 'PENDING' || ms.status === 'FUNDED' || !ms.status) return 'Paiement reçu. La prestation peut commencer.';
        if (ms.status === 'IN_PROGRESS') return 'Prestation en cours.';
        if (ms.status === 'COMPLETED') return 'Prestation déclarée terminée — en attente de validation.';
        if (ms.status === 'VALIDATED' || ms.status === 'RELEASED') return 'Mission validée.';
        return 'Suivi de la mission.';
    }

    function trackingSteps(row) {
        const quote = (row && row.quote) || {};
        const pay = (row && row.payment) || {};
        const ms = (row && row.milestone) || {};
        const paid = !!(pay.id && (pay.payment_status === 'SUCCEEDED' || pay.payment_status === 'REFUNDED' || pay.payment_status === 'DISPUTED'));
        const work = ['IN_PROGRESS', 'COMPLETED', 'VALIDATED', 'RELEASED'].indexOf(String(ms.status || '')) >= 0;
        const done = ['VALIDATED', 'RELEASED'].indexOf(String(ms.status || '')) >= 0 || !!pay.client_validated_at;
        return [
            { label: 'Devis', detail: quote.status === 'ACCEPTED' ? 'Accepté' : (quote.status === 'REJECTED' ? 'Refusé' : (quote.status ? 'Envoyé' : 'En attente')) },
            { label: 'Paiement', detail: paid ? 'Sécurisé' : 'À faire' },
            { label: 'Prestation', detail: work ? (ms.status === 'IN_PROGRESS' ? 'En cours' : 'Réalisée') : 'Pas commencée' },
            { label: 'Validation', detail: done ? 'Validée' : 'Ensuite' }
        ];
    }

    function renderMissionTracking(row) {
        const quote = (row && row.quote) || {};
        const mission = (row && row.mission) || {};
        const amounts = rowAmounts(row);
        const title = String(quote.description || mission.title || 'Mission').replace(/[<>]/g, '');
        const status = trackingNextStep(row);
        const steps = trackingSteps(row);
        const amountLine = amounts.sourced === 'absent'
            ? ''
            : '<p class="lyann-tracking-amount">' + (amounts.total !== '—' ? amounts.total : amounts.service) + '</p>';
        return (
            '<div class="lyann-tracking-card">' +
            '<p class="lyann-tracking-kicker">Suivi</p>' +
            '<h3 class="lyann-tracking-title">' + title + '</h3>' +
            amountLine +
            '<p class="lyann-tracking-next">' + status + '</p>' +
            '<ol class="lyann-tracking-steps">' +
            steps.map(function (step) {
                return '<li><strong>' + step.label + '</strong> — ' + step.detail + '</li>';
            }).join('') +
            '</ol>' +
            '</div>'
        );
    }

    function renderCompactStrip(row, options) {
        const opts = options || {};
        const cls = classifyFinanceDisplay(row || {});
        const amounts = rowAmounts(row);
        const events = eventTimeline(row).slice(0, 8);
        const demo = Boolean(row && row.demo);
        const banner = demo || opts.demo
            ? '<p class="lyann-finance-strip-demo" role="status">Démonstration — données fictives. Aucune écriture, aucun Stripe.</p>'
            : (amounts.sourced === 'absent'
                ? '<p class="lyann-finance-strip-demo" role="status">Montants indisponibles pour le moment. Rien n’est inventé.</p>'
                : '');
        const feeLine = amounts.sourced === 'payment'
            ? '<span>Protection ' + amounts.fee + '</span>'
            : '<span>Frais de protection : non calculés ici</span>';
        return (
            '<div class="lyann-finance-strip-card">' +
            banner +
            '<p class="lyann-finance-strip-status">' + cls.title + '</p>' +
            '<div class="lyann-finance-strip-amounts">' +
            '<span>Prestation ' + amounts.service + '</span>' +
            feeLine +
            '<span>Total ' + amounts.total + '</span>' +
            '</div>' +
            '<p class="lyann-finance-strip-funds">' + fundLabel(cls.code) + '</p>' +
            '<p class="lyann-finance-strip-copy">' + policyCopy(cls.code) + '</p>' +
            (events.length
                ? ('<ol class="lyann-finance-strip-events">' + events.map(function (ev) {
                    return '<li><strong>' + ev.at + '</strong>' + (ev.detail ? ' — ' + ev.detail : '') + '</li>';
                }).join('') + '</ol>')
                : '') +
            '</div>'
        );
    }

    function rowFromQuoteContext(quotes, mission, request) {
        const list = Array.isArray(quotes) ? quotes : [];
        const accepted = list.find(function (q) { return q && q.status === 'ACCEPTED'; }) || list[0] || null;
        const payments = (accepted && Array.isArray(accepted.payments)) ? accepted.payments : [];
        const payment = payments.find(function (p) {
            return p && ['SUCCEEDED', 'REFUNDED', 'DISPUTED', 'PARTIALLY_REFUNDED'].includes(p.payment_status);
        }) || payments[0] || {};
        const milestones = (accepted && Array.isArray(accepted.milestones)) ? accepted.milestones : [];
        const milestone = milestones.find(function (m) { return m && m.status === 'DISPUTED'; })
            || milestones[milestones.length - 1]
            || {};
        return {
            demo: false,
            quote: accepted || {},
            mission: mission || { status: request && request.status, title: request && request.title },
            milestone: milestone,
            payment: payment,
            cancellation: {},
            refundRequest: {},
            dispute: (milestone && milestone.status === 'DISPUTED') ? { status: 'OPEN' } : null
        };
    }

    const NO_MONEY_PAYMENT_STATUSES = new Set(['FAILED', 'CANCELLED', 'CANCELED']);

    // Phase 7 — one account. A payment is a gain or an expense, never both, never a net "available" balance.
    function ledgerLines(userId, payments) {
        const me = String(userId || '');
        const seen = new Set();
        const lines = [];
        (payments || []).forEach((pay) => {
            if (!pay || !pay.id || seen.has(String(pay.id))) return;
            // A declined or cancelled attempt moved no money: neither a gain nor an expense.
            if (NO_MONEY_PAYMENT_STATUSES.has(String(pay.payment_status || '').toUpperCase())) return;
            const isGain = String(pay.provider_id || '') === me;
            const isExpense = String(pay.requester_id || '') === me;
            if (!isGain && !isExpense) return;
            seen.add(String(pay.id));
            const kind = isGain ? 'gain' : 'expense';
            const service = finiteCents(pay.service_amount_cents);
            const customerFee = finiteCents(pay.customer_fee_cents);
            const customerTotal = finiteCents(pay.customer_total_cents);
            const providerFee = finiteCents(pay.provider_fee_cents);
            const providerNet = finiteCents(pay.provider_net_cents);
            const facts = settledFacts(pay);
            const settled = settlementView(facts, kind, ledgerStatus(pay, kind), {
                service: service,
                customerTotal: customerTotal,
                providerNet: providerNet
            });
            lines.push({
                id: String(pay.id),
                kind: kind,
                cents: settled.cents,
                serviceCents: service,
                customerFeeCents: customerFee,
                customerTotalCents: customerTotal,
                providerFeeCents: providerFee,
                netCents: providerNet,
                refundedCents: settled.refundedCents,
                transferredCents: facts.transferred,
                commissionKeptCents: facts.commissionKept,
                detail: settled.detail,
                label: settled.label,
                at: pay.created_at || null
            });
        });
        return lines;
    }

    function finiteCents(value) {
        const n = Number(value);
        return Number.isFinite(n) ? n : null;
    }

    function euroAmount(value) {
        const n = Number(value);
        if (!Number.isFinite(n)) return null;
        return String(n).replace('.', ',') + ' €';
    }

    function dossierSummary(userId, quote) {
        if (!quote || !userId) return '';
        const me = String(userId);
        const providerId = String(quote.provider_id || quote.helper_id || '');
        const requesterId = String(quote.requester_id || '');
        if (providerId !== me && requesterId !== me) return '';
        const role = providerId === me ? 'gain' : 'expense';
        const steps = Array.isArray(quote.milestones) ? quote.milestones.filter(Boolean) : [];
        const payments = Array.isArray(quote.payments) ? quote.payments : [];
        if (!steps.length) return dossierMoney(userId, payments);
        return steps.map((milestone) => {
            const name = milestone.title || 'Paiement par étape';
            const pay = payments.find((item) => item
                && String(item.milestone_id) === String(milestone.id)
                && !NO_MONEY_PAYMENT_STATUSES.has(String(item.payment_status || '').toUpperCase())) || null;
            const status = String(milestone.status || '').toUpperCase();
            if (!pay) {
                const amount = euroAmount(milestone.amount);
                if (status === 'PENDING' || !status) return '« ' + name + ' »' + (amount ? ' ' + amount : '') + ' — pas encore payé.';
                return '« ' + name + ' » — en attente.';
            }
            const line = ledgerLines(userId, [pay])[0];
            if (!line) return '';
            if (line.label === 'Remboursé') {
                const amount = line.cents != null ? cents(line.cents) : 'montant indisponible';
                const extra = line.detail ? ' ' + line.detail : '';
                return '« ' + name + ' » remboursé ' + amount + '.' + extra + ' Ce n’est plus un paiement actif.';
            }
            if (line.label === 'Mission clôturée partiellement' || line.label === 'Règlement partiel terminé') {
                return '« ' + name + ' » : ' + (line.detail || line.label) + ' ' + line.label + '.';
            }
            if (role === 'gain') {
                const brut = line.serviceCents != null ? cents(line.serviceCents) : 'montant indisponible';
                const fee = line.providerFeeCents != null ? ', commission ' + cents(line.providerFeeCents) : '';
                const net = line.cents != null ? cents(line.cents) : 'montant indisponible';
                return '« ' + name + ' » : à recevoir ' + net + ' (brut ' + brut + fee + '). ' + line.label + '.';
            }
            const total = line.cents != null ? cents(line.cents) : 'montant indisponible';
            const detail = line.serviceCents != null
                ? ' (prestation ' + cents(line.serviceCents) + (line.customerFeeCents != null ? ', frais ' + cents(line.customerFeeCents) : '') + ')'
                : '';
            const waiting = status === 'COMPLETED' && line.label === 'Paiement sécurisé'
                ? ' Validation attendue. Aucun transfert n’est encore créé.'
                : '';
            return '« ' + name + ' » : payé ' + total + detail + '. ' + line.label + '.' + waiting;
        }).filter(Boolean).join(' ');
    }

    function dossierMoney(userId, payments) {
        const lines = ledgerLines(userId, payments);
        if (!lines.length) return '';
        return lines.map((line) => {
            const titled = line.label === 'Remboursé' || line.label === 'Mission clôturée partiellement' || line.label === 'Règlement partiel terminé';
            const title = titled ? line.label : (line.kind === 'gain' ? 'Gain' : 'Payé');
            const amount = line.cents == null ? 'montant indisponible' : cents(line.cents);
            return title + ' ' + amount + ' — ' + line.label + (line.detail ? '. ' + line.detail : '');
        }).join(' · ');
    }

    function finiteStored(value) {
        if (value == null || value === '') return null;
        const n = Number(value);
        return Number.isInteger(n) && n >= 0 ? n : null;
    }

    // Soustraction de deux montants déjà enregistrés. Pas de pourcentage, pas de quote-part.
    function storedDifference(total, reversed) {
        if (total == null || reversed == null) return null;
        if (reversed > total) return null;
        return total - reversed;
    }

    function moneyOrUnavailable(value) {
        return value == null ? 'indisponible' : cents(value);
    }

    function settledFacts(pay) {
        const total = finiteStored(pay.customer_total_cents);
        const refunded = finiteStored(pay.amount_refunded_cents);
        const net = finiteStored(pay.provider_net_cents);
        const netReversed = finiteStored(pay.provider_net_reversed_cents);
        const fee = finiteStored(pay.provider_fee_cents);
        const feeReversed = finiteStored(pay.provider_fee_reversed_cents);
        const moved = Boolean(pay.stripe_transfer_id) || String(pay.transfer_status || '') === 'TRANSFERRED';
        return {
            paymentStatus: String(pay.payment_status || '').toUpperCase(),
            total: total,
            refunded: refunded,
            transferred: moved ? storedDifference(net, netReversed) : 0,
            commissionKept: moved ? storedDifference(fee, feeReversed) : 0,
            unrefunded: storedDifference(total, refunded)
        };
    }

    function settlementView(facts, kind, label, fallback) {
        if (facts.paymentStatus === 'PARTIALLY_REFUNDED') {
            if (kind === 'gain') {
                return {
                    label: label,
                    cents: facts.transferred,
                    refundedCents: null,
                    detail: 'Montant transféré ' + moneyOrUnavailable(facts.transferred) + '. Commission retenue ' + moneyOrUnavailable(facts.commissionKept) + '.'
                };
            }
            return {
                label: label,
                cents: facts.total,
                refundedCents: facts.refunded,
                detail: 'Paiement initial ' + moneyOrUnavailable(facts.total) + '. Montant remboursé ' + moneyOrUnavailable(facts.refunded) + '. Montant non remboursé ' + moneyOrUnavailable(facts.unrefunded) + '.'
            };
        }
        if (facts.paymentStatus === 'REFUNDED') {
            if (kind === 'gain') {
                return {
                    label: label,
                    cents: facts.transferred,
                    refundedCents: null,
                    detail: 'Montant transféré ' + moneyOrUnavailable(facts.transferred) + '. Commission retenue ' + moneyOrUnavailable(facts.commissionKept) + '.'
                };
            }
            const refunded = facts.refunded != null ? facts.refunded : facts.total;
            const unrefunded = storedDifference(facts.total, refunded);
            return {
                label: label,
                cents: refunded,
                refundedCents: refunded,
                detail: 'Paiement initial ' + moneyOrUnavailable(facts.total) + '. Montant remboursé ' + moneyOrUnavailable(refunded) + '. Montant non remboursé ' + moneyOrUnavailable(unrefunded) + '.'
            };
        }
        return {
            label: label,
            cents: kind === 'gain' ? (fallback.providerNet != null ? fallback.providerNet : fallback.service) : fallback.customerTotal,
            refundedCents: null,
            detail: ''
        };
    }

    function ledgerStatus(pay, kind) {
        const paymentStatus = String(pay.payment_status || '').toUpperCase();
        const transferStatus = String(pay.transfer_status || '');
        if (paymentStatus === 'REFUNDED') return 'Remboursé';
        if (paymentStatus === 'PARTIALLY_REFUNDED') {
            return kind === 'gain' ? 'Règlement partiel terminé' : 'Mission clôturée partiellement';
        }
        if (paymentStatus === 'DISPUTED') return 'Litige — fonds bloqués';
        if (kind === 'gain') {
            if (paymentStatus !== 'SUCCEEDED') return 'Gain attendu — paiement pas encore sécurisé';
            if (transferStatus === 'TRANSFERRED' || pay.stripe_transfer_id) {
                return 'Transfert Stripe créé — versement bancaire non confirmé';
            }
            return 'À recevoir — versement pas encore confirmé';
        }
        if (paymentStatus === 'SUCCEEDED') return 'Paiement sécurisé';
        if (paymentStatus === 'FAILED') return 'Paiement échoué';
        return 'Paiement en cours';
    }

    // Les commissions viennent de la politique versionnée (fee-policy.js), jamais d'un taux écrit ici.
    // `version` = fee_policy_version de la proposition ; absent = v1_3_3 (devis antérieur au versionnement) ; inconnue = pas d'estimation.
    const feePolicy = root.LYANN_FEE_POLICY || (typeof require === 'function' ? require('./fee-policy') : null);

    function forecastMilestoneCharge(amount, version) {
        const euros = Number(amount);
        if (!Number.isFinite(euros) || euros <= 0 || !feePolicy || !feePolicy.find(version)) return null;
        const serviceCents = Math.round(euros * 100);
        const priced = feePolicy.calculate(serviceCents, version);
        return {
            feePolicyVersion: priced.fee_policy_version,
            serviceCents: priced.service_amount_cents,
            customerFeeCents: priced.customer_fee_cents,
            customerTotalCents: priced.customer_total_cents,
            providerFeeCents: priced.provider_fee_cents,
            providerNetCents: priced.provider_net_cents,
            lyannRevenueCents: priced.lyann_revenue_cents,
            minimumApplied: priced.customer_minimum_applied
        };
    }

    function forecastQuoteCharges(milestones, version) {
        const lines = (milestones || []).map((milestone) => {
            const charge = forecastMilestoneCharge(milestone && milestone.amount, version);
            if (!charge) return null;
            return Object.assign({ title: (milestone && milestone.title) || 'Paiement par étape' }, charge);
        }).filter(Boolean);
        return lines.reduce((sum, line) => {
            sum.lines.push(line);
            sum.serviceCents += line.serviceCents;
            sum.customerFeeCents += line.customerFeeCents;
            sum.customerTotalCents += line.customerTotalCents;
            sum.providerFeeCents += line.providerFeeCents;
            sum.providerNetCents += line.providerNetCents;
            sum.minimumCount += line.minimumApplied ? 1 : 0;
            return sum;
        }, { feePolicyVersion: feePolicy && feePolicy.find(version) ? feePolicy.find(version).version : null, lines: [], serviceCents: 0, customerFeeCents: 0, customerTotalCents: 0, providerFeeCents: 0, providerNetCents: 0, minimumCount: 0 });
    }


    /* ── Présentation d'un dossier (lecture seule) ─────────────────────────────────────────────────────────────────
     * Sépare : montants actifs à financer, déjà sécurisés, libérés, remboursés, et historique des jalons annulés.
     * Aucune règle : les frais viennent de forecastMilestoneCharge (ou du paiement enregistré) ; rien n'est inventé.
     * Un jalon annulé n'est jamais retiré : s'il a été payé, son paiement et son remboursement restent visibles. */
    const PAID_STATUSES = ['SUCCEEDED', 'REFUNDED', 'PARTIALLY_REFUNDED', 'DISPUTED'];
    const wholeCents = (value) => {
        if (value == null || value === '') return null;
        const n = Number(value);
        return Number.isInteger(n) && n >= 0 ? n : null;
    };

    function paidPaymentFor(quote, milestone) {
        const rows = ((quote && quote.payments) || []).filter((row) => row && String(row.milestone_id) === String(milestone && milestone.id)
            && PAID_STATUSES.indexOf(String(row.payment_status || '').toUpperCase()) >= 0);
        return rows[0] || null;
    }

    function dossierBreakdown(quote) {
        const milestones = (quote && quote.milestones) || [];
        const out = {
            active: [], cancelled: [],
            remaining: { serviceCents: 0, feeCents: 0, totalCents: 0, count: 0 },
            secured: { serviceCents: 0, count: 0 },
            released: { serviceCents: 0, count: 0 },
            refunded: { totalCents: 0, feeCents: 0, serviceCents: 0, count: 0, unknownCount: 0 }
        };
        milestones.forEach((milestone) => {
            if (!milestone) return;
            const status = String(milestone.status || '').toUpperCase();
            const cancelled = status === 'CANCELLED' || status === 'CANCELED';
            const pay = paidPaymentFor(quote, milestone);
            const payStatus = pay ? String(pay.payment_status || '').toUpperCase() : '';
            const planned = forecastMilestoneCharge(milestone.amount, quote && quote.fee_policy_version);
            const serviceCents = (pay && wholeCents(pay.service_amount_cents)) != null ? wholeCents(pay.service_amount_cents) : (planned ? planned.serviceCents : null);
            const feeCents = (pay && wholeCents(pay.customer_fee_cents)) != null ? wholeCents(pay.customer_fee_cents) : null;
            const paidTotal = pay ? wholeCents(pay.customer_total_cents) : null;
            // Remboursement : montants enregistrés seulement. « REFUNDED » sans détail = total payé ; « PARTIALLY_REFUNDED » sans détail = inconnu.
            let refundedTotal = pay ? wholeCents(pay.amount_refunded_cents) : null;
            if (pay && refundedTotal == null && payStatus === 'REFUNDED' && paidTotal != null) refundedTotal = paidTotal;
            let refundedFee = pay ? wholeCents(pay.customer_fee_refunded_cents) : null;
            if (pay && refundedTotal != null && refundedFee == null) refundedFee = payStatus === 'REFUNDED' && refundedTotal === paidTotal && feeCents != null ? feeCents : 0;
            const refundKnown = !!pay && (refundedTotal != null || (payStatus !== 'REFUNDED' && payStatus !== 'PARTIALLY_REFUNDED'));
            const refundedService = refundedTotal != null ? Math.max(0, refundedTotal - (refundedFee || 0)) : 0;
            const refundRecorded = !!pay && (payStatus === 'REFUNDED' || payStatus === 'PARTIALLY_REFUNDED' || (refundedTotal != null && refundedTotal > 0));
            if (refundRecorded) {
                if (refundedTotal != null) {
                    out.refunded.totalCents += refundedTotal;
                    out.refunded.feeCents += refundedFee || 0;
                    out.refunded.serviceCents += refundedService;
                    out.refunded.count += 1;
                } else {
                    out.refunded.unknownCount += 1;
                }
            }
            const line = { id: milestone.id, title: milestone.title || 'Jalon', amount: milestone.amount, status, paid: !!pay, serviceCents, feeCents, paidTotalCents: paidTotal, refundedTotalCents: refundedTotal, refundedFeeCents: refundedFee, refundKnown, refundRecorded };
            if (cancelled) {
                out.cancelled.push(line);
                return;
            }
            out.active.push(line);
            if (!pay) {
                if (planned) {
                    out.remaining.serviceCents += planned.serviceCents;
                    out.remaining.feeCents += planned.customerFeeCents;
                    out.remaining.totalCents += planned.customerTotalCents;
                    out.remaining.count += 1;
                }
                return;
            }
            const netService = Math.max(0, (serviceCents || 0) - refundedService);
            if (status === 'RELEASED' || status === 'PAID') {
                out.released.serviceCents += netService;
                out.released.count += 1;
                const providerNet = wholeCents(pay.provider_net_cents);
                if (providerNet != null) {
                    out.released.providerNetCents = (out.released.providerNetCents || 0)
                        + Math.max(0, providerNet - (wholeCents(pay.provider_net_reversed_cents) || 0));
                    out.released.providerNetKnown = (out.released.providerNetKnown || 0) + 1;
                }
            } else {
                out.secured.serviceCents += netService;
                out.secured.count += 1;
            }
        });
        return out;
    }

    /** Libellé du total à payer pour un jalon : { total, service, fee } en centimes, ou null si les frais ne peuvent pas être déterminés. */
    function payableTotalForMilestone(milestone, version) {
        const charge = forecastMilestoneCharge(milestone && milestone.amount, version);
        return charge ? { serviceCents: charge.serviceCents, feeCents: charge.customerFeeCents, totalCents: charge.customerTotalCents } : null;
    }

    const api = {
        cents: cents,
        ledgerLines: ledgerLines,
        dossierMoney: dossierMoney,
        dossierSummary: dossierSummary,
        forecastMilestoneCharge: forecastMilestoneCharge,
        forecastQuoteCharges: forecastQuoteCharges,
        dossierBreakdown: dossierBreakdown,
        payableTotalForMilestone: payableTotalForMilestone,
        classifyFinanceDisplay: classifyFinanceDisplay,
        policyCopy: policyCopy,
        fundLabel: fundLabel,
        missionBucket: missionBucket,
        rowAmounts: rowAmounts,
        eventTimeline: eventTimeline,
        renderCompactStrip: renderCompactStrip,
        renderMissionTracking: renderMissionTracking,
        rowFromQuoteContext: rowFromQuoteContext
    };
    root.LYANN_FINANCE_POLICY_UI = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
}(typeof window !== 'undefined' ? window : globalThis));
