-- Only the restored copy in tests/operations.local.mjs, after comparing it
-- with the original fixture. Put secret-shaped sentinels in excluded fields.
begin;
do $check$
begin
  if inet_server_addr() is not null or current_database()<>'ftrestore' or current_user<>'local_admin' then
    raise exception 'Use the private restored test copy.';
  end if;
end;
$check$;

insert into public.ingest_runs
  (coverage_date,started_at,http_status,receipt,warnings)
select '2021-03-27',timestamptz '2021-03-28 00:15+00'+n*interval '1 second',200,
  case when n>1 then '{"method":"GET","outcome":"no_finals","unexpected":"excluded"}'::jsonb end,
  '["excluded"]'
from generate_series(1,11) n;
insert into public.ingest_runs (coverage_date) values ('2021-03-26');
-- A reclaimed job keeps its original creation time. Newer diagnostics
-- must not push the most recent attempt out of the ten rows shown.
insert into public.editorial_runs
  (idempotency_key,coverage_date,mode,status,harness_version,created_at,started_at,promise_checks,failure)
values ('excluded','2021-03-27','publication','running','trace',
  '2021-03-28 00:01+00','2021-03-28 04:30+00','{"comment":"excluded"}',null);
insert into public.editorial_runs
  (idempotency_key,coverage_date,mode,status,harness_version,created_at,started_at,failure)
select 'excluded-'||n,'2021-03-27','editorial',
  case when n=11 then 'queued' else 'failed' end,'trace',
  timestamptz '2021-03-28 00:15+00'+n*interval '1 minute',
  case when n<11 then timestamptz '2021-03-28 00:15+00'+n*interval '1 minute' end,'excluded'
from generate_series(1,11) n;

-- The clocks change during both mornings. The first release lands exactly
-- at seven London time. The second recording follows its parent by a second.
insert into public.daily_drops (coverage_date,status,published_at,harness_version)
values ('2021-03-27','published','2021-03-28 06:00+00','trace-clock'),
       ('2021-10-30','published','2021-10-31 07:00+00','trace-clock'),
       ('2021-10-29','quarantined','2021-10-30 04:00+00','trace-clock');

insert into public.pundit_variants (
  drop_id,pundit_id,spec_version,thesis,beat_outline,title,description,display_script,
  spoken_script,performance_plan,audio_url,audio_bytes,audio_duration_sec,share_image_url,
  transcript,script_identity_verified,audio_quality,audio_quality_verified_at,harness_version,status,published_at
) select id,'zen',1,'{}','[]','excluded','excluded','excluded','excluded','[]',
  'https://example.invalid/excluded.mp3',1,1,'https://example.invalid/share','excluded',true,
  '{"passed":true,"fixture":true}',now(),'trace-clock','published',
  published_at+case when coverage_date='2021-10-30' then interval '1 second' else interval '0' end
from public.daily_drops where harness_version='trace-clock';
commit;
