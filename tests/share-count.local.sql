-- Disposable local database only. Every listener, link and show here is
-- invented and leaves with this transaction. The cases J01 to J19 are the
-- growth repository's own (tests/fixtures/share-readiness.json).
begin;
do $guard$
begin
  if inet_server_addr() is not null and inet_server_addr() not in ('127.0.0.1', '::1') then
    raise exception 'Use a local socket or loopback connection';
  end if;
end;
$guard$;
insert into public.daily_drops(id,coverage_date,status,published_at,harness_version)
  values ('94200000-0000-4000-8000-100000000001','2001-01-03','published',now(),'local-test');
insert into public.pundit_variants (
  id,drop_id,pundit_id,spec_version,thesis,beat_outline,title,description,display_script,
  spoken_script,performance_plan,audio_url,audio_bytes,audio_duration_sec,share_image_url,
  transcript,script_identity_verified,audio_quality,audio_quality_verified_at,harness_version,status,published_at
) select id::uuid,'94200000-0000-4000-8000-100000000001',pundit,1,'{}','[]','fixture','fixture',
  'fixture','fixture','[]','https://example.invalid/test.wav',1,1,'https://example.invalid/share',
  'fixture',true,'{"passed":true,"fixture":true}',now(),'local-test',status,now()
  from (values
    ('94200000-0000-4000-8000-100000000011','zen','published'),
    ('94200000-0000-4000-8000-100000000012','gaffer','draft')
  ) as fixture(id,pundit,status);

create function pg_temp.h(t text) returns text language sql as
  $$ select encode(sha256(convert_to(t,'UTF8')),'hex') $$;
create function pg_temp.counts(p_start date) returns text language sql as $$
  select string_agg(value::text, ',' order by array_position(array['attributed_new_completers',
    'brand_post_new_listeners','untokenised_new_listeners'], metric))
  from public.share_week(p_start) where creative_id is null and metric not in ('shares_created','sharing_listeners')
$$;
create temp table step(id text, seq int, who text, act text, at timestamptz, arg text);
create temp table want(id text primary key, counts text);
insert into want values
  ('J01','1,0,0'),('J02','1,0,0'),('J03','0,0,0'),('J04','0,0,0'),('J05','0,0,0'),('J06','0,0,0'),
  ('J07','0,0,0'),('J08','1,0,0'),('J09','0,1,0'),('J10','1,0,0'),('J11','0,0,1'),('J12','0,0,1'),
  ('J13','1,0,0'),('J14','1,0,0'),('J15','0,0,0'),('J16','0,0,0'),('J17','0,0,0'),('J18','2,0,0'),
  ('J19','1,0,0');
-- visit arg: token|creative. finish arg: which show. J04 (a robot) and J17 (a
-- refusal) never reach the database; the app tests prove that. J05 to J07 send
-- no finish, except J05's, which is for a show that was never published.
insert into step values
  ('J01',1,'a','visit','2026-12-15 10:00Z','fan|'),('J01',2,'a','finish','2026-12-15 10:15Z','live'),
  ('J02',1,'a','visit','2026-12-15 10:00Z','fan|'),('J02',2,'a','finish','2026-12-15 10:15Z','live'),
  ('J02',3,'a','finish','2026-12-15 10:16Z','live'),('J02',4,'a','finish','2026-12-16 10:15Z','live'),
  ('J03',1,'a','visit','2026-12-01 10:00Z','|'),('J03',2,'a','finish','2026-12-01 10:15Z','live'),
  ('J03',3,'a','visit','2026-12-15 10:00Z','fan|'),('J03',4,'a','finish','2026-12-15 10:15Z','live'),
  ('J05',1,'a','visit','2026-12-15 10:00Z','fan|'),('J05',2,'a','finish','2026-12-15 10:15Z','draft'),
  ('J06',1,'a','visit','2026-12-15 10:00Z','fan|'),('J07',1,'a','visit','2026-12-15 10:00Z','fan|'),
  ('J08',1,'a','visit','2026-12-15 10:00Z','clip|'),('J08',2,'a','finish','2026-12-15 10:15Z','live'),
  ('J09',1,'a','visit','2026-12-15 10:00Z','|TT_CLASH_CLIP_C01_H01_V1_20261020'),
  ('J09',2,'a','finish','2026-12-15 10:15Z','live'),
  ('J10',1,'a','visit','2026-12-15 10:00Z','fan|TT_CLASH_CLIP_C01_H01_V1_20261020'),
  ('J10',2,'a','finish','2026-12-15 10:15Z','live'),
  ('J11',1,'a','visit','2026-12-15 10:00Z','|'),('J11',2,'a','visit','2026-12-17 10:00Z','fan|'),
  ('J11',3,'a','finish','2026-12-17 10:15Z','live'),
  ('J12',1,'a','visit','2026-12-15 10:00Z','made-up|'),('J12',2,'a','finish','2026-12-15 10:15Z','live'),
  ('J13',1,'a','visit','2026-12-13 23:55Z','fan|'),('J13',2,'a','finish','2026-12-14 00:05Z','live'),
  ('J14',1,'a','visit','2026-12-13 10:00Z','fan|'),('J14',2,'a','finish','2026-12-20 10:00Z','live'),
  ('J15',1,'a','visit','2026-12-13 10:00Z','fan|'),('J15',2,'a','visit','2026-12-19 10:00Z','clip|'),
  ('J15',3,'a','finish','2026-12-20 10:00:01Z','live'),
  ('J16',1,'a','visit','2026-12-20 23:58Z','fan|'),('J16',2,'a','finish','2026-12-21 00:03Z','live'),
  ('J18',1,'a','visit','2026-12-15 10:00Z','fan|'),('J18',2,'b','visit','2026-12-15 11:00Z','fan|'),
  ('J18',3,'a','finish','2026-12-15 10:15Z','live'),('J18',4,'b','finish','2026-12-15 11:15Z','live'),
  ('J19',1,'a','visit','2026-12-15 10:00Z','fan|'),('J19',2,'a','visit','2026-12-15 12:00Z','clip|'),
  ('J19',3,'a','finish','2026-12-15 12:15Z','live');

do $test$
declare
  drop_one constant uuid := '94200000-0000-4000-8000-100000000001';
  c record; s record; got text; fn text;
begin
  foreach fn in array array[
    'public.record_share_link(text,text,uuid,text,text,text,timestamptz)',
    'public.record_first_visit(text,text,text,timestamptz)',
    'public.record_first_finish(text,uuid,timestamptz)','public.share_week(date)'] loop
    if has_function_privilege('anon',fn,'execute') or has_function_privilege('authenticated',fn,'execute')
      or not has_function_privilege('service_role',fn,'execute') then
      raise exception 'Only the service may call %', fn;
    end if;
  end loop;
  if has_table_privilege('anon','public.share_links','select')
    or has_table_privilege('authenticated','public.share_first_visits','select') then
    raise exception 'Listeners can read the share tables';
  end if;

  for c in select * from want order by id loop
    delete from public.share_first_visits;
    delete from public.share_links;
    if not public.record_share_link(pg_temp.h('fan'),pg_temp.h('sharer'),drop_one,'zen','show','whatsapp','2026-11-30 09:00Z')
      or not public.record_share_link(pg_temp.h('clip'),pg_temp.h('sharer'),drop_one,'zen','clip',null,'2026-12-14 00:00Z')
    then raise exception 'A link to a published show was refused'; end if;
    -- J13 to J15 first arrive before the 14th, on the older link.
    for s in select * from step where id = c.id order by seq loop
      if s.act = 'visit' then
        perform public.record_first_visit(pg_temp.h(s.who),
          case when split_part(s.arg,'|',1) <> '' then pg_temp.h(split_part(s.arg,'|',1)) end,
          nullif(split_part(s.arg,'|',2),''), s.at);
      else
        perform public.record_first_finish(pg_temp.h(s.who), case s.arg
          when 'live' then '94200000-0000-4000-8000-100000000011'::uuid
          else '94200000-0000-4000-8000-100000000012'::uuid end, s.at);
      end if;
    end loop;
    got := pg_temp.counts('2026-12-14');
    if got is distinct from c.counts then raise exception '% gave % and not %', c.id, got, c.counts; end if;
    if c.id = 'J16' and pg_temp.counts('2026-12-21') <> '1,0,0' then
      raise exception 'J16 was not counted in the next week'; end if;
    if c.id = 'J09' and (select value from public.share_week('2026-12-14')
        where creative_id = 'TT_CLASH_CLIP_C01_H01_V1_20261020') is distinct from 1 then
      raise exception 'The post breakdown is missing'; end if;
    if (select value from public.share_week('2026-12-14') where metric = 'shares_created') <> 1 then
      raise exception 'Only the link made this week counts as created'; end if;
  end loop;

  if public.record_share_link(pg_temp.h('x'),pg_temp.h('sharer'),drop_one,'gaffer','show') then
    raise exception 'A link was made for a show that is not public'; end if;
  delete from public.share_first_visits; delete from public.share_links;
  if pg_temp.counts('2026-12-14') <> '0,0,0' then raise exception 'An empty week is not zero'; end if;

  -- A fan who shares twice is one sharer. A fan who shared only in another week is none.
  for s in select * from (values
    ('one','fan-a','2026-12-14 00:00Z'::timestamptz),('two','fan-a','2026-12-18 09:00Z'),
    ('three','fan-b','2026-12-20 23:59:59Z'),('early','fan-c','2026-12-13 23:59:59Z'),
    ('late','fan-d','2026-12-21 00:00Z')) as link(token,sharer,at) loop
    perform public.record_share_link(pg_temp.h(s.token),pg_temp.h(s.sharer),drop_one,'zen','show',null,s.at);
  end loop;
  select string_agg(value::text, ',' order by metric) into got from public.share_week('2026-12-14')
    where metric in ('shares_created','sharing_listeners');
  if got is distinct from '3,2' then raise exception 'Shares and sharers gave % and not 3,2', got; end if;
end;
$test$;
rollback;
