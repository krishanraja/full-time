-- Disposable database regression. A short private draft with no full listen
-- and no evidence was accepted by the historical one-argument command.
begin;
do $test$
declare
  d uuid:=gen_random_uuid();
  v uuid:=gen_random_uuid();
  speaker uuid:=gen_random_uuid();
  command text;
begin
  foreach command in array array['edition_review_digest(uuid)',
    'queue_listening_review(uuid,uuid,uuid,uuid,jsonb)','publish_reviewed_drop(uuid,uuid,uuid[])'] loop
    if has_function_privilege('anon','public.'||command,'execute')
       or has_function_privilege('authenticated','public.'||command,'execute')
       or not has_function_privilege('service_role','public.'||command,'execute')
      then raise exception 'Unexpected access for %',command; end if;
  end loop;
  insert into public.voice_candidates(id,pundit_id,candidate_label,provider,provider_voice_ref,
    commercial_use_approved,rights_confirmed_at,founder_approved,approved_at,status)
  values(speaker,'doomer','selected','elevenlabs','local-refusal-'||speaker,true,now(),true,now(),'selected');
  insert into public.daily_drops(id,coverage_date,status,harness_version,canonical_pundit)
    values(d,'2026-10-10','quarantined','pundit-v1','doomer');
  insert into public.pundit_variants(id,drop_id,pundit_id,spec_version,title,description,
    display_script,spoken_script,thesis,beat_outline,performance_plan,harness_version,status,
    audio_url,audio_bytes,audio_duration_sec,share_image_url,transcript,script_identity_verified,
    audio_quality_verified_at,audio_quality,pronunciation_rate,voice_candidate_id,tts_voice_id)
  values(v,d,'doomer',1,'Test only','Test only','Test','Test','{}','{}','[]','pundit-v1','approved',
    'https://example.invalid/test.mp3',3,3,'https://example.invalid/test.png','Test',true,
    now(),'{"passed":true}',1,speaker,'local-refusal-'||speaker);
  insert into public.harness_runs(variant_id,harness_name,harness_version,model,hard_gate,attempt,passed,result)
  select v,name,'pundit-v1','fixture',true,1,true,'{}'
  from unnest(array[
    'evidence_to_claim_entailment','unsupported_tactics','numeric_licence','entity_licence',
    'consequence_licence','generic_language','research_originality','humour_safety',
    'prediction_timestamp','display_spoken_identity','spoken_length','factual_entailment',
    'humour_safety_semantic','insight','clarity','judgment','outcome_separation','probability',
    'independence','story','persona','humour','memorability','restraint','prediction_accountability'
  ]) as name;
  begin
    perform public.publish_daily_drop(d);
    raise exception 'Legacy command published a three-second quarantined test without a listening decision';
  exception when others then
    if sqlerrm not like 'Exact reviewed revision%' then raise; end if;
  end;
  if exists(select from public.pundit_variants where id=v and status='published') then
    raise exception 'Private candidate escaped';
  end if;
end;
$test$;
rollback;
