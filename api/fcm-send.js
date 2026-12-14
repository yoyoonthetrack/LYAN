'use strict';

const crypto = require('crypto');
const fs = require('fs');
const https = require('https');
const { maskToken } = require('./apns');
const { buildFcmMessage, fcmErrorCode, interpretFcmStatus } = require('./fcm');

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';

let cachedAccess = { token: '', exp: 0, identity: '' };

function resetFcmAccessCache() {
    cachedAccess = { token: '', exp: 0, identity: '' };
}

function readServiceAccount(env = process.env) {
    const inline = env && env.FCM_SERVICE_ACCOUNT_JSON;
    if (inline && String(inline).trim().startsWith('{')) return String(inline);
    const file = env && env.FCM_SERVICE_ACCOUNT_PATH;
    if (!file) return '';
    try {
        return fs.readFileSync(file, 'utf8');
    } catch (_) {
        return '';
    }
}

function fcmConfig(env = process.env) {
    const raw = readServiceAccount(env);
    if (!raw) return null;
    let account = null;
    try {
        account = JSON.parse(raw);
    } catch (_) {
        return null;
    }
    const projectId = String(account && account.project_id || '');
    const clientEmail = String(account && account.client_email || '');
    const privateKey = String(account && account.private_key || '').replace(/\\n/g, '\n');
    if (!/^[a-z0-9-]{6,30}$/.test(projectId)) return null;
    if (!/^[^@\s]+@[^@\s]+\.iam\.gserviceaccount\.com$/.test(clientEmail)) return null;
    if (!privateKey.includes('BEGIN PRIVATE KEY')) return null;
    return { projectId, clientEmail, privateKey };
}

function describeFcmAccount(env = process.env) {
    const config = fcmConfig(env);
    const empty = { configured: false, rsa: false, project_ok: false, client_ok: false };
    if (!config) return empty;
    let rsa = false;
    try {
        rsa = crypto.createPrivateKey(config.privateKey).asymmetricKeyType === 'rsa';
    } catch (_) {}
    return {
        configured: true,
        rsa,
        project_ok: /^[a-z0-9-]{6,30}$/.test(config.projectId),
        client_ok: clientEmailOk(config.clientEmail)
    };
}

function clientEmailOk(email) {
    return /^[^@\s]+@[^@\s]+\.iam\.gserviceaccount\.com$/.test(String(email || ''));
}

function configIdentity(config) {
    return crypto.createHash('sha256').update([
        config.projectId,
        config.clientEmail,
        config.privateKey
    ].join('\n')).digest('hex');
}

function serviceJwt(config, nowSeconds) {
    const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url');
    const claims = Buffer.from(JSON.stringify({
        iss: config.clientEmail,
        scope: FCM_SCOPE,
        aud: TOKEN_URL,
        iat: nowSeconds,
        exp: nowSeconds + 3600
    })).toString('base64url');
    const unsigned = header + '.' + claims;
    const signer = crypto.createSign('RSA-SHA256');
    signer.update(unsigned);
    return unsigned + '.' + signer.sign(config.privateKey).toString('base64url');
}

function postForm(url, headers, body) {
    return new Promise((resolve) => {
        const target = new URL(url);
        const payload = Buffer.from(body);
        const request = https.request({
            protocol: target.protocol,
            hostname: target.hostname,
            path: target.pathname,
            method: 'POST',
            headers: Object.assign({
                'content-type': 'application/x-www-form-urlencoded',
                'content-length': payload.length
            }, headers || {})
        }, (response) => {
            let data = '';
            response.setEncoding('utf8');
            response.on('data', (chunk) => {
                if (data.length < 4000) data += chunk;
            });
            response.on('end', () => resolve({ status: Number(response.statusCode || 0), body: data }));
        });
        request.on('error', () => resolve({ status: 0, body: '' }));
        request.end(payload);
    });
}

async function accessToken(config, nowSeconds, transport) {
    const identity = configIdentity(config);
    if (cachedAccess.token && cachedAccess.identity === identity && cachedAccess.exp - 60 > nowSeconds) {
        return cachedAccess.token;
    }
    const assertion = serviceJwt(config, nowSeconds);
    const body = 'grant_type=' + encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer')
        + '&assertion=' + encodeURIComponent(assertion);
    const response = await (transport || postForm)(TOKEN_URL, {}, body);
    if (!response || response.status !== 200) return '';
    let parsed = null;
    try { parsed = JSON.parse(response.body || ''); } catch (_) { parsed = null; }
    if (!parsed || typeof parsed.access_token !== 'string' || !parsed.access_token) return '';
    cachedAccess = {
        token: parsed.access_token,
        exp: nowSeconds + Number(parsed.expires_in || 3600),
        identity
    };
    return cachedAccess.token;
}

async function sendFcm({ config, deviceToken, payload, collapseKey, eventType, transport, nowSeconds }) {
    if (!config || !deviceToken) {
        return { ok: false, deactivate: false, code: 'FCM_NOT_CONFIGURED', status: 0, token: maskToken(deviceToken) };
    }
    try {
    const now = Number.isFinite(nowSeconds) ? nowSeconds : Math.floor(Date.now() / 1000);
    const bearer = await accessToken(config, now, transport);
    if (!bearer) {
        return { ok: false, deactivate: false, code: 'FCM_UNAUTHORIZED', status: 0, token: maskToken(deviceToken) };
    }
    const message = buildFcmMessage({ token: deviceToken, payload, collapseKey, eventType });
    const url = 'https://fcm.googleapis.com/v1/projects/' + config.projectId + '/messages:send';
    const post = transport || postForm;
    const response = await post(url, {
        authorization: 'Bearer ' + bearer,
        'content-type': 'application/json'
    }, JSON.stringify(message));
    const decision = interpretFcmStatus(response && response.status, fcmErrorCode(response && response.body));
    return {
        ...decision,
        status: response && response.status || 0,
        token: maskToken(deviceToken)
    };
    } catch (_) {
        return { ok: false, deactivate: false, code: 'FCM_UNAVAILABLE', status: 0, token: maskToken(deviceToken) };
    }
}

module.exports = {
    fcmConfig,
    describeFcmAccount,
    serviceJwt,
    resetFcmAccessCache,
    sendFcm
};
