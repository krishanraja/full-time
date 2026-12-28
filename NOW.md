---
repo: krishanraja/full-time
product: Full Time
as_of: 2026-12-28
head: 9906031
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


## Where it is right now (as of 2026-12-28)

<!-- north-star-state {"week_of":"2026-12-28","week_target":268,"current":0,"current_as_of":"2026-12-28","current_source":"Supabase FullTime listens: listeners with listens on two or more days in the last 7, read-only","urgency":5,"urgency_reason":"under 40% of the week's target two weeks running (0% now)"} --> **North Star number: U5, needs a new plan.** Listeners who come back within the same week: 0, against 268 this week, 268 to go, on the way to 10,000 by 31 May 2027. This number needs a new plan. The next step that moves it goes first, every time, and other building carries on.

- The fourth Newcastle 1-2 Manchester City run of 28 December cost $0.76 in models and was withheld on insight, the only check its second draft failed. Three of that match's scripts leaned on the same thought, level shots but better chances, which the check names as a truism. The hand-written sample that held Krish scored 4 on that check, so the check stays as it is. Matches of 19 and 20 December are loaded; one match each day was left out for incomplete events. (2026-12-28)
- The third Newcastle 1-2 Manchester City run of 28 December cost $0.46 in models and was withheld before recording. A free wording check used up its first draft, and its second failed one judge of fourteen, on insight. The first draft refused by a free check no longer uses up a round. No check is looser. (2026-12-28)
- With Krish's yes, `20261228150000_release_story_length.sql` was applied to the live database on 28 December and read back: it matches the file. A Reporter show can now be released from 60 seconds and 165 words a minute. (2026-12-28)
- The second Newcastle 1-2 Manchester City run of 28 December stopped at $0.51 with no script, because the writer gave one part an unknown reading speed twice. Reading labels now fall back to a neutral value; the words and every check on them stay strict. (2026-12-28)
- The live database's release step still requires a Reporter show of at least 120 seconds at 175 words a minute, so it would refuse every new story show. `20261228150000_release_story_length.sql` changes those limits to 60 and 165 for the Reporter only. It is tested on a throwaway database and not applied to the live one. (2026-12-28)
- The Reporter's lowest accepted pace is now 165 words a minute, down from 175, after Krish asked on 28 December for everything to go live. All other checks are unchanged. The Newcastle 1-2 Manchester City show is being made again under it. (2026-12-28)
- The 26 December show stopped at $0.19 because the writer's one answer could not be used, and the receipt did not say why. The writer is now asked once more, inside the same spending limit, and a second failure names the unreadable part. No show from 26 or 27 December has a recording yet. (2026-12-28)
- The first story show, for 27 December, passed every script check and cost $0.81 in models. Its recording was withheld at 168 words a minute; the Reporter's limit is 175 and the accepted sample ran at 208. Rereading the same words with livelier directions gave 171, so the words slow it, not the directions. The writer now sees the accepted script as its example. (2026-12-28)
- You're on, a football phone-in, is built as the app's fourth tab (Krish, 28 December: "get this feature live in a separate tab on the fulltime app"). A fan records fifteen seconds, names three mates and sends a video; when a mate answers, the host says what the league table shows. Recordings, names and typed words stay on the fan's device, the host follows fixed rules and costs nothing to run, and no database change came with it. It was tested in a real browser on four screen sizes and never on a real phone. A call does not count towards listeners who come back. (2026-12-28)
- The private storage folder `ft-review` exists, approved by Krish on 28 December. Signed-out and signed-in roles were refused reads and writes, and the site now uses it by default. (2026-12-28)
- Match data is back. On 28 December the live site read three 27 December matches from the renewed API-Football plan. The second source, football-data.org, answered but none of its rows was accepted. The import now takes the competition from the list when a row omits it, and names any field it cannot read. (2026-12-28)
- Match data is back. On 28 December the live site read three 27 December matches from the renewed API-Football plan. The second source, football-data.org, confirmed none of the scores and the receipt did not say why. The import now records the reason, and asks for a day either side of the match day. (2026-12-28)
- The code is written and tested with made-up replies, and is not deployed. The match-data service (API-Football) still refuses this season, because its account is on the free plan. When that account is paid, the nightly import will ask again after a timeout, a dropped connection or a server error, and will fetch the match days missed since 20 October by itself, oldest first and at most five a night. It says how many days it expected, read, was refused and found empty. Fetching an old day never makes, publishes or announces a show and never calls a model or a voice service; a test holds this. The season now follows the date, so 1 July 2027 needs no edit. (2026-12-28)
- The Reporter's writing brief now asks for one match told as one story, one to three minutes long with quality deciding the length (Krish, 28 December), read on the voice model of the sample that held him. That sample was written by hand; no show written by the nightly writer this way has been heard yet. (2026-12-28)
- The Reporter's voice passed the live voice check on 28 December, after Krish answered the four questions. He also said the show itself is hard to enjoy and to follow, and does not take the listener on a journey. The decision log in `docs/12-roadmap.md` holds his words. Model spend: $0. (2026-12-28)
- NOW.md held two lines about how many approved presenter voices a public night needs. The older one said that six were needed and that two database changes were not applied. Both changes have been live since 27 December, so that line is gone, and the newer line now says what the rule used to be. The older line stays in docs/history/LOG.md. No code changed. Model spend: $0. (2026-12-28)
- A public night can now start with one approved AI Pundit voice, where it used to need six. Krish decided on 27 December that a public night may go out with one to five shows. He approved two database changes and they were applied to the live database on 27 December 2026: `20261227120000_public_draft_one_to_six_shows.sql`, which lets a public night be saved with one to six shows, and `20261227121500_release_one_to_six_shows.sql`, which lets such a night be released or retired. The four functions were read back and match the files. The limit in `src/lib/pundit/preflight.ts` went from six approved voices to one. With no approved voice, a night still stops before it spends anything, and none passes the live voice check today, so nothing goes out until one does. The database no longer notices that a stored show was deleted after its night was saved, unless that show is being released. Model spend: $0. (2026-12-27)
- Full Time has its own logo, the side-eye football, in place of the robot ball. Krish chose it from three original drawings on 27 December 2026. The website header, the browser-tab and phone icons, the podcast cover and the sharing card all come from one master drawing, src/assets/full-time-mark.svg. The pictures no longer carry the hidden notes Canva had put inside them, a test stops that happening again, and the social board redrawn with the new logo is approved. (2026-12-27)
- Unreleased shows can no longer be read straight from the database. Krish approved it, and both database changes were applied to the live site and read back on 27 December. The public pages, the podcast feed and the recordings answered exactly as before. One nightly run also cannot spend more than $6 on models, and it writes only the AI Pundits whose voice has passed the voice check. Model spend: $0. (2026-12-27)
- Full Time takes the club-colour split look Krish approved on 25 December 2026: the match is a board split into the two clubs' colours with the score in the seal, Ancizar Serif replaces the old serif, lime stays on the brand mark only. It covers Today, the players, Teams, Settings, the archive, recap, receipts, answers, the plain pages, the server error page and the link preview image. The look does not move the returning-listener number. Model spend: $0. (2026-12-25)
- The live database caught up with the code. With Krish's yes, 16 waiting changes were applied at 22:08 UTC on 26 December and read back; no rows were lost. The consent banner is live since 26 December (pull request 164), by Krish's ruling, before counsel has checked it: Google Analytics and PostHog load only after a listener says yes. A link to one show previews that show, with the match, the score and the AI Pundit (pull request 162). Model spend: $0. (2026-12-26)
- The match-data service, API-Football, refuses our requests because the account behind the key GitHub uses is on its free plan, which cannot read the 2026 season. It last answered at 14:00 UTC on 20 October. A day the ingest cannot read is now a failure, not an empty day, and a daily alarm (`show-alarm.yml`) is red until a show follows the match days being played. `docs/28-match-data-access.md` shows the evidence and prices four options. Nothing was paid and no show was made. (2026-12-26)
- **No new show since 19 October, and the December release will be missed.** The public API lists four matches with a show, one AI Pundit of six on each; the newest feed item was published on 22 October. The bar needs ten match days in a row with a show and thirty testers; no tester is recorded as invited (`docs/22-vision-and-beta.md`). No signed-in play has been confirmed yet; guests are never counted. Read from fulltime.fm. (2026-12-21)
- **Live as a free pilot beta** at fulltime.fm since 2026-09-04: three tabs, one Premier League match, six AI Pundits, no scroll, feedback to one inbox. **Editorial quality is unproven:** the last paid Gaffer diagnostic (27 October) was withheld on factual entailment, insight and restraint (`docs/26-alpha-readiness-handoff.md`). **Built but not live** (flags false): checkout, prediction registration, forecast training, public forecast scores, evaluation runs, release snapshot writes; gaps are in `docs/product-state.json`, `currentGaps`.

## What changed recently

- 2026-12-27 The podcast cover now carries the name under the logo and has no transparency. The ball mark was started from a Canva template, so it may not be exclusive to Full Time; the question of keeping or redrawing the old ball is settled by the new logo (src/assets, public, docs/01-brand.md).
- 2026-12-26 `docs/22-vision-and-beta.md` and `docs/09-growth.md` say that PostHog sees only listeners who said yes to the consent banner, so testers who say no are missing from three rows of the release bar.
- 2026-12-26 `docs/29-share-count.md` says what the count would store and what must happen before it is turned on.
- 2026-12-26 `docs/11-legal.md` records the ruling and lists seven open questions for counsel. Analytics will count fewer people from this date, because those who say no or do not answer are not counted.
- 2026-12-26 `docs/12-roadmap.md` gains a four-step build list: the match data, the preview card, the share count and the consent banner.
- 2026-12-26 The share cards carry their own typeface, because a machine with no fonts prints every letter as an empty box. The one stored card checked, from 19 October, is fine.
Earlier bullets are archived verbatim in `docs/history/LOG.md`, newest first.

## What is next and what is waiting on Krish

- Next (2026-12-28): With Krish's yes, make the 19 December show on Brentford 1-4 Newcastle, where Brentford led, lost their goalkeeper to a red card after 31 minutes and still had the higher expected goals.
- Waiting on Krish, separate from the next show: choose a lawyer to check the consent banner's wording and answer the open questions in `docs/11-legal.md`. The banner is already live. Clears when the answers are recorded there.
- Hold launch and new checkout. The [engineering closeout](docs/19-release-state.md#match-mornings-engineering-closeout) records a simulated return and a direct database access gap. Follow the [release checklist](docs/launch-checklist.md) before resuming publication.
- Open: one signed-in test play, to prove the count works. Clears when that play appears in `listens`.
- Waiting on Krish, not yet filed: a new target date for the release, and whether guests count towards the North Star number. Each clears with one dated ruling in `docs/12-roadmap.md`.
- Waiting on the schedule: the scheduled intake of 22 December failed on the possession figure, since fixed (PR #157). Clears when a scheduled receipt says `complete`; if it fails, a Full Time session fixes the step the receipt names.
- Waiting on Krish, asked 2026-11-01, no answer recorded as of 2026-12-21, not yet filed: release the growth-full-time engine in Control Center. There is nothing new to promote until a show publishes, so this waits for the next show. The Codex lane stays shut until then.
- Waiting on Krish, asked 2026-10-29, no answer recorded as of 2026-12-21, not yet filed: the RSS owner address, whether a one-pundit diagnostic may publish, the licence basis for standings, and whether the OpenAI judges outlast 2026-10-01 (`docs/history/LOG.md`, 2026-10-29).
- North Star check (2026-12-28): holds.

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
