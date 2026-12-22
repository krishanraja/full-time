-- A slow network can otherwise turn a play begun just before midnight
-- into a second day of listening. The server still assigns listened_at.
-- Older clients and historical rows have no observation to compare.
alter table public.listens
  add column started_on date,
  add constraint listens_same_utc_day check (
    started_on is null or
    (variant_id is not null and started_on = (listened_at at time zone 'UTC')::date)
  );
