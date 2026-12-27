-- Disposable database only. Checks the read rules in the migration chain
-- against synthetic rows, which are rolled back.
begin;
do $check$
begin
  if (inet_server_addr() is not null and inet_server_addr() not in ('127.0.0.1', '::1'))
     or current_database() !~ '^ft(local|cycle|proof|edge)$' then
    raise exception 'Use an isolated local Full Time test database';
  end if;
end;
$check$;

insert into public.daily_drops(id,coverage_date,status,published_at,harness_version)
select ('83200000-0000-4000-8000-'||lpad(x::text,12,'0'))::uuid,
  case when x=19 then '-infinity'::date else (now() at time zone 'Europe/London')::date +
    case when x=5 then 1000 else -9000-x end end,
  case when x=2 then 'off_day' when x=3 then 'building' else 'published' end,
  case when x=4 then now()+interval '1 day' when x=2 then null
       when x=10 then now()-interval '10000 days' else now() end,
  'local-release-visibility' from generate_series(1,19) x;

insert into public.pundit_variants (
  id,drop_id,pundit_id,spec_version,thesis,beat_outline,title,description,display_script,
  spoken_script,performance_plan,audio_url,audio_bytes,audio_duration_sec,share_image_url,
  transcript,script_identity_verified,audio_quality,audio_quality_verified_at,harness_version,status,published_at
) select
  ('84200000-0000-4000-8000-'||lpad(x::text,12,'0'))::uuid,
  ('83200000-0000-4000-8000-'||lpad(x::text,12,'0'))::uuid,
  'zen',1,'{}','[]','fixture','fixture','fixture','fixture','[]',
  case x
    when 7 then '__fixture_audio__' when 8 then ''
    when 12 then 'https://user@example.invalid/take.mp3'
    when 13 then 'http://example.invalid/clip'
    when 17 then 'https://media.example.invalid:8443/edition/zen.mp3?v=1'
    when 18 then 'https://media.example.invalid:99999/edition/zen.mp3'
    else 'https://example.invalid/fixture.mp3' end,
  case x when 14 then null when 16 then 9007199254740992 else 1 end,
  case x when 15 then null else 1 end,
  'https://example.invalid/share','fixture',true,'{"passed":true,"fixture":true}',now(),
  'local-release-visibility',case when x=9 then 'draft' else 'published' end,
  case when x=6 then now()+interval '1 day' when x=11 then now()-interval '10000 days' else now() end
  from generate_series(1,19) x;

-- First exercise the actual INSERT contract independently.
-- Direct API requests may bypass the player and ask for an invalid listen.
insert into auth.users(id,email,is_anonymous) values
  ('82220000-0000-4000-8000-000000000001','eligibility@example.invalid',false);
set local role authenticated;
set local request.jwt.claims='{"sub":"82220000-0000-4000-8000-000000000001","role":"authenticated","is_anonymous":false}';
do $listen$
declare
  accepted integer[] := '{}';
begin
  for x in 1..19 loop
    begin
      insert into public.listens(user_id,variant_id,started_on) values(
        '82220000-0000-4000-8000-000000000001',
        ('84200000-0000-4000-8000-'||lpad(x::text,12,'0'))::uuid,
        (now() at time zone 'UTC')::date);
      accepted := array_append(accepted,x);
    exception when insufficient_privilege then null;
    end;
  end loop;
  if accepted is distinct from array[1,17] then
    raise exception 'Check inappropriate direct receipts. Accepted test numbers %',accepted;
  end if;
end;
$listen$;
reset role;

do $verify$
declare
  viewer text;
  ids uuid[];
begin
  foreach viewer in array array['anon','authenticated'] loop
    execute format('set local role %I',viewer);
    select array_agg(id order by id) into ids from public.pundit_variants
      where id::text like '84200000-0000-4000-8000-%';
    if ids is distinct from array['84200000-0000-4000-8000-000000000001'::uuid,'84200000-0000-4000-8000-000000000017'::uuid] then
      raise exception 'Unexpected editions for %: %',viewer,ids;
    end if;
    if (select count(*) from public.daily_drops where id::text like '83200000-0000-4000-8000-%') <> 14
       or not exists(select 1 from public.daily_drops where id::text like '83200000-0000-4000-8000-%' and status='off_day') then
      raise exception 'Wrong public day visibility for %',viewer;
    end if;
    reset role;
  end loop;
  set local role service_role;
  if (select count(*) from public.pundit_variants where harness_version='local-release-visibility') <> 19 then
    raise exception 'Service inspection impaired';
  end if;
  reset role;
end;
$verify$;
rollback;
select 'PASS' as result, '2/19 daily inserts, 2/19 rows for either listener role, 19/19 for service' as tested;
