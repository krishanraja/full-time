-- Read-only. Set the UTC run date below. A manual replay can produce another
-- row, so retain every attempt and compare the time with the 00:15 schedule.
WITH target AS (SELECT (now() AT TIME ZONE 'UTC')::date AS run_day)
SELECT run_day, started_at, coverage_date, finished, enriched, calls,
       CASE
         WHEN started_at IS NULL THEN 'no receipt'
         WHEN jsonb_typeof(warnings) IS DISTINCT FROM 'array' THEN 'inspect warnings privately'
         WHEN EXISTS (
           SELECT 1 FROM jsonb_array_elements_text(warnings) AS items(message)
           WHERE message ~* 'fixtures'
             AND message ~* '(not have access|no access|not available|not allowed).{0,50}season'
         )
           THEN 'season access refused'
         WHEN warnings <> '[]'::jsonb THEN 'inspect warnings privately'
         WHEN finished = 0 THEN 'no finished fixtures reported'
         ELSE 'check enrichment and publication'
       END AS finding
FROM target
LEFT JOIN public.ingest_runs ON coverage_date = run_day - 1
 AND started_at >= (run_day::timestamp AT TIME ZONE 'UTC')
 AND started_at < ((run_day + 1)::timestamp AT TIME ZONE 'UTC')
ORDER BY started_at DESC;
