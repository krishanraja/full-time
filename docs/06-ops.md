# 06 - Operations

- **Status:** Current runbook
- **Owner:** Release operator and on-call
- **Purpose:** Operate rehearsals, publication, incidents, secrets, deployments, and rollback safely.
- **Last reviewed:** 2026-09-22

## Default posture

Production is a live beta under the founder launch override recorded in [`19-release-state.md`](./19-release-state.md). These values are the production baseline:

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

Publication is automatic: the 04:45 UTC workflow runs in `publication` mode and `publish_daily_drop()` publishes every edition that passed every automated check, withholds the ones that did not, and refuses the drop when none passed (migration `20260905060000`). Keep new checkout, legacy generation, prediction registration, and public forecast scores disabled.

From 2026-09-21 until at latest 2026-10-01, `PUNDIT_WRITER_MODEL` and `PUNDIT_JUDGE_MODEL` point at OpenAI (`gpt-5.6-sol` writer, `gpt-5.6-terra` judges) because the Anthropic account reached its monthly usage cap; nothing else in this section changes while that holds. While the judge model points off Anthropic, `factual_entailment` is recorded as an advisory verdict rather than an enforced gate and judge floors are translated downward only (`judgeFloors`, never raised), because this bench scores the one published script well under the floors the Anthropic bench cleared it on (Ruling, Krish, 2026-09-21; see the judge calibration section below). Both measures expire the moment `PUNDIT_JUDGE_MODEL` points back at Anthropic. Revert the two model variables and re-run the calibration below before treating this as the standing posture. **The 2026-10-01 limit has passed.** Whether production was switched back is unverified on 2026-12-21, and whether the OpenAI judges may outlast it is an open question for Krish ([`../NOW.md`](../NOW.md)). Read both variables before the next paid run.

## Schedules

[`vercel.ts`](../vercel.ts) is authoritative:

| UTC             | Endpoint                             | Job                                                          |
| --------------- | ------------------------------------ | ------------------------------------------------------------ |
| 00:15           | `/api/public/cron/ingest`            | Ingest structured match data and settle eligible predictions |
| 04:45           | `/api/internal/daily-rehearsal`      | Run the six-variant durable workflow                         |
| 06:30 and 16:30 | `/api/internal/predictions-register` | Register upcoming predictions before kickoff                 |

The release operator owns the 00:15 UTC ingest and 09:47 UTC show alarm. Use the London coverage date, the Vercel request ID and the matching `ingest_runs` receipt. Each valid run attempts one receipt and logs `ingest_completed`. A missing receipt requires log inspection, even on HTTP 200.

| Signal | Operator check and action |
| --- | --- |
| 400, `ingest_rejected` | Correct invalid or future date or malformed season. No provider call or ledger write was attempted. |
| 503 | Inspect event coverage for the requested season and league. Never bypass the coverage check to force a show. |
| 502 | Inspect fixture warnings for plan refusal, invalid payload, wrong season, date or duplicate match. A refusal does not prove which plan is active. Stop until the source is restored and its rights are confirmed. |
| 500 | Check underlying exception and individual table writes. Some rows may already exist. Inspect event counts and failed cleanup before retrying. |
| 200, zero finished | The feed returned no finished match. Compare against official results before calling it a rest day. |
| 200, finished matches | Check scores, events, enrichment, ledger warnings and score agreement before inspecting daily selection. A finished match alone does not establish publication. |

[Show Alarm](../.github/workflows/show-alarm.yml) compares Today with official results through yesterday in London. One missed match day permits editorial withholding. Two or more trigger a red run. An unreadable calendar, impossible or future latest date also fails. Check the Actions error and summary. A green status alone cannot establish successful publication or explain why a show was withheld.

For a transient rate limit the provider client waits 25 seconds and retries up to twice. For other failures, resolve the cause first. With explicit approval, replay **one** affected date through Manual Daily Ingest Recovery once. Avoid overlap with scheduled or manual ingest because replacing events uses separate writes. Stop on renewed failure and escalate to the release owner. Compare the run receipt with stored scores and event counts before proceeding. Never replay paid generation or publication as part of intake recovery. Inspect the 04:45 UTC editorial run, evidence licences, rights, factual and listening decisions separately. Verify the intended coverage date, playable edition and next scheduled run independently.

For rollback, revert the affected change on a local branch, repeat the provider, cron and alarm tests and seek deployment approval. Retain all existing receipts and match data. Do not rely on a rolled-back alarm without manually checking the latest date and official results.

The other GitHub workflows that reach production are manual recovery only. Every request uses `Authorization: Bearer $CRON_SECRET`. A missing secret rejects the request.

## Daily rehearsal

1. Confirm the London coverage date and successful ingest.
2. Confirm provider quotas, selected licensed voices, and required pronunciation entries.
3. Confirm only the flags needed for this private run are enabled.
4. Call `POST /api/internal/daily-rehearsal` with the cron bearer.
5. Record the `runId` returned with HTTP `202`. Accepted is not passed.
6. Follow the authenticated status or Workflow observability to a terminal state.
7. Inspect the editorial run, six variants, harness evidence, audio results, assets, predictions, and promise checks.
8. Record the rehearsal result. In publication mode the editions that passed publish and the withheld ones are named, with reasons, in `daily_drops.promise_checks`.
9. Return temporary execution flags to false.

## What a run costs, and how to spend less

Measured per call from `anthropic_cache_usage` on 2026-09-06. A six-pundit run of two attempts cost **$2.14**:

| | calls | cost | share |
| --- | --- | --- | --- |
| Writer (Opus, ~2,500 output tokens each) | 12 | ~$1.06 | 49% |
| Judges (Sonnet, ~950 output tokens each) | ~84 | ~$0.99 | 46% |
| Claim laboratory (Opus, once) | 1 | $0.10 | 4% |

The bill is **output tokens, not input**. A judge reads ~7,200 cached tokens for $0.002 and writes ~950 for $0.014. Prompt caching is working and is not a lever; batching the twelve qualitative judges into fewer calls would save input, which is a fifth of the judge cost.

The model names in this table are unverified against the environment that produced it: the bench that actually published this product's first show was later measured to be Haiku 4.5, not Sonnet 4-6 as assumed here (`00952d4`, 2026-09-21). Treat the $2.14 total as a real measurement and the per-model breakdown as unconfirmed until it is re-measured against the configured environment rather than the code default. Quote the estimate and the logged actual for every run from here on (`AGENTS.md`, "Quote the model spend, every time").

Since 2026-09-22 a run no longer needs to be reconstructed from log lines that age out of the window: `editorial_runs.promise_checks.spend` records the total, the cost and attempt count per pundit, and which pundits were written but never narrated, on every terminal path (`2294b4b`). The judge fan-out also no longer starves its own cache: judging fourteen dimensions at once meant none of them could read the shared evidence-pack cache the others were still writing, because a cache is populated by a request that has completed. One judge now runs alone first to warm it, measured against a 2026-09-21 session where that gap cost $14.91 of input on `gpt-5.6-terra` (1.2% cache hit) where $2.86 would have done on `claude-haiku-4-5` (92.2% cache hit). See `AGENTS.md` for the full measured cost table and the cheapest-first order of instruments.

Levers in order of size:

1. **Write one pundit, not six.** `POST /api/internal/daily-rehearsal?pundits=zen` costs about a sixth of a run and proves a fix just as well. Note that the code does not stop a subset publishing: `publish_daily_drop()` and `promise-checks.server.ts` accept a drop with one clean variant, so a one-pundit run in the production posture publishes a one-pundit drop if it passes every gate (checked against the code 2026-09-07 by the docs steward; whether that is wanted is an open decision in `NOW.md`). Until it is decided, treat a subset run in production as one that can publish, and use `PUNDIT_MODEL_STUB=true` when publishing is not the intent. Use the subset for every debugging run.
2. **Ask for one repair round.** Add `&attempts=1`. A one-pundit, one-attempt run is roughly $0.20, a tenth of a full run. The parameter can only lower `PUNDIT_MAX_ATTEMPTS`, never raise it, so a diagnostic cannot quietly cheapen the daily show.
3. **On Anthropic, the judge is Haiku 4.5** (`PUNDIT_JUDGE_MODEL=claude-haiku-4-5`, set 2026-09-06; replaced by OpenAI from 2026-09-21, see "Default posture"). A third of Sonnet's price for the same output volume, so roughly 30% off a full run. Judging a written rubric is more mechanical than writing to one, but this is a quality bet and it is unverified: run the judge calibration below against the published Barcelona script before trusting it in publication mode, and set the variable back to `claude-sonnet-4-6` if the scores move.
4. **A passing judge writes nothing but its score.** Explanations are only ever read for a dimension that fell short, so the output contract asks for the span, reason and repair note only at three or below. The bill is what the judge writes.
5. **`PUNDIT_MODEL_STUB=true`** runs the whole path for nothing. It proves the path holds, not that the writing is good, and it refuses to run in a publishing posture, so it can never put placeholder narration in front of a listener.

Do not cheapen the writer. Opus is doing the part that is actually hard.

A full diagnostic invocation, for copying:

```
POST /api/internal/daily-rehearsal?date=2026-09-04&matchId=af_1557393&pundits=zen&attempts=1
```

## Judge calibration

Before diagnosing a failed run as six bad scripts, establish that the bar is one good writing can clear. Twelve dimensions gate publication at four out of five, and those floors were written from what the judges were already rejecting, so they record the judges' opinion until something independent is measured against them.

1. Pick a published variant and a professional match report about the same fixture.
2. Run the `Full Time - Calibrate The Judges` workflow with that `variantId` and the report pasted into `script`, or `POST /api/internal/judge-calibration` with the cron bearer.
3. Read `verdict`, then the per-dimension table. `specBound` marks the two dimensions that grade against a pundit spec an outside writer never saw; ignore them when reading the comparison.
4. A professional report averaging under 3.5 on the ten craft dimensions means the floors are wrong. Move the floors. It does not mean lowering them across the board: move the specific ones the verdict names.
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

## Audio runbook

- Require the selected voice for the exact pundit. When no `voice_candidates` row is selected, the pipeline records one from the configured `ELEVENLABS_VOICE_*` value with a founder attestation; never substitute another pundit's voice.
- Use human-verified pronunciation dictionary entries when they exist. Proper-name accuracy is measured against the verified transcript and must reach 99 percent.
- Keep each sentence-safe TTS request at or below 4,500 characters.
- Use no more than three pronunciation dictionaries per request.
- Require transcription, number identity, duration, speaking rate, loudness, true peak, dynamic range, and artifact checks.
- Require enough remaining monthly characters for three takes of the script plus margin. `TTS_MONTHLY_CHARACTER_CAPACITY` is an optional plan floor.
- Treat provider or transcription outages as blocking.

## Content incident

1. Set release state to `paused` and disable publication.
2. Preserve evidence, claims, script, performance plan, audio, harnesses, prediction, and asset paths.
3. Quarantine the variant or drop through an additive record.
4. Add a regression case for the escaped failure.
5. Repair the smallest layer and rerun the held-out suite.
6. Obtain the required editorial, legal, and founder approval.
7. Publish a correction or receipt if the content reached users.

Do not delete or rewrite an immutable prediction, receipt, or published asset during incident response.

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

- Promote the previous known-good deployment.
- Set release state to `paused` and turn publication flags off.
- Stop writers before considering data changes.
- Keep additive schema, audit history, predictions, receipts, and content-addressed assets.
- Run promise checks against the rollback revision before resuming schedules.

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
