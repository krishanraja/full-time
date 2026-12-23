-- Anonymous Supabase sessions have a uid and use the authenticated role.
-- They are still guests. Apply the same eligibility rule to a direct insert
-- as to one from the player. Keep old archive receipts and policies intact.
begin;
alter policy "Published editions only" on public.listens
  with check (
    variant_id is null or (
      user_id = (select auth.uid()) and
      (select auth.uid()) is not null and
      (select auth.jwt() ->> 'is_anonymous') = 'false' and
      listened_at = now() and
      exists (
        select 1 from public.pundit_variants v
        join public.daily_drops d on d.id = v.drop_id
        where v.id = variant_id and v.status = 'published' and d.status = 'published'
          and v.published_at <= now() and d.published_at <= now()
          and isfinite(d.coverage_date)
          and d.coverage_date < (now() at time zone 'Europe/London')::date
          and (d.published_at at time zone 'Europe/London')::date >= d.coverage_date
          and (v.published_at at time zone 'Europe/London')::date >= d.coverage_date
          -- Check stored metadata only. PostgreSQL cannot attest to a play.
          and v.audio_bytes between 1 and 9007199254740991
          and v.audio_duration_sec > 0
          and v.audio_url ~* '^https://[a-z0-9][a-z0-9.-]*(:[0-9]{1,5})?/[^[:space:]]+$'
          and coalesce(substring(v.audio_url from '(?i)^https://[^/:]+:([0-9]{1,5})/')::int,443)
            between 1 and 65535
      )
    )
  );
commit;
