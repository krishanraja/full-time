-- Serialise competing scheduled and diagnostic writers for the same day.
-- Only a running claim ages out. A successful run or listening hold does
-- not expire, even when a durable request is delivered again.
create or replace function public.claim_editorial_run(
  target_key text, target_coverage_date date, target_mode text,
  target_harness_version text, target_request_id text
) returns setof public.editorial_runs
language plpgsql security invoker set search_path = '' as $$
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
      coalesce(nullif(trim(target_request_id),''),gen_random_uuid()::text),now(),gen_random_uuid()
    ) on conflict(idempotency_key) do update
      set status='running',request_id=excluded.request_id,started_at=now(),claim_token=excluded.claim_token,
          finished_at=null,failure=null,promise_checks='{}',match_id=null
    where current_run.coverage_date=excluded.coverage_date
      and current_run.mode=excluded.mode and current_run.harness_version=excluded.harness_version
      and (current_run.status in ('queued','failed','quarantined') or
        (current_run.status='running' and current_run.started_at<now()-interval '3 hours'))
    returning current_run.*;
end;
$$;
