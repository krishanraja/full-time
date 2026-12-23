-- psql -XqAt -v through=YYYY-MM-DD -v calendar='[{"date":"YYYY-MM-DD","finals":1},...]' -f scripts/check-match-mornings.sql
-- See docs/06-ops.md. The calendar must be independently verified. A day
-- without stored results might be a missed intake. Never infer a rest day.
\set ON_ERROR_STOP on
begin isolation level repeatable read read only;
set local search_path = pg_catalog;
set local time zone 'UTC';
set local datestyle = 'ISO, YMD';
set local statement_timeout = '8s';
set local lock_timeout = '1s';

do $check$
begin
  if exists (
    select from unnest(array[
      'public.matches','public.daily_drops','public.pundit_variants'
    ]::regclass[]) as r(t) where row_security_active(r.t)
  ) then
    raise exception 'Cannot check match mornings through a row-filtered connection.';
  end if;
end;
$check$;

-- Require every date through the requested cutoff, in ascending order,
-- including explicit zeroes. Never score a breakfast before its deadline.
with supplied as (
  select value, value->>'date' as day, ordinality as n
  from jsonb_array_elements(:'calendar'::jsonb) with ordinality
)
select coalesce(
  count(*) between 1 and 366
  and :'through' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
  and (:'through'::date+1+time '07:00') at time zone 'Europe/London' <= now()
  and max(day::date) = :'through'::date
  and bool_and(coalesce(
    day ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    and day::date - (n::int-1) = (:'calendar'::jsonb->0->>'date')::date
    and jsonb_typeof(value->'finals')='number'
    and value->>'finals' ~ '^([0-9]|10)$'
    and (value-'date'-'finals')='{}'::jsonb, false)),false) as complete
from supplied \gset
\if :complete
\else
  do $invalid$ begin
    raise exception 'Expected consecutive verified dates and final counts through a completed 07:00 London deadline.';
  end; $invalid$;
\endif

with calendar as (
  select (value->>'date')::date as day, (value->>'finals')::int as finals
  from jsonb_array_elements(:'calendar'::jsonb)
), match_days as (
  select day, finals,
    (day+1+time '00:00') at time zone 'Europe/London' as closed,
    (day+1+time '07:00') at time zone 'Europe/London' as target
  from calendar where finals>0 order by day desc limit 10
), conflicts as (
  -- A mismatch on a supplied rest day can displace a real match day.
  select c.day from calendar c
  left join public.matches m on m.league_id='af_39' and m.status='finished'
    and m.kickoff_at >= (c.day+time '00:00') at time zone 'Europe/London'
    and m.kickoff_at < (c.day+1+time '00:00') at time zone 'Europe/London'
  left join public.daily_drops d on d.coverage_date=c.day
  group by c.day, c.finals, d.status
  having c.finals<>count(m.id) or (c.finals=0 and d.status='published')
), mornings as (
  -- A held parent, draft voice or missing day contributes zero. Preserve
  -- late voices for the separate rail count. This reads metadata only.
  select m.day, m.finals, m.target, coalesce(d.status,'missing') as status,
    count(distinct v.pundit_id) as voices,
    count(distinct v.pundit_id) filter (
      where greatest(d.published_at,v.published_at) <= m.target
    ) as "byTarget"
  from match_days m
  left join public.daily_drops d on d.coverage_date=m.day
  left join public.pundit_variants v on v.drop_id=d.id
    and d.status='published' and d.published_at between m.closed and now()
    and v.status='published' and v.published_at between m.closed and now()
    and v.pundit_id in ('zen','gaffer','stats','romantic','doomer','banter')
    and v.audio_duration_sec>0 and v.audio_bytes between 1 and 9007199254740991
    and v.audio_url ~* '^https://[a-z0-9][a-z0-9.-]*(:[0-9]{1,5})?/[^[:space:]]+$'
    and coalesce(substring(v.audio_url from '(?i)^https://[^/:]+:([0-9]{1,5})/')::int,443)
      between 1 and 65535
  group by m.day,m.finals,m.target,d.status
), summary as (
  select count(*) as total, count(*) filter(where "byTarget">0) as timely,
    case when count(*)=10 then percentile_cont(0.5) within group (order by voices) end as median,
    case when count(*)=10 then percentile_cont(0.5) within group (order by "byTarget") end as early,
    coalesce(jsonb_agg(to_jsonb(m) order by day),'[]') as days,
    coalesce((select jsonb_agg(day order by day) from conflicts),'[]') as conflicts
  from mornings m
)
select jsonb_pretty(jsonb_build_object(
  'through', :'through'::date, 'checkedAt', now(), 'matchDays', total, 'onTimeDays', timely,
  'medianVoices', median, 'medianByTarget', early, 'conflicts', conflicts,
  'timing', case when conflicts<>'[]' then 'review' when total<10 then 'insufficient'
                 when timely=10 then 'recorded' else 'missed' end,
  'rail', case when conflicts<>'[]' then 'review' when total<10 then 'insufficient'
               when median>=4 then 'recorded' else 'below' end,
  'days', days
)) from summary;
rollback;
