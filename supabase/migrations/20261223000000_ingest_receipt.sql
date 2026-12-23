-- Never infer a zero-match result or the provider's reason for a refusal
-- from earlier counts. Older receipts and older writers leave this null.
alter table public.ingest_runs add column receipt jsonb
  check (receipt is null or jsonb_typeof(receipt) = 'object');

comment on column public.ingest_runs.receipt is
  'Terminal outcome, method, season and observed counts. A null crosscheck means no completed comparison. The service-only row does not grant editorial clearance.';
