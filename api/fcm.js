'use strict';

// FCM message shape only. No network and no service-account material.

// lyann_default already exists on devices with the system sound. Android
// keeps that sound after creation, so new messages use a new channel.
const ANDROID_CHANNEL_ID = 'lyann_chime';
const ANDROID_SOUND = 'lyann_notif';

const DATA_KEYS = [
    'version',
    'scopeSource',
    'route',
    'type',
    'contactId',
    'requestId',
    'invitationId',
    'quoteId',
    'conversationId',
    'missionId',
    'milestoneId'
];

function fcmDataFromPayload(payload, eventType) {
    const data = {};
    for (const key of DATA_KEYS) {
        const value = payload && payload[key];
        if (value == null || value === '') continue;
        data[key] = String(value);
    }
    if (eventType && !data.type) data.type = String(eventType);
    return data;
}

function collapseTag(value) {
    const tag = String(value || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
    return tag || '';
}

function buildFcmMessage({ token, payload, collapseKey, eventType }) {
    const alert = payload && payload.aps && payload.aps.alert ? payload.aps.alert : {};
    const tag = collapseTag(collapseKey);
    const android = {
        priority: 'HIGH',
        notification: {
            channel_id: ANDROID_CHANNEL_ID,
            sound: ANDROID_SOUND
        }
    };
    if (tag) {
        android.collapse_key = tag;
        android.notification.tag = tag;
    }
    return {
        message: {
            token: String(token || ''),
            notification: {
                title: String(alert.title || 'LYANN'),
                body: String(alert.body || '')
            },
            data: fcmDataFromPayload(payload, eventType),
            android
        }
    };
}

function fcmErrorCode(body) {
    try {
        const parsed = JSON.parse(body || '');
        const details = parsed && parsed.error && parsed.error.details;
        if (Array.isArray(details)) {
            for (const detail of details) {
                if (detail && /^[A-Z0-9_]+$/.test(detail.errorCode || '')) return detail.errorCode;
            }
        }
        const status = parsed && parsed.error && parsed.error.status;
        if (/^[A-Z0-9_]+$/.test(status || '')) return status;
    } catch (_) {}
    return '';
}

function interpretFcmStatus(status, errorCode) {
    const code = String(errorCode || '');
    if (Number(status) === 200) return { ok: true, deactivate: false, code: 'SENT' };
    if (code === 'UNREGISTERED' || code === 'NOT_FOUND' || Number(status) === 404) {
        return { ok: false, deactivate: true, code: 'UNREGISTERED' };
    }
    if (code === 'SENDER_ID_MISMATCH') return { ok: false, deactivate: true, code: 'SENDER_ID_MISMATCH' };
    if (Number(status) === 429 || code === 'QUOTA_EXCEEDED') {
        return { ok: false, deactivate: false, code: 'FCM_QUOTA' };
    }
    if (Number(status) === 401 || Number(status) === 403) {
        return { ok: false, deactivate: false, code: 'FCM_UNAUTHORIZED' };
    }
    if (Number(status) === 0) return { ok: false, deactivate: false, code: 'FCM_UNAVAILABLE' };
    return { ok: false, deactivate: false, code: code || 'FCM_REJECTED' };
}

module.exports = {
    ANDROID_CHANNEL_ID,
    ANDROID_SOUND,
    fcmDataFromPayload,
    buildFcmMessage,
    fcmErrorCode,
    interpretFcmStatus
};
