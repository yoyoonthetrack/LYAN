'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { findPgBin } = require('./helpers/pg-bin');

const POSTGREST = process.env.LYANN_POSTGREST_BIN || path.join(os.homedir(), '.lyann-qa', 'bin', 'postgrest');
const SKIP = !findPgBin() ? 'PostgreSQL 17 absent' : !fs.existsSync(POSTGREST) ? 'PostgREST absent' : false;
const SIGNING_KEY = 'local-dispute-evidence-test';

function asUser(stack, userId, sql) {
    return stack.db.run(`
SELECT set_config('request.jwt.claim.sub', '${userId}', false);
SELECT set_config('request.jwt.claim.role', 'authenticated', false);
SET ROLE authenticated;
${sql}
`);
}

function asUserValue(stack, userId, sql) {
    return stack.db.value(`
SELECT set_config('request.jwt.claim.sub', '${userId}', false);
SELECT set_config('request.jwt.claim.role', 'authenticated', false);
SET ROLE authenticated;
${sql}
`);
}

test('un tiers ne lit ni ne modifie les justificatifs d’un autre litige', { skip: SKIP, timeout: 180000 }, async () => {
    const { setupJourney } = require('../scripts/qa/lib/journey');
    const j = await setupJourney({ apiEnv: { DISPUTE_EVIDENCE_SIGNING_KEY: SIGNING_KEY } });
    try {
        const deal = await j.deal('Justificatif', [{ title: 'Pièce', description: 'Locale', amount: 25, percentage: 100 }]);
        const quote = j.stack.db.rows(`SELECT id, mission_id FROM public.quotes WHERE id = '${deal.quoteId}'`)[0];
        let missionId = quote.mission_id;
        if (!missionId) {
            missionId = j.stack.db.value(`SELECT id FROM public.missions WHERE related_request_id = '${deal.requestId}' LIMIT 1`);
            if (missionId) j.stack.db.query(`UPDATE public.quotes SET mission_id = '${missionId}' WHERE id = '${deal.quoteId}'`);
        }
        assert.ok(missionId);
        const paymentId = j.stack.db.value(`
            WITH q AS (SELECT * FROM public.quotes WHERE id = '${deal.quoteId}'),
                 m AS (SELECT id, public.lyann_money_cents(amount) AS service_cents FROM public.milestones WHERE id = '${deal.milestoneId}'),
                 f AS (SELECT * FROM public.lyann_fee_pricing((SELECT service_cents FROM m), (SELECT fee_policy_version FROM q)))
            SELECT public.lyann_insert_milestone_payment(
                (SELECT id FROM m),
                jsonb_build_object(
                    'service_amount_cents', (SELECT service_cents FROM m),
                    'customer_fee_cents', (SELECT customer_fee FROM f),
                    'provider_fee_cents', (SELECT provider_fee FROM f),
                    'customer_total_cents', (SELECT service_cents FROM m) + (SELECT customer_fee FROM f),
                    'provider_net_cents', (SELECT service_cents FROM m) - (SELECT provider_fee FROM f),
                    'lyann_revenue_cents', (SELECT customer_fee FROM f) + (SELECT provider_fee FROM f),
                    'amount_gross_cents', (SELECT service_cents FROM m) + (SELECT customer_fee FROM f),
                    'amount_platform_fee_cents', (SELECT customer_fee FROM f) + (SELECT provider_fee FROM f),
                    'amount_provider_net_cents', (SELECT service_cents FROM m) - (SELECT provider_fee FROM f),
                    'amount_refunded_cents', 0
                )
            )->>'id'`);
        const disputeId = j.stack.db.value(`
            INSERT INTO public.disputes (dispute_number, mission_id, milestone_id, payment_id, requester_id, provider_id, initiator_id, status, reason, frozen_amount)
            VALUES ('DSP-LOCAL-' || substr(gen_random_uuid()::text, 1, 8), '${missionId}', '${deal.milestoneId}', '${paymentId}', '${j.A.user.id}', '${j.B.user.id}', '${j.A.user.id}', 'OPEN', 'Pièce locale', 0)
            RETURNING id`);
        assert.equal(j.stack.db.value(`SELECT public FROM storage.buckets WHERE id = 'dispute-evidence'`), 'f');
        assert.notEqual(j.stack.db.run(`UPDATE storage.buckets SET public = true WHERE id = 'dispute-evidence'`).status, 0);
        assert.equal(j.stack.db.value(`SELECT count(*) FROM storage.objects WHERE bucket_id = 'report-evidence'`), '0');

        const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
        const validBody = { file_type: 'image/png', file_size_bytes: png.length, content_base64: png.toString('base64') };
        const evidenceCount = () => j.stack.db.value(`SELECT count(*) FROM public.dispute_evidence WHERE dispute_id = '${disputeId}'`);
        const anonymous = await j.post(`/v1/disputes/${disputeId}/evidence`, '', validBody);
        assert.equal(anonymous.status, 401);
        const wrongType = await j.post(`/v1/disputes/${disputeId}/evidence`, j.A.token, { ...validBody, file_type: 'text/plain' });
        assert.equal(wrongType.status, 400);
        assert.equal(wrongType.body.code, 'DISPUTE_EVIDENCE_TYPE');
        const tooBig = await j.post(`/v1/disputes/${disputeId}/evidence`, j.A.token, { ...validBody, file_size_bytes: (8 * 1024 * 1024) + 1 });
        assert.equal(tooBig.status, 400);
        assert.equal(tooBig.body.code, 'DISPUTE_EVIDENCE_SIZE');
        const mismatch = await j.post(`/v1/disputes/${disputeId}/evidence`, j.A.token, { ...validBody, file_size_bytes: png.length + 1 });
        assert.equal(mismatch.status, 400);
        j.stack.createUser({ email: 'qa.admin@example.test', password: j.PASSWORD, userMetadata: { full_name: 'QA Moderation' } });
        const moderation = await j.login('qa.admin@example.test');
        j.stack.db.query(`INSERT INTO public.admin_members (user_id, role_id, status) SELECT '${moderation.user.id}', id, 'ACTIVE' FROM public.admin_roles WHERE code = 'MODERATION'`);
        assert.equal(j.stack.db.value(`SELECT count(*) FROM public.admin_members WHERE user_id = '${moderation.user.id}' AND status = 'ACTIVE'`), '1');
        assert.equal(j.stack.db.value(`SELECT public.has_admin_permission('${moderation.user.id}'::uuid, 'disputes.read')`), 'f');
        const unqualified = await j.post(`/v1/disputes/${disputeId}/evidence`, moderation.token, validBody);
        assert.equal(unqualified.status, 403);
        const removed = await j.call('DELETE', `/v1/disputes/${disputeId}/evidence`, j.A.token, {});
        assert.equal(removed.status, 404);
        const unsigned = await fetch(`${j.stack.apiUrl}/v1/disputes/${disputeId}/evidence/${crypto.randomUUID()}/file`);
        assert.equal(unsigned.status, 403);
        assert.equal(evidenceCount(), '0');

        const created = await j.post(`/v1/disputes/${disputeId}/evidence`, j.A.token, {
            file_type: 'image/png',
            file_size_bytes: png.length,
            content_base64: png.toString('base64')
        });
        assert.equal(created.status, 201, JSON.stringify(created.body));
        assert.equal(created.body.expires_in, 120);
        const evidenceId = created.body.id;
        const fileUrl = created.body.url;

        const stranger = await j.post(`/v1/disputes/${disputeId}/evidence`, j.C.token, {
            file_type: 'image/png',
            file_size_bytes: png.length,
            content_base64: png.toString('base64')
        });
        assert.equal(stranger.status, 403);
        for (let extra = 0; extra < 3; extra += 1) {
            const again = await j.post(`/v1/disputes/${disputeId}/evidence`, j.A.token, validBody);
            assert.equal(again.status, 201, JSON.stringify(again.body));
        }
        const limited = await j.post(`/v1/disputes/${disputeId}/evidence`, j.A.token, validBody);
        assert.equal(limited.status, 409);
        assert.equal(limited.body.code, 'DISPUTE_EVIDENCE_LIMIT');
        assert.equal(evidenceCount(), '4');

        const read = await fetch(j.stack.apiUrl + fileUrl);
        assert.equal(read.status, 200);
        assert.equal(read.headers.get('content-type'), 'image/png');
        const forged = fileUrl.replace(disputeId, crypto.randomUUID());
        assert.equal((await fetch(j.stack.apiUrl + forged)).status, 403);
        const expiredAt = Math.floor(Date.now() / 1000) - 5;
        const expiredSig = crypto.createHmac('sha256', SIGNING_KEY).update(`${disputeId}.${evidenceId}.${expiredAt}`).digest('base64url');
        assert.equal((await fetch(`${j.stack.apiUrl}/v1/disputes/${disputeId}/evidence/${evidenceId}/file?exp=${expiredAt}&sig=${encodeURIComponent(expiredSig)}`)).status, 403);

        const hidden = await j.C.client.from('dispute_evidence').select('id,file_path').eq('dispute_id', disputeId);
        assert.equal((hidden.data || []).length, 0);
        await j.C.client.from('dispute_evidence').update({ file_type: 'text/plain' }).eq('id', evidenceId);
        assert.equal(j.stack.db.value(`SELECT file_type FROM public.dispute_evidence WHERE id = '${evidenceId}'`), 'image/png');

        const ownName = `${disputeId}/${j.A.user.id}/${crypto.randomUUID()}.jpg`;
        const ownInsert = asUser(j.stack, j.A.user.id, `INSERT INTO storage.objects (bucket_id, name) VALUES ('dispute-evidence', '${ownName}')`);
        assert.equal(ownInsert.status, 0, ownInsert.stderr || ownInsert.stdout);
        assert.equal(asUserValue(j.stack, j.B.user.id, `SELECT count(*) FROM storage.objects WHERE bucket_id = 'dispute-evidence' AND name = '${ownName}'`), '1');
        assert.equal(asUserValue(j.stack, j.C.user.id, `SELECT count(*) FROM storage.objects WHERE bucket_id = 'dispute-evidence' AND name = '${ownName}'`), '0');
        assert.notEqual(asUser(j.stack, j.C.user.id, `INSERT INTO storage.objects (bucket_id, name) VALUES ('dispute-evidence', '${disputeId}/${j.C.user.id}/${crypto.randomUUID()}.jpg')`).status, 0);
        assert.notEqual(asUser(j.stack, j.A.user.id, `INSERT INTO storage.objects (bucket_id, name) VALUES ('dispute-evidence', '${crypto.randomUUID()}/${j.A.user.id}/${crypto.randomUUID()}.jpg')`).status, 0);
        const changed = asUser(j.stack, j.C.user.id, `UPDATE storage.objects SET name = 'intrusion' WHERE bucket_id = 'dispute-evidence'`);
        assert.notEqual(changed.status, 0);
        assert.equal(j.stack.db.value(`SELECT count(*) FROM storage.objects WHERE bucket_id = 'dispute-evidence' AND name = 'intrusion'`), '0');
        assert.notEqual(asUser(j.stack, j.C.user.id, `INSERT INTO public.dispute_evidence (dispute_id, uploaded_by, file_path, file_type, file_size_bytes) VALUES ('${disputeId}', '${j.C.user.id}', '${disputeId}/${j.C.user.id}/${crypto.randomUUID()}.jpg', 'image/jpeg', 12)`).status, 0);
        assert.notEqual(asUser(j.stack, j.A.user.id, `SELECT public.lyann_record_dispute_evidence('${j.A.user.id}'::uuid, '${disputeId}'::uuid, '${ownName}', 'image/jpeg', 12, 'aa')`).status, 0);
    } finally {
        await j.stop();
    }
});
