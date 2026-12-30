---
repo: krishanraja/full-time
product: Full Time
as_of: 2026-12-30
head: 99cd607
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


## Where it is right now (as of 2026-12-30)

<!-- north-star-state {"week_of":"2026-12-28","week_target":268,"current":0,"current_as_of":"2026-12-28","current_source":"Supabase FullTime listens: listeners with listens on two or more days in the last 7, read-only","urgency":5,"urgency_reason":"under 40% of the week's target two weeks running (0% now)"} --> **North Star number: U5, needs a new plan.** Listeners who come back within the same week: 0, against 268 this week, 268 to go, on the way to 10,000 by 31 May 2027. This number needs a new plan. The next step that moves it goes first, every time, and other building carries on.

- The Reporter's show for Brentford 1-4 Newcastle, 19 December, passed every script, audio and edition check and waits for Krish to listen. It lasts 113 seconds and is private in the `ft-review` storage bucket. The last review cost $0.26, so AI fees for this match are $1.63. It is not published. (2026-12-30)
- The saved Brentford 1-4 Newcastle script now says "an afternoon Brentford had led early", because their goal came in the fourth minute and "began with Brentford in front" was not exact. It passes the free checks. Nothing was spent. (2026-12-30)
- The second recording of the Brentford 1-4 Newcastle script was refused for the same reason, and the record now names it: "Ouattara" was heard as "Wataru". The two recordings are nearly identical, so repeating the same words would fail again. The saved script now leaves that one name out and passes the free checks. The changed words need a new paid review, about $0.25. AI fees for this match stay at $1.37. For later shows, a pronunciation entry for Ouattara needs Krish to approve it by ear. (2026-12-30)
- Krish approved one more recording of the Brentford 1-4 Newcastle script, with voice credits and no AI fees. A script that passed its review can now be recorded again on that same review. Each further recording has its own number and can run once. (2026-12-30)
- No Brentford 1-4 Newcastle show. The corrected script passed every check, and its recording was withheld because 28 of 29 names were recognised. Every other audio check passed. AI fees for this match are $1.37. Of 17 measured recordings since 31 August, 6 failed the names check, each by one name, and the record never said which. A refused recording now keeps the missed names and what was heard. The pass mark is unchanged. The earlier explanation, that two initials caused the first refusal, was an inference and is not proven. (2026-12-30)
- The corrected Brentford 1-4 Newcastle script passed all 14 paid checks for $0.25, then could not be saved, so it was not recorded. The database returns stored evidence with its fields in another order, and the route took that for new evidence and sealed a copy without claims. The route now names the evidence a script was written from, and uses a passing review once more when only the saving failed. The empty copy (evidence version 2 for 19 December) stays in the database; sealed evidence cannot be changed. (2026-12-30)
- No Brentford 1-4 Newcastle show yet, and $1.12 of the $1.30 Krish approved is spent: $0.85 on the first run, $0.27 on a second review. The review refused four lines that treated the red card as the cause of the result, and one that was wrong: Harvey Barnes had no part in Newcastle's fourth goal. Those lines are corrected in `scripts/editorial-recovery/newcastle-2026-12-19-zen.json` and pass the free checks. The first review had passed the same lines, so one review can miss a real mistake. The $0.45 in the file is a proposed limit, not an approval. (2026-12-30)
- The route that records a saved script again asked for all six voices to be approved, and only The Reporter's is, so its first try stopped before spending anything. It now asks what a nightly run asks: can this start with the voice it needs. (2026-12-30)
- The Brentford 1-4 Newcastle run cost $0.85 of the $1.30 Krish approved. Its script passed every editorial check on the second draft; the recording was refused because 26 of 28 names were recognised. The script used the match feed's short names, "H. Valdimarsson" and "M. Damsgaard", and leaving out those two initials gives exactly 26 of 28. New scripts now say the surname alone, unless two players share it. The route that reviews a saved script and records it again now ends in Krish's listening queue, with its own spending limit. No check is looser. (2026-12-30)
- A manual show run can now be given a lower spending limit, so an amount Krish approves is the amount the run stops at. Before this, every run could spend up to $6 on models whatever had been agreed. On 30 December Krish approved one run for Brentford 1-4 Newcastle, 19 December, at most $1.30, and it is the first to use the limit. A show that passes waits for Krish to listen; it cannot publish itself. (2026-12-30)
- New shows are now refused for more ways of saying the false kind of line that reached listeners in three 2026 shows, such as "zero points from two games" or "without a win in three". Stored results can have gaps, so they cannot prove a run of form. The rule of 22 December already refused the exact sentences those shows used; it missed some rewordings, and those are now closed and tested. True season totals, such as "seven points from six Premier League matches", still pass. Krish said on 30 December to keep building, so there is no pause while The Panel, an idea where three friends each get a pundit role and one checked fact, is tried by hand. (2026-12-30)
- The show for 19 September 2026 (Tottenham 2-3 Aston Villa) was checked against the stored match facts and was not published again, because it says something false. It says both clubs had zero points from their previous two matches. Tottenham had drawn both, and Aston Villa had drawn one and lost one. The rounds of 5 and 12 September were missing from the database when the show was written and were filled in on 29 December. Two published shows have the same kind of error. The 19 October show says Tottenham had one point from their previous three matches; they had two. The 11 October show says Crystal Palace and Nottingham Forest had each collected one point from the previous three results "available in the record"; each had four. Since 27 December the evidence calls such results a dated sample, not the previous matches. Nothing in the live database was changed. (2026-12-30)
- The nightly refill of missed match days no longer reads a day whose show is published, so it cannot take that show down. One look at the live database, with Krish's yes, confirmed why the show for 19 September vanished: on 30 December at 00:15 UTC the supplier's new copy of Tottenham 2-3 Aston Villa lacked a yellow card for Villa's manager, and the import treated the shorter list as incomplete. The score and scorers are the same in both copies. That show is still withdrawn. (2026-12-30)
- The documents, public words, page titles and screens now tell the same story, and Today has a Share button that sends a link to the exact show. Four rulings by Krish on 30 December are in the decision log: the Share button; organic posts may recruit pilot testers on the 27 October terms; public release has no date until the bar is met; and the returning number counts signed-in listeners only. (2026-12-30)
- The Newcastle 1-2 Manchester City show of 28 December has not been published. Four runs cost $0.46 to $0.76 each in models and were withheld: one stopped for a writer answer that could not be read, one for an unknown reading speed, and the latest on insight, the one check its second draft failed, because three scripts leaned on the same thought. The hand-written sample that held Krish scored 4 on that check, so the check stays as it is. Matches of 19 and 20 December are loaded. (2026-12-28)
- The Reporter, the AI Pundit that tells one match as one story, now has a brief for one to three minutes, quality deciding the length (Krish, 28 December), on the voice model of the sample that held him. Its voice passed the live voice check; Krish said the show itself is hard to enjoy and follow. Its lowest accepted pace is 165 words a minute, and with Krish's yes `20261228150000_release_story_length.sql` was applied to the live database and read back, so a show from 60 seconds can be released. The writer is asked once more after an unusable answer. No show written this way by the nightly writer has been heard. (2026-12-28)
- You're on, a football phone-in, is built as the app's fourth tab (Krish, 28 December). A fan records fifteen seconds, names three mates and sends a video; the host says what the league table shows. Recordings and names stay on the fan's device, it costs nothing to run, and it was tested in a real browser on four screen sizes and never on a real phone. A call does not count towards listeners who come back. (2026-12-28)
- A public night can start with one approved AI Pundit voice instead of six (Krish, 27 December; two database changes applied and read back), and none passes the live voice check today, so nothing goes out until one does. One nightly run cannot spend more than $6. Unreleased shows can no longer be read straight from the database. The private folder `ft-review` exists, approved by Krish on 28 December, and new shows go there. (2026-12-28)
- Match data is back. On 28 December the live site read three 27 December matches from the renewed API-Football plan. The second source, football-data.org, answered but none of its rows was accepted; the import now takes the competition from the list when a row omits it and says why a check gave no answer. Missed match days since 20 October are refilled oldest first, at most five a night, and a test holds that fetching an old day never makes or publishes a show. (2026-12-28)
- Full Time has the side-eye football logo and the club-colour split look Krish approved (27 and 25 December). The consent banner is live (pull request 164), by Krish's ruling, before counsel has checked it: Google Analytics and PostHog load only after a listener says yes. A link to one show previews that show. The live database caught up with the code on 26 December. None of this moves the returning-listener number. (2026-12-27)
- **No new show has reached listeners since 19 October, and the December release will be missed.** The public API lists four matches with a show; the newest feed item was published on 22 October. The bar needs ten match days in a row with a show and thirty testers; no tester is recorded as invited (`docs/22-vision-and-beta.md`). No signed-in play has been confirmed; guests are never counted. A daily alarm (`show-alarm.yml`) is red until a show follows. Read from fulltime.fm. (2026-12-28)
- **Live as a free pilot beta** at fulltime.fm since 2026-09-04: four tabs, one Premier League match, six AI Pundits. **Editorial quality is unproven** (`docs/26-alpha-readiness-handoff.md`). **Built but not live** (flags false): checkout, prediction registration, forecast training, public forecast scores, evaluation runs, release snapshot writes; gaps are in `docs/product-state.json`, `currentGaps`.

## What changed recently

- 2026-12-30 Corrections to earlier notes. A person releases each edition after listening; `publish_daily_drop()` does not do it alone. The Reporter's voice passes the live voice check. Direct database access was closed on 27 December. The scheduled evidence intake of 29 December was green. The public list holds three matches, not four: the show for 19 September, Tottenham 2-3 Aston Villa, left it between 29 December 11:15 and 30 December 00:47 UTC. The nightly refill withdraws a show when a stored match fact changes, so that is the likely cause; nobody has confirmed it in the database, and the other three shows could go the same way.
- 2026-12-27 The podcast cover now carries the name under the logo and has no transparency. The ball mark was started from a Canva template, so it may not be exclusive to Full Time; the question of keeping or redrawing the old ball is settled by the new logo (src/assets, public, docs/01-brand.md).
- 2026-12-26 `docs/22-vision-and-beta.md` and `docs/09-growth.md` say that PostHog sees only listeners who said yes to the consent banner, so testers who say no are missing from three rows of the release bar.
- 2026-12-26 `docs/29-share-count.md` says what the count would store and what must happen before it is turned on.
- 2026-12-26 `docs/11-legal.md` records the ruling and lists seven open questions for counsel. Analytics will count fewer people from this date, because those who say no or do not answer are not counted.
- 2026-12-26 `docs/12-roadmap.md` gains a four-step build list: the match data, the preview card, the share count and the consent banner.
- 2026-12-26 The share cards carry their own typeface, because a machine with no fonts prints every letter as an empty box. The one stored card checked, from 19 October, is fine.
Earlier bullets are archived verbatim in `docs/history/LOG.md`, newest first.

## What is next and what is waiting on Krish

- Next (2026-12-30): Krish listens to the whole recording and says publish or not.
- Waiting on Krish, separate from the next show: choose a lawyer to check the consent banner's wording and answer the open questions in `docs/11-legal.md`. The banner is already live. Clears when the answers are recorded there.
- Hold launch and new checkout. The [engineering closeout](docs/19-release-state.md#match-mornings-engineering-closeout) records a simulated return and a direct database access gap. Follow the [release checklist](docs/launch-checklist.md) before resuming publication.
- Open: one signed-in test play, to prove the count works. Clears when that play appears in `listens`.
- Waiting on Krish, not yet filed: a new target date for the release, and whether guests count towards the North Star number. Each clears with one dated ruling in `docs/12-roadmap.md`.
- Waiting on the schedule: the scheduled intake of 22 December failed on the possession figure, since fixed (PR #157). Clears when a scheduled receipt says `complete`; if it fails, a Full Time session fixes the step the receipt names.
- Waiting on Krish, asked 2026-11-01, no answer recorded as of 2026-12-21, not yet filed: release the growth-full-time engine in Control Center. There is nothing new to promote until a show publishes, so this waits for the next show. The Codex lane stays shut until then.
- Waiting on Krish, asked 2026-10-29, no answer recorded as of 2026-12-21, not yet filed: the RSS owner address, whether a one-pundit diagnostic may publish, the licence basis for standings, and whether the OpenAI judges outlast 2026-10-01 (`docs/history/LOG.md`, 2026-10-29).
- North Star check (2026-12-30): holds.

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
