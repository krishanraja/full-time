-- Disposable database only. The proposed SELECT policies are tested inside
-- this rollback, outside the migration chain. A real access change requires review.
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
  (now() at time zone 'Europe/London')::date + case when x=5 then 1000 else -9000-x end,
  case when x=2 then 'off_day' when x=3 then 'building' else 'published' end,
  case when x=4 then now()+interval '1 day' when x=2 then null else now() end,
  'local-release-visibility' from generate_series(1,9) x;

insert into public.pundit_variants (
  id,drop_id,pundit_id,spec_version,thesis,beat_outline,title,description,display_script,
  spoken_script,performance_plan,audio_url,audio_bytes,audio_duration_sec,share_image_url,
  transcript,script_identity_verified,audio_quality,audio_quality_verified_at,harness_version,status,published_at
) select
  ('84200000-0000-4000-8000-'||lpad(x::text,12,'0'))::uuid,
  ('83200000-0000-4000-8000-'||lpad(x::text,12,'0'))::uuid,
  'zen',1,'{}','[]','fixture','fixture','fixture','fixture','[]',
  case when x=7 then '__fixture_audio__' when x=8 then '' else 'https://example.invalid/fixture.mp3' end,
  1,1,'https://example.invalid/share','fixture',true,'{"passed":true,"fixture":true}',now(),
  'local-release-visibility',case when x=9 then 'draft' else 'published' end,
  case when x=6 then now()+interval '1 day' else now() end
  from generate_series(1,9) x;

set local role anon;
select count(*) as before_visible from public.pundit_variants where harness_version='local-release-visibility';
reset role;

-- Proposal only. The existing public policies remain in place. These checks
-- are restrictive and apply only to the two listener roles.
create policy "Completed public days" on public.daily_drops
  as restrictive for select to anon, authenticated using (
    coverage_date < (now() at time zone 'Europe/London')::date
    and (status = 'off_day' or (status = 'published' and published_at <= now()))
  );
create policy "Released daily audio" on public.pundit_variants
  as restrictive for select to anon, authenticated using (
    status = 'published' and published_at <= now()
    and audio_duration_sec > 0 and audio_bytes > 0
    and audio_url ~ '^https?://[^[:space:]/@]+/'
    and exists (
      select 1 from public.daily_drops d
      where d.id = drop_id and d.status = 'published'
        and d.published_at <= now()
        and d.coverage_date < (now() at time zone 'Europe/London')::date
    )
  );

do $verify$
declare
  viewer text;
  ids uuid[];
begin
  foreach viewer in array array['anon','authenticated'] loop
    execute format('set local role %I',viewer);
    select array_agg(id) into ids from public.pundit_variants
      where harness_version='local-release-visibility';
    if ids is distinct from array['84200000-0000-4000-8000-000000000001'::uuid] then
      raise exception 'Unexpected editions for %: %',viewer,ids;
    end if;
    if (select count(*) from public.daily_drops where harness_version='local-release-visibility') <> 6
       or not exists(select 1 from public.daily_drops where harness_version='local-release-visibility' and status='off_day') then
      raise exception 'Wrong public day visibility for %',viewer;
    end if;
    reset role;
  end loop;
  set local role service_role;
  if (select count(*) from public.pundit_variants where harness_version='local-release-visibility') <> 9 then
    raise exception 'Service inspection impaired';
  end if;
  reset role;
end;
$verify$;
rollback;
select 'PASS' as result, 'both public roles, draft, future publication, open day, rest day, held parent, missing media and service visibility' as tested;
