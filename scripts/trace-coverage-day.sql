-- psql -XqAt -v day=YYYY-MM-DD -f scripts/trace-coverage-day.sql
-- One authorised operator read. No log bodies, audio links, customer
-- information, scripts, review decisions or worker credentials in output.
\set ON_ERROR_STOP on
begin isolation level repeatable read read only;
set local search_path = pg_catalog;
set local time zone 'UTC';
set local datestyle = 'ISO, YMD';
set local statement_timeout = '8s';
set local lock_timeout = '1s';

-- RLS can otherwise turn an inaccessible stage into an apparent empty day.
do $check$
begin
  if exists (
    select from unnest(array[
      'public.ingest_runs','public.matches','public.match_context',
      'public.editorial_runs','public.daily_drops','public.pundit_variants'
    ]::regclass[]) as r(t) where row_security_active(r.t)
  ) then
    raise exception 'Cannot trace the day through a row-filtered connection.';
  end if;
end;
$check$;

select (:'day' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
  and :'day'::date < (now() at time zone 'Europe/London')::date) as completed_day \gset
\if :completed_day
\else
  do $invalid$ begin raise exception 'Expected a completed London day in YYYY-MM-DD format.'; end; $invalid$;
\endif

-- Missing receipt fields on older schemas stay null. Only read named fields
-- from a receipt. A successful fetch alone cannot establish an off-day.
with clock as (
  select :'day'::date as day,
    (:'day'::date + time '00:00') at time zone 'Europe/London' as day_start,
    (:'day'::date + 1 + time '00:00') at time zone 'Europe/London' as day_end,
    (:'day'::date + 1 + time '07:00') at time zone 'Europe/London' as target
), intake as (
  select i.id, i.started_at, i.finished, i.enriched,
    case when jsonb_typeof(i.warnings)='array' then jsonb_array_length(i.warnings) end as warnings,
    to_jsonb(i)->>'request_id' as request_id, to_jsonb(i)->'http_status' as http,
    to_jsonb(i)->'receipt' as receipt, count(*) over() as total
  from public.ingest_runs i join clock c on i.coverage_date=c.day
  order by i.started_at desc, i.id limit 10
), results as (
  select count(*) as finished, count(*) filter (where x.feeds_agree) as agreed,
    count(*) filter (where not x.feeds_agree) as disputed,
    count(*) filter (where x.feeds_agree is null) as unconfirmed
  from public.matches m left join public.match_context x on x.match_id=m.id
  cross join clock c
  where m.league_id='af_39' and m.status='finished'
    and m.kickoff_at>=c.day_start and m.kickoff_at<c.day_end
), jobs as (
  select r.id, r.mode, r.status, r.match_id, r.started_at, r.finished_at, r.created_at,
    count(*) over() as total
  from public.editorial_runs r join clock c on r.coverage_date=c.day
  order by coalesce(r.started_at,r.created_at) desc, r.id limit 10
), releases as (
  select d.id, d.status, d.published_at, count(v.id) as variants,
    count(*) filter (where v.status='published') as marked_published,
    min(greatest(d.published_at,v.published_at)) filter (
      where d.status='published' and v.status='published'
        and d.published_at between c.day_end and now()
        and v.published_at between c.day_end and now()
        and v.pundit_id in ('zen','gaffer','stats','romantic','doomer','banter')
        and v.audio_duration_sec>0 and v.audio_bytes between 1 and 9007199254740991
        and v.audio_url ~* '^https://[a-z0-9][a-z0-9.-]*(:[0-9]{1,5})?/[^[:space:]]+$'
        and coalesce(substring(v.audio_url from '(?i)^https://[^/:]+:([0-9]{1,5})/')::int,443)
          between 1 and 65535
    ) as first_pair
  from public.daily_drops d join clock c on d.coverage_date=c.day
  left join public.pundit_variants v on v.drop_id=d.id
  group by d.id
)
select jsonb_pretty(jsonb_build_object(
  'coverageDay', c.day, 'checkedAt', now(), 'target', c.target,
  'intakeRows', coalesce((select max(total) from intake),0),
  'intake', coalesce((select jsonb_agg(jsonb_build_object(
    'id',id, 'requestId',request_id, 'start',started_at, 'http',http,
    'method',receipt->'method', 'outcome',receipt->'outcome',
    'finished',finished, 'enriched',enriched, 'warnings',warnings,
    'agreed',receipt#>'{crosscheck,agreed}', 'disputed',receipt#>'{crosscheck,disagreed}',
    'unconfirmed',receipt#>'{crosscheck,unmatched}', 'held',receipt->'heldContent',
    'rejected',receipt->'rejected','lostWrites',receipt->'lostWrites'
  ) order by started_at desc,id) from intake),'[]'),
  'storedResults', to_jsonb(results),
  'jobRows', coalesce((select max(total) from jobs),0),
  'jobs', coalesce((select jsonb_agg(to_jsonb(j)-'total' order by coalesce(started_at,created_at) desc,id) from jobs j),'[]'),
  'drop', (select to_jsonb(r) from releases r),
  'firstPairByTarget', (select first_pair<=c.target from releases)
)) from clock c cross join results;
rollback;
