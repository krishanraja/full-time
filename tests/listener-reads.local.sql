-- Disposable database only. Everything here is synthetic and rolled back.
-- Row rules are exercised in release-visibility, archive-visibility and
-- prediction-lock. This file checks columns, writes and the file listing.
begin;
do $check$
begin
  if (inet_server_addr() is not null and inet_server_addr() not in ('127.0.0.1', '::1'))
     or current_database() !~ '^ft(local|cycle|proof|edge)$' then
    raise exception 'Use an isolated local Full Time test database';
  end if;
end;
$check$;

do $columns$
declare
  viewer text;
  target text;
  shared text[];
  expected jsonb := '{
    "daily_drops": ["canonical_pundit","coverage_date","id","published_at","status"],
    "pundit_variants": ["audio_bytes","audio_duration_sec","audio_url","description","display_script","drop_id","id","published_at","pundit_id","share_image_url","spec_version","status","title"],
    "episodes": ["audio_url","badge","duration_sec","hook","id","match_id","og_image_url","published_at","script","status","title"],
    "prediction_ledger": ["adjustment_evidence_refs","evaluation_rule","evidence_refs","expected_turning_point","falsifier","id","indicator","kickoff_at","locked_at","match_id","measurable_advantage","pundit_id","pundit_probabilities","receipt","settled_at","settlement","shared_probabilities","status","thesis"],
    "forecast_models": []
  }';
begin
  foreach viewer in array array['anon','authenticated'] loop
    for target in select jsonb_object_keys(expected) loop
      select coalesce(array_agg(a.attname::text order by a.attname::text collate "C"),'{}')
        into shared from pg_attribute a
        where a.attrelid = ('public.'||target)::regclass and a.attnum > 0 and not a.attisdropped
          and has_column_privilege(viewer,a.attrelid,a.attnum,'select');
      if to_jsonb(shared) <> expected->target then
        raise exception 'Unexpected columns of % for %: %',target,viewer,shared;
      end if;
      if has_table_privilege(viewer,'public.'||target,'insert,update,delete,truncate')
         or has_any_column_privilege(viewer,'public.'||target,'insert,update') then
        raise exception 'Listener role % can write %',viewer,target;
      end if;
      if not has_table_privilege('service_role','public.'||target,'select') then
        raise exception 'Service access to % impaired',target;
      end if;
    end loop;
  end loop;
end;
$columns$;

insert into storage.objects(bucket_id) values ('episodes'),('share');
do $files$
declare
  viewer text;
  listed integer;
begin
  foreach viewer in array array['anon','authenticated'] loop
    execute format('set local role %I',viewer);
    select count(*) into listed from storage.objects;
    reset role;
    if listed <> 0 then raise exception '% can list % stored files',viewer,listed; end if;
  end loop;
end;
$files$;
rollback;
select 'PASS' as result, 'shared columns, no writes, no file listing for either listener role' as tested;
