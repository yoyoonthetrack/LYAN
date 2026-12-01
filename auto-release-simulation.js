'use strict';

const policy = require('./api/stripe-policy');

function partsInParis(date) {
    const bag = {};
    for (const part of new Intl.DateTimeFormat('en-US', {
        timeZone: 'Europe/Paris',
        hourCycle: 'h23',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit'
    }).formatToParts(date)) {
        bag[part.type] = part.value;
    }
    if (bag.hour === '24') bag.hour = '00';
    return bag;
}

function offsetMinutes(instant) {
    const bag = partsInParis(instant);
    const asUtc = Date.UTC(Number(bag.year), Number(bag.month) - 1, Number(bag.day), Number(bag.hour), Number(bag.minute), Number(bag.second));
    return Math.round((asUtc - instant.getTime()) / 60000);
}

function addCalendarDays(iso, days) {
    const bag = partsInParis(new Date(iso));
    const civil = Date.UTC(Number(bag.year), Number(bag.month) - 1, Number(bag.day) + days, Number(bag.hour), Number(bag.minute), Number(bag.second));
    let guess = new Date(civil);
    for (let step = 0; step < 3; step += 1) {
        const next = new Date(civil - offsetMinutes(guess) * 60000);
        if (next.getTime() === guess.getTime()) return next.toISOString();
        guess = next;
    }
    return guess.toISOString();
}

function suspendedReasons(input) {
    const reasons = [];
    const milestone = String(input.milestoneStatus || '').toUpperCase();
    const payment = String(input.paymentStatus || '').toUpperCase();
    const cancellation = String(input.cancellationStatus || '').toUpperCase();
    const mission = String(input.missionStatus || '').toUpperCase();
    if (milestone === 'DISPUTED' || payment === 'DISPUTED' || input.chargeDisputed === true) reasons.push('dispute');
    if (cancellation === 'REQUESTED' || cancellation === 'ACCEPTED') reasons.push('cancellation');
    if (mission === 'DISPUTED' || mission === 'CANCELLED' || mission === 'CANCELED') reasons.push('mission');
    return reasons;
}

function planAutoRelease(input) {
    const completedAt = input && input.completedAt;
    const armedAt = input && input.armedAt;
    const milestoneId = input && input.milestoneId;
    const payment = {
        payment_status: input && input.paymentStatus,
        stripe_transfer_id: input && input.transferId,
        transfer_status: input && input.transferStatus,
        stripe_refund_id: input && input.refundId,
        stripe_charge_id: input && input.chargeId
    };
    const milestone = { status: input && input.milestoneStatus };
    const key = policy.transferIdempotencyKey(milestoneId);
    const base = {
        execute: false,
        create_transfer: false,
        manual_release: 'preserved',
        idempotency_key: key,
        mechanism: 'retryMilestoneTransfer'
    };
    if (!completedAt || !armedAt || new Date(completedAt).getTime() < new Date(armedAt).getTime()) {
        return Object.assign({}, base, { eligible: false, reason: 'not_retroactive', reminders: [] });
    }
    const releaseAt = addCalendarDays(completedAt, 10);
    const reminders = [
        { at: addCalendarDays(completedAt, 2), recipient: 'requester', sent: false },
        { at: addCalendarDays(completedAt, 8), recipient: 'requester', sent: false }
    ];
    const reasons = suspendedReasons(input);
    if (reasons.length) {
        return Object.assign({}, base, { eligible: false, reason: 'suspended', suspended: reasons, release_at: releaseAt, reminders: [] });
    }
    const decision = policy.evaluateTransfer({
        payment: payment,
        milestone: milestone,
        providerAccountId: input.providerAccountId || '',
        destinationAccountId: input.providerAccountId || ''
    });
    const lock = policy.planTransferLock(payment.transfer_status);
    const previous = policy.existingMilestoneTransferDecision(
        input.existingTransfers || [],
        milestoneId,
        input.amountCents,
        input.providerAccountId || ''
    );
    if (decision.code === 'ALREADY_TRANSFERRED' || previous.action === 'complete') {
        return Object.assign({}, base, { eligible: false, reason: 'already_transferred', release_at: releaseAt, reminders: [] });
    }
    if (lock.action === 'resume' || previous.action === 'block') {
        return Object.assign({}, base, { eligible: false, reason: 'existing_lock', release_at: releaseAt, reminders: [] });
    }
    if (!decision.ok || String(milestone.status || '').toUpperCase() !== 'COMPLETED') {
        return Object.assign({}, base, { eligible: false, reason: decision.code || 'not_ready', release_at: releaseAt, reminders: reminders });
    }
    const due = input.now ? new Date(input.now).getTime() >= new Date(releaseAt).getTime() : false;
    return Object.assign({}, base, {
        eligible: true,
        reason: due ? 'due_simulation' : 'waiting',
        release_at: releaseAt,
        reminders: reminders
    });
}

module.exports = { planAutoRelease, addCalendarDays };
