-- Run only on a disposable migrated database. No provider work.
begin;
do $test$
declare
  k text := 'fixture-claim-' || gen_random_uuid();
  d date := '2026-10-08';
  token text := 'manual:gh-'||gen_random_uuid();
  reviewed text := 'approved-recovery:'||gen_random_uuid()||':'||repeat('a',64);
  owned public.editorial_runs;
begin
  select * into strict owned from public.claim_editorial_run(k,d,'publication','pundit-v1','first');
  update public.editorial_runs set status='passed',started_at=now()-interval '4 hours' where id=owned.id;
  if exists (select from public.claim_editorial_run(k,d,'publication','pundit-v1','second')) then
    raise exception 'A completed run was reclaimed after three hours';
  end if;
  update public.editorial_runs set status='narration_review' where id=owned.id;
  if exists (select from public.claim_editorial_run(k,d,'publication','pundit-v1','first')) then
    raise exception 'A listening hold was reclaimed';
  end if;
  update public.editorial_runs set status='running' where id=owned.id;
  select * into strict owned from public.claim_editorial_run(k,d,'publication','pundit-v1','second');
  if owned.request_id <> 'second' then raise exception 'Stale recovery has no new owner'; end if;
  if exists (select from public.claim_editorial_run(k,d,'publication','pundit-v1','second')) then
    raise exception 'A running request was duplicated';
  end if;
  if exists (select from public.claim_editorial_run(k||'2',d,'full_rehearsal','pundit-v1','third')) then
    raise exception 'Overlapping writers for one day';
  end if;
  update public.editorial_runs set status='failed',finished_at=now(),
    promise_checks='{"spend":{"totalUsd":0.31},"unrelated":"must not be copied"}'
  where id=owned.id;
  if exists (select from public.claim_editorial_run(k,d,'publication','pundit-v1',' second ')) then
    raise exception 'Automatic redelivery restarted a failed request';
  end if;
  select * into strict owned from public.claim_editorial_run(k,d,'publication','pundit-v1','retry');
  if owned.request_id <> 'retry' then raise exception 'Failed run could not recover'; end if;
  if owned.promise_checks <> '{}'::jsonb or jsonb_array_length(owned.previous_attempts) <> 2
     or owned.previous_attempts->0->>'status' is distinct from 'interrupted'
     or owned.previous_attempts->0->'spend' is distinct from 'null'::jsonb
     or owned.previous_attempts->1->>'requestId' is distinct from 'second'
     or owned.previous_attempts->1->'spend' is distinct from '{"totalUsd":0.31}'::jsonb
     or owned.previous_attempts::text like '%must not be copied%' then
    raise exception 'Lost or overcopied a previous attempt';
  end if;
  update public.editorial_runs set status='quarantined',
    promise_checks='{"spend":{"totalUsd":null,"knownUsd":0.14,"unpricedRequests":1}}'
  where id=owned.id;
  if exists (select from public.claim_editorial_run(k,d,'publication','pundit-v1','second')) then
    raise exception 'Old request reclaimed the new attempt';
  end if;
  select * into strict owned from public.claim_editorial_run(k,d,'publication','pundit-v1','fresh');
  if jsonb_array_length(owned.previous_attempts) <> 3
     or owned.previous_attempts->2->'spend'->'totalUsd' is distinct from 'null'::jsonb
     or owned.previous_attempts->2->'spend'->'knownUsd' is distinct from '0.14'::jsonb then
    raise exception 'The latest partial estimate was lost';
  end if;
  -- A new mode must not leave an old running token usable on the same date.
  update public.editorial_runs set started_at=now()-interval '4 hours' where id=owned.id;
  if not exists (select from public.claim_editorial_run(k||'-private',d,'full_rehearsal','pundit-v1','different')) then
    raise exception 'Failed to reclaim an expired claim across modes';
  end if;
  if exists (select from public.editorial_runs where id=owned.id and status='running') then
    raise exception 'An expired writer in a different mode still owns the day';
  end if;
  -- The same manual catch-up request cannot acquire a second day or
  -- switch to publication on a different deployment, even after a retry.
  select * into strict owned from public.claim_editorial_run(
    k||'-first',d+1,'full_rehearsal','pundit-v1',token);
  update public.editorial_runs set status='failed' where id=owned.id;
  if exists (select from public.claim_editorial_run(k||'-next',d+2,'full_rehearsal','pundit-v1',token))
    or exists (select from public.claim_editorial_run(k||'-release',d+1,'publication','pundit-v1',token)) then
    raise exception 'A manual request acquired a different date or mode';
  end if;
  perform public.claim_editorial_run(k||'-first',d+1,'full_rehearsal','pundit-v1',token||'-fresh');
  if exists (select from public.claim_editorial_run(k||'-next',d+2,'full_rehearsal','pundit-v1',token)) then
    raise exception 'A historic request ID could be reused';
  end if;
  select * into strict owned from public.claim_editorial_run(
    reviewed,d+3,'editorial','pundit-v1','one-review');
  if exists (select from public.claim_editorial_run(
      k||'-normal',d+3,'publication','pundit-v1','daily')) then
    raise exception 'A normal run overlapped paid recovery';
  end if;
  update public.editorial_runs set status='failed' where id=owned.id;
  if exists (select from public.claim_editorial_run(
      reviewed,d+3,'editorial','pundit-v1','second-review')) then
    raise exception 'A different request ID bought the exact same approved recovery';
  end if;
end;
$test$;
rollback;
