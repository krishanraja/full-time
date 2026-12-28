# 19 - Release state

- **Status:** Current release source of truth
- **Owner:** Founder and release operator
- **Purpose:** Record what is live, what is disabled, what remains inconsistent, and what must happen next.
- **Last reviewed:** 2026-12-28

## Match mornings engineering closeout

The code at `72ceed9` was tested against a disposable database. On 23 December, before merging, the public Today endpoint returned HTTP 200, no drop for 22 December and a latest edition covering 19 October. Playback was not checked. The branch was merged to `main` the same day (`109b1d4`, PR #154). Where another guide calls this work of 22 and 23 December local or proposed, it is now in `main`. A GitHub merge alone establishes neither the running revision (read live in Vercel) nor the schema (read live in Supabase).

| Evidence | Result | What remains open |
| --- | --- | --- |
| Intake and recovery | The rehearsal distinguished a refused season from a rest day, held a disputed score and replayed recovery without duplication. | The operator needs to trace the first missing match day after 19 October from the scheduled run through public delivery. |
| Listening and return | A saved voice followed a test account across browsers. Two synthetic mornings counted one returning listener. Withdrawal removed access through the app. | Verify real playback, a second distinct listening day and the next alarm before reporting recovery. |
| Database and access | The local restore covered 55 tables. Direct reads still exposed held material on the tested schema. | None for direct reads. The fix was applied to the live database on 27 December with Krish's yes. Both listener roles read released rows only, no private column and no file list, and the public pages answered as before. |
| Editorial and billing | Local tests exercised withholding and existing subscriber access. | Krish retains factual, rights and listening approval. Willingness to pay remains unproven. Keep new checkout closed. |

**Reproduce the checks.** Use Node 24 and pnpm 11.20.0 on a clean checkout. Follow the [verification baseline](06-ops.md#verification-baseline) and run `pnpm run test:listener`, `pnpm run test:operations` and, after building, `pnpm run test:bundle`. The engineering run passed 1,970 tests with two private-corpus skips. Record any skipped checks separately.

**Release decision.** Follow the [release checklist](launch-checklist.md) in order. Record the exact deployment, schema revision, evidence for two match mornings and owner decisions here before declaring coverage restored. If the deployed code and schema disagree, stop recovery attempts and follow the [rollback runbook](06-ops.md#rollback).

## Public readback, 2026-12-21

Read from the public site only. The database, the Vercel project and its logs were not readable from this session.

| What was checked | Reading |
| --- | --- |
| `/api/public/drops/today` | No drop for coverage date 2026-12-20. Four matches carry a show: coverage dates 2026-09-19, 2026-09-20, 2026-10-11 and 2026-10-19, one AI Pundit of six on each |
| `/api/public/feed.rss` | Newest item published 2026-10-22 |
| `/settings` | **Send feedback** and krish@fulltime.fm are both there |
| `/legal/privacy` | Names the inbox and says a signed-in daily play may be recorded, so the 20 December revision is deployed |
| `/llms.txt`, `/answers`, `/answers.md` | Answering, with current wording |

**The product is live and has published nothing new since the show covering 19 October 2026.** The probable cause is the match ingest, not the writers. The free API-Football plan refuses the current season (evidence intake run 50631463212, 20 December). Until 22 December 2026 `src/routes/api/public/cron.ingest.ts` treated a provider refusal as an empty list, so a refused day answered `ok: true, finished: 0` (it now answers 502 and records the reason in `ingest_runs`); `selectFeatureMatch` then has no finished match and the 04:45 UTC show stops before any paid step. That chain is read from code and has not been confirmed in the production logs. [`../NOW.md`](../NOW.md), "What is next", carries the step that confirms it.

The private evidence intake was repaired on 20 December and verified by hand twice. It does not write match rows, so it does not restore the daily show.

## Database readback, 2026-09-04

At 2026-09-04 20:50 UTC, before that revision deployed:

- `https://fulltime.fm` served the player-first Today shell with the "Nothing ready just yet" empty state.
- Supabase `hzadscrqmyilbisexvyz` held 225 `matches` rows (90 for season 2026, 84 finished in the last 14 days, latest coverage date 2026-09-03), 2,904 `match_events`, 169 `match_stats`, 122 `h2h_cache`, 2,252 `players`. The 00:15 UTC ingest is healthy; the coverage-preflight failure recorded on 2026-08-11 no longer occurs.
- `editorial_runs`, `rehearsal_runs`, `harness_runs`, `evidence_packs`, `daily_drops`, `pundit_variants`, `voice_candidates`, `pronunciation_lexicon` were all empty. The six-variant workflow had never been admitted past its flag check.
- Vercel deployment `dpl_FMwDiq4sqwioGfAR3KHrh6rqsGYv` logged `GET /api/internal/daily-rehearsal 409` at 04:45 UTC: `ENABLE_PRIVATE_REHEARSALS` was not `true` while `PRELAUNCH_MODE` was on.
- `release_state.public_launch_enabled` was `false` with no gate snapshot, so `publish_daily_drop()` would have refused every drop.

## Founder launch override, 2026-09-04

The founder decided to launch publicly before the external launch gates are met. Migration `20260904120000_founder_launch_override.sql` records an explicit `release_gate_runs` snapshot (`revision = founder-override-2026-09-04`, `override = true`, waived gates listed on the row) and sets `release_state` to `live` with `public_launch_enabled = true`.

Waived by that snapshot: evaluation manifest and scripts, hard-gate evaluation approval, founder gold and humour samples, voice auditions and licensing review, forecast backtest and calibration, seven consecutive rehearsals, prediction receipts, the nine revision-bound sign-offs, research rights review, the 1.5 million character TTS floor, TTS alerting, and the pre-launch truthfulness gate.

Still enforced on every drop by `publish_daily_drop()` and the workflow: sealed evidence and licensed claims, the 25 required harnesses per AI Pundit, distinct audio and a distinct licensed voice per published edition, transcript fidelity, script identity, loudness, true peak, speaking rate, five to eight minute duration, a measured 99 percent proper-name rate, share cards, asset reachability, and immutability after publication. Every one of those is a per-edition condition. From 2026-09-05 a drop publishes the editions that met them, and withholds the ones that did not, rather than withholding all six because one fell short. The length is now 120 to 180 seconds ([`24-listening-standard.md`](./24-listening-standard.md)).

Code changes in the same revision:

- `src/lib/pundit/pronunciation.server.ts`: the selected voice per AI Pundit is self-seeded from the configured `ELEVENLABS_VOICE_*` value with a founder attestation on the `voice_candidates` row; missing human lexicon entries no longer block narration.
- `src/lib/pundit/variant-production.server.ts`: proper-name verification is measured against the verified transcript.
- `src/lib/api/narration.server.ts`: the monthly character floor is `TTS_MONTHLY_CHARACTER_CAPACITY` (optional); the three-take retry reserve still applies.
- `src/components/TodayShowPlayer.tsx`: the empty state distinguishes no published show yet, an off day, and an edition that failed its checks.

## Premier League only, one match, no scroll, 2026-09-27

Four rulings (Krish, 2026-09-27), recorded in the [roadmap decision log](./12-roadmap.md): Premier League teams only, across the product; Today shows one match, says which game it is, and carries one novelty element; the app is a completely no-scroll experience; club crests are shown from the provider's public imagery, accepting the trademark exposure. The Premier League's own mark is not used.

- `selectFeatureMatch` (`src/lib/pundit/daily-orchestrator.server.ts`) picks only a finished Premier League match (`af_39`, from `src/lib/premier-league.ts`). A day without one fails selection before any paid step. The operator `?matchId=` override still bypasses selection. The ingest and prediction sync pull the Premier League only.
- `/following` shows the twenty clubs of the current Premier League season from `getPremierLeagueClubs` (`src/lib/api/feed.functions.ts`). The query was run read-only against production and returned exactly 20. Old follows stay stored and out of the count.
- `GET /api/public/drops/today` returns `matches`, the Premier League matches with a published show, newest first by coverage date, at most eight; `recent` is gone. The 2026-08-31 La Liga edition stays published in the database and no longer reaches Today.
- The header's "Pre-launch" chip was hard-coded, read no flag, and stayed on screen after the 2026-09-04 override. It was removed in code (`src/components/AppHeader.tsx`).
- Checked locally on 2026-09-27: typecheck, 441 tests across 40 files, lint with zero errors and the six existing warnings, and the production build with the workflow manifest verified. Playwright measured zero document scroll and zero screen-region overflow on Today, Teams, Settings, and Teams with the mini player at 412x765, 390x664, 375x548, and 1280x800. No later measurement of the deployed frame is recorded. Model spend: $0.

## You're on, 2026-12-28

Ruling (Krish, 2026-12-28): "get this feature live in a separate tab on the fulltime app". The fourth tab, `/youre-on`, is a football phone-in ([decision log](./12-roadmap.md)).

- **What it does.** A fan hears Sam's call and can answer it. Then they record fifteen seconds of their own, name three mates and send a video that ends on three empty sides. When a mate's voice note comes back they add it, and the host says what it checked.
- **What the host can say.** Fixed rules, no model, so a call costs nothing (`src/lib/call/host-check.ts`). It states a club's place, points, gaps, wins, draws, defeats and goal difference from the latest stored table, says which day that table was saved, and says when it cannot check: owners, referees, managers and transfers. A table that is missing, broken or more than three days old gives no fact at all (`src/lib/call/club-table.ts`).
- **What leaves the device.** Nothing a fan records or types ([legal posture](./11-legal.md)). The server answers one question, a club's line of the table.
- **What is not built.** A friend cannot open a link and answer on fulltime.fm; the reply comes back through the chat app and the fan adds it. A call does not count towards listeners who come back, because that number counts plays of a daily show.
- **What was checked before release.** `src/lib/call/*.test.ts` against the real table of 27 December, and `tests/youre-on.local.mjs`, which runs the whole journey in a real browser at 412x765, 390x664, 375x548 and 1280x800. An independent review before release found ten faults, among them a microphone that could record after somebody had cancelled or left; each is fixed and the ones a browser can show have a test. No real phone was used, so the share sheet, the iPhone microphone and the video in WhatsApp are unproven.
- **Going back.** Revert the pull request. No database change and no setting came with it.

## Current state

| Item                            | Verified state                                                                    |
| ------------------------------- | --------------------------------------------------------------------------------- |
| Product                         | AI-native, player-first, live beta                                                |
| Production URL                  | [fulltime.fm](https://fulltime.fm)                                                |
| Production branch               | `main`                                                                            |
| Public navigation               | Today, You're on, Teams, Settings                                                 |
| Today metadata                  | Six AI Pundits, one real match                                                    |
| Public launch                   | Enabled by founder override; migration applied and read back as live on 2026-09-04 (`product-state.json`) |
| Automated publication           | Per edition from 2026-09-05 (`publish_daily_drop()`). The code in `main` since 2026-12-23 stops at a private listening review instead, and a person releases each edition ([`06-ops.md`](./06-ops.md#review-and-release)). Which one production runs is read live in Vercel and Supabase |
| New checkout and paid promotion | Disabled                                                                          |
| AI Pundits                      | Six, free, selectable                                                             |
| Reporter RSS                    | Retained                                                                          |
| `/feed` page                    | Redirects to Today                                                                |
| Supabase project                | `hzadscrqmyilbisexvyz`                                                            |
| Release migrations              | Applied through `20260905060000` per commit records `ce44014` and `d4bc163`; `20260905080000` reflected in the regenerated types (`c0e2ed8`) |
| First published drop            | One edition (The Romantic) published 2026-09-05 per commits `407be64` and `5ed4712`; four later matches carry a show, the newest covering 2026-10-19 (public readback, 2026-12-21) |

Durable docs do not pin a deployment ID or SHA because committing that value immediately creates a newer revision. Deployment metadata and live readback remain authoritative.

The table above was reconciled against the repository record at `adddf64` on 2026-09-07 by the docs steward. The database readback is still the 2026-09-04 reading. The public readback of 2026-12-21 above confirms what listeners see; the production environment variables have not been read since.

## What is complete in code

1. One-match Today: competition and date with earlier and later match steps, a scoreboard with club crests and the score, the six AI Pundits as a rail, play or pause, seek, real-media progress, and honest loading, empty, error, and fallback states.
2. Transactional AI Pundit and match switching with load-before-commit, restart from zero, play or pause intent preservation, saved preference after success, old-edition retention on failure, and retry.
3. A Premier League match list newest first by coverage date, the requested AI Pundit's edition else the canonical one, match and team identifiers, and up to three proof cards from a deterministically chosen sealed evidence pack and licensed claims.
4. Six abstract AI Pundit motifs with deterministic per-edition variation.
5. Four-tab navigation, `/feed` redirect, and a no-scroll full-height frame for Today, You're on, Teams, and Settings.
6. Immutable evidence, licensed claims, six internal AI Pundit specs, independent gates, targeted repair, and quarantine.
7. Performance plans, transcript and number identity, pronunciation controls, mastering, share cards, and content-addressed storage.
8. Durable orchestration, bounded parallel production, promise checks, and atomic publication.
9. Forecast backtesting, pre-kickoff registration, settlement, and public API controls.
10. Evaluation, human-review, rehearsal, and revision-bound readiness records.
11. Private text-file research intake with rights attestation, hashes, quarantine, and fail-closed audit.
12. Premier League only Teams: the twenty current-season clubs with crests, no league rows, and old follows kept outside the count.
13. Settings as one card of rows in AI Pundit language, with the AI disclosure kept.

## Product gaps that remain in code

These are implementation facts, not external launch gates:

- **Track record:** `/receipts` has no in-app entry since Today's entry was removed on 2026-09-27. In `main` since 2026-12-23 it shows only checked, settled results (`src/routes/receipts.tsx`). The raw table and the broader predictions endpoint still expose more and need review before registration is switched on.
- **Legacy routes:** `/receipts`, `/archive`, `/episode/:id`, `/pro`, `/waitlist`, and the legal pages were not re-laid-out for the no-scroll frame and scroll inside the screen region.
- **Personalization:** saved follows exist; a private club-built playlist does not.
- **Local build limitation:** the 2026-08-11 Windows build emitted client, SSR, and Nitro bundles under Node 24.19.0, but Workflow registered zero steps and zero workflows. The manifest checker failed as designed. GitHub Actions run `31533126034` passed the same production gate on Ubuntu and Node 24 for merge `0933a63`; use Linux CI or a matching Vercel build as build authority.

No marketing, support, sales, or agent output may claim those gaps are complete.

## External and human gates

These gates were waived by the founder override on 2026-09-04 and remain open work, not launch blockers:

- rights-cleared research sources and approved original concepts;
- two commercially usable full-length voice candidates per AI Pundit;
- founder humour, editorial, and voice approval;
- TTS capacity alerts;
- two seasons of provider history and a held-out forecast win over league base rates;
- 60 approved evaluation matches, 360 passing scripts, and blind-review thresholds;
- full-length human audio review;
- seven consecutive on-time six-variant rehearsals;
- revision-bound legal, privacy, accessibility, monitoring, rollback, feed, and operational sign-offs.

No public material may claim any of these were completed. The API-Football Pro plan confirmed on 2026-08-11 worked at the time: the ingest populated fixtures, events, statistics, lineups, and head-to-head data daily through 2026-09-03. It no longer holds: by 20 December 2026 the provider answered that free plans do not have access to this season. Restoring the plan, or replacing the source, is on Krish's list.

## Go-live sequence

The commit record shows steps 1 to 5 completed by 2026-09-05: the override migration applied (`product-state.json`), production running with prelaunch off (`407be64`), and one edition published. Step 6 was read back in part on 2026-12-21. Step 7 is the standing posture and has published nothing since the show covering 2026-10-19.

1. Apply `20260904120000_founder_launch_override.sql` to `hzadscrqmyilbisexvyz` and read back `release_state` (`status = live`, `public_launch_enabled = true`, `verified_revision = founder-override-2026-09-04`).
2. Deploy this revision to production.
3. Set Vercel production env: `PRELAUNCH_MODE=false`, `VITE_PRELAUNCH_MODE=false`, `PUNDIT_PUBLICATION_ENABLED=true`. Keep `BILLING_ENABLED`, `VITE_BILLING_ENABLED`, `ENABLE_PREDICTION_REGISTRATION`, `ENABLE_EVALUATION_RUNS`, `ENABLE_FORECAST_TRAINING`, `PUBLIC_FORECAST_SCORES_ENABLED` false. Confirm `CRON_SECRET`, `ANTHROPIC_API_KEY`, `ELEVENLABS_API_KEY`, and all six `ELEVENLABS_VOICE_*` values are present. Redeploy.
4. Trigger `POST /api/internal/daily-rehearsal?date=<latest coverage date with finished matches>` with the cron bearer, or run the manual GitHub recovery workflow. Expect HTTP 202 and a `runId`.
5. Follow the run: `editorial_runs.failure`, `harness_runs` where `passed = false`, `pundit_variants.audio_quality`, `daily_drops.promise_checks`. Fix the named gate input and rerun with the next date until `daily_drops.status = published`.
6. Read back fulltime.fm in a private window: the show plays, `/api/public/feed.rss` lists it, and the header no longer says Pre-launch. That chip was hard-coded and read no flag, so no environment change could clear it; it was removed in code on 2026-09-27.
7. The 04:45 UTC cron makes each day's show. In `main` since 2026-12-23 it ends at a private listening review, and a person releases each edition ([`06-ops.md`](./06-ops.md#review-and-release)). A day that is not released stays unpublished and Today keeps the latest published edition.

## Pilot beta and December target, 2026-10-16

Three rulings (Krish, 2026-10-16), recorded in the [roadmap decision log](./12-roadmap.md): Full Time is a B2C product in a pilot beta for invited Premier League fans; public release is targeted for December 2026 against the written bar in [`22-vision-and-beta.md`](./22-vision-and-beta.md); testers send feedback to krish@fulltime.fm. Settings gained **Send feedback** and the privacy page names the inbox (`src/lib/feedback.ts`). **Send feedback** and the privacy page were read back on production on 2026-12-21. The December target will be missed: the bar needs ten match days in a row with a show, and none has published since October. The bar stays and the release waits ([`22-vision-and-beta.md`](./22-vision-and-beta.md)). The release claims none of the waived gates above.

## Next product sequence

**First, publish a show again.** No match reaches the daily run because the match-data account is on a free plan that refuses this season ([`28-match-data-access.md`](./28-match-data-access.md)). Krish decides on the plan, and a session checks one match day with the evidence intake. The 16 waiting migrations were applied on 26 December, so the nightly import can store a match once the plan is paid. A public night also needs at least one approved voice, and none passes the live voice check today. Krish decided on 27 December that one to five shows are enough, and the two database changes that allow it were applied the same day ([data model](./04-data-model.md#a-public-night-with-fewer-than-six-shows)). The proof is a new coverage date read back from `/api/public/drops/today` ([`../NOW.md`](../NOW.md), "What is next"). Nothing below brings a listener back while the newest show is from October.

Second, open the beta: confirm `?utm_source=beta` reaches PostHog, with one test visit that presses Allow on the consent banner, then invite the first testers. Then:

1. Read back the 2026-09-27 change on the matching deployment: twenty clubs on Teams, one Premier League match on Today, and no document scroll at phone sizes.
2. Read back the settled-only `/receipts` page on the matching deployment, resolve the raw table and predictions endpoint, then decide whether to give it an entry in the product.
3. Verify the sitemap, metadata, and legal copy against the matching deployment (`llms.txt`, Settings and the answer hub were read back on 2026-12-21).
4. Backfill two seasons in bounded batches.
5. Work the waived gates above in order of listener impact: voice review, humour review, legal and privacy sign-off, then evaluation and forecast evidence.

## Vercel operator note

The Vercel CLI is not installed in the current workspace. Install it only for an approved environment, preview, deployment, or log task:

```powershell
npm i -g vercel
```

Pulling environment values, deploying a preview, and promoting production are separate actions. Never print or commit a secret.

## Rollback

- Promote the last known-good Vercel deployment.
- Set release state to `paused` and turn publication flags off.
- Stop writers before data changes.
- Preserve additive schema, audit history, content-addressed assets, registered claims, and settled records.
- Show an AI Pundit failure; never substitute another one.

## Verification baseline

```powershell
pnpm run docs:check
pnpm run typecheck
pnpm test
pnpm run lint
pnpm run build
git diff --check
```

Passing checks proves repository integrity only. Live parity needs matching-revision readback. The waived external and human gates remain open work after launch.
