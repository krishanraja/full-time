-- A voice audition, a private rehearsal and a listening decision are
-- different evidence. No historical decision is promoted into permission.
alter table public.audio_reviews
  add column reviewed_revision uuid,
  add column reviewed_edition_sha256 text check (reviewed_edition_sha256 ~ '^[0-9a-f]{64}$'),
  add column facts_confirmed boolean not null default false,
  add column editorial_confirmed boolean not null default false,
  add column rights_confirmed boolean not null default false,
  add column publication_authorized_at timestamptz;

-- Keep the legacy signature closed even for an old worker carrying a bearer.
create or replace function public.publish_daily_drop(target_drop_id uuid)
returns jsonb language plpgsql security invoker set search_path = '' as $$
begin
  raise exception 'Exact reviewed revision and listening decisions required';
end;
$$;

-- Read-only. Inspect this digest alongside the actual script, take, artwork,
-- evidence, editorial checks and permissions. Only the human review can
-- supply the decision. A later change to any of those inputs invalidates it.
create function public.edition_review_digest(target_variant_id uuid)
returns text language sql stable security invoker set search_path = '' set timezone='UTC' as $$
  select encode(sha256(convert_to(jsonb_build_object(
    'variant', to_jsonb(v) - array['status','published_at','updated_at','production_token'],
    'coverageDate', d.coverage_date, 'pack', p.content_hash,
    'voice', to_jsonb(vc) - 'updated_at',
    'match', to_jsonb(m) - 'importance_score',
    'context', to_jsonb(mc) - 'updated_at',
    'stats', to_jsonb(ms) - 'updated_at',
    'estimateSources', (select jsonb_agg(to_jsonb(src) - 'collected_at' order by src.source_id)
      from public.source_match_estimates src where src.match_id=m.id and exists (
        select from jsonb_array_elements(p.derivations) item
        where item->'estimateSource'->>'id'=src.source_id
      )),
    'events', (select jsonb_agg(to_jsonb(e) order by e.id) from public.match_events e where e.match_id=m.id),
    'claims', (select jsonb_agg(to_jsonb(c) order by c.id) from public.analysis_claims c
      where c.evidence_pack_id=p.id and (v.thesis->'selectedClaimIds') ? c.id::text),
    'checks', (select jsonb_agg(to_jsonb(h) order by h.id) from public.harness_runs h where h.variant_id=v.id)
  )::text,'UTF8')),'hex')
  from public.pundit_variants v
  join public.daily_drops d on d.id=v.drop_id and d.editorial_revision=v.editorial_revision
  join public.evidence_packs p on p.id=d.review_pack_id and p.drop_id=d.id and p.sealed_at is not null
  join public.matches m on m.id=p.match_id
  join public.match_context mc on mc.match_id=m.id
  left join public.match_stats ms on ms.match_id=m.id
  join public.voice_candidates vc on vc.id=v.voice_candidate_id
  where v.id=target_variant_id and v.audio_url is not null;
$$;
revoke all on function public.edition_review_digest(uuid) from public, anon, authenticated;
grant execute on function public.edition_review_digest(uuid) to service_role;

-- Close the run and make its private editions available for a decision
-- together. A durable retry after a lost reply can confirm this same hold.
create function public.queue_listening_review(
  target_drop_id uuid, target_revision uuid, target_run_id uuid,
  target_claim uuid, report jsonb
) returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  d public.daily_drops;
  run public.editorial_runs;
  feature text;
  checked_at timestamptz := statement_timestamp();
begin
  select * into strict d from public.daily_drops where id=target_drop_id for update;
  select * into strict run from public.editorial_runs where id=target_run_id
    and coverage_date=d.coverage_date and claim_token=target_claim and mode='publication'
    and draft_revision=target_revision for update;
  if target_revision is null or d.editorial_revision is distinct from target_revision
    or not d.publication_requested or report->'passed' is distinct from 'true'::jsonb
    or report->>'revision' is distinct from target_revision::text
    or coalesce(jsonb_array_length(report->'publishing'),0) not between 1 and 6
    then raise exception 'Invalid production decision'; end if;
  if d.status='approved' and run.status='narration_review'
     and d.promise_checks=report and run.promise_checks=report then return d.id; end if;
  if d.status<>'narration_review' or run.status<>'running' or d.published_at is not null then
    raise exception 'The run or edition has changed';
  end if;
  select match_id into strict feature from public.evidence_packs where id=d.review_pack_id
    and drop_id=d.id and sealed_at is not null;
  if (select count(*) from public.pundit_variants v where v.drop_id=d.id
      and v.editorial_revision=target_revision and v.status='approved' and v.audio_url is not null
      and (report->'publishing') ? v.pundit_id) <> jsonb_array_length(report->'publishing')
    then raise exception 'Missing or repeated recording'; end if;
  update public.daily_drops set status='approved', approved_at=checked_at,
    promise_checked_at=checked_at,promise_checks=report where id=d.id;
  update public.editorial_runs set status='narration_review', finished_at=checked_at,
    match_id=feature,promise_checks=report,failure=null where id=run.id;
  return d.id;
end;
$$;
revoke all on function public.queue_listening_review(uuid,uuid,uuid,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.queue_listening_review(uuid,uuid,uuid,uuid,jsonb) to service_role;


-- Keep a release attached to the pack that was heard. Taking a show down
-- changes its status, never its date, publication time, or evidence.
create function public.keep_released_evidence()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if old.published_at is not null and old.review_pack_id is not null and
    (new.review_pack_id,new.editorial_revision,new.coverage_date,new.published_at)
    is distinct from (old.review_pack_id,old.editorial_revision,old.coverage_date,old.published_at)
    then raise exception 'Cannot replace released evidence'; end if;
  return new;
end;
$$;
revoke all on function public.keep_released_evidence() from public, anon, authenticated;
create trigger keep_released_evidence before update on public.daily_drops
  for each row execute function public.keep_released_evidence();

-- A licensed claim is a part of the edition the listener received. A
-- disputed line can disappear immediately while the original stays intact.
create function public.keep_released_claim()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if exists (
    select from public.evidence_packs p
    join public.pundit_variants v on v.drop_id=p.drop_id and v.status='published'
    where p.id=old.evidence_pack_id and (v.thesis->'selectedClaimIds') ? old.id::text
  ) then
    if tg_op='UPDATE' and (new is not distinct from old or (
        old.status='licensed' and new.status='quarantined'
        and (to_jsonb(new)-'status'-'rejection_reason')=(to_jsonb(old)-'status'-'rejection_reason')
      )) then return new; end if;
    raise exception 'Cannot replace a released claim';
  end if;
  return case when tg_op='DELETE' then old else new end;
end;
$$;
revoke all on function public.keep_released_claim() from public, anon, authenticated;
create trigger keep_released_claim before update or delete on public.analysis_claims
  for each row execute function public.keep_released_claim();

create function public.publish_reviewed_drop(
  target_drop_id uuid, target_revision uuid, target_review_ids uuid[]
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  d public.daily_drops;
  v public.pundit_variants;
  r public.audio_reviews;
  pack public.evidence_packs;
  fixture public.matches;
  requested uuid[];
  approved uuid[] := '{}';
  digest text;
  required text[] := array[
    'evidence_to_claim_entailment','unsupported_tactics','numeric_licence',
    'entity_licence','consequence_licence','generic_language','research_originality',
    'humour_safety','prediction_timestamp','display_spoken_identity','spoken_length',
    'factual_entailment','humour_safety_semantic','insight','clarity','judgment',
    'outcome_separation','probability','independence','story','persona','humour',
    'memorability','restraint','prediction_accountability','personality_baseline'
  ];
  media_root text;
  source_root text;
  metrics jsonb;
  published_time timestamptz := statement_timestamp();
  decision jsonb;
begin
  select array_agg(distinct x order by x) into requested from unnest(target_review_ids) x;
  if target_revision is null or coalesce(cardinality(requested),0) not between 1 and 6
    or cardinality(requested)<>cardinality(target_review_ids) or array_position(requested,null) is not null
  then raise exception 'Specify the exact review decisions once'; end if;

  select * into strict d from public.daily_drops where id=target_drop_id for update;
  if d.editorial_revision is distinct from target_revision or not d.publication_requested
    then raise exception 'This is a different revision or a private rehearsal'; end if;
  if d.status='published' then
    if d.promise_checks->'publication'->>'reviewSetSha256' is distinct from encode(sha256(convert_to(requested::text,'UTF8')),'hex')
      then raise exception 'Already published with different decisions'; end if;
    return d.promise_checks->'publication';
  end if;
  if d.status<>'approved' or d.approved_at is null or d.approved_at>published_time
    or d.promise_checked_at is null or d.promise_checked_at>published_time
    or d.promise_checks->'passed' is distinct from 'true'::jsonb
    or d.promise_checks->>'revision' is distinct from target_revision::text
    or d.coverage_date >= (published_time at time zone 'Europe/London')::date
  then raise exception 'No approved current parent decision for a completed day'; end if;

  perform from public.editorial_runs
    where coverage_date=d.coverage_date and mode='publication' and status='narration_review'
      and draft_revision=target_revision
      and promise_checks->>'revision'=target_revision::text and promise_checks->'passed'='true'::jsonb
    for update;
  if not found then raise exception 'No completed run waiting for listening review'; end if;

  perform from public.release_state s join public.release_gate_runs g
    on g.revision=s.verified_revision and g.snapshot_hash=s.gate_snapshot_hash
    where s.singleton and s.status='live' and s.public_launch_enabled
      and s.gates_verified_at<=published_time and g.passed and g.snapshot->'passed'='true'::jsonb
    for update of s;
  if not found then raise exception 'No passing release snapshot'; end if;
  select * into strict pack from public.evidence_packs
    where id=d.review_pack_id and drop_id=d.id and sealed_at<=published_time;
  select * into strict fixture from public.matches
    where id=pack.match_id and league_id='af_39' and status='finished'
      and (kickoff_at at time zone 'Europe/London')::date=d.coverage_date for update;
  perform from public.match_context where match_id=fixture.id and feeds_agree is true for share;
  if not found or not exists (select from public.match_events where match_id=fixture.id)
    or exists (select from public.match_events where match_id=fixture.id
      and (team_id is null or team_id not in (fixture.home_team_id,fixture.away_team_id)))
    or fixture.home_score is distinct from (select count(*) from public.match_events
      where match_id=fixture.id and team_id=fixture.home_team_id and type in ('goal','penalty_goal','own_goal'))
    or fixture.away_score is distinct from (select count(*) from public.match_events
      where match_id=fixture.id and team_id=fixture.away_team_id and type in ('goal','penalty_goal','own_goal'))
  then raise exception 'Result is incomplete or unconfirmed'; end if;
  -- A new service digest cannot bless an old recording after a source
  -- changes. Only the immutable, reviewed estimate and basis may be used.
  perform from public.source_match_estimates where match_id=fixture.id order by source_id for share;
  if exists (
    select from jsonb_array_elements(pack.derivations) item
    where item->>'id' ~ '^estimate\..+_(home|away)_xg$'
      and not exists (
        select from public.source_match_estimates src
        where src.match_id=fixture.id and src.source_id=item->'estimateSource'->>'id'
          and src.rights_basis=item->'estimateSource'->>'basis'
          and btrim(src.model)=item->>'model' and item->>'kind'='estimate'
          and jsonb_typeof(item->'value')='number' and (item->>'value')::numeric>=0
          and ((item->>'id'='estimate.'||src.source_id||'_home_xg' and src.home_xg=(item->>'value')::numeric)
            or (item->>'id'='estimate.'||src.source_id||'_away_xg' and src.away_xg=(item->>'value')::numeric))
      )
  ) then raise exception 'A sealed estimate or its rights basis changed'; end if;
  if exists (select from public.prediction_ledger where status in ('correct','partly_correct','wrong') and receipt is null)
    then raise exception 'Missing prediction receipt'; end if;

  -- An editor can withdraw proof. Serialize any corrections with this
  -- release so a selected claim cannot change after its final check.
  perform from public.analysis_claims where evidence_pack_id=pack.id order by id for share;
  perform from public.pundit_variants where drop_id=d.id for update;
  if exists (select from public.pundit_variants where drop_id=d.id and status='published')
    then raise exception 'Unexpected released child'; end if;
  if (select count(*) from public.pundit_variants where drop_id=d.id and editorial_revision=target_revision)<>6
    then raise exception 'Incomplete publication request'; end if;

  for r in select * from public.audio_reviews where id=any(requested) order by id for share loop
    select * into strict v from public.pundit_variants where id=r.variant_id and drop_id=d.id
      and editorial_revision=target_revision and status='approved';
    if r.reviewer_panel<>'founder' or r.reviewer_id is null or not r.approved
      or r.reviewed_revision is distinct from target_revision or r.reviewed_edition_sha256 is null
      or not r.rights_confirmed or not r.editorial_confirmed or not r.facts_confirmed
      or r.publication_authorized_at is null or r.publication_authorized_at>published_time
      or r.publication_authorized_at<v.audio_quality_verified_at
      or r.created_at<v.audio_quality_verified_at or r.created_at>published_time
      or r.sample_seconds<v.audio_duration_sec or cardinality(r.pronunciation_errors)>0
      or r.clipped_words or r.repeated_phrases or r.misplaced_emphasis or r.monotone
      or r.overacted_punchlines or r.synthesis_artifacts
      or exists (select from public.audio_reviews later
         where later.variant_id=v.id and later.id<>r.id and later.reviewer_panel='founder' and later.created_at>=r.created_at)
    then raise exception 'Missing, incomplete or superseded listening decision'; end if;

    perform from public.voice_candidates vc where vc.id=v.voice_candidate_id
      and vc.pundit_id=v.pundit_id and vc.status='selected' and vc.provider='elevenlabs'
      and vc.provider_voice_ref=v.tts_voice_id and nullif(trim(vc.provider_voice_ref),'') is not null
      and vc.commercial_use_approved and vc.founder_approved
      and vc.approved_at<=v.audio_quality_verified_at and vc.rights_confirmed_at<=v.audio_quality_verified_at
      and nullif(trim(vc.rights_basis),'') is not null and vc.rights_basis not ilike '%founder attested on 2026-09-04%'
      and nullif(trim(vc.full_length_sample_url),'') is not null
      and vc.blind_metrics->>'attestation' is distinct from 'founder_override_2026-09-04'
      and vc.blind_metrics @> '{"performanceProfileVerified":true,"clippingVerified":true,
       "emphasisVerified":true,"punchlineTimingVerified":true,"synthesisArtifactsVerified":true}'
      for share;
    if not found or exists (select from public.voice_candidates other where other.id<>v.voice_candidate_id
      and other.status='selected' and (other.pundit_id=v.pundit_id or
        (other.provider='elevenlabs' and trim(other.provider_voice_ref)=trim(v.tts_voice_id))))
      then raise exception 'Missing or ambiguous voice review'; end if;
    if coalesce(jsonb_array_length(v.thesis->'selectedClaimIds'),0)=0 or exists (
      select from jsonb_array_elements_text(v.thesis->'selectedClaimIds') sel(id)
      where not exists (select from public.analysis_claims c where c.id=sel.id::uuid
        and c.status='licensed' and c.evidence_pack_id=pack.id and c.match_id=pack.match_id
        and cardinality(c.evidence_refs)>0)
    ) then raise exception 'Unlicensed claim'; end if;
    if exists (
      select from unnest(required) name where not exists (
        select from public.harness_runs h where h.variant_id=v.id and h.harness_name=name
        and h.passed and h.harness_version=v.harness_version
        and (name<>'factual_entailment' or coalesce(h.failure,'') not ilike 'ADVISORY on this bench%')
        and h.attempt=(select max(attempt) from public.harness_runs where variant_id=v.id)
      )
    ) then raise exception 'Incomplete final editorial attempt'; end if;

    media_root := 'https://fulltime.fm/api/public/media/'||d.id||'/'||v.pundit_id||'/';
    source_root := 'pundits/'||d.id||'/'||v.pundit_id||'/';
    metrics := v.audio_quality->'metrics';
    if (
      (d.promise_checks->'publishing') ? v.pundit_id
      and v.script_identity_verified and nullif(trim(v.transcript),'') is not null
      and v.audio_quality_verified_at<=published_time and v.audio_quality->'passed'='true'::jsonb
      and v.audio_quality->>'revision'=target_revision::text and v.pronunciation_rate>=0.99
      and v.audio_bytes between 1 and 10485760 and (v.audio_quality->>'shareBytes')::int between 1 and 10485760
      and v.audio_duration_sec between 120 and 180
      and (metrics->>'durationSec')::numeric between 120 and 180
      and round((metrics->>'durationSec')::numeric)=v.audio_duration_sec
      and r.sample_seconds>=ceil((metrics->>'durationSec')::numeric)
      and (metrics->>'integratedLufs')::numeric between -17 and -15
      and (metrics->>'truePeakDb')::numeric<=-1
      and (metrics->>'pauseVariationMs')::numeric>=80 and (metrics->>'dynamicRangeDb')::numeric>=2.5
      and (metrics->>'speakingRateWpm')::numeric between
        (case when v.pundit_id='zen' then 175 else 110 end) and (case when v.pundit_id='zen' then 210 else 190 end)
      and (metrics->>'properNamesVerified')::int between 0 and (metrics->>'properNamesTotal')::int
      and (metrics->>'properNamesVerified')::int >= 0.99*(metrics->>'properNamesTotal')::int
      and metrics @> '{"transcriptVerified":true,"numbersVerified":true,"performanceProfileVerified":true,
        "clippedWords":false,"repeatedPhrases":false,"misplacedEmphasis":false,"monotone":false,
        "overactedPunchlines":false,"synthesisArtifacts":false}'
      and v.audio_storage_path ~ ('^'||source_root||'[0-9a-f]{64}\.mp3$')
      and v.share_storage_path ~ ('^'||source_root||'[0-9a-f]{64}\.png$')
      and v.audio_url=media_root||right(v.audio_storage_path,68)
      and v.share_image_url=media_root||right(v.share_storage_path,68)
    ) is not true then raise exception 'Unverified or invalid production measurements'; end if;
    digest := public.edition_review_digest(v.id);
    if digest is distinct from r.reviewed_edition_sha256
      then raise exception 'Reviewed material changed'; end if;
    approved := array_append(approved,v.id);
  end loop;

  if cardinality(approved)<>cardinality(requested)
     or cardinality(approved)<>(select count(distinct v_id) from unnest(approved) v_id)
     or cardinality(approved)<>(select count(distinct right(audio_storage_path,68))
       from public.pundit_variants where id=any(approved))
     or cardinality(approved)<>(select count(distinct tts_voice_id)
       from public.pundit_variants where id=any(approved))
    then raise exception 'A decision is missing or a recording or voice was reused'; end if;
  decision := jsonb_build_object('published',true,'dropId',d.id,'revision',target_revision,
    'reviewSetSha256',encode(sha256(convert_to(requested::text,'UTF8')),'hex'),
    'variantIds',to_jsonb(approved),'variantCount',cardinality(approved),'verifiedAt',published_time);
  update public.pundit_variants
    set status='published', published_at=published_time, production_token=null
    where id=any(approved);
  update public.pundit_variants set status='quarantined' where drop_id=d.id and status='approved';
  update public.daily_drops set status='published',published_at=published_time,
    canonical_pundit=(select pundit_id from public.pundit_variants where id=any(approved)
      order by (pundit_id=d.canonical_pundit) desc,pundit_id limit 1),
    promise_checks=jsonb_build_object('passed',true,'publication',decision),
    promise_checked_at=published_time where id=d.id;
  update public.editorial_runs set status='passed',finished_at=published_time,
    promise_checks=promise_checks||jsonb_build_object('publication',decision)
    where coverage_date=d.coverage_date and mode='publication' and status='narration_review'
      and promise_checks->>'revision'=target_revision::text;
  return decision;
end;
$$;
revoke all on function public.publish_reviewed_drop(uuid,uuid,uuid[]) from public, anon, authenticated;
grant execute on function public.publish_reviewed_drop(uuid,uuid,uuid[]) to service_role;
