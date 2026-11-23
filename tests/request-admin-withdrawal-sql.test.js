'use strict';

// Preuve sur une vraie base PostgreSQL 17 jetable, chargée avec le schéma réel de la nouvelle Production
// (production-schema-load.sql) : le retrait d'une annonce approuvée par un administrateur (migration 108),
// sans affaiblir la garde du déclencheur. Aucun accès réseau, aucune base hébergée, données synthétiques.
//
// Ignoré (et signalé) si PostgreSQL 17 ou le fichier de schéma est absent.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const net = require('net');
const { spawnSync, spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const SCHEMA = process.env.LYANN_PROD_SCHEMA_LOAD
    || '/Users/mac/Developer/lyann-releases/backups/new-production-schema-prep-107/production-schema-load.sql';
const BIN = [process.env.LYANN_PG_BIN, '/Users/mac/hb/Cellar/postgresql@17/17.11_1/bin', '/opt/homebrew/opt/postgresql@17/bin']
    .filter(Boolean).find((dir) => fs.existsSync(path.join(dir, 'postgres')) && fs.existsSync(path.join(dir, 'psql')));
const SKIP = !BIN ? 'PostgreSQL 17 absent' : !fs.existsSync(SCHEMA) ? 'schéma réel de la nouvelle Production absent' : false;

const OWNER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const REQ = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

function freePort() {
    return new Promise((resolve, reject) => {
        const server = net.createServer();
        server.listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolve(port)); });
        server.on('error', reject);
    });
}

function runPsql(env, args, input) {
    return spawnSync(path.join(BIN, 'psql'), ['-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1', ...args], { env, encoding: 'utf8', input });
}

test('retrait administrateur d une annonce approuvée : base réelle, garde du déclencheur intacte', { skip: SKIP, timeout: 120000 }, async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lyann-modwd-'));
    const port = await freePort();
    const base = { ...process.env, PGHOST: '127.0.0.1', PGPORT: String(port) };
    const init = spawnSync(path.join(BIN, 'initdb'), ['-D', path.join(dir, 'data'), '-U', 'postgres', '--auth=trust', '-E', 'UTF8'], { encoding: 'utf8' });
    assert.equal(init.status, 0, init.stderr);
    const server = spawn(path.join(BIN, 'postgres'), ['-D', path.join(dir, 'data'), '-p', String(port), '-c', 'listen_addresses=127.0.0.1', '-c', `unix_socket_directories=${dir}`], { stdio: 'ignore' });
    t.after(() => { server.kill('SIGINT'); fs.rmSync(dir, { recursive: true, force: true }); });
    for (let i = 0; i < 60; i += 1) {
        if (spawnSync(path.join(BIN, 'pg_isready'), ['-h', '127.0.0.1', '-p', String(port)]).status === 0) break;
        await new Promise((r) => setTimeout(r, 250));
    }
    const env = { ...base, PGUSER: 'postgres' };
    const created = runPsql(env, ['-d', 'postgres', '-c', 'CREATE DATABASE lyn']);
    assert.equal(created.status, 0, created.stderr);
    const stub = runPsql(env, ['-d', 'lyn', '-f', path.join(__dirname, 'helpers', 'supabase-local-stub.sql')]);
    assert.equal(stub.status, 0, stub.stderr);
    const load = runPsql(env, ['-d', 'lyn', '-f', SCHEMA]);
    assert.equal(load.status, 0, (load.stderr || '').slice(0, 600));

    const sql = (text, asRole) => {
        const prefix = asRole === 'service'
            ? "SET request.jwt.claim.role = 'service_role'; SET ROLE service_role; "
            : asRole === 'user' ? `SET request.jwt.claim.role = 'authenticated'; SET request.jwt.claim.sub = '${OWNER}'; SET ROLE authenticated; ` : '';
        return runPsql(env, ['-d', 'lyn', '-c', prefix + text]);
    };
    const value = (text, asRole) => {
        const r = sql(text, asRole);
        assert.equal(r.status, 0, r.stderr);
        return r.stdout.split('\n').filter(Boolean).pop() || '';
    };
    const status = () => value(`SELECT public_moderation_status FROM public.requests WHERE id = '${REQ}'`);

    // Données synthétiques : un auteur, une annonce, approuvée comme le ferait un administrateur (rôle service).
    const seeded = runPsql(env, ['-d', 'lyn', '-c', `
        INSERT INTO auth.users (id, email) VALUES ('${OWNER}', 'synthetique@example.invalid');
        INSERT INTO public.requests (id, title, description, date_mode, price_mode, requester_id, author_id)
        VALUES ('${REQ}', 'Annonce synthétique', 'Texte synthétique', 'TO_AGREE', 'QUOTE', '${OWNER}', '${OWNER}');`]);
    assert.equal(seeded.status, 0, seeded.stderr);
    assert.equal(status(), 'pending', 'une annonce neuve attend sa modération');
    assert.equal(sql(`UPDATE public.requests SET public_moderation_status = 'approved' WHERE id = '${REQ}'`, 'service').status, 0);
    assert.equal(status(), 'approved');

    await t.test('avant 108 : le refus d une annonce approuvée est annulé en silence par la base', () => {
        assert.equal(sql(`UPDATE public.requests SET public_moderation_status = 'rejected' WHERE id = '${REQ}'`, 'service').status, 0);
        assert.equal(status(), 'approved');
        assert.notEqual(sql(`SELECT public.admin_withdraw_request('${REQ}')`, 'service').status, 0, 'la fonction n existe pas encore');
    });

    // Garde d'ordre : une fonction du trigger modifiée par une autre migration arrête 108 sans rien changer.
    await t.test('garde d ordre : une fonction du trigger différente de l état 107 arrête la migration', () => {
        assert.equal(sql('ALTER FUNCTION public.enforce_request_moderation() RENAME TO enforce_request_moderation_keep').status, 0);
        assert.equal(sql("CREATE FUNCTION public.enforce_request_moderation() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$").status, 0);
        const blocked = runPsql(env, ['-d', 'lyn', '-f', path.join(ROOT, '108_request_admin_withdrawal.sql')]);
        assert.notEqual(blocked.status, 0);
        assert.match(blocked.stderr, /n'est pas dans l'état attendu/);
        assert.equal(value("SELECT count(*) FROM pg_proc WHERE proname = 'admin_withdraw_request'"), '0', 'rien n a été créé');
        assert.equal(sql('DROP FUNCTION public.enforce_request_moderation()').status, 0);
        assert.equal(sql('ALTER FUNCTION public.enforce_request_moderation_keep() RENAME TO enforce_request_moderation').status, 0);
    });

    const apply = runPsql(env, ['-d', 'lyn', '-f', path.join(ROOT, '108_request_admin_withdrawal.sql')]);
    assert.equal(apply.status, 0, apply.stderr);

    await t.test('après 108 : la garde reste entière pour une mise à jour directe du rôle service', () => {
        assert.equal(sql(`UPDATE public.requests SET public_moderation_status = 'rejected' WHERE id = '${REQ}'`, 'service').status, 0);
        assert.equal(status(), 'approved');
    });

    await t.test('un utilisateur connecté ne peut ni appeler la fonction ni lever le drapeau pour retirer', () => {
        const denied = sql(`SELECT public.admin_withdraw_request('${REQ}')`, 'user');
        assert.notEqual(denied.status, 0);
        assert.match(denied.stderr, /permission denied|réservé/i);
        // Drapeau levé par l utilisateur lui-même : sans rôle service, la branche n est jamais atteinte.
        sql(`SELECT set_config('lyann.admin_request_withdrawal', 'on', false); UPDATE public.requests SET public_moderation_status = 'rejected' WHERE id = '${REQ}'`, 'user');
        assert.equal(status(), 'approved');
    });

    await t.test('le retrait par la fonction réservée au service passe et reste durable', () => {
        assert.equal(value(`SELECT public.admin_withdraw_request('${REQ}')`, 'service'), 'rejected');
        assert.equal(status(), 'rejected');
        // Le drapeau est limité à la transaction : il ne reste pas armé.
        assert.equal(value("SELECT coalesce(current_setting('lyann.admin_request_withdrawal', true), '')", 'service') === 'on', false);
        // Rejouer ne change rien et ne casse rien.
        assert.equal(value(`SELECT public.admin_withdraw_request('${REQ}')`, 'service'), 'rejected');
        assert.equal(status(), 'rejected');
    });

    await t.test('annonce retirée : invisible pour la liste et la carte (filtre d approbation de la lecture publique)', () => {
        assert.equal(value(`SELECT count(*) FROM public.requests WHERE id = '${REQ}' AND public_moderation_status = 'approved'`), '0');
    });

    await t.test('annonce retirée : son auteur ne la voit plus et ne peut pas la remettre en ligne (RLS)', () => {
        assert.equal(value(`SELECT count(*) FROM public.requests WHERE id = '${REQ}'`, 'user'), '0');
        assert.equal(value(`WITH u AS (UPDATE public.requests SET description = 'Texte modifié', public_moderation_status = 'approved' WHERE id = '${REQ}' RETURNING 1) SELECT count(*) FROM u`, 'user'), '0');
        assert.equal(status(), 'rejected');
    });

    await t.test('inconnue ou déjà en attente : réponse explicite, aucune écriture', () => {
        assert.equal(sql(`UPDATE public.requests SET public_moderation_status = 'pending' WHERE id = '${REQ}'`, 'service').status, 0);
        assert.equal(value("SELECT public.admin_withdraw_request('00000000-0000-4000-8000-000000000000')", 'service'), 'not_found');
        assert.equal(value(`SELECT public.admin_withdraw_request('${REQ}')`, 'service'), 'pending');
        assert.equal(status(), 'pending');
    });

    await t.test('un administrateur peut réapprouver ensuite, puis retirer de nouveau', () => {
        assert.equal(sql(`UPDATE public.requests SET public_moderation_status = 'approved' WHERE id = '${REQ}'`, 'service').status, 0);
        assert.equal(status(), 'approved');
        assert.equal(value(`SELECT public.admin_withdraw_request('${REQ}')`, 'service'), 'rejected');
    });

    await t.test('retour arrière : la garde d origine est rétablie', () => {
        assert.equal(sql(`UPDATE public.requests SET public_moderation_status = 'approved' WHERE id = '${REQ}'`, 'service').status, 0);
        const back = runPsql(env, ['-d', 'lyn', '-f', path.join(ROOT, '108_request_admin_withdrawal_rollback.sql')]);
        assert.equal(back.status, 0, back.stderr);
        assert.equal(value(`SELECT count(*) FROM pg_proc WHERE proname = 'admin_withdraw_request'`), '0');
        assert.equal(sql(`UPDATE public.requests SET public_moderation_status = 'rejected' WHERE id = '${REQ}'`, 'service').status, 0);
        assert.equal(status(), 'approved');
    });
});
