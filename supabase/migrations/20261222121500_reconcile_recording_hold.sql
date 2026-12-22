-- An operator can retire a stranded revision or move its existing bytes to
-- listening review. No paid retries, approvals, public access or publication.
create function public.resolve_recording_hold(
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
  if (select count(*) from public.pundit_variants where drop_id=d.id
      and editorial_revision=target_revision and status<>'published')<>6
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
revoke all on function public.resolve_recording_hold(uuid,uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.resolve_recording_hold(uuid,uuid,uuid,text,jsonb) to service_role;
