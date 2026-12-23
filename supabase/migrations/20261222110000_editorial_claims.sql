-- Serialise competing scheduled and diagnostic writers for the same day.
-- Only a running claim ages out. A successful run or listening hold does
-- not expire, even when a durable request is delivered again.
alter table public.editorial_runs add column previous_attempts jsonb not null default '[]'
  check (jsonb_typeof(previous_attempts) = 'array');
alter table public.editorial_runs add column step_starts jsonb not null default '{}'
  check (jsonb_typeof(step_starts) = 'object');

create or replace function public.claim_editorial_run(
  target_key text, target_coverage_date date, target_mode text,
  target_harness_version text, target_request_id text
) returns setof public.editorial_runs
language plpgsql security invoker set search_path = '' as $$
declare
  request_key text := coalesce(nullif(trim(target_request_id),''),gen_random_uuid()::text);
begin
  -- A manual workflow keeps its token across London midnight and deployment
  -- changes. Serialise the token first, then check current and archived uses
  -- even when another delivery specifies a different day or mode.
  if starts_with(request_key,'manual:') then
    perform pg_advisory_xact_lock(212770, hashtext(request_key));
    if exists (
      select from public.editorial_runs where request_id=request_key
        or previous_attempts @> jsonb_build_array(jsonb_build_object('requestId',request_key))
    ) then return; end if;
  end if;
  perform pg_advisory_xact_lock(212769, target_coverage_date - date '2000-01-01');
  -- Match the draft and listening hold lock order. A late hold must be
  -- visible before another writer can replace an expired run.
  perform from public.daily_drops where coverage_date=target_coverage_date for update;
  perform from public.editorial_runs where coverage_date=target_coverage_date order by id for update;
  if exists (
    select from public.daily_drops where coverage_date=target_coverage_date
      and (published_at is not null or status='published'
        or (publication_requested and status in ('approved','narration_review')))
  ) or exists (
    select from public.editorial_runs where coverage_date=target_coverage_date
      and (status='narration_review' or
        (status='running' and coalesce(started_at,created_at)>=now()-interval '3 hours'))
  ) then return; end if;
  return query
    insert into public.editorial_runs as current_run (
      idempotency_key,coverage_date,mode,status,harness_version,request_id,started_at,claim_token
    ) values (
      target_key,target_coverage_date,target_mode,'running',target_harness_version,
      request_key,now(),gen_random_uuid()
    ) on conflict(idempotency_key) do update
      set status='running',request_id=excluded.request_id,started_at=now(),claim_token=excluded.claim_token,
          finished_at=null,failure=null,promise_checks='{}',match_id=null,draft_revision=null,step_starts='{}',
          -- Save only the previous receipt, never prompts, scripts or claim tokens.
          previous_attempts=case when current_run.status='queued' then current_run.previous_attempts
            else current_run.previous_attempts || jsonb_build_array(jsonb_build_object(
              'requestId',current_run.request_id,
              'startedAt',current_run.started_at,
              'finishedAt',current_run.finished_at,
              'matchId',current_run.match_id,
              'status',case when current_run.status='running' then 'interrupted' else current_run.status end,
              'spend',current_run.promise_checks->'spend',
              'stepStarts',current_run.step_starts
            )) end
    -- A specific founder-approved repair can be judged at most once,
    -- including when an older script used a different request ID.
    where not starts_with(current_run.idempotency_key,'approved-recovery:')
      and current_run.coverage_date=excluded.coverage_date
      and current_run.mode=excluded.mode and current_run.harness_version=excluded.harness_version
      and (current_run.status='queued' or current_run.request_id is distinct from request_key)
      and not (current_run.previous_attempts @> jsonb_build_array(jsonb_build_object('requestId',request_key)))
      and (current_run.status in ('queued','failed','quarantined') or
        (current_run.status='running' and coalesce(current_run.started_at,current_run.created_at)<now()-interval '3 hours'))
    returning current_run.*;
  if found then
    -- A stale owner in a different mode or harness has a different row.
    -- Withdraw that token too, but only after granting a replacement.
    update public.editorial_runs
       set status='failed', claim_token=null, finished_at=statement_timestamp(),
           failure='Expired claim replaced by another attempt.',
           promise_checks=promise_checks || '{"passed":false,"interrupted":true}'::jsonb
     where coverage_date=target_coverage_date and idempotency_key<>target_key
       and status='running' and coalesce(started_at,created_at)<now()-interval '3 hours';
  end if;
end;
$$;

-- A queued step can outlive an attempt. Allocate the step once against
-- the current claim, even when a replacement reuses the same row ID.
-- Leave fifteen minutes of the three-hour lease for the longest paid
-- operation (800 seconds), including its handoff. Never extend the lease.
create function public.start_editorial_step(
  target_run_id uuid, target_claim uuid, target_day date, target_mode text,
  target_step text, target_revision uuid default null
) returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  if target_step is null or target_step !~ '^(claims|(write|record):(zen|gaffer|stats|romantic|doomer|banter))$'
    then return false; end if;
  update public.editorial_runs r
    set step_starts=r.step_starts || jsonb_build_object(target_step,clock_timestamp())
    where r.id=target_run_id and r.claim_token=target_claim and r.status='running'
      and r.mode=target_mode and r.coverage_date=target_day
      and r.started_at between clock_timestamp()-interval '165 minutes' and clock_timestamp()
      and not (r.step_starts ? target_step)
      and (
        (target_step='claims' and target_revision is null and r.draft_revision is null)
        or (starts_with(target_step,'write:') and target_revision is null
          and r.draft_revision is null and r.step_starts ? 'claims')
        or (starts_with(target_step,'record:') and r.mode<>'editorial'
          and r.draft_revision=target_revision
          and r.step_starts ? ('write:'||split_part(target_step,':',2)))
      );
  return found;
end;
$$;
revoke all on function public.start_editorial_step(uuid,uuid,date,text,text,uuid)
  from public,anon,authenticated;
grant execute on function public.start_editorial_step(uuid,uuid,date,text,text,uuid)
  to service_role;

-- The private readiness row and the current run are one decision. A lost
-- acknowledgement can be retried only with the same owner and payload.
create or replace function public.finish_editorial_attempt(
  target_run_id uuid, target_claim uuid, final_status text, requested_match text,
  target_drop uuid, recorded_variants integer, report jsonb, failure_detail text
) returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  owned public.editorial_runs;
  day date;
  confirmed_match text;
  receipt jsonb;
  decision_time timestamptz := statement_timestamp();
  deadline timestamptz;
begin
  select coverage_date into day from public.editorial_runs where id=target_run_id;
  if day is null then raise exception 'The editorial run changed before completion'; end if;
  perform pg_advisory_xact_lock(212769, day - date '2000-01-01');
  if target_drop is not null then
    perform from public.daily_drops where id=target_drop and coverage_date=day for key share;
    if not found then raise exception 'The drop belongs to a different run'; end if;
  end if;
  select * into owned from public.editorial_runs
   where id=target_run_id and claim_token=target_claim and coverage_date=day for update;
  if not found then raise exception 'The editorial run changed before completion'; end if;
  if final_status is null or final_status not in ('passed','quarantined','failed')
     or recorded_variants is null or recorded_variants not between 0 and 6
     or jsonb_typeof(report) is distinct from 'object'
     or (final_status='passed' and
       (owned.mode='publication' or report->'passed' is distinct from 'true'::jsonb
        or (owned.mode='full_rehearsal' and (target_drop is null or recorded_variants=0))))
     or (final_status<>'passed' and report->'passed' = 'true'::jsonb) then
    raise exception 'Invalid editorial completion';
  end if;
  receipt := report || jsonb_build_object(
    'requestedMatchId',requested_match,'dropId',target_drop,'successfulVariants',recorded_variants
  );
  if owned.status<> 'running' then
    if owned.status=final_status and owned.promise_checks=receipt
       and owned.failure is not distinct from failure_detail
       and (owned.mode<>'full_rehearsal' or exists (
         select from public.rehearsal_runs where editorial_run_id=owned.id
          and coverage_date=day and promise_checks=receipt
          and drop_id is not distinct from target_drop and successful_variants=recorded_variants
          and completed_at=owned.finished_at
       )) then return owned.id; end if;
    raise exception 'The editorial run changed before completion';
  end if;
  select id into confirmed_match from public.matches
    where id=requested_match and (kickoff_at at time zone 'Europe/London')::date=day;
  -- A failure may be the first evidence that this requested fixture is absent.
  if confirmed_match is null and final_status<>'failed' then
    raise exception 'The match does not belong to this day';
  end if;
  update public.editorial_runs
     set status=final_status, match_id=confirmed_match, promise_checks=receipt,
         failure=failure_detail, finished_at=decision_time
   where id=owned.id;
  if owned.mode='full_rehearsal' then
    deadline := ((day+1) + time '06:45') at time zone 'Europe/London';
    insert into public.rehearsal_runs(
      editorial_run_id,coverage_date,drop_id,successful_variants,
      deadline_at,completed_at,promise_checks,passed
    ) values (
      owned.id,day,target_drop,recorded_variants,deadline,decision_time,receipt,
      final_status='passed' and decision_time<=deadline
    ) on conflict(coverage_date) do update set
      editorial_run_id=excluded.editorial_run_id, drop_id=excluded.drop_id,
      successful_variants=excluded.successful_variants, deadline_at=excluded.deadline_at,
      completed_at=excluded.completed_at, promise_checks=excluded.promise_checks, passed=excluded.passed;
  end if;
  return owned.id;
end;
$$;
revoke all on function public.finish_editorial_attempt(uuid,uuid,text,text,uuid,integer,jsonb,text)
  from public,anon,authenticated;
grant execute on function public.finish_editorial_attempt(uuid,uuid,text,text,uuid,integer,jsonb,text)
  to service_role;
