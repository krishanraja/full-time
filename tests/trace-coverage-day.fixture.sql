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

-- Eleven match days and two rest days. Only the last ten have recordings.
-- The following dates include late and withheld editions. An absent result
-- in the database must not let the operator skip an official match day.
insert into public.leagues(id,name,country) values ('af_39','Premier League','England') on conflict do nothing;
insert into public.teams(id,name,short,league_id) values
  ('trace_h','Trace home','HOM','af_39'),('trace_a','Trace away','AWY','af_39');
insert into public.matches(id,league_id,home_team_id,away_team_id,kickoff_at,status)
select 'trace_'||i,'af_39','trace_h','trace_a',timestamptz '2024-03-20 15:00+00'+i*interval '1 day',
  case when i=2 then 'scheduled' else 'finished' end
from generate_series(0,16) i where i<>6;

insert into public.daily_drops(coverage_date,status,published_at,harness_version)
select date '2024-03-20'+i,case when i=15 then 'quarantined' else 'published' end,
  ((date '2024-03-21'+i+time '07:00') at time zone 'Europe/London')
    +case when i=14 then interval '1 second' else interval '0' end,'morning-test'
from generate_series(1,16) i where i not in (2,6);

with days as (
  select id,coverage_date-date '2024-03-20' as i,coverage_date+1 as morning
  from public.daily_drops where harness_version='morning-test'
)
insert into public.pundit_variants (
  drop_id,pundit_id,spec_version,thesis,beat_outline,title,description,display_script,
  spoken_script,performance_plan,audio_url,audio_bytes,audio_duration_sec,share_image_url,
  transcript,script_identity_verified,audio_quality,audio_quality_verified_at,harness_version,status,published_at
) select d.id,v.pundit_id,1,'{}','[]','excluded','excluded','excluded','excluded','[]',
  case when i=16 and n=1 then '__fixture_audio__'
       when i=16 and n=2 then 'https://media.invalid:99999/excluded.mp3'
       else 'https://media.invalid/excluded.mp3' end,
  case when i=16 and n=3 then 9007199254740992 else 1600000 end,136,'https://media.invalid/excluded.png','excluded',true,
  '{"passed":true,"fixture":true}',now(),'morning-test',case when n=5 then 'draft' else 'published' end,
  ((morning+time '07:00') at time zone 'Europe/London')
    +case when i=13 or (n=4 and i in (8,10)) then interval '1 second' else interval '0' end
from days d cross join unnest(array['zen','gaffer','stats','romantic','doomer'])
  with ordinality as v(pundit_id,n)
where n=5 or n<=case when i<=5 or i=16 then 3 when i>=13 then 1 else 4 end;
commit;
