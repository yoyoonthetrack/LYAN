-- Restores the iOS-only token checks. Refuses while an Android token exists.

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM public.device_push_tokens WHERE platform = 'android') THEN
        RAISE EXCEPTION 'android tokens exist';
    END IF;
END $$;

ALTER TABLE public.device_push_tokens DROP CONSTRAINT IF EXISTS device_push_tokens_platform_check;
ALTER TABLE public.device_push_tokens
    ADD CONSTRAINT device_push_tokens_platform_check
    CHECK (platform IN ('ios'));

ALTER TABLE public.device_push_tokens DROP CONSTRAINT IF EXISTS device_push_tokens_environment_check;
ALTER TABLE public.device_push_tokens
    ADD CONSTRAINT device_push_tokens_environment_check
    CHECK (apns_environment IN ('sandbox', 'production'));

NOTIFY pgrst, 'reload schema';
