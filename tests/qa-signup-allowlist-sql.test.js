'use strict';

// Fenêtre QA du crochet « Before User Created », prouvée sur une vraie base PostgreSQL 17 jetable chargée avec le schéma réel
// de la nouvelle Production. Adresses synthétiques uniquement ; aucune base hébergée ; aucune adresse réelle dans le dépôt.
// Ignoré (et signalé) si PostgreSQL 17 ou le schéma est absent.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startRealSchemaDb, SKIP } = require('./helpers/real-schema-pg');

const SQL = (name) => path.join(__dirname, '..', 'scripts', 'sql', name);
const OWNER = 'owner.synthetique@gmail.com';

function withGate(db) {
    const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lyann-gate-')), 'gate.sql');
    fs.writeFileSync(tmp, `SET lyann.allow_signup_gate = 'on';\nSET lyann.owner_email = '${OWNER}';\n` + fs.readFileSync(SQL('production-owner-signup-gate.sql'), 'utf8'));
    const r = db.applyFile(tmp);
    assert.equal(r.status, 0, r.stderr);
}

const verdict = (db, email, provider) => {
    const user = JSON.stringify({ email, app_metadata: provider ? { provider } : {} });
    return db.value(`SELECT CASE WHEN public.hook_before_user_created_owner_only(jsonb_build_object('metadata', jsonb_build_object('name','before-user-created'), 'user', '${user}'::jsonb)) = '{}'::jsonb THEN 'allow' ELSE 'deny' END`);
};

test('fenêtre QA : fermée par défaut, liste exacte et expirante, OWNER intact, aucun droit admin', { skip: SKIP, timeout: 180000 }, async (t) => {
    const db = await startRealSchemaDb(t);
    withGate(db);
    const originalDef = db.value(`SELECT md5(pg_get_functiondef('public.hook_before_user_created_owner_only(jsonb)'::regprocedure))`);
    const adminsBefore = db.value('SELECT count(*) FROM public.admin_members');

    await t.test('avant la fenêtre QA : seul le propriétaire par Google passe', () => {
        assert.equal(verdict(db, OWNER, 'google'), 'allow');
        assert.equal(verdict(db, 'qa.demandeur@example.test', 'email'), 'deny');
    });

    const applied = db.applyFile(SQL('production-qa-signup-allowlist.sql'));
    assert.equal(applied.status, 0, applied.stderr);

    await t.test('fermée par défaut : installée, mais sans drapeau ni ligne, personne de plus ne passe', () => {
        assert.equal(verdict(db, OWNER, 'google'), 'allow');
        assert.equal(verdict(db, OWNER, 'email'), 'deny');
        assert.equal(verdict(db, 'qa.demandeur@example.test', 'email'), 'deny');
        assert.equal(db.run("INSERT INTO public.lyann_qa_signup_allowlist (email, expires_at) VALUES ('qa.demandeur@example.test', now() + interval '2 days')").status, 0);
        assert.equal(verdict(db, 'qa.demandeur@example.test', 'email'), 'deny', 'une ligne sans drapeau « on » ne suffit pas');
    });

    await t.test('fenêtre ouverte : adresse exacte admise par e-mail et Google, rien d autre', () => {
        assert.equal(db.run("INSERT INTO public.lyann_runtime_config (key, value) VALUES ('qa_signup_enabled', 'on')").status, 0);
        assert.equal(verdict(db, 'qa.demandeur@example.test', 'email'), 'allow');
        assert.equal(verdict(db, '  QA.Demandeur@Example.Test ', 'email'), 'allow', 'casse et espaces normalisés');
        assert.equal(verdict(db, 'qa.demandeur@example.test', 'google'), 'allow');
        assert.equal(verdict(db, 'qa.demandeur@example.test', 'apple'), 'deny', 'Apple reste fermé tant qu il n est pas validé');
        assert.equal(verdict(db, 'qa.demandeur@example.test', null), 'deny');
        assert.equal(verdict(db, 'qa.demandeur+x@example.test', 'email'), 'deny', 'alias + non listé');
        assert.equal(verdict(db, 'x.qa.demandeur@example.test', 'email'), 'deny');
        assert.equal(verdict(db, 'qa.demandeur@example.test.evil.example', 'email'), 'deny');
        assert.equal(verdict(db, 'qa.autre@example.test', 'email'), 'deny');
        assert.equal(verdict(db, 'aide@lyann.app', 'email'), 'deny');
        assert.equal(verdict(db, '', 'email'), 'deny');
        assert.equal(db.value("SELECT public.hook_before_user_created_owner_only('{}'::jsonb) #>> '{error,http_code}'"), '403');
        assert.equal(db.value("SELECT public.hook_before_user_created_owner_only('{\"user\": null}'::jsonb) #>> '{error,message}'"), 'Les inscriptions ne sont pas ouvertes.');
        assert.equal(verdict(db, OWNER, 'google'), 'allow');
        assert.equal(verdict(db, OWNER, 'email'), 'deny', 'le propriétaire n a toujours que Google');
    });

    await t.test('une ligne expirée est refusée, un drapeau éteint ferme tout', () => {
        assert.equal(db.run("INSERT INTO public.lyann_qa_signup_allowlist (email, created_at, expires_at) VALUES ('qa.expire@example.test', now() - interval '2 days', now() - interval '1 day')").status, 0);
        assert.equal(verdict(db, 'qa.expire@example.test', 'email'), 'deny');
        assert.equal(db.run("UPDATE public.lyann_runtime_config SET value = 'off' WHERE key = 'qa_signup_enabled'").status, 0);
        assert.equal(verdict(db, 'qa.demandeur@example.test', 'email'), 'deny');
        assert.equal(verdict(db, OWNER, 'google'), 'allow');
        assert.equal(db.run("UPDATE public.lyann_runtime_config SET value = 'on' WHERE key = 'qa_signup_enabled'").status, 0);
        assert.equal(verdict(db, 'qa.demandeur@example.test', 'email'), 'allow');
    });

    await t.test('la liste refuse les entrées dangereuses', () => {
        const bad = (sql) => assert.notEqual(db.run(sql).status, 0, sql);
        bad("INSERT INTO public.lyann_qa_signup_allowlist (email, expires_at) VALUES ('Majuscule@example.test', now() + interval '1 day')");
        bad("INSERT INTO public.lyann_qa_signup_allowlist (email, expires_at) VALUES ('qa@lyann.app', now() + interval '1 day')");
        bad("INSERT INTO public.lyann_qa_signup_allowlist (email, expires_at) VALUES ('qa@mail.lyann.app', now() + interval '1 day')");
        bad("INSERT INTO public.lyann_qa_signup_allowlist (email, expires_at) VALUES ('sans-arobase', now() + interval '1 day')");
        bad("INSERT INTO public.lyann_qa_signup_allowlist (email, expires_at) VALUES ('long@example.test', now() + interval '60 days')");
        bad(`INSERT INTO public.lyann_qa_signup_allowlist (email, expires_at) VALUES ('${OWNER}', now() + interval '1 day')`);
        // Un administrateur existant ne peut pas devenir « compte QA ».
        const roleId = db.value("INSERT INTO public.admin_roles (name) VALUES ('qa-test-role') RETURNING id");
        assert.equal(db.run(`INSERT INTO auth.users (id, email) VALUES ('11111111-1111-4111-8111-111111111111', 'admin.existant@example.test');
            INSERT INTO public.admin_members (user_id, role_id) VALUES ('11111111-1111-4111-8111-111111111111', '${roleId}');`).status, 0);
        bad("INSERT INTO public.lyann_qa_signup_allowlist (email, expires_at) VALUES ('admin.existant@example.test', now() + interval '1 day')");
    });

    await t.test('droits : ni anon, ni authenticated, ni le rôle service ne lisent la liste ou n appellent le crochet', () => {
        for (const role of ['anon', 'authenticated', 'service_role']) {
            assert.equal(db.value(`SELECT has_table_privilege('${role}', 'public.lyann_qa_signup_allowlist', 'SELECT')`), 'f', role);
            assert.equal(db.value(`SELECT has_table_privilege('${role}', 'public.lyann_qa_signup_allowlist', 'INSERT')`), 'f', role);
        }
        assert.equal(db.value("SELECT relrowsecurity FROM pg_class WHERE oid = 'public.lyann_qa_signup_allowlist'::regclass"), 't');
        assert.equal(db.value("SELECT has_function_privilege('anon', 'public.hook_before_user_created_owner_only(jsonb)', 'EXECUTE')"), 'f');
        assert.equal(db.value("SELECT has_function_privilege('authenticated', 'public.hook_before_user_created_owner_only(jsonb)', 'EXECUTE')"), 'f');
        assert.equal(db.value("SELECT has_function_privilege('supabase_auth_admin', 'public.hook_before_user_created_owner_only(jsonb)', 'EXECUTE')"), 't');
        assert.notEqual(db.run('SELECT count(*) FROM public.lyann_qa_signup_allowlist', 'anon').status, 0);
        assert.notEqual(db.run('SELECT count(*) FROM public.lyann_qa_signup_allowlist', 'service').status, 0);
        assert.equal(db.value("SELECT prosecdef FROM pg_proc WHERE oid = 'public.hook_before_user_created_owner_only(jsonb)'::regprocedure"), 't');
    });

    await t.test('le crochet n attribue aucun rôle : admin_members est inchangé par un compte QA', () => {
        assert.equal(db.run("INSERT INTO auth.users (id, email) VALUES ('22222222-2222-4222-8222-222222222222', 'qa.demandeur@example.test')").status, 0);
        const adminsNow = Number(db.value('SELECT count(*) FROM public.admin_members'));
        assert.equal(adminsNow, Number(adminsBefore) + 1, 'seul l administrateur de test ajouté plus haut');
        assert.equal(db.value("SELECT count(*) FROM public.admin_members m JOIN auth.users u ON u.id = m.user_id WHERE u.email = 'qa.demandeur@example.test'"), '0');
    });

    await t.test('retour arrière : fonction d origine restaurée à l identique, liste et drapeau supprimés', () => {
        const rolled = db.applyFile(SQL('production-qa-signup-allowlist-rollback.sql'));
        assert.equal(rolled.status, 0, rolled.stderr);
        assert.equal(db.value(`SELECT md5(pg_get_functiondef('public.hook_before_user_created_owner_only(jsonb)'::regprocedure))`), originalDef);
        assert.equal(db.value("SELECT to_regclass('public.lyann_qa_signup_allowlist') IS NULL"), 't');
        assert.equal(db.value("SELECT count(*) FROM public.lyann_runtime_config WHERE key = 'qa_signup_enabled'"), '0');
        assert.equal(verdict(db, 'qa.demandeur@example.test', 'email'), 'deny');
        assert.equal(verdict(db, OWNER, 'google'), 'allow');
    });
});

test('la fenêtre QA ne contient aucune adresse réelle ni secret', () => {
    for (const name of ['production-qa-signup-allowlist.sql', 'production-qa-signup-allowlist-rollback.sql']) {
        const sql = fs.readFileSync(SQL(name), 'utf8');
        assert.doesNotMatch(sql, /@gmail\.com['"]\s*[,)]/, name);
        assert.doesNotMatch(sql, /sk_(live|test)_|whsec_|service_role_key|eyJ[A-Za-z0-9_-]{20,}/, name);
    }
});

test('installation : refusée sans rien changer si le crochet n est pas exactement le crochet OWNER-only d origine', { skip: SKIP, timeout: 180000 }, async (t) => {
    const db = await startRealSchemaDb(t);
    withGate(db);
    // Une fonction modifiée à la main : l'empreinte ne correspond plus.
    assert.equal(db.run("CREATE OR REPLACE FUNCTION public.hook_before_user_created_owner_only(event jsonb) RETURNS jsonb LANGUAGE sql AS $$ SELECT '{}'::jsonb $$").status, 0);
    const before = db.value(`SELECT md5(pg_get_functiondef('public.hook_before_user_created_owner_only(jsonb)'::regprocedure))`);
    const applied = db.applyFile(SQL('production-qa-signup-allowlist.sql'));
    assert.notEqual(applied.status, 0);
    assert.match(String(applied.stderr), /installation refusée/);
    assert.equal(db.value(`SELECT md5(pg_get_functiondef('public.hook_before_user_created_owner_only(jsonb)'::regprocedure))`), before);
    assert.equal(db.value("SELECT to_regclass('public.lyann_qa_signup_allowlist') IS NULL"), 't', 'aucune table créée');
});
