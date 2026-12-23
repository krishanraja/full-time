-- Keep a released show tied to the source, model, numbers and rights
-- record that were reviewed. A change is a reason to review again even
-- if the new rights label suggests broader use.
begin;

create table public.match_estimate_changes (
  id uuid primary key default gen_random_uuid(),
  match_id text not null,
  source_id text not null,
  changed_at timestamptz not null default statement_timestamp(),
  intake_at timestamptz,
  previous_values jsonb not null,
  incoming_values jsonb,
  held_drops uuid[] not null check (cardinality(held_drops)>0),
  held_episodes uuid[] not null
);
create index match_estimate_changes_lookup on public.match_estimate_changes(match_id,source_id,intake_at);
alter table public.match_estimate_changes enable row level security;
revoke all on public.match_estimate_changes from public,anon,authenticated,service_role;
grant select,insert on public.match_estimate_changes to service_role;

create function public.hold_changed_estimate() returns trigger
language plpgsql security invoker set search_path='' as $$
declare
  held_days uuid[];
  held_clips uuid[];
  replacement jsonb;
  started timestamptz;
begin
  if tg_op='UPDATE' then
    if (old.match_id,old.source_id,btrim(old.model),old.rights_basis,old.home_xg,old.away_xg)
      is not distinct from
       (new.match_id,new.source_id,btrim(new.model),new.rights_basis,new.home_xg,new.away_xg)
    then return new; end if;
    if new.collected_at is distinct from old.collected_at then
      started:=new.collected_at;
    else
      -- A direct source correction must not be lost to a request already in flight.
      new.collected_at:=statement_timestamp();
    end if;
    replacement:=to_jsonb(new);
  end if;

  -- Intake locks the day first. An independent edit must not silently
  -- skip a draft being published or deadlock against its source lock.
  perform from public.daily_drops d where exists (
    select from public.evidence_packs p where p.drop_id=d.id and p.match_id=old.match_id
  ) order by d.id for update nowait;
  with withdrawn as (
    update public.daily_drops d set status='quarantined'
      where d.status='published' and exists (
        select from public.evidence_packs p
        cross join lateral jsonb_array_elements(p.derivations) item
        where p.drop_id=d.id and p.match_id=old.match_id
          and (p.id=d.review_pack_id or d.review_pack_id is null)
          and (item->'estimateSource'->>'id'=old.source_id or item->>'id' in (
            'estimate.'||old.source_id||'_home_xg', 'estimate.'||old.source_id||'_away_xg'))
      ) returning d.id
  ) select array(select id from withdrawn order by id) into held_days;
  if cardinality(held_days)=0 then
    if tg_op='DELETE' then return old; end if;
    return new;
  end if;
  with withdrawn as (
    update public.episodes set status='held' where match_id=old.match_id and status='published'
      returning id
  ) select array(select id from withdrawn order by id) into held_clips;
  insert into public.match_estimate_changes
    (match_id,source_id,intake_at,previous_values,incoming_values,held_drops,held_episodes)
    values (old.match_id,old.source_id,started,to_jsonb(old),replacement,held_days,held_clips);
  if tg_op='DELETE' then return old; end if;
  return new;
end;
$$;
revoke all on function public.hold_changed_estimate() from public,anon,authenticated;
create trigger on_estimate_revision before update or delete on public.source_match_estimates
  for each row execute function public.hold_changed_estimate();

-- A delayed source response cannot replace a later observation or an
-- intervening manual correction. Return the incident in the same commit.
create function public.store_match_estimate(p_estimate jsonb, p_started_at timestamptz)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare
  incoming public.source_match_estimates := jsonb_populate_record(null::public.source_match_estimates,p_estimate);
  prior public.source_match_estimates;
  held integer;
begin
  if p_started_at is null or incoming.match_id is null
    or nullif(btrim(incoming.source_id),'') is null or nullif(btrim(incoming.model),'') is null
    or incoming.rights_basis is null or (incoming.home_xg is null and incoming.away_xg is null)
    or incoming.home_xg<0 or incoming.away_xg<0
    or incoming.home_xg='NaN'::numeric or incoming.away_xg='NaN'::numeric
  then raise exception 'Missing or invalid source estimate'; end if;
  perform pg_advisory_xact_lock(hashtextextended('ingest:'||incoming.match_id,0));
  perform from public.daily_drops d where exists (
    select from public.evidence_packs p where p.drop_id=d.id and p.match_id=incoming.match_id
  ) order by d.id for update;
  if not exists (select from public.match_context where match_id=incoming.match_id
       and updated_at=p_started_at)
    or exists (select from public.match_score_observations where match_id=incoming.match_id
       and observed_at>p_started_at)
    or exists (select from public.match_timeline_conflicts where match_id=incoming.match_id
       and observed_at>=p_started_at)
    or exists (select from public.match_estimate_changes where match_id=incoming.match_id
       and source_id=incoming.source_id and changed_at>p_started_at and intake_at is null)
  then raise exception 'Source estimate has no current match receipt'; end if;
  select * into prior from public.source_match_estimates
    where match_id=incoming.match_id and source_id=incoming.source_id for update;
  if found then
    if prior.collected_at>p_started_at then raise exception 'Newer source estimate already stored'; end if;
    if (btrim(incoming.model),incoming.rights_basis)=(btrim(prior.model),prior.rights_basis) then
      incoming.home_xg:=coalesce(incoming.home_xg,prior.home_xg);
      incoming.away_xg:=coalesce(incoming.away_xg,prior.away_xg);
    end if;
    if prior.collected_at=p_started_at and
      (btrim(prior.model),prior.rights_basis,prior.home_xg,prior.away_xg)
        is distinct from
      (btrim(incoming.model),incoming.rights_basis,incoming.home_xg,incoming.away_xg)
    then raise exception 'Conflicting estimate for the same intake'; end if;
    update public.source_match_estimates set model=btrim(incoming.model),rights_basis=incoming.rights_basis,
      home_xg=incoming.home_xg,away_xg=incoming.away_xg,collected_at=p_started_at
      where match_id=incoming.match_id and source_id=incoming.source_id;
  else
    insert into public.source_match_estimates
      (match_id,source_id,model,rights_basis,home_xg,away_xg,collected_at)
      values (incoming.match_id,incoming.source_id,btrim(incoming.model),incoming.rights_basis,
              incoming.home_xg,incoming.away_xg,p_started_at);
  end if;
  select coalesce(sum(cardinality(held_drops)+cardinality(held_episodes)),0) into held
    from public.match_estimate_changes where match_id=incoming.match_id
      and source_id=incoming.source_id and intake_at=p_started_at;
  return jsonb_build_object('match',incoming.match_id,'source',incoming.source_id,'held',held);
end;
$$;
revoke all on function public.store_match_estimate(jsonb,timestamptz) from public,anon,authenticated;
grant execute on function public.store_match_estimate(jsonb,timestamptz) to service_role;
commit;
