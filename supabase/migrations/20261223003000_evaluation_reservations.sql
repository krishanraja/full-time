-- Reserve the exact (match, pundit, harness, spec) slot before model work.
-- Existing completed rows and their reviews do not change. A reservation
-- carries no candidate or score and cannot stand in for an evaluation.
alter table public.evaluation_runs
  drop constraint evaluation_runs_status_check,
  drop constraint evaluation_runs_attempts_check,
  add constraint evaluation_runs_result_check check (
    (status = 'reserved' and attempts = 0 and not hard_gate_pass
      and candidate = '{}'::jsonb and qualitative_scores = '{}'::jsonb)
    or (status in ('approved','quarantined','failed') and attempts between 1 and 3)
  );

create function public.guard_evaluation_slot()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  agreement boolean;
begin
  if tg_op = 'UPDATE' then
    if old.status <> 'reserved' or new.status = 'reserved'
      or (new.id,new.match_id,new.pundit_id,new.harness_version,new.spec_version,new.blind_label)
        is distinct from
        (old.id,old.match_id,old.pundit_id,old.harness_version,old.spec_version,old.blind_label)
      or exists (select 1 from public.evaluation_reviews where evaluation_run_id = old.id)
    then
      raise exception 'The evaluation slot has already been used or changed';
    end if;
  end if;
  if new.status = 'reserved' or tg_op = 'UPDATE' then
    perform from public.evaluation_matches
     where match_id = new.match_id and founder_approved for share;
    if not found then raise exception 'The evaluation match is not approved'; end if;
    -- A missing confirmation may be deliberate in a poor-data exercise.
    -- Lock the existing row through the write to reject an intervening dispute.
    select feeds_agree into agreement from public.match_context
     where match_id = new.match_id for share;
    if agreement is false then raise exception 'The evaluation match is disputed'; end if;
  end if;
  return new;
end;
$$;

revoke all on function public.guard_evaluation_slot() from public, anon, authenticated;
create trigger guard_evaluation_slot before insert or update on public.evaluation_runs
  for each row execute function public.guard_evaluation_slot();
