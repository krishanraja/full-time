-- A scheduled run and a recovery can start in the same millisecond. The
-- primary key identifies an attempt. The date/start index still orders them.
begin;
alter table public.ingest_runs
  drop constraint if exists ingest_runs_coverage_date_uniq,
  add column if not exists http_status integer check (http_status between 100 and 599),
  add column if not exists request_id text;

-- Preserve displaced counts for operator review. Store just the two
-- normalized measurement rows, never a raw provider response.
create table public.match_stat_holds (
  match_id text not null,
  observed_at timestamptz not null,
  withheld text[] not null,
  previous_values jsonb not null,
  incoming_values jsonb not null,
  primary key (match_id, observed_at)
);
alter table public.match_stat_holds enable row level security;
revoke all on public.match_stat_holds from public, anon, authenticated, service_role;
grant select, insert on public.match_stat_holds to service_role;

-- A corrected scorer, clock or measurement may invalidate a release
-- even when the independently verified score has not changed. The
-- reviewed pack remains sealed. Retain the previous keeper only across
-- an unavailable lineup, solely for comparison with a later correction.
create table public.match_detail_changes (
  match_id text not null,
  observed_at timestamptz not null,
  changed text[] not null,
  held_drops uuid[] not null,
  held_episodes uuid[] not null,
  prior_home_keeper jsonb,
  prior_away_keeper jsonb,
  check (cardinality(held_drops)+cardinality(held_episodes)>0
    or prior_home_keeper is not null or prior_away_keeper is not null),
  primary key (match_id,observed_at)
);
alter table public.match_detail_changes enable row level security;
revoke all on public.match_detail_changes from public, anon, authenticated, service_role;
grant select, insert on public.match_detail_changes to service_role;

-- A shortened replay with new facts is not a replacement. Keep both
-- normalized lists private so a later complete replay can be compared.
create table public.match_timeline_conflicts (
  match_id text not null,
  observed_at timestamptz not null,
  previous_events jsonb not null,
  incoming_events jsonb not null,
  held_drops uuid[] not null,
  held_episodes uuid[] not null,
  primary key (match_id, observed_at)
);
alter table public.match_timeline_conflicts enable row level security;
revoke all on public.match_timeline_conflicts from public, anon, authenticated, service_role;
grant select, insert on public.match_timeline_conflicts to service_role;

-- One transaction per finished fixture. Never use several HTTP calls to
-- replace the same match's events. The parent upsert serialises concurrent
-- writers for this ID and rolls back along with every dependent write.
create or replace function public.store_finished_match(
  p_match jsonb, p_players jsonb, p_events jsonb, p_stats jsonb, p_context jsonb
) returns jsonb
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
  withheld text[] := '{}';
  changed text[] := '{}';
  held_days uuid[] := '{}';
  held_clips uuid[] := '{}';
  prior_home jsonb;
  prior_away jsonb;
  held integer;
  old_events jsonb;
  old_kickoff timestamptz;
begin
  if m.id is null or m.league_id is distinct from 'af_39' or m.season is null
    or m.home_team_id is not distinct from m.away_team_id
    or c.match_id is distinct from m.id or c.updated_at is null
    or (p_stats is not null and s.match_id is distinct from m.id)
    or jsonb_typeof(p_events) is distinct from 'array'
    or jsonb_typeof(p_players) is distinct from 'array' then
    raise exception 'Invalid match snapshot';
  end if;

  -- Compare only the columns we actually store. A missing optional key
  -- and an explicit null must keep the same evidence reference.
  select coalesce(jsonb_agg(to_jsonb(e) - 'id' - 'created_at'),'[]'::jsonb)
    into p_events from jsonb_populate_recordset(null::public.match_events, p_events) e;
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

  -- Match the publication and score-dispute lock order. A review
  -- committing first must be included in the same transaction's hold.
  perform from public.daily_drops d where exists (
    select from public.evidence_packs p where p.drop_id=d.id and p.match_id=m.id
  ) order by d.id for update;
  select kickoff_at into old_kickoff from public.matches where id=m.id for update;
  select * into previous from public.match_context where match_id = m.id;
  if previous.updated_at > c.updated_at then
    raise exception 'A newer ingest already stored %', m.id;
  end if;
  -- Return the same refusal after a lost reply. Only a later attempt
  -- with a complete, independently checked timeline can lift the veto.
  select cardinality(held_drops)+cardinality(held_episodes) into held
    from public.match_timeline_conflicts where match_id=m.id and observed_at=c.updated_at;
  if found then
    return jsonb_build_object('rejected','partial_events','held',held);
  end if;
  -- Compare sets, not arrival order, row timestamps or count alone.
  select coalesce(jsonb_agg(to_jsonb(e) - 'id' - 'created_at'),'[]'::jsonb)
    into old_events from public.match_events e where match_id=m.id;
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
    if old_events @> p_events then
      raise exception 'Incomplete replay would shorten the timeline for %', m.id;
    end if;
    -- A previous substitution can be missing in the very response which
    -- corrects a scorer. Commit the conflict and withdrawal, never the
    -- replacement. Raising here would roll both safety actions back.
    insert into public.match_context(match_id,feeds_agree,crosscheck_src,updated_at)
      values (m.id,false,'api-football:partial-events',c.updated_at)
      on conflict (match_id) do update set feeds_agree=false,
        crosscheck_src=excluded.crosscheck_src, updated_at=excluded.updated_at;
    with withdrawn as (
      update public.daily_drops d set status='quarantined'
      where d.status='published' and exists (
        select from public.evidence_packs p where p.drop_id=d.id and p.match_id=m.id
      ) returning d.id
    ) select array(select id from withdrawn order by id) into held_days;
    with withdrawn as (
      update public.episodes set status='held' where match_id=m.id and status='published'
      returning id
    ) select array(select id from withdrawn order by id) into held_clips;
    insert into public.match_timeline_conflicts values
      (m.id,c.updated_at,old_events,p_events,held_days,held_clips);
    return jsonb_build_object('rejected','partial_events',
      'held',cardinality(held_days)+cardinality(held_clips));
  end if;
  -- A missing second feed cannot clear an earlier disagreement.
  if previous.feeds_agree is false and c.feeds_agree is null then
    raise exception 'Unresolved score disagreement for %', m.id;
  end if;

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

  if not (old_events @> p_events and p_events @> old_events) then
    changed:=array_append(changed,'events');
  end if;
  if old_kickoff is not null and old_kickoff<>m.kickoff_at then
    changed:=array_append(changed,'kickoff');
  end if;
  if previous.matchday<>c.matchday then
    changed:=array_append(changed,'matchday');
  end if;
  -- A gap is not a correction. Keep the current public name null,
  -- and never feed these comparison values into future evidence.
  if previous.home_gk_name is not null then
    prior_home:=jsonb_build_array(previous.home_gk_name,previous.home_gk_subbed);
  elsif c.home_gk_name is not null then
    select prior_home_keeper into prior_home from public.match_detail_changes
      where match_id=m.id and prior_home_keeper is not null order by observed_at desc limit 1;
  end if;
  if previous.away_gk_name is not null then
    prior_away:=jsonb_build_array(previous.away_gk_name,previous.away_gk_subbed);
  elsif c.away_gk_name is not null then
    select prior_away_keeper into prior_away from public.match_detail_changes
      where match_id=m.id and prior_away_keeper is not null order by observed_at desc limit 1;
  end if;
  if (c.home_gk_name is not null and prior_home<>jsonb_build_array(c.home_gk_name,c.home_gk_subbed))
    or (c.away_gk_name is not null and prior_away<>jsonb_build_array(c.away_gk_name,c.away_gk_subbed))
  then changed:=array_append(changed,'keeper'); end if;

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

  -- An omitted field keeps its last value until the provider changes
  -- another member of its group. Never make up a new breakdown from an
  -- earlier total. Keep unrelated values, including previous xG.
  if p_stats is not null then
    declare
      earlier jsonb;
      incoming jsonb := jsonb_strip_nulls(to_jsonb(s));
      merged jsonb;
      club text;
      group_name text;
      home_percent bigint;
      away_percent bigint;
      fields text[];
      total bigint;
      on_target bigint;
      blocked bigint;
      inside bigint;
      outside bigint;
      invalid boolean;
    begin
      select jsonb_strip_nulls(to_jsonb(st)) into earlier
        from public.match_stats st where st.match_id=m.id for update;
      earlier:=coalesce(earlier,'{}'::jsonb);
      merged:=earlier || incoming;
      foreach club in array array['home','away','possession'] loop
        group_name:=case when club='possession' then club else club||'_shots' end;
        if club='possession' then
          fields:=array['home_possession','away_possession'];
        else
          fields:=array[club||'_shots',club||'_sot',club||'_blocked',
                        club||'_shots_inside_box',club||'_shots_outside_box'];
        end if;

        if exists (select from unnest(fields) k
            where incoming ? k and earlier ? k and incoming->k <> earlier->k)
          and exists (select from unnest(fields) k where earlier ? k and not (incoming ? k))
        then
          merged:=(merged - fields) || (select coalesce(jsonb_object_agg(k,incoming->k),'{}')
            from unnest(fields) k where incoming ? k);
          withheld:=array_append(withheld,group_name);
        end if;

        -- Mirror measurement-integrity.ts at the write boundary.
        if club='possession' then
          home_percent:=(merged->>'home_possession')::bigint;
          away_percent:=(merged->>'away_possession')::bigint;
          invalid:=home_percent not between 0 and 100 or away_percent not between 0 and 100
            or abs(home_percent+away_percent-100)>1;
        else
          inside:=(merged->>(club||'_shots_inside_box'))::bigint;
          outside:=(merged->>(club||'_shots_outside_box'))::bigint;
          total:=coalesce((merged->>(club||'_shots'))::bigint,inside+outside);
          on_target:=(merged->>(club||'_sot'))::bigint;
          blocked:=(merged->>(club||'_blocked'))::bigint;
          invalid:=least(total,inside,outside,on_target,blocked)<0
            or greatest(inside,outside,on_target,blocked)>total or inside+outside<>total
            or on_target+blocked>total;
        end if;
        if invalid then
          merged:=merged-fields;
          withheld:=array_append(withheld,group_name);
        end if;
      end loop;
      if cardinality(withheld)>0 then
        withheld:=array(select distinct value from unnest(withheld) value order by value);
        insert into public.match_stat_holds(match_id,observed_at,withheld,previous_values,incoming_values)
          values (m.id,c.updated_at,withheld,earlier,incoming)
          on conflict (match_id,observed_at) do nothing;
      end if;
      -- Adding a previously absent optional measurement does not
      -- contradict earlier coverage. A changed or retracted value can.
      if not (merged @> (earlier - 'source' - 'updated_at')) then
        changed:=array_append(changed,'statistics');
      end if;
      s:=jsonb_populate_record(null::public.match_stats,merged);
    end;
    insert into public.match_stats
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
      home_xg = excluded.home_xg,
      away_xg = excluded.away_xg,
      home_possession = excluded.home_possession,
      away_possession = excluded.away_possession,
      home_shots = excluded.home_shots,
      away_shots = excluded.away_shots,
      home_sot = excluded.home_sot,
      away_sot = excluded.away_sot,
      home_corners = excluded.home_corners,
      away_corners = excluded.away_corners,
      home_blocked = excluded.home_blocked,
      away_blocked = excluded.away_blocked,
      home_saves = excluded.home_saves,
      away_saves = excluded.away_saves,
      home_fouls = excluded.home_fouls,
      away_fouls = excluded.away_fouls,
      home_offsides = excluded.home_offsides,
      away_offsides = excluded.away_offsides,
      home_shots_inside_box = excluded.home_shots_inside_box,
      away_shots_inside_box = excluded.away_shots_inside_box,
      home_shots_outside_box = excluded.home_shots_outside_box,
      away_shots_outside_box = excluded.away_shots_outside_box;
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
  if cardinality(changed)>0 then
    with withdrawn as (
      update public.daily_drops d set status='quarantined'
      where d.status='published' and exists (
        select from public.evidence_packs p where p.drop_id=d.id and p.match_id=m.id
      ) returning d.id
    ) select array(select id from withdrawn order by id) into held_days;
    with withdrawn as (
      update public.episodes set status='held' where match_id=m.id and status='published'
      returning id
    ) select array(select id from withdrawn order by id) into held_clips;
  end if;
  if c.home_gk_name is not null then prior_home:=null; end if;
  if c.away_gk_name is not null then prior_away:=null; end if;
  if cardinality(held_days)+cardinality(held_clips)>0
    or prior_home is not null or prior_away is not null then
    insert into public.match_detail_changes values
      (m.id,c.updated_at,changed,held_days,held_clips,prior_home,prior_away);
  end if;
  -- A retried call after a lost reply reports the same incident.
  select cardinality(held_drops)+cardinality(held_episodes) into held
    from public.match_detail_changes where match_id=m.id and observed_at=c.updated_at;
  return jsonb_build_object('events',event_count,'withheld',withheld,'held',coalesce(held,0));
end;
$$;
revoke all on function public.store_finished_match(jsonb,jsonb,jsonb,jsonb,jsonb)
  from public, anon, authenticated;
grant execute on function public.store_finished_match(jsonb,jsonb,jsonb,jsonb,jsonb)
  to service_role;
commit;
