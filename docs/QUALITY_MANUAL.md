# Quality manual

**What this repository makes.** A short spoken show about one match, written and performed by an AI Pundit from checked match data, with the app around it.

**What 11 out of 10 means.** The next 20 published shows are each played blind beside a professional broadcast segment on the same match, to thirty fans. At least 55% prefer ours, and at least 40% of them start another show within seven days. Every claim is checked against a second data source, and one false claim fails the show. The 40% is from the bar Krish confirmed on 16 October 2026 ([the release bar](22-vision-and-beta.md)). The rest is a proposal.

**Where it stands, 30 December 2026.** Far from that. No show has been published since the one covering 19 October, and the count of listeners who come back is 0 ([NOW.md](../NOW.md)). Between today and one published show, in order:

1. **Find the break.** Done. The match-data plan refused this season's matches ([how this is known](28-match-data-access.md#how-this-is-known)).
2. **Get this season's match data.** Done. Krish renewed the plan and the live site read three matches on 28 December 2026 ([match data](28-match-data-access.md)).
3. **Match the database to the code.** Main has 16 migrations added since commit `1cdd416`. Applied to the live database on 26 December 2026 at 22:08 UTC, with Krish's yes, and read back. Until then the 00:15 UTC intake refused to store a match ([operations](06-ops.md#match-intake-and-recovery)). The private folder for the listening step, `ft-review`, was created on 28 December; one test with a throwaway file is still open ([storage](04-data-model.md#storage)).
4. **Close the direct reads.** Done. Applied to the live database on 27 December 2026 with Krish's yes, and read back ([closeout](19-release-state.md#match-mornings-engineering-closeout)).
5. **Write one show that passes.** Krish approves the spend first. The script must clear every check on that edition. The last paid try, on 27 October, did not.
6. **Krish hears the whole recording and decides.** His decision is recorded against that exact recording. Then somebody runs `.github/workflows/publish-drop.yml` by hand with the show, the revision and the decision ([review and release](06-ops.md#review-and-release)).

The same road with owners and hours is in the [release checklist](launch-checklist.md).

## How to use this

1. Pick one part and read its entry, then the document it links to. That document holds the rule.
2. Follow [The loop](#the-loop). Change one thing.
3. Prove it with the named check and the named judge.
4. Write the reading into **Last result** with its date. If something got through, add a row to the misses table.

`pnpm test` is the main check on a pull request (`.github/workflows/verify.yml`). It proves the code refuses known faults. It cannot hear a show or tell whether one is worth hearing. A pull request merges itself only when no check has failed (`AGENTS.md`, "Authority"). Whether GitHub also stops a merge by hand is read live in its settings.

## The parts

### The facts in a show

- **Bar.** Every name, number, event and consequence is in the sealed evidence, and an estimate is called an estimate ([content safety](05-content-safety.md)). One false fact is a failure.
- **Good.** The reviewed script for 19 October in `scripts/editorial-recovery`. It gives the expected-goals gap as close and says what the data cannot show.
- **Bad.** 27 October 2026: a paid script called scorer and assister two substitutes, and gave the table after the match as the table before it ([the alpha handoff](26-alpha-readiness-handoff.md)). It was withheld.
- **Check.** Blocks the merge: `pnpm test` runs `src/lib/pundit/gate-regression.test.ts`, `src/lib/pundit/harness.test.ts`, `src/lib/pundit/claim-lab.test.ts` and `src/lib/pundit/reviewed-script-replay.test.ts`. The last takes each of 16 names and 12 numbers out of the evidence and expects a refusal. The same workflow runs `node --test tests/pl-evidence-reliability.test.mjs`, on the second source that the evidence intake collects. None can tell that the evidence itself is wrong, and an ordinal alone ("the fourteenth minute") is not read as a number.
- **Judge.** The factual judge, given the evidence and the script. It is a separate call from the writer. Krish then hears the recording.
- **Last result.** 27 October: 11 of 11 fixed checks passed and the factual judge refused it. The two faults now have their own checks.
- **Raise it.** Make `src/lib/pundit/numbers.ts` read a goal minute ("the fourteenth minute") and a table place ("seventeenth") written as one word. Leave "the second half" and "the third goal" alone. Add both sides to `src/lib/pundit/gate-regression.test.ts`. Then check one finished show line by line against a second source.
- **Stop when.** 20 published shows in a row hold no false claim against that second source.

### The script

- **Bar.** Twelve qualities, each at 4 out of 5, humour at 3 ([the table](05-content-safety.md#qualitative-harnesses)). 330 to 450 words, or 220 to 500 for The Reporter ([the listening standard](24-listening-standard.md)). A fan follows it on one hearing.
- **Good.** The second solo draft, which Krish called "much better" on 26 October. The draft is private. The contrast it taught is in `src/lib/pundit/personality/shared/1.1.0.json`.
- **Bad.** 26 October: the first solo draft was correct and still failed, because it read as stiff written prose and needed unusual delivery to work ([the listening standard](24-listening-standard.md)).
- **Check.** Blocks the merge: `pnpm test` runs `src/lib/pundit/spoken-length.test.ts` and `src/lib/pundit/measurement-integrity.test.ts`; `pnpm run personas:check` stops a silent change to a persona. None of them scores the writing. Each paid run does.
- **Judge.** Twelve independent judges, one quality each, who never rewrite the script. Krish's ear is last.
- **Last result.** 27 October: insight 3 of 5 and restraint 3 of 5, 385 words, about $0.41. The changed instructions have never been run on a model.
- **Raise it.** Score the private "much better" draft beside a stored script with the judge calibration endpoint ([steps](06-ops.md#judge-calibration), about $0.30, Krish approves the spend). If the judges refuse it, the bar is wrong. If they pass it, pay for one script.
- **Stop when.** One script clears every quality and Krish asks for no change. Stop a repair when a round returns the same verdict.

### The performance

- **Bar.** Krish hears the whole recording and approves it. Before that: 120 to 180 seconds, or 60 to 180 for The Reporter, -16 LUFS within 1, peak at or below -1 dBTP, pauses that vary by 80 ms, a dynamic range of 2.5 or more (`src/lib/pundit/audio-quality.ts`).
- **Good.** The full recording he approved on 22 October ([the listening standard](24-listening-standard.md)). It covers one voice only.
- **Bad.** 26 October: five auditions for the other voices. He accepted the casting and still found the delivery synthetic and not fluid enough ([the personality system](25-personality-system.md)).
- **Check.** Blocks the merge: `pnpm test` runs `src/lib/pundit/quality-gates.test.ts`, `src/lib/pundit/audio-mastering.test.ts` and `src/lib/pundit/pronunciation.test.ts`. The first holds each limit above at its edge. The others cover reading the length of a file and matching names in the transcript. A flat, dull read can pass all three.
- **Judge.** Krish, on the complete recording. No number stands in for him.
- **Last result.** No whole show has been approved since 22 October. On 28 December Krish passed The Reporter's voice and refused the show it was heard in ([decision log](12-roadmap.md#2026-12-28---the-reporters-voice-passes-the-show-does-not)). The table of human listening reviews was empty on 4 December ([voice tools](27-voice-tools.md)).
- **Raise it.** Make one short audition in one voice with one direction changed, at a cost Krish has approved ([how a change moves](25-personality-system.md#how-a-future-improvement-moves)). Play old and new to him unlabelled and record his answer. `.github/workflows/produce-variant.yml` voices a full script for voice credit and no model money, but only one that has passed step 5 and has no recording yet. It takes no direction.
- **Stop when.** He approves a full recording in that voice. Do not keep changing directions after that.

### Today and the player

- **Bar.** One match on one screen with no scrolling, and a person can say which match it is (Krish, 27 September 2026, [decision log](12-roadmap.md)). Play, pause, switching voice and resuming always do what the button says.
- **Good.** The 27 September rebuild, commit `29dd5ad`: date, crests and score first, then the six voices. Since 25 December the match is a board split into the two clubs' colours, with each club's name on its own half (`src/lib/match-split.ts`, Krish, 25 December, [decision log](12-roadmap.md)).
- **Bad.** Before it, Today was "so hard to figure out what game I'm looking at" (Krish, 27 September, [decision log](12-roadmap.md)).
- **Check.** Blocks the merge: `pnpm test` runs `src/lib/today-show-model.test.ts`, `src/lib/player-store.test.ts`, `src/lib/api/today-opening.test.ts`, `src/lib/api/editorial-public.test.ts` and `src/lib/match-split.test.ts` (every pair of clubs readable and apart). Run by hand: `pnpm run test:listener` opens a real browser. The layout is checked only there, including that every club name fits its half and clears the seal.
- **Judge.** Somebody who has not seen the app, on a phone, asked which match this is and what the six covers do.
- **Last result.** 23 December: the live page still opened on 19 October, and playback was not checked. The same day the score on short screens was made readable while the player loads (`72ceed9`). 25 December: the split look was built and `pnpm run test:listener` passed on the build machine; the live page was not looked at and playback there was not checked.
- **Raise it.** Run the browser check on pull requests that touch `src/routes/index.tsx` or `src/components/TodayShowPlayer.tsx`.
- **Stop when.** Five new people name the match in five seconds and none asks how to play it. New features here wait for a published show.

### The morning run and its alarm

- **Bar.** A show by 07:00 London on ten match days in a row (Krish, 16 October, [the release bar](22-vision-and-beta.md)). A day that could not be read is reported as a failure.
- **Good.** Commit `dd763e5`, 22 December: a refused request now fails and leaves a reason.
- **Bad.** Two months to 22 December: a refusal was answered as a day with no matches, and 26 match days passed while every check was green.
- **Check.** Blocks the merge: `pnpm test` runs `src/lib/api/cron-ingest.test.ts` and `src/lib/show-alarm.test.ts`. Both use made-up replies. The real run is watched by `.github/workflows/show-alarm.yml`, which asks every day at 09:47 UTC whether a show followed the matches. One missed match day is a note; two turn it red on GitHub. It sends no message of its own.
- **Judge.** The alarm, which reads the public site and the official results and never the run's own report.
- **Last result.** No show for 26 match days by 22 December. The alarm stays red until one follows.
- **Raise it.** Do step 1 of the list at the top. Then make the match data right once, by hand, for one approved day.
- **Stop when.** Ten match days in a row have a show and the alarm is green each morning.

### The count of listeners who come back

- **Bar.** A signed-in person who starts a show on two different dates (UTC) within seven days counts once. A guest, a second tab or a second voice on the same date adds nothing ([growth](09-growth.md#weekly-returning-listeners)). Krish's target is 10,000 by 31 May 2027 ([North Star](NORTH_STAR.md)).
- **Good.** In the rehearsal of 23 December, two made-up match mornings counted one test listener once ([release state](19-release-state.md#match-mornings-engineering-closeout)).
- **Bad.** Until 20 December a play of a daily show could not be counted at all. The table took only the old recaps (`7e34b3f`).
- **Check.** Blocks the merge: `pnpm test` runs `src/lib/daily-listen.test.ts`, against a made-up database. Run by hand: `pnpm run test:operations` tests the count itself on a real local database.
- **Judge.** `scripts/check-returning-listeners.sql`, an approved read of the stored plays that ignores the app's own analytics.
- **Last result.** 0 on 21 December. No real signed-in play has been confirmed ([NOW.md](../NOW.md)).
- **Raise it.** Sign in, play the 19 October show once, and confirm one stored play by an approved read. That tests the count. A new show is what moves it.
- **Stop when.** One real person is counted once after a second day. Whether guests count is Krish's to rule.

### The answer pages

- **Bar.** A true, direct answer of 40 to 60 words comes first, and every claim has a source in this repository ([the answer hub](23-answer-hub.md)).
- **Good.** `/answers` has five posts, each with the same words in HTML and Markdown.
- **Bad.** Before 22 December the posts did not separate six free voices from the recordings a match really has (`9ec9834`).
- **Check.** Blocks the merge: `pnpm test` runs `src/lib/answers.test.ts`. It checks length, dates, links and matching copies. It cannot tell that an answer has gone out of date.
- **Judge.** A reader who asks an answer engine the question and compares it with the page.
- **Last result.** The pages answered on 21 December ([NOW.md](../NOW.md)). What answer engines say was never measured.
- **Raise it.** Reread the five posts against `docs/product-state.json` at the Monday brief. Fix a wrong one before adding a sixth.
- **Stop when.** No post is wrong. More posts wait for a published show.

### You're on

- **Bar.** A fan makes a call, sends it and opens the result on their own phone without help. Every fact the host states matches the league table. No recording, name or typed word reaches Full Time (Krish, 28 December, [decision log](12-roadmap.md)).
- **Good.** Sam's call: it starts with a person mid-rant, holds one argument and keeps the result shut until somebody answers.
- **Bad.** Before release the host told a fan who typed "Chelsea have won three games" that they had the number right, because United had also won three. A reviewer found it. The host now checks a number only when the whole line is a bare count.
- **Check.** Blocks the merge: `pnpm test` runs `src/lib/call/host-check.test.ts`, which words every place in the table and refuses an old or broken one, and holds the phrasings that fooled the host. Run by hand: `pnpm run test:listener` runs `tests/youre-on.local.mjs`, the whole journey in a real browser on four screen sizes. It also proves that nobody is recorded after they cancel, leave, go back or put the page away. Neither uses a real phone.
- **Judge.** Somebody who has not seen it, on their own phone, asked to send one call to a friend.
- **Last result.** 28 December: both checks passed. No real phone has made a call yet.
- **Raise it.** Make one call on an Android phone and one on an iPhone, send each through WhatsApp and add the reply. Write down the first step that fails.
- **Stop when.** Fourteen of 40 friends named by people who do not know Krish answer within two days. Fewer than ten means change the idea.

### Teams and Settings

- **Bar.** The clubs of the current season only, and a choice that is still there on the next visit. When a save is not confirmed, the page says so.
- **Good.** Commit `a4642cf`, 22 December: a guest's clubs stay on the device, apart from the account.
- **Bad.** 27 September: "the settings show different teams" (Krish, [decision log](12-roadmap.md)).
- **Check.** Blocks the merge: `pnpm test` runs `src/lib/follow-state.test.ts`, `src/lib/premier-league.test.ts` and `src/lib/feedback.test.ts`.
- **Judge.** A tester who picks a club, closes the browser and comes back.
- **Last result.** Settings answered on 21 December. Teams has not been recorded as read on the live site since the September change ([release state](19-release-state.md)).
- **Raise it.** Read Teams on the live site at phone size and count twenty clubs.
- **Stop when.** That reading is right. A followed club changes nothing Today shows, so more work here moves no listener.

### Covers, share pictures and the feed

- **Bar.** The picture is made from the match and never changes for that match (Krish, 2 October, [brand](01-brand.md)). Each feed item gives the match day and says the voice is synthetic.
- **Good.** `src/lib/pundit-cover.ts`, `src/lib/match-seal.ts` and `src/lib/match-split.ts`.
- **Bad.** Until 22 December the feed promised a receipt for every prediction, while predictions were switched off (`3fd7231`).
- **Check.** Blocks the merge: `pnpm test` runs `src/lib/premium-art.test.ts`, `src/lib/pundit/share-card.test.ts`, `src/lib/brand-assets.test.ts` and `src/lib/pundit/reporter-rss.test.ts`. None looks at the finished picture.
- **Judge.** Somebody shown two matches side by side, asked which is which.
- **Last result.** 21 December: the newest feed item was from 22 October. The pictures were never tested on people.
- **Raise it.** After the first new show, open its share link in a messaging app and its item in a podcast app.
- **Stop when.** Both show the right match and score.

### The old recaps

- **Bar.** A recap from before the daily show is labelled archive or demo and never passes for today's show ([product](00-product.md)).
- **Good.** `/archive` and its pages check the match and the recording again while they are open.
- **Bad.** Until 22 December a withdrawn recap stayed in open pages, lists and media controls (`650e9f4`).
- **Check.** Blocks the merge: `pnpm test` runs `src/lib/archive-release.test.ts`, `src/lib/legacy-recap.test.ts` and `src/lib/archive-visit.test.ts`.
- **Judge.** A person who lands on one from a search and is asked how old it is.
- **Last result.** Never measured on the live site.
- **Raise it.** Read one recap page on the live site and confirm the label.
- **Stop when.** The label is right. Add nothing here; cut it if nobody visits.

## The loop

Follow [the order of instruments](../AGENTS.md#the-order-of-instruments): read stored rows, then free checks, then the cheapest paid reading. Quote the cost first and report the actual after. When a fault got through, add it to `src/lib/pundit/gate-regression.test.ts` before the next paid run. For a voice, follow [the bounded production sequence](24-listening-standard.md#bounded-production-sequence).

## Focus on

- **Publish one show.** The six steps at the top come before everything else on this page ([NOW.md](../NOW.md)).
- **Get human ears on it.** He accepted the casting and still found the delivery synthetic (26 October, [the personality system](25-personality-system.md)). No machine check reports that.
- **Give a judge real examples.** Once the scale had real shortcomings written beside it, one published script rose from 5 of 14 to 11 of 14 (`5ed4712`, `80306a8`, 6 September). That is one script.
- **Read what was stored before paying again.** `AGENTS.md`, 21 September.
- **Report the actual cost beside the estimate.** `AGENTS.md`, "Quote the model spend, every time".

## Avoid

- **Paying before the cheap instrument has answered.** On 21 September 11 runs cost about $70 and roughly $48 of it taught nothing (`AGENTS.md`).
- **Changing the writer to chase one failing check.** One such change was reverted the same day (`cb450af`, 21 September).
- **Reading a missing row as a day with no match.** Before 22 December a refused day left no row ([NOW.md](../NOW.md), "Do not trust").
- **Relaxing a limit to get a show out.** The bar stays and the release waits ([the release bar](22-vision-and-beta.md)).
- **Reading "merged" as "live".** The database and the deployment are separate steps ([release state](19-release-state.md)).
- **Building features while nothing is published.** Today, Teams and the feed have nothing new to carry.

## Misses that became checks

| Date | What got through | The check now |
|---|---|---|
| 5 September | A statistic the source stopped sending would have erased the stored one (`5329ec4`) | `src/lib/api/cron-ingest.test.ts` |
| 6 September | The judges refused the show already published (`5ed4712`) | `src/lib/pundit/generator-path.test.ts` pins what a 4 is, and `.github/workflows/judge-calibration.yml` measures it by hand |
| 6 September | Five of six voices opened on an empty page while a show was live (`407be64`) | `src/lib/api/editorial-public.test.ts` |
| 19 and 20 September | Longer reads went flat, and three scripts that had passed the editorial checks were refused for it (`7cedeea`, `38afbd4`) | `src/lib/api/narration.test.ts` |
| 2 October | A show that had buffered could not be paused (`e67fa4f`) | `src/lib/player-store.test.ts` |
| 27 October | Two factual slips passed all 11 fixed checks | `src/lib/pundit/claim-lab.test.ts` |
| 22 December | 26 match days without a show, all checks green (`dd763e5`) | `.github/workflows/show-alarm.yml` |
| 22 December | An import broke the start of the scheduled evidence intake (`90f58e4`), and no pull request ran that test | `node --test tests/pl-evidence-reliability.test.mjs` in `.github/workflows/verify.yml` |
| 23 December | Scores were hard to read on short screens (`72ceed9`) | no check yet on a pull request; `pnpm run test:listener` by hand |
| 24 December | The replay on real scripts was always skipped on a pull request | `src/lib/pundit/reviewed-script-replay.test.ts`, on one script |
| 24 December | The handbook check was run by nothing, and refused any review date not on its list | `node scripts/check-documentation.mjs` in `.github/workflows/verify.yml` |
| 24 December | The loudness, peak, pause and range limits could all be loosened with every test green | `src/lib/pundit/quality-gates.test.ts` |
| 24 December | A goal minute written as one ordinal word is not checked | no check yet |
| 24 December | The scheduled intake stopped because possession in tenths (68.4) was refused as not a whole number (`365d826`) | `node --test tests/pl-evidence-reliability.test.mjs` in `.github/workflows/verify.yml` |
| 27 December | A public night could start and pay for writing with one approved voice, while the database accepts only six shows | `src/lib/pundit/preflight.test.ts` and `src/lib/pundit/run-readiness.test.ts` |

## Open

- **The wide replay still skips.** `src/lib/pundit/gate-corpus-replay.test.ts` needs a private file of stored scripts. It should run every day in a private place and fail when the file is missing. Krish decides where; the scripts stay out of this public repository.
- **The database and the deployment.** Read live on 26 December 2026: all 16 migrations are applied, and the site runs the newest `main`.
- **One approved voice.** A public night can go out with one to six shows since 27 December 2026, when the two database changes that allow it were applied ([data model](04-data-model.md#a-public-night-with-fewer-than-six-shows)). The Reporter's voice has passed the live voice check since 28 December 2026. Krish also said the show itself is hard to enjoy and to follow ([decision log](12-roadmap.md#2026-12-28---the-reporters-voice-passes-the-show-does-not)). The other five voices have not passed.
- **The evidence intake.** The 24 December run started and collected, then failed because the evidence pack refused possession in tenths. Replaying its collected snapshot passes with the fix. The scheduled run of 29 December 2026 ended green with its live check ([run 52561580290](https://github.com/krishanraja/full-time/actions/runs/52561580290)).
- **Five voices have no approved recording.** Krish hears them after one voice is reliable.
- **The browser and database rehearsals run by hand only.** `pnpm run test:listener` and `pnpm run test:operations` need a browser and a database on the machine.
- **Built and switched off.** Checkout, prediction registration and public forecast scores ([NOW.md](../NOW.md)). `/receipts` answers but nothing in the app links to it.
- **The 11 out of 10 test has never been run.** It needs 20 published shows first.
