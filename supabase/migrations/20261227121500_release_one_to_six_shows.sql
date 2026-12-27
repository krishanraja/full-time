-- Three functions further along also counted to six, so a smaller public night
-- could be saved and recorded and then never released. Each now accepts the one
-- to six shows that 20261227120000_public_draft_one_to_six_shows.sql saves. The
-- two that settle or retire a night still refuse an empty one and one with a
-- released edition. Every other line, the grants and all stored rows stay as
-- they are.
--
-- One check goes with the count. None of the three notices any more that a
-- stored show was deleted after the night was saved. A release still stops when
-- the deleted show is one it was asked to release.
--
-- To undo it, run the create statement for each function from the file named
-- above it, as "create or replace". docs/04-data-model.md gives the order.
begin;
set local lock_timeout = '5s';

-- From 20261222112000_reviewed_publication.sql: release the reviewed takes.
create or replace function public.publish_reviewed_drop(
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
  if (select count(*) from public.pundit_variants where drop_id=d.id and editorial_revision=target_revision)
      not between 1 and 6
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

-- From 20261222121500_reconcile_recording_hold.sql: settle an interrupted night.
create or replace function public.resolve_recording_hold(
  target_drop_id uuid, target_revision uuid, target_run_id uuid, resolution text, checks jsonb
) returns text language plpgsql security invoker set search_path = '' as $$
declare
  d public.daily_drops;
  r public.editorial_runs;
  report jsonb;
  recorded jsonb;
  event_at timestamptz := statement_timestamp();
begin
  if resolution is null or resolution not in ('listen','retire')
    or jsonb_typeof(checks) is distinct from 'object' then raise exception 'Invalid resolution'; end if;
  select * into strict d from public.daily_drops where id=target_drop_id
    and publication_requested and published_at is null and editorial_revision=target_revision
    for update;
  select * into strict r from public.editorial_runs where id=target_run_id
    and coverage_date=d.coverage_date and mode='publication' and draft_revision=target_revision
    for update;
  if r.promise_checks#>>'{recovery,action}'=resolution and r.promise_checks=d.promise_checks
    and ((resolution='listen' and r.status='narration_review' and d.status='approved')
      or (resolution='retire' and r.status='quarantined' and d.status='quarantined'))
    then return r.status; end if;

  if d.status<>'narration_review' or r.claim_token is null or
    (r.status<>'failed' and not (r.status='running' and
      coalesce(r.started_at,r.created_at)<event_at-interval '3 hours'))
    or exists (select from public.audio_reviews where reviewed_revision=target_revision)
    then raise exception 'Only a stranded, unreviewed production can be reconciled'; end if;

  perform from public.pundit_variants where drop_id=d.id order by id for update;
  if (select bool_and(status<>'published') from public.pundit_variants
      where drop_id=d.id and editorial_revision=target_revision) is not true
    then raise exception 'The staged set changed'; end if;
  -- Preserve the original accounting. A stale owner may never have posted a
  -- receipt. No recovery action can make the missing amount zero.
  report := jsonb_build_object(
    'revision', target_revision, 'dropId', d.id, 'passed', resolution='listen',
    'spend',coalesce(r.promise_checks->'spend','{"totalUsd":null,"incompleteSteps":["interrupted"]}'::jsonb),
    'recovery',jsonb_build_object('action',resolution,'at',event_at,'previousStatus',r.status,
       'previousFinishedAt',r.finished_at)
  );
  if resolution='retire' then
    if checks<>'{}'::jsonb then raise exception 'Unexpected checks on retirement'; end if;
    -- Keep the bytes and decision records. A late recording update requires
    -- an approved row, so it can no longer write to this draft.
    update public.pundit_variants set status='quarantined' where drop_id=d.id
      and editorial_revision=target_revision and status='approved';
    update public.daily_drops set status='quarantined', approved_at=null,
      promise_checked_at=event_at, promise_checks=report where id=d.id;
    update public.editorial_runs set status='quarantined',finished_at=event_at,
      claim_token=null,promise_checks=report,failure='Operator retired the interrupted draft.'
      where id=r.id;
    return 'quarantined';
  end if;

  select jsonb_object_agg(id::text,public.edition_review_digest(id)) into recorded
    from public.pundit_variants where drop_id=d.id and editorial_revision=target_revision
      and status='approved';
  if recorded is null or recorded is distinct from checks->'digests'
    or exists (select from jsonb_each(recorded) where value='null'::jsonb)
    or checks->'passed' is distinct from 'true'::jsonb
    or jsonb_typeof(checks->'checks') is distinct from 'array'
    or jsonb_array_length(checks->'checks')=0
    or exists (select from jsonb_array_elements(checks->'checks') c where c->'passed' is distinct from 'true'::jsonb)
    then raise exception 'Every remaining recording needs a current positive decision'; end if;

  -- Restore ownership only within this transaction. A failed review queue
  -- rolls the entire resolution back, including the temporary status.
  if jsonb_typeof(checks->'publishing') is distinct from 'array' or
      jsonb_array_length(checks->'publishing')<>(select count(*) from jsonb_each(recorded))
    then raise exception 'Review set incomplete'; end if;
  update public.editorial_runs set status='running' where id=r.id;
  perform public.queue_listening_review(d.id,target_revision,r.id,r.claim_token,
    report || jsonb_build_object('checks',checks->'checks','publishing',checks->'publishing','digests',recorded));
  return 'narration_review';
end;
$$;
revoke all on function public.resolve_recording_hold(uuid,uuid,uuid,text,jsonb) from public, anon, authenticated;
grant execute on function public.resolve_recording_hold(uuid,uuid,uuid,text,jsonb) to service_role;

-- From 20261222124500_supersede_listening_review.sql: retire a corrected night.
create or replace function public.supersede_listening_review(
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
  if (select bool_and(status<>'published' and published_at is null) from public.pundit_variants
      where drop_id=d.id and editorial_revision=target_revision) is not true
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
revoke all on function public.supersede_listening_review(uuid,uuid,uuid,text,text,text) from public, anon, authenticated;
grant execute on function public.supersede_listening_review(uuid,uuid,uuid,text,text,text) to service_role;
commit;
