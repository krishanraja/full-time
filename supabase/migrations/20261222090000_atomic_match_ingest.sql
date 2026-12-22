-- A scheduled run and a recovery can start in the same millisecond. The
-- primary key identifies an attempt. The date/start index still orders them.
begin;
alter table public.ingest_runs
  drop constraint if exists ingest_runs_coverage_date_uniq,
  add column if not exists http_status integer check (http_status between 100 and 599),
  add column if not exists request_id text;

-- One transaction per finished fixture. Never use several HTTP calls to
-- replace the same match's events. The parent upsert serialises concurrent
-- writers for this ID and rolls back along with every dependent write.
create or replace function public.store_finished_match(
  p_match jsonb, p_players jsonb, p_events jsonb, p_stats jsonb, p_context jsonb
) returns integer
language plpgsql security invoker set search_path = ''
as $$
declare
  m public.matches := jsonb_populate_record(null::public.matches, p_match);
  c public.match_context := jsonb_populate_record(null::public.match_context, p_context);
  s public.match_stats := jsonb_populate_record(null::public.match_stats, p_stats);
  previous public.match_context;
  home_goals integer;
  away_goals integer;
  event_count integer;
begin
  if m.id is null or m.league_id is distinct from 'af_39' or m.season is null
    or m.home_team_id is not distinct from m.away_team_id
    or c.match_id is distinct from m.id or c.updated_at is null
    or (p_stats is not null and s.match_id is distinct from m.id)
    or jsonb_typeof(p_events) is distinct from 'array'
    or jsonb_typeof(p_players) is distinct from 'array' then
    raise exception 'Invalid match snapshot';
  end if;

  if exists (
    select from jsonb_populate_recordset(null::public.match_events, p_events) e
    where e.match_id is distinct from m.id or e.source is distinct from 'api-football'
      or e.team_id is null or e.team_id not in (m.home_team_id, m.away_team_id)
      or e.minute is null or e.minute not between 0 and 130 or e.added_time < 0
  ) or exists (
    select from jsonb_array_elements(p_events) e group by e having count(*) > 1
  ) then
    raise exception 'Invalid or duplicate events for %', m.id;
  end if;
  select count(*) filter (where e.team_id = m.home_team_id),
         count(*) filter (where e.team_id = m.away_team_id)
    into home_goals, away_goals
    from jsonb_populate_recordset(null::public.match_events, p_events) e
    where e.type in ('goal', 'penalty_goal', 'own_goal');
  if home_goals is distinct from m.home_score or away_goals is distinct from m.away_score then
    raise exception 'Events do not support the score for %', m.id;
  end if;

  -- The independent observation commits first. A slower worker may not
  -- clear a more recent conflict, nor break a tie between two different
  -- scores seen at the same instant. Require a new, distinct observation.
  perform pg_advisory_xact_lock(hashtextextended('ingest:'||m.id,0));
  if exists (select from public.match_score_observations
    where match_id=m.id and observed_at>c.updated_at)
  then raise exception 'A newer ingest already observed %',m.id; end if;
  if exists (select from public.match_score_observations
    where match_id=m.id and observed_at=c.updated_at
      and (home_score<>m.home_score or away_score<>m.away_score
        or (secondary_dispute and c.feeds_agree is not false)))
  then raise exception 'Conflicting result observations for %',m.id; end if;
  if not exists (select from public.match_score_observations
    where match_id=m.id and observed_at=c.updated_at and season=m.season
      and home_team_id=m.home_team_id and away_team_id=m.away_team_id and kickoff_at=m.kickoff_at
      and home_score=m.home_score and away_score=m.away_score and not secondary_dispute)
    or (c.feeds_agree is false and not exists (select from public.match_score_observations
        where match_id=m.id and observed_at=c.updated_at and secondary_dispute))
  then raise exception 'Missing current result observation or fixture identity changed for %',m.id; end if;

  insert into public.matches as current_match
    (id, league_id, season, home_team_id, away_team_id, home_score, away_score,
     kickoff_at, status, importance_score)
    values (m.id, m.league_id, m.season, m.home_team_id, m.away_team_id,
            m.home_score, m.away_score, m.kickoff_at, 'finished', m.importance_score)
  on conflict (id) do update set
    season = excluded.season, home_score = excluded.home_score, away_score = excluded.away_score,
    kickoff_at = excluded.kickoff_at, status = excluded.status, importance_score = excluded.importance_score
  where current_match.league_id = excluded.league_id
    and current_match.home_team_id = excluded.home_team_id
    and current_match.away_team_id = excluded.away_team_id
    and (current_match.season is null or current_match.season = excluded.season);
  if not found then raise exception 'Fixture identity changed for %', m.id; end if;

  select * into previous from public.match_context where match_id = m.id;
  if previous.updated_at > c.updated_at then
    raise exception 'A newer ingest already stored %', m.id;
  end if;
  -- A blank optional timeline on a later nil-nil must not delete a known
  -- sequence of cards, substitutions or changes to the original score.
  if jsonb_array_length(p_events) = 0 and exists (
    select from public.match_events where match_id = m.id
  ) then
    raise exception 'Empty replay would erase the timeline for %', m.id;
  end if;
  -- Even a non-empty replay can be incomplete. Losing an earlier substitution
  -- would credit all saves to the starting keeper. Compare each side and kind,
  -- allowing old duplicates to collapse. A reduced goal count needs an
  -- independently confirmed correction. Resolve other reductions by review.
  if exists (
    with recorded as (
      select team_id, type, count(distinct (to_jsonb(e) - 'id' - 'created_at')) as n
      from public.match_events e where match_id = m.id
      group by team_id, type
    ), replacement as (
      select team_id, type, count(*) as n
      from jsonb_populate_recordset(null::public.match_events, p_events)
      group by team_id, type
    )
    select from recorded r left join replacement i using(team_id, type)
    where r.n > coalesce(i.n, 0) and
      (r.type not in ('goal', 'penalty_goal', 'own_goal') or c.feeds_agree is not true)
  ) then
    raise exception 'Incomplete replay would shorten the timeline for %', m.id;
  end if;
  -- A missing second feed cannot clear an earlier disagreement.
  if previous.feeds_agree is false and c.feeds_agree is null then
    raise exception 'Unresolved score disagreement for %', m.id;
  end if;

  insert into public.players(id, name, team_id)
    select p.id, p.name, p.team_id from jsonb_populate_recordset(null::public.players, p_players) p
    order by p.id
    on conflict (id) do update set name = excluded.name, team_id = excluded.team_id;

  -- Preserve IDs referenced by evidence and live commentary on identical
  -- replays. Replace only changed provider events. Old duplicates collapse to
  -- one. Unexpected sources or a partial replacement fail the final count.
  with stored as (
    select id, to_jsonb(e) - 'id' - 'created_at' as body,
      row_number() over (partition by to_jsonb(e) - 'id' - 'created_at' order by created_at, id) as n
    from public.match_events e where match_id = m.id and source = 'api-football'
  )
  delete from public.match_events e using stored
    where e.id = stored.id and (stored.n > 1 or not exists (
      select from jsonb_array_elements(p_events) incoming where incoming = stored.body
    ));
  insert into public.match_events
    (match_id, minute, added_time, type, team_id, player_id, player_name, assist_player_id, detail, source)
    select m.id, e.minute, e.added_time, e.type, e.team_id, e.player_id, e.player_name,
      e.assist_player_id, e.detail, 'api-football'
    from jsonb_populate_recordset(null::public.match_events, p_events) e
    where not exists (
      select from public.match_events old where old.match_id = m.id
        and to_jsonb(old) - 'id' - 'created_at' = to_jsonb(e) - 'id' - 'created_at'
    );
  select count(*) into event_count from public.match_events where match_id = m.id;
  if event_count <> jsonb_array_length(p_events) then
    raise exception 'Unexpected stored event count for %', m.id;
  end if;

  -- Missing fields in a later feed must never erase earlier measurements.
  if p_stats is not null then
    insert into public.match_stats as prior
      (match_id, source, home_xg, away_xg, home_possession, away_possession,
       home_shots, away_shots, home_sot, away_sot, home_corners, away_corners,
       home_blocked, away_blocked, home_saves, away_saves, home_fouls, away_fouls,
       home_offsides, away_offsides, home_shots_inside_box, away_shots_inside_box,
       home_shots_outside_box, away_shots_outside_box)
      values (m.id, 'api-football', s.home_xg, s.away_xg, s.home_possession, s.away_possession,
       s.home_shots, s.away_shots, s.home_sot, s.away_sot, s.home_corners, s.away_corners,
       s.home_blocked, s.away_blocked, s.home_saves, s.away_saves, s.home_fouls, s.away_fouls,
       s.home_offsides, s.away_offsides, s.home_shots_inside_box, s.away_shots_inside_box,
       s.home_shots_outside_box, s.away_shots_outside_box)
    on conflict (match_id) do update set
      updated_at = now(), source = excluded.source,
      home_xg = coalesce(excluded.home_xg, prior.home_xg),
      away_xg = coalesce(excluded.away_xg, prior.away_xg),
      home_possession = coalesce(excluded.home_possession, prior.home_possession),
      away_possession = coalesce(excluded.away_possession, prior.away_possession),
      home_shots = coalesce(excluded.home_shots, prior.home_shots),
      away_shots = coalesce(excluded.away_shots, prior.away_shots),
      home_sot = coalesce(excluded.home_sot, prior.home_sot),
      away_sot = coalesce(excluded.away_sot, prior.away_sot),
      home_corners = coalesce(excluded.home_corners, prior.home_corners),
      away_corners = coalesce(excluded.away_corners, prior.away_corners),
      home_blocked = coalesce(excluded.home_blocked, prior.home_blocked),
      away_blocked = coalesce(excluded.away_blocked, prior.away_blocked),
      home_saves = coalesce(excluded.home_saves, prior.home_saves),
      away_saves = coalesce(excluded.away_saves, prior.away_saves),
      home_fouls = coalesce(excluded.home_fouls, prior.home_fouls),
      away_fouls = coalesce(excluded.away_fouls, prior.away_fouls),
      home_offsides = coalesce(excluded.home_offsides, prior.home_offsides),
      away_offsides = coalesce(excluded.away_offsides, prior.away_offsides),
      home_shots_inside_box = coalesce(excluded.home_shots_inside_box, prior.home_shots_inside_box),
      away_shots_inside_box = coalesce(excluded.away_shots_inside_box, prior.away_shots_inside_box),
      home_shots_outside_box = coalesce(excluded.home_shots_outside_box, prior.home_shots_outside_box),
      away_shots_outside_box = coalesce(excluded.away_shots_outside_box, prior.away_shots_outside_box);
  end if;

  insert into public.match_context as old_context
    (match_id, matchday, home_gk_name, away_gk_name, home_gk_subbed, away_gk_subbed,
     feeds_agree, crosscheck_src, source, updated_at)
    values (m.id, c.matchday, c.home_gk_name, c.away_gk_name, c.home_gk_subbed, c.away_gk_subbed,
            c.feeds_agree, c.crosscheck_src, 'api-football', c.updated_at)
  on conflict (match_id) do update set
    matchday = coalesce(excluded.matchday, old_context.matchday),
    home_gk_name = excluded.home_gk_name, away_gk_name = excluded.away_gk_name,
    home_gk_subbed = excluded.home_gk_subbed, away_gk_subbed = excluded.away_gk_subbed,
    feeds_agree = excluded.feeds_agree, crosscheck_src = excluded.crosscheck_src,
    source = excluded.source, updated_at = excluded.updated_at;
  return event_count;
end;
$$;
revoke all on function public.store_finished_match(jsonb,jsonb,jsonb,jsonb,jsonb)
  from public, anon, authenticated;
grant execute on function public.store_finished_match(jsonb,jsonb,jsonb,jsonb,jsonb)
  to service_role;
commit;
