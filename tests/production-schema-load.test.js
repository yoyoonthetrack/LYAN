const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const builder = require('../scripts/build-production-schema-load');

const script = path.join(__dirname, '..', 'scripts', 'build-production-schema-load.js');
const sqlDir = path.join(__dirname, '..', 'scripts', 'sql');

function sampleExport({ withSchemaPublic = true, adp = 12, restrict = 2 } = {}) {
    const lines = ['-- dump'];
    if (restrict >= 1) lines.push('\\restrict abc');
    lines.push('CREATE SCHEMA private;');
    if (withSchemaPublic) lines.push('CREATE SCHEMA public;');
    lines.push('CREATE TABLE public.t (id int);');
    for (let i = 0; i < adp; i += 1) lines.push('ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin IN SCHEMA public GRANT ALL ON TABLES TO anon; -- ' + i);
    lines.push('ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO anon;');
    if (restrict >= 2) lines.push('\\unrestrict abc');
    return lines.join('\n') + '\n';
}

test('la transformation retire exactement ce qu\'un projet neuf refuse', () => {
    const out = builder.transformExport(sampleExport());
    assert.doesNotMatch(out, /CREATE SCHEMA public;/);
    assert.doesNotMatch(out, /FOR ROLE supabase_admin/);
    assert.doesNotMatch(out, /^\\/m);
    assert.match(out, /CREATE SCHEMA private;/);
    assert.match(out, /FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO anon;/);
});

test('un export qui ne ressemble pas à l\'attendu est refusé', () => {
    assert.throws(() => builder.transformExport(sampleExport({ withSchemaPublic: false })), /CREATE SCHEMA public/);
    assert.throws(() => builder.transformExport(sampleExport({ adp: 11 })), /supabase_admin/);
    assert.throws(() => builder.transformExport(sampleExport({ restrict: 1 })), /restrict/);
});

test('le fichier de chargement garde l\'ordre : prélude, schéma, compléments, Realtime, correctif 107, référence', () => {
    const sql = builder.assemble({ prelude: 'P', schema: 'S', complements: 'C', realtime: 'R', patch107: 'F', reference: 'D' });
    const order = ['P', 'S', 'C', 'R', 'F', 'D'].map((x) => sql.indexOf('\n' + x + '\n'));
    assert.deepEqual([...order].sort((a, b) => a - b), order);
    assert.match(sql, /^-- Chargement[^\n]*\nBEGIN;/);
    assert.match(sql, /COMMIT;\n$/);
    assert.match(sql, /SET search_path TO public, extensions;/);
});

test('le prélude refuse une cible non vide et ne retire pas PUBLIC globalement', () => {
    const prelude = fs.readFileSync(path.join(sqlDir, 'production-schema-prelude.sql'), 'utf8');
    for (const phrase of ['current_user <> \'postgres\'', 'auth.users', 'storage.objects', 'pg_policies']) {
        assert.ok(prelude.includes(phrase), phrase);
    }
    for (const kind of ['TABLES', 'FUNCTIONS', 'SEQUENCES']) {
        assert.match(prelude, new RegExp('IN SCHEMA public REVOKE ALL ON ' + kind + ' FROM anon, authenticated, service_role;'));
    }
    assert.doesNotMatch(prelude, /^ALTER DEFAULT PRIVILEGES FOR ROLE postgres REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;/m);
});

test('les politiques Realtime sont qualifiées par schéma', () => {
    const sql = fs.readFileSync(path.join(sqlDir, 'production-realtime-policies.sql'), 'utf8');
    assert.equal((sql.match(/CREATE POLICY lyann_chat_fanout_(insert|select) ON realtime\.messages/g) || []).length, 2);
    assert.doesNotMatch(sql, /[^.]is_current_user_conversation_participant\(/);
    assert.doesNotMatch(sql, /\(lyann_chat_fanout_conversation_id\(\)/);
});

test('le générateur de référence exclut les comptes, les rôles QA et le texte QA', () => {
    const sql = fs.readFileSync(path.join(sqlDir, 'production-reference-data-export.sql'), 'utf8');
    for (const table of ['profiles', 'admin_members', 'requests', 'payments', 'missions', 'conversations', 'messages', 'notifications']) {
        assert.doesNotMatch(sql, new RegExp("ref_insert\\('public\\." + table + "'"), table);
    }
    assert.match(sql, /NOT ILIKE 'qa%'/);
    assert.match(sql, /System Initialized/);
    assert.match(sql, /OVERRIDING SYSTEM VALUE/);
    // ai_bots_automation est désactivé au lancement, stripe_payments n'est pas touché, et la sortie est reproductible
    assert.match(sql, /WHEN key = 'ai_bots_automation' THEN false ELSE enabled END/);
    assert.doesNotMatch(sql.replace(/--[^\n]*/g, ''), /stripe_payments/);
    assert.doesNotMatch(sql.replace(/--[^\n]*/g, ''), /\bnow\(\)/);
    assert.doesNotMatch(sql.replace(/--[^\n]*/g, ''), /QA V3\.2/);
});

test('l\'empreinte et le contrôle sont en lecture seule', () => {
    for (const file of ['production-schema-fingerprint.sql', 'production-verify-new-production.sql', 'production-reference-data-export.sql']) {
        const sql = fs.readFileSync(path.join(sqlDir, file), 'utf8').replace(/--[^\n]*/g, '');
        assert.doesNotMatch(sql, /\b(DELETE\s+FROM|UPDATE\s+\w|DROP\s+(TABLE|SCHEMA|POLICY|FUNCTION\s+public)|TRUNCATE|ALTER\s+(TABLE|SCHEMA)|GRANT\s)/i, file);
    }
});

test('l\'assembleur refuse un dossier de sortie dans le dépôt et une empreinte erronée', () => {
    const repoOut = path.join(__dirname, '..', 'tmp-load-output');
    const refused = spawnSync(process.execPath, [script, '--export-dir', os.tmpdir(), '--out', repoOut], { encoding: 'utf8' });
    assert.equal(refused.status, 1);
    assert.match(refused.stderr, /dépôt/);
    assert.equal(fs.existsSync(repoOut), false);

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lyann-load-'));
    try {
        fs.writeFileSync(path.join(dir, 'staging-schema.sql'), sampleExport());
        fs.writeFileSync(path.join(dir, 'staging-schema.sql.sha256'), '0'.repeat(64) + '  staging-schema.sql\n');
        fs.writeFileSync(path.join(dir, 'staging-complements.sql'), '-- c\n');
        const result = spawnSync(process.execPath, [script, '--export-dir', dir, '--out', path.join(dir, 'out')], { encoding: 'utf8' });
        assert.equal(result.status, 1);
        assert.match(result.stderr, /empreinte différente/);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('le fichier produit porte une empreinte exacte', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lyann-load-'));
    try {
        fs.writeFileSync(path.join(dir, 'staging-schema.sql'), sampleExport());
        fs.writeFileSync(path.join(dir, 'staging-complements.sql'), '-- c\n');
        const result = builder.build({ exportDir: dir, outDir: path.join(dir, 'out') });
        const text = fs.readFileSync(result.file, 'utf8');
        assert.equal(result.sha256, crypto.createHash('sha256').update(text).digest('hex'));
        assert.match(fs.readFileSync(result.file + '.sha256', 'utf8'), new RegExp('^' + result.sha256));
        assert.match(text, /données de référence : non incluses/);
    } finally {
        fs.rmSync(dir, { recursive: true, force: true });
    }
});

test('la migration 107 ne change que le réglage search_path des 4 fonctions, et son retour arrière le retire', () => {
    const root = path.join(__dirname, '..');
    const up = fs.readFileSync(path.join(root, '107_secdef_search_path_pin_staging.sql'), 'utf8');
    const down = fs.readFileSync(path.join(root, '107_secdef_search_path_pin_rollback.sql'), 'utf8');
    const names = ['enforce_simplified_request_safety()', 'get_public_profile_pro_status(uuid)', 'protect_pro_document_authoritative_fields()', 'protect_pro_identity_authoritative_fields()'];
    for (const name of names) {
        assert.ok(up.includes('ALTER FUNCTION public.' + name + ' SET search_path = public, pg_temp;'), name);
        assert.ok(down.includes('ALTER FUNCTION public.' + name + ' RESET search_path;'), name);
    }
    const code = up.replace(/--[^\n]*/g, '').replace(/\$pre\$[\s\S]*?\$pre\$/, '').replace(/\$post\$[\s\S]*?\$post\$/, '');
    assert.equal((code.match(/ALTER FUNCTION/g) || []).length, 4);
    assert.doesNotMatch(code, /CREATE\s+(OR\s+REPLACE\s+)?FUNCTION|DROP\s|GRANT\s|REVOKE\s|OWNER\s+TO/i);
});

test('l\'assembleur retire le BEGIN et le COMMIT de 107 pour garder une seule transaction', () => {
    const root = path.join(__dirname, '..');
    const stripped = builder.stripOwnTransaction(fs.readFileSync(path.join(root, '107_secdef_search_path_pin_staging.sql'), 'utf8'));
    assert.doesNotMatch(stripped, /^\s*(BEGIN|COMMIT);\s*$/m);
    assert.match(stripped, /ALTER FUNCTION public\.get_public_profile_pro_status\(uuid\) SET search_path/);
    assert.throws(() => builder.stripOwnTransaction('SELECT 1;'), /BEGIN/);
    const full = builder.assemble({ prelude: 'P', schema: 'S', complements: 'C', realtime: 'R', patch107: stripped, reference: 'D' });
    assert.equal((full.match(/^BEGIN;$/gm) || []).length, 1);
    assert.equal((full.match(/^COMMIT;$/gm) || []).length, 1);
});

test('le contrôle de conformité exige 0 SECURITY DEFINER sans search_path, stripe_payments actif et ai_bots_automation inactif', () => {
    const sql = fs.readFileSync(path.join(sqlDir, 'production-verify-new-production.sql'), 'utf8');
    assert.match(sql, /'fonctions SECURITY DEFINER sans search_path fixe', '0'/);
    assert.match(sql, /key = 'stripe_payments'/);
    assert.match(sql, /'false',\s*\n\s*\(SELECT enabled::text FROM public\.feature_flags WHERE key = 'ai_bots_automation'\)/);
});

test('le test de comportement de 107 est annulé à la fin et réservé aux bases locales', () => {
    const sql = fs.readFileSync(path.join(sqlDir, 'tests', '107-search-path-behavior.sql'), 'utf8');
    assert.match(sql, /^BEGIN;$/m);
    assert.match(sql.trim(), /ROLLBACK;$/);
    assert.doesNotMatch(sql.replace(/--[^\n]*/g, ''), /\bCOMMIT\b/);
    assert.match(sql, /Ne jamais lancer ce fichier sur un projet Supabase hébergé/);
});
