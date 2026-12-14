const { rules } = require('../marketing/targeting');
const { validate, render } = require('../marketing/email');
const env = process.env;
const root = 'https://lyann.app/v1/marketing';
async function read(query) {
    const { data, error } = await query;
    if (error)
        throw Error('Database unavailable');
    return data;
}
async function resend(path, body, key) {
    if (!live()) throw Error('Simulation only');
    const r = await fetch('https://api.resend.com/emails' + path, {
        method: body ? 'POST' : 'GET', signal: AbortSignal.timeout(4000),
        headers: { Authorization: 'Bearer ' + env.MAIL_RESEND_KEY, 'Content-Type': 'application/json', ...(key ? { 'Idempotency-Key': key } : {}) },
        body: JSON.stringify(body)
    });
    if (!r.ok)
        throw Error('Provider unavailable');
    return r.json();
}
function live() {
    // Une copie de la configuration d'envoi ne doit pas armer une recette locale.
    if (env.VERCEL_ENV !== 'production' || env.LYANN_RUNTIME !== 'production') return false;
    const expected = 'https://bmbmdnytctdxktwjmmqn.supabase.co';
    if (env.SUPABASE_URL?.replace(/\/$/, '') !== expected ||
        (env.LYANN_SUPABASE_URL && env.LYANN_SUPABASE_URL.replace(/\/$/, '') !== expected)) return false;
    return env.MAIL_MODE === 'live' && !!env.MAIL_RESEND_KEY && !!env.MAIL_FROM && Number.isFinite(Date.parse(env.MAIL_START));
}
async function incomplete(id, runtime) {
    const { stripe, inspected } = runtime();
    if (!stripe || inspected?.mode !== 'live')
        return false;
    const account = await stripe.v2.core.accounts.retrieve(id, { include: ['configuration.recipient'] });
    const capability = account?.configuration?.recipient?.capabilities?.stripe_balance?.stripe_transfers;
    return capability?.status !== 'active' && capability?.status_details?.some(x => x.code === 'requirements_past_due') === true;
}
async function processJob(db, job, send = resend, runtime) {
    let patch = { state: 'skipped' };
    try {
        const check = () => read(db.from('mail_due').select('*').eq('campaign', job.campaign).eq('member', job.member).eq('simulation', job.simulation).maybeSingle());
        let recipient = await check();
        if (recipient?.audience === 'payout' && recipient.linked) {
            const id = recipient.linked;
            if (job.simulation || !live() || !await incomplete(id, runtime))
                recipient = null;
            else {
                recipient = await check();
                if (recipient?.linked !== id)
                    recipient = null;
            }
        }
        if (recipient) {
            const { email, first_name, token, content } = recipient;
            validate({ content, days: 0, audience: 'all' });
            const link = root + '/unsubscribe/' + token;
            const message = render(content, first_name, link);
            if (job.simulation)
                patch.state = 'simulated';
            else if (live()) {
                const result = await send('', { ...message, from: env.MAIL_FROM, to: [email], headers: {
                        'List-Unsubscribe': '<' + link + '>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click'
                    } }, job.id);
                if (!result.id)
                    throw Error();
                patch = { provider: result.id, state: 'accepted' };
            }
        }
    }
    catch {
        patch.state = 'error';
    }
    await read(db.from('mail_history').update(patch).eq('id', job.id));
}
module.exports = function register(app, db, admin, user, runtime) {
    const route = (method, path, fn) => app[method]('/v1/' + path, async (req, res) => {
        res.set('Cache-Control', 'no-store');
        try {
            await fn(req, res);
        }
        catch {
            res.status(503).json({ error: 'Opération indisponible' });
        }
    });
    const manage = (method, path, fn) => route(method, 'admin/marketing' + path, async (req, res) => {
        const a = await admin(req, 'users.manage');
        if (!a.authorized)
            return res.sendStatus(403);
        await fn(req, res, a);
    });
    manage('get', '', async (_, res) => {
        const campaigns = await read(db.from('mail_campaigns').select('*').order('days'));
        const history = await read(db.from('mail_history').select('campaign,state,created').order('created', { ascending: false }).limit(100));
        const segments = await read(db.from('mail_segments').select('*').order('name'));
        res.json({ campaigns, history, segments, live: live() });
    });
    manage('get', '/outcomes', async (_,res) => {
        res.json(await read(db.from('mail_outcomes').select('*')));
    });
    manage('post', '/segments', async (req,res) => {
        const {name,audience}=req.body;
        if (typeof name!=='string'||!name.trim()||name.length>70||!['all','payout'].includes(audience))
            return res.sendStatus(400);
        let filters;
        try { filters = rules({...req.body.rules,kind:'signup',at:null}); }
        catch { return res.sendStatus(400); }
        const segment = await read(db.from('mail_segments').insert({
            name:name.trim(),rules:filters,audience
        }).select('*').single());
        res.json(segment);
    });
    manage('post', '/estimate', async (req,res) => {
        if (!req.body?.rules) return res.sendStatus(400);
        let filters;
        try { filters = rules(req.body.rules); } catch { return res.sendStatus(400); }
        if (!['all','payout'].includes(req.body.audience)) return res.sendStatus(400);
        const { count,error } = await db.rpc('mail_members', {
            filters, audience_name:req.body.audience
        }, {count:'exact',head:true});
        if (error || count == null) return res.sendStatus(503);
        res.json({count});
    });
    manage('post', '', async (req, res) => {
        if (req.body.pause === true) {
            const paused = await read(db.from('mail_campaigns').update({active:false})
                .eq('id',req.body.id).eq('since',req.body.since).select('id').maybeSingle());
            return paused ? res.json(paused) : res.sendStatus(409);
        }
        // Un ciblage omis ne doit jamais se transformer en « tous territoires ».
        if (!req.body.rules || (!req.body.id && req.body.active === true)) return res.sendStatus(400);
        let row;
        try {
            row = validate(req.body);
            row.rules = rules(req.body.rules);
            if (row.rules.kind === 'completion' && req.body.active === true &&
                (live() || req.body.confirmExisting !== true)) return res.sendStatus(409);
            if (row.rules.kind === 'once' && req.body.active === true &&
                (live() || req.body.confirmExisting !== true || Date.parse(row.rules.at) <= Date.now()))
                return res.sendStatus(409);
        }
        catch {
            return res.sendStatus(400);
        }
        const { id, active, since } = req.body;
        if (req.body.live !== live())
            return res.sendStatus(409);
        row.simulation = !live();
        const table = db.from('mail_campaigns');
        const query = id ? table.update({ ...row, active: active === true }).eq('id', id).eq('since', since) : table.insert(row);
        const saved = await read(query.select('id').maybeSingle());
        if (!saved)
            return res.sendStatus(409);
        res.json(saved);
    });
    manage('post', '/test', async (req, res, a) => {
        if (req.body.live !== live())
            return res.sendStatus(409);
        let content;
        try { ({ content } = validate(req.body)); }
        catch { return res.sendStatus(400); }
        const message = render(content, 'Alex');
        if (!live() || env.MAIL_TEST !== 'enabled' || !a.email)
            return res.json({ simulation: true });
        await resend('', { ...message, subject: '[TEST] ' + message.subject, to: [a.email], from: env.MAIL_FROM });
        res.json({ simulation: false });
    });
    route('post', 'marketing/preference', async (req, res) => {
        const member = await user(req);
        if (!member)
            return res.sendStatus(401);
        const consent = req.body?.consent;
        if (typeof consent !== 'boolean' || !member.email_confirmed_at)
            return res.sendStatus(400);
        await read(db.from('mail_preferences').upsert({ member: member.id, consent, changed: new Date().toISOString() }));
        res.sendStatus(204);
    });
    const unsub = 'marketing/unsubscribe/:token';
    route('get', unsub, (_, res) => res.set('Referrer-Policy', 'no-referrer').send('<meta charset="utf-8"><form method="post"><button>Me désabonner des e-mails LYANN</button></form>'));
    route('post', unsub, async (req, res) => {
        await read(db.from('mail_preferences').update({ consent: false, changed: new Date().toISOString() }).eq('token', req.params.token));
        res.send('Demande de désabonnement prise en compte.');
    });
    route('post', 'internal/marketing/run', async (req, res) => {
        if (!env.MAIL_CRON_SECRET || req.headers.authorization !== 'Bearer ' + env.MAIL_CRON_SECRET)
            return res.sendStatus(403);
        const dry = !live();
        const jobs = await read(db.rpc('mail_claim', { dry, start_at: dry ? null : env.MAIL_START }));
        for (const job of jobs) {
            await processJob(db, job, resend, runtime);
            if (!dry)
                await new Promise(resolve => setTimeout(resolve, 600));
        }
        if (!dry) {
            const [pending] = await read(db.from('mail_history').select('id,provider').eq('state', 'accepted').order('checked', { nullsFirst: true }).limit(1));
            if (pending) {
                const { last_event } = await resend('/' + encodeURIComponent(pending.provider));
                const state = ['delivered', 'opened', 'clicked'].includes(last_event) ? 'delivered' :
                    ['failed', 'bounced', 'complained', 'suppressed'].includes(last_event) ? last_event : 'accepted';
                await read(db.from('mail_history').update({ state, checked: new Date().toISOString() }).eq('id', pending.id));
            }
        }
        res.json({ dry, count: jobs.length });
    });
};
module.exports.processJob = processJob;
