-- Android FCM tokens live beside iOS APNs tokens.
-- An Android row uses platform android and apns_environment fcm.
-- An iOS row stays sandbox or production. Apply once. Safe to re-run.
-- A legacy Android row stored as sandbox is relabeled fcm in the same transaction,
-- after the old check is dropped and before the new one is added. iOS rows are untouched.

BEGIN;

ALTER TABLE public.device_push_tokens DROP CONSTRAINT IF EXISTS device_push_tokens_platform_check;
ALTER TABLE public.device_push_tokens
    ADD CONSTRAINT device_push_tokens_platform_check
    CHECK (platform IN ('ios', 'android'));

ALTER TABLE public.device_push_tokens DROP CONSTRAINT IF EXISTS device_push_tokens_environment_check;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1
          FROM public.device_push_tokens
         WHERE platform = 'android'
           AND apns_environment IS DISTINCT FROM 'sandbox'
           AND apns_environment IS DISTINCT FROM 'fcm'
    ) THEN
        RAISE EXCEPTION '119 refusée : un jeton Android a un environnement autre que sandbox ou fcm.';
    END IF;
END
$$;

UPDATE public.device_push_tokens
   SET apns_environment = 'fcm'
 WHERE platform = 'android'
   AND apns_environment = 'sandbox';

ALTER TABLE public.device_push_tokens
    ADD CONSTRAINT device_push_tokens_environment_check
    CHECK (
        (platform = 'ios' AND apns_environment IN ('sandbox', 'production'))
        OR (platform = 'android' AND apns_environment = 'fcm')
    );

NOTIFY pgrst, 'reload schema';

COMMIT;
