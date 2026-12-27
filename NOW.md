---
repo: krishanraja/full-time
product: Full Time
as_of: 2026-12-27
head: 8b4f07e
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

**Fans who come back, on their own, the same week: that is the whole job, and the count is 0.** The number and its ladder are in `docs/NORTH_STAR.md`. No new show has reached a listener since the one covering 19 October 2026, so nothing else can move it yet. The step that changes that is under "What is next".

## What it is

Full Time turns one set of checked football facts into six complete audio shows, each written, argued and performed by a different AI Pundit. One real Premier League match a day becomes a sealed evidence pack; a claim laboratory licenses what can be said about it; six persona writers (Opus) each produce a ten-beat script; twenty-five named harnesses per edition (deterministic licence gates plus twelve independent qualitative judges) decide whether it publishes; a synthetic voice narrates it, transcription and loudness checks verify the audio, and `publish_daily_drop()` puts each edition that passed in front of listeners. Today shows that one match on one screen, with crests, the score and the six AI Pundits as a rail, and the whole app is a no-scroll experience (Ruling, Krish, 2026-09-27). A TanStack Start app on Vercel, Supabase behind it, built and run by one person. The product doctrine is `docs/00-product.md`; the implementation map is `docs/18-world-class-pundit-system.md`.

## Who it is for and why it matters for Mindmake

Full Time is a B2C product for football fans, in a pilot beta, with public release targeted for December 2026 (Rulings, Krish, 2026-10-16); that date will be missed, and the bar stands (`docs/22-vision-and-beta.md`). It sits inside Mindmake as a B2C monetisation experiment, priority 1 on the Control Center ladder (Ruling, Krish, 2026-10-06: "a b2c monetization experiment app"; "ready for pilot users"). The listener is a Premier League fan who already knows the score by breakfast and wants a sharper way to talk about the match. The beta's question is whether those fans come back on their own; whether they would pay comes after release. Why it exists, where it is going, the three tester questions and the December bar: `docs/22-vision-and-beta.md`.

It is also proof, and that part survives anonymisation. The room_face buyer (`control-center/docs/ICP.md`: a senior leader at a PE or VC backed media, adtech, publishing or data business, quietly behind on what is coming) is being told that AI will remake editorial production. This repo is one person doing it end to end, in public, with the failures left in the commit log:

- **An editorial standard you can run, not a style guide.** Publication is gated by twelve qualitative dimensions at four out of five plus deterministic fact, number and entity licences. The 2026-09-06 calibration work found the bar had drifted to a place that "rejects the show it published and rejects the professional press", and fixed it by stating in writing what a four is. That is the argument for judges with written standards over taste.
- **The cost of a show is a number, per show.** A six-pundit run was measured at 2.14 US dollars of model spend (writer 1.06 across twelve calls, judges 0.99 across eighty-four), recorded per drop in the database, with a per-step spend ceiling that stops a run. "The bill is output tokens, not input." That is a Money of AI story about where the money in AI content actually goes.
- **Publish what passed, withhold what did not.** Six independent standards had been compounded into one all-or-nothing gate and "the last full run had one variant clean and five short, and produced nothing." The fix changed the publication boundary without loosening a single gate.
- **The failures were the operator's, found by reading what the run stored.** Six pundits failing the same harness meant one shared input, not six bad writers: a claim laboratory that returned thirty-five claims holding about ten ideas, a form lookup with no lower bound, a licence that refused names the pack itself displayed. That is the honest version of "AI in production" a media leader will not hear from a vendor.

Objection it answers: "AI-generated editorial cannot be held to a standard." Here is one held to twenty-five of them, every edition, with the ledger open.


## Where it is right now (as of 2026-12-27)

<!-- north-star-state {"week_of":"2026-12-21","week_target":214,"current":0,"current_as_of":"2026-12-27","current_source":"Supabase FullTime listens: listeners with listens on two or more days in the last 7, read-only","urgency":5,"urgency_reason":"under 40% of the week's target two weeks running (0% now)"} --> **North Star number: U5, needs a new plan.** Listeners who come back within the same week: 0, against 214 this week, 214 to go, on the way to 10,000 by 31 May 2027. Stop everything that does not help this number.

- The social board redrawn with the new logo is approved. Krish said yes on 27 December, and `CHANGES.md` in growth-full-time holds his words. Nothing about the look waits on him. (2026-12-27)
- Full Time has its own logo, the side-eye football, in place of the robot ball. Krish chose it from three original drawings on 27 December 2026. The website header, the browser-tab and phone icons, the podcast cover and the sharing card all come from one master drawing, src/assets/full-time-mark.svg. (2026-12-27)
- Full Time's logo pictures no longer carry the hidden notes Canva had put inside them (an author's name, account ids and the name of the template the ball mark was started from). Every pixel is the same, and a test now stops any picture in the site's folders from carrying such notes again. (2026-12-27) (2026-12-27)
- Unreleased shows can no longer be read straight from the database. Krish approved it, and both database changes were applied to the live site and read back on 27 December. The public pages, the podcast feed and the recordings answered exactly as before. The $6 limit on each nightly run is also live. Model spend: $0. (2026-12-27)
- The fix that stops unreleased shows being read straight from the database is written and tested on a disposable database. It is not live. It needs Krish's yes for two database changes, `20261227090000_released_reads_only.sql` and `20261227091500_no_public_file_listing.sql`. The $6 limit on each nightly run has been live since 27 December. The database tests for that limit had been left out of date and are repaired. Model spend: $0. (2026-12-27)
- One nightly run can no longer spend more than $6 on models, and it writes only the AI Pundits whose voice has passed the voice check. A test runs all seven steps against a provider that always charges the most it could, and the total stays under $6. Model spend: $0. (2026-12-26)
- Full Time takes the club-colour split look Krish approved from pictures on 25 December 2026 ("The rest you can upgrade"): the match is a board split into the two clubs' colours with the score in the seal, Ancizar Serif replaces the old serif, play and progress are cream, lime stays on the brand mark only. Built on Today (all its states), the players, Teams, Settings, the archive, recap, receipts, answers, the plain pages, the server error page and the default link preview. The share image stored with each new show is redrawn too: the AI Pundit's paper with white type in the two site fonts, and the card a shared show link previews is the same one. Images already stored are not redrawn. After a separate review the board was set again for tablets and for phones held sideways, Teams now runs across the page from 768 pixels, the keyboard ring shows on the chosen AI Pundit's cover and every separator is a comma, on the answers pages and their Markdown copies too. The server now draws the analytics question, so the page no longer jumps on a first visit, and a small script in the head hides it from someone who has answered. The look does not move the returning-listener number. Model spend: $0. (2026-12-25)
- The live database caught up with the code. With Krish's yes, 16 waiting changes were applied at 22:08 UTC on 26 December and read back; no rows were lost and visitors cannot read the new private tables. The import can store a match again once the match-data plan is paid, signed-in plays can be counted, and the fact cards on the latest show are back. The product documents now say what is live. Model spend: $0. (2026-12-26)
- The count of new listeners who arrive from a link a fan shared is built and switched off. With the switch off nothing is sent or stored, and with it on nothing happens until the listener says yes. All nineteen of the growth repository's test cases give the right number, using invented listeners. The live database was not changed, and no page has a share button that carries the code yet. Model spend: $0. (2026-12-26)
- The consent banner has been live since 26 December (pull request 164), by Krish's ruling, before counsel has checked it. Google Analytics and PostHog load only after a listener says yes. Model spend: $0. (2026-12-26)
- The match-data service, API-Football, refuses our requests because the account behind the key GitHub uses is on its free plan, which cannot read the 2026 season. It last answered at 14:00 UTC on 20 October. `docs/28-match-data-access.md` shows the evidence and prices four options. Nothing was paid, no show was made and no live data changed. Model spend: $0. (2026-12-26)
- A link to one show previews that show, with the match, the score and the AI Pundit, instead of the site. It has been live since 26 December (pull request 162). The tags and picture were checked on the hosted preview, before it went live, with the real show of 19 October. Model spend: $0. (2026-12-26)
- Two synthetic match mornings and withdrawal passed on a disposable database. A returning test account counted once. On 23 December the public Today endpoint still listed 19 October as the latest coverage. Direct reads exposed held material in local tests. Keep publication and new checkout on hold. (2026-12-23)
- A day the match ingest could not read is now a failure, not an empty day: a refused fixtures request answers 502, a refused database write 500, and every run leaves a row in `ingest_runs` with the reason. A daily alarm (`show-alarm.yml`) is red until a show follows the match days being played: 26 have passed without one since 19 October. **Cause:** the free API-Football plan refuses this season (`docs/28-match-data-access.md`). Both the key GitHub uses and the live product's own copy were refused, the live one at 00:15 UTC on 23 December. Until 22 December a refusal was recorded nowhere and answered as an empty day. No show is restored by this. (2026-12-22)
- **No new show since 19 October.** The public API lists four matches with a show (coverage dates 19 September, 20 September, 11 October and 19 October 2026), one AI Pundit of six on each; the newest item in the feed was published on 22 October. Read from fulltime.fm. (2026-12-21)
- **The private evidence intake works again, by hand.** Runs 50655467605 and 50655587177 on 20 December verified five fixtures and 60 measurements, both Drive hashes and the live product readback. It feeds evidence only: it does not fill match rows or publish a show. (2026-12-21)
- **The 0 can now become a 1.** From 23 to 26 December the player skipped saving a signed-in play without showing an error, because the live database lacked a column the new code needs. With Krish's yes the 16 waiting database changes were applied at 22:08 UTC on 26 December, and the player's own check now succeeds. No signed-in play has been confirmed yet. Guests, who need no account, are never counted. (2026-12-26)
- **The December release will be missed.** The bar needs ten match days in a row with a show and thirty testers; no show has published since October, no tester is recorded as invited, and no weekly bar reading exists. The bar stays and the release waits (`docs/22-vision-and-beta.md`). (2026-12-21)
- **Live as a free pilot beta** at fulltime.fm since 2026-09-04: three tabs, one Premier League match, six AI Pundits, no scroll, feedback to one inbox. The site, its answer hub and `llms.txt` all answered on 2026-12-21. **Editorial quality is unproven:** the last paid Gaffer diagnostic (27 October) passed eleven fixed gates and was withheld on factual entailment, insight and restraint; the revised instructions have not been run on a model (`docs/26-alpha-readiness-handoff.md`).
- **Built but not live** (flags false): checkout, prediction registration, forecast training, public forecast scores, evaluation runs, release snapshot writes. Per-run spend and its ceiling are live in code (`docs/06-ops.md`); gaps are in `docs/product-state.json`, `currentGaps`.

## What changed recently

- 2026-12-27 src/assets, public, scripts/generate-brand-images.mjs, src/lib/brand-assets.test.ts and docs/01-brand.md. The podcast cover now carries the name under the logo and has no transparency. The question of whether to keep or redraw the old ball is settled.
- 2026-12-27 public/podcast-cover.png, three pictures in src/assets, src/lib/brand-assets.test.ts and docs/01-brand.md. The ball mark was started from a Canva template, so it may not be exclusive to Full Time; whether to keep it or have it redrawn is Krish's to decide. (2026-12-27)
- 2026-12-25 src/lib/match-split.ts and its test, src/components/MatchSplit.tsx, src/components/MatchLine.tsx, src/components/TransportGlyphs.tsx, src/styles.css, the Today, player, Teams, Settings, archive, recap, receipts, answers and plain-page components, src/lib/error-page.ts, public/og-card.png, public/licenses/, src/lib/pundit/share-card.server.ts and its test, src/lib/pundit/share-card-fonts.ts, scripts/build-card-fonts.py, src/components/ConsentBanner.tsx, tests/listener.local.mjs, tests/built-listener.local.mjs, docs/01-brand.md, docs/02-developer.md, docs/11-legal.md, docs/12-roadmap.md, docs/QUALITY_MANUAL.md.
- 2026-12-26 `docs/22-vision-and-beta.md` and `docs/09-growth.md` say that PostHog sees only listeners who said yes to the consent banner, so testers who say no are missing from three rows of the release bar.
- 2026-12-26 `docs/29-share-count.md` says what the count would store and what must happen before it is turned on.
- 2026-12-26 `docs/11-legal.md` records the ruling and lists seven open questions for counsel. Analytics will count fewer people from this date, because those who say no or do not answer are not counted.
- 2026-12-26 `docs/12-roadmap.md` gains a four-step build list: the match data, the preview card, the share count and the consent banner.
- 2026-12-26 The share cards carry their own typeface, because a machine with no fonts prints every letter as an empty box. The one stored card checked, from 19 October, is fine.
- 2026-12-24 Since 22 December the pack had treated possession as a whole number and withheld both figures, which stopped the scheduled intake. A split that does not add up to 100 is still withheld. A test on every pull request now covers both.
- 2026-12-24 The replay on real scripts was always skipped on a pull request and nothing ran the handbook check or the intake tests on a change to the evidence code. The new replay also found that a goal minute written as one ordinal word is not checked by the numeric gate; that is recorded, not fixed. The loudness, peak, pause and range limits had no test at their edges, so each could be loosened unseen; they do now.
- 2026-12-22 Full sweep for silent failures, because two months without a show left every check green. The same change keeps a match's stored events when new ones are refused, reads the subscription from the invoice field Stripe now uses, passes the judge calibration concurrency input through, and keeps one answer brief open instead of a new one each week. Model spend: $0.
- 2026-12-21 Documentation sweep: the README, handbook and handoffs now say that no show has published since the one for 19 October, that December will be missed, and what unblocks both. The likely link between the API-Football plan and the missing shows is written down for the first time. Model spend: $0.
- 2026-12-20 Season-restricted scores are checked against the official league calendar and live match details, a public fixture proof is required after an explicit season plan denial, and Today can resume an unfinished edition locally (PRs #148, #149, #150). Run 50631463212 had shown API-Football season access was the failure. Model spend: $0.
- 2026-12-19 The evidence intake keeps API-Football's refusal reason in its receipt, and the prod audit is green again on vite 8.2.6 and patched semver.
- 2026-12-15 Markdown copies of the answer hub and AI crawler visit counts, so answer engines can read and cite the hub and the fleet can see which of them do (PR #142).
- 2026-12-05 **The Gaffer text loop was built, then run on the deployed site** (`47a4e06` PR #129, `34bac97` PR #130, `ef2b162` PR #131; `docs/27-voice-tools.md`). The first cloud session had no model key, so the 40-question run was estimated ($0.2242) and not run, actual spend $0.00. The next ran it through the deployed route: 28 of 40 passed, 6 failed the numeric licence and 7 the entity licence, none claimed to be human, spend $0.052326.
- 2026-12-04 **The morning push now says the voice is synthetic, and clips can be cut locally for $0** (`5f242f3`, PR #127; `docs/27-voice-tools.md`). The push body and the service worker fallback carry the disclosure; a local ffmpeg tool cuts stored narration at natural pauses and burns the disclosure into every clip. The per-take audio critic was not built because `audio_reviews` held 0 human-labelled takes (read-only, 2026-12-04). Model spend: $0; TTS spend: $0.
Earlier bullets are archived verbatim in `docs/history/LOG.md`, newest first.

## What is next and what is waiting on Krish

- Next (2026-12-27): Get a show out again. Krish answers four questions about the Reporter's voice, which are on his actions list, because no voice passes the live voice check today. A session saves his answers, then he renews the API-Football plan. The proof is a coverage date after 19 October on `/api/public/drops/today`.
- Waiting on Krish, separate from the next show: choose a lawyer to check the consent banner's wording and answer the open questions in `docs/11-legal.md`. The banner is already live. Clears when the answers are recorded there.
- Hold launch and new checkout. The [engineering closeout](docs/19-release-state.md#match-mornings-engineering-closeout) records a simulated return and a direct database access gap. Follow the [release checklist](docs/launch-checklist.md) before resuming publication.
- Open: one signed-in test play, to prove the count works. Clears when that play appears in `listens`.
- Waiting on Krish, not yet filed: a new target date for the release, and whether guests count towards the North Star number. Each clears with one dated ruling in `docs/12-roadmap.md`.
- Waiting on the schedule: the scheduled intake of 22 December failed on the possession figure, since fixed (PR #157). Clears when a scheduled receipt says `complete`; if it fails, a Full Time session fixes the step the receipt names.
- Waiting on Krish, asked 2026-11-01, no answer recorded as of 2026-12-21, not yet filed: release the growth-full-time engine in Control Center. There is nothing new to promote until a show publishes, so this waits for the next show. The Codex lane stays shut until then.
- Waiting on Krish, asked 2026-10-29, no answer recorded as of 2026-12-21, not yet filed: the RSS owner address, whether a one-pundit diagnostic may publish, the licence basis for standings, and whether the OpenAI judges outlast 2026-10-01 (`docs/history/LOG.md`, 2026-10-29).
- North Star check (2026-12-27): holds.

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

- An `ingest_runs` table with no row for a date before 22 December 2026: until then a refused day left no row. A missing row is not a day without a match.
- The environment blocks in `README.md` ("Safe defaults") and `docs/18-world-class-pundit-system.md` ("Safety switches") are the `.env.example` local defaults, not the production posture. The production baseline is `docs/06-ops.md`, "Default posture".
- `docs/14-build-plan.md` and `docs/15-access-and-waitlist-plan.md`: Historical since 2026-08-11 by their own headers; indexed in `docs/history/LOG.md` on 2026-09-07.
- `docs/16-ask-your-pundit.md`: a proposal, not a shipped feature.
- `.lovable/plan.md`: a tool artifact from the prototype period, not documentation.
- `docs/06-ops.md`, "What a run costs" table: the $2.14 total is measured; the judge model it names is not (the caveat sits under the table).
