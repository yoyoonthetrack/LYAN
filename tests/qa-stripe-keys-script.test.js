'use strict';

// Saisie des clés Stripe QA : le script doit tourner sous Bash 3.2 (macOS : /bin/bash) comme sous zsh, refuser tout compte historique
// ou incohérent, ne jamais afficher une clé et écrire un fichier 0600. Fausses clés uniquement ; aucun appel réseau (compte attendu imposé).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const SCRIPT = path.join(__dirname, '..', 'scripts', 'qa', 'stripe-test-keys.sh');
const ID = 'UgFAKEFAKEFAKE0'; // 15 caractères après « acct_1 »
const OTHER = 'UgOTHEROTHEROTH';
const HISTORIC = 'U1RkJLqYzmscXLu';
const sk = (id) => 'sk_test_51' + id + 'a'.repeat(50);
const pk = (id) => 'pk_test_51' + id + 'b'.repeat(50);

function run(input, { expected = 'acct_1' + ID, shell = '/bin/bash', extraEnv = {} } = {}) {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-keys-'));
    const env = { PATH: '/usr/bin:/bin', HOME: home, ...extraEnv };
    if (expected !== null) env.LYANN_QA_EXPECTED_ACCOUNT = expected;
    const r = spawnSync(shell, [SCRIPT], { input, env, encoding: 'utf8' });
    return { ...r, home, file: path.join(home, '.lyann-qa', 'stripe-test.env') };
}
const leaks = (r, ...secrets) => secrets.filter((s) => (r.stdout + r.stderr).includes(s));

test('Bash 3.2 : syntaxe valide, aucune tranche zsh ni expansion zsh', () => {
    const src = fs.readFileSync(SCRIPT, 'utf8');
    assert.match(src.split('\n')[0], /^#!\/bin\/bash/);
    assert.doesNotMatch(src.replace(/^#.*$/gm, ''), /\[1,\d+\]|\$\{\(|:h\}|=~ '/);
    const syntax = spawnSync('/bin/bash', ['-n', SCRIPT], { encoding: 'utf8' });
    assert.equal(syntax.status, 0, syntax.stderr);
    const listen = spawnSync('/bin/bash', ['-n', path.join(__dirname, '..', 'scripts', 'qa', 'stripe-listen.sh')], { encoding: 'utf8' });
    assert.equal(listen.status, 0, listen.stderr);
});

test('clés cohérentes du sandbox attendu : fichier 0600 complet, rien d\'affiché, pas de « unbound variable »', () => {
    const r = run(`${sk(ID)}\n${pk(ID)}\n\n`);
    assert.equal(r.status, 0, r.stderr);
    assert.doesNotMatch(r.stderr, /unbound variable|bad substitution/);
    assert.deepEqual(leaks(r, sk(ID), pk(ID)), []);
    assert.equal(fs.statSync(r.file).mode & 0o777, 0o600);
    assert.equal(fs.statSync(path.dirname(r.file)).mode & 0o777, 0o700);
    const keys = fs.readFileSync(r.file, 'utf8').trim().split('\n').map((l) => l.split('=')[0]);
    assert.deepEqual(keys, ['LYANN_REBUILD_STRIPE_TEST', 'STRIPE_SECRET_KEY', 'STRIPE_PUBLISHABLE_KEY']);
});

test('refus : clés de deux comptes différents, compte historique, clé non test, clé trop courte', () => {
    for (const [input, re, expected] of [
        [`${sk(ID)}\n${pk(OTHER)}\n\n`, /pas du même compte/],
        [`${sk(HISTORIC)}\n${pk(HISTORIC)}\n\n`, /historique/, 'acct_1' + HISTORIC],
        [`${sk(HISTORIC)}\n${pk(HISTORIC)}\n\n`, /historique/],
        [`sk_live_51${ID}${'a'.repeat(50)}\n${pk(ID)}\n\n`, /pas une clé sk_test_/],
        [`${sk(ID)}\npk_live_51${ID}${'b'.repeat(50)}\n\n`, /pas une clé pk_test_/],
        [`sk_test_51${ID}\npk_test_51${ID}\n\n`, /format de clé inattendu/]
    ]) {
        const r = run(input, expected ? { expected } : {});
        assert.notEqual(r.status, 0, String(re));
        assert.match(r.stderr, re);
        assert.equal(fs.existsSync(r.file), false, 'aucun fichier écrit');
        assert.deepEqual(leaks(r, sk(ID), pk(ID), sk(OTHER), pk(OTHER), sk(HISTORIC), pk(HISTORIC)), []);
    }
});

test('refus : clés qui ne sont pas celles du sandbox du profil lyann-qa, ou profil visant le compte historique', () => {
    const wrong = run(`${sk(ID)}\n${pk(ID)}\n\n`, { expected: 'acct_1' + OTHER });
    assert.notEqual(wrong.status, 0);
    assert.match(wrong.stderr, /ne sont pas celles du sandbox/);
    assert.equal(fs.existsSync(wrong.file), false);
    const historicProfile = run(`${sk(ID)}\n${pk(ID)}\n\n`, { expected: 'acct_1' + HISTORIC });
    assert.notEqual(historicProfile.status, 0);
    assert.match(historicProfile.stderr, /historique/);
    assert.equal(fs.existsSync(historicProfile.file), false);
});

test('identité du profil illisible : avertissement, la concordance reste contrôlée par stripe-test-verify.js', () => {
    const r = run(`${sk(ID)}\n${pk(ID)}\n\n`, { expected: null });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stderr, /identité du profil lyann-qa non lisible/);
});

test('secret de webhook : whsec_ accepté, autre préfixe refusé, jamais affiché', () => {
    const wh = 'whsec_' + 'q'.repeat(32);
    const ok = run(`${sk(ID)}\n${pk(ID)}\n${wh}\n`);
    assert.equal(ok.status, 0, ok.stderr);
    assert.deepEqual(leaks(ok, wh), []);
    assert.match(fs.readFileSync(ok.file, 'utf8'), /^STRIPE_WEBHOOK_SECRET=/m);
    const bad = run(`${sk(ID)}\n${pk(ID)}\nnot_a_secret\n`);
    assert.notEqual(bad.status, 0);
    assert.match(bad.stderr, /pas un whsec_/);
});
