-- Serialise competing scheduled and diagnostic writers for the same day.
-- Only a running claim ages out. A successful run or listening hold does
-- not expire, even when a durable request is delivered again.
alter table public.editorial_runs add column previous_attempts jsonb not null default '[]'
  check (jsonb_typeof(previous_attempts) = 'array');

create or replace function public.claim_editorial_run(
  target_key text, target_coverage_date date, target_mode text,
  target_harness_version text, target_request_id text
) returns setof public.editorial_runs
language plpgsql security invoker set search_path = '' as $$
declare
  request_key text := coalesce(nullif(trim(target_request_id),''),gen_random_uuid()::text);
begin
  perform pg_advisory_xact_lock(212769, target_coverage_date - date '2000-01-01');
  if exists (
    select from public.daily_drops where coverage_date=target_coverage_date
      and (status='published' or (publication_requested and status in ('approved','narration_review')))
  ) or exists (
    select from public.editorial_runs where coverage_date=target_coverage_date
      and (status='narration_review' or
        (status='running' and started_at>=now()-interval '3 hours'))
  ) then return; end if;
  return query
    insert into public.editorial_runs as current_run (
      idempotency_key,coverage_date,mode,status,harness_version,request_id,started_at,claim_token
    ) values (
      target_key,target_coverage_date,target_mode,'running',target_harness_version,
      request_key,now(),gen_random_uuid()
    ) on conflict(idempotency_key) do update
      set status='running',request_id=excluded.request_id,started_at=now(),claim_token=excluded.claim_token,
          finished_at=null,failure=null,promise_checks='{}',match_id=null,
          -- Save only the previous receipt, never prompts, scripts or claim tokens.
          previous_attempts=case when current_run.status='queued' then current_run.previous_attempts
            else current_run.previous_attempts || jsonb_build_array(jsonb_build_object(
              'requestId',current_run.request_id,
              'startedAt',current_run.started_at,
              'finishedAt',current_run.finished_at,
              'matchId',current_run.match_id,
              'status',case when current_run.status='running' then 'interrupted' else current_run.status end,
              'spend',current_run.promise_checks->'spend'
            )) end
    where current_run.coverage_date=excluded.coverage_date
      and current_run.mode=excluded.mode and current_run.harness_version=excluded.harness_version
      and (current_run.status='queued' or current_run.request_id is distinct from request_key)
      and not (current_run.previous_attempts @> jsonb_build_array(jsonb_build_object('requestId',request_key)))
      and (current_run.status in ('queued','failed','quarantined') or
        (current_run.status='running' and current_run.started_at<now()-interval '3 hours'))
    returning current_run.*;
end;
$$;
