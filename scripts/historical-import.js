#!/usr/bin/env node
'use strict';

/*
 * Import historique de l'ancienne Production vers la nouvelle.
 * Préparé, non lancé. Aucune suppression, aucun paiement, aucune bascule.
 *
 * Refus par défaut. Les deux variables doivent valoir on, en même temps :
 *   LYANN_HISTORICAL_IMPORT=on
 *   LYANN_HISTORICAL_IMPORT_COMMIT=on
 *   node scripts/historical-import.js
 *
 * La cible est verrouillée par scripts/new-production-psql.sh (bmbmdnytctdxktwjmmqn).
 * La source est une sauvegarde de gzispjfoywklpqatjyop. Une seconde exécution avec
 * une sauvegarde plus récente, juste avant la bascule, reprend les écritures nouvelles :
 * les lignes déjà présentes sont laissées telles quelles.
 *
 * Conservé : UUID anciens, mot de passe ancien quand le même UUID existe déjà,
 * profils, annonces, conversations, messages.
 * Identité Google : rattachée à l'UUID ancien seulement si l'adresse de l'identité
 * est celle des deux comptes. Le compte nouveau en doublon reste en place, sous une
 * adresse réservée, sans être supprimé.
 * Les sept paiements de l'ancien compte Stripe Test restent
 * dans la sauvegarde de l'ancienne base. Ils ne sont pas importés, ni leurs missions,
 * devis ou jalons. Une conversation importée n'est jamais rattachée à une mission.
 * Ainsi ces missions Test ne deviennent pas des missions à payer ou à terminer.
 * Non copié : paiements, missions, devis, jalons, comptes Connect, jetons de session,
 * comptes de recette. Aucun appel Stripe Live.
 * Fichiers : copiés seulement s'ils sont absents. La clé service_role de l'ancienne
 * Production (JWT ou sb_secret_) doit être dans le Trousseau (service
 * lyann-old-production-service-role, compte service_role) ou dans
 * LYANN_OLD_SERVICE_ROLE_KEY. Elle n'est jamais affichée. Une lecture Storage
 * de l'ancien projet est exigée avant toute écriture.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const NEW_REF = 'bmbmdnytctdxktwjmmqn';
const OLD_REF = 'gzispjfoywklpqatjyop';
const STAGING_REF = 'tdktfbtqceldlaeqjtow';
const FILE_BUCKETS = new Set(['avatars', 'portfolio_images', 'bokantaj-media', 'chat-attachments']);
const DEFAULT_DUMP = path.join(os.homedir(), 'Developer/lyann-releases/backups/oldprod-gzispjfoywklpqatjyop-20261128T141805Z.dump');
const PG_RESTORE = process.env.PG_RESTORE || path.join(os.homedir(), 'hb/Cellar/postgresql@17/17.11_1/bin/pg_restore');
const PSQL = path.join(__dirname, 'new-production-psql.sh');
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function refuse(message) {
    const error = new Error(message);
    error.lyannRefuse = true;
    throw error;
}

function assertUuid(value) {
    if (!UUID.test(String(value || ''))) refuse('identifiant interne invalide');
    return String(value);
}

function dumpPath() {
    const chosen = process.env.LYANN_OLD_DUMP || DEFAULT_DUMP;
    const base = path.basename(chosen);
    if (!base.includes(OLD_REF) || base.includes(NEW_REF) || base.includes(STAGING_REF)) refuse('sauvegarde source refusée');
    if (!fs.existsSync(chosen)) refuse('sauvegarde source absente');
    return chosen;
}

function restoreTable(file, table) {
    const result = spawnSync(PG_RESTORE, ['-a', '-t', table, '-f', '-', file], { encoding: 'utf8', maxBuffer: 128 * 1024 * 1024 });
    if (result.status !== 0) refuse('lecture de la sauvegarde impossible');
    const lines = String(result.stdout || '').split('\n');
    const header = lines.find((line) => line.startsWith('COPY '));
    if (!header) refuse('table absente de la sauvegarde');
    const cols = header.replace(/^COPY [^(]+\(/, '').replace(/\) FROM stdin;$/, '').split(', ');
    const data = [];
    let inside = false;
    for (const line of lines) {
        if (line.startsWith('COPY ')) { inside = true; continue; }
        if (inside && line === '\\.') break;
        if (inside) data.push(line);
    }
    return { cols, data };
}

function rowsFrom(table) {
    const index = new Map(table.cols.map((name, i) => [name, i]));
    return table.data.filter(Boolean).map((line) => {
        const values = line.split('\t');
        const row = {};
        for (const [name, i] of index) row[name] = values[i] === '\\N' ? null : values[i];
        return row;
    });
}

function readKey(envName, service, account) {
    const fromEnv = String(process.env[envName] || '').trim();
    if (fromEnv) return fromEnv;
    try {
        return spawnSync('security', ['find-generic-password', '-s', service, '-a', account, '-w'], {
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore']
        }).stdout.trim();
    } catch (_) {
        return '';
    }
}

function jwtPayload(key) {
    try { return JSON.parse(Buffer.from(String(key).split('.')[1], 'base64url').toString('utf8')); }
    catch (_) { return null; }
}

function assertOldKey(key) {
    const payload = jwtPayload(key);
    if (payload) {
        if (payload.ref !== OLD_REF || payload.role !== 'service_role') refuse('clé Storage de l\'ancienne production refusée');
        return;
    }
    if (!/^sb_secret_/.test(key)) refuse('clé Storage de l\'ancienne production refusée');
}

async function assertOldStorage(key) {
    const res = await fetch('https://' + OLD_REF + '.supabase.co/storage/v1/bucket', {
        method: 'GET',
        headers: { apikey: key, authorization: 'Bearer ' + key }
    });
    if (!res.ok) refuse('clé Storage de l\'ancienne production refusée');
}

function assertNewKey(key) {
    const payload = jwtPayload(key);
    if (payload) {
        if (payload.ref !== NEW_REF || payload.role !== 'service_role') refuse('clé Storage de la nouvelle production refusée');
        return;
    }
    if (!/^sb_secret_/.test(key)) refuse('clé Storage de la nouvelle production refusée');
}

function psqlJson(sql) {
    const result = spawnSync(PSQL, ['-At', '-c', sql], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    if (result.status !== 0) refuse('lecture de la nouvelle base impossible');
    const text = String(result.stdout || '').trim();
    if (!text) return [];
    return JSON.parse(text);
}

function assertSqlSafe(sql) {
    if (/\b(delete|truncate|drop\s|insert\s+into\s+(public\.)?(payments|missions|quotes|milestones)|update\s+(public\.)?(payments|missions|quotes|milestones)|insert\s+into\s+storage\.objects)\b/i.test(sql)) {
        refuse('écriture interdite dans le script');
    }
}

function copyBlock(name, table) {
    const cols = table.cols.map((col) => '"' + col.replace(/"/g, '') + '"').join(', ');
    return 'CREATE TEMP TABLE ' + name + ' (' + table.cols.map((col) => '"' + col.replace(/"/g, '') + '" text').join(', ') + ');\n'
        + 'COPY ' + name + ' (' + cols + ') FROM STDIN;\n'
        + table.data.join('\n') + '\n\\.\n';
}

function valuesList(rows, fields) {
    if (!rows.length) return null;
    return rows.map((row) => '(' + fields.map((field) => "'" + assertUuid(row[field]) + "'::uuid").join(', ') + ')').join(', ');
}

function identityEmail(row) {
    if (row.email) return String(row.email).trim().toLowerCase();
    try { return String(JSON.parse(row.identity_data || '{}').email || '').trim().toLowerCase(); }
    catch (_) { return ''; }
}

function plan(source, live) {
    const oldUsers = rowsFrom(source.users);
    const oldIdentities = rowsFrom(source.identities);
    const liveUsers = new Map(live.users.map((row) => [row.id, row]));
    const liveByEmail = new Map(live.users.filter((row) => row.email).map((row) => [row.email, row]));
    const paymentParties = new Set(live.payments.flatMap((row) => [row.requester_id, row.provider_id].filter(Boolean)));
    const socialOf = (list, userId, provider) => list.filter((row) => row.user_id === userId && row.provider === provider);
    const duplicates = [];
    const moves = [];
    if (oldUsers.length < 1 || oldUsers.length > 200) refuse('volume de comptes inattendu');
    for (const oldUser of oldUsers) {
        const oldId = assertUuid(oldUser.id);
        const email = String(oldUser.email || '').trim().toLowerCase();
        if (!email) refuse('compte ancien sans adresse');
        const same = liveUsers.get(oldId);
        if (same) {
            if (same.origin === 'lyann_qa') refuse('un compte de recette est dans le périmètre');
            if (same.email !== email) refuse('même identifiant, adresses différentes');
            continue;
        }
        const other = liveByEmail.get(email);
        if (!other) continue;
        if (other.origin === 'lyann_qa') refuse('un compte de recette est dans le périmètre');
        if (paymentParties.has(other.id)) refuse('un compte en doublon a un paiement');
        for (const provider of ['google', 'apple']) {
            const liveSocial = socialOf(live.identities, other.id, provider);
            const oldSocial = socialOf(oldIdentities, oldId, provider);
            if (liveSocial.length > 1 || oldSocial.length > 1) refuse('identité ' + provider + ' non correspondante');
            if (liveSocial.length !== 1) continue;
            const identity = liveSocial[0];
            const seenEmail = identityEmail(identity);
            if (!identity.provider_id || seenEmail !== email || seenEmail !== other.email) refuse('identité ' + provider + ' non correspondante');
            if (oldSocial.length === 1 && (oldSocial[0].provider_id !== identity.provider_id || identityEmail(oldSocial[0]) !== email)) refuse('identité ' + provider + ' non correspondante');
            moves.push({ identity_id: assertUuid(identity.id), old_id: oldId, new_id: assertUuid(other.id), provider: provider });
        }
        duplicates.push({
            old_id: oldId,
            new_id: assertUuid(other.id),
            placeholder: 'reserve+' + other.id + '@migration.lyann.invalid'
        });
    }
    const instances = new Set(oldUsers.map((row) => row.instance_id).filter(Boolean));
    if (instances.size !== 1) refuse('instance Auth ancienne ambiguë');
    const oldInstance = [...instances][0];
    if (live.instanceId && live.instanceId !== oldInstance) refuse('les deux projets ne partagent pas la même instance Auth');
    return { duplicates, moves, accounts: oldUsers.length };
}

function buildSql(source, planned) {
    const duplicateValues = planned.duplicates.map((row) => '(' + [
        "'" + assertUuid(row.old_id) + "'::uuid",
        "'" + assertUuid(row.new_id) + "'::uuid",
        "'" + row.placeholder.replace(/'/g, '') + "'"
    ].join(', ') + ')').join(', ');
    const moveValues = valuesList(planned.moves, ['identity_id', 'old_id', 'new_id']);
    const oldHost = 'https://' + OLD_REF + '.supabase.co';
    const newHost = 'https://' + NEW_REF + '.supabase.co';
    const rewrite = (column) => `CASE WHEN ${column} LIKE '${oldHost}/storage/v1/object/%' THEN replace(${column}, '${oldHost}', '${newHost}') ELSE ${column} END`;
    return `
BEGIN;
SELECT set_config('lyann.historical_import_commit', 'on', true);
DO $$ BEGIN
    IF current_setting('lyann.historical_import_commit', true) IS DISTINCT FROM 'on' THEN
        RAISE EXCEPTION 'refus : import historique non armé';
    END IF;
END $$;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '180s';
CREATE TEMP TABLE pay_guard AS SELECT count(*)::bigint AS n FROM public.payments;
CREATE TEMP TABLE mission_guard AS SELECT count(*)::bigint AS n FROM public.missions;
CREATE TEMP TABLE quote_guard AS SELECT count(*)::bigint AS n FROM public.quotes;
CREATE TEMP TABLE milestone_guard AS SELECT count(*)::bigint AS n FROM public.milestones;
${copyBlock('src_users', source.users)}
${copyBlock('src_identities', source.identities)}
${copyBlock('src_profiles', source.profiles)}
${copyBlock('src_services', source.services)}
${copyBlock('src_conversations', source.conversations)}
${copyBlock('src_participants', source.participants)}
${copyBlock('src_messages', source.messages)}
CREATE TEMP TABLE src_duplicates (old_id uuid, new_id uuid, placeholder text);
${duplicateValues ? 'INSERT INTO src_duplicates (old_id, new_id, placeholder) VALUES ' + duplicateValues + ';' : ''}
CREATE TEMP TABLE src_moves (identity_id uuid, old_id uuid, new_id uuid);
${moveValues ? 'INSERT INTO src_moves (identity_id, old_id, new_id) VALUES ' + moveValues + ';' : ''}
DO $$ BEGIN
    IF EXISTS (
        SELECT 1 FROM auth.users u
        JOIN src_users s ON u.id = s.id::uuid OR lower(u.email) = lower(s.email)
        WHERE COALESCE(u.raw_user_meta_data->>'account_origin', '') = 'lyann_qa'
    ) THEN
        RAISE EXCEPTION 'refus : un compte de recette est dans le périmètre';
    END IF;
    IF EXISTS (
        SELECT 1 FROM src_duplicates d
        JOIN public.payments p ON p.requester_id = d.new_id OR p.provider_id = d.new_id
    ) THEN
        RAISE EXCEPTION 'refus : un compte en doublon a un paiement';
    END IF;
    IF EXISTS (SELECT 1 FROM src_profiles WHERE account_type NOT IN ('real', 'seed', 'system')) THEN
        RAISE EXCEPTION 'refus : type de profil inconnu';
    END IF;
    IF EXISTS (SELECT 1 FROM src_services WHERE btrim(coalesce(title, '')) = '') THEN
        RAISE EXCEPTION 'refus : annonce sans titre';
    END IF;
    IF EXISTS (SELECT 1 FROM src_users WHERE deleted_at IS NOT NULL AND deleted_at <> '') THEN
        RAISE EXCEPTION 'refus : un compte ancien est supprimé';
    END IF;
    IF EXISTS (
        SELECT 1 FROM src_messages s
        JOIN public.messages m ON m.sender_id = s.sender_id::uuid AND m.client_message_id = s.client_message_id
        WHERE s.client_message_id IS NOT NULL AND m.id <> s.id::uuid
    ) THEN
        RAISE EXCEPTION 'refus : un message existant porte déjà le même identifiant client';
    END IF;
END $$;
CREATE TEMP TABLE preexisting_profiles AS SELECT id FROM public.profiles;
ALTER TABLE public.profiles DISABLE TRIGGER trg_lyann_welcome_message;
ALTER TABLE public.profiles DISABLE TRIGGER trg_touch_profile_moderation_job;
ALTER TABLE public.profiles DISABLE TRIGGER tr_protect_profile_sensitive_columns;
ALTER TABLE public.profiles DISABLE TRIGGER trg_protect_sensitive_profile_columns_update;
ALTER TABLE public.profiles DISABLE TRIGGER trg_enforce_profile_public_text_moderation;
ALTER TABLE public.messages DISABLE TRIGGER trg_lyann_notify_on_message;
UPDATE auth.users u
   SET email = d.placeholder
  FROM src_duplicates d
  JOIN src_users s ON s.id::uuid = d.old_id
 WHERE u.id = d.new_id
   AND lower(u.email) = lower(s.email)
   AND COALESCE(u.raw_user_meta_data->>'account_origin', '') IS DISTINCT FROM 'lyann_qa';
UPDATE public.profiles p
   SET email = d.placeholder
  FROM src_duplicates d
 WHERE p.id = d.new_id;
UPDATE auth.identities i
   SET identity_data = jsonb_set(i.identity_data, '{email}', to_jsonb(d.placeholder), true)
  FROM src_duplicates d
 WHERE i.user_id = d.new_id
   AND i.provider = 'email';
INSERT INTO auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, invited_at,
    confirmation_token, confirmation_sent_at, recovery_token, recovery_sent_at,
    email_change_token_new, email_change, email_change_sent_at, last_sign_in_at,
    raw_app_meta_data, raw_user_meta_data, is_super_admin, created_at, updated_at,
    phone, phone_confirmed_at, phone_change, phone_change_token, phone_change_sent_at,
    email_change_token_current, email_change_confirm_status, banned_until,
    reauthentication_token, reauthentication_sent_at, is_sso_user, deleted_at, is_anonymous
)
SELECT
    s.instance_id::uuid, s.id::uuid, COALESCE(NULLIF(s.aud, ''), 'authenticated'),
    COALESCE(NULLIF(s.role, ''), 'authenticated'), s.email, NULLIF(s.encrypted_password, ''),
    NULLIF(s.email_confirmed_at, '')::timestamptz, NULLIF(s.invited_at, '')::timestamptz,
    '', NULL, '', NULL, '', '', NULL,
    NULLIF(s.last_sign_in_at, '')::timestamptz,
    COALESCE(NULLIF(s.raw_app_meta_data, ''), '{}')::jsonb,
    COALESCE(NULLIF(s.raw_user_meta_data, ''), '{}')::jsonb,
    COALESCE(NULLIF(s.is_super_admin, ''), 'f')::boolean,
    COALESCE(NULLIF(s.created_at, '')::timestamptz, now()),
    COALESCE(NULLIF(s.updated_at, '')::timestamptz, now()),
    NULLIF(s.phone, ''), NULLIF(s.phone_confirmed_at, '')::timestamptz, '', '', NULL, '',
    COALESCE(NULLIF(s.email_change_confirm_status, ''), '0')::integer,
    NULLIF(s.banned_until, '')::timestamptz, '', NULL,
    COALESCE(NULLIF(s.is_sso_user, ''), 'f')::boolean,
    NULLIF(s.deleted_at, '')::timestamptz,
    COALESCE(NULLIF(s.is_anonymous, ''), 'f')::boolean
FROM src_users s
WHERE NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = s.id::uuid);
UPDATE auth.users u
   SET encrypted_password = s.encrypted_password
  FROM src_users s
 WHERE u.id = s.id::uuid
   AND lower(u.email) = lower(s.email)
   AND u.encrypted_password IS DISTINCT FROM s.encrypted_password
   AND COALESCE(u.raw_user_meta_data->>'account_origin', '') IS DISTINCT FROM 'lyann_qa';
UPDATE auth.identities i
   SET user_id = m.old_id
  FROM src_moves m
  JOIN src_users oldu ON oldu.id::uuid = m.old_id
  JOIN auth.users newu ON newu.id = m.new_id
 WHERE i.id = m.identity_id
   AND i.user_id = m.new_id
   AND i.provider IN ('google', 'apple')
   AND lower(i.identity_data->>'email') = lower(oldu.email)
   AND COALESCE(i.provider_id, '') <> '';
INSERT INTO auth.identities (id, user_id, identity_data, provider, provider_id, last_sign_in_at, created_at, updated_at)
SELECT s.id::uuid, s.user_id::uuid, s.identity_data::jsonb, s.provider, s.provider_id,
       NULLIF(s.last_sign_in_at, '')::timestamptz,
       COALESCE(NULLIF(s.created_at, '')::timestamptz, now()),
       COALESCE(NULLIF(s.updated_at, '')::timestamptz, now())
FROM src_identities s
WHERE NOT EXISTS (
    SELECT 1 FROM auth.identities i
    WHERE i.id = s.id::uuid OR (i.provider = s.provider AND i.provider_id = s.provider_id)
);
UPDATE public.profiles p
   SET first_name = COALESCE(NULLIF(s.first_name, ''), ''),
       last_name = COALESCE(NULLIF(s.last_name, ''), ''),
       email = s.email,
       phone = NULLIF(s.phone, ''),
       territory = NULLIF(s.territory, ''),
       city = NULLIF(s.city, ''),
       bio = NULLIF(s.bio, ''),
       avatar_url = ${rewrite('NULLIF(s.avatar_url, \'\')')},
       avatar_pending = ${rewrite('NULLIF(s.avatar_pending, \'\')')},
       is_pro = COALESCE(NULLIF(s.is_pro, ''), 'f')::boolean,
       kyc_verified = COALESCE(NULLIF(s.kyc_verified, ''), 'f')::boolean,
       professional_status = NULLIF(s.professional_status, ''),
       created_at = COALESCE(NULLIF(s.created_at, '')::timestamptz, p.created_at),
       updated_at = COALESCE(NULLIF(s.updated_at, '')::timestamptz, now()),
       role = COALESCE(NULLIF(s.role, ''), 'USER'),
       account_type = s.account_type,
       is_verified = COALESCE(NULLIF(s.is_verified, ''), 'f')::boolean,
       is_agent = COALESCE(NULLIF(s.is_agent, ''), 'f')::boolean,
       intervention_radius_km = NULLIF(s.intervention_radius_km, '')::integer,
       intervention_zone = NULLIF(s.intervention_zone, '')::text[],
       notification_prefs = COALESCE(NULLIF(s.notification_prefs, '')::jsonb, '{"messages":true,"matching_requests":true,"bokantaj":true}'::jsonb),
       bio_pending = NULLIF(s.bio_pending, ''),
       bio_moderation_status = COALESCE(NULLIF(s.bio_moderation_status, ''), 'approved'),
       avatar_moderation_status = COALESCE(NULLIF(s.avatar_moderation_status, ''), 'approved'),
       stripe_account_id = NULL
  FROM src_profiles s
 WHERE p.id = s.id::uuid
   AND NOT EXISTS (SELECT 1 FROM preexisting_profiles e WHERE e.id = p.id);
INSERT INTO public.services (
    id, owner_id, title, slug, description, category, is_active, active, price_type, base_price, created_at, updated_at
)
SELECT s.id::uuid, s.owner_id::uuid, s.title, 'legacy-' || s.id, NULLIF(s.description, ''), NULLIF(s.category, ''),
       COALESCE(NULLIF(s.is_active, ''), 't')::boolean, COALESCE(NULLIF(s.is_active, ''), 't')::boolean,
       NULLIF(s.price_type, ''), NULLIF(s.base_price, '')::numeric,
       COALESCE(NULLIF(s.created_at, '')::timestamptz, now()), COALESCE(NULLIF(s.updated_at, '')::timestamptz, now())
FROM src_services s
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.conversations (id, mission_id, created_at, updated_at, context_mode)
SELECT s.id::uuid, NULL::uuid,
       COALESCE(NULLIF(s.created_at, '')::timestamptz, now()), COALESCE(NULLIF(s.updated_at, '')::timestamptz, now()),
       'request'
FROM src_conversations s
ON CONFLICT (id) DO NOTHING;
INSERT INTO public.conversation_participants (conversation_id, user_id, joined_at)
SELECT s.conversation_id::uuid, s.user_id::uuid, COALESCE(NULLIF(s.joined_at, '')::timestamptz, now())
FROM src_participants s
ON CONFLICT (conversation_id, user_id) DO NOTHING;
INSERT INTO public.messages (
    id, conversation_id, sender_id, content, attachment_url, attachment_type, attachment_name,
    attachment_size, attachment_mime, client_message_id, message_type, entity_type, entity_id,
    metadata, is_read, created_at
)
SELECT s.id::uuid, s.conversation_id::uuid, NULLIF(s.sender_id, '')::uuid,
       CASE
           WHEN s.message_type = 'quote_created' THEN COALESCE(NULLIF(s.content, ''), 'Devis envoyé')
           WHEN s.message_type = 'quote_accepted' THEN COALESCE(NULLIF(s.content, ''), 'Devis accepté')
           WHEN s.message_type = 'quote_declined' THEN COALESCE(NULLIF(s.content, ''), 'Devis refusé')
           WHEN s.message_type = 'payment_requested' THEN COALESCE(NULLIF(s.content, ''), 'Paiement demandé')
           WHEN s.message_type = 'payment_secured' THEN COALESCE(NULLIF(s.content, ''), 'Paiement encaissé')
           WHEN s.message_type = 'milestone_created' THEN COALESCE(NULLIF(s.content, ''), 'Étape créée')
           WHEN s.message_type = 'milestone_completed' THEN COALESCE(NULLIF(s.content, ''), 'Prestation déclarée terminée')
           WHEN s.message_type = 'funds_released' THEN COALESCE(NULLIF(s.content, ''), 'Fonds libérés')
           WHEN s.message_type = 'visit_accepted' THEN COALESCE(NULLIF(s.content, ''), 'Visite acceptée')
           ELSE NULLIF(s.content, '')
       END,
       ${rewrite('NULLIF(s.attachment_url, \'\')')}, NULLIF(s.attachment_type, ''), NULLIF(s.attachment_name, ''),
       NULLIF(s.attachment_size, '')::bigint, NULLIF(s.attachment_mime, ''), NULLIF(s.client_message_id, ''),
       CASE
           WHEN s.message_type IN (
               'system', 'visit_accepted', 'visit_declined', 'visit_rescheduled',
               'quote_created', 'quote_updated', 'quote_accepted', 'quote_declined',
               'payment_requested', 'payment_secured', 'payment_failed',
               'milestone_created', 'milestone_completed', 'milestone_approved', 'funds_released',
               'mission_started', 'mission_completed', 'mission_cancelled',
               'review_requested', 'review_submitted'
           ) THEN NULL
           ELSE NULLIF(s.message_type, '')
       END,
       CASE WHEN s.message_type IN (
               'system', 'visit_accepted', 'visit_declined', 'visit_rescheduled',
               'quote_created', 'quote_updated', 'quote_accepted', 'quote_declined',
               'payment_requested', 'payment_secured', 'payment_failed',
               'milestone_created', 'milestone_completed', 'milestone_approved', 'funds_released',
               'mission_started', 'mission_completed', 'mission_cancelled',
               'review_requested', 'review_submitted'
           ) THEN NULL ELSE NULLIF(s.entity_type, '') END,
       CASE WHEN s.message_type IN (
               'system', 'visit_accepted', 'visit_declined', 'visit_rescheduled',
               'quote_created', 'quote_updated', 'quote_accepted', 'quote_declined',
               'payment_requested', 'payment_secured', 'payment_failed',
               'milestone_created', 'milestone_completed', 'milestone_approved', 'funds_released',
               'mission_started', 'mission_completed', 'mission_cancelled',
               'review_requested', 'review_submitted'
           ) THEN NULL ELSE NULLIF(s.entity_id, '')::uuid END,
       CASE WHEN s.message_type IN (
               'system', 'visit_accepted', 'visit_declined', 'visit_rescheduled',
               'quote_created', 'quote_updated', 'quote_accepted', 'quote_declined',
               'payment_requested', 'payment_secured', 'payment_failed',
               'milestone_created', 'milestone_completed', 'milestone_approved', 'funds_released',
               'mission_started', 'mission_completed', 'mission_cancelled',
               'review_requested', 'review_submitted'
           ) THEN '{}'::jsonb ELSE COALESCE(NULLIF(s.metadata, '')::jsonb, '{}'::jsonb) END,
       COALESCE(NULLIF(s.is_read, ''), 'f')::boolean,
       COALESCE(NULLIF(s.created_at, '')::timestamptz, now())
FROM src_messages s
ON CONFLICT (id) DO NOTHING;
DO $$ BEGIN
    IF (SELECT count(*) FROM auth.users u JOIN src_users s ON s.id::uuid = u.id) <> (SELECT count(*) FROM src_users) THEN
        RAISE EXCEPTION 'refus : un compte ancien est absent';
    END IF;
    IF (SELECT count(*) FROM public.profiles p JOIN src_profiles s ON s.id::uuid = p.id) <> (SELECT count(*) FROM src_profiles) THEN
        RAISE EXCEPTION 'refus : un profil ancien est absent';
    END IF;
    IF (SELECT count(*) FROM public.services sv JOIN src_services s ON s.id::uuid = sv.id) <> (SELECT count(*) FROM src_services) THEN
        RAISE EXCEPTION 'refus : une annonce ancienne est absente';
    END IF;
    IF (SELECT count(*) FROM public.messages m JOIN src_messages s ON s.id::uuid = m.id) <> (SELECT count(*) FROM src_messages) THEN
        RAISE EXCEPTION 'refus : un message ancien est absent';
    END IF;
    IF (SELECT count(*) FROM public.payments) <> (SELECT n FROM pay_guard) THEN
        RAISE EXCEPTION 'refus : les paiements ont changé';
    END IF;
    IF (SELECT count(*) FROM public.missions) <> (SELECT n FROM mission_guard)
       OR (SELECT count(*) FROM public.quotes) <> (SELECT n FROM quote_guard)
       OR (SELECT count(*) FROM public.milestones) <> (SELECT n FROM milestone_guard) THEN
        RAISE EXCEPTION 'refus : une mission Test a été écrite';
    END IF;
    IF (SELECT count(*) FROM src_moves m JOIN auth.identities i ON i.id = m.identity_id AND i.user_id = m.old_id AND i.provider IN ('google', 'apple'))
       <> (SELECT count(*) FROM src_moves) THEN
        RAISE EXCEPTION 'refus : une identité Apple ou Google n''a pas été rattachée';
    END IF;
    IF EXISTS (
        SELECT 1
        FROM auth.users reserved
        JOIN auth.identities i ON i.user_id = reserved.id AND i.provider IN ('google', 'apple')
        JOIN auth.users owner ON owner.id <> reserved.id
         AND lower(owner.email) = lower(i.identity_data->>'email')
        WHERE reserved.email LIKE 'reserve+%@migration.lyann.invalid'
    ) THEN
        RAISE EXCEPTION 'refus : une identité Apple ou Google reste sur un compte réservé';
    END IF;
END $$;
ALTER TABLE public.profiles ENABLE TRIGGER trg_lyann_welcome_message;
ALTER TABLE public.profiles ENABLE TRIGGER trg_touch_profile_moderation_job;
ALTER TABLE public.profiles ENABLE TRIGGER tr_protect_profile_sensitive_columns;
ALTER TABLE public.profiles ENABLE TRIGGER trg_protect_sensitive_profile_columns_update;
ALTER TABLE public.profiles ENABLE TRIGGER trg_enforce_profile_public_text_moderation;
ALTER TABLE public.messages ENABLE TRIGGER trg_lyann_notify_on_message;
COMMIT;
`;
}

function mimeFor(object) {
    const byExt = {
        jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp',
        heic: 'image/heic', heif: 'image/heif', mp4: 'video/mp4', mov: 'video/quicktime',
        webm: 'video/webm', pdf: 'application/pdf', txt: 'text/plain', csv: 'text/csv'
    };
    const ext = String(object.name || '').split('.').pop().toLowerCase().replace(/[^a-z0-9]/g, '');
    try {
        const raw = String(object.metadata || '{}').replace(/\\([\\nrt])/g, (_, ch) => ({ '\\': '\\', n: '\n', r: '\r', t: '\t' }[ch]));
        const meta = JSON.parse(raw);
        const declared = String(meta.mimetype || '').trim().toLowerCase();
        if (/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(declared)) return declared.slice(0, 120);
    } catch (_) {}
    return byExt[ext] || 'application/octet-stream';
}

async function copyFiles(objects, oldKey, newKey) {
    const oldBase = 'https://' + OLD_REF + '.supabase.co';
    const newBase = 'https://' + NEW_REF + '.supabase.co';
    const oldHeaders = { apikey: oldKey, authorization: 'Bearer ' + oldKey };
    const newHeaders = { apikey: newKey, authorization: 'Bearer ' + newKey };
    let copied = 0;
    let present = 0;
    for (const object of objects) {
        if (!FILE_BUCKETS.has(object.bucket_id) || object.is_delete_marker === 't' || !object.name || object.name.includes('..')) continue;
        const encoded = object.name.split('/').map(encodeURIComponent).join('/');
        const target = newBase + '/storage/v1/object/authenticated/' + object.bucket_id + '/' + encoded;
        const head = await fetch(target, { method: 'HEAD', headers: newHeaders });
        if (head.ok) { present += 1; continue; }
        const download = await fetch(oldBase + '/storage/v1/object/authenticated/' + object.bucket_id + '/' + encoded, { headers: oldHeaders });
        if (!download.ok) refuse('comptes enregistrés, un fichier ancien est illisible : relancer pour reprendre les fichiers');
        const body = Buffer.from(await download.arrayBuffer());
        const mime = mimeFor(object);
        const upload = await fetch(newBase + '/storage/v1/object/' + object.bucket_id + '/' + encoded, {
            method: 'POST',
            headers: { ...newHeaders, 'content-type': mime, 'x-upsert': 'false' },
            body
        });
        if (upload.ok) { copied += 1; continue; }
        const raw = await upload.text();
        if ((upload.status === 400 || upload.status === 409) && /already exists|Duplicate/i.test(raw)) {
            present += 1;
            continue;
        }
        let code = String(upload.status);
        try {
            const parsed = JSON.parse(raw);
            code = String(parsed.code || parsed.error || parsed.statusCode || upload.status).slice(0, 40);
        } catch (_) {}
        refuse('comptes enregistrés, un fichier n\'a pas été écrit (' + code + ')');
    }
    return { copied, present };
}

function psqlRaw(args, sql) {
    const result = spawnSync(PSQL, args, { encoding: 'utf8', input: sql, maxBuffer: 8 * 1024 * 1024 });
    if (result.status !== 0) {
        const redacted = String(result.stderr || result.stdout || '')
            .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+/gi, '[adresse]')
            .replace(/sb_secret_[A-Za-z0-9_-]+/g, '[cle]')
            .split('\n')
            .filter((line) => /ERROR|ERREUR|refus|FATAL/i.test(line))
            .join('\n')
            .slice(0, 400);
        try {
            fs.writeFileSync(path.join(os.homedir(), 'Developer/lyann-releases/backups/historical-import-error.txt'), redacted, { mode: 0o600 });
        } catch (_) {}
        refuse('verrou des médias historique impossible');
    }
    return String(result.stdout || '');
}

function openHistoricalMedia() {
    const original = psqlRaw(['-At', '-c', "SELECT pg_get_functiondef('public.lyann_refuse_new_public_media()'::regprocedure)"], '');
    if (!/lyann_refuse_new_public_media/.test(original)) refuse('verrou des médias historique introuvable');
    psqlRaw(['-v', 'ON_ERROR_STOP=1'], `CREATE OR REPLACE FUNCTION public.lyann_refuse_new_public_media()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RETURN NEW;
END;
$$;`);
    return original;
}

function restoreHistoricalMedia(original) {
    const sql = original.trim().endsWith(';') ? original.trim() : original.trim() + ';';
    const result = spawnSync(PSQL, ['-v', 'ON_ERROR_STOP=1'], { encoding: 'utf8', input: sql, maxBuffer: 8 * 1024 * 1024 });
    if (result.status !== 0) refuse('le verrou des médias n\'a pas été rétabli');
    const check = psqlRaw(['-At', '-c', "SELECT pg_get_functiondef('public.lyann_refuse_new_public_media()'::regprocedure)"], '');
    if (!/Les nouveaux fichiers passent par un espace privé/.test(check)) refuse('le verrou des médias n\'a pas été rétabli');
}

function clearPendingReleases(objects) {
    const rows = objects.filter((object) => FILE_BUCKETS.has(object.bucket_id) && object.name && !object.name.includes('..'));
    if (!rows.length) return;
    const values = rows.map((object) => "('" + String(object.bucket_id).replace(/'/g, "''") + "','" + String(object.name).replace(/'/g, "''") + "')").join(',');
    psqlRaw(['-v', 'ON_ERROR_STOP=1'], `DELETE FROM public.public_media_releases AS r
USING (VALUES ${values}) AS v(bucket_id, object_name)
WHERE r.bucket_id = v.bucket_id AND r.object_name = v.object_name AND r.status = 'pending';`);
}

async function run() {
    const oldKey = readKey('LYANN_OLD_SERVICE_ROLE_KEY', 'lyann-old-production-service-role', 'service_role');
    const newKey = readKey('LYANN_NEW_PROD_SERVICE_ROLE_KEY', 'lyann-supabase-service-role-newprod', 'lyann');
    if (!oldKey) refuse('clé Storage de l\'ancienne production absente');
    if (!newKey) refuse('clé Storage de la nouvelle production absente');
    assertOldKey(oldKey);
    assertNewKey(newKey);
    await assertOldStorage(oldKey);

    const file = dumpPath();
    const source = {
        users: restoreTable(file, 'users'),
        identities: restoreTable(file, 'identities'),
        profiles: restoreTable(file, 'profiles'),
        services: restoreTable(file, 'services'),
        conversations: restoreTable(file, 'conversations'),
        participants: restoreTable(file, 'conversation_participants'),
        messages: restoreTable(file, 'messages'),
        objects: restoreTable(file, 'objects')
    };
    const live = {
        users: psqlJson("SELECT COALESCE(json_agg(json_build_object('id', id, 'email', lower(email), 'origin', COALESCE(raw_user_meta_data->>'account_origin', ''))), '[]'::json) FROM auth.users"),
        identities: psqlJson("SELECT COALESCE(json_agg(json_build_object('id', id, 'user_id', user_id, 'provider', provider, 'provider_id', provider_id, 'email', lower(identity_data->>'email'))), '[]'::json) FROM auth.identities"),
        payments: psqlJson("SELECT COALESCE(json_agg(json_build_object('requester_id', requester_id, 'provider_id', provider_id)), '[]'::json) FROM public.payments"),
        instanceId: psqlJson("SELECT COALESCE(json_agg(DISTINCT instance_id), '[]'::json) FROM auth.users")
    };
    const instanceIds = (Array.isArray(live.instanceId) ? live.instanceId : []).filter(Boolean).map(String);
    if (instanceIds.length > 1) refuse('instance Auth nouvelle ambiguë');
    const planned = plan(source, { ...live, instanceId: instanceIds[0] || '' });
    const filesOnly = process.env.LYANN_HISTORICAL_IMPORT_FILES_ONLY === 'on';
    const sql = buildSql(source, planned);
    assertSqlSafe(sql);
    const work = path.join(os.tmpdir(), 'lyann-historical-import-' + process.pid + '.sql');
    if (!filesOnly) fs.writeFileSync(work, sql, { mode: 0o600 });
    let mediaLock = '';
    try {
        if (!filesOnly) {
            const applied = spawnSync(PSQL, ['-f', work], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
            if (applied.status !== 0) {
                const redacted = String(applied.stderr || applied.stdout || '')
                    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+/gi, '[adresse]')
                    .replace(/\$2[aby]\$[0-9]{2}\$[./A-Za-z0-9]{53}/g, '[secret]')
                    .replace(/sb_secret_[A-Za-z0-9_-]+/g, '[cle]')
                    .split('\n')
                    .filter((line) => /ERROR|ERREUR|refus|FATAL/i.test(line))
                    .join('\n')
                    .slice(0, 800);
                fs.writeFileSync(path.join(os.homedir(), 'Developer/lyann-releases/backups/historical-import-error.txt'), redacted, { mode: 0o600 });
                refuse('import interrompu, rien n\'a été validé');
            }
        }
        const objects = rowsFrom(source.objects);
        mediaLock = openHistoricalMedia();
        const files = await copyFiles(objects, oldKey, newKey);
        clearPendingReleases(objects);
        console.log(JSON.stringify({
            comptes: planned.accounts,
            doublons_reserves: planned.duplicates.length,
            google_rattachees: planned.moves.filter((row) => row.provider === 'google').length,
            apple_rattachees: planned.moves.filter((row) => row.provider === 'apple').length,
            fichiers_copies: files.copied,
            fichiers_deja_presents: files.present
        }));
    } finally {
        if (mediaLock) restoreHistoricalMedia(mediaLock);
        fs.rmSync(work, { force: true });
    }
}

if (require.main === module) {
    const armed = process.env.LYANN_HISTORICAL_IMPORT === 'on' && process.env.LYANN_HISTORICAL_IMPORT_COMMIT === 'on';
    if (!armed) {
        console.error('refusé : import historique non armé');
        process.exit(2);
    }
    run().catch((error) => {
        const message = error && error.lyannRefuse ? error.message : 'import interrompu';
        const redacted = String(message).replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+/gi, '[adresse]').replace(/sb_secret_[A-Za-z0-9_-]+/g, '[cle]').slice(0, 240);
        try {
            fs.writeFileSync(path.join(os.homedir(), 'Developer/lyann-releases/backups/historical-import-error.txt'), redacted, { mode: 0o600 });
        } catch (_) {}
        console.error('refusé : ' + redacted);
        process.exit(2);
    });
}
