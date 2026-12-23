-- No recording, flags or grants. Exercise the dormant ledger as the
-- database owner in the disposable fixture and roll back all rows.
begin;
set local timezone = 'Pacific/Kiritimati';
do $test$
declare
  listener uuid := gen_random_uuid();
  other uuid := gen_random_uuid();
  boundary timestamptz := date_trunc('day', clock_timestamp(), 'UTC');
begin
  if current_database() <> 'ftlocal' or inet_server_addr() is not null then
    raise exception 'Use the isolated socket-only operations fixture';
  end if;
  insert into auth.users(id,email,is_anonymous) values
    (listener,'legacy-free@example.invalid',false), (other,'legacy-other@example.invalid',false);
  insert into public.leagues(id,name,country) values ('af_39','Premier League','England') on conflict do nothing;
  insert into public.teams(id,name,short,league_id) values
    ('reserve_h','Home','HOM','af_39'), ('reserve_a','Away','AWY','af_39');
  insert into public.matches(id,league_id,home_team_id,away_team_id,kickoff_at,status,home_score,away_score)
    select 'reserve_'||i,'af_39','reserve_h','reserve_a',now()-interval '1 day','finished',1,0
    from generate_series(1,30)i;
  insert into public.episodes(match_id,status,title,hook,script,duration_sec)
    values ('reserve_30','held','Test','Test','Held',120);
  insert into public.generation_requests(user_id,match_id,status,created_at)
    values (listener,'reserve_29','done',boundary-interval '1 second'),
      (listener,'reserve_1','failed',boundary);
  insert into public.generation_requests(user_id,match_id,created_at)
    select listener,'reserve_'||i,boundary-interval '1 day' from generate_series(1,3)i;
  if (select count(*) from public.generation_requests
      where user_id = listener and created_at >= boundary and status <> 'failed') <> 3 then
    raise exception 'Requests must use the server clock';
  end if;

  -- A second listener has a full allowance. None of these may be remade.
  for i in 1..3 loop
    begin
      insert into public.generation_requests(user_id,match_id)
        values (other,'reserve_'|| (array[1,29,30])[i]);
      raise exception 'Accepted a running, completed or held match';
    exception when unique_violation then null;
    end;
  end loop;
  for i in 1..4 loop
    if i > 1 then
      update public.profiles set plan='pro',
        subscription_status=case when i=2 then 'past_due' else 'active' end,
        current_period_end=case i when 2 then now()+interval '1 hour'
          when 3 then now() else null end
      where id=listener;
    end if;
    begin
      insert into public.generation_requests(user_id,match_id) values (listener,'reserve_4');
      raise exception 'Unverified paid entitlement received a fourth place';
    exception when check_violation then null;
    end;
  end loop;
  update public.profiles set plan='pro',subscription_status='trialing',current_period_end=now()+interval '1 hour'
    where id=listener;
  insert into public.generation_requests(user_id,match_id)
    select listener,'reserve_'||i from generate_series(4,25)i;
  begin
    insert into public.generation_requests(user_id,match_id) values (listener,'reserve_26');
    raise exception 'Accepted more than 25 requests';
  exception when check_violation then null;
  end;
  update public.generation_requests set status='failed' where match_id='reserve_25';
  insert into public.generation_requests(user_id,match_id) values (listener,'reserve_25');
end;
$test$;
rollback;
