'use strict';

// Chemin réel de modération d'une annonce, en local : publication → en attente → décision d'un administrateur → visibilité publique →
// refus → retrait après approbation (migration 108, appliquée UNIQUEMENT sur la base locale jetable) → journalisation.
// Le compte administrateur local suit la même règle que l'hébergé : OWNER, créé par Google (sans mot de passe), rattaché par le vrai
// script scripts/sql/production-grant-owner.sql. Aucun compte QA n'est administrateur.
// Ignoré (et signalé) si PostgreSQL 17 ou PostgREST sont absents.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { findPgBin } = require('./helpers/pg-bin');

const POSTGREST = process.env.LYANN_POSTGREST_BIN || path.join(os.homedir(), '.lyann-qa', 'bin', 'postgrest');
const SKIP = !findPgBin() ? 'PostgreSQL 17 absent' : !fs.existsSync(POSTGREST) ? 'PostgREST absent (docs/QA_LOCAL_STACK.md)' : false;

test('modération : parcours réel publication, décision administrateur, visibilité, retrait, journal', { skip: SKIP, timeout: 300000 }, async (t) => {
    const { setupJourney } = require('../scripts/qa/lib/journey');
    const j = await setupJourney();
    t.after(() => j.stop());
    const { A, B, stack, call, post } = j;

    // OWNER local, par le chemin de l'hébergé : compte Google sans mot de passe, puis le vrai script d'attribution.
    const owner = stack.createUser({ email: stack.ownerEmail, password: null, provider: 'google', userMetadata: { full_name: 'Owner Local' } });
    const grant = path.join(os.tmpdir(), `lyann-grant-${process.pid}.sql`);
    fs.writeFileSync(grant, `SET lyann.allow_owner_grant='on';\nSET lyann.owner_email='${stack.ownerEmail}';\nSET lyann.owner_user_id='${owner.id}';\n${fs.readFileSync(path.join(__dirname, '..', 'scripts', 'sql', 'production-grant-owner.sql'), 'utf8')}`);
    const granted = stack.db.applyFile(grant);
    fs.rmSync(grant, { force: true });
    assert.equal(granted.status, 0, granted.stderr);
    const admin = stack.sessionFor(owner.id).access_token;

    const publish = async (title, client = A) => {
        const r = await client.client.from('requests').insert({
            requester_id: client.user.id, visibility: 'PUBLIC', title, description: 'Annonce QA locale synthétique', category: 'Jardinage', location: 'Le Gosier',
            urgency: 'Normale', status: 'OPEN', price_mode: 'QUOTE', date_mode: 'FLEXIBLE'
        }).select('id, public_moderation_status').single();
        assert.equal(r.error, null, r.error && r.error.message);
        return r.data;
    };
    const status = (id) => stack.db.value(`SELECT public_moderation_status FROM public.requests WHERE id = '${id}'`);
    const explorer = async () => (await (await fetch(`${stack.apiUrl}/v1/explorer/requests`)).json()).requests.map((r) => r.id);
    const decide = (id, decision, reason) => post(`/v1/admin/moderation-center/content/request/${id}`, admin, { decision, reason });

    await t.test('rôles : seul l OWNER administre ; aucun compte QA n a de droit administrateur', async () => {
        assert.equal(stack.db.value('SELECT count(*) FROM public.admin_members'), '1');
        assert.equal(stack.db.value("SELECT r.code FROM public.admin_members m JOIN public.admin_roles r ON r.id = m.role_id"), 'OWNER');
        assert.equal((await call('GET', '/v1/admin/moderation-center', A.token)).status, 403);
        assert.equal((await call('GET', '/v1/admin/moderation-center', B.token)).status, 403);
        assert.equal((await call('GET', '/v1/admin/moderation-center', null)).status, 401);
        assert.equal((await call('GET', '/v1/admin/moderation-center', admin)).status, 200);
        const sneaky = await post('/v1/admin/moderation-center/content/request/00000000-0000-4000-8000-000000000000', A.token, { decision: 'approve' });
        assert.equal(sneaky.status, 403);
    });

    await t.test('publication : en attente, invisible du public, impossible à auto-approuver', async () => {
        const first = await publish('QA modération 1');
        assert.equal(first.public_moderation_status, 'pending');
        assert.equal((await explorer()).includes(first.id), false, 'invisible tant que non approuvée');
        const anon = await fetch(`${stack.url}/rest/v1/requests?select=id`, { headers: { apikey: stack.anonKey, authorization: `Bearer ${stack.anonKey}` } });
        assert.equal(anon.status, 401, 'aucune lecture directe par un anonyme');
        const self = await A.client.from('requests').update({ public_moderation_status: 'approved' }).eq('id', first.id).select('public_moderation_status');
        assert.notEqual(status(first.id), 'approved', 'l auteur ne s approuve pas lui-même');
        const forged = await A.client.from('requests').insert({ requester_id: A.user.id, visibility: 'PUBLIC', title: 'QA modération forgée', description: 'x', category: 'Jardinage', location: 'Le Gosier', urgency: 'Normale', status: 'OPEN', price_mode: 'QUOTE', date_mode: 'FLEXIBLE', public_moderation_status: 'approved' }).select('id, public_moderation_status').maybeSingle();
        if (forged.data) assert.equal(forged.data.public_moderation_status, 'pending', 'une annonce forgée « approved » repart en attente');
        void self;
    });

    await t.test('approbation : visible publiquement, localisation approximative possible, décision journalisée une fois', async () => {
        const row = await publish('QA modération 2');
        const approved = await decide(row.id, 'approve');
        assert.equal(approved.status, 200, JSON.stringify(approved.body));
        assert.equal(status(row.id), 'approved');
        assert.ok((await explorer()).includes(row.id), 'visible dans l exploration publique après approbation');
        const located = await call('PUT', `/v1/requests/${row.id}/location`, A.token, { service_mode: 'REMOTE' });
        assert.equal(located.status, 200, JSON.stringify(located.body));
        assert.equal(stack.db.value(`SELECT service_mode FROM public.request_locations WHERE request_id = '${row.id}'`), 'REMOTE');
        const audits = () => Number(stack.db.value(`SELECT count(*) FROM public.admin_audit_events WHERE action = 'CONTENT_MODERATION' AND target_id = '${row.id}'`));
        assert.equal(audits(), 1);
        const again = await decide(row.id, 'approve');
        assert.equal(again.status, 200);
        assert.equal(audits(), 1, 'une décision répétée n ajoute ni audit ni doublon');
        assert.equal(stack.db.value(`SELECT count(*) FROM public.moderation_jobs WHERE subject_id = '${row.id}' AND status NOT IN ('done')`), '0', 'le job de vérification est clos');
    });

    await t.test('refus : jamais visible', async () => {
        const row = await publish('QA modération 3');
        assert.equal((await decide(row.id, 'reject', 'Hors règles QA')).status, 200);
        assert.equal(status(row.id), 'rejected');
        assert.equal((await explorer()).includes(row.id), false);
    });

    await t.test('retrait après approbation : disparaît du public, journalisé ; la garde du déclencheur reste entière pour le service', async () => {
        const row = await publish('QA modération 4');
        await decide(row.id, 'approve');
        assert.ok((await explorer()).includes(row.id));
        const withdrawn = await decide(row.id, 'reject', 'Retrait QA');
        assert.equal(withdrawn.status, 200, JSON.stringify(withdrawn.body));
        assert.equal(status(row.id), 'rejected');
        assert.equal((await explorer()).includes(row.id), false);
        assert.equal(Number(stack.db.value(`SELECT count(*) FROM public.admin_audit_events WHERE action = 'CONTENT_MODERATION' AND target_id = '${row.id}'`)), 2, 'approbation puis retrait');
        // Sans passer par la fonction réservée, un simple UPDATE du service ne retire pas une annonce approuvée.
        const other = await publish('QA modération 5');
        await decide(other.id, 'approve');
        const raw = stack.db.run(`SET request.jwt.claims = '{"role":"service_role"}'; SET ROLE service_role; UPDATE public.requests SET public_moderation_status = 'rejected' WHERE id = '${other.id}'`);
        assert.equal(raw.status, 0);
        assert.equal(status(other.id), 'approved', 'la garde annule le retrait hors fonction réservée');
    });

    await t.test('modération automatique : sans clé OpenAI, rien n est approuvé tout seul et le traitement n est pas lancé', async () => {
        const row = await publish('QA modération 6');
        const run = await post('/v1/admin/ops/moderation/run-once', admin, {});
        assert.equal(run.status, 200);
        assert.equal(status(row.id), 'pending', 'sans moteur, l annonce reste en attente');
        assert.equal((await explorer()).includes(row.id), false);
        const worker = await post('/v1/internal/moderation/run', null, {});
        assert.ok([401, 403, 404, 503].includes(worker.status), `la route cron refuse sans secret : ${worker.status}`);
        assert.equal(status(row.id), 'pending');
    });

    await t.test('périmètre QA : toutes les annonces de test sont identifiables et rattachées à des comptes de la liste', async () => {
        const rows = stack.db.rows(`SELECT r.title, u.email FROM public.requests r JOIN auth.users u ON u.id = r.requester_id`);
        assert.ok(rows.length >= 6);
        for (const row of rows) {
            assert.match(row.title, /^QA /);
            assert.equal(stack.db.value(`SELECT count(*) FROM public.lyann_qa_signup_allowlist WHERE email = '${row.email}'`), '1');
        }
    });
});
