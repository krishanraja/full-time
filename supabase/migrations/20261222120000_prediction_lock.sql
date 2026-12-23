-- A client-supplied timestamp is not proof of pre-kickoff registration.
-- Existing records stay in place. Reuse the existing trigger function,
-- its owner and its execute restrictions. No forecast switches change here.
create or replace function public.protect_prediction_registration()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  fixture public.matches%rowtype;
  stats public.match_stats%rowtype;
  receipt_time timestamptz;
  result text;
  metric text;
  actual jsonb;
  recorded jsonb;
begin
  if tg_op = 'DELETE' then
    raise exception 'A registered prediction is immutable' using errcode='23514';
  end if;
  if tg_op = 'UPDATE' then
    if new is not distinct from old then return new; end if;
    if old.status <> 'open' or new.status = 'open' or
       (to_jsonb(new) - array['status','settlement','receipt','settled_at','brier_score','log_loss'])
       is distinct from
       (to_jsonb(old) - array['status','settlement','receipt','settled_at','brier_score','log_loss']) then
      raise exception 'Only an open prediction can be settled once' using errcode='23514';
    end if;
  end if;

  -- Finished-match intake locks the same parent before replacing statistics.
  select * into fixture from public.matches where id = new.match_id for share;
  receipt_time := clock_timestamp();
  if not found or fixture.league_id <> 'af_39' or fixture.kickoff_at <> new.kickoff_at then
    raise exception 'The Premier League fixture has changed' using errcode='23514';
  end if;
  if tg_op = 'INSERT' then
    if fixture.status <> 'scheduled' or fixture.kickoff_at <= receipt_time or
       new.status <> 'open' or new.settlement is not null or new.receipt is not null or
       new.settled_at is not null or new.log_loss is not null or new.brier_score is not null then
      raise exception 'Registration requires an open call before kickoff' using errcode='23514';
    end if;
    new.locked_at := receipt_time;
    new.created_at := receipt_time;
    return new;
  end if;

  if fixture.status <> 'finished' or fixture.kickoff_at >= receipt_time or
     old.locked_at >= fixture.kickoff_at or
     fixture.home_score is null or fixture.away_score is null or
     fixture.home_score < 0 or fixture.away_score < 0 or
     not exists (select from public.match_context where match_id = fixture.id and feeds_agree) or
     new.settlement->'rule' is distinct from old.evaluation_rule or
     nullif(btrim(new.receipt), '') is null then
    raise exception 'Settlement requires the locked rule and a corroborated result' using errcode='23514';
  end if;
  result := case when fixture.home_score > fixture.away_score then 'home'
                 when fixture.home_score < fixture.away_score then 'away' else 'draw' end;
  if new.settlement->>'outcome' is distinct from result then
    raise exception 'The result changed during settlement' using errcode='23514';
  end if;

  select * into stats from public.match_stats where match_id = fixture.id;
  metric := old.evaluation_rule->>'metric';
  actual := case metric
    when 'result' then to_jsonb(result)
    when 'home_score' then to_jsonb(fixture.home_score)
    when 'away_score' then to_jsonb(fixture.away_score)
    when 'total_goals' then to_jsonb(fixture.home_score + fixture.away_score)
    when 'goal_difference' then to_jsonb(fixture.home_score - fixture.away_score)
    when 'home_xg_margin' then to_jsonb(stats.home_xg - stats.away_xg)
    when 'away_xg_margin' then to_jsonb(stats.away_xg - stats.home_xg)
    when 'home_shot_margin' then to_jsonb(stats.home_shots - stats.away_shots)
    when 'away_shot_margin' then to_jsonb(stats.away_shots - stats.home_shots)
    else to_jsonb(stats)->metric
  end;
  recorded := new.settlement->'observed';
  if actual is null or actual = 'null'::jsonb then
    if new.status <> 'unjudgeable' or recorded is distinct from 'null'::jsonb then
      raise exception 'No observation for this rule' using errcode='23514';
    end if;
  elsif new.status = 'unjudgeable' or
    (case when jsonb_typeof(actual) = 'number' and jsonb_typeof(recorded) = 'number'
      then abs(actual::numeric - recorded::numeric) > 0.0000001
      else actual is distinct from recorded end) then
    raise exception 'The registered observation changed during settlement' using errcode='23514';
  end if;
  new.settled_at := clock_timestamp();
  return new;
end;
$$;

create trigger verify_prediction_insert before insert on public.prediction_ledger
  for each row execute function public.protect_prediction_registration();
