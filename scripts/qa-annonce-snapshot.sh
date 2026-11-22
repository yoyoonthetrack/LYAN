#!/bin/sh
# Relevé en LECTURE SEULE de l'état lié au scénario d'annonce [QA] (docs/REBUILD_PREVIEW_QA_ANNONCE_SCENARIO.md).
# Cible : nouvelle Production bmbmdnytctdxktwjmmqn uniquement (scripts/new-production-psql.sh, mot de passe dans le Trousseau).
# Transaction en lecture seule : aucune écriture n'est possible. Aucune adresse, aucun jeton, aucun texte d'annonce n'est affiché :
# pour les annonces dont le titre commence par [QA], seuls l'identifiant et des champs techniques sont listés.
# Usage : sh scripts/qa-annonce-snapshot.sh      (relevé avant, après publication, après nettoyage)
set -eu
HERE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)

"$HERE/new-production-psql.sh" -At -F ' | ' \
  -c "SET default_transaction_read_only = on" \
  -c "SELECT 'requests_total', count(*) FROM public.requests" \
  -c "SELECT 'requests_QA', count(*) FROM public.requests WHERE title LIKE '[QA]%'" \
  -c "SELECT 'request_locations_total', count(*) FROM public.request_locations" \
  -c "SELECT 'request_locations_orphelines', count(*) FROM public.request_locations rl WHERE NOT EXISTS (SELECT 1 FROM public.requests r WHERE r.id = rl.request_id)" \
  -c "SELECT 'moderation_jobs_request', count(*) FROM public.moderation_jobs WHERE subject_type = 'request'" \
  -c "SELECT 'moderation_jobs_orphelins', count(*) FROM public.moderation_jobs j WHERE j.subject_type = 'request' AND NOT EXISTS (SELECT 1 FROM public.requests r WHERE r.id = j.subject_id)" \
  -c "SELECT 'content_moderation_queue_request', count(*) FROM public.content_moderation_queue WHERE subject_type = 'request'" \
  -c "SELECT 'notifications_total (attendu 1)', count(*) FROM public.notifications" \
  -c "SELECT 'matching_dispatches', count(*) FROM public.matching_dispatches" \
  -c "SELECT 'storage_objects', count(*) FROM storage.objects" \
  -c "SELECT 'services (attendu 0)', count(*) FROM public.services" \
  -c "SELECT 'device_push_tokens (attendu 0)', count(*) FROM public.device_push_tokens" \
  -c "SELECT 'intake_open', intake_open FROM public.moderation_control WHERE singleton = 1" \
  -c "SELECT 'audit_logs (attendu 0)', count(*) FROM public.audit_logs" \
  -c "SELECT 'admin_audit_events', action, count(*) FROM public.admin_audit_events GROUP BY action ORDER BY action" \
  -c "SELECT 'annonce_QA', r.id, r.status, r.visibility, r.public_moderation_status, r.safety_status, r.price_mode, r.date_mode, (r.media_urls IS NULL OR cardinality(r.media_urls) = 0) AS sans_photo, (r.requester_id IN (SELECT user_id FROM public.admin_members)) AS auteur_admin, r.created_at FROM public.requests r WHERE r.title LIKE '[QA]%' ORDER BY r.created_at LIMIT 5" \
  -c "SELECT 'job_de_l_annonce_QA', j.status, j.attempts FROM public.moderation_jobs j JOIN public.requests r ON r.id = j.subject_id WHERE j.subject_type = 'request' AND r.title LIKE '[QA]%'" \
  -c "SELECT 'zone_de_l_annonce_QA', l.service_mode, l.location_visibility FROM public.request_locations l JOIN public.requests r ON r.id = l.request_id WHERE r.title LIKE '[QA]%'"
