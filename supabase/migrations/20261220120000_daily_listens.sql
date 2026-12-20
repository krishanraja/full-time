-- The daily player uses pundit_variants, while the original episode FK
-- still serves archive clips. Preserve existing rows and require one target.
begin;
alter table public.listens
  alter column episode_id drop not null,
  add column variant_id uuid references public.pundit_variants(id) on delete cascade,
  add constraint listens_one_target check (num_nonnulls(episode_id, variant_id) = 1);

-- Keep the existing insert and self-read policies. A new daily listen
-- must belong to a signed-in account and a currently published edition.
create policy "Published editions only" on public.listens
  as restrictive for insert to authenticated, anon
  with check (
    variant_id is null or (
      (select auth.uid()) is not null and listened_at = now() and
      exists (select 1 from public.pundit_variants v
              where v.id = variant_id and v.status = 'published')
    )
  );

-- One receipt per edition, account and UTC day, even across tabs.
create unique index listens_daily_edition_day on public.listens
  (user_id, variant_id, ((listened_at at time zone 'UTC')::date))
  where variant_id is not null;
create index listens_recent on public.listens (listened_at, user_id);
commit;
