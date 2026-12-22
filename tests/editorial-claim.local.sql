-- Run only on a disposable migrated database. No provider work.
begin;
do $test$
declare
  k text := 'fixture-claim-' || gen_random_uuid();
  d date := '2026-10-08';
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
  update public.editorial_runs set status='failed' where id=owned.id;
  select * into strict owned from public.claim_editorial_run(k,d,'publication','pundit-v1','retry');
  if owned.request_id <> 'retry' then raise exception 'Failed run could not recover'; end if;
end;
$test$;
rollback;
