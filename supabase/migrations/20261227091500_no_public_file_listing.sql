-- Both buckets are public, so a file opens from its full address without a
-- policy. These two policies only added the power to list every file,
-- including takes that were replaced or never released.
begin;
set local lock_timeout = '5s';
drop policy if exists "Episodes audio public read" on storage.objects;
drop policy if exists "Share assets public read" on storage.objects;
commit;
