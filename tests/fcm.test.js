'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('node:fs');
const path = require('node:path');
const { validDeviceRegistration, isApnsToken, isFcmToken } = require('../api/apns');
const { buildAutomaticPayload, drainQueue } = require('../api/push-queue');
const { ANDROID_CHANNEL_ID, ANDROID_SOUND, buildFcmMessage, fcmErrorCode, interpretFcmStatus } = require('../api/fcm');
const { describeFcmAccount, fcmConfig, resetFcmAccessCache, sendFcm, serviceJwt } = require('../api/fcm-send');
const { dispatchPushSend } = require('../api/push-dispatch');
const policy = require('../deal-notification-policy');

const INSTALL = '11111111-1111-4111-8111-111111111111';
const CONTACT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const VIEWER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const REQUEST = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const APNS_TOKEN = 'ab'.repeat(32);
const FCM_TOKEN = 'fcm:' + 'A'.repeat(120);

function rsaAccount() {
    const privateKey = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
        .export({ type: 'pkcs8', format: 'pem' });
    return {
        project_id: 'lyann-test',
        client_email: 'push@lyann-test.iam.gserviceaccount.com',
        private_key: privateKey
    };
}

test('iOS keeps an APNs token and Android keeps an FCM token', () => {
    const ios = validDeviceRegistration({
        installation_id: INSTALL,
        token: APNS_TOKEN,
        apns_environment: 'production'
    });
    assert.equal(ios.ok, true);
    assert.equal(ios.platform, 'ios');
    assert.equal(ios.environment, 'production');
    assert.equal(isApnsToken(APNS_TOKEN), true);
    assert.equal(isFcmToken(APNS_TOKEN), false);

    const android = validDeviceRegistration({
        installation_id: INSTALL,
        token: FCM_TOKEN,
        platform: 'android',
        apns_environment: 'sandbox'
    });
    assert.equal(android.ok, true);
    assert.equal(android.platform, 'android');
    assert.equal(android.environment, 'fcm');
    assert.equal(validDeviceRegistration({
        installation_id: INSTALL,
        token: APNS_TOKEN,
        platform: 'android'
    }).code, 'TOKEN_INVALID');
    assert.equal(validDeviceRegistration({
        installation_id: INSTALL,
        token: FCM_TOKEN,
        platform: 'ios',
        apns_environment: 'sandbox'
    }).code, 'TOKEN_INVALID');
    assert.equal(validDeviceRegistration({
        installation_id: INSTALL,
        token: FCM_TOKEN,
        platform: 'web'
    }).code, 'PLATFORM_INVALID');
    assert.equal(validDeviceRegistration({
        installation_id: INSTALL,
        token: 'BEGIN PRIVATE KEY',
        platform: 'android'
    }).code, 'TOKEN_INVALID');
});

test('an FCM message reuses the alert and opens the same conversation or mission', () => {
    const messagePlan = buildAutomaticPayload({
        alert: { title: 'LYANN', body: 'Vous avez un nouveau message.' },
        route: { route: 'messages', contactId: CONTACT, requestId: REQUEST }
    });
    const before = JSON.stringify(messagePlan);
    const message = buildFcmMessage({
        token: FCM_TOKEN,
        payload: messagePlan,
        collapseKey: 'delivery-1',
        eventType: 'NEW_MESSAGE'
    });
    assert.equal(JSON.stringify(messagePlan), before);
    assert.equal(message.message.notification.title, 'LYANN');
    assert.equal(message.message.notification.body, 'Vous avez un nouveau message.');
    assert.equal(ANDROID_CHANNEL_ID, 'lyann_chime');
    assert.equal(ANDROID_SOUND, 'lyann_notif');
    assert.equal(message.message.android.notification.channel_id, ANDROID_CHANNEL_ID);
    assert.equal(message.message.android.notification.sound, ANDROID_SOUND);
    assert.equal(message.message.android.notification.default_sound, undefined);
    assert.equal(message.message.android.notification.tag, 'delivery-1');
    assert.equal(message.message.android.collapse_key, 'delivery-1');
    assert.equal(message.message.data.route, 'messages');
    assert.equal(message.message.data.contactId, CONTACT);
    assert.equal(message.message.data.requestId, REQUEST);
    assert.equal(message.message.data.type, 'NEW_MESSAGE');
    assert.equal(message.message.data.version, '1');
    assert.equal(Object.hasOwn(message.message, 'aps'), false);
    Object.values(message.message.data).forEach((value) => assert.equal(typeof value, 'string'));

    const tapped = Object.assign({
        from: '123456',
        collapse_key: 'delivery1',
        'google.sent_time': '10'
    }, message.message.data);
    const opened = policy.planNotificationNavigation(tapped, { viewerId: VIEWER });
    assert.equal(opened.open, true);
    assert.equal(opened.route, 'messages');
    assert.equal(opened.payload.contactId, CONTACT);
    assert.equal(opened.payload.requestId, REQUEST);

    const mission = buildFcmMessage({
        token: FCM_TOKEN,
        payload: buildAutomaticPayload({
            alert: { title: 'LYANN', body: 'Une annonce correspond à une de vos compétences.' },
            route: { route: 'mission', requestId: REQUEST }
        }),
        eventType: 'OPPORTUNITY'
    });
    const missionPlan = policy.planNotificationNavigation(mission.message.data, { viewerId: VIEWER });
    assert.equal(missionPlan.open, true);
    assert.equal(missionPlan.route, 'mission');
    assert.equal(missionPlan.payload.requestId, REQUEST);
    assert.equal(missionPlan.payload.contactId, undefined);
});

test('a renewed delivery replaces the same Android notification', () => {
    const first = buildFcmMessage({ token: FCM_TOKEN, payload: buildAutomaticPayload({
        alert: { title: 'LYANN', body: 'Vous avez un nouveau message.' },
        route: { route: 'messages', contactId: CONTACT }
    }), collapseKey: 'same-delivery' });
    const retry = buildFcmMessage({ token: FCM_TOKEN, payload: buildAutomaticPayload({
        alert: { title: 'LYANN', body: 'Vous avez un nouveau message.' },
        route: { route: 'messages', contactId: CONTACT }
    }), collapseKey: 'same-delivery' });
    assert.equal(retry.message.android.notification.tag, first.message.android.notification.tag);
    const other = buildFcmMessage({ token: FCM_TOKEN, payload: buildAutomaticPayload({
        alert: { title: 'LYANN', body: 'Vous avez reçu une proposition.' },
        route: { route: 'messages', contactId: CONTACT }
    }), collapseKey: 'other-delivery' });
    assert.notEqual(other.message.android.notification.tag, first.message.android.notification.tag);
});

test('an unregistered Android token is deactivated and a payload error is not', () => {
    assert.equal(interpretFcmStatus(200, '').deactivate, false);
    assert.equal(interpretFcmStatus(200, '').ok, true);
    const unregistered = interpretFcmStatus(404, fcmErrorCode(JSON.stringify({
        error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] }
    })));
    assert.equal(unregistered.deactivate, true);
    assert.equal(unregistered.code, 'UNREGISTERED');
    assert.equal(interpretFcmStatus(400, 'INVALID_ARGUMENT').deactivate, false);
    assert.equal(interpretFcmStatus(403, 'SENDER_ID_MISMATCH').deactivate, true);
    assert.equal(interpretFcmStatus(429, 'QUOTA_EXCEEDED').deactivate, false);
    assert.equal(interpretFcmStatus(401, '').deactivate, false);
});

test('the service account description never includes the private key', () => {
    const account = rsaAccount();
    const env = { FCM_SERVICE_ACCOUNT_JSON: JSON.stringify(account) };
    const described = describeFcmAccount(env);
    assert.equal(described.configured, true);
    assert.equal(described.rsa, true);
    assert.equal(described.project_ok, true);
    assert.equal(described.client_ok, true);
    assert.equal(JSON.stringify(described).includes('BEGIN'), false);
    assert.equal(fcmConfig({}), null);
    assert.equal(fcmConfig({ FCM_SERVICE_ACCOUNT_JSON: '{"project_id":"lyann-test"}' }), null);
    const jwt = serviceJwt(fcmConfig(env), 1_700_000_000);
    assert.equal(jwt.split('.').length, 3);
    assert.equal(jwt.includes('BEGIN'), false);
    const claims = JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString('utf8'));
    assert.equal(claims.scope, 'https://www.googleapis.com/auth/firebase.messaging');
    assert.equal(claims.iss, account.client_email);
});

test('FCM send uses HTTP v1 and deactivates an unknown token', async () => {
    const account = rsaAccount();
    const config = fcmConfig({ FCM_SERVICE_ACCOUNT_JSON: JSON.stringify(account) });
    const calls = [];
    resetFcmAccessCache();
    const result = await sendFcm({
        config,
        deviceToken: FCM_TOKEN,
        collapseKey: 'delivery-9',
        eventType: 'NEW_MESSAGE',
        payload: buildAutomaticPayload({
            alert: { title: 'LYANN', body: 'Vous avez un nouveau message.' },
            route: { route: 'messages', contactId: CONTACT }
        }),
        nowSeconds: 1_700_000_000,
        transport: async (url, headers, body) => {
            calls.push({ url, headers, body });
            if (String(url).includes('oauth2.googleapis.com')) {
                return { status: 200, body: JSON.stringify({ access_token: 'ya29.test-token', expires_in: 3600 }) };
            }
            return {
                status: 404,
                body: JSON.stringify({ error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } })
            };
        }
    });
    assert.equal(result.ok, false);
    assert.equal(result.deactivate, true);
    assert.equal(result.code, 'UNREGISTERED');
    assert.equal(calls.length, 2);
    assert.equal(calls[1].url, 'https://fcm.googleapis.com/v1/projects/lyann-test/messages:send');
    assert.equal(calls[1].headers.authorization, 'Bearer ya29.test-token');
    assert.equal(calls[1].headers['content-type'], 'application/json');
    const sent = JSON.parse(calls[1].body);
    assert.equal(sent.message.token, FCM_TOKEN);
    assert.equal(sent.message.data.contactId, CONTACT);
    assert.equal(JSON.stringify(sent).includes('BEGIN'), false);
    assert.equal(JSON.stringify(result).includes(FCM_TOKEN), false);
});

test('one event sends once per device and never crosses channels', async () => {
    const apns = [];
    const fcm = [];
    const deactivated = [];
    await drainQueue({
        enabled: true,
        now: Date.UTC(2026, 10, 30),
        claim: async () => [{
            id: 'delivery-android',
            recipientId: VIEWER,
            title: 'LYANN',
            body: 'Vous avez un nouveau message.',
            route: 'messages',
            contactId: CONTACT,
            eventType: 'NEW_MESSAGE',
            attempts: 1,
            lockToken: 'lock'
        }],
        tokensForUser: async () => [
            { id: 'ios-device', token: APNS_TOKEN, environment: 'sandbox', platform: 'ios' },
            { id: 'android-device', token: FCM_TOKEN, environment: 'fcm', platform: 'android' }
        ],
        send: async (input) => dispatchPushSend({
            ...input,
            apnsConfig: { ready: true },
            fcmConfig: { ready: true },
            sendApns: async (item) => {
                apns.push(item);
                return { ok: true, status: 200, code: 'SENT' };
            },
            sendFcm: async (item) => {
                fcm.push(item);
                return { ok: true, status: 200, code: 'SENT' };
            }
        }),
        deactivateTokens: async (ids) => { deactivated.push(...ids); },
        complete: async () => {}
    });
    assert.equal(apns.length, 1);
    assert.equal(fcm.length, 1);
    assert.equal(apns[0].deviceToken, APNS_TOKEN);
    assert.equal(apns[0].environment, 'sandbox');
    assert.equal(fcm[0].deviceToken, FCM_TOKEN);
    assert.equal(fcm[0].collapseKey, 'delivery-android');
    assert.equal(fcm[0].eventType, 'NEW_MESSAGE');
    assert.equal(deactivated.length, 0);

    const iosOnly = [];
    await drainQueue({
        enabled: true,
        now: Date.UTC(2026, 10, 30),
        claim: async () => [{
            id: 'delivery-ios',
            recipientId: VIEWER,
            title: 'LYANN',
            body: 'Vous avez un nouveau message.',
            route: 'messages',
            contactId: CONTACT,
            eventType: 'NEW_MESSAGE',
            attempts: 1,
            lockToken: 'lock'
        }],
        tokensForUser: async () => [{ id: 'ios-device', token: APNS_TOKEN, environment: 'production', platform: 'ios' }],
        send: async (input) => {
            iosOnly.push(input.platform);
            return dispatchPushSend({
                ...input,
                apnsConfig: { ready: true },
                fcmConfig: null,
                sendApns: async () => ({ ok: false, status: 400, code: 'BadDeviceToken' }),
                sendFcm: async () => { throw new Error('fcm'); }
            });
        },
        deactivateTokens: async (ids) => { deactivated.push(...ids); },
        complete: async () => {}
    });
    assert.deepEqual(iosOnly, ['ios']);
    assert.deepEqual(deactivated, ['ios-device']);
});

test('the Android app registers its own platform and the iOS payload stays available', () => {
    const core = fs.readFileSync(path.join(__dirname, '..', 'platform-core.js'), 'utf8');
    const manifest = fs.readFileSync(path.join(__dirname, '..', 'android/app/src/main/AndroidManifest.xml'), 'utf8');
    const channel = fs.readFileSync(path.join(__dirname, '..', 'api/fcm.js'), 'utf8');
    assert.equal(core.includes('nativePushPlatform()'), true);
    assert.equal(core.includes("getPlatform() !== 'android'") && core.includes('setupNativePushNotifications()'), true);
    assert.equal(core.includes("platform: 'ios'"), false);
    assert.equal(core.includes("id: 'lyann_chime'"), true);
    assert.equal(core.includes("sound: 'lyann_notif'"), true);
    assert.equal(core.includes("id: 'lyann_default'"), true);
    assert.equal(channel.includes("const ANDROID_CHANNEL_ID = 'lyann_chime'"), true);
    assert.equal(channel.includes('default_sound'), false);
    assert.equal(manifest.includes('android.permission.POST_NOTIFICATIONS'), true);
    assert.equal(manifest.includes('com.google.firebase.messaging.default_notification_channel_id'), true);
    assert.equal(manifest.includes('lyann_chime'), true);
    assert.equal(manifest.includes('lyann_default'), false);
    const registration = core.slice(core.indexOf('async function registerPushDevice'), core.indexOf('function pushThreadAlreadyOpen'));
    assert.equal(registration.includes('apns_environment'), true);
    assert.equal(registration.includes("platform === 'ios'"), true);
});
