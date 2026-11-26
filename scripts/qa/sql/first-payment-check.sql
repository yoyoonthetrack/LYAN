-- LECTURE SEULE. Contrôles du premier paiement Stripe Test (mission QA b845a2d0…, jalon 1 « Diagnostic et acompte »).
-- À exécuter avant (attendu : 0 paiement, jalon PENDING) puis après la confirmation du paiement par l'utilisateur.
-- Attendu après un paiement réussi : exactement 1 ligne payments pour le jalon 1, SUCCEEDED, 18540 centimes (18000 + 540),
-- jalon 1 FUNDED, jalons 2 et 3 PENDING, transfert NON créé (aucune libération automatique), 1 événement webhook par id Stripe.
select 'jalons' as controle, m.display_order, m.title, m.amount, m.status
  from milestones m where m.quote_id = '9de6c213-eaba-4563-a411-8ecef3749613' order by m.display_order;

select 'paiements_du_jalon_1' as controle, p.id, p.payment_status, p.transfer_status, p.service_amount_cents, p.customer_fee_cents,
       p.customer_total_cents, p.provider_net_cents, p.currency, p.stripe_payment_intent_id is not null as a_un_payment_intent,
       p.stripe_transfer_id is not null as a_un_transfer, p.funded_at, p.released_at
  from payments p where p.milestone_id = '8056a1f8-0a29-4078-b0c7-89aeabf53bd0';

select 'doublons' as controle, count(*) as paiements_actifs_jalon_1
  from payments p where p.milestone_id = '8056a1f8-0a29-4078-b0c7-89aeabf53bd0'
   and p.payment_status in ('CREATED','REQUIRES_ACTION','PROCESSING','SUCCEEDED');

select 'autres_jalons_sans_paiement' as controle, count(*) as paiements
  from payments p where p.mission_id = 'b845a2d0-403d-472f-a93f-c4299a297fee'
   and p.milestone_id <> '8056a1f8-0a29-4078-b0c7-89aeabf53bd0';

select 'webhooks' as controle, w.event_type, w.status, count(*) as lignes, count(distinct w.stripe_event_id) as ids_distincts
  from stripe_webhook_events w group by w.event_type, w.status order by 2;

select 'notifications_paiement' as controle, n.user_id, n.type, n.created_at
  from notifications n
 where n.user_id in ('b6869f7a-6071-46e0-9a5e-f28b9df65a30','da5ffd3f-0d61-4db7-81cf-5ca68a551aa6')
   and n.created_at > now() - interval '1 day' and n.type ilike '%pay%' order by n.created_at;
