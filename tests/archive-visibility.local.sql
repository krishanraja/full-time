-- Local policy proposal only. The transaction always rolls back, including
-- the new policy. No live or migration-chain grants or changes.
begin;
do $check$
begin
  if (inet_server_addr() is not null and inet_server_addr() not in ('127.0.0.1', '::1'))
     or current_database() !~ '^ft(local|cycle|proof|edge|receipts)$' then
    raise exception 'Use an isolated local Full Time test database';
  end if;
end;
$check$;

insert into public.leagues(id, name, country) values
  ('af_39','Premier League','England'), ('test_other_comp','Other','England')
  on conflict do nothing;
insert into public.teams(id, name, short, league_id) values
  ('archive_test_h','Home','HOM','af_39'), ('archive_test_a','Away','AWY','af_39');
insert into public.matches(id,league_id,home_team_id,away_team_id,kickoff_at,status)
select 'archive_r_'||i, case when i=9 then 'test_other_comp' else 'af_39' end,
  'archive_test_h','archive_test_a',now()-interval '2 days',
  case when i=8 then 'scheduled' else 'finished' end from generate_series(1,11)i;
insert into public.match_context(match_id, feeds_agree) values ('archive_r_10',false);
insert into public.episodes(match_id,status,title,hook,script,duration_sec,audio_url,published_at)
select 'archive_r_'||i, case i when 3 then 'draft' when 4 then 'held' when 5 then 'failed'
  when 11 then 'verifying' else 'published' end,
  'Fixture','Archive test','Synthetic transcript',120,
  case when i=2 then null else 'https://media.invalid/sample.mp3' end,
  now() + case i when 6 then interval '1 day' when 7 then interval '-3 days' else interval '-1 day' end
  from generate_series(1,11)i;

set local role anon;
select count(*) as visible_before from public.episodes where match_id like 'archive\_r\_%';
reset role;

-- Restrict draft visibility without hiding legitimately released transcripts
-- that predate the cross-check or lack audio. Application checks still reject
-- bad media URLs. No changes to the storage bucket are implied here.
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

do $verify$
declare
  viewer text;
  ids text[];
begin
  foreach viewer in array array['anon','authenticated','service_role'] loop
    execute format('set local role %I',viewer);
    select array_agg(match_id order by match_id) into ids from public.episodes
      where match_id like 'archive\_r\_%';
    reset role;
    if viewer = 'service_role' then
      if cardinality(ids) is distinct from 11 then raise exception 'Service review impaired'; end if;
    elsif ids is distinct from array['archive_r_1','archive_r_2'] then
      raise exception 'Unexpected transcript access for %: %',viewer,ids;
    end if;
  end loop;
end;
$verify$;
rollback;
select 'PASS' as result, 'two published transcripts for both public roles, eleven for service' as tested,
  not exists(select 1 from pg_policies where tablename='episodes' and policyname='Released archive transcripts') as restored;
