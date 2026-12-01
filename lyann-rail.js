/* LYANN — Rangées horizontales défilantes (sections du compte, familles de métiers des Lyanneurs et des Annonces).
 *
 *  - center(rail, item, { from })  : amène l'élément actif au centre, en douceur, depuis la position précédente de la rangée ;
 *                                    jamais pendant que le doigt est posé ou que la rangée défile encore sous l'élan.
 *  - hint(rail, key)               : au premier affichage seulement, la rangée glisse un peu vers la suite puis revient ;
 *                                    le moindre contact l'interrompt ; rien si le mouvement réduit est demandé.
 *  - busy(rail)                    : vrai doigt posé, ou tant que la rangée défile sous la main du membre (élan compris).
 */
(function attachLyannRail(root) {
    'use strict';
    var HINT_PREFIX = 'lyann_rail_hint_';
    var SETTLE_MS = 450;
    var state = typeof WeakMap === 'function' ? new WeakMap() : null;

    function now() { return (root.performance && root.performance.now) ? root.performance.now() : Date.now(); }
    function reducedMotion() {
        try { return Boolean(root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (_) { return false; }
    }
    function maxLeft(rail) { return Math.max(0, rail.scrollWidth - rail.clientWidth); }
    function ease(t) { return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2; }

    function track(rail) {
        if (!rail || !state) return { touching: false, lastUser: 0 };
        var s = state.get(rail);
        if (s) return s;
        s = { touching: false, lastUser: 0, programmatic: false, frame: 0, quietUntil: 0 };
        state.set(rail, s);
        var stop = function () { cancel(rail); };
        // Le doigt reprend la rangée là où elle est : l'aimantation ne revient qu'au lâcher, sinon elle la tirerait sous le doigt.
        var down = function () { s.touching = true; cancel(rail, true); };
        var up = function () {
            s.touching = false;
            if (!s.frame && rail.style.scrollSnapType === 'none') rail.style.scrollSnapType = '';
        };
        rail.addEventListener('touchstart', down, { passive: true });
        rail.addEventListener('pointerdown', down, { passive: true });
        rail.addEventListener('wheel', stop, { passive: true });
        rail.addEventListener('touchend', up, { passive: true });
        rail.addEventListener('touchcancel', up, { passive: true });
        rail.addEventListener('pointerup', up, { passive: true });
        rail.addEventListener('pointercancel', up, { passive: true });
        rail.addEventListener('keydown', stop);
        rail.addEventListener('scroll', function () { if (!s.programmatic && now() > s.quietUntil) s.lastUser = now(); }, { passive: true });
        return s;
    }

    function busy(rail) {
        var s = track(rail);
        return s.touching || now() - s.lastUser < SETTLE_MS;
    }

    function cancel(rail, keepSnapOff) {
        var s = state && state.get(rail);
        if (!s || !s.frame) return;
        root.cancelAnimationFrame(s.frame);
        s.frame = 0;
        s.programmatic = false;
        if (!keepSnapOff) rail.style.scrollSnapType = '';
    }

    // Défilement animé image par image : scroll-behavior « smooth » ne s'interrompt pas au toucher sur iOS.
    function glide(rail, steps, done) {
        var s = track(rail);
        cancel(rail);
        s.programmatic = true;
        rail.style.scrollSnapType = 'none';
        var index = 0;
        var start = null;
        var origin = rail.scrollLeft;
        var frame = function (t) {
            if (!s.programmatic) return;
            if (start === null) start = t;
            var step = steps[index];
            var p = step.duration ? Math.min(1, (t - start) / step.duration) : 1;
            rail.scrollLeft = origin + (step.to - origin) * ease(p);
            if (p < 1) { s.frame = root.requestAnimationFrame(frame); return; }
            index += 1;
            if (index >= steps.length) {
                s.frame = 0;
                s.programmatic = false;
                s.quietUntil = now() + 150;
                rail.style.scrollSnapType = '';
                if (done) done();
                return;
            }
            origin = rail.scrollLeft;
            start = t + (step.pause || 0);
            s.frame = root.requestAnimationFrame(function wait(t2) {
                if (!s.programmatic) return;
                if (t2 < start) { s.frame = root.requestAnimationFrame(wait); return; }
                frame(t2);
            });
        };
        s.frame = root.requestAnimationFrame(frame);
    }

    function center(rail, item, options) {
        if (!rail || !item) return;
        var opts = options || {};
        var s = track(rail);
        if (typeof opts.from === 'number' && Math.abs(rail.scrollLeft - opts.from) >= 1) {
            s.quietUntil = now() + 150;
            rail.scrollLeft = opts.from;
        }
        if (rail.scrollWidth <= rail.clientWidth + 1 || busy(rail)) return;
        var railBox = rail.getBoundingClientRect();
        var box = item.getBoundingClientRect();
        var target = Math.min(maxLeft(rail), Math.max(0, rail.scrollLeft + box.left - railBox.left - (railBox.width - box.width) / 2));
        if (Math.abs(target - rail.scrollLeft) < 2) return;
        if (reducedMotion() || opts.instant) { s.quietUntil = now() + 150; rail.scrollLeft = target; return; }
        glide(rail, [{ to: target, duration: 360 }]);
    }

    function seen(key) {
        try { return root.localStorage.getItem(HINT_PREFIX + key) === '1'; } catch (_) { return true; }
    }
    function remember(key) {
        try { root.localStorage.setItem(HINT_PREFIX + key, '1'); } catch (_) { /* navigation privée */ }
    }

    function hint(rail, key, options) {
        if (!rail || !key || seen(key)) return;
        var opts = options || {};
        var s = track(rail);
        root.setTimeout(function () {
            if (!rail.isConnected || seen(key) || reducedMotion() || busy(rail) || s.frame) return;
            var room = maxLeft(rail) - rail.scrollLeft;
            if (room < 24) return;
            var box = rail.getBoundingClientRect();
            if (box.width === 0 || box.bottom < 0 || box.top > (root.innerHeight || 0)) return;
            remember(key);
            var home = rail.scrollLeft;
            var distance = Math.min(room, Math.max(64, Math.round(rail.clientWidth * 0.28)));
            glide(rail, [
                { to: home + distance, duration: 750, pause: 260 },
                { to: home, duration: 700 }
            ]);
        }, typeof opts.delay === 'number' ? opts.delay : 650);
    }

    var api = { center: center, hint: hint, busy: busy, cancel: cancel, track: track };
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    if (root && root.document) root.LYANN_RAIL = api;
})(typeof window !== 'undefined' ? window : globalThis);
