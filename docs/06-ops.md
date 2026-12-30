# 06 - Operations

- **Status:** Current runbook
- **Owner:** Release operator and on-call
- **Purpose:** Operate rehearsals, publication, incidents, secrets, deployments, and rollback safely.
- **Last reviewed:** 2026-12-27

## Default posture

The last recorded live beta posture follows the founder launch override in [release state](./19-release-state.md). The values below describe that record. Recheck the running revision and environment before relying on them. Keep execution and publication disabled in a local checkout.

```text
VITE_PRELAUNCH_MODE=false
PRELAUNCH_MODE=false
VITE_BILLING_ENABLED=false
BILLING_ENABLED=false
ENABLE_PRIVATE_REHEARSALS=false
ENABLE_LEGACY_DAILY_DROP=false
PUNDIT_PUBLICATION_ENABLED=true
PUBLIC_FORECAST_SCORES_ENABLED=false
ENABLE_FORECAST_TRAINING=false
ENABLE_PREDICTION_REGISTRATION=false
ENABLE_EVALUATION_RUNS=false
ENABLE_RELEASE_SNAPSHOT_WRITE=false
```

The historical 04:45 UTC workflow could release editions after automated checks alone. The code and migrations of 22 December, in `main` since 23 December, replace that path with an explicit listening hold. Which one production runs is read live in Vercel and Supabase. See [Review and release](#review-and-release). Keep new checkout, legacy generation, prediction registration and public forecast scores disabled.

On 21 September, during a provider usage cap, Krish allowed the OpenAI bench to treat factual judgments as advisory for a listening test. The model review deadline was 1 October. Production model settings remain unconfirmed. Record the writer, judge, budget owner and calibration decision before any separately authorised run. The code in `main` since 23 December requires a positive factual verdict on every bench, including after a timeout. It leaves historical rows and qualitative threshold settings intact.

## Schedules

[`vercel.ts`](../vercel.ts) is authoritative:

| UTC             | Endpoint                             | Job                                                          |
| --------------- | ------------------------------------ | ------------------------------------------------------------ |
| 00:15           | `/api/public/cron/ingest`            | Ingest structured match data and settle eligible predictions |
| 04:45           | `/api/internal/daily-rehearsal`      | Run the six-variant durable workflow                         |
| 06:30 and 16:30 | `/api/internal/predictions-register` | Register upcoming predictions before kickoff                 |

The [Vercel project format](https://vercel.com/docs/project-configuration/vercel-ts) reads the named `config` export. The Nitro build output alone need not list the project's schedules. The standalone `@vercel/config@0.5.6` compiler printed a nested `config` object locally. Avoid generating a competing `vercel.json` from that output.

The local build checks all three paths and UTC expressions, the emitted server's execution budget, both queue triggers and the built handlers' response to a credential-free GET. A 401 is expected in that test. It cannot prove that the host registered or ran a job. With approved read access, the operator must compare the production revision and Cron Jobs panel with the table, verify the plan supports the frequency and duration, then match each invocation to the same date and request in the logs. Check the GitHub alarm separately. A disabled prediction or editorial job can respond 409 even on time. Never enable it just to turn a check green.

### Match intake and recovery

The release operator owns the 00:15 UTC ingest and the 09:47 UTC show alarm. The editorial owner handles withholding and the release owner authorises any retry affecting production. Use the London coverage date, usually yesterday, and the Vercel request ID or generated request ID. `20261222090000_atomic_match_ingest.sql`, live since 26 December 2026, adds HTTP status and request ID to `ingest_runs`. Every authorised, valid attempt logs `ingest_completed` and tries to write a receipt. If there is only `ingest_started`, check for a timeout. If the ledger failed, use the completion log and stored rows before deciding whether to recover.

**Start with one completed London date.** After read-only authorisation, confirm the intended database and role in a protected operator terminal. Use the approved connection settings already in that shell. Keep the output private. With `DAY` set to the agreed date in `YYYY-MM-DD` format, run

```sh
psql -XqAt -v day="$DAY" -f scripts/trace-coverage-day.sql
```

This takes one read-only snapshot, using the database clock. It refuses row-filtered connections. It shows totals and the ten most recent intake rows and editorial jobs, stored Premier League results, the parent and aggregate edition statuses. Jobs are ordered by the latest start, or creation time while queued. Reclaiming a job preserves its original creation time. A job row can include earlier attempts in the database. Use its ID for a deeper review. The output excludes raw warnings, scripts, audio addresses, claim tokens and customer data. Missing fields on an older schema stay null.

1. Compare `intake` with the actual scheduler log by day, start and request ID. A missing row cannot distinguish a missed dispatch from a failed log write. A tie in start times has no reliable order. Compare `storedResults` with the confirmed results for the league before concluding the day was empty.
2. Compare `jobs` by mode. A private rehearsal cannot establish a publication run. Check the worker or the [listening inbox](#morning-listening-handoff) if the job is waiting or missing. An `approved` parent can still be private and awaiting human review.
3. Check `drop` against the public page, RSS and a media read. `firstPairByTarget` compares the earliest qualifying parent and child publication pair with **07:00 London the next morning**. Both timestamps must fall between the end of the coverage date and the time of the check. The trace and the ten-day report require positive duration, a safe byte count and an HTTPS media path with a usable port. Compare `marked_published` to that narrower result. False means a recorded pair was late. Null means there is no qualifying pair to time. Even true establishes only a timing record. A withdrawal, broken file or missing rights decision needs separate investigation. The 09:47 UTC public alarm is too late to establish the breakfast deadline.

| Signal | Operator check and action |
| --- | --- |
| 400 or 401 | Correct the credentials, date or season. The season starts in July for intake validation. Use `date=YYYY-MM-DD` in the manual POST query. Only `season` is also accepted. Send an empty body or `{}`. The scheduled GET defaults to yesterday in London. Never bypass the coverage check. No provider request should occur. |
| 409 or any positive `heldContent` | Stop the recovery. A previously published day or archive clip was held. Follow the content incident procedure even when the new score was saved. Inspect the score observations and match detail changes by fixture if the reply was lost. |
| 504 | Check the database by fixture and request before replay. The 735-second work budget is shared across match data, independent confirmation, writes and optional requests. The ledger gets another 15 seconds within the 800-second host limit. A timed-out request may already have committed. |
| 503 | Check season entitlement and event coverage for league 39. Inspect the exact warning for a refusal, malformed reply or network failure. A refusal alone does not establish the plan or the cause of an older gap. |
| 502 | Check for a partial feed, wrong season, club or date, mismatched score, duplicate fixture or rejected timeline. Inspect `rejected`. The earlier timeline survives. A different validated final can already have blocked the result and its published content. |
| 500 | Inspect database errors and `lostWrites`. Check the migration and team records. Other fixtures in the same run may have committed. |
| 200 with no finished matches | `no_fixtures` means an empty response. `no_finals` means fixtures with no final score yet. Compare with official completed results through yesterday before declaring a rest day. |
| 200 with finished matches | Compare finished and enriched counts, inspect warnings and score agreement. An explicit disagreement blocks selection. Unknown confirmation is recorded as unknown. The absence of an optional figure is never a zero. |
| No receipt or duplicate start time | Read `ingest_ledger_failed` and `ingest_completed` by request ID. Two start times may coincide. Count separate attempts, then inspect which transaction supplied the stored match. |

`ingest_runs.receipt` preserves the intake result after the host logs expire. A null value on an old row leaves the outcome unknown. The HTTP method alone cannot identify who initiated a request. Compare its request ID with the scheduler or manual run.

| `receipt.outcome` | What it establishes |
| --- | --- |
| `coverage_unconfirmed` or `invalid_fixture_list` | The season or fixture check could not be completed. Inspect warnings before attributing it to a plan, provider or bad result. |
| `no_fixtures` or `no_finals` | The provider returned an empty list or a list with no completed match. Independently verify a rest day. |
| `stored` | Intake finished. Inspect `crosscheck` and the stored match. A dispute or missing confirmation can still prevent a show. |
| `held` or positive `heldContent` | A correction withdrew earlier content. A more specific error can coexist with that hold. |
| `incomplete`, `failed` or `deadline` | Some work was refused, failed or timed out. The counters cover what the worker observed. Reconcile committed rows before considering another attempt. |

The `ingest_completed` line keeps the same receipt. The log and the HTTP response both report `ledgerConfirmed`. If this is missing or anything other than true, stop and look up the request independently. The HTTP status and `ok` still describe the match work. A lost acknowledgement can follow a committed insert. Manual recovery and backfill both require a confirmed receipt to continue. The workflow prints warning counts. Inspect warning details privately. A null `crosscheck` in the receipt means the comparison never completed.

Apply the receipt column before the handler, then update the recovery workflow and backfill command. An older handler cannot confirm its ledger to the new clients. If rolling back the handler, suspend those clients until the response contract is restored. Retain all historical rows.

**Follow up in the same authorised environment.** The trace command exits after its snapshot. For the queries below open a new session with `psql -X -v ON_ERROR_STOP=1 -v day="$DAY"`, using the same validated date and role. Each block takes a fresh read-only snapshot. Keep warnings private. A row hidden by access rules or a table absent from an older installation cannot establish a clean day.

The first block works with the original intake ledger (`20260921120000`) and later schemas. Only the service-only run ledger uses `select *` so old rows remain readable.

```sql
begin isolation level repeatable read read only;
select * from public.ingest_runs
where coverage_date = :'day'::date order by started_at desc, id limit 10;

select m.id, m.home_score, m.away_score, c.feeds_agree, c.updated_at,
       count(e.id) as events,
       count(e.id) filter (where e.type in ('goal','penalty_goal','own_goal')
                            and e.team_id=m.home_team_id) as home_goals,
       count(e.id) filter (where e.type in ('goal','penalty_goal','own_goal')
                            and e.team_id=m.away_team_id) as away_goals
from public.matches m left join public.match_context c on c.match_id=m.id
left join public.match_events e on e.match_id=m.id
where m.league_id='af_39' and (m.kickoff_at at time zone 'Europe/London')::date = :'day'::date
group by m.id,c.feeds_agree,c.updated_at;
rollback;
```

Only run the next block on a database with the observation, atomic ingest and estimate migrations (`20261222084500`, `20261222090000` and `20261222123000`). If they are missing, record the gap and consult the original intake and host logs.

```sql
begin isolation level repeatable read read only;
select match_id, observed_at, previous_home, previous_away, home_score, away_score,
       secondary_dispute, conflict, held_drops, held_episodes
from public.match_score_observations
where (kickoff_at at time zone 'Europe/London')::date = :'day'::date
order by observed_at desc, match_id limit 120;

select h.match_id, h.observed_at, h.changed, h.held_drops, h.held_episodes
from public.match_detail_changes h join public.matches m on m.id=h.match_id
where (m.kickoff_at at time zone 'Europe/London')::date = :'day'::date
  and cardinality(h.held_drops)+cardinality(h.held_episodes)>0
order by h.observed_at desc, h.match_id limit 120;

select e.match_id, e.source_id, e.changed_at, e.intake_at, e.held_drops, e.held_episodes
from public.match_estimate_changes e join public.matches m on m.id=e.match_id
where (m.kickoff_at at time zone 'Europe/London')::date = :'day'::date
order by e.changed_at desc limit 120;

select t.match_id, t.observed_at, t.held_drops, t.held_episodes,
       jsonb_array_length(t.previous_events) as retained,
       jsonb_array_length(t.incoming_events) as rejected
from public.match_timeline_conflicts t join public.matches m on m.id=t.match_id
where (m.kickoff_at at time zone 'Europe/London')::date = :'day'::date
order by t.observed_at desc, t.match_id limit 120;
rollback;
```

Treat a failed day as a possible correction. A missing score in one game must not leave another game’s corrected result public. The intake checks fixture and club IDs across the whole response, including recognisable IDs in malformed rows. It records each unambiguous final in a separate database transaction. A duplicate fixture or team cannot establish a result. A bad batch returns 502, or 500 for a rejected database write, without writing new timelines. Check the warnings and `heldContent` even when the run failed. An oversized set of finals is refused. Compare it with the official day before attempting recovery.

For a valid day, check the independent result for every validated final before writing teams or fetching timelines. The `crosscheck` counts describe all these finals, including any whose timelines fail. A new conflicting score is recorded before the timeline request. A transport failure alone leaves the last checked score eligible. A changed score or an explicit disagreement blocks it, even when the detail request later fails. Compare the observation with the last accepted match and both sources. Never set `feeds_agree` manually. A later complete and confirmed snapshot may restore eligibility. If a 0–0 reply would remove an earlier timeline, investigate the correction and retain the hold until the conflict can be resolved without losing evidence. Two different scores with the same start time require a later observation.

Treat a changed or removed cited estimate as an incident. Compare the model, both values and the rights basis in `match_estimate_changes` with the sealed pack and source register. A label such as “licensed” needs its own verification. A source returning no numbers is optional. A revised answer without a confirmed write returns a failed intake. If a concurrent direct correction fails to acquire the release lock, stop and inspect the committed recording and source before retrying. An edit that did not commit cannot have placed a hold.

A `partial_events` refusal means an earlier event category shrank while the replay introduced different facts. A changed scorer and a missing substitution are one example. Even if both scores agree, stop when the run reports a conflicting partial timeline. Check both lists in `match_timeline_conflicts`. Verify the scorer, assist, time, event type and players against the full source. A later independently confirmed, complete replay is required. Review any content hold separately.

A scorer, goal time, substitution, keeper, round, kickoff or statistical correction can affect an existing recording even when the score is still right. Compare the changed groups in `match_detail_changes` with the sealed pack and the current match, then recheck the script, rights and audio. A row with no held IDs can mark a missing lineup. It carries no decision to withdraw. A later successful replay cannot clear an earlier incident.

A held day stays quarantined even after score recovery. A held legacy clip stays held. Check publication history, the linked evidence and `held_drops` and `held_episodes` before escalating to the editorial and rights owners. Check the direct page, Today, RSS, media endpoint and any previously public file URL. Quarantine blocks new application delivery. Existing public storage links, raw child rows, downloaded files and caches need a separate access and correction review. Do not restore publication status by hand.

A `Withheld` statistics warning identifies a measurement group. The match can still be valid. Check `match_stat_holds` by fixture and attempt start time using the service role. Compare `previous_values` and `incoming_values` with the provider report. A changed shot total can retire an old breakdown, and inconsistent figures cannot support a fresh claim. Replay only when permitted. Verify the replacement group, preserved unrelated fields, goal IDs and new evidence. An incomplete archived report never authorises rewriting a sealed show. Escalate any affected released content to the editorial owner.

The provider client shares a maximum of two rate-limit retries across the run. It waits 25 seconds by default, honours a shorter HTTP Retry-After and stops if the requested wait is longer. Later requests through that client respect the remaining cooldown, including optional lookups. A malformed delay closes that provider for the rest of this run. Separate runs do not share this state. A timeout, a dropped connection or a server error (5xx) is asked again up to twice for one request, after one and then five seconds, and at most six times across the client. Every attempt is counted as a provider call. A refusal by the plan, the account or the daily request limit arrives inside a 200 reply. It is named in the warning and is never asked again. Resolve the cause and confirm rights first. With approval, run [Manual Daily Ingest Recovery](../.github/workflows/daily-ingest.yml) **once** for one affected date. Stop and escalate renewed failure to the release owner. No paid generation, narration or publication is part of that retry.

The writer serialises by fixture. Compare stored goals to the result, review any unmatched or disputed confirmations, and compare the request ID and counts against the receipt. Verify selection, the 04:45 UTC run, licences, factual and editorial decisions, voice approval and owner listening separately. Check the date, artwork, evidence, beginning and end of the actual audio on Today. Verify the next scheduled cycle independently. No recovery claim rests on a green HTTP status.

**The nightly run refills missed days by itself.** After the scheduled GET has stored its own day and its receipt is confirmed, it reads the season's fixture list once and compares it with the stored matches. It then fetches the missed match days, oldest first. Days that are already complete and days with no match cost no further request. The limits are in `src/lib/api/ingest-catch-up.ts`: five days a night, 250 provider calls, and no new day once fewer than 500 requests are left for the day or the run has used its time. The first refusal by the plan or the daily limit ends the refill until the next night. A day that has been tried three times and is still incomplete goes behind the others, and is named in `stuck`. A day whose show is published is never read again by the refill (Krish, 2026-12-30). It is named in `kept`, and any other match missing on that day stays missing. Reading a match again withdraws its show if any stored detail differs, even the spelling of a name: on 30 December that took down the show for 19 September, because the new copy lacked a manager's yellow card. A manual recovery of a named day can still withdraw a show.

The answer and the `ingest_catch_up` log line carry `days`: how many days were `expected`, `read`, `refused` and `empty`, how many are still `waiting`, and why the refill `stopped`. Each refilled day also has its own `ingest_runs` receipt, marked `catchUp: true`. A refill stores match facts and settles open predictions. It never makes, publishes or announces a show and never calls a model or a voice service: the 04:45 run asks only for yesterday's London date. A manual recovery POST still reads one day only.

The season comes from the date: a European season starts on 1 July. `leagueSeasonFor` in `src/lib/premier-league.ts` is the one rule. `FT_SEASON` may be left empty. A value that does not cover the day being read is ignored, with a warning in the log.

For approved historical repairs only, `pnpm run backfill:history --from YYYY-MM-DD --to YYYY-MM-DD --season YYYY --max-days 1` uses the same authenticated POST as recovery. Use a single season, closed London days and one day first. Set the origin and bearer in the secured execution environment. The command never bypasses coverage checks. A refusal, warning, wrong receipt, unconfirmed score, missing enrichment or invalid range stops it. Check the last date and request ID in the intake ledger before retrying. A batch limited before its final date returns `complete: false` and the next unprocessed day. Do not infer that an empty provider day was a genuine rest day without comparing the official results.

[Show Alarm](../.github/workflows/show-alarm.yml) runs at 09:47 UTC. It requires the newest listed match to have a published edition for that match and pundit with a positive duration and byte count. Coverage must be a completed London day. A timestamp earlier than that day or later than now cannot certify it. Unrecognised periods, undated scheduled fixtures and elapsed fixtures still awaiting kickoff, in play, abandoned or suspended require inspection. The alarm names the earliest unresolved date in the gap. Explicit postponements and cancellations do not count as match days. If two known misses already establish an outage, the confirmed dates take priority. It compares Today with the complete 380-match official calendar of the season that day belongs to through yesterday in London when a date is missing. Every reported final must have a valid London kickoff in that season and before the check, even when it falls outside the gap. A match played earlier today is valid and becomes due tomorrow. One missed match day produces a warning so the editorial owner can check withholding. Two or more fail the job. Unreadable, incomplete, malformed, impossible, future or unsupported-season data also fail. The season follows the date, so 1 July 2027 needs no edit. Check the first alarm of a new season by hand, because the official site may publish its calendar late.

Before a green result the command requests bytes 0–31 of the selected public MP3 with an 8.5 second timeout. It accepts the historical project storage prefix or the exact new fulltime.fm media address, and checks the drop, AI Pundit, digest format, type, declared length and an ID3 or MPEG prefix. A partial response must deliver exactly the requested 32 bytes and identify the expected file size. If the host serves the whole file, the alarm requires a matching Content-Length and stops after the sample. It refuses redirects. If the storage host or asset format changes, update the allowlist and its tests after verifying the new source. Read the Actions summary and error or warning. The check cannot verify a whole file, narration quality, editorial approval or listening. The release operator owns the red result and confirms acknowledgement. No notification or incident delivery was verified locally.

The manual intake workflow requires the approved London date so a rerun after midnight cannot move to a different day. It checks the returned date, season, request ID and provider calls. Every finished match must have a write and an independent score confirmation. Missing or conflicting counts, contradictory empty-day reports, failed writes, holds and HTTP errors stop recovery. An operator with an older client should add the explicit date before replaying. Missing optional data and no finals require operator review. One manual run can be active at a time. It never starts a show.

Before considering a separate paid run, use the authorised [Drop Preflight](../.github/workflows/preflight.yml) for the **same date, match, voice and attempts** as the intended run. It makes database and private bucket reads only. HTTP 200 and `ready` mean the full request passed those checks. HTTP 409 requires inspection. A public night needs at least one approved voice. With none, `canStart` is false, and the reason says how many are approved and how many are needed. With one to five, `canStart` can be true while `ready` is false, and only the AI Pundits with an approved voice are written. Every missing voice is listed. Krish decided on 27 December 2026 that one to five shows are enough, and the live database has accepted them since that day ([data model](04-data-model.md#a-public-night-with-fewer-than-six-shows)). The limit is `PUBLIC_NIGHT_MIN_VOICES` in `src/lib/pundit/preflight.ts`. Withholding remains per edition. A diagnostic requires the private flag and all requested voices. Neither field proves a provider will accept the key, sufficient balance, human approval or publication. If the report is unavailable, check the deployment and service access. Never pay to diagnose a missing preflight.

Before the first claim model call the worker repeats these checks for its claimed mode. A publication request needs the live release state, a non-future verification time and a passing immutable snapshot. A repair limit or named set remains private. Check the credentials for the actual selected writer **and** judge. `PUNDIT_WRITER_MODEL` and `PUNDIT_JUDGE_MODEL` take priority over the older names. Each needs the matching provider setting (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY` or `GOOGLE_AI_API_KEY`). An explicit model stub cannot satisfy a recording run.

All evidence packs attached to a coverage date must describe the requested match. If another fixture already occupies the day, the worker stops before claim generation or writing. Reconcile the existing evidence and operator decision. A higher-ranked fixture cannot overwrite that history. An active recording or listening review also blocks a replacement. The database repeats the match and ownership checks when saving.

The dispatch path validates the date, match, requested pundits and one to ten attempts before queueing. An explicit match must still be a finished Premier League fixture on that date with context, no explicit score disagreement and an event list supporting both teams’ goal totals. A blank nil-nil can be stored but is too thin to write from. The ranker checks each candidate in order and rechecks the chosen match before writing. Publication and prediction settlement require independent agreement on the score, using the competition, London day and both clubs. Only an explicitly private diagnostic can use a single-source result, which remains labelled unconfirmed. An absent or stale answer cannot overturn a previous dispute. A score check does not corroborate a statistic or establish rights to use it. The environment's repair limit still applies. Keep the rights, factual, editorial, voice and founder listening gates. A 202 only means the workflow was accepted.

**Rollout and rollback.** After approval, pause intake, drain old writers and apply `20261222084500_observed_results.sql` before `20261222090000_atomic_match_ingest.sql`. Validate both functions with disposable fixtures before enabling the new route. The new writer fails closed when the RPC is unavailable. Never overlap old delete-and-replace writers with new ones. If the release regresses, hold ingestion and downstream generation, revert the affected code through the release owner, keep all existing match rows, receipts and schema, and compare readbacks before resuming. If the alarm is reverted, check the official results and playable show manually.

**Local proof.** The [self-contained rehearsal](02-developer.md#rehearse-a-morning-on-a-throwaway-database) runs with `pnpm run test:operations`. It creates its own cluster and includes a synthetic reviewer, the SQL transactions and the HTTP tests. A passed rehearsal cannot authorise a release.

For a separate Supabase compatibility check, use a fresh disposable Supabase database with ordered migrations and loopback-only REST. Set `FT_TEST_URL`, `FT_TEST_SERVICE_KEY` and `FT_TEST_ANON_KEY` for that database only. Run `node --test tests/atomic-ingest.local.mjs` and `pnpm exec vitest run --config tests/local.config.mts --no-file-parallelism`. Set `FT_TEST_REVIEWER` to a synthetic local auth user ID to include the reviewed release case. They write synthetic fixtures, run the actual HTTP handlers against stubbed providers, and verify database and evidence results. The separate `tests/daily-listens.local.sql` rolls back its fixtures. Use the disposable database owner for `tests/editorial-claim.local.sql` and `tests/editorial-completion.local.sql`. Both roll back. The second forces a late constraint failure, then checks a repeated reply, a changed reply and the listening gate. None of these runs establishes production freshness or editorial clearance.

The other GitHub workflows that reach production are manual recovery only. Every request uses `Authorization: Bearer $CRON_SECRET`. A missing secret rejects the request.

### Check ten match mornings

The release operator owns the first two measures in the [beta release bar](22-vision-and-beta.md#the-release-bar). The alarm can clear after a gap. A new show does not erase a missed morning.

1. With approval for the named database and dates, start from a separately verified Premier League calendar. Set `DAY` to the last coverage date whose 07:00 London deadline the **following morning** has passed. For a weekly reading include every intervening calendar date back through at least ten match days, up to 366 dates. A day with three finals counts once.
2. Set `CALENDAR_FILE` to a private JSON file. Supply dates in order, with a verified final count from 0 to 10. Only use 0 for a confirmed day without a final. Never fill gaps from missing intake rows. Here is an illustrative two-day input.

   ```json
   [{"date":"2024-03-21","finals":1},{"date":"2024-03-22","finals":0}]
   ```

3. Use the approved operator connection in a protected terminal. The command runs in one read-only snapshot. It refuses a row-filtered role, missing dates, invalid counts, a wrong end date or a deadline still ahead.

   ```sh
   psql -XqAt -v through="$DAY" -v calendar="$(cat "$CALENDAR_FILE")" -f scripts/check-match-mornings.sql
   ```

4. Start with `conflicts`. A final count that differs from stored finished matches or a published drop on a reported rest day gives `review`. Reconcile every date with the [single-day trace](#match-intake-and-recovery). With fewer than ten match days, `insufficient` leaves the medians unknown.
5. For the last ten match dates, `timing` is `recorded` only when each day has a published pair by the deadline, otherwise `missed`. `rail` is `recorded` at a median of four or more published voices, otherwise `below`. Held parents and missing shows contribute zero. The median is the average of the fifth and sixth sorted counts. `medianByTarget` shows how many were ready at breakfast, separately from `medianVoices`, which includes later releases. Keep both numbers.

Each voice needs a published parent and child dated from the close of the match day through the time of this reading, positive media size and duration, and a plausible HTTPS address. The later timestamp decides readiness. An early, malformed or withdrawn row needs investigation. The query sees current publication records only. It cannot reconstruct past withdrawals, prove the audio played, certify rights or establish the other six beta measures. Preserve the date, calendar, exceptions and read time when reporting an authorised reading. If the query fails, keep the measure unknown and inspect one day. It changes no data.

## Daily rehearsal

1. Confirm the London coverage date and successful ingest.
2. Confirm provider quotas, selected licensed voices, and required pronunciation entries.
3. Confirm only the flags needed for this private run are enabled.
4. Call `POST /api/internal/daily-rehearsal?date=YYYY-MM-DD` with the approved completed day, the cron bearer and, for an approved fresh attempt, a new non-secret `token`.
5. Record the `runId` returned with HTTP `202`. Accepted is not passed.
6. Follow the authenticated status or Workflow observability to a terminal state.
7. Inspect the editorial run, six variants, harness evidence, audio results, assets, predictions, and promise checks.
8. Record the rehearsal result. For a publication request, reconcile the waiting revision and its withheld editions against `editorial_runs.promise_checks`. A machine pass leaves the audio private.
9. Return temporary execution flags to false.

## What a run costs, and how to spend less

Measured per call on 2026-09-06, from the log line the code now calls `model_cache_usage`. A six-pundit run of two attempts cost **$2.14**:

| | calls | cost | share |
| --- | --- | --- | --- |
| Writer (Opus, ~2,500 output tokens each) | 12 | ~$1.06 | 49% |
| Judges (Sonnet, ~950 output tokens each) | ~84 | ~$0.99 | 46% |
| Claim laboratory (Opus, once) | 1 | $0.10 | 4% |

The bill is **output tokens, not input**. A judge reads ~7,200 cached tokens for $0.002 and writes ~950 for $0.014. Prompt caching is working and is not a lever; batching the twelve qualitative judges into fewer calls would save input, which is a fifth of the judge cost.

The model names in this table are unverified against the environment that produced it: the bench that actually published this product's first show was later measured to be Haiku 4.5, not Sonnet 4-6 as assumed here (`00952d4`, 2026-09-21). Treat the $2.14 total as a real measurement and the per-model breakdown as unconfirmed until it is re-measured against the configured environment rather than the code default. Quote the estimate and the logged actual for every run from here on (`AGENTS.md`, "Quote the model spend, every time").

### Local cost checks · 23 December

The recording operator compares the approved estimate, `model_cache_usage` entries and returned receipts before retrying a failed run. Keep speech, transcription and other service costs separate. Usage at the checked-in token rates is an estimate. Reconcile it with provider records when authorised. A missing response can still incur a charge.

Before each model group or recording, the daily worker and private rehearsal check the current owner and reserve the step. The last 15 minutes of the three-hour claim are left for work already started. This covers the 800-second maximum step and the handoff. New spending stops if the reservation is refused or its response goes missing. Keep the service-only claim token out of logs, model inputs and recording requests.

For a delayed step, compare `editorial_runs.step_starts` with `previous_attempts[].stepStarts` on the same coverage day. Look up the provider receipts for each timestamp before considering a retry. A recorded start may have stopped before billing. An interrupted attempt can also have costs that never reached the run report. Keep those amounts unknown until reconciled. Never clear the timestamps manually. Drain old workers before deploying a change to the claims migration and the matching workflow together. For rollback, stop dispatch, preserve the receipts, and leave spending paused until a compatible worker is verified.

**One nightly run spends at most $6 on models** (Ruling, Krish, 2026-12-26). `RUN_MODEL_LIMIT_USD` in `src/workflows/daily-pundit.ts` holds the figure. The shared claim step may use all of it. What it leaves is divided equally between the editions before any of them starts, so steps on separate machines need no shared counter. Before each request the worker sets aside the most that request could cost: one token for every byte sent, the dearer cache-write rate and the full answer allowance. A request waits while earlier ones could still use the money, and is refused when too little is left. The figure relies on the prices in `model-cost.ts`, and the limit is per run, so a manual repair run has its own $6. A manual run can set a lower one with `budget` (dollars, such as `1.30`); it can never raise the $6, and it changes no editorial check. Speech credits are not included. An edition that reaches its share fails the run, as a step ceiling does. `src/workflows/run-limit.test.ts` proves the total across all seven steps. The run writes only the requested pundits whose voice is cleared, and a public night starts with one cleared voice or more (Ruling, Krish, 2026-12-27).

The daily workflow measures the shared claim step and each edition independently, including requests that overlap on one worker. A synchronous rehearsal or evaluation batch still has one shared ceiling. `PUNDIT_MAX_STEP_COST_USD` defaults to 1.5 when absent. An invalid setting blocks preparation. Reaching a ceiling prevents the next request. Calls already in flight can take the final amount above it. Keep the cost estimate within the authorised budget and leave headroom for in-flight work. The optional local `withDiagnosticBudget` helper reserves funds before each call. The ordinary daily route and its private subset do not invoke it.

`PUNDIT_MODEL_CONCURRENCY` defaults to six simultaneous calls per process, up to twelve. A lower request limit applies only to its group and its children. Neither the cost counter nor the request limit spans separate machines. One judge still finishes first to warm the prompt cache. Check the cache counters when investigating spend.

For each attempted day read `editorial_runs.promise_checks.spend` and, for private rehearsals, the corresponding `rehearsal_runs.promise_checks.spend`. The workers include the shared claim check in `claimCostUsd` and the edition estimates in `byPundit`. `knownUsd` totals confirmed usage. `totalUsd` is null if any step has an uncertain charge or never returned a receipt. Review `incompleteSteps`, `unpricedRequests`, `writtenButNotProduced`, `productionFailed` and `productionUnconfirmed` before deciding to retry. An unconfirmed recording may already exist. Check the exact revision in private storage first.

Each text request gets one transport attempt. A refusal, timeout, oversized envelope or unusable token count leaves the amount unknown and stops queued calls in the same budget. An answer with a valid bill and unusable text keeps its charge. Conflicting verdicts, truncation and explicit refusals cannot clear review. Limit envelopes to 1 MiB and model work to 735 seconds per step, including time waiting for a request slot. The claim step also counts its preparation time. A failed job requires a fresh operator check before a deliberate restart. Never infer a free call from missing usage.

Levers in order of size:

1. **Use one pundit for a private diagnostic.** The route accepts a single explicit pundit or a comma-separated set. A named set or a repair cap requires private rehearsals to be enabled, even where the scheduled daily workflow can publish. A diagnostic cannot publish. This does not change the rule that ordinary daily production may withhold individual editions.
2. **Ask for one repair round.** Add `&attempts=1` on an approved diagnostic. That caps the rounds at one. It cannot increase the configured ceiling. The cost depends on the selected provider and prompts. Quote it before any actual dispatch.
3. **On Anthropic, the judge is Haiku 4.5** (`PUNDIT_JUDGE_MODEL=claude-haiku-4-5`, set 2026-09-06; replaced by OpenAI from 2026-09-21, see "Default posture"). A third of Sonnet's price for the same output volume, so roughly 30% off a full run. Judging a written rubric is more mechanical than writing to one, but this is a quality bet and it is unverified: run the judge calibration below against the published Barcelona script before trusting it in publication mode, and set the variable back to `claude-sonnet-4-6` if the scores move.
4. **A passing judge writes nothing but its score.** Explanations are only ever read for a dimension that fell short, so the output contract asks for the span, reason and repair note only at three or below. The bill is what the judge writes.
5. **`PUNDIT_MODEL_STUB=true`** supplies local text responses. It also refuses real speech requests before checking quota. Keep publication off, use a disposable database and mock speech, transcription and storage in tests. A stub proves neither editorial quality nor permission to use a voice. The old flag alone could still reach the paid speech service.

Do not cheapen the writer. Opus is doing the part that is actually hard.

A full diagnostic invocation, for copying:

```
POST /api/internal/daily-rehearsal?date=2026-09-04&matchId=af_1557393&pundits=zen&attempts=1
```

### Manual dispatch and receipt

The production schedule remains an authenticated GET without parameters at 04:45 UTC. Manual work uses POST with an empty body or `{}`. Pass an explicit completed London `date` in the query, even for a diagnostic. A missing date returns 400. Reject misspellings, duplicates, malformed dates and out-of-range repair counts. Only a single GET parameter `runId` can poll existing work. Polling stays available with both start flags off.

The worker accepts one scheduled request ID per London coverage day and mode. A redelivery that already took ownership is skipped even if the first attempt failed or was withheld. Check the previous receipt and reconcile usage before a new dispatch. For an approved manual retry use POST with the original completed London `date` and a new, non-secret `token`. If the reply goes missing, repeat both fields unchanged. A token cannot claim another date or switch between private and publication mode, even after a later attempt. Without a token, the date, match choice, set of pundits and attempt limit identify one manual request. Reordering the same pundits cannot start another run. A change of mode alone cannot start it again. A skipped run still needs a check of the earlier receipt. Previous versions assigned a random ID to each unkeyed dispatch. Reconcile outstanding attempts before rollout, including any request whose reply was lost. The new keys cannot identify older unkeyed work. For a daily run the GitHub manual workflow requires a date and sends its run ID. Re-running the job keeps both values even after midnight. A new workflow dispatch creates a new ID. Never put a credential in the query string.

Engineering owns the queue and status lookup. The release operator checks the run ID against the editorial receipt. The manual workflow validates a single action, sends one request and polls up to 40 times, 20 seconds apart. A successful dispatch is provisional. Expect `private_pass` for a successful rehearsal. The `awaiting_review` result raises an operator alert. The original workflow receipt stays at that handoff even after a separate release. A skipped, withheld, failed, unknown or timed-out run calls for inspection. Never resubmit generation on a missing reply. Look up the original run, database rows, provider spend and public edition first.

The older `POST /api/internal/rehearsal` commissions all six scripts and no narration. Use one `matchId`, an optional non-secret retry `token`, and an empty body. It uses the same day lock, records the result as `editorial`, and cannot qualify as a full audio rehearsal. A conflict or repeated request returns 409. Without a token, the first request for that match owns the attempt, including after a failed or withheld result. Only a new named attempt can request another pass. For a single AI Pundit use the private diagnostic above.

An approved historical script repair also takes that lock. The drop and exact script digest can have only one paid evaluation, even after a refusal. The operator checks prior spending and the original script again after acquiring ownership. A missing receipt blocks further expenditure. Never edit the digest, approval or run row to try again.

To record a script again after its recording failed, commit a manifest under `scripts/editorial-recovery/` with the corrected script, the `evidencePackId` it was written from and a `reviewBudgetUsd` that Krish approved, then dispatch `recoveryCandidate`. It runs the free checks first, then one paid review that stops at that amount, then one recording. The same words can be reviewed only once. If a review passed but its script could not be saved, the next try uses that review and pays for no other. To record a reviewed script again after a refused recording, set `recording` to 2, then 3, with a new approval each time. Such a run never pays for a review. A pass joins the listening queue as a daily show does and is never published by this route.

The recording branch accepts only `inspect` with no manifest or `stage` with a frozen manifest. The previous `publish` wording misdescribed staging. Do not combine recovery, voice production, listening review or recording inputs with one another or with daily options. Roll back this workflow with its route, keep the dispatch and publication flags off during rollback and inspect active durable runs first. All execution, spending and publication authority remain separate.

## Morning listening handoff

The 04:45 UTC dispatch is earlier than the public freshness alarm. Monitor the private worker for `edition_ready_for_listening` with its run, drop and revision. The release operator checks the inbox before the 06:45 London target, including when the log line is absent. Allow for the British Summer Time change. The log is an operator signal. Delivery to a human needs separate verification.

Run the following in a protected operator shell with the existing service credentials, private bucket and a reviewed local `tsx` installation. Use the first command to inspect yesterday in London or supply one explicit coverage date. Keep the output in the protected session.

```sh
tsx scripts/listening-inbox.ts
tsx scripts/listening-inbox.ts "$DAY"
```

- Check `estimateSources` against the source register and [the founder’s recorded decision](11-legal.md#free-to-access-sources-from-2026-09-21). The list covers supplemental expected goals in the private pack. Check the primary feed separately. An empty list gives no legal clearance. Escalate changed terms or missing attribution to the founder and legal. Hold the edition if the basis changed, even if the new record says licensed.
- For `awaiting_review`, use the listed object in the private bucket with the existing authorised session. Confirm each take's identity, full duration and evidence. The inbox rounds the measured duration **up** to include any fraction at the end. For example, a 151.17-second file can display 2:31 in the player and needs 152 whole seconds in a complete review. Listen through the end. Never round a partial listen up to that threshold. A missing or inconsistent measurement stops the handoff. Continue with the review below. For `published`, check the delivery surfaces.
- For `check_evidence`, leave the audio private. The operator could not match current source access, agreement or evidence to the sealed edition. Resolve the discrepancy with editorial and rights owners before asking anyone to listen.
- For `content_hold`, follow the [content incident procedure](#content-incident). Inspect the exact drop ID in `match_score_observations.held_drops`, `match_detail_changes.held_drops`, `match_estimate_changes.held_drops` and `match_timeline_conflicts.held_drops`, then check delivery. The immutable take and the original run decision can still show success after a withdrawal. For `check_delivery`, verify the parent timestamp and released takes before treating the day as covered.
- Exit 2 means another state, including a confirmed retirement. For `no_run` consult the fixture calendar and ingest receipt. For a refusal, stale calendar, owner conflict, overdue run or unexpected gap, engineering investigates before another dispatch. Exit 1 means the requested result could not be verified.
- For `reconcile`, stop new work and check the actual provider receipts, workflow owner, original checks and interrupted writes first. The command accepts only the exact production day, run, drop and revision in the inbox. Private rehearsals and already reviewed takes cannot use this path. A running owner must be stale for over three hours and the operator must confirm it is inactive.

Use exactly one of the following actions with operator authority. `listen` verifies the sealed evidence, current voice and editorial decisions, full MP3 and PNG digests, then puts the existing set in the listening queue. `retire` closes that specific interrupted draft as quarantined and retains its bytes and spend record. It does not schedule a replacement. The operator may read the inbox again after a lost acknowledgement. Verify the same revision, state and retained spend.

```sh
tsx scripts/listening-inbox.ts listen "$DAY" "$RUN_ID" "$DROP_ID" "$REVISION"
tsx scripts/listening-inbox.ts retire "$DAY" "$RUN_ID" "$DROP_ID" "$REVISION"
```

### Retire a review after a correction

For an **unpublished** day in `check_evidence`, first rule out a temporary read failure. Restore source access and confirm agreement, then compare the sealed pack with the corrected facts. If the original evidence returns, recheck the inbox and leave the review in place. A passed or previously published day stays closed.

If the correction stands, have the release operator, editorial lead and rights owner verify the exact day, run, drop, revision, change and private recording. The protected inbox offers `replacementHash` only when a rebuilt pack differs and there is a corresponding database change. If it is missing, stop and investigate. An old job with no recorded source, a change confined to an external snapshot, an incomplete read or a disputed result needs separate investigation.

After explicit operator authorisation to retire that revision, copy the inspected hash into `REPLACEMENT_HASH`. Never derive the value from an unattended follow-up query.

```sh
tsx scripts/listening-inbox.ts supersede "$DAY" "$RUN_ID" "$DROP_ID" "$REVISION" "$REPLACEMENT_HASH"
```

Expect `quarantined`, exit 2, the same identifiers and an empty listening list. Verify the original spend, private objects, review IDs and both hashes in `superseded_reviews`. A repeat of the same decision is safe until the day has a new owner. After a lost response, inspect the receipts before retrying. A mismatch or another correction requires a fresh inspection. This action preserves the earlier listening records. It orders no new work. Any subsequent production requires a fresh request ID, separate spending authority and full new review.

## Review and release

These steps apply to the code in `main` since 23 December, once its migrations are applied. Read live which revision is running before you start. Release authority, provider spending and any migration require separate approval. A private rehearsal stays private. A recovered production must complete the same listening and release checks as any other production.

1. Engineering drains old workers with the flags off. Apply the schema before changing the public reader. It needs `daily_drops.review_pack_id` even for older releases where the value is null. Check the full migration chain through `20261223003000_evaluation_reservations.sql`, private bucket policies, reviewed domains, release snapshot and denied listener access on a disposable target. The 4 September waiver remains a historical launch decision. It supplies no new listening result.
2. After a normal publication run, look up the day's `editorial_runs` row in `narration_review`. Match its `promise_checks.revision` to `daily_drops.editorial_revision` and its approved machine report. Confirm the match, one editorial verdict for each show the night was written with, every withheld reason and the spend record. Krish decided on 27 December 2026 that a public night may go out with one to five shows. Two migrations allow it, both applied to the live database that day: `20261227120000_public_draft_one_to_six_shows.sql` for saving such a night, and `20261227121500_release_one_to_six_shows.sql` for releasing or retiring it. The release no longer notices that a stored show was deleted, unless that show is being released, so this count of verdicts is what would show it ([data model](04-data-model.md#a-public-night-with-fewer-than-six-shows)). An approved parent still has no public media. On a missing or failed handoff reconcile the existing run and staged objects before attempting recovery.
3. The editorial and rights owners verify the sealed match, each claim, chronology, verdicts, persona baseline, licence and voice permissions against the exact script, recording and artwork. Read `edition_review_digest(variant_id)` privately. Krish hears the whole take, checks pronunciation, fidelity, editorial judgment and listening quality, and explicitly accepts or declines this recording. A sample, an audition and machine metrics cannot stand in for that decision.
4. Only an authorised operator may record that actual decision in the protected `audio_reviews` ledger. Retain the reviewer identity, founder panel, seconds heard in `sample_seconds`, defects, notes, exact revision and digest. For a complete listen use the inbox `seconds` value for that exact object. The three factual, editorial and rights confirmations must come from the responsible humans. Record `publication_authorized_at` only on explicit permission for this take. Never use fixture values. A later founder decision supersedes the earlier one. Changed facts, text, permissions, voice, audio or artwork require fresh review.
5. With a separately approved release window, live snapshot, `PRELAUNCH_MODE=false`, `PUNDIT_PUBLICATION_ENABLED=true` and no stub, use the **Publish Reviewed Editions** workflow. Supply the drop UUID, revision UUID and one distinct decision UUID per authorised edition. Its authenticated POST uses a JSON body with `dropId`, `revision` and `reviewIds`. Keep decision IDs out of URLs, logs and public reports. The service verifies private bytes again. The database locks the day and releases exactly those takes together. Other candidates stay private.
6. Check the matching drop, revision, count, publication timestamp and children in the service readback. Verify Today, seekable audio, proof, direct page and Reporter RSS when applicable. Check that a withheld take and its private source remain inaccessible. The release operator checks the 09:47 UTC alarm independently. A missing response may mean the transaction already committed. Inspect the private ledger, then retry only the identical decisions if still authorised. Never rerun writing or narration to recover a response.

For a dispute, disable publication, preserve all decision records and escalate to Krish. Use the incident process for already released content. For code rollback, drain workers and roll back the application and workflows together with both execution paths disabled. Keep the ledger and the refusal of the old one-argument command. Verify held editions stay inaccessible before resuming.

### Originality and private wording

Drain any old workflow before changing the handoff. A worker expecting a version cannot accept an old job containing raw source language. Review retention and access to any historical job payloads with the rights owner. Keep them out of diagnostics and public artifacts. On a changed fingerprint or an unavailable, expired or unapproved source, stop. Compare the accepted card, approval dates, permitted uses and internal comparison excerpt in the protected records. Do not empty the list to clear a failure. Hold affected recordings and follow the [editorial checks](05-content-safety.md#research-originality) before resuming any approved work.

### Private script evaluation

Keep `ENABLE_EVALUATION_RUNS` off outside a separately approved session. Check the existing manifest before commissioning work. The construction endpoint stops at any existing set, even a partial one, so it cannot clear approvals during a repeat. Reconcile incomplete selections with the editorial lead. The founder must approve all 60 matches before evaluation. Verify the exclusions and held-out cases. A later explicit disagreement between feeds stops evaluation of that match before a script is reserved. Missing confirmation can be intentional for a poor-data exercise. It cannot authorise a release. Obtain a cost estimate and authorisation before any paid run.

The evaluation worker rechecks the selection, match evidence and comparison permissions after reservation, after generating claims and before saving scripts. These checks do not cancel an in-flight model request. A change or a failed read after a reservation leaves it open. Preserve the reservation, check actual usage and review the corrected inputs before deciding what to do.

For an approved run, give `POST /api/internal/evaluation-run` an empty body. Optional query fields are `matchId` and `limit` from one to three matches. Use the exact match ID for recovery. An unqualified batch moves on to the next missing match. A completed or withheld script stays in its own version. Each script is limited to the lower of three attempts and the configured ceiling. The returned `costUsd` is the metered batch cost. Compare provider receipts and usage logs before accepting a total. A lost reply or a reservation without a result leaves spend unknown.

Check `remainingMatches` and `reservedScripts`. A reservation is unfinished. After a conflict, network interruption or unexpected result, stop and inspect `evaluation_runs` by match, AI Pundit, harness version and spec version. Check worker status, costs and any saved results before allowing more work. A pending attempt does not expire automatically. Escalate unresolved attempts to the release operator and the editorial lead for deliberate reconciliation. Never clear reservations or reassign reviews to force a rerun. The placeholder harness `pundit-v1-stub` does not count towards readiness. Treat historical rows of uncertain provenance as unverified during review.

### Checking audio evidence for launch

The private readiness report reads `current_audio_reviews`. The operator checks the exact recording, evidence revision, voice and complete duration. The provider reference on the selected voice must match the one used on that take. Both the approval and commercial clearance must precede or match the recording check, even after a new digest is calculated. For a full-length panel test record the digest and revision on every response, including a rejection. Capture the measurement before review. Keep the panel blind. A listening score has no publication authority. Past unbound reviews remain in `audio_reviews` and cannot be assigned to the latest take after the fact.

Reconcile the 60 founder-approved matches with six current AI Pundit scripts each. Keep the old versions. Only the current spec for each match and AI Pundit in the frozen harness counts. Check every qualitative score before taking a median. Fan and analyst panels answer the blind script questions. Measure casual comprehension with the fans alone. Require full-length approvals from fans, analysts, the audio panel and the founder. Verify how the blind panels were recruited, what they heard, the number of answers and any missing responses. The report cannot establish independence or a representative sample.

Check the seven most recent rehearsal dates for six successes and the recorded completion time against 06:45 London the following morning. Check calibration and both held-out Brier scores, the actual source spans available to the originality check, settled receipts, the dated signoffs on the exact revision, both prelaunch switches and both billing switches. Every AI Pundit needs a graded prediction that can still be reconstructed against the current result. The report checks each graded call with the same rules as the receipt page. An unjudgeable call still needs an explanation and cannot substitute for a graded one. Verify access and rendering separately with the intended listener roles. The report checks exact row counts across pages. Keep the source data stable while reviewing it. An insertion, deletion or repeated page can invalidate the read. Separate requests cannot guarantee one instant across all the tables. A missing view, unavailable database or failed inspection means the operator cannot confirm readiness. Preserve the old records, reconcile the schema and repeat the read. Do not turn a declaration of readiness into a release decision. The September exception is recorded separately.

### Recording a readiness check

The release operator can use an authorised `GET /api/internal/release-readiness?revision=…` for a read-only survey. Use the internal bearer. A report for a named revision evaluates the current evidence against the signoffs for that revision. It cannot reproduce an old database. Inspect the sample, source agreement, blind conditions and signoff evidence in person.

Leave `ENABLE_RELEASE_SNAPSHOT_WRITE` off. For an explicitly approved save during a private window, an authorised POST to that path accepts an empty request or `{}`. The only accepted revision is the running full commit in `VERCEL_GIT_COMMIT_SHA`, falling back to `GITHUB_SHA` where Vercel is absent. The handler also checks the switch, the survey, and an unchanged `prelaunch` or `launch_ready` row with public access and billing off and all six free. A saved report sets `launch_ready`. It never switches publication or billing on or off. A live or paused beta cannot be replaced this way. Preserve the existing founder decision.

For a 409 or lost reply, stop and compare the revision, timestamp, snapshot hash and complete survey in `release_gate_runs` with the selected `release_state` row. A recorded evaluation can remain unselected if the operator paused or edited the state during the check. A lost response can also follow a committed selection. Preserve both rows and resolve any discrepancy before another save. Keep the switches off and escalate unexpected changes to the release operator. Exercise `tests/release-state.local.ts` only inside the disposable operations runner.

## Judge calibration

Before diagnosing a failed run as six bad scripts, establish that the bar is one good writing can clear. Twelve dimensions gate publication, eleven at four out of five and humour at three, and those floors were written from what the judges were already rejecting, so they record the judges' opinion until something independent is measured against them.

1. Pick a published variant and a professional match report about the same fixture.
2. Run the `Full Time - Judge Calibration` workflow with that `variantId` to score the stored script. The workflow cannot take pasted text. To score the report beside it, `POST /api/internal/judge-calibration` with the cron bearer and the report in `subjects`.
3. Read `verdict`, then the per-dimension table. `comparability` reads `spec_bound` on the two dimensions that grade against a pundit spec an outside writer never saw, and `format_bound` on the two a match report does not attempt. Ignore all four when reading the comparison.
4. A professional report averaging under 3.5 on the eight craft dimensions means the floors are wrong. Move the floors. It does not mean lowering them across the board: move the specific ones the verdict names.
5. A professional report clearing the bar means the floors are right and the gap is in the writer prompt. Work the prompt against this corpus, not by firing paid runs.

The harness judges only. No writer, no narration, no repair loop, and nothing is written to the database. It runs on its own spend meter with its own ceiling, so it cannot inherit or spend a pipeline step's budget.

## Failure guide

| Signal                      | Meaning                                                               | Response                                                  |
| --------------------------- | --------------------------------------------------------------------- | --------------------------------------------------------- |
| `401`                       | Cron bearer missing or wrong                                          | Reconcile or rotate `CRON_SECRET`; do not add a fallback  |
| `409` with disabled message | Feature flag denied the operation                                     | Enable only for an approved run                           |
| No candidate match          | Ingest/date/data completeness problem                                 | Fix data or coverage date                                 |
| Editorial quarantine        | Hard gate or qualitative floor failed                                 | Repair failed beats only                                  |
| Narration quarantine        | Voice, transcript, number, pronunciation, quota, or mastering failure | Fix the named input; never override                       |
| Asset quarantine            | Required audio, transcript, artwork, or storage promise missing       | Repair and rerun idempotently                             |
| Forecast rejected           | Held-out result did not beat baseline                                 | Keep inactive and scores private                          |
| Release blocked             | One or more revision-bound gates missing                              | Complete evidence; never lower thresholds                 |
| One persona failed          | That edition is withheld; the rest publish                            | Read its reason in `promise_checks`; repair that edition only |

### When every pundit fails the same harness

All six failing together is a fact about the shared input, not about six writers. Read the shared input before touching a prompt. The 2026-09-04 run is the worked example, and each of these was ours rather than the model's:

- **Five of six failed `insight` as a truism.** The claim laboratory had returned thirty-five claims holding about ten ideas, with a single mechanism among them. Six pundits sharing one idea write one script. Check the claim set for near-duplicates and count how many distinct analytical claims it actually holds.
- **Five of six failed `restraint`.** Same cause: a writer that selects three claims which are one claim writes that claim three times. Restraint failures across the board point at the claim set, not at the writers.
- **Four of six failed `entity_licence` on a team the pack named.** Licensing read fact values and not labels. If a gate refuses something the pack displays, the gate is wrong.
- **A nine-month-old result was presented as form.** The lookup had no lower bound. Form is windowed at sixty days; roughly one in five team slots in recent fixtures had its previous match outside that window, so this was systemic rather than a one-off.
- **The humour-safety judge failed scripts on arithmetic.** It is scoped to safety alone; entailment belongs to the factual judge and a second opinion on it costs a run.

Before diagnosing quality, run the judge calibration above. A bar that rejects the show it published is not measuring the writing.

### Editorial run ownership

The claim serialises requests for a London coverage date. A previous release permanently closes the date to new claims, including script-only rehearsals. If the parent is quarantined with a publication timestamp, keep it withheld and escalate to the release operator. On an unpublished day, a queued, failed or quarantined run can be reclaimed after the operator has checked cause, rights, version and spend. A running claim is stale after three hours. Before a deliberate retry, inspect `editorial_runs.promise_checks` and `previous_attempts`. Treat a missing charge or interrupted request as unknown. Use a fresh request ID only after reconciliation. Redelivering an earlier request ID for the same run key leaves it closed. Passed and listening-review records never age back into work. If a run is replaced, the previous owner cannot persist a script or a terminal decision. Do not log claim tokens. A separately authorised manuscript recovery or technical narration ends in private review. It cannot reapprove a quarantine or publish. Apply the local migrations together with this worker in a disposable environment first. Never pair an older worker with a partial upgrade.

The recording request has no automatic retries. If its reply is missing or malformed, the worker reads the exact drop, take and revision once more. A recorded pass continues through the asset and editorial checks. `promise_checks.spend.productionRecovered` identifies those recordings. A confirmed quarantine stays withheld. For `productionUnconfirmed` or an interrupted hold, reconcile the service logs, stored bytes, provider receipts and owner token before any further work. Never replay a speech request on the strength of a timeout.

After a timeout, compare `editorial_runs.status`, `finished_at` and `promise_checks` with the private `rehearsal_runs` row for that claim. The worker writes both in one transaction. An identical completion retry can confirm a lost response. Changing a decision or using an expired owner must fail. A fresh claim also retires stale writers for other modes on that day. Keep the existing decision if the repeat conflicts and inspect the workflow history before starting new work.

## Audio runbook

The review step requires a pre-existing private Supabase Storage bucket. It is `ft-review`, created and checked on 28 December 2026. To use another, the release and storage owners must verify its policies in isolation before setting the server variable `FT_REVIEW_BUCKET` and the corresponding approved recording workflow variable. Never choose `episodes` or `share`. Test a disposable canary using the service, signed-out and ordinary signed-in roles. Only the service may read or write. Confirm the provider allows non-overwriting writes and returns the precise type and byte length. Check the object read after a duplicate attempt. Refuse redirects, public buckets, mismatched objects and access by either listener role. The software reads the bucket flag, which alone does not establish its policies.

Keep the storage service key server-side. A review link uses an authorised private operator session. Public delivery links intentionally return 404 until the database decision. Verify the exact MP3 and PNG on release, including HEAD, whole file, first 32 bytes, a seek near the end and an unsatisfiable range. The worker verifies the full private object against its reviewed SHA-256 before returning bytes, a HEAD response or a matching cache validator. It rejects invalid ranges before downloading. Simultaneous readers of the same file on one worker can share that transfer after independent release checks. The worker retains no completed object. Budget a full private file transfer per isolated request, including a small range, up to the 10 MiB limit. A failed storage read returns a gateway or availability error. If a private object is lost, hold the run and restore only the approved digest from a verified backup. Do not redirect listeners to an unreviewed replacement. Freeze production during rollback, keep the private reader serving released objects, and preserve historical storage. Test host transfer limits, caching, bandwidth and seasonal load before rollout.

The draft writer clears previous recordings and checks with a replacement script. Before a technical recovery, compare the drop, editorial revision, pack, variant, complete final attempt and recorded personality baseline. A changed match or script requires fresh review. If `production_token` exists with no verified result, check the provider receipt and private storage before deciding on any further spend. A late or ambiguous response never authorises a second take. Escalate to the editorial owner. Do not clear the reservation or promote a quarantined script by hand. The reviewed release transaction retires the selected worker identifiers before the recordings become readable. Check that the review digest is unchanged. The revision and decisions remain available for audit. Freeze the schedule during a mixed-version rollback, preserve the records and resume only after checking the same revision end to end.


- Read the selected `voice_candidates` row for the exact AI Pundit. A configured voice ID grants nothing. Check the commercial basis, dated rights and founder review, full sample, five performance decisions and distinct provider identity. A missing, shared, ambiguous or September override record cannot stand in for review of a new performance. No automated approval is created. Retain historical rows and escalate to the rights and editorial owners before any new recording. A voice audition does not approve a take.
- Use human-verified pronunciation dictionary entries when they exist. Proper-name accuracy must reach 99 percent of scripted mentions in order. Check the names of assisters, players going off and goalkeepers as well as scorers. Recount names and check all numbers on reuse and before handoff and release. The transcript can tolerate a one-character spelling slip on a longer token. Krish still verifies the pronunciation by ear.
- Keep each sentence-safe TTS request at or below 4,500 characters.
- Use no more than three pronunciation dictionaries per request.
- Require transcription, number identity, duration, speaking rate, loudness, true peak, dynamic range and artifact checks. Compare the entire numeric sequence, including added time, signs and decimal places. Nil and zero are equivalent. An extra number blocks the take even if overall word error is low. Repeat the comparison with the stored transcript before release.
- Require enough remaining monthly characters for three takes of the script plus margin. `TTS_MONTHLY_CHARACTER_CAPACITY` is an optional plan floor.
- Stop on a refusal, interruption, oversized or invalid media, unavailable verification or missing transcript. A timeout can still have been billed. Check the provider receipt and the production token before any authorised recovery. Only a valid transcript with a number mismatch or excessive word error rate can trigger a new take within the approved limit. Speech and transcription share a 540-second network budget, with a separate 15-second quota check. Each quota read covers one recording, so reconcile the day's combined allowance before starting concurrent work.

## Content incident

1. Set release state to `paused` and disable publication.
2. Preserve evidence, claims, script, performance plan, audio, harnesses, prediction, and asset paths.
3. Quarantine the variant or drop through an additive record.
4. Add a regression case for the escaped failure.
5. Repair the smallest layer and rerun the held-out suite.
6. Obtain the required editorial, legal, and founder approval.
7. Publish a correction or receipt if the content reached users.

Do not delete or rewrite an immutable prediction, receipt, or published asset during incident response.

For a released proof line, preserve the original `analysis_claims` row. An authorised operator can set its status to `quarantined` with a rejection reason. This hides it on subsequent reads in every edition using the same claim. It cannot correct words listeners can still hear. Hold the parent if the recording is affected. Check the exact edition link, Today, RSS and media. Preserve the release decision, evidence version and original date.

Also check an already-open Today, a shared match and a mini player on Teams or Settings. Pause a buffered recording and leave the page visible. Repeat while playing and while ready to replay. Each visible player checks every minute, including during pause and after a switch has prepared audio. An open Today with no retained recording refreshes every five minutes. A stale page also checks on return. Confirm that a withdrawn line disappears or the held recording stops after the direct variant route returns `404` with `code=variant_unavailable`. A failed list request should lead to a direct check. An inconclusive result there, including failure to verify a historical league, should preserve playback. Keep the player open through the next minute to verify that a temporary outage clears or a confirmed withdrawal removes the audio, proof and transport from the current view. Check both origin and caches. Reuse a prior ETag on Today, the direct edition and RSS. An unchanged representation may return 304. A held item must disappear from the list and feed, the direct route must return 404 and an outage must return 503. Test normal client requests as well as forced network reads. Previously cached responses may remain until their old expiry. Check origin traffic after disabling time-based HTTP reuse. One server shares only reads in progress. A suspended browser, an offline copy or a download may still have the previous bytes. Treat exposure as possible until assessed.

## Secret rotation

Server secrets live in Vercel environment variables. GitHub manual recovery needs matching `CRON_SECRET` and `FULL_TIME_URL` values.

1. Issue a replacement at the provider.
2. update only the environments that use it;
3. update GitHub recovery secrets when relevant;
4. deploy or restart through an approved rollout;
5. run a narrow authenticated canary;
6. revoke the old value;
7. confirm no value appeared in logs, chat, shell history, or files.

Never print a secret. [`.env.example`](../.env.example) records names only.

## Deployment

Production targets Vercel Node 24. The 2026-08-11 Windows verification produced the application bundle under both Node 25 and the required Node 24.19.0, but the Workflow plugin registered zero steps and zero workflows. `scripts/check-workflow-manifest.mjs` correctly failed that local build. GitHub Actions run `31533126034` then passed the production build on Ubuntu with Node 24 for merge `0933a63`. Use Linux CI or a matching Vercel build as the release-build authority; the current Windows environment is not a trustworthy Workflow-manifest validator.

The Vercel CLI is optional and not assumed installed. Install it when an approved operator workflow requires local commands:

```powershell
npm i -g vercel
vercel link
vercel env pull .env.local
```

Linking, environment pull, migration, preview deployment, production promotion, public launch, and billing are separate actions. Approval for one does not imply the others.

Before production promotion:

1. verify the exact Git revision;
2. run the full local checks on Node 24;
3. verify database migrations and advisors on the confirmed project;
4. inspect the preview across mobile, desktop, accessibility, auth, Today switching, proof cards, Teams, track record, Settings, RSS, machine-facing metadata, and failure states;
5. confirm pre-launch and billing flags;
6. review build and runtime logs;
7. record the deployment ID in [`19-release-state.md`](./19-release-state.md).

## Rollback

1. The release operator should pause schedules and writes, turn publication off and confirm in-flight claims have stopped. Record the deployed revision, schema version, last complete receipt and first bad observation. Preserve audit records, media versions and the affected IDs. For a factual error, follow the content incident steps even if the deployment is healthy.
2. If data is intact, pick the last verified build compatible with the **current** schema and storage rules. Keep the audit history, prediction locks, listening decisions, receipts and media. Older clients may lack the new withdrawal checks. Never reopen automatic publication or bypass a listening hold as a rollback.
3. For suspected loss, the data owner first confirms backup retention, the last usable recovery point and how much later work would be missing. Obtain separate approval for any restore. Rehearse on an isolated target without delivery, billing, scheduled jobs or outgoing messages. Reconcile later writes against saved receipts and provider records before proposing a cutover. No blind replay of paid work.
4. Compare the schema, roles, policies and grants. Check that each released edition still matches its script, facts, review, private objects and checksum. Check a held edition, a duplicate listen, a signed-in return, a forecast and an existing subscriber. Database backups alone cannot recover the recording objects or account configuration. Record recovery time and any loss. Escalate any gap to Krish before resumption.
5. Only after separate release approval, restore service in stages. Check Today, the feed and the matching audio, then verify one controlled intake, a clean repeat and the alarm. Resume each scheduled writer only when it agrees with the operator record. Retain all listening and publication gates.

`pnpm run test:operations` rehearses a logical database restore using synthetic records and the same temporary role definitions. A hosted backup, object restore, identity-provider recovery and recovery-time guarantee remain unverified.

## Verification baseline

```powershell
pnpm run docs:check
pnpm run typecheck
pnpm test
pnpm run lint
pnpm run build
git diff --check
```

Record the revision, deployment ID, database project, operator, timestamp, and result for every production rehearsal or release action.

## Existing subscriber management

Keep checkout closed. Its server function requires both billing flags true and both pre-launch flags false. A missing or partial configuration keeps it off. Access to an existing Stripe billing portal remains separate. Only HTTPS on `billing.stripe.com` is accepted here. A custom portal domain needs separate verification before use.

Engineering owns the signed webhook at `/api/stripe/webhook`. The code pins Stripe Node 23.4.0 in the lockfile (API 2026-12-16.endive). Verify in an authorised, isolated sandbox before any deployment. Store keys as sensitive secrets, with a minimally scoped restricted key where supported. Keep webhook signing material separate. Verify signature checking on the raw payload, subscription lifecycle changes, invoice payment and failure, delayed or duplicate events, cancellation, reactivation, expiry and a portal return. Check the actual profile after each step. A test signature and simulated retrieval only establish local behaviour.

- A signature failure returns 400. Check the endpoint secret and raw body handling. Leave the account unchanged.
- On 500, find `stripe_sync_failed` by event id. Compare the current subscription, item price and date with the single customer link, owner and profile version. An ambiguous mapping, failed read or competing update must be resolved before retry. Use a permitted provider replay and independently read the resulting profile. Never paste event bodies, personal details or secrets into logs.
- A duplicate should leave the profile timestamp unchanged. Monitor provider delivery retries and investigate any recurring 500. No remote monitors were installed by this change.
- To roll back, restore the previous verified application and lockfile together, leave checkout off and retain the profile history. Reconcile any affected subscriber with the provider before relying on the cached tier. A future paid offer needs the sign-offs in [11](11-legal.md), including tax treatment and applicable registrations before any Stripe Tax activation.

## Forecast holds and result checks

The release operator keeps registration, training and public forecast scores off. No historical release receipt establishes a current backtest win. Engineering owns conflicts between the provider schedule and the saved kickoff, teams or season. New schedules insert missing fixtures only. A mismatch stops the run. Inspect the provider ID, the two timestamps, team IDs and the original lock. A postponed game requires reconciliation before another run. Never reset a finished game to scheduled or move a lock to make it eligible.

With separate approval to deploy, apply `20261222120000_prediction_lock.sql` before allowing the new registration path to run. Registration uses the server clock. The match row serialises settlement against replay. A disputed result, missing kickoff, unsupported observation or changed rule needs review. Check the intake warning and compare both sources. An open call can be retried after recovery. A closed call is immutable. Record a correction separately if the source later changes.

Exercise `tests/prediction-lock.local.sql` in a fresh disposable migrated database with its local owner. It rolls back its synthetic rows. With the same loopback service setup as the ingestion tests, `pnpm exec vitest run --config tests/local.config.mts tests/schedule.local.ts` uses fake provider answers and the real local clock. It leaves synthetic match rows in that disposable database. For rollback keep all three flags off, retain the stronger database checks, restore the last verified app and investigate before retry.

### Raw forecast access

`20261227090000_released_reads_only.sql` limits direct reads to settled calls without their scores. It is live since 27 December 2026. The findings below describe the database before it. Registration stays off either way.

On a fresh local schema, the policy named `Locked predictions and receipts are public` allows anonymous reads as soon as `locked_at` is present. That includes open rows, probabilities and stored scoring fields. `tests/prediction-lock.local.sql` demonstrates this without changing any grant. The compatibility `/predictions` endpoint also has a wider contract, including probability fields. Keep registration, public scoring and training disabled.

The compatibility reader omits `brier_score`, `log_loss` and `settlement` from the query unless scores are explicitly enabled. It keeps the three response keys null by default. It still returns locked calls, probabilities and original text that could mention a score. It checks the response shape, rejects a mismatched AI Pundit or a failed read with 503, and prevents shared caching. No permission changed.

| Simulated column denial on a disposable schema | Compatibility list with scoring off | Settled receipts |
| --- | --- | --- |
| Brier score and log loss | Available | Available |
| Those fields and settlement | Available | Unavailable. The settlement is checked against the stored result. |
| Pundit probabilities | Unavailable | Unavailable. Reconstructing the original call needs the probabilities. |

The application must keep enough information to check a result privately. Removing columns from the public role without replacing that read would break the receipt check. A role that can read the current table directly can bypass the application entirely.

Before activation, engineering and the founder must approve the public fields and any database access changes. Inventory existing readers. Provide a narrow reviewed projection for both routes before retiring raw reads. On the disposable schema check that anonymous, guest and ordinary account sessions cannot read open calls or hidden scores by table, RPC or either app route. Test wrong and partial results and a missing link. Preserve service access and immutable history. If a check fails, hold the rollout and retain the audit record. No live access check or policy change took place in the local work.

### Archive and indexes · local verification on 22 December

Engineering owns the archive list, episode links, sitemap and machine-readable catalogue. They must agree on release status, current time, the match date in London, a finished Premier League fixture and no recorded score dispute. Older matches can lack an independent comparison. Preserve a published transcript even when its audio cannot be played. Keep those entries out of audio indexes. A missing score must never read as a draw. A failed lookup offers a retry. An absent or withheld recap returns 404. Keep `ENABLE_LEGACY_DAILY_DROP` off.

Do not enable the old sender as a test. Its flag also controls access to on-demand generation when both prelaunch flags are false. The old recording path lacks the daily listening review. A separate release decision is required. In the disposable schema the service role lacked access to `generation_requests`. No permissions changed. A failed usage or account check should still allow browsing and offer **Check again**, with no generation action. Recheck actual permissions separately before considering recovery.

If a request loses its reply, engineering should check the exact reservation, episode row of any status, provider receipt and media under the affected match before another attempt. A running reservation continues to count. Never clear one solely because it is old. If the outcome is uncertain leave it in place, keep the switch off and reconcile with the operator. Replay `tests/archive-reservation.local.sql` via `pnpm run test:operations` on disposable data before any rollout.

For a correction, check a fresh direct request and a page opened before the hold. The visible recap or mini player checks the same item every minute. Pause and leave the page in view through a check. Then test returning a stale tab to the foreground. Confirm the old audio stops, the device title clears and the page no longer offers its text or sharing metadata. If only the audio was removed, the published transcript should still open. Restoring a recording must leave it paused. An inconclusive check leaves the previously loaded item in place. Repeat after connectivity returns. A hidden, offline or disconnected client can miss the change. No page can recall a downloaded file.

The original `Episodes are public` policy lets the two listener roles read scripts directly regardless of status. `20261227090000_released_reads_only.sql` narrows it, together with daily variants and forecast rows, and `20261227091500_no_public_file_listing.sql` stops the file listing. Both are live since 27 December 2026. See [what a listener role can read directly](04-data-model.md#what-a-listener-role-can-read-directly). A direct media URL or third-party cached copy survives a change to a database filter.

`tests/archive-visibility.local.sql` checks that rule on disposable data for both reader roles and service access. Keep private material outside publicly readable relations and buckets. For a regression, hold the affected publication paths, preserve the evidence, restore the last verified reader and recheck the known held identifiers before resuming. Do not restore an unfiltered route.
