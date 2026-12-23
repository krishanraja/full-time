-- A finished private take cannot be retired as an interrupted job. Preserve
-- its decision separately before an operator allows fresh editorial work.
create table public.superseded_reviews (
  revision uuid primary key,
  drop_id uuid not null references public.daily_drops(id),
  run_id uuid not null references public.editorial_runs(id),
  pack_id uuid not null references public.evidence_packs(id),
  previous_hash text not null check (previous_hash ~ '^[0-9a-f]{64}$'),
  next_hash text not null check (next_hash ~ '^[0-9a-f]{64}$' and next_hash <> previous_hash),
  previous_source text not null,
  next_source text not null check (next_source <> previous_source),
  report jsonb not null,
  editions jsonb not null,
  reviews jsonb not null,
  recorded_at timestamptz not null default statement_timestamp()
);
alter table public.superseded_reviews enable row level security;
revoke all on public.superseded_reviews from public,anon,authenticated,service_role;
grant select,insert on public.superseded_reviews to service_role;

-- Corroborate the application-level pack comparison with a database read.
-- Ignore collection timestamps. Neither a read failure, a different writer
-- configuration nor a newer build alone establishes a corrected source.
create function public.listening_source_hash(target_pack_id uuid)
returns text language sql stable security invoker set search_path = '' set timezone='UTC' as $$
  select encode(sha256(convert_to(jsonb_build_object(
    'match', jsonb_build_array(m.league_id,l.name,m.season,m.kickoff_at,m.home_team_id,
      home.name,m.away_team_id,away.name,m.home_score,m.away_score),
    'context',to_jsonb(c) - array['updated_at','crosscheck_src','source'],
    'stats',to_jsonb(s) - 'updated_at',
    'events',(select jsonb_agg(jsonb_build_array(e.id,e.type,e.minute,e.added_time,
      e.team_id,e.player_name,e.detail,e.source,a.name) order by e.id)
      from public.match_events e left join public.players a on a.id=e.assist_player_id
      where e.match_id=m.id),
    'estimates',(select jsonb_agg(to_jsonb(x)-'collected_at' order by x.source_id)
      from public.source_match_estimates x where x.match_id=m.id),
    'prior',(select jsonb_agg(jsonb_build_array(b.kickoff_at,b.home_team_id,b.away_team_id,
        b.home_score,b.away_score,bc.feeds_agree) order by b.id)
      from public.matches b left join public.match_context bc on bc.match_id=b.id
      where b.league_id=m.league_id and b.season=m.season and b.status='finished'
        and b.kickoff_at>=m.kickoff_at-interval '60 days' and b.kickoff_at<m.kickoff_at
        and (b.home_team_id in (m.home_team_id,m.away_team_id)
          or b.away_team_id in (m.home_team_id,m.away_team_id))),
    'meetings',(select jsonb_agg(h.meetings order by h.id) from public.h2h_cache h
      where h.league_id=m.league_id and h.season=m.season
        and h.team_a_id in (m.home_team_id,m.away_team_id)
        and h.team_b_id in (m.home_team_id,m.away_team_id)),
    'standings',(select jsonb_build_array(t.captured_at,t.rows) from public.standings_snapshots t
      where t.league_id=m.league_id and t.season=m.season and t.captured_at>=m.kickoff_at
        and t.captured_at<((d.coverage_date+1)+time '12:00') at time zone 'Europe/London'
      order by t.captured_at limit 1)
  )::text,'UTF8')),'hex')
  from public.evidence_packs p
  join public.daily_drops d on d.id=p.drop_id
  join public.matches m on m.id=p.match_id
  join public.leagues l on l.id=m.league_id
  join public.teams home on home.id=m.home_team_id
  join public.teams away on away.id=m.away_team_id
  join public.match_context c on c.match_id=m.id and c.feeds_agree is true
  left join public.match_stats s on s.match_id=m.id
  where p.id=target_pack_id and p.sealed_at is not null
    and m.status='finished' and m.league_id='af_39'
    and (m.kickoff_at at time zone 'Europe/London')::date=d.coverage_date;
$$;
revoke all on function public.listening_source_hash(uuid) from public,anon,authenticated;
grant execute on function public.listening_source_hash(uuid) to service_role;

-- Capture while scripts are stored, before recording starts. Do not
-- manufacture a baseline for a job that pre-dates the upgrade.
alter table public.editorial_runs add column draft_source_hash text;
create function public.stamp_editorial_source()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  new.draft_source_hash := null;
  if new.mode='publication' and new.draft_revision is not null then
    select public.listening_source_hash(d.review_pack_id) into new.draft_source_hash
      from public.daily_drops d where d.coverage_date=new.coverage_date
        and d.editorial_revision=new.draft_revision and d.published_at is null;
  end if;
  return new;
end;
$$;
revoke all on function public.stamp_editorial_source() from public,anon,authenticated;
create trigger stamp_editorial_source before update of draft_revision on public.editorial_runs
  for each row when (old.draft_revision is distinct from new.draft_revision)
  execute function public.stamp_editorial_source();

-- The protected operator has inspected the original and replacement packs.
-- This can only quarantine an unpublished review. No new job is queued.
create function public.supersede_listening_review(
  target_run_id uuid, target_drop_id uuid, target_revision uuid,
  previous_hash text, next_hash text, next_source text
) returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  d public.daily_drops;
  r public.editorial_runs;
  p public.evidence_packs;
  decision jsonb;
  at_time timestamptz := statement_timestamp();
begin
  select * into strict d from public.daily_drops where id=target_drop_id
    and editorial_revision=target_revision and publication_requested and published_at is null
    for update;
  select * into strict r from public.editorial_runs where id=target_run_id
    and coverage_date=d.coverage_date and mode='publication' and draft_revision=target_revision
    for update;
  if d.status='quarantined' and r.status='quarantined' and exists (
    select from public.superseded_reviews a where a.revision=target_revision and a.drop_id=d.id
      and a.run_id=r.id and a.previous_hash=$4 and a.next_hash=$5 and a.next_source=$6
  ) then return target_revision; end if;

  if d.status<>'approved' or r.status<>'narration_review' or r.draft_source_hash is null
    or r.promise_checks is distinct from d.promise_checks
    or r.promise_checks->'passed' is distinct from 'true'::jsonb
    or r.promise_checks->>'revision' is distinct from target_revision::text
    then raise exception 'Expected one completed private listening review'; end if;
  select * into strict p from public.evidence_packs
    where id=d.review_pack_id and drop_id=d.id and match_id=r.match_id
      and sealed_at is not null and content_hash=previous_hash;
  perform from public.matches where id=p.match_id for update;
  perform from public.match_context where match_id=p.match_id for share;
  perform from public.match_events where match_id=p.match_id order by id for share;
  perform from public.match_stats where match_id=p.match_id for share;
  perform from public.source_match_estimates where match_id=p.match_id order by source_id for share;
  perform from public.pundit_variants where drop_id=d.id order by id for update;
  perform from public.audio_reviews where reviewed_revision=target_revision order by id for share;
  if (select count(*) from public.pundit_variants where drop_id=d.id
    and editorial_revision=target_revision and status<>'published' and published_at is null)<>6
    or next_source is null or next_source=r.draft_source_hash
    or public.listening_source_hash(p.id) is distinct from next_source
    then raise exception 'No confirmed change for this exact revision'; end if;

  -- Keep the old scripts, private object identities and verdicts available
  -- after the active slots are reused. Do not archive tokens or reviewer data.
  insert into public.superseded_reviews(revision,drop_id,run_id,pack_id,
    previous_hash,next_hash,previous_source,next_source,report,editions,reviews)
  values (target_revision,d.id,r.id,p.id,previous_hash,next_hash,r.draft_source_hash,next_source,
    r.promise_checks,
    (select jsonb_agg((to_jsonb(v)-'production_token') || jsonb_build_object(
      'checks',(select jsonb_agg(to_jsonb(h) order by h.id) from public.harness_runs h
        where h.variant_id=v.id)) order by v.id) from public.pundit_variants v
      where v.drop_id=d.id and v.editorial_revision=target_revision),
    coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'variantId',a.variant_id,
      'approved',a.approved,'digest',a.reviewed_edition_sha256) order by a.id)
      from public.audio_reviews a where a.reviewed_revision=target_revision),'[]'::jsonb));
  decision := jsonb_build_object(
    'revision',target_revision,'dropId',d.id,'passed',false,'spend',r.promise_checks->'spend',
    'recovery',jsonb_build_object('action','supersede','at',at_time,'nextHash',next_hash)
  );
  update public.pundit_variants set status='quarantined'
    where drop_id=d.id and editorial_revision=target_revision and status='approved';
  update public.daily_drops set status='quarantined',approved_at=null,
    promise_checked_at=at_time,promise_checks=decision where id=d.id;
  update public.editorial_runs set status='quarantined',finished_at=at_time,
    claim_token=null,promise_checks=decision,failure='Operator retired a changed evidence pack.'
    where id=r.id;
  return target_revision;
end;
$$;
revoke all on function public.supersede_listening_review(uuid,uuid,uuid,text,text,text)
  from public,anon,authenticated;
grant execute on function public.supersede_listening_review(uuid,uuid,uuid,text,text,text)
  to service_role;
