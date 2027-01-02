---
repo: krishanraja/full-time
product: Full Time
as_of: 2027-01-02
head: b91b129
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


## Where it is right now (as of 2027-01-02)

<!-- north-star-state {"week_of":"2026-12-28","week_target":268,"current":0,"current_as_of":"2026-12-28","current_source":"Supabase FullTime listens: listeners with listens on two or more days in the last 7, read-only","urgency":5,"urgency_reason":"under 40% of the week's target two weeks running (0% now)"} --> **North Star number: U5, needs a new plan.** Listeners who come back within the same week: 0, against 268 this week, 268 to go, on the way to 10,000 by 31 May 2027. This number needs a new plan. The next step that moves it goes first, every time, and other building carries on.

- Retry a missing listen column on the next UTC day, reject port zero and distinguish excluded accounts in the operator count. 225 focused tests passed. On the North Star: No change to the target. Live impact is unknown. (2027-01-02)
- The Reporter's show for Brentford 1-4 Newcastle, 19 December, passed every script, audio and edition check and waits for Krish to listen. It lasts 113 seconds, is private in the `ft-review` storage bucket and is not published. AI fees for this match are $1.63. A recording was twice refused on names heard wrongly ("Ouattara" as "Wataru"), so the saved script leaves that name out, and a refused recording now keeps the missed names. A pronunciation entry for Ouattara needs Krish to approve it by ear. (2026-12-30)
- Getting that show through exposed faults, now fixed: a review that passed but could not be saved left an empty sealed evidence copy (version 2 for 19 December) that stays in the database; the route now names its evidence and reuses a passing review. A manual run can take a lower spending limit. One review also passed lines that were wrong, so a review can miss a real mistake. (2026-12-30)
- New shows are refused for more ways of saying the false kind of line that reached listeners, such as "zero points from two games", because stored results can have gaps. The show for 19 September (Tottenham 2-3 Aston Villa) left the public list and was not published again, because it says something false. Two published shows (19 and 11 October) have the same kind of error. Nothing in the live database was changed. (2026-12-30)
- The nightly refill of missed match days no longer reads a day whose show is published. The 19 September withdrawal happened because the supplier's new copy lacked a yellow card for a manager and the import treated the shorter list as incomplete. Missed days since 20 October are refilled oldest first, at most five a night, and fetching an old day never makes or publishes a show. (2026-12-30)
- The documents, public words and screens tell the same story, and Today has a Share button that sends a link to the exact show. Four rulings by Krish on 30 December are in the decision log: the Share button; organic posts may recruit pilot testers on the 27 October terms; public release has no date until the bar is met; and the returning number counts signed-in listeners only. Full Time has the side-eye football logo and club-colour look Krish approved, and the consent banner is live before counsel has checked it. None of this moves the returning-listener number. (2026-12-30)
- The Newcastle 1-2 Manchester City show of 28 December has not been published. Four runs cost $0.46 to $0.76 each in models and were withheld: a writer answer that could not be read, an unknown reading speed, and insight, the one check its second draft failed. The check stays as it is. The Reporter now has a brief for one to three minutes, a lowest pace of 165 words a minute, and a live database that accepts a show from 60 seconds (applied with Krish's yes on 28 December). Krish said the Reporter's show is hard to enjoy and follow. (2026-12-28)
- A public night can start with one approved AI Pundit voice instead of six (Krish, 27 December), and the Reporter's voice passed the live voice check, but a person releases each edition after listening. One nightly run cannot spend more than $6. Unreleased shows cannot be read straight from the database. Match data is back from the renewed API-Football plan; the second source, football-data.org, gave no accepted rows on 28 December. You're on, a football phone-in, is the fourth tab, tested in a browser and never on a real phone, and a call does not count towards returning listeners. (2026-12-28)
- **No new show has reached listeners since 19 October, and the December release will be missed.** The public API lists three matches with a show; the newest feed item was published on 22 October. The bar needs ten match days in a row with a show and thirty testers; no tester is recorded as invited (`docs/22-vision-and-beta.md`). No signed-in play has been confirmed. A daily alarm (`show-alarm.yml`) is red until a show follows (no commit since 2026-12-30 has published a show, checked 2027-01-02). **Live as a free pilot beta** at fulltime.fm since 2026-09-04; **editorial quality is unproven** (`docs/26-alpha-readiness-handoff.md`). **Built but not live** (flags false): checkout, prediction registration, forecast training, public forecast scores, evaluation runs, release snapshot writes; gaps are in `docs/product-state.json`, `currentGaps`.

## What changed recently

- 2026-12-30 Corrections to earlier notes. A person releases each edition after listening; `publish_daily_drop()` does not do it alone. The Reporter's voice passes the live voice check. Direct database access was closed on 27 December. The scheduled evidence intake of 29 December was green. The public list holds three matches, not four: the show for 19 September, Tottenham 2-3 Aston Villa, left it between 29 December 11:15 and 30 December 00:47 UTC. The nightly refill withdraws a show when a stored match fact changes, so that is the likely cause; nobody has confirmed it in the database, and the other three shows could go the same way.
- 2026-12-27 The podcast cover now carries the name under the logo and has no transparency (src/assets, public, docs/01-brand.md).
- 2026-12-26 `docs/22-vision-and-beta.md` and `docs/09-growth.md` say that PostHog sees only listeners who said yes to the consent banner, so testers who say no are missing from three rows of the release bar.
- 2026-12-26 `docs/29-share-count.md` says what the count would store and what must happen before it is turned on.
- 2026-12-26 `docs/11-legal.md` records the ruling and lists seven open questions for counsel. Analytics will count fewer people from this date, because those who say no or do not answer are not counted.
- 2026-12-26 `docs/12-roadmap.md` gains a four-step build list: the match data, the preview card, the share count and the consent banner.
- 2026-12-26 The share cards carry their own typeface, because a machine with no fonts prints every letter as an empty box. The one stored card checked, from 19 October, is fine.
Earlier bullets are archived verbatim in `docs/history/LOG.md`, newest first.

## What is next and what is waiting on Krish

- Next (2027-01-02): Check the next eligible signed-in play. Keep publication and checkout holds in place.
- Waiting on Krish, separate from the next show: choose a lawyer to check the consent banner's wording and answer the open questions in `docs/11-legal.md`. The banner is already live. Clears when the answers are recorded there.
- Hold launch and new checkout. The [engineering closeout](docs/19-release-state.md#match-mornings-engineering-closeout) records a simulated return and a direct database access gap. Follow the [release checklist](docs/launch-checklist.md) before resuming publication.
- Open: one signed-in test play, to prove the count works. Clears when that play appears in `listens`.
- Waiting on Krish, not yet filed: a new target date for the release, and whether guests count towards the North Star number. Each clears with one dated ruling in `docs/12-roadmap.md`.
- Waiting on the schedule: the scheduled intake of 22 December failed on the possession figure, since fixed (PR #157). Clears when a scheduled receipt says `complete`; if it fails, a Full Time session fixes the step the receipt names.
- Waiting on Krish, asked 2026-11-01, no answer recorded as of 2026-12-21, not yet filed: release the growth-full-time engine in Control Center. There is nothing new to promote until a show publishes, so this waits for the next show. The Codex lane stays shut until then.
- Waiting on Krish, asked 2026-10-29, no answer recorded as of 2026-12-21, not yet filed: the RSS owner address, whether a one-pundit diagnostic may publish, the licence basis for standings, and whether the OpenAI judges outlast 2026-10-01 (`docs/history/LOG.md`, 2026-10-29).
- North Star check (2027-01-02): holds.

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
