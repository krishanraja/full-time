-- Exercise self read/write and signed-out roles inside a throwaway transaction.
begin;
-- Disposable local database only. Neither accounts nor published fixture
-- rows leave this transaction. No generation, billing or live access.
do $guard$
begin
  if inet_server_addr() is not null and inet_server_addr() not in ('127.0.0.1', '::1') then
    raise exception 'Use a local socket or loopback connection';
  end if;
end;
$guard$;
insert into auth.users(id, email, is_anonymous) values
  ('12223986-1111-4333-8fff-111111111111', 'test-one@example.invalid', false),
  ('12223986-1111-4333-8fff-222222222222', 'test-two@example.invalid', false),
  ('12223986-1111-4333-8fff-333333333333', 'test-guest@example.invalid', true);
insert into public.daily_drops(id,coverage_date,status,published_at,harness_version)
  values ('93200000-0000-4000-8000-100000000001','2001-01-02','published',now(),'local-test');
insert into public.pundit_variants (
  id,drop_id,pundit_id,spec_version,thesis,beat_outline,title,description,display_script,
  spoken_script,performance_plan,audio_url,audio_bytes,audio_duration_sec,share_image_url,
  transcript,script_identity_verified,audio_quality,audio_quality_verified_at,harness_version,status,published_at
) select id::uuid,'93200000-0000-4000-8000-100000000001',pundit,1,'{}','[]','fixture','fixture',
  'fixture','fixture','[]','https://example.invalid/test.wav',1,1,'https://example.invalid/share',
  'fixture',true,'{"passed":true,"fixture":true}',now(),'local-test',status,now()
  from (values
    ('93200000-0000-4000-8000-100000000011','zen','published'),
    ('93200000-0000-4000-8000-100000000012','gaffer','draft')
  ) as fixture(id,pundit,status);
insert into public.listens (user_id,variant_id)
  values ('12223986-1111-4333-8fff-111111111111','93200000-0000-4000-8000-100000000011');
set local role authenticated;
set local request.jwt.claims='{"sub":"12223986-1111-4333-8fff-222222222222","role":"authenticated","is_anonymous":false}';
do $test$
declare
  user_two constant uuid := '12223986-1111-4333-8fff-222222222222';
  other_user constant uuid := '12223986-1111-4333-8fff-111111111111';
  guest constant uuid := '12223986-1111-4333-8fff-333333333333';
  live constant uuid := '93200000-0000-4000-8000-100000000011';
  draft constant uuid := '93200000-0000-4000-8000-100000000012';
begin
  begin
    insert into public.listens(user_id,variant_id,started_on)
      values(user_two,live,(now() at time zone 'UTC')::date-1);
    raise exception 'Late receipt counted as a second day';
  exception when check_violation then null; end;
  begin
    insert into public.listens(user_id,variant_id,started_on)
      values(user_two,live,(now() at time zone 'UTC')::date+1);
    raise exception 'Future receipt accepted';
  exception when check_violation then null; end;
  if exists(select 1 from public.listens where user_id=other_user) then raise exception 'Other listens readable'; end if;
  begin
    insert into public.listens (user_id, variant_id) values(other_user,live);
    raise exception 'Cross-user accepted';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.listens(user_id,variant_id,listened_at) values(user_two,live,now()-interval '1 day');
    raise exception 'Backdated insert accepted';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.listens(user_id,variant_id) values(user_two,draft);
    raise exception 'Draft accepted';
  exception when insufficient_privilege then null; end;
  insert into public.listens(user_id,variant_id,started_on)
    values(user_two,live,(now() at time zone 'UTC')::date);
  if not exists(select 1 from public.listens where user_id=user_two and variant_id=live) then raise exception 'Cannot read own listen'; end if;
  begin
    insert into public.listens(user_id,variant_id) values(user_two,live);
    raise exception 'Duplicate accepted';
  exception when unique_violation then null; end;
  perform set_config('request.jwt.claims','{"sub":"12223986-1111-4333-8fff-333333333333","role":"authenticated","is_anonymous":true}',true);
  begin
    insert into public.listens(user_id,variant_id) values(guest,live);
    raise exception 'Anonymous account accepted';
  exception when insufficient_privilege then null; end;
end;
$test$;
set local role anon;
set local request.jwt.claims='{"role":"anon"}';
do $test$
begin
  begin
    insert into public.listens(user_id,variant_id) values(null,'93200000-0000-4000-8000-100000000011');
    raise exception 'Guest accepted';
  exception when insufficient_privilege then null; end;
end;
$test$;
rollback;
select 'PASS' as result, 'self read/write, other user, draft, backdate, day mismatch, duplicate, anonymous session, signed-out' as tested;
