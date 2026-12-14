-- Recette exclusivement sur une base vierge jetable.
create role anon; create role authenticated; create role service_role bypassrls;
create schema auth;
create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz, deleted_at timestamptz,banned_until timestamptz);
create table profiles(id uuid primary key, territory text, is_agent boolean default false,
    restriction_status text default 'none', account_type text default 'real', is_pro boolean,
    first_name text, stripe_account_id text);
create table requests(id uuid primary key,territory text);
create table missions(id uuid primary key default gen_random_uuid(),helper_id uuid,requester_id uuid,
    related_request_id uuid,status text,created_at timestamptz default clock_timestamp());
create table services(owner_id uuid,active boolean,is_active boolean);
create table lyann_connect_accounts(user_id uuid,stripe_mode text,stripe_account_id text);
create function lyann_is_recipe_account(uuid) returns boolean language sql as 'select false';
