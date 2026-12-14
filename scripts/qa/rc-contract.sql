-- Lecture seule. Les trois lignes doivent indiquer compatible=true.
WITH contracts(signature, args, expected_return, private_rpc) AS (
  VALUES
  ('public.lyann_amicable_partial_finalize(uuid,uuid,text,text,bigint,bigint,bigint,bigint)',
   ARRAY['p_payment_id','p_milestone_id','p_claim_token','p_transfer_id','p_refund_cents','p_transfer_cents','p_fee_reversed','p_net_reversed'], 'jsonb', true),
  ('public.lyann_payment_amicable_partial_settled(uuid)', ARRAY['p_payment_id'], 'boolean', true),
  ('public.lyann_request_money_settled(uuid)', ARRAY['p_request_id'], 'boolean', false)
)
SELECT c.signature, md5(pg_get_functiondef(p.oid)) AS definition_md5,
       coalesce(p.proargnames = c.args AND p.prorettype = c.expected_return::regtype
         AND NOT p.proretset AND has_function_privilege('service_role',p.oid,'EXECUTE')
         AND (NOT c.private_rpc OR (
           NOT has_function_privilege('anon',p.oid,'EXECUTE')
           AND NOT has_function_privilege('authenticated',p.oid,'EXECUTE')
         )),false) AS compatible
FROM contracts c LEFT JOIN pg_proc p ON p.oid=to_regprocedure(c.signature)
ORDER BY c.signature;
