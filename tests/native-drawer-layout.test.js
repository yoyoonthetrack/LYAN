const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const css = fs.readFileSync(path.join(__dirname, '..', 'style.css'), 'utf8');

test('the tab bar goes behind the full-screen menu so "Se déconnecter" stays reachable', () => {
    assert.match(css, /:has\(#mobileHamburgerDrawerOverlay\.active\) \.mobile-bottom-nav/);
    assert.match(css, /body\.is-native-app\.has-member-nav\.drawer-open \.mobile-bottom-nav/);
});

test('the menu counts the top and bottom safe areas once', () => {
    assert.match(css, /#mobileHamburgerDrawer\.hamburger-drawer-card \{\s*padding-top: 0 !important;\s*padding-bottom: 0 !important;/);
    assert.match(css, /body:not\(\.is-native-app\) #mobileHamburgerDrawer \.drawer-profile-header \{\s*padding-top: 18px !important;/);
});

test('any full-screen window or sheet hides the tab bar, except messaging and dialogs', () => {
    assert.match(css, /\.modal-overlay\.active:not\(#chatModal\):not\(#lyannDialogOverlay\):not\(#lyannPasswordRecoveryOverlay\):not\(\.is-profile-page\)\) \.mobile-bottom-nav/);
    assert.match(css, /:has\(#notificationsModal\.active\) \.mobile-bottom-nav/);
});
