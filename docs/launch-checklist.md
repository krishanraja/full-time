# Full Time · a safe return to daily coverage

- **Status:** Release checks, 23 December 2026. Hold public launch.
- **Owner:** Krish and the release operator
- **Purpose:** Decide whether a fan can hear a checked show tomorrow and come back for another.
- **Last reviewed:** 2026-12-23

The web app runs on Vercel using Node 24 and TanStack Start. Supabase holds matches, sign-ins, recordings and approvals. GitHub Actions runs the morning alarm. The [last public check](19-release-state.md) on 21 December found four dates with a listed edition, most recently 19 October. A 23 December check of Today confirmed the same latest date. Playback was unverified. That record does not establish the current cause.

Allow **about 20–32 working hours, plus the observation periods below**. Allow extra time for repairs, rights review, provider lead time and the wait for two match mornings. These are planning estimates. The [rehearsal results](19-release-state.md#match-mornings-engineering-closeout) cover isolated tests only. None of the steps below authorises external access, account changes, paid calls, deployment or sending anything to listeners.

**🧑 You** make the decisions. **🤖 Agent** can do the technical work in the quoted brief. **🤝 Together** means a person controls access or signs off the result. Stop on any failed check.

**Budget.** Keep the current accounts and the free beta. No new monthly commitment is needed to run local checks. The total current monthly cost is **unknown**. Get the actual platform plans, bills, data rights, model prices, remaining narration allowance and expected minutes before agreeing a ceiling. The [September example](06-ops.md#what-a-run-costs-and-how-to-spend-less) was $2.14 for text work on one run. It is neither a quote nor a full episode cost. Keep new checkout off.

## 0 · Establish what failed and who can see private work

- [ ] 🧑 **30–60 min** · Open Vercel → the Full Time project → Deployments and Logs, Supabase → the linked project, and GitHub → Actions → Full Time - Show Alarm. Confirm the project, revision, account owners and retention window. Decide whether to grant a named operator read-only access for a specific date range. No purchase.

  **You'll know it worked when** an operator can identify the same deployment and project in all three places. Record any missing history.

- [ ] 🤖 **1–2 h** · Trace the first missed match day and a recent one. Only an independently confirmed date with no completed match is a rest day. A rejected feed, an absent job and a withheld edition have different owners.

  > Only after explicit read-only approval, use scripts/trace-coverage-day.sql for the agreed dates and follow the intake and recovery section in docs/06-ops.md. Compare the official result, provider access, request ID, ingest receipt, stored events and score, scheduled run and editorial decisions with Today, the exact recording and the podcast feed. Report the first proven break, missing evidence, next owner and a bounded retry proposal. Make no changes, requests to paid providers, replays or new research runs.

  **You'll know it worked when** one date has a documented chain of evidence, or a precise gap and a way to resolve it. An old season refusal is a lead only.

- [x] 🤖 **Done 27 December 2026** · The direct-read gaps are closed on the live database ([data model](04-data-model.md#what-a-listener-role-can-read-directly)). The older predictions endpoint still needs a review before registration is switched on. Hiding fields in a page cannot protect data that a listener can still request from the database.

  > Inventory every reader of pundit_variants, daily_drops, prediction_ledger, episodes and their media. Reproduce the current access tests and the rollback-only checks in tests/. Prepare the narrowest reviewed public results. Demonstrate denial for held and future scripts, unapproved audio, open forecasts and hidden scores as a guest, signed-in listener and anonymous client. Check existing public links and service access. Keep all changes on a disposable copy and submit proposed access changes for separate approval.

  **You'll know it worked when** the only accessible rows, fields and files are the intended public ones. Include the legacy archive, forecasts, raw database requests and object URLs.

- [ ] 🤝 **1–2 h** · Review the exact code, data changes and rollback with a second engineer. Check the [handoff](26-alpha-readiness-handoff.md), [current release record](19-release-state.md) and [engineering guide](02-developer.md). Have an independent reviewer challenge the retry, access and approval paths.

  **You'll know it worked when** someone other than the author has recorded findings against the exact revision, the failures have been retested, and the operator has rehearsed a stop and restore.

## 1 · Set the limits

- [ ] 🧑 **1–2 h** · Review billing and usage in Vercel, Supabase, the football data accounts, the chosen writing and judging providers and ElevenLabs. Check API-Football coverage for competition 39 and the required season and events, plus football-data.org for independent results. Confirm allowed use of match facts, badges, sources, artwork and each voice with the rights owner. Confirm the approved maximum spend and who may stop a run. Reviewing existing terms adds no subscription. Any plan change needs a quoted cost and approval.

  **You'll know it worked when** a signed register identifies each service, permitted use, applicable dates, account limit, cost, alert recipient and renewal owner. An available key proves none of those things.

- [ ] 🧑 **1–2 h plus counsel** · Open the site’s `/legal/privacy` and `/legal/terms` alongside [the legal checklist](11-legal.md). Verify synthetic voice disclosure, deletion requests, listening records, launch emails, analytics, processor choices, age and accessibility provisions. Check the feedback inbox. Obtain a quote before booking counsel.

  **You'll know it worked when** the founder and qualified reviewers have approved the notices and the actual collection, retention, consent, support and takedown procedures for this revision.

- [ ] 🤝 **1–2 h** · In Vercel → Settings → Environment Variables, compare the setting **names** in [the example](../.env.example) against the approved account register. These are settings stored outside the code. Never paste secrets in chat, commit them or use a live key for local testing. Only values explicitly intended for the browser belong in `VITE_*`. Keep private and public environments separate. Confirm the schedule credential, voice preference secret, Supabase service key and actual writer, judge and speech settings. OpenAI and Google require their own keys when selected. Keep research intake, forecast work, legacy production, billing, public release and paid rehearsals off in the test environment.

  **You'll know it worked when** an operator can show a redacted settings report. A missing required setting stops the run before provider work. A browser build contains no server secrets.

## 2 · Rehearse on a disposable target

- [ ] 🤖 **2–3 h** · Test storage, recovery and the scheduler. A migration is an ordered change to the database. Old writers must stop before switching versions.

  > On a new disposable local database, apply migrations in order, regenerate public types, and run the isolated SQL and loopback checks in docs/06-ops.md. Seed a denied season, empty calendar, dispute, concurrent replay, delayed worker and a new clean date. Verify stored scores and events independently. Exercise private media, file changes after approval, withheld and released subsets, outdated approvals and the alarm. Restore the local backup and recheck counts. Use synthetic accounts, mocked upstream responses and test tones only.

  **You'll know it worked when** the first failure remains visible, one controlled recovery and another clean cycle agree with stored rows, stale workers cannot overwrite decisions and the restored data matches.

- [ ] 🤝 **1–2 h** · Before a separately authorised hosted trial, confirm the private review bucket under Supabase → Storage and review the access rules. Check backups and perform an isolated restore. In Authentication → URL Configuration, confirm permitted return addresses and the isolated email sender. In Stripe's sandbox, check the signature on `/api/stripe/webhook`, the automatic notice sent after a subscription change. Test billing management for an existing subscriber, retries, cancellation, expiry and a stale event. Keep checkout and live transactions disabled.

  **You'll know it worked when** a fresh browser can sign in and sign out using the approved test identity, a waiting recording cannot be fetched directly, and the actual subscriber row agrees with the sandbox after each event.

- [ ] 🤖 **1–2 h** · Build the exact revision on Linux and test it before promotion.

  > Use Node 24 and the pinned pnpm version. Run the verification baseline in docs/06-ops.md plus personas:check. Inspect the Vercel output for the workflow and application steps, media processing binary, schedules and the browser bundle. Serve the build on loopback with isolated settings. Test no JavaScript, a slow first tap, lost network, unavailable storage, keyboard, touch, enlarged text and reduced motion. Record revision, results, regressions and limitations. Do not upload, deploy or link a project.

  **You'll know it worked when** the build check finds the workflow and its steps, the player recovers without losing the current show and the essential controls remain reachable.

## 3 · Authorise each external step separately

- [ ] 🤝 **1–2 h** · Check Vercel → Settings → Domains for `fulltime.fm`. Verify the address points to the intended deployment and the secure connection works. Confirm the separate preview, migration and promotion decisions in [Operations](06-ops.md#deployment). Inspect the restricted preview on a phone and desktop, with its own database and no production jobs. Leave the domain untouched if the existing mapping works. Address changes can take a day to spread.

  **You'll know it worked when** the release operator has recorded the exact deployment, database and rollback revision, a verified backup and the result of the phone check. A preview cannot publish to the public domain.

- [ ] 🤝 **2–4 h plus rehearsal days** · Check [release readiness](19-release-state.md) for the current revision. Obtain a separate cap for any paid rehearsal. Run the free checks first. Verify a complete match day, a real rest day and a withheld run. Use the [founder’s full beta bar](22-vision-and-beta.md) before widening access. Require at least one approved release by 07:00 London on each of ten consecutive Premier League match days and a median of four of six voices. Require four weeks without a tester reporting a wrong score, name or fact, with every earlier report traced to its gate and fixed.

  At least 30 distinct testers must each finish a show. At least 40% of those finishers must start another within seven days. At least half of returning testers must play a second AI Pundit on the same match. At least 40% of respondents must answer “very disappointed” to question 3. Close the PostHog and Google Analytics consent item before open marketing. Track these separately from the same-week count. Do not replay old costs or treat a private rehearsal as a publishable show.

  **You'll know it worked when** the operator can identify evidence for each day, a valid release decision, the actual cost and the reason for every withheld edition. A queued job still needs a terminal result.

- [ ] 🧑 **30–60 min per full day of six short takes** · Open the private review record for each eligible recording. Check the match, script, proof, approved voice and permissions with the editorial and rights owners. Listen to the full take. Follow [the listening standard](24-listening-standard.md). Record your real decision against that exact version. Reject any changed recording. There is no additional generation charge for this listening step. Existing storage rates apply.

  **You'll know it worked when** a decision for another recording, missing clearance or a partial listen cannot release this one. Only separately approved decisions may go to the release operator.

- [ ] 🤝 **1–2 h over two match mornings** · Only with explicit authorisation, have the release operator follow [Review and release](06-ops.md#review-and-release) for the reviewed subset. Use an approved test listener on a real phone. Open Today, check the date, play, pause, seek, change AI Pundit where available, read the evidence and resume. Save a club and a voice, sign out and back in, then return on another day that week. Test a stale day, a withheld recording, a direct link and the Reporter podcast feed where applicable.

  **You'll know it worked when** the correct show is audible, unapproved takes are inaccessible, both saved choices survive and a second-day signed-in start counts once. No guest start, silent reading, cancelled play or second tab inflates the count.

## 4 · Keep watch

- [ ] 🤝 **30–60 min setup and 10 min per morning** · Assign the operator and backup. Check Vercel Logs for the 00:15 UTC ingest and 04:45 UTC editorial job and GitHub Actions for the 09:47 UTC alarm. Check [ten match mornings](06-ops.md#check-ten-match-mornings) against the verified calendar. Verify the actual delivery of a controlled failure alert with separate permission. Confirm the job ran even on quiet days. A missed run cannot report its own failure. Document who checks the schedule, backups, errors, rights expiry, monthly usage and [weekly returning listeners](NORTH_STAR.md).

  **You'll know it worked when** a named person sees the first missed match day, a second miss fails the alarm, the first response is traceable and the next clean day is verified. On failure, hold publication, preserve the old show with its true date, keep the receipts and use [the rollback procedure](06-ops.md#rollback).

**Payment remains a separate decision.** The intended payer is a supporter. The available evidence does not establish a price or willingness to pay. Before any new offer, require a useful free habit, evidence that the extra benefit is wanted, commercial and legal approval, and a separately authorised purchase, cancellation and refund test. Keep [existing subscriber support](06-ops.md#existing-subscriber-management) working in the meantime.
