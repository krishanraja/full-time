-- psql -XqAt -f scripts/check-returning-listeners.sql
-- One approved aggregate read. A guest can have an auth ID. The caller
-- must already be able to verify membership and see every receipt.
\set ON_ERROR_STOP on
begin isolation level repeatable read read only;
set local search_path = pg_catalog;
set local time zone 'UTC';
set local statement_timeout = '8s';
set local lock_timeout = '1s';

do $check$
begin
  if row_security_active('public.listens') or row_security_active('auth.users') then
    raise exception 'Cannot count returning listeners through a row-filtered connection.';
  end if;
end;
$check$;

with fans as (
  select l.user_id, u.is_anonymous is false as member,
    count(distinct (l.listened_at at time zone 'UTC')::date) as days,
    count(distinct (l.listened_at at time zone 'UTC')::date)
      filter (where l.variant_id is not null) as daily_days
  from public.listens l
  left join auth.users u on u.id=l.user_id
  where l.user_id is not null and l.listened_at between now()-interval '168 hours' and now()
  group by l.user_id, u.is_anonymous
)
select jsonb_pretty(jsonb_build_object(
  'from', now()-interval '168 hours', 'through', now(),
  'listeners', count(*) filter (where member),
  'returning', count(*) filter (where member and days>=2),
  'excludedReturning', count(*) filter (where not member and days>=2),
  'dailyListeners', count(*) filter (where member and daily_days>0),
  'dailyReturning', count(*) filter (where member and daily_days>=2)
)) from fans;
rollback;
