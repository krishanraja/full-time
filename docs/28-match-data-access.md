# 28 - Why the match data stopped, and what restoring it costs

- **Status:** Restored on 28 December 2026. The rest of this page is the record of the outage
- **Owner:** Founder
- **Purpose:** Record why the match-data service refuses Full Time's requests, how that is known, and what each way of restoring the data costs.
- **Last reviewed:** 2026-12-28

## Restored on 28 December 2026

Krish paid for the Pro plan on a second account and put its key in GitHub and Vercel. The site picked it up at its next deployment. At 12:45 UTC [ingest run 52297744876](https://github.com/krishanraja/full-time/actions/runs/52297744876) stored all three matches of 27 December in 15 requests with no refusal. The run is marked failed because the import accepted none of football-data.org's scores, and a show needs that second confirmation.

## The answer during the outage

Full Time buys its match facts (fixtures, scores, goals, line-ups and statistics) from a service called API-Football. The account behind the stored key had moved to that service's free plan, and the free plan cannot read the 2026 season. The service said so itself:

> Free plans do not have access to this season, try from 2022 to 2024.

It was not a fault in our code, a daily request limit or an outage. A show needs the day's match data first, so none could be made until the account was on a paid plan.

## How this is known

Every line below is a request that was made and the answer that came back, read from this repository's own GitHub Actions logs. Nothing was called, changed or paid for to write this page.

| When (UTC) | Request | Answer |
| --- | --- | --- |
| 20 October 2026, 13:59 | [Ingest run 39435180250](https://github.com/krishanraja/full-time/actions/runs/39435180250) asked the live product to fetch 19 October | Worked: season 2026, one finished match, six calls to the service, no warnings |
| 20 October 2026, 14:00 | [Evidence run 39435375241](https://github.com/krishanraja/full-time/actions/runs/39435375241) | Worked, with API-Football as a source |
| 22 October 2026, 12:49 | [Evidence run 39781515115](https://github.com/krishanraja/full-time/actions/runs/39781515115) | Refused for all three dates. The code did not yet record the service's reason |
| 20 December 2026, 13:30 | [Evidence run 50631463212](https://github.com/krishanraja/full-time/actions/runs/50631463212), for 17, 18 and 19 December | Refused, with the reason now recorded: the sentence quoted above |
| 24 December 2026 | [Evidence run 51614912400](https://github.com/krishanraja/full-time/actions/runs/51614912400) | Refused, same reason |
| 28 December 2026 | A check with this repository's own key | Refused, same reason |

So the paid access ended between 14:00 on 20 October and 12:49 on 22 October. "Since 20 October", the phrase used in earlier notes, is slightly early: the service was still answering that afternoon.

### What is not proven

- The refusals in October did not record a reason. That they had the same cause as the December ones is an inference from the dates.
- Settled on 26 December: the live product's own key is refused too. Its receipt in the live database, written at 00:15 UTC on 23 December, holds the sentence quoted above. The show alarm fits the same cause: [run 51971375356](https://github.com/krishanraja/full-time/actions/runs/51971375356) on 26 December counts 26 Premier League match days without a show since 19 October.

## The options

Prices were read on 26 December 2026. Tax may be added. None had been bought that day; Krish bought option 1 by 28 December.

| Option | Cost | What it takes | What it gives |
| --- | --- | --- | --- |
| **1. Renew API-Football Pro** (recommended) | $19 a month as reported by search results citing the supplier's own guide. The supplier's price page refused an automated read, so confirm the figure on its dashboard before paying | A payment. No code change if the renewed account is the one whose key is stored | Everything the product already used until 20 October. Its limit is reported as 7,500 requests a day; the 19 October match took six |
| **2. Move to Sportmonks Starter** | [€29 a month, or €24 a month paid yearly](https://www.sportmonks.com/football-api/plans-pricing/) | A new connection, new team and match identifiers, and a fresh check of every fact a show uses | Five leagues of our choice, match statistics included |
| **3. Extend football-data.org**, which already checks our scores | [€29 a month for line-ups and scorers, plus €15 a month for statistics: €44](https://www.football-data.org/pricing) | The same rebuilding as option 2 | Line-ups, scorers, shots, possession, corners, fouls and cards. Whether it replaces every field we use has not been tested |
| **4. Pay nothing** | $0 | Nothing | No new shows. The free plan reads 2022 to 2024 only |

Option 1 is the cheapest of the three that bring shows back, and the only one that needs no building. API-Football's larger plans, reported at $29 and $39 a month, only add requests we do not need.

**Guard against a repeat.** A review of the service describes its plans as prepaid. Before choosing a length, check on the dashboard whether the plan renews by itself. If it does not, a longer period or a calendar reminder a week before the end avoids losing the shows again. The supplier advertises lower prices for longer periods.

## After the payment

Steps 1 to 3 are done, and step 4 has run every night since 28 December 2026. Step 5 is where the work is now: four runs on 28 December were withheld by the show's own checks. The steps below are kept as they were written.

1. **Krish** renews the plan on the account whose key is stored as `API_FOOTBALL_KEY`. If it is a different account, the key must be replaced in both places: the GitHub repository secrets and the Vercel project settings.
2. **A session** runs the evidence intake (`premier-league-evidence.yml`) for one recent match day. It writes no match rows. The check is that its receipt says API-Football answered for the 2026 season.
3. **Done on 26 December.** The live database lacked 16 changes the import needs. With Krish's yes they were applied at 22:08 UTC, in one step that would have undone itself on any error. Row counts were the same before and after.
4. **The import then runs by itself** at 00:15 UTC each night. After its own day it also refills the match days missed since the season began, oldest first and at most five a night, so nobody has to fetch them by hand. It leaves alone any day whose show is published. The days since 20 October should take about a week. A refilled day never makes a show and spends nothing on models or voices. The code for this was written on 28 December and works only once it is deployed and the plan is paid ([operations](./06-ops.md)). `daily-ingest.yml` is still there to fetch one named day at once, and needs Krish's yes. The check is a receipt with no refusal, which also proves that the live product's own key works.
   **A stored match does not yet lead to a show.** The 04:45 UTC run starts by itself, but on 26 December no AI Pundit voice passed the live voice check, so it stops before any model call. The records for doomer, gaffer, romantic and stats rest on the old launch override, which the check refuses. The Reporter (zen) passed the last four listening checks on 28 December 2026, so its voice now clears. Banter has no selected voice.
   **A public night needs at least one approved voice.** Krish decided on 27 December 2026 that one to five shows are enough, and the live database has accepted them since that day ([data model](./04-data-model.md#a-public-night-with-fewer-than-six-shows)). With no approved voice the run stops before it spends anything and says so. The Reporter's voice has passed since 28 December 2026. Once a match is stored, the run would therefore write and pay for a Reporter show by itself, so the show's writing should be settled before the plan is renewed.
   **Once one voice passes, the run spends money with nobody pressing anything.** It makes one match a day, however many were played, and writes only the AI Pundits whose voice has passed. The four runs with a recorded cost, all in October, came to $5.12, $8.25, $8.99 and $8.32 on models. Krish allowed about $6 on 26 December, before these figures were read, and the code now stops each run at $6 ([operations](./06-ops.md#what-a-run-costs-and-how-to-spend-less)). Speech credits are extra.
5. The next match morning then has its data. A show still has to pass its own checks and the private listening review before anyone hears it ([operations](./06-ops.md#review-and-release)).
