-- One edition is written against one sealed pack. A technical retry can
-- address only that edition. Existing historical rows remain unversioned.
alter table public.editorial_runs
  add column claim_token uuid,
  add column draft_revision uuid;

alter table public.daily_drops
  add column editorial_revision uuid,
  add column review_pack_id uuid references public.evidence_packs(id),
  add column publication_requested boolean not null default false;

alter table public.pundit_variants
  add column editorial_revision uuid,
  add column production_token uuid,
  -- A reservation belongs only to the private recording step. Publication
  -- keeps the reviewed revision and retires its worker identifier.
  add constraint private_production_token check (status <> 'published' or production_token is null),
  add constraint produced_revision_matches check (
    editorial_revision is null or audio_url is null or
    ((status = 'published' or production_token is not null) and
     audio_quality->>'revision' is not distinct from editorial_revision::text)
  );

-- A legacy upsert must not put a new script under an existing recording.
create function public.check_edition_revision()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if new.editorial_revision is not distinct from old.editorial_revision
    and (new.spec_version, new.thesis, new.beat_outline, new.title, new.description,
         new.display_script, new.performance_plan, new.drop_id, new.pundit_id)
      is distinct from
        (old.spec_version, old.thesis, old.beat_outline, old.title, old.description,
         old.display_script, old.performance_plan, old.drop_id, old.pundit_id)
  then
    raise exception 'Script changes require a new editorial revision';
  end if;
  return new;
end;
$$;
revoke all on function public.check_edition_revision() from public, anon, authenticated;
create trigger check_edition_revision before update on public.pundit_variants
  for each row execute function public.check_edition_revision();

-- Replace the scripts and their complete attempt histories atomically.
-- No grant or policy on existing tables changes. A withheld draft can be
-- replaced, but no older audio, quality flag or promise follows it.
create function public.store_editorial_draft(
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
    or (p_publication and jsonb_array_length(p_scripts) <> 6)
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
