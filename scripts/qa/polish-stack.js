#!/usr/bin/env node
'use strict';

/*
 * Banc de recette « finition » : pile QA LOCALE (scripts/qa/lib/journey.js) + données SYNTHÉTIQUES réalistes + serveur d'application.
 *
 *   node scripts/qa/polish-stack.js [--port 4610] [--lan mon-mac.local]
 *
 *   --lan : second point d'entrée http://<nom>.local:<port+1> sur l'adresse Wi-Fi du poste (données, API, images) pour un iPhone de
 *   recette sur le même réseau. Les données restent synthétiques ; l'arrêt du banc ferme ce point d'entrée.
 *
 *   http://127.0.0.1:<port>/discover.html        Web (HTML construit par shared-html-build, comme le déploiement)
 *   http://127.0.0.1:<port>/native/discover.html  Bundle mobile simulé (garde d'authentification, Capacitor iOS factice, zones sûres iPhone)
 *
 * Le navigateur reçoit l'URL de la pile locale (127.0.0.1) : aucune requête ne peut viser un projet Supabase hébergé.
 * L'API (vrai api/server.js) tourne avec un environnement en liste blanche : ni SendGrid, ni Twilio, ni push, ni Stripe Live (doublure Stripe).
 * Les identifiants des comptes synthétiques sont écrits dans <tmp>/lyann-polish-stack.json (jamais dans le dépôt). Ctrl-C efface tout.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const zlib = require('zlib');
const { setupJourney } = require('./lib/journey');
const build = require('../../shared-html-build');

const ROOT = path.join(__dirname, '..', '..');
const LOCK = 'bmbmdnytctdxktwjmmqn';
const INFO_FILE = path.join(os.tmpdir(), 'lyann-polish-stack.json');
const SAFE_AREA = { top: 59, bottom: 34, left: 0, right: 0 };
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.gif': 'image/gif', '.mp4': 'video/mp4', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.pbf': 'application/x-protobuf' };

const LYANNEURS = [
    ['Mélissa', 'Rosier', 'guadeloupe', 'Le Gosier', 'maison-melissa-r.jpg', 'Ménage et repassage à domicile', 'menage_domicile_regulier', 'Disponible en semaine, je m’occupe de votre intérieur avec soin depuis huit ans.'],
    ['Kévin', 'Tharsis', 'guadeloupe', 'Les Abymes', 'maison-kevin-t.jpg', 'Dépannage électrique', 'electricite_panne', 'Électricien, interventions rapides sur Grande-Terre.'],
    ['Nathalie', 'Placide', 'martinique', 'Fort-de-France', 'maison-nathalie-p.jpg', 'Cours de maths collège et lycée', null, 'Professeure, j’accompagne vos enfants du collège au bac.'],
    ['Jean-Marc', 'Lubin', 'guadeloupe', 'Baie-Mahault', 'maison-jean-marc-l.jpg', 'Réparation de fuites', 'plomberie_fuite', 'Plombier depuis 15 ans, devis gratuit.'],
    ['Sophie', 'Marcelin', 'martinique', 'Le Lamentin', 'maison-sophie-m.jpg', 'Garde d’enfants', null, 'Maman de deux enfants, disponible le soir et le week-end.'],
    ['Mickaël', 'Augustin', 'guadeloupe', 'Sainte-Anne', 'maison-mickael-a.jpg', 'Taille de haies', 'jardinage_entretien_taille_haies', 'Jardinier paysagiste, entretien régulier ou ponctuel.'],
    ['Élodie', 'Vingadassalom', 'guadeloupe', 'Petit-Bourg', 'maison-elodie-v.jpg', 'Traiteur créole', 'traiteur_evenement_buffet_cocktail', 'Cuisine créole pour vos repas de famille et événements.'],
    ['David', 'Céleste', 'martinique', 'Le Robert', 'maison-david-c.jpg', 'DJ et sonorisation', 'dj_sonorisation_dj_soiree', 'Animation de soirées, mariages et anniversaires.'],
    ['Caroline', 'Jeanne', 'guadeloupe', 'Pointe-à-Pitre', 'maison-caroline-j.jpg', 'Aide administrative', null, 'Je vous aide pour vos démarches en ligne et vos courriers.'],
    ['Anaïs', 'Bélizaire', 'guadeloupe', 'Le Moule', 'maison-anais-b.jpg', 'Coiffure à domicile', null, 'Coiffeuse, tresses et soins à domicile.']
];

const ANNONCES = [
    ['Taille de haie et évacuation des déchets verts', 'Haie de 25 mètres à tailler, accès facile par le portail. Évacuation des déchets verts à prévoir avant la fin du mois.', 'Jardinage', 'Le Gosier', 'FIXED', 180, null, 'FLEXIBLE', 'jardinage_entretien_taille_haies'],
    ['Fuite sous l’évier de la cuisine', 'Le siphon goutte depuis hier, besoin d’un plombier dans la semaine.', 'Plomberie', 'Les Abymes', 'QUOTE', null, null, 'ASAP', 'plomberie_fuite'],
    ['Rénovation complète d’une salle de bain avec remplacement du carrelage, de la plomberie et de l’éclairage', 'Appartement de 62 m² au deuxième étage. Salle de bain de 6 m² à refaire entièrement : dépose de l’ancien carrelage, reprise des arrivées d’eau, douche à l’italienne, meuble vasque et éclairage encastré. Devis détaillé souhaité avec options et délai de réalisation.', 'Rénovation', 'Fort-de-France', 'RANGE', 800, 1200, 'FLEXIBLE', null],
    ['Traiteur pour un repas de famille', 'Repas pour douze personnes, plats créoles traditionnels.', 'Cuisine', 'Sainte-Anne', 'FIXED', 300, null, 'TO_AGREE', 'traiteur_evenement_buffet_cocktail'],
    ['DJ pour un anniversaire', 'Soirée de 40 personnes, sonorisation fournie souhaitée.', 'Animation', 'Le Lamentin', 'QUOTE', null, null, 'TO_AGREE', 'dj_sonorisation_dj_soiree'],
    ['Remplacement de trois prises murales', 'Prises du salon à remplacer, matériel fourni.', 'Électricité', 'Baie-Mahault', 'FIXED', 120, null, 'FLEXIBLE', 'electricite_panne'],
    ['Ménage hebdomadaire pour un T3', 'Deux heures par semaine, produits fournis.', 'Ménage', 'Le Gosier', 'FIXED', 35, null, 'FLEXIBLE', 'menage_domicile_regulier'],
    ['Cours de soutien en mathématiques', 'Élève de troisième, deux séances par semaine pour préparer le brevet.', 'Cours', 'Schœlcher', 'RANGE', 20, 30, 'FLEXIBLE', null]
];

// Migrations postérieures au schéma figé de la pile (tests/fixtures/new-production), appliquées à la base JETABLE uniquement.
const LOCAL_MIGRATIONS = ['111_stripe_funds_mark', '112_cgu_acceptance', '112_stripe_test_beta_users', '113_matching_request_after_approval', '114_public_profiles_include_house', '115_house_profiles_public_services_and_requests', '116_message_receive_rls_and_territories', '119_android_fcm_tokens', '120_compliance_declarations', '121_fee_documents', '122_dac7_preparation', '123_cancellation_simulation', '124_auto_release_simulation', '125_tax_regime_franchise'];
// 114, 115 et 120 appellent public.lyann_is_recipe_account, qu'aucun fichier versionné ne définit : équivalent local selon le critère
// documenté du périmètre QA (scripts/sql/production-qa-perimeter-report.sql).
const RECIPE_ACCOUNT_STANDIN = `CREATE OR REPLACE FUNCTION public.lyann_is_recipe_account(p_user uuid) RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
    SELECT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = p_user AND u.raw_user_meta_data ->> 'account_origin' = 'lyann_qa')
$$;
GRANT EXECUTE ON FUNCTION public.lyann_is_recipe_account(uuid) TO anon, authenticated, service_role;
-- 120 appelle aussi lyann_beta_recipe_visible_to_caller (non versionnée) ; sans compte bêta-recette dans la base jetable, elle vaut toujours vrai.
CREATE OR REPLACE FUNCTION public.lyann_beta_recipe_visible_to_caller(owner uuid) RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT true $$;
GRANT EXECUTE ON FUNCTION public.lyann_beta_recipe_visible_to_caller(uuid) TO anon, authenticated, service_role;
-- api/public-explorer-requests.js appelle lyann_recipe_account_ids (non versionnée) : sans elle, la liste publique des annonces répond 503.
CREATE OR REPLACE FUNCTION public.lyann_recipe_account_ids() RETURNS TABLE (id uuid) LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
    SELECT u.id FROM auth.users u WHERE u.raw_user_meta_data ->> 'account_origin' = 'lyann_qa'
$$;
REVOKE ALL ON FUNCTION public.lyann_recipe_account_ids() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.lyann_recipe_account_ids() TO service_role;`;

// Après 116, publier une annonce échoue (« permission denied for function lyann_territory_write_retired ») tant que ses deux
// déclencheurs ne s'exécutent pas pour l'auteur ; la correction n'est pas versionnée. Équivalent local, sans changer la règle.
const TERRITORY_GUARD_STANDIN = `ALTER FUNCTION public.lyann_refuse_retired_profile_territory() SECURITY DEFINER SET search_path = public, pg_temp;
ALTER FUNCTION public.lyann_refuse_retired_request_location() SECURITY DEFINER SET search_path = public, pg_temp;`;

function applyLocalMigrations(stack) {
    const standin = path.join(stack.dir, 'recipe-standin.sql');
    const territory = path.join(stack.dir, 'territory-standin.sql');
    fs.writeFileSync(standin, RECIPE_ACCOUNT_STANDIN);
    fs.writeFileSync(territory, TERRITORY_GUARD_STANDIN);
    const applied = [];
    for (const name of [null, ...LOCAL_MIGRATIONS, 'territory']) {
        const file = name === 'territory' ? territory : name ? path.join(ROOT, `${name}.sql`) : standin;
        const r = stack.db.applyFile(file);
        if (r.status !== 0) throw new Error(`migration locale ${name || 'lyann_is_recipe_account'} : ${String(r.stderr || '').split('\n').filter((l) => !/NOTICE/.test(l)).join('\n').slice(-600)}`);
        if (name) applied.push(name);
    }
    stack.reloadSchema();
    return applied;
}

function sqlText(value) { return value === null || value === undefined ? 'NULL' : `'${String(value).replace(/'/g, "''")}'`; }

async function seed(j, origin) {
    const { stack, A, B, C, post } = j;
    const db = stack.db;
    const asService = (sql) => db.query(`SELECT set_config('request.jwt.claims', '{"role":"service_role"}', false);\n${sql}`);
    // Le déclencheur de modération met photo et présentation en attente : on les valide comme le ferait la modération.
    const approveProfile = (id) => asService(`UPDATE public.profiles SET avatar_moderation_status='approved', bio_moderation_status='approved' WHERE id='${id}'`);
    const allow = (email) => db.query(`INSERT INTO public.lyann_qa_signup_allowlist(email,label,expires_at) VALUES (${sqlText(email)},'qa-local', now() + interval '2 days') ON CONFLICT DO NOTHING`);

    const owner = stack.createUser({ email: stack.ownerEmail, password: null, provider: 'google' });
    const grant = path.join(stack.dir, 'grant.sql');
    fs.writeFileSync(grant, `SET lyann.allow_owner_grant='on';\nSET lyann.owner_email='${stack.ownerEmail}';\nSET lyann.owner_user_id='${owner.id}';\n${fs.readFileSync(path.join(ROOT, 'scripts', 'sql', 'production-grant-owner.sql'), 'utf8')}`);
    if (stack.db.applyFile(grant).status !== 0) throw new Error('attribution OWNER locale');
    const admin = stack.sessionFor(owner.id).access_token;

    const people = [
        [A.user.id, 'Anaïs', 'Rivière', 'guadeloupe', 'Le Gosier', 'maison-anais-b.jpg', false, 'Maman de deux enfants, je cherche régulièrement de l’aide pour la maison et le jardin.'],
        [B.user.id, 'Cédric', 'Bonnaire', 'guadeloupe', 'Baie-Mahault', 'maison-jean-marc-l.jpg', true, 'Artisan rénovation depuis 12 ans : salle de bain, carrelage, plomberie. Devis clair, chantier propre.'],
        [C.user.id, 'Karine', 'Thalmas', 'martinique', 'Le Lamentin', 'maison-carole-velorin.jpg', false, 'Nouvelle sur LYANN.']
    ];
    for (const [id, first, last, territory, city, avatar, pro, bio] of people) {
        asService(`UPDATE public.profiles SET first_name=${sqlText(first)}, last_name=${sqlText(last)}, territory=${sqlText(territory)}, city=${sqlText(city)}, avatar_url=${sqlText(`${origin}/${avatar}`)}, is_pro=${pro}, professional_status=${pro ? "'ACTIVE'" : 'NULL'}, bio=${sqlText(bio)}, is_verified=true WHERE id='${id}'`);
        approveProfile(id);
    }
    db.query(`INSERT INTO public.services(owner_id,title,slug,description,category,is_active,active,territory,taxonomy_node_code) VALUES ('${B.user.id}','Rénovation de salle de bain','renovation-sdb-cedric','Dépose, carrelage, plomberie et finitions.','Rénovation',true,true,'guadeloupe',NULL), ('${B.user.id}','Réparation de fuites','fuite-cedric','Intervention rapide sur fuites et siphons.','Plomberie',true,true,'guadeloupe','plomberie_fuite')`);

    const helpers = [];
    LYANNEURS.forEach(([first, last, territory, city, avatar, service, code, bio], i) => {
        const email = `qa.lyanneur.${i + 1}@example.test`;
        allow(email);
        const row = stack.createUser({ email, password: j.PASSWORD, userMetadata: { full_name: `${first} ${last}` } });
        asService(`UPDATE public.profiles SET first_name=${sqlText(first)}, last_name=${sqlText(last)}, territory=${sqlText(territory)}, city=${sqlText(city)}, avatar_url=${sqlText(`${origin}/${avatar}`)}, is_pro=true, professional_status='ACTIVE', bio=${sqlText(bio)}, is_verified=${i % 3 !== 2} WHERE id='${row.id}'`);
        approveProfile(row.id);
        db.query(`INSERT INTO public.services(owner_id,title,slug,description,category,is_active,active,territory,taxonomy_node_code) VALUES ('${row.id}',${sqlText(service)},${sqlText(`svc-${i + 1}`)},${sqlText(bio)},${sqlText(service)},true,true,${sqlText(territory)},${sqlText(code)})`);
        helpers.push(row);
    });

    await declareUiMembers({ A, B, C });

    const authors = [A, C];
    for (const [k, [title, description, category, location, priceMode, budget, budgetMax, dateMode, code]] of ANNONCES.entries()) {
        const author = authors[k % authors.length];
        const inserted = await author.client.from('requests').insert({
            requester_id: author.user.id, visibility: 'PUBLIC', title, description, category, location, urgency: k === 1 ? 'Urgent' : 'Normale', status: 'OPEN',
            price_mode: priceMode, budget, budget_max: budgetMax, date_mode: dateMode, taxonomy_node_code: code
        }).select('id').single();
        if (inserted.error) throw new Error(`annonce « ${title} » : ${inserted.error.message}`);
        const approved = await post(`/v1/admin/moderation-center/content/request/${inserted.data.id}`, admin, { decision: 'approve' });
        if (approved.status !== 200) throw new Error(`modération « ${title} » : ${approved.status}`);
    }

    // Échange complet A ↔ B : annonce, invitation, devis à deux jalons accepté (messagerie, dossier, paiement en attente).
    const deal = await j.deal('Rénovation de la salle de bain', [
        { title: 'Dépose et préparation', description: 'Dépose du carrelage et des sanitaires', amount: 300, percentage: 40 },
        { title: 'Pose et finitions', description: 'Carrelage, plomberie et éclairage', amount: 450, percentage: 60 }
    ]);
    j.connect(B.user.id, true);
    await seedLife(j, admin);
    return { owner, admin, helpers, deal };
}

// Un peu de vie : publications Bokantaj modérées et quelques messages datés sur plusieurs jours entre A et B.
async function seedLife(j, admin) {
    const { A, B, C, post } = j;
    const posts = [
        [A, 'bon_plan', 'Marché de Noël au Gosier samedi matin : producteurs locaux, jus de groseille pays et pâtés salés.', 'Le Gosier', 'guadeloupe'],
        [B, 'info', 'Coupure d’eau prévue mardi de 8 h à 12 h sur Baie-Mahault, secteur Jarry. Pensez à faire des réserves.', 'Baie-Mahault', 'guadeloupe'],
        [C, 'evenement', 'Chanté Nwel vendredi soir sur la place du Lamentin, tout le monde est bienvenu !', 'Le Lamentin', 'martinique'],
        [A, 'avis', 'Merci à Cédric pour la réparation de la fuite, rapide et soigné. Je recommande.', 'Le Gosier', 'guadeloupe']
    ];
    for (const [author, type, content, city, territory] of posts) {
        const inserted = await author.client.from('bokantaj_posts').insert({ author_id: author.user.id, type, content, city, territory }).select('id').single();
        if (inserted.error) throw new Error(`publication Bokantaj : ${inserted.error.message}`);
        const approved = await post(`/v1/admin/moderation-center/content/post/${inserted.data.id}`, admin, { decision: 'approve' });
        if (approved.status !== 200) throw new Error(`modération Bokantaj : ${approved.status}`);
    }
    const parts = await A.client.from('conversation_participants').select('conversation_id,user_id');
    if (parts.error) throw new Error(`conversations : ${parts.error.message}`);
    const mine = new Set(parts.data.filter((row) => row.user_id === A.user.id).map((row) => row.conversation_id));
    const conversation = parts.data.find((row) => row.user_id === B.user.id && mine.has(row.conversation_id))?.conversation_id;
    if (!conversation) throw new Error('conversation A ↔ B introuvable');
    const at = (daysAgo, hour) => {
        if (!daysAgo) return new Date(Date.now() - 45 * 60 * 1000).toISOString();
        const d = new Date(); d.setDate(d.getDate() - daysAgo); d.setHours(hour, 12, 0, 0); return d.toISOString();
    };
    const lines = [
        [9, 10, A, 'Bonjour Cédric, la salle de bain est disponible en semaine.'],
        [9, 11, B, 'Parfait, je passe voir jeudi en fin de matinée.'],
        [1, 18, B, 'Je vous envoie le devis ce soir, en deux étapes.'],
        [0, 9, A, 'Merci, bien reçu !']
    ];
    for (const [daysAgo, hour, author, content] of lines) {
        const sent = await author.client.from('messages').insert({ conversation_id: conversation, sender_id: author.user.id, content, created_at: at(daysAgo, hour) });
        if (sent.error) throw new Error(`message : ${sent.error.message}`);
    }
}

function injectedConfig(stack) {
    return `<script>window.LYANN_SUPABASE_URL=${JSON.stringify(stack.url)};window.LYANN_SUPABASE_ANON_KEY=${JSON.stringify(stack.anonKey)};window.LYANN_SUPABASE_LOCK=${JSON.stringify(LOCK)};window.LYANN_BACKEND_ORIGIN="";</script>`;
}

const NATIVE_SHIM = `<script>try{sessionStorage.setItem('lyann_boot_splash_seen','1')}catch(e){}window.__appUrlHandlers=[];window.Capacitor={isNativePlatform:function(){return true},getPlatform:function(){return 'ios'},Plugins:{App:{addListener:function(n,f){if(n==='appUrlOpen')window.__appUrlHandlers.push(f);return Promise.resolve({remove:function(){}})}}}};</script>`;

function withSafeArea(text) {
    return text.replace(/env\(\s*safe-area-inset-(top|bottom|left|right)\s*(?:,\s*[^()]*)?\)/g, (_m, side) => `${SAFE_AREA[side]}px`);
}

function renderHtml(file, stack, native) {
    let html = build.buildHtml(fs.readFileSync(file, 'utf8'));
    if (native) html = build.injectMobileAuthGate(html);
    const head = native ? `${NATIVE_SHIM}${injectedConfig(stack)}` : injectedConfig(stack);
    html = html.replace(/<head([^>]*)>/i, (open) => `${open}\n${head}`);
    return native ? withSafeArea(html) : html;
}

function forward(req, res, base, pathAndQuery) {
    const target = new URL(base);
    const upstream = http.request({ host: target.hostname, port: target.port, method: req.method, path: pathAndQuery, headers: { ...req.headers, host: target.host } }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
    upstream.on('error', () => { res.writeHead(502); res.end('{}'); });
    req.pipe(upstream);
}

function startAppServer(stack, port, hosts = ['127.0.0.1']) {
    const handle = (req, res) => {
        const url = new URL(req.url, 'http://x');
        if (url.pathname.startsWith('/v1/') || url.pathname.startsWith('/native/v1/')) return forward(req, res, stack.apiUrl, req.url.replace(/^\/native/, ''));
        // A phone on the LAN reaches the local Supabase through this single origin.
        if (/^\/(rest|auth)\/v1\//.test(url.pathname)) return forward(req, res, stack.url, req.url);
        const native = url.pathname === '/native' || url.pathname.startsWith('/native/');
        let rel = decodeURIComponent(native ? url.pathname.replace(/^\/native/, '') || '/' : url.pathname);
        if (rel === '/') rel = '/discover.html';
        let file = path.join(ROOT, rel);
        if (!file.startsWith(ROOT)) { res.writeHead(403); return res.end(); }
        if (!fs.existsSync(file) && fs.existsSync(`${file}.html`)) file = `${file}.html`;
        if (!fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); return res.end(); }
        const ext = path.extname(file).toLowerCase();
        const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' };
        const text = ['.html', '.css', '.js', '.json', '.svg'].includes(ext);
        if (!text) { res.writeHead(200, headers); return fs.createReadStream(file).pipe(res); }
        let body = ext === '.html' ? renderHtml(file, stack, native) : fs.readFileSync(file, 'utf8');
        if (native && ['.css', '.js'].includes(ext)) body = withSafeArea(body);
        // Comme Vercel : texte compressé, sinon les mesures de transfert seraient sans rapport avec le déploiement.
        if (/\bgzip\b/.test(String(req.headers['accept-encoding'] || ''))) {
            res.writeHead(200, { ...headers, 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' });
            return res.end(zlib.gzipSync(body, { level: 6 }));
        }
        res.writeHead(200, headers);
        res.end(body);
    };
    return Promise.all(hosts.map((host) => new Promise((resolve, reject) => {
        const server = http.createServer(handle);
        server.once('error', reject);
        server.listen(port, host, () => resolve(server));
    })));
}

function lanAddress() {
    const wifi = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal && /^(192\.168|10|172\.(1[6-9]|2\d|3[01]))\./.test(i.address));
    if (!wifi) throw new Error('aucune adresse de réseau local privée');
    return wifi.address;
}

async function main(argv) {
    const arg = (name, fallback) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : fallback; };
    const port = Number(arg('--port', '4610'));
    // --lan <nom.local> : second point d'entrée sur l'adresse Wi-Fi du poste (port + 1) pour un téléphone de recette.
    const lanName = arg('--lan', '');
    const lanPort = port + 1;
    const lanOrigin = lanName ? `http://${lanName}:${lanPort}` : null;
    const j = await setupJourney();
    let seeded;
    try {
        const migrations = applyLocalMigrations(j.stack);
        console.log(`Migrations appliquées à la base jetable : ${migrations.join(', ')}`);
        seeded = await seed(j, lanOrigin || `http://127.0.0.1:${port}`);
        // Bokantaj closes after the seed, as on a real base that already holds its history.
        const gate = j.stack.db.applyFile(path.join(ROOT, '126_bokantaj_feature_gate.sql'));
        if (gate.status !== 0) throw new Error(`migration locale 126 : ${String(gate.stderr || '').slice(-600)}`);
        j.stack.reloadSchema();
    } catch (error) {
        await j.stop();
        throw error;
    }
    const servers = await startAppServer(j.stack, port);
    if (lanOrigin) servers.push(...await startAppServer(j.stack, lanPort, ['127.0.0.1', lanAddress()]));
    const origin = `http://127.0.0.1:${port}`;
    const info = {
        origin, lanOrigin, stackUrl: j.stack.url, apiUrl: j.stack.apiUrl, anonKey: j.stack.anonKey, password: j.PASSWORD,
        accounts: { requester: j.emails.requester, provider: j.emails.provider, other: j.emails.other, helpers: seeded.helpers.map((h) => h.email) },
        ids: { requester: j.A.user.id, provider: j.B.user.id, other: j.C.user.id, deal: seeded.deal }
    };
    fs.writeFileSync(INFO_FILE, JSON.stringify(info, null, 2), { mode: 0o600 });
    console.log(`Banc de finition prêt : ${origin}/discover.html (Web) · ${origin}/native/discover.html (mobile simulé)`);
    if (lanOrigin) console.log(`Point d'entrée téléphone (réseau local) : ${lanOrigin} (données, API et images du banc)`);
    console.log(`Comptes synthétiques et clés locales : ${INFO_FILE}`);
    const stop = async () => { servers.forEach((s) => s.close()); try { await j.stop(); } finally { fs.rmSync(INFO_FILE, { force: true }); process.exit(0); } };
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
}

// Réservé aux membres synthétiques du banc local jetable.
async function prepareUiMembers(j) {
    applyLocalMigrations(j.stack);
    // La table de la bêta est créée par la migration locale 112 après le démarrage de l'API.
    if (j.testBetaPair) {
        j.stack.db.query(`INSERT INTO public.lyann_stripe_test_beta(user_id) VALUES ('${j.A.user.id}'), ('${j.B.user.id}') ON CONFLICT DO NOTHING`);
    }
    await declareUiMembers(j);
}
async function declareUiMembers(j) {
    for (const member of [j.A, j.B, j.C]) {
        for (const [fn, args] of [['lyann_declare_adult', {}], ['lyann_accept_current_cgu', {}], ['lyann_declare_legal_status', { p_status: 'individual' }]]) {
            let result;
            for (let attempt = 0; attempt < 25; attempt++) {
                result = await member.client.rpc(fn, args);
                if (result.error?.code !== 'PGRST202') break;
                await new Promise(resolve => setTimeout(resolve, 100));
            }
            if (result.error) throw new Error(fn + ' : ' + result.error.message);
        }
    }
}
module.exports = { prepareUiMembers };
if (require.main === module) main(process.argv.slice(2)).catch((e) => { console.error('ERREUR : ' + (e.stack || e.message)); process.exit(2); });
