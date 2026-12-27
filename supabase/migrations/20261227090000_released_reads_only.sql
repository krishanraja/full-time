-- A listener role could read a recording on its own status alone, an archive
-- script of any status, an open forecast, and every working column beside
-- them. Match the rules the app already applies, and share only the columns
-- it asks for. Service access, stored rows and public pages stay as they are.
begin;
set local lock_timeout = '5s';

-- Restrictive rules still hold if someone later adds a wider public policy.
create policy "Completed public days" on public.daily_drops
  as restrictive for select to anon, authenticated using (
    isfinite(coverage_date)
    and coverage_date < (now() at time zone 'Europe/London')::date
    and (status = 'off_day' or (status = 'published' and published_at <= now()
      and (published_at at time zone 'Europe/London')::date >= coverage_date))
  );

create policy "Released daily audio" on public.pundit_variants
  as restrictive for select to anon, authenticated using (
    status = 'published' and published_at <= now()
    and audio_duration_sec > 0 and audio_bytes between 1 and 9007199254740991
    and audio_url ~* '^https://[a-z0-9][a-z0-9.-]*(:[0-9]{1,5})?/[^[:space:]]+$'
    and coalesce(substring(audio_url from '(?i)^https://[^/:]+:([0-9]{1,5})/')::int,443)
      between 1 and 65535
    and exists (
      select 1 from public.daily_drops d
      where d.id = drop_id and d.status = 'published'
        and d.published_at <= now()
        and (pundit_variants.published_at at time zone 'Europe/London')::date >= d.coverage_date
        and d.coverage_date < (now() at time zone 'Europe/London')::date
    )
  );

-- Keep released transcripts that have no audio or predate the cross-check.
create policy "Released archive transcripts" on public.episodes
  as restrictive for select to anon, authenticated using (
    status = 'published' and published_at <= now()
    and exists (
      select 1 from public.matches m
      left join public.match_context c on c.match_id = m.id
      where m.id = episodes.match_id and m.league_id = 'af_39'
        and m.status = 'finished' and m.kickoff_at <= episodes.published_at
        and c.feeds_agree is distinct from false
    )
  );

create policy "Settled calls only" on public.prediction_ledger
  as restrictive for select to anon, authenticated using (
    locked_at is not null and settled_at is not null
    and status in ('correct','partly_correct','wrong','unjudgeable')
  );

-- A row rule cannot limit which columns travel with an eligible row. Leave out
-- voice directions, raw transcripts, storage paths, worker checks and costs.
revoke all on public.daily_drops, public.pundit_variants, public.episodes,
  public.prediction_ledger from public, anon, authenticated;
grant select (id, coverage_date, canonical_pundit, status, published_at)
  on public.daily_drops to anon, authenticated;
grant select (id, drop_id, pundit_id, spec_version, title, description,
  display_script, audio_url, audio_bytes, audio_duration_sec, share_image_url,
  status, published_at)
  on public.pundit_variants to anon, authenticated;
grant select (id, match_id, status, title, hook, script, duration_sec, badge,
  audio_url, og_image_url, published_at)
  on public.episodes to anon, authenticated;
-- The settled result page checks a call against its stored result. The two
-- scores stay private, so PUBLIC_FORECAST_SCORES_ENABLED must stay false.
grant select (id, pundit_id, match_id, kickoff_at, locked_at,
  shared_probabilities, pundit_probabilities, thesis, measurable_advantage,
  indicator, expected_turning_point, evidence_refs, adjustment_evidence_refs,
  falsifier, evaluation_rule, status, settlement, receipt, settled_at)
  on public.prediction_ledger to anon, authenticated;

-- No page reads the forecast model as a listener.
drop policy if exists "Passing active forecast is public" on public.forecast_models;
revoke all on public.forecast_models from public, anon, authenticated;
commit;
