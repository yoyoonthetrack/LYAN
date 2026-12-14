-- Installation unique, hors migrations automatiques.
begin;
create table public.mail_campaigns (
 id uuid primary key default gen_random_uuid(), content jsonb not null,
 rules jsonb not null default '{"homes":[],"area":"","role":"any","minimum":0,"pro":false,"service":false,"kind":"signup","at":null}',
 days int not null check(days between 0 and 365),
 audience text not null check(audience in ('all','payout')),
 simulation boolean not null default true, active boolean not null default false, since timestamptz not null default clock_timestamp()
);
create table public.mail_segments (
 id uuid primary key default gen_random_uuid(), name text unique not null check(length(name) between 1 and 70),
 rules jsonb not null, audience text not null check(audience in ('all','payout'))
);
alter table public.mail_segments enable row level security;
revoke all on public.mail_segments from public,anon,authenticated;
grant select,insert on public.mail_segments to service_role;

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

-- Un code inconnu ne peut jamais satisfaire un filtre géographique.
create function public.mail_area(label text) returns text language sql immutable set search_path='' as $$
 select case lower(trim(label))
 when '971' then '971'
 when 'guadeloupe' then '971'
 when 'guadeloupe (971)' then '971'
 when 'gp' then '971'
 when '972' then '972'
 when 'martinique' then '972'
 when 'martinique (972)' then '972'
 when 'mq' then '972'
 when '973' then '973'
 when 'guyane' then '973'
 when 'guyane (973)' then '973'
 when 'gf' then '973'
 when '974' then '974'
 when 'la réunion' then '974'
 when 'la réunion (974)' then '974'
 when 're' then '974'
 when '978' then '978'
 when 'saint-martin' then '978'
 when 'saint-martin (978)' then '978'
 when 'mf' then '978'

 when 'la reunion' then '974' when 'réunion' then '974' when 'reunion' then '974'
 when 'saint martin' then '978' end
$$;
create function public.mail_members(filters jsonb, audience_name text)
returns table(member uuid) language sql stable security definer set search_path='' as $$
 select p.id from public.profiles p
 join auth.users u on u.id=p.id
 join public.mail_preferences pref on pref.member=p.id and pref.consent
 where p.account_type='real' and p.is_agent is not true
 and p.restriction_status not in ('suspended','banned')
 and not public.lyann_is_recipe_account(p.id)
 and u.email_confirmed_at is not null and u.deleted_at is null
 and coalesce(u.banned_until,now())<=now() and nullif(trim(u.email),'') is not null
 and (not coalesce((filters->>'local')::boolean,false) or jsonb_array_length(filters->'homes')=1)
 and (filters->'homes'='[]'::jsonb or (filters->'homes') ? public.mail_area(p.territory))
 and (not (filters->>'pro')::boolean or p.is_pro)
 and ((audience_name='all' and not (filters->>'service')::boolean)
      or exists(select from public.services s where s.owner_id=p.id and s.active and s.is_active is not false))
 and case filters->>'role'
 when 'any' then true
 when 'none' then not exists(select from public.missions x where x.status='COMPLETED'
    and (x.helper_id=p.id or x.requester_id=p.id))
 else (select count(*) from public.missions x left join public.requests r on r.id=x.related_request_id
   where x.status='COMPLETED' and ((filters->>'role'='helper' and x.helper_id=p.id)
      or (filters->>'role'='client' and x.requester_id=p.id))
   and (filters->>'area'='' or public.mail_area(r.territory)=filters->>'area')
 ) >= (filters->>'minimum')::int end
$$;
revoke all on function public.mail_members(jsonb,text) from public,anon,authenticated;
grant execute on function public.mail_members(jsonb,text) to service_role;

create view public.mail_due as
 select c.id campaign,c.simulation,u.id member,u.email,u.email_confirmed_at,p.first_name,c.content,m.token,c.audience,coalesce(a.stripe_account_id,p.stripe_account_id) as linked
 from public.mail_campaigns c
 cross join lateral public.mail_members(c.rules,c.audience) eligible
 join auth.users u on u.id=eligible.member
 join public.profiles p on p.id=u.id
 left join public.lyann_connect_accounts a on a.user_id=u.id and a.stripe_mode='live'
 join public.mail_preferences m on m.member=u.id and m.consent
 where c.active and (
 (c.rules->>'kind'='signup' and u.email_confirmed_at >= c.since
 and u.email_confirmed_at + c.days * interval '24 hours' between now()-interval '1 hour' and now())
 or (c.rules->>'kind'='completion' and c.simulation and exists(
    select from public.missions x left join public.requests r on r.id=x.related_request_id
    where x.helper_id=u.id and x.status='COMPLETED' and x.created_at >= c.since
      and (c.rules->>'area'='' or public.mail_area(r.territory)=c.rules->>'area')))
 or (c.rules->>'kind'='once' and c.simulation
 and (c.rules->>'at')::timestamptz >= c.since
 and (c.rules->>'at')::timestamptz between now()-interval '1 hour' and now()
 and u.email_confirmed_at <= (c.rules->>'at')::timestamptz
 and m.changed <= (c.rules->>'at')::timestamptz));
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
-- Observation uniquement. Une même mission peut suivre deux campagnes différentes.
create view public.mail_outcomes as
 select h.campaign, count(distinct h.member) as recipients,
 count(distinct x.id) as missions, count(distinct h.member) filter(where x.id is not null) as participants
 from public.mail_history h left join public.missions x
 on (x.helper_id=h.member or x.requester_id=h.member)
 and x.created_at >= h.created and x.created_at < h.created + interval '7 days'
 and x.status='COMPLETED'
 where not h.simulation and h.state='delivered'
 group by h.campaign;
revoke all on public.mail_outcomes from public,anon,authenticated;
grant select on public.mail_outcomes to service_role;
commit;
