-- Counts new listeners who arrived from a link a fan shared. Nothing writes
-- here until VITE_SHARE_COUNTING_SINCE is set and the listener has said yes.
-- Tokens and listener ids arrive already hashed. Only the service can read or
-- write these tables, and the weekly answer is counts, never people.
begin;

create table public.share_links (
  token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
  sharer_hash text not null check (sharer_hash ~ '^[0-9a-f]{64}$'),
  drop_id uuid not null references public.daily_drops(id) on delete cascade,
  pundit_id text not null,
  asset_type text not null check (asset_type in ('show','clip','card')),
  target_app text check (target_app ~ '^[a-z0-9_.-]{1,40}$'),
  created_at timestamptz not null default now()
);
create index share_links_created_at_idx on public.share_links (created_at);
create index share_links_drop_id_idx on public.share_links (drop_id);

-- One row per listener. The first visit is written once and never replaced.
create table public.share_first_visits (
  listener_hash text primary key check (listener_hash ~ '^[0-9a-f]{64}$'),
  first_visit_at timestamptz not null default now(),
  arrival text not null check (arrival in ('share','brand','other')),
  creative_id text check ((arrival = 'brand') = (creative_id is not null)),
  first_finish_at timestamptz check (first_finish_at >= first_visit_at)
);
create index share_first_visits_finish_idx on public.share_first_visits (first_finish_at);

alter table public.share_links enable row level security;
alter table public.share_first_visits enable row level security;
revoke all on public.share_links, public.share_first_visits from public, anon, authenticated;
grant select, insert, update, delete on public.share_links, public.share_first_visits to service_role;

-- p_now exists so the rules can be tested at exact times. The app never sends it.
create function public.record_share_link(
  p_token_hash text, p_sharer_hash text, p_drop_id uuid, p_pundit_id text,
  p_asset_type text, p_target_app text default null, p_now timestamptz default now()
) returns boolean language plpgsql security invoker set search_path = '' as $$
begin
  insert into public.share_links
    select p_token_hash, p_sharer_hash, d.id, v.pundit_id, p_asset_type, p_target_app, p_now
      from public.daily_drops d
      join public.pundit_variants v on v.drop_id = d.id
     where d.id = p_drop_id and v.pundit_id = p_pundit_id
       and d.status = 'published' and v.status = 'published';
  return found;
end;
$$;

create function public.record_first_visit(
  p_listener_hash text, p_token_hash text default null, p_creative_id text default null,
  p_now timestamptz default now()
) returns void language sql security invoker set search_path = '' as $$
  with known as (
    select exists (
      select 1 from public.share_links where token_hash = p_token_hash and created_at <= p_now
    ) as token
  )
  insert into public.share_first_visits (listener_hash, first_visit_at, arrival, creative_id)
  select p_listener_hash, p_now,
    case when token then 'share' when p_creative_id is not null then 'brand' else 'other' end,
    case when token then null else p_creative_id end
  from known
  on conflict (listener_hash) do nothing;
$$;

create function public.record_first_finish(
  p_listener_hash text, p_variant_id uuid, p_now timestamptz default now()
) returns void language sql security invoker set search_path = '' as $$
  update public.share_first_visits set first_finish_at = p_now
   where listener_hash = p_listener_hash and first_finish_at is null
     and exists (
       select 1 from public.pundit_variants v join public.daily_drops d on d.id = v.drop_id
        where v.id = p_variant_id and v.status = 'published' and d.status = 'published'
     );
$$;

-- Seven whole London days from p_start. A finish counts in the week it happened,
-- and only up to seven days after the first visit, to the second.
create function public.share_week(p_start date)
returns table (metric text, creative_id text, value bigint)
language sql stable security invoker set search_path = '' as $$
  with week as (
    select (p_start::timestamp at time zone 'Europe/London') as opens,
           ((p_start + 7)::timestamp at time zone 'Europe/London') as closes
  ), finished as (
    select f.arrival, f.creative_id from public.share_first_visits f, week
     where f.first_finish_at >= week.opens and f.first_finish_at < week.closes
       and f.first_finish_at <= f.first_visit_at + interval '168 hours'
  )
  select 'attributed_new_completers', null, count(*) from finished where arrival = 'share'
  union all select 'brand_post_new_listeners', null, count(*) from finished where arrival = 'brand'
  union all select 'brand_post_new_listeners', f.creative_id, count(*) from finished f
    where f.arrival = 'brand' group by f.creative_id
  union all select 'untokenised_new_listeners', null, count(*) from finished where arrival = 'other'
  union all select 'shares_created', null, count(*) from public.share_links l, week
    where l.created_at >= week.opens and l.created_at < week.closes
  union all select 'sharing_listeners', null, count(distinct l.sharer_hash) from public.share_links l, week
    where l.created_at >= week.opens and l.created_at < week.closes;
$$;

revoke all on function public.record_share_link(text,text,uuid,text,text,text,timestamptz),
  public.record_first_visit(text,text,text,timestamptz),
  public.record_first_finish(text,uuid,timestamptz),
  public.share_week(date) from public, anon, authenticated;
grant execute on function public.record_share_link(text,text,uuid,text,text,text,timestamptz),
  public.record_first_visit(text,text,text,timestamptz),
  public.record_first_finish(text,uuid,timestamptz),
  public.share_week(date) to service_role;
commit;
