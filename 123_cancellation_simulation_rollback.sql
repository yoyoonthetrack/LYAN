DROP FUNCTION IF EXISTS public.lyann_my_cancellation_preview();
DROP FUNCTION IF EXISTS public.lyann_record_cancellation_declaration(uuid, text);
DROP FUNCTION IF EXISTS public.lyann_simulate_cancellation(uuid);
DROP FUNCTION IF EXISTS public.lyann_cancellation_contract(text, text);
DROP FUNCTION IF EXISTS public.lyann_guard_cancellation_declaration();
DROP TABLE IF EXISTS public.lyann_cancellation_declarations;
