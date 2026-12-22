-- Disposable migrated database only. A late trigger simulates the second
-- write failing after the run update. The test transaction always rolls back.
begin;

create function pg_temp.refuse_mirror() returns trigger language plpgsql as $$
begin
  if new.promise_checks ? 'forceRollback' then
    raise check_violation using message='Synthetic rehearsal constraint';
  end if;
  return new;
end;
$$;
create trigger test_receipt_rollback before insert or update on public.rehearsal_runs
  for each row execute function pg_temp.refuse_mirror();

do $test$
declare
  d date := '2026-09-08';
  receipt jsonb := '{"passed":false,"spend":{"totalUsd":null,"knownUsd":0.003}}';
  owned public.editorial_runs;
  mirror public.rehearsal_runs;
  finished timestamptz;
  confirmed uuid;
  endpoint text := 'public.finish_editorial_attempt(uuid,uuid,text,text,uuid,integer,jsonb,text)';
begin
  if has_function_privilege('anon',endpoint,'execute')
     or has_function_privilege('authenticated',endpoint,'execute')
     or not has_function_privilege('service_role',endpoint,'execute') then
    raise exception 'Completion is not exclusive to the service';
  end if;
  select * into strict owned from public.claim_editorial_run(
    'fixture-completion-'||gen_random_uuid(),d,'full_rehearsal','pundit-v1','local-only'
  );
  begin
    perform public.finish_editorial_attempt(owned.id,owned.claim_token,'failed',
      'does-not-exist',null,0,receipt || '{"forceRollback":true}'::jsonb,'No match');
    raise exception 'A late constraint was ignored';
  exception when check_violation then
    if sqlerrm<>'Synthetic rehearsal constraint' then raise; end if;
  end;
  if not exists (select from public.editorial_runs where id=owned.id and status='running'
                  and finished_at is null and promise_checks='{}')
     or exists(select from public.rehearsal_runs where editorial_run_id=owned.id) then
    raise exception 'Only half of a decision rolled back';
  end if;

  select public.finish_editorial_attempt(owned.id,owned.claim_token,'failed',
    'does-not-exist',null,0,receipt,'No match') into confirmed;
  select finished_at into strict finished from public.editorial_runs
    where id=owned.id and status='failed' and match_id is null;
  select * into strict mirror from public.rehearsal_runs where editorial_run_id=owned.id;
  if confirmed is distinct from owned.id or finished is null or mirror.passed
     or mirror.completed_at is distinct from finished
     or mirror.promise_checks->>'requestedMatchId' is distinct from 'does-not-exist'
     or mirror.promise_checks is distinct from (
       select promise_checks from public.editorial_runs where id=owned.id
     ) or mirror.deadline_at is distinct from timestamptz '2026-09-09 05:45:00+00'
     then raise exception 'Incomplete or incorrectly dated receipt'; end if;

  perform public.finish_editorial_attempt(owned.id,owned.claim_token,'failed',
    'does-not-exist',null,0,receipt,'No match');
  begin
    perform public.finish_editorial_attempt(owned.id,owned.claim_token,'failed',
      'changed',null,0,receipt,'No match');
    raise exception 'A changed reply was accepted';
  exception when raise_exception then
    if sqlerrm not like '%changed before completion%' then raise; end if;
  end;
  if exists(select from public.rehearsal_runs where editorial_run_id=owned.id
    and (completed_at<>finished or promise_checks<>mirror.promise_checks)) then
    raise exception 'Retry changed an existing decision';
  end if;

  select * into strict owned from public.claim_editorial_run(
    'fixture-publication-'||gen_random_uuid(),d,'publication','pundit-v1','local-only'
  );
  begin
    perform public.finish_editorial_attempt(owned.id,owned.claim_token,'passed',
      null,null,1,'{"passed":true}',null);
    raise exception 'Publication bypassed listening review';
  exception when raise_exception then
    if sqlerrm<>'Invalid editorial completion' then raise; end if;
  end;
  perform public.finish_editorial_attempt(owned.id,owned.claim_token,'failed',
    null,null,0,receipt,'No match');
  if exists(select from public.rehearsal_runs where editorial_run_id=owned.id) then
    raise exception 'Publication counted as a rehearsal';
  end if;
end;
$test$;
rollback;

