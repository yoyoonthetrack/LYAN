const assert = require('assert');
const fs = require('fs');
const path = require('path');

// auth-state.js publishes the event on window. A document listener never hears it,
// which left the bell badge and the live feed idle until the bell was opened.
const authState = fs.readFileSync(path.join(__dirname, '..', 'auth-state.js'), 'utf8');
const ui = fs.readFileSync(path.join(__dirname, '..', 'notifications-ui.js'), 'utf8');

assert.match(authState, /window\.dispatchEvent\(new CustomEvent\('lyann:auth-state'/);
assert.doesNotMatch(ui, /document\.addEventListener\('lyann:auth-state'/);
assert.match(ui, /window\.addEventListener\('lyann:auth-state'/);
assert.match(ui, /initial\?\.authenticated === true/);
assert.match(ui, /syncLyannNotificationsFromServer\(\)\s*\.then\(\(\) => startLyannNotificationLiveFeed\(\)\)/);

console.log('notifications-auth-state-listener: OK');
