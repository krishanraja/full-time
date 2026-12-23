-- A displayed allowance is advisory. Serialise the decision before a
-- legacy request can start. This does not enable generation or grant access.
create or replace function public.check_archive_reservation()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  account public.profiles%rowtype;
  allowance integer := 3;
begin
  -- Lock in the same order for every caller. Under PostgREST's default
  -- READ COMMITTED, the following queries see the last holder's commit.
  select * into strict account from public.profiles where id = new.user_id for no key update;
  perform 1 from public.matches where id = new.match_id for no key update;
  if not found then raise exception 'unknown archive match'; end if;

  if exists (select from public.episodes where match_id = new.match_id)
    or exists (select from public.generation_requests
               where match_id = new.match_id and status in ('running','done'))
  then
    raise exception 'archive match already reserved' using errcode = '23505';
  end if;

  -- Use the same period and daily limits as src/lib/entitlement.ts.
  new.created_at := clock_timestamp();
  if account.plan = 'pro' and account.subscription_status in ('active','trialing')
      and isfinite(account.current_period_end) and account.current_period_end > new.created_at then
    allowance := 25;
  end if;
  if (select count(*) from public.generation_requests
        where user_id = new.user_id and status <> 'failed'
          and created_at >= date_trunc('day', new.created_at, 'UTC')) >= allowance
  then
    raise exception 'daily archive limit reached' using errcode = '23514';
  end if;
  return new;
end;
$$;

create trigger archive_reservation
  before insert on public.generation_requests
  for each row when (new.status = 'running')
  execute function public.check_archive_reservation();
