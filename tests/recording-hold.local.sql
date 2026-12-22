-- Run only against a disposable migrated cluster. No voice, human decision
-- or recording exists in this transaction. A stranded job can only retire.
begin;
do $test$
declare
  day date := '2026-11-03';
  issued public.editorial_runs;
  next_run public.editorial_runs;
  d uuid := gen_random_uuid();
  revision uuid := gen_random_uuid();
  endpoint text := 'public.resolve_recording_hold(uuid,uuid,uuid,text,jsonb)';
  result text;
  request_key text := 'test-'||gen_random_uuid();
begin
  if has_function_privilege('anon',endpoint,'execute')
     or has_function_privilege('authenticated',endpoint,'execute')
     or not has_function_privilege('service_role',endpoint,'execute') then
    raise exception 'Only the service may reconcile a failed run';
  end if;
  select * into strict issued from public.claim_editorial_run(
    request_key,day,'publication','pundit-v1','disposable-1');
  insert into public.daily_drops(id,coverage_date,status,harness_version,canonical_pundit,
    editorial_revision,publication_requested)
  values(d,day,'narration_review','pundit-v1','zen',revision,true);
  insert into public.pundit_variants(drop_id,pundit_id,spec_version,title,description,display_script,
    spoken_script,thesis,beat_outline,performance_plan,harness_version,status,editorial_revision)
    select d,pundit_id,1,'Test','Test','Test','Test','{}','{}','[]','pundit-v1','approved',revision
    from public.pundit_specs where version=1 and pundit_id in ('zen','gaffer','romantic','doomer','banter','stats');
  update public.editorial_runs set draft_revision=revision where id=issued.id;
  begin
    perform public.resolve_recording_hold(d,revision,issued.id,'retire','{}');
    raise exception 'Active owner replaced';
  exception when raise_exception then
    if sqlerrm not like 'Only a stranded%' then raise; end if;
  end;
  update public.editorial_runs set started_at=now()-interval '4 hours' where id=issued.id;
  begin
    perform public.resolve_recording_hold(d,gen_random_uuid(),issued.id,'retire','{}');
    raise exception 'Wrong revision allowed';
  exception when no_data_found then null;
  end;
  begin
    perform public.resolve_recording_hold(d,revision,issued.id,'listen','{"passed":true}');
    raise exception 'A script was treated as audio';
  exception when raise_exception then
    if sqlerrm not like 'Every remaining recording%' then raise; end if;
  end;
  if exists (select from public.claim_editorial_run(request_key,day,'publication','pundit-v1','disposable-2')) then
    raise exception 'A stranded recording was replaced without a decision';
  end if;
  for attempt in 1..2 loop
    select public.resolve_recording_hold(d,revision,issued.id,'retire','{}') into result;
    if result is distinct from 'quarantined' then raise exception 'Expected one stable retirement'; end if;
  end loop;
  if not exists (select from public.editorial_runs where id=issued.id and claim_token is null
    and promise_checks#>'{spend,totalUsd}'='null'::jsonb)
    or (select count(*) from public.pundit_variants where drop_id=d and status='quarantined')<>6
    or (select published_at from public.daily_drops where id=d) is not null then
    raise exception 'Retirement lost the interruption or released a draft';
  end if;
  select * into strict next_run from public.claim_editorial_run(request_key,day,'publication','pundit-v1','disposable-2');
  if next_run.claim_token is not distinct from issued.claim_token or next_run.draft_revision is not null
    then raise exception 'An old recording can still own a new run'; end if;
  begin
    perform public.resolve_recording_hold(d,revision,issued.id,'retire','{}');
    raise exception 'Stale owner changed the replacement';
  exception when no_data_found then null;
  end;
end;
$test$;
rollback;
