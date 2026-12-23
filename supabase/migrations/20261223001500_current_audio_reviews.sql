-- The same variant ID can carry a replacement recording. The launch report
-- may count only reviews of the current evidence, voice and take. Keep both
-- favourable and unfavourable ratings. No historical review is rewritten.
create view public.current_audio_reviews with (security_invoker = true) as
  with candidates as materialized (
    select v.id, v.pundit_id, v.spec_version, v.voice_candidate_id,
      v.audio_duration_sec, v.audio_quality->'metrics' as metrics,
      v.editorial_revision, v.audio_quality_verified_at,
      public.edition_review_digest(v.id) as digest
    from public.pundit_variants v
    join public.daily_drops d on d.id=v.drop_id and d.editorial_revision=v.editorial_revision
    -- Recomputing a digest after a selection change cannot make a prior
    -- recording speak with the new voice or grant retrospective clearance.
    join public.voice_candidates vc on vc.id=v.voice_candidate_id
      and vc.pundit_id=v.pundit_id and vc.provider='elevenlabs' and vc.status='selected'
      and vc.provider_voice_ref=v.tts_voice_id and nullif(trim(v.tts_voice_id),'') is not null
      and vc.commercial_use_approved and vc.founder_approved
      and vc.approved_at<=v.audio_quality_verified_at
      and vc.rights_confirmed_at<=v.audio_quality_verified_at
    where ((d.status in ('narration_review','approved') and v.status='approved')
           or (d.status='published' and v.status='published'))
      and v.audio_quality->'passed'='true'::jsonb
      and v.audio_quality->>'revision'=v.editorial_revision::text
      and v.script_identity_verified and v.pronunciation_rate>=0.99
      and exists (select from public.audio_reviews r
        where r.variant_id=v.id and r.reviewed_revision=v.editorial_revision)
  )
  select r.id, v.pundit_id, v.spec_version, v.voice_candidate_id, v.audio_duration_sec,
    v.metrics, r.reviewer_panel, r.sample_seconds, r.persona_guess, r.authority_rating,
    r.naturalness_rating, r.timing_rating, r.listenability_rating, r.pronunciation_errors,
    r.clipped_words, r.repeated_phrases, r.misplaced_emphasis, r.monotone,
    r.overacted_punchlines, r.synthesis_artifacts, r.approved
  from candidates v join public.audio_reviews r on r.variant_id=v.id
    and r.reviewed_revision=v.editorial_revision
    and r.reviewed_edition_sha256=v.digest
    and r.created_at between v.audio_quality_verified_at and now();

revoke all on public.current_audio_reviews from public, anon, authenticated;
grant select on public.current_audio_reviews to service_role;
