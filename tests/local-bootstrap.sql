-- Run only inside the fresh socket-only cluster made by operations.local.mjs.
-- These stubs cover the objects named by the migrations. They do not run
-- Supabase Auth, Realtime, Storage, or any hosted access policy.
begin;
do $guard$
begin
  if current_database() <> 'ftlocal' or inet_server_addr() is not null
    or current_setting('listen_addresses') <> ''
    or current_setting('data_directory') !~ '^/tmp/full-time-[[:alnum:]]+/data$' then
    raise exception 'Expected a fresh private test cluster';
  end if;
end;
$guard$;

create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create role authenticator login noinherit;
grant anon, authenticated, service_role to authenticator;

create schema extensions;
create extension pgcrypto with schema extensions;
create schema auth;
create table auth.users (
  id uuid primary key,
  email text,
  raw_user_meta_data jsonb,
  is_anonymous boolean default false
);
create function auth.jwt() returns jsonb language sql stable as $$
  select nullif(current_setting('request.jwt.claims', true), '')::jsonb
$$;
create function auth.uid() returns uuid language sql stable as $$
  select (auth.jwt()->>'sub')::uuid
$$;
grant usage on schema auth, extensions to authenticated, anon, service_role;

create schema storage;
create table storage.buckets (id text primary key, name text, public boolean);
create table storage.objects (id uuid default gen_random_uuid() primary key, bucket_id text);
alter table storage.objects enable row level security;
grant usage on schema storage to anon, authenticated, service_role;
grant select on storage.objects to anon, authenticated;
create publication supabase_realtime;
commit;
