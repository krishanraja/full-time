-- Only the restored local copy, after the synthetic match-day checks.
begin;
do $guard$
begin
  if inet_server_addr() is not null or current_database()<>'ftrestore' or current_user<>'local_admin'
    or current_setting('listen_addresses')<>'' or exists (select from public.listens) then
    raise exception 'Use the empty listener fixture in the private restored copy.';
  end if;
end;
$guard$;

insert into auth.users(id,email,is_anonymous)
select ('87000000-0000-4000-8000-00000000000'||i)::uuid,'test-'||i||'@example.invalid',
  case when i<>7 then i=3 end
from generate_series(1,8) i;

-- Two distinct dates, two voices on the same date, a mixed daily/archive
-- return, and a daily listener whose earlier start is outside the window.
insert into public.listens(user_id,variant_id,listened_at)
select ('87000000-0000-4000-8000-00000000000'||n)::uuid,v.id,now()-h*interval '1 hour'
from (values (1,36,'zen'), (1,12,'zen'), (2,12,'zen'), (2,12,'gaffer'),
             (5,12,'zen'), (6,12,'zen')) a(n,h,p)
join public.daily_drops d on d.coverage_date='2024-03-21'
join public.pundit_variants v on v.drop_id=d.id and v.pundit_id=a.p;

-- Historical archive rows may have no user, a guest or unknown account,
-- or an implausible timestamp. A real archive return still counts.
insert into public.episodes(id,match_id,status,title,hook,script,duration_sec,audio_url,published_at)
values('88000000-0000-4000-8000-000000000001','trace_1','published','excluded','excluded','excluded',
  120,'https://media.invalid/excluded.mp3',now()-interval '200 hours');
insert into public.listens(user_id,episode_id,listened_at)
select ('87000000-0000-4000-8000-00000000000'||n)::uuid,'88000000-0000-4000-8000-000000000001',
  now()-h*interval '1 hour'
from (values (3,60),(3,12),(4,12),(4,-36),(5,36),(6,169),(7,60),(7,12),
             (8,60),(8,12),(null,60),(null,12)) a(n,h);
commit;
