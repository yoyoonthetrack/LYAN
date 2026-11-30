-- Android FCM tokens live beside iOS APNs tokens.
-- An Android row uses platform android and apns_environment fcm.
-- An iOS row stays sandbox or production. Apply once. Safe to re-run.

ALTER TABLE public.device_push_tokens DROP CONSTRAINT IF EXISTS device_push_tokens_platform_check;
ALTER TABLE public.device_push_tokens
    ADD CONSTRAINT device_push_tokens_platform_check
    CHECK (platform IN ('ios', 'android'));

ALTER TABLE public.device_push_tokens DROP CONSTRAINT IF EXISTS device_push_tokens_environment_check;
ALTER TABLE public.device_push_tokens
    ADD CONSTRAINT device_push_tokens_environment_check
    CHECK (
        (platform = 'ios' AND apns_environment IN ('sandbox', 'production'))
        OR (platform = 'android' AND apns_environment = 'fcm')
    );

NOTIFY pgrst, 'reload schema';
