-- Observe a validated primary final before attempting the optional calls.
-- A later refusal of the timeline cannot roll back a disagreement. No
-- foreign keys to matches or teams because the first intake precedes them.
begin;
create table public.match_score_observations (
  match_id text not null,
  observed_at timestamptz not null,
  season integer not null,
  kickoff_at timestamptz not null,
  home_team_id text not null,
  away_team_id text not null,
  home_score integer not null check (home_score >= 0),
  away_score integer not null check (away_score >= 0),
  secondary_dispute boolean not null,
  previous_home integer,
  previous_away integer,
  conflict boolean not null,
  held_drops uuid[] not null,
  held_episodes uuid[] not null,
  primary key (match_id, observed_at, home_score, away_score, secondary_dispute)
);
alter table public.match_score_observations enable row level security;
revoke all on public.match_score_observations from public, anon, authenticated, service_role;
grant select, insert on public.match_score_observations to service_role;

create function public.observe_finished_scores(
  p_results jsonb, p_started_at timestamptz, p_secondary_dispute boolean default false
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  result public.matches;
  prior public.matches;
  latest public.match_score_observations;
  receipt public.match_score_observations;
  disputed boolean;
  held_days uuid[];
  held_clips uuid[];
  alerts text[] := '{}';
  held integer := 0;
  superseded text[] := '{}';
begin
  if jsonb_typeof(p_results) is distinct from 'array'
    or jsonb_array_length(p_results) not between 1 and 12
    or p_started_at is null or not isfinite(p_started_at) or p_secondary_dispute is null
    or exists (select from jsonb_array_elements(p_results) e group by e->>'id' having count(*)>1)
  then raise exception 'Invalid result observation batch'; end if;

  -- Consistent order for concurrent manual and scheduled batches. Use
  -- the same per-fixture lock during the detailed write, even on first load.
  for result in select * from jsonb_populate_recordset(null::public.matches,p_results) order by id
  loop
    if nullif(result.id,'') is null or result.league_id is distinct from 'af_39'
      or result.season is null or result.kickoff_at is null or not isfinite(result.kickoff_at)
      or result.home_team_id is null or result.away_team_id is null
      or result.home_team_id=result.away_team_id or result.home_score is null
      or result.away_score is null or result.home_score<0 or result.away_score<0
    then raise exception 'Invalid final score'; end if;
    perform pg_advisory_xact_lock(hashtextextended('ingest:'||result.id,0));
    select * into latest from public.match_score_observations
      where match_id=result.id order by observed_at desc limit 1;
    select * into prior from public.matches where id=result.id;
    if latest.observed_at>p_started_at or exists (
      select from public.match_context where match_id=result.id and updated_at>p_started_at
    ) then
      superseded := array_append(superseded,result.id);
      continue;
    end if;
    if (prior.id is not null and (prior.league_id is distinct from result.league_id
        or prior.home_team_id is distinct from result.home_team_id
        or prior.away_team_id is distinct from result.away_team_id
        or (prior.season is not null and prior.season<>result.season)))
      or (latest.match_id is not null and (latest.season<>result.season
        or latest.home_team_id<>result.home_team_id or latest.away_team_id<>result.away_team_id))
    then raise exception 'Fixture identity changed for %',result.id; end if;

    select * into receipt from public.match_score_observations where match_id=result.id
      and observed_at=p_started_at and home_score=result.home_score and away_score=result.away_score
      and secondary_dispute=p_secondary_dispute;
    if found then
      if receipt.kickoff_at<>result.kickoff_at then raise exception 'Ambiguous kickoff'; end if;
      if receipt.conflict then alerts:=array_append(alerts,result.id); end if;
      held:=held+cardinality(receipt.held_drops)+cardinality(receipt.held_episodes);
      continue;
    end if;

    disputed := p_secondary_dispute
      or (prior.status is not distinct from 'finished' and
          (prior.home_score is distinct from result.home_score
           or prior.away_score is distinct from result.away_score
           or (prior.kickoff_at at time zone 'Europe/London')::date
             is distinct from (result.kickoff_at at time zone 'Europe/London')::date))
      or exists (select from public.match_score_observations where match_id=result.id
          and observed_at=p_started_at and (home_score<>result.home_score or away_score<>result.away_score));
    held_days:='{}';
    held_clips:='{}';
    if disputed then
      alerts:=array_append(alerts,result.id);
      if prior.status='finished' then
        -- Publication locks the day before the fixture. If that operation
        -- wins, hold the parent immediately after it commits. Never change
        -- a published variant, asset, recording, sealed pack or prediction.
        perform from public.daily_drops d where exists (
          select from public.evidence_packs p where p.drop_id=d.id and p.match_id=result.id
        ) order by d.id for update;
        perform from public.matches where id=result.id for update;
        insert into public.match_context(match_id,feeds_agree,crosscheck_src,updated_at)
          values (result.id,false,
            case when p_secondary_dispute then 'football-data.org' else 'api-football:changed-final' end,
            p_started_at)
          on conflict (match_id) do update set feeds_agree=false,
            crosscheck_src=excluded.crosscheck_src, updated_at=excluded.updated_at;
        with changed as (
          update public.daily_drops d set status='quarantined' where d.status='published'
            and exists (select from public.evidence_packs p where p.drop_id=d.id and p.match_id=result.id)
            returning d.id
        ) select array(select id from changed order by id) into held_days;
        with changed as (
          update public.episodes set status='held' where match_id=result.id and status='published'
            returning id
        ) select array(select id from changed order by id) into held_clips;
        held:=held+cardinality(held_days)+cardinality(held_clips);
      end if;
    end if;
    insert into public.match_score_observations values
      (result.id,p_started_at,result.season,result.kickoff_at,result.home_team_id,result.away_team_id,
       result.home_score,result.away_score,p_secondary_dispute,prior.home_score,prior.away_score,
       disputed,held_days,held_clips);
  end loop;
  return jsonb_build_object('count',jsonb_array_length(p_results),'alerts',alerts,
    'superseded',superseded,'held',held);
end;
$$;
revoke all on function public.observe_finished_scores(jsonb,timestamptz,boolean)
  from public,anon,authenticated;
grant execute on function public.observe_finished_scores(jsonb,timestamptz,boolean) to service_role;
commit;

