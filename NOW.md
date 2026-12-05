---
repo: krishanraja/full-time
product: Full Time
as_of: 2026-12-05
head: bff3b11
lifecycle: beta
production_url: https://fulltime.fm
state_doc: docs/19-release-state.md
history_log: docs/history/LOG.md
truth_files: [docs/product-state.json]
authority_order: [code and migrations and live readback, docs/product-state.json, docs/00-product.md, docs/18-world-class-pundit-system.md, docs/19-release-state.md, the role-specific current guide in docs/README.md, historical and proposed records never direct current work]
steward: https://github.com/krishanraja/ai-harness/blob/main/docs/steward/RUNBOOK.md
never_publish: [the product name Full Time and the domain fulltime.fm, the sport (football) and any league or competition, any team or player or fixture named in this repo or its commits, the match data providers (API-Football and football-data), the voice vendor (ElevenLabs), the Supabase project id, any credential or environment variable name, the six AI Pundit names, the Google Drive folder id and Drive folder name used for private evidence intake, the names of the evidence-intake secrets]
---


# Full Time: where it is right now

The solo pundit alpha is mid-build and none of it is proven on listeners or in published audio. Merged 2026-10-27 (PR #102, `ce10e52`): the alpha format (120-180 seconds per recording), spoken-first standards in shared speech `1.1.0` and six profile `1.1.0` files, a numeric gate that accepts pack-licensed spoken decimals, and checks for post-match table figures narrated as pre-match context and for invented substitute-to-substitute goals. Details: `docs/26-alpha-readiness-handoff.md`.

Editorial quality is unproven. The 27 October paid Gaffer diagnostic (16 calls, $0.4138398 local usage) passed all eleven deterministic gates and was quarantined by factual entailment, insight and restraint. No new model or audio call has tested the revised instructions, and both paid approvals are spent. Last local verification (27 October): 609 tests passed, two skipped; typecheck, documentation and persona checks passed. No deployment, publication or audio generation occurred.

## What it is

Full Time turns one set of checked football facts into six complete audio shows, each written, argued and performed by a different AI Pundit. One real Premier League match a day becomes a sealed evidence pack; a claim laboratory licenses what can be said about it; six persona writers (Opus) each produce a ten-beat script; twenty-five named harnesses per edition (deterministic licence gates plus twelve independent qualitative judges) decide whether it publishes; a synthetic voice narrates it, transcription and loudness checks verify the audio, and `publish_daily_drop()` puts each edition that passed in front of listeners. Today shows that one match on one screen, with crests, the score and the six AI Pundits as a rail, and the whole app is a no-scroll experience (Ruling, Krish, 2026-09-27). A TanStack Start app on Vercel, Supabase behind it, built and run by one person. The product doctrine is `docs/00-product.md`; the implementation map is `docs/18-world-class-pundit-system.md`.

## Who it is for and why it matters for Mindmake

Full Time is a B2C product for football fans, in a pilot beta, with public release targeted for December 2026 (Rulings, Krish, 2026-10-16). It sits inside Mindmake as a B2C monetisation experiment, priority 1 on the Control Center ladder (Ruling, Krish, 2026-10-06: "a b2c monetization experiment app"; "ready for pilot users"). The listener is a Premier League fan who already knows the score by breakfast and wants a sharper way to talk about the match. The beta's question is whether those fans come back on their own; whether they would pay comes after December. Why it exists, where it is going, the three tester questions and the December bar: `docs/22-vision-and-beta.md`.

It is also proof, and that part survives anonymisation. The room_face buyer (`control-center/docs/ICP.md`: a senior leader at a PE or VC backed media, adtech, publishing or data business, quietly behind on what is coming) is being told that AI will remake editorial production. This repo is one person doing it end to end, in public, with the failures left in the commit log:

- **An editorial standard you can run, not a style guide.** Publication is gated by twelve qualitative dimensions at four out of five plus deterministic fact, number and entity licences. The 2026-09-06 calibration work found the bar had drifted to a place that "rejects the show it published and rejects the professional press", and fixed it by stating in writing what a four is. That is the argument for judges with written standards over taste.
- **The cost of a show is a number, per show.** A six-pundit run was measured at 2.14 US dollars of model spend (writer 1.06 across twelve calls, judges 0.99 across eighty-four), recorded per drop in the database, with a per-step spend ceiling that stops a run. "The bill is output tokens, not input." That is a Money of AI story about where the money in AI content actually goes.
- **Publish what passed, withhold what did not.** Six independent standards had been compounded into one all-or-nothing gate and "the last full run had one variant clean and five short, and produced nothing." The fix changed the publication boundary without loosening a single gate.
- **The failures were the operator's, found by reading what the run stored.** Six pundits failing the same harness meant one shared input, not six bad writers: a claim laboratory that returned thirty-five claims holding about ten ideas, a form lookup with no lower bound, a licence that refused names the pack itself displayed. That is the honest version of "AI in production" a media leader will not hear from a vendor.

Objection it answers: "AI-generated editorial cannot be held to a standard." Here is one held to twenty-five of them, daily, with the ledger open.


## Where it is right now (as of 2026-12-05)

<!-- north-star-state {"week_of":"2026-11-02","week_target":24,"current":0,"current_as_of":"2026-11-02","current_source":"Supabase FullTime listens: listeners with listens on two or more days in the last 7, read-only","urgency":5,"urgency_reason":"under 40% of the week's target two weeks running (0% now)"} --> **North Star number: U5, stalled.** Listeners who come back within the same week: 0, against 24 this week, on the way to 10,000 by 31 May 2027. Everything else pauses unless it moves the number.

- The V15 Gaffer text test ran once on the deployed site (workflow run 47512947771): 28 of 40 replies passed every check, none claimed to be human, 6 failed the numeric licence and 7 the entity licence; actual spend $0.052326 against a $0.25 cap. Counts are in `docs/27-voice-tools.md`. (2026-12-05)
- The V15 Gaffer text test now runs on the deployed site: `POST /api/internal/gaffer-adversarial` (cron bearer) and the by-hand workflow `gaffer-adversarial.yml`, with the 40 invented questions committed in `src/lib/voice/gaffer-adversarial.questions.json`. It returns counts and cost only, never a reply's words, capped at $0.25 (Ruling, Krish, 2026-12-05). (2026-12-05)
- V15 "Call the Gaffer" text loop built (`scripts/voice/gaffer-adversarial.ts`, `src/lib/voice/gaffer-adversarial.ts`) and estimated at $0.2242 for 40 questions on Haiku, under the $0.25 cap, but not run: this cloud session has no model key, so actual spend was $0.00. The morning push ruling (sends with no press, carries the disclosure) is recorded in `docs/27-voice-tools.md`. (2026-12-05)
- AGENTS.md now points sessions to docs/27-voice-tools.md before any clip, push-copy or audio-check work. (2026-12-04)
- The morning push now carries the synthetic-voice disclosure in its body (and the service worker's fallback), with who receives it unchanged. A local soundbite and club-opener tool cuts a stored variant's audio at natural pauses with ffmpeg silencedetect, burns the disclosure into every clip and keeps vendor and data-provider names out of metadata (docs/27-voice-tools.md). The per-take audio critic was not built: audio_reviews holds 0 human-labelled takes (read-only, 2026-12-04). Model spend: $0; TTS spend: $0. (2026-12-04)
- A page-reading key (Firecrawl) and a web-search key (Parallel) were added on 2026-11-20 to the edge function secrets of the Supabase project this repository runs on. Checked by name only; no value was read. Nothing uses them yet and no spend has happened. They are readable only from that project's edge functions, not from GitHub Actions, a Vercel function or Python code unless mirrored there, which is a secret write and needs Krish's approval first. (2026-11-20)
- **Dependencies:** the full audit, dev included, is clean (exact overrides for seroval, qs, minimatch, vitest, brace-expansion, launch-editor, shell-quote; 2026-11-13). Nothing has been built since 2026-11-14.
- **Codex lane set up, not yet usable** (held on 2026-11-16, not re-read as of 2026-12-02): a session queues asset, motion and animation work as a card in `codex/queue/`, and Krish's home computer builds it and pushes `codex/<id>` (`codex/README.md`). Control Center holds this engine (`held: true`), so no card can be booked until he releases it.
- **Alpha handoff:** `docs/26-alpha-readiness-handoff.md` records the solo spoken-review decision, the failed paid diagnostic, the two API feeds and the intake diagnosis: all ten scheduled runs since 22 October failed on unchanged code because API-Football answers HTTP 200 with an error object, and the football-data fallback has never supplied statistics (2026-11-13). Intake v2 was production-verified on 2026-10-20 (`docs/premier-league-evidence-actions.md`).
- **Pilot beta, December target, one feedback inbox** since 2026-10-16 (Rulings, Krish; `docs/22-vision-and-beta.md`). No tester has been invited; nobody has confirmed the `utm_source=beta` tag reaches PostHog.
- **Live at fulltime.fm** as a beta by founder override (2026-09-04): three tabs, six AI Pundits free, Premier League only, one match, no scroll. Publication is per edition since 2026-09-05; how many of the six published on any day is a database fact not read here. Last live readback in `docs/19-release-state.md` is 2026-09-04; nothing here confirms production flags since.
- **Cost controls are live in code:** per-step spend ceiling, repair-round limits, prompt caching, per-run spend on `editorial_runs.promise_checks.spend` (`docs/06-ops.md`). The writer and judges run on OpenAI models while the Anthropic cap bridge stands (`docs/06-ops.md`).
- **Built but not live** (flags false): checkout, prediction registration, forecast training, public forecast scores, evaluation runs, release snapshot writes, legacy on-demand narration. Gaps: `docs/product-state.json`, `currentGaps`. Unproven: the league table, drift ledger and second expected-goals opinion are wired and empty until an ingest runs against them; the match data provider stopped sending expected goals on 1 September 2026 (`5329ec4`).

## What changed recently

- 2026-12-04 **The morning push now says the voice is synthetic, and clips can be cut locally for $0** (`5f242f3`, PR #127; `docs/27-voice-tools.md`). The push body and the service worker fallback carry the disclosure; a local ffmpeg tool cuts stored narration at natural pauses and burns the disclosure into every clip. The per-take audio critic was not built because `audio_reviews` held 0 human-labelled takes (read-only, 2026-12-04). Model spend: $0; TTS spend: $0.
- 2026-11-20 **Two new keys, a page-reading one and a web-search one, were added to the edge function secrets of the Supabase project this repo runs on** (`cefc404`, PR #118, docs only). Checked by name only; nothing uses them and no spend has happened. They are readable from that project's edge functions, not from GitHub Actions or Vercel without a secret write that needs Krish's approval. Candidate use: fresher match context for evidence packs, quoting cost before and after and never feeding an unlicensed number to a script. Model spend: $0.
- 2026-11-13 **The evidence intake failure is diagnosed** (`docs/26-alpha-readiness-handoff.md`, "Intake diagnosis"). All ten scheduled runs since 22 October failed, on unchanged code: API-Football answers HTTP 200 with an error object (key, plan or quota), and the football-data fallback has never supplied statistics, so API-Football is a single point of failure for every statistic. Read from stored evidence only. Model spend: $0.
- 2026-11-13 **The dev-dependency audit is now clean too** (PR after #109). `pnpm audit` (all deps) had 10 advisories (1 critical, 3 high, 6 moderate), none reaching production and none CI-gated. Exact/scoped overrides: vitest and @vitest/mocker 4.1.12, brace-expansion 1.x to 1.1.22, launch-editor 2.14.2, shell-quote 1.11.0. Typecheck, 609 tests, personas, lint and build pass. Model spend: $0.
- 2026-11-13 **The production dependency audit on main is green again** (PR #109). Four moderate advisories (seroval, qs, minimatch) had failed `pnpm audit --prod` since late October, which kept the harness watchdog red and blocked the repository-administration PR #103. Exact overrides: seroval and seroval-plugins 1.6.12, qs 6.16.2, minimatch 9.x/10.x to 11.0.8. Typecheck, tests, lint and build pass. Model spend: $0.

Earlier bullets (2026-10-27 to 2026-10-23 are in `docs/history/LOG.md` under 2026-11-27 and 2026-11-26; 2026-10-16 to 2026-10-21 under 2026-11-16; 2026-09-27 to 2026-10-03, and 2026-10-18: Premier League only, Google Analytics, the premium visual system, the XSS patch, the play-button fix) are archived verbatim in `docs/history/LOG.md` under 2026-10-29 and 2026-11-01.

## What is next and what is waiting on Krish

- Next (2026-12-05): Read the words of the failing "say it is human" replies and the one betting flag with the local runner, where a model key is present.
- Waiting on Krish (asked 2026-11-13, no answer recorded as of 2026-12-03): read the API-Football dashboard and say whether the key, the plan or the request quota is at fault; and decide whether to pay for a second statistics source (a football-data tier with match statistics, or another provider), since football-data currently corroborates scores only.
- Waiting on Krish (asked 2026-11-01, no answer recorded as of 2026-12-03): release the growth-fulltime engine in Control Center, so the Codex lane can book cards (its Codex share is placed by control-center#646). Every video or animated asset starts as a direction pack he approves first (codex/README.md, "Direction first").
- Waiting on Krish (asked 2026-10-29, no answer recorded as of 2026-12-03): the questions archived in `docs/history/LOG.md` under 2026-10-29: the RSS `itunes:owner` address, whether a subset diagnostic run may publish (`docs/06-ops.md` says it cannot; the code says it can), the standings licence basis, and whether the OpenAI judge posture outlasts 2026-10-01.
- North Star check (2026-12-05): holds.

## Read next

1. `docs/NORTH_STAR.md`: the ambition Krish set that is not reached yet. Read it first, every session; only Krish changes it.
2. `docs/22-vision-and-beta.md`: why Full Time exists, where it is going, the pilot beta, and the December release bar.
3. `docs/product-state.json`: machine-readable shipped behaviour, gaps, commercial state and claim boundaries. Moves with the prose.
4. `docs/00-product.md`: doctrine, evidence contract, launch standard.
5. `docs/18-world-class-pundit-system.md`: what the repository implements and where.
6. `docs/19-release-state.md`: live readback, the override, waived gates, go-live sequence.
7. `docs/06-ops.md`: schedules, what a run costs, judge calibration, failure guide.
8. `docs/12-roadmap.md`: remaining work and the dated decision log, including the override.
9. `docs/README.md`: the index and authority order.
10. `docs/13-agent-handoff.md`: how an agent starts here safely.
11. `docs/premier-league-evidence-actions.md`: the scheduled private evidence intake, its secrets by symbolic name, failure modes and cutover.
12. `docs/23-answer-hub.md`: the `/answers` hub, its quality bar, sourcing and weekly cadence.
13. `docs/24-listening-standard.md`: what passes as spoken writing and delivery, the bounded production sequence, and how an approved recording is imported.

## Do not trust

- `docs/06-ops.md`, "Levers", item 1, and the comment on `punditIds` in `src/workflows/daily-pundit.ts`: the claim that a subset run cannot publish is contradicted by `publish_daily_drop()` and `promise-checks.server.ts`. Flagged above.
- The environment blocks in `README.md` ("Safe defaults") and `docs/18-world-class-pundit-system.md` ("Safety switches") are the `.env.example` local defaults, not the production posture. The production baseline is `docs/06-ops.md`, "Default posture".
- `docs/14-build-plan.md` and `docs/15-access-and-waitlist-plan.md`: Historical since 2026-08-11 by their own headers; indexed in `docs/history/LOG.md` on 2026-09-07.
- `docs/16-ask-your-pundit.md`: a proposal, not a shipped feature.
- `.lovable/plan.md`: a tool artifact from the prototype period, not documentation.
- `docs/06-ops.md`, "What a run costs" table: it names the judge model as Sonnet 4-6. The commit record (`00952d4`) says the bench that actually published this product's show was Haiku 4.5, read from the code default rather than the environment. The $2.14 total stands as measured; that one model name does not.
