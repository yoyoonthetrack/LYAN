'use strict';

// One delivery reaches one channel. An Android token never goes to APNs.

async function dispatchPushSend(input) {
    const platform = input && input.platform === 'android' ? 'android' : 'ios';
    if (platform === 'android') {
        if (!input.fcmConfig) {
            return { ok: false, deactivate: false, code: 'FCM_NOT_CONFIGURED', status: 0 };
        }
        return input.sendFcm({
            config: input.fcmConfig,
            deviceToken: input.deviceToken,
            payload: input.payload,
            collapseKey: input.deliveryId || null,
            eventType: input.eventType || null
        });
    }
    if (!input.apnsConfig) {
        return { ok: false, deactivate: false, code: 'APNS_NOT_CONFIGURED', status: 0 };
    }
    const result = await input.sendApns({
        config: input.apnsConfig,
        deviceToken: input.deviceToken,
        environment: input.environment,
        payload: input.payload,
        apnsId: input.apnsId
    });
    if (result && result.status === 400) result.deactivate = true;
    return result;
}

module.exports = { dispatchPushSend };
