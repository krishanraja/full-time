-- A public draft had to hold a script for all six AI Pundits. It may now hold
-- one to six, as a private draft already could. This removes that one line from
-- the function in 20261222104500_editorial_revision.sql. Every other check, the
-- grants and all stored rows stay as they are.
--
-- To undo it, run the create statement for this function from that file again,
-- as "create or replace". docs/04-data-model.md gives the order.
begin;
set local lock_timeout = '5s';

create or replace function public.store_editorial_draft(
  p_drop_id uuid, p_pack_id uuid, p_scripts jsonb, p_cost numeric, p_publication boolean,
  p_owner uuid default null
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
  parent public.daily_drops;
  pack public.evidence_packs;
  script jsonb;
  v public.pundit_variants;
  revision_id uuid := gen_random_uuid();
  saved jsonb := '[]'::jsonb;
  ready boolean := false;
begin
  select * into strict parent from public.daily_drops where id = p_drop_id for update;
  if parent.status = 'published' or parent.published_at is not null then
    raise exception 'A published drop is immutable';
  end if;
  if parent.publication_requested and parent.status in ('approved','narration_review') then
    raise exception 'Release review in progress';
  end if;
  if p_owner is not null then
    perform from public.editorial_runs
      where coverage_date=parent.coverage_date and claim_token=p_owner and status='running'
        and (mode='publication')=p_publication for update;
    if not found then raise exception 'Editorial run has been superseded'; end if;
  elsif p_publication or exists (
    select from public.editorial_runs where coverage_date=parent.coverage_date
    and status in ('running','narration_review')
  ) then raise exception 'An active editorial claim is required'; end if;
  select * into strict pack from public.evidence_packs
    where id = p_pack_id and drop_id = parent.id and sealed_at is not null;
  if exists (select from public.evidence_packs
          where drop_id = parent.id and match_id <> pack.match_id)
     or not exists (select from public.matches where id = pack.match_id
       and (kickoff_at at time zone 'Europe/London')::date = parent.coverage_date)
  then raise exception 'Wrong match or date for this evidence pack'; end if;
  if jsonb_array_length(p_scripts) not between 1 and 6 or p_scripts is null
    or (select count(distinct entry->>'pundit_id') from jsonb_array_elements(p_scripts) entry)
       <> jsonb_array_length(p_scripts)
  then raise exception 'One script per requested pundit is required'; end if;

  for script in select value from jsonb_array_elements(p_scripts) loop
    v := jsonb_populate_record(null::public.pundit_variants, script);
    if v.status not in ('approved','quarantined','failed') or
       nullif(trim(v.display_script),'') is null then
      raise exception 'Invalid script or editorial verdict';
    end if;
    if v.status = 'approved' and (
      coalesce(jsonb_array_length(v.thesis->'selectedClaimIds'),0) = 0
      or exists (
        select from jsonb_array_elements_text(v.thesis->'selectedClaimIds') selected(id)
        where not exists (select from public.analysis_claims c
          where c.evidence_pack_id = pack.id and c.match_id = pack.match_id
            and c.id = selected.id::uuid and c.status = 'licensed')
      )
    ) then raise exception 'A selected claim is not licensed against this pack'; end if;

    insert into public.pundit_variants as current_variant (
      drop_id, pundit_id, spec_version, thesis, beat_outline, title, description,
      display_script, spoken_script, performance_plan, harness_version,
      status, approved_at, editorial_revision
    ) values (
      parent.id, v.pundit_id, v.spec_version, v.thesis, v.beat_outline, v.title, v.description,
      v.display_script, v.spoken_script, v.performance_plan, 'pundit-v1',
      v.status, case when v.status = 'approved' then now() end, revision_id
    ) on conflict (drop_id, pundit_id) do update set
      spec_version = excluded.spec_version, thesis = excluded.thesis,
      beat_outline = excluded.beat_outline, title = excluded.title,
      description = excluded.description, display_script = excluded.display_script,
      spoken_script = excluded.spoken_script, performance_plan = excluded.performance_plan,
      harness_version = excluded.harness_version, status = excluded.status,
      approved_at = excluded.approved_at, editorial_revision = revision_id,
      production_token = null, voice_candidate_id = null, audio_url = null, audio_bytes = null,
      audio_duration_sec = null, audio_storage_path = null, share_image_url = null,
      share_storage_path = null, transcript = null, script_identity_verified = false,
      audio_quality = null, audio_quality_verified_at = null, pronunciation_rate = null,
      tts_model = null, tts_voice_id = null, tts_seed = null
    returning * into v;

    delete from public.harness_runs where variant_id = v.id;
    insert into public.harness_runs (
      variant_id,harness_name,harness_version,model,hard_gate,attempt,score,
      evidence_span,failure,requested_repair,result,passed
    )
    select v.id,h.harness_name,'pundit-v1',h.model,h.hard_gate,h.attempt,h.score,
      h.evidence_span,h.failure,h.requested_repair,h.result,h.passed
    from jsonb_populate_recordset(null::public.harness_runs, script->'harnesses') h;
    ready := ready or v.status = 'approved';
    saved := saved || jsonb_build_object('variantId', v.id, 'punditId', v.pundit_id);
  end loop;

  update public.pundit_variants set status='quarantined'
    where drop_id=parent.id and editorial_revision is distinct from revision_id and status='approved';

  update public.daily_drops set
    status = case when ready then 'narration_review' else 'quarantined' end,
    approved_at = null, promise_checks = '{}'::jsonb, promise_checked_at = null,
    generation_cost_usd = p_cost, editorial_revision = revision_id,
    review_pack_id = pack.id, publication_requested = p_publication
  where id = parent.id;
  if p_owner is not null then
    update public.editorial_runs set draft_revision=revision_id
      where coverage_date=parent.coverage_date and claim_token=p_owner and status='running';
  end if;
  return jsonb_build_object('revision',revision_id,'variantIds',saved);
end;
$$;
revoke all on function public.store_editorial_draft(uuid,uuid,jsonb,numeric,boolean,uuid) from public, anon, authenticated;
grant execute on function public.store_editorial_draft(uuid,uuid,jsonb,numeric,boolean,uuid) to service_role;
commit;
