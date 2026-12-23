-- Run in a disposable test database. Intentional historical invalid rows are
-- created inside this transaction under the old trigger to test migration safety.
begin;
do $$ begin
 if current_database() !~ '^ft(receipts|cycle|proof|edge|local|check[0-9]*)$'
    or inet_server_addr() is not null and inet_server_addr() not in ('127.0.0.1','::1')
   then raise exception 'Local Full Time test database only'; end if;
end $$;

insert into public.leagues(id, name, country) values ('af_39','Premier League','England')
  on conflict do nothing;
insert into public.teams(id, league_id, name, short) values
 ('lock.one','af_39','One','ONE'), ('lock.two','af_39','Two','TWO');
insert into public.matches(id,league_id,kickoff_at,status,home_team_id,away_team_id,home_score,away_score)
 select 'lock.'||i, 'af_39', now() + case when i=1 then interval '1 day' else -interval '1 day' end,
 case when i=1 then 'scheduled' else 'finished' end,'lock.one','lock.two',
 case when i>1 then 2 end, case when i>1 then 1 end
 from generate_series(1,4) i;
insert into public.match_context(match_id, feeds_agree) values ('lock.2',true), ('lock.3',false), ('lock.4',true);
insert into public.match_stats(match_id,home_shots,away_shots) values ('lock.2',7,5),('lock.3',7,5), ('lock.4',7,5);

-- Install two historical open records as the test database owner. Restore
-- trigger firing before switching to the service role. All changes roll back.
set local session_replication_role = replica;
insert into public.prediction_ledger
 (pundit_id,match_id,kickoff_at,locked_at,shared_probabilities,pundit_probabilities,
  thesis,measurable_advantage,indicator,expected_turning_point,evidence_refs,falsifier,evaluation_rule)
select 'gaffer',id,kickoff_at,kickoff_at-interval '2 hours',
 '{"home":0.5,"draw":0.2,"away":0.3}','{"home":0.5,"draw":0.2,"away":0.3}',
 'One to win','Shots','Attempts','Full time','{fixture.shots}','Fewer shots',
 '{"metric":"home_shot_margin","operator":"gte","value":0}' from public.matches where id in ('lock.2','lock.3');
set local session_replication_role = origin;
set local role service_role;
do $test$
declare
 item public.prediction_ledger%rowtype;
 outcome jsonb := '{"rule":{"metric":"home_shot_margin","operator":"gte","value":0},"observed":2,"outcome":"home"}';
 caught boolean;
begin
 select * into strict item from public.prediction_ledger where match_id='lock.2';
 item.id:=gen_random_uuid();
 item.match_id:='lock.4';
 caught:=false;
 begin
   insert into public.prediction_ledger select (item).*;
 exception when check_violation then caught:=true; end;
 if not caught then raise exception 'A backdated call was accepted after kickoff'; end if;
 item.match_id:='lock.1';
 item.kickoff_at:=(select kickoff_at from public.matches where id=item.match_id);
 item.locked_at:=clock_timestamp()-interval '2 days';
 insert into public.prediction_ledger select (item).* returning * into item;
 if item.locked_at<transaction_timestamp() or item.locked_at>=item.kickoff_at then
  raise exception 'The server did not timestamp a new lock'; end if;
 caught:=false;
 begin
  update public.prediction_ledger set thesis='Edited in place' where match_id='lock.1';
 exception when check_violation then caught:=true; end;
 if not caught then raise exception 'Pre-kickoff edit changed the call'; end if;
 caught:=false;
 begin
  update public.prediction_ledger set status='correct', settlement=outcome, settled_at=now(),receipt='Checked' where match_id='lock.3';
 exception when check_violation then caught:=true; end;
 if not caught then raise exception 'Disputed match settled'; end if;
 caught:=false;
 begin
  update public.prediction_ledger set status='correct', settlement=outcome||'{"observed":3}', settled_at=now(),receipt='Checked' where match_id='lock.2';
 exception when check_violation then caught:=true; end;
 if not caught then raise exception 'A superseded observation settled'; end if;
 caught:=false;
 begin
  update public.prediction_ledger set status='correct', settlement=outcome||'{"outcome":"away"}', settled_at=now(), receipt='Checked' where match_id='lock.2';
 exception when check_violation then caught:=true; end;
 if not caught then raise exception 'Contradictory score settled'; end if;
 update public.prediction_ledger set status='correct',settlement=outcome,settled_at=now(),receipt='Checked' where match_id='lock.2';
 if not found then raise exception 'Valid settlement missing'; end if;
 caught:=false;
 begin
  update public.prediction_ledger set receipt='Revision after settlement' where match_id='lock.2';
 exception when check_violation then caught:=true; end;
 if not caught then raise exception 'Receipt changed after settlement'; end if;
end $test$;
reset role;
-- Observe the existing visibility. This test does not alter grants or RLS.
-- Before registration is ever enabled, the raw policy and compatibility
-- endpoint need a separate decision. Invert this expectation after cutover.
set local role anon;
do $visibility$
begin
 if not exists (
    select 1 from public.prediction_ledger where match_id='lock.1' and status='open'
    and shared_probabilities is not null and pundit_probabilities is not null
 ) then raise exception 'Review the changed forecast access boundary'; end if;
end $visibility$;
select match_id, status from public.prediction_ledger where match_id like 'lock.%' order by match_id;
reset role;
rollback;
