-- Installation unique, hors migrations automatiques.
begin;
create table public.mail_campaigns (
 id uuid primary key default gen_random_uuid(), content jsonb not null,
 days int not null check(days between 0 and 365),
 audience text not null check(audience in ('all','payout')),
 simulation boolean not null default true, active boolean not null default false, since timestamptz not null default clock_timestamp()
);
create table public.mail_preferences (
 member uuid primary key references auth.users on delete cascade,
 consent boolean not null default false, changed timestamptz not null default now(),
 token uuid unique not null default gen_random_uuid(), version text not null default 'v1'
);
create table public.mail_history (
 id uuid primary key default gen_random_uuid(), campaign uuid references public.mail_campaigns,
 member uuid references auth.users on delete cascade, simulation boolean not null default true,
 created timestamptz not null default now(), state text not null default 'reserved',
 checked timestamptz, provider text, unique(campaign,member,simulation)
);
create index mail_recent on public.mail_history(created desc);
alter table public.mail_preferences enable row level security;
alter table public.mail_campaigns enable row level security;
alter table public.mail_history enable row level security;
revoke all on public.mail_preferences,public.mail_campaigns,public.mail_history from public,anon,authenticated;
grant select,insert,update on public.mail_preferences,public.mail_campaigns,public.mail_history to service_role;

-- Toute édition démarre une nouvelle cohorte.
create function public.mail_reset() returns trigger language plpgsql set search_path='' as $$
begin
 new.since := clock_timestamp();
 return new;
end $$;
create trigger mail_reset before insert or update on public.mail_campaigns
for each row execute function public.mail_reset();

create view public.mail_due as
 select c.id campaign,c.simulation,u.id member,u.email,u.email_confirmed_at,p.first_name,c.content,m.token,c.audience,coalesce(a.stripe_account_id,p.stripe_account_id) as linked
 from public.mail_campaigns c join auth.users u
 on u.email_confirmed_at >= c.since
 and u.email_confirmed_at + c.days * interval '24 hours' between now()-interval '1 hour' and now()
 join public.profiles p on p.id=u.id and p.account_type='real'
 left join public.lyann_connect_accounts a on a.user_id=u.id and a.stripe_mode='live'
 join public.mail_preferences m on m.member=u.id and m.consent
 where c.active and u.deleted_at is null and coalesce(u.banned_until,now())<=now()
 and u.email is not null and not public.lyann_is_recipe_account(u.id)
 and (c.audience='all' or (
 exists(select from public.services s where s.owner_id=u.id and s.active and s.is_active is not false)));
revoke all on public.mail_due from public,anon,authenticated;
grant select on public.mail_due to service_role;

create function public.mail_claim(dry boolean,start_at timestamptz) returns setof public.mail_history
language sql set search_path='' as $$
 insert into public.mail_history(campaign,member,simulation)
 select d.campaign,d.member,dry from public.mail_due d
 where d.simulation=dry and (dry or d.email_confirmed_at >= start_at) and not exists(select from public.mail_history h where h.member=d.member
 and h.campaign=d.campaign and h.simulation=dry)
 order by d.campaign,d.member limit 10
 on conflict do nothing returning *
$$;
revoke all on function public.mail_claim(boolean,timestamptz) from public,anon,authenticated;
grant execute on function public.mail_claim(boolean,timestamptz) to service_role;
commit;
