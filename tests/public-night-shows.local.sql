-- Disposable migrated database only. Every row is synthetic and rolled back.
-- Ruling (Krish, 2026-12-27): a public night may go out with one to five
-- shows. This file checks the counts. The reviewed release suite then takes a
-- night of one and a night of five through to a listener.
begin;
do $check$
begin
  if (inet_server_addr() is not null and inet_server_addr() not in ('127.0.0.1', '::1'))
     or current_database() !~ '^ft(local|cycle|proof|edge)$' then
    raise exception 'Use an isolated local Full Time test database';
  end if;
end;
$check$;

insert into public.leagues(id,name,country) values('af_39','Premier League','England')
  on conflict do nothing;
insert into public.teams(id,name,short,league_id) values
  ('local_night_home','North Town','NTH','af_39'),('local_night_away','South City','STH','af_39');

-- One completed day with a sealed pack, one licensed claim and its own run.
create function pg_temp.open_night(day date, run_mode text)
returns table(drop_id uuid, pack_id uuid, claim_id uuid, run_id uuid, owner uuid)
language plpgsql as $$
declare
  fixture text := 'local_night_'||day;
begin
  drop_id := gen_random_uuid(); pack_id := gen_random_uuid(); claim_id := gen_random_uuid();
  insert into public.matches(id,league_id,home_team_id,away_team_id,home_score,away_score,kickoff_at,status)
    values(fixture,'af_39','local_night_home','local_night_away',1,0,day+time '15:00','finished');
  insert into public.daily_drops(id,coverage_date,status,harness_version)
    values(drop_id,day,'building','pundit-v1');
  insert into public.evidence_packs(id,drop_id,match_id,facts,provenance,content_hash,sealed_at)
    values(pack_id,drop_id,fixture,'[]','[]',encode(sha256(convert_to(fixture,'UTF8')),'hex'),now());
  insert into public.analysis_claims(id,evidence_pack_id,match_id,type,thesis,evidence_refs,confidence,status)
    values(claim_id,pack_id,fixture,'fact','North Town scored the only goal.','{match.home_score}',1,'licensed');
  select r.id,r.claim_token into strict run_id,owner
    from public.claim_editorial_run(fixture,day,run_mode,'pundit-v1','local-'||fixture) r;
  return next;
end;
$$;

create function pg_temp.scripts(pundits text[], claim_id uuid) returns jsonb language sql as $$
  select coalesce(jsonb_agg(jsonb_build_object('pundit_id',p,'spec_version',1,'title','Test',
    'description','Test','display_script','Test','spoken_script','Test','beat_outline','{}'::jsonb,
    'performance_plan','[]'::jsonb,'status','approved','harnesses','[]'::jsonb,
    'thesis',jsonb_build_object('selectedClaimIds',jsonb_build_array(claim_id)))),'[]'::jsonb)
  from unnest(pundits) p
$$;

do $counts$
declare
  -- The seventh name lets the count be tested apart from the duplicate check.
  names text[] := array['zen','gaffer','stats','romantic','doomer','banter','seventh'];
  endpoint text := 'public.store_editorial_draft(uuid,uuid,jsonb,numeric,boolean,uuid)';
  refusal constant text := 'One script per requested pundit is required';
  run_mode text;
  n integer;
  day date := '2026-11-10';
  night record;
  saved jsonb;
  accepted integer[];
  refused integer[];
begin
  if has_function_privilege('anon',endpoint,'execute')
     or has_function_privilege('authenticated',endpoint,'execute')
     or not has_function_privilege('service_role',endpoint,'execute') then
    raise exception 'Only the service may save a draft';
  end if;
  foreach run_mode in array array['publication','full_rehearsal'] loop
    accepted := '{}'; refused := '{}';
    for n in 0..7 loop
      day := day+1;
      select * into strict night from pg_temp.open_night(day,run_mode);
      begin
        saved := public.store_editorial_draft(night.drop_id,night.pack_id,
          pg_temp.scripts(names[1:n],night.claim_id),0.5,run_mode='publication',night.owner);
        if jsonb_array_length(saved->'variantIds')<>n
          or (select count(*) from public.pundit_variants v where v.drop_id=night.drop_id
              and v.editorial_revision=(saved->>'revision')::uuid)<>n
          or not exists (select from public.daily_drops d where d.id=night.drop_id
            and d.status='narration_review' and d.publication_requested=(run_mode='publication'))
          then raise exception 'A saved night of % is incomplete',n; end if;
        accepted := accepted||n;
      exception when raise_exception then
        if sqlerrm<>refusal then raise; end if;
        refused := refused||n;
      end;
    end loop;
    if accepted is distinct from array[1,2,3,4,5,6] or refused is distinct from array[0,7] then
      raise exception 'Mode % accepted % shows and refused %',run_mode,accepted,refused;
    end if;
  end loop;

  -- A smaller night still needs different AI Pundits, its own public run and
  -- a claim that belongs to its evidence.
  select * into strict night from pg_temp.open_night(day+1,'publication');
  begin
    perform public.store_editorial_draft(night.drop_id,night.pack_id,
      pg_temp.scripts(array['zen','zen'],night.claim_id),0.5,true,night.owner);
    raise exception 'The same AI Pundit was saved twice';
  exception when raise_exception then
    if sqlerrm<>refusal then raise; end if;
  end;
  begin
    perform public.store_editorial_draft(night.drop_id,night.pack_id,
      pg_temp.scripts(array['zen'],night.claim_id),0.5,true,null);
    raise exception 'A public draft was saved without a run';
  exception when raise_exception then
    if sqlerrm<>'An active editorial claim is required' then raise; end if;
  end;
  begin
    perform public.store_editorial_draft(night.drop_id,night.pack_id,
      pg_temp.scripts(array['zen'],gen_random_uuid()),0.5,true,night.owner);
    raise exception 'An unlicensed claim was saved';
  exception when raise_exception then
    if sqlerrm<>'A selected claim is not licensed against this pack' then raise; end if;
  end;
  select * into strict night from pg_temp.open_night(day+2,'full_rehearsal');
  begin
    perform public.store_editorial_draft(night.drop_id,night.pack_id,
      pg_temp.scripts(array['zen'],night.claim_id),0.5,true,night.owner);
    raise exception 'A private rehearsal was saved as a public night';
  exception when raise_exception then
    if sqlerrm<>'Editorial run has been superseded' then raise; end if;
  end;
end;
$counts$;

-- An operator can retire an interrupted night of one show. A night with no
-- show left, or with one already released, is still refused.
do $hold$
declare
  night record;
  saved jsonb;
  revision uuid;
  result text;
begin
  select * into strict night from pg_temp.open_night('2026-12-10','publication');
  saved := public.store_editorial_draft(night.drop_id,night.pack_id,
    pg_temp.scripts(array['zen','gaffer'],night.claim_id),0.5,true,night.owner);
  revision := (saved->>'revision')::uuid;
  update public.editorial_runs set status='failed',finished_at=now() where id=night.run_id;
  begin
    update public.pundit_variants v set status='published',published_at=now(),
      audio_url='https://example.invalid/test.mp3',audio_bytes=1,audio_duration_sec=1,
      share_image_url='https://example.invalid/test.png',transcript='Test',
      script_identity_verified=true,audio_quality_verified_at=now(),
      audio_quality=jsonb_build_object('passed',true,'revision',revision)
      where v.drop_id=night.drop_id and v.pundit_id='zen';
    perform public.resolve_recording_hold(night.drop_id,revision,night.run_id,'retire','{}');
    raise exception 'A released edition was retired as a draft';
  exception when raise_exception then
    if sqlerrm<>'The staged set changed' then raise; end if;
  end;
  begin
    delete from public.pundit_variants v where v.drop_id=night.drop_id;
    perform public.resolve_recording_hold(night.drop_id,revision,night.run_id,'retire','{}');
    raise exception 'An empty night was retired';
  exception when raise_exception then
    if sqlerrm<>'The staged set changed' then raise; end if;
  end;

  select * into strict night from pg_temp.open_night('2026-12-11','publication');
  saved := public.store_editorial_draft(night.drop_id,night.pack_id,
    pg_temp.scripts(array['zen'],night.claim_id),0.5,true,night.owner);
  revision := (saved->>'revision')::uuid;
  update public.editorial_runs set status='failed',finished_at=now() where id=night.run_id;
  result := public.resolve_recording_hold(night.drop_id,revision,night.run_id,'retire','{}');
  if result is distinct from 'quarantined'
     or (select array_agg(v.status) from public.pundit_variants v where v.drop_id=night.drop_id)
       is distinct from array['quarantined']
    then raise exception 'A night of one show could not be retired'; end if;
end;
$hold$;
rollback;
