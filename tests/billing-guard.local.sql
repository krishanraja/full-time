-- Owner and billing guard check for a fresh, disposable local database.
begin;
do $guard$
begin
  if inet_server_addr() is not null and inet_server_addr() not in ('127.0.0.1', '::1') then
    raise exception 'Use a local socket or loopback connection';
  end if;
end;
$guard$;

insert into auth.users (id,email,is_anonymous) values
  ('15613986-1111-4333-8fff-111111111111','paid@example.invalid',false),
  ('15613986-1111-4333-8fff-222222222222','unpaid@example.invalid',false);

set local role service_role;
update public.profiles set plan='pro', stripe_subscription_id='fixture', price_id='fixture',
  stripe_customer_id='fixture', subscription_status='active', current_period_end=now()+interval '2 hours'
  where id='15613986-1111-4333-8fff-111111111111';
do $test$
begin
  if not exists(select 1 from public.profiles where id='15613986-1111-4333-8fff-111111111111' and plan='pro') then
    raise exception 'The service could not record the fixture';
  end if;
end;
$test$;

set local role authenticated;
set local request.jwt.claims='{"sub":"15613986-1111-4333-8fff-222222222222","role":"authenticated","is_anonymous":false}';
do $test$
declare
  other constant uuid := '15613986-1111-4333-8fff-111111111111';
  self constant uuid := '15613986-1111-4333-8fff-222222222222';
begin
  if exists(select 1 from public.profiles where id=other) then
    raise exception 'Another account’s billing was visible';
  end if;
  update public.profiles set display_name='other' where id=other;
  if found then raise exception 'Another account’s profile was writable'; end if;
  update public.profiles set plan='pro', stripe_subscription_id='test', price_id='test',
    stripe_customer_id='test', subscription_status='active',current_period_end=now()+interval '1 day',
    voice_style_pref='romantic' where id=self;
  if not exists (
    select 1 from public.profiles where id=self and plan='free' and stripe_subscription_id is null
      and stripe_customer_id is null and subscription_status is null and current_period_end is null
      and price_id is null and voice_style_pref='romantic'
  ) then raise exception 'Self-service billing guard changed or blocked a preference'; end if;
end;
$test$;

set local request.jwt.claims='{"sub":"15613986-1111-4333-8fff-111111111111","role":"authenticated","is_anonymous":false}';
do $test$
begin
  update public.profiles set plan='free',stripe_customer_id=null,voice_style_pref='gaffer'
    where id='15613986-1111-4333-8fff-111111111111';
  if not exists (select 1 from public.profiles
    where id='15613986-1111-4333-8fff-111111111111' and stripe_customer_id='fixture'
      and plan='pro' and voice_style_pref='gaffer') then
    raise exception 'Account update lost billing state';
  end if;
end;
$test$;
rollback;
select count(*) as leftover_accounts from auth.users where id in
  ('15613986-1111-4333-8fff-111111111111','15613986-1111-4333-8fff-222222222222');
