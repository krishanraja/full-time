# 12 - Roadmap and decisions

- **Status:** Current
- **Owner:** Founder and product
- **Purpose:** Show what remains, what is deliberately deferred, and which product decisions govern the work.
- **Last reviewed:** 2026-12-27

## Current objective

The governing pundit evolution sequence is the 26 October founder ruling below:
prove a quick, sharp, valuable single-pundit review, establish reliable quality
and adoption, then introduce pundit-to-pundit conversation for paid users.
Personality serves the match analysis and opinion. This is the alpha quality
priority; the existing public beta's runtime and billing state are separate.

### Pundit evolution: solo quality, adoption, paid conversation

1. **Alpha: one pundit per listening experience, two to three minutes.**
   Krish confirmed this duration target on 26 October. Since 28 December The
   Reporter may run from one minute, because quality comes before length. Deliver a concise match
   review with a clear verdict, the decisive evidence, an explanation of why
   the supported events mattered, and a useful opinion. Voice and analytical
   priorities make the pundit recognisable. Personality exhibition, hedged
   filler and performance of a character must not displace football value.
2. **Prove reliability and adoption.** Check complete shows across different
   matches, factual accuracy, fluid delivery and listener value; measure
   returning use against the existing North Star. One successful audition
   does not establish reliability. Exact acceptance samples and the adoption
   threshold for expansion still need to be set; no numerical trigger is
   invented by this ruling.
3. **Paid expansion: pundit conversations.** Only after the solo experience
   is reliably good and has adoption, add questions, disagreement and analysis
   between pundits as a paid-user feature. It is future scope, not the next
   alpha format or an enabled billing entitlement.

Organic content and advertising have a different job: blunt, highly comic
creative designed to travel. That execution stays in the growth system; the
product's analysis is evaluated for insight, clarity and repeat listening.

The accepted casts remain available for this work. No selector, voice roster,
publication contract, price or runtime release changes merely because this
roadmap was recorded. The next bounded proof is a solo written review, then
an exactly quoted audio test after script acceptance.

**Status on 2026-12-30:** December was missed and no new date is set: release waits for the bar. No show has published since the one covering 19 October, and publishing one comes first ([`../NOW.md`](../NOW.md)).

Get Full Time to release by meeting the bar in [`22-vision-and-beta.md`](./22-vision-and-beta.md) with invited Premier League fans: a show every match morning, no wrong facts reaching a listener, and testers who come back and try a second AI Pundit (Rulings, Krish, 2026-10-16). Underneath that sits the standing objective: prove, in public, that all six AI Pundits are consistently useful, distinct, funny, evidence-grounded, and listenable. Since the founder launch override of 2026-09-04 ([`19-release-state.md`](./19-release-state.md)) that proof happens on the live beta rather than before a launch.

Today and the four-tab shell are live at fulltime.fm, and the 04:45 UTC workflow makes the day's editions. In `main` since 2026-12-23 it holds each one that passes its automated checks for a private listening review before a person releases it ([`06-ops.md`](./06-ops.md#review-and-release)). Premier League only Teams, a one-match Today, the no-scroll frame, and the Settings screen shipped in code on 2026-09-27 (decision log below). The immediate implementation gaps are the older predictions endpoint behind the settled-only track record, which has no in-app entry, and the language pass on metadata, legal copy, sitemap, and machine-facing docs. The external critical path, licensed inputs, forecast proof, founder-approved scripts and voices, blind listener results, seven rehearsals, and revision-bound sign-offs, was waived as a launch condition by the override and remains open work.

## Workstreams

| Workstream                     | Engineering           | Evidence/approval                                          | Current result               |
| ------------------------------ | --------------------- | ---------------------------------------------------------- | ---------------------------- |
| Truthful public state          | Complete and deployed | Ongoing regression review                                  | Live beta                    |
| Player-first Today             | Complete and deployed | Physical-device and live-data regression review            | Live beta                    |
| Premier League Teams beta      | Complete (2026-09-27) | Read back the twenty clubs on the matching deployment      | Premier League only          |
| Quiet settled track record     | Complete              | Review the older predictions API                           | Unlisted, no in-app entry    |
| Settings language              | Settings screen done  | Metadata, legal copy, sitemap, machine-facing docs         | Needs copy pass beyond Settings |
| Evidence and claim licensing   | Complete              | Evaluation corpus must prove it                            | Gate waived 2026-09-04; open |
| Six persona systems            | Complete              | Blind identity and founder taste thresholds                | Gate waived 2026-09-04; open |
| Humour and editorial harnesses | Complete              | 360-script and human review                                | Gate waived 2026-09-04; open |
| Narration and mastering        | Complete              | Licensed casting, quota, pronunciation, full-length panels | Gate waived 2026-09-04; open |
| Forecasts and receipts         | Gated                 | Prove held-out baseline win and review visibility           | Keep registration off        |
| Durable daily operation        | Complete              | Seven consecutive on-time rehearsals                       | Per edition since 2026-09-05; listening review in `main` since 2026-12-23 |
| Legal, privacy, accessibility  | Controls present      | Revision-bound professional sign-off                       | Gate waived 2026-09-04; open |
| Billing                        | Retained but disabled | Separate product and legal decision                        | Not in launch scope          |

The sequence below was written before the 2026-09-04 override. Steps 2 to 6 remain the order in which the waived gates are worked after launch; the launch decision in step 7 has been taken and is recorded in the decision log.

## Growth plan build list, from 26 December 2026

Four product steps that hold whichever show Krish chooses. A step is ticked when its pull request is merged. All four are merged. The share count is still switched off.

- [x] **FT1, the match data.** Why the match-data service refuses requests, and what restoring it costs: [`28-match-data-access.md`](./28-match-data-access.md). Krish renewed the plan and the data came back on 28 December.
- [x] **FT3, the preview card.** A shared link to a show previews that show's match and AI Pundit, not the site. Live since 26 December 2026 (pull request 162).
- [x] **FT2, the share count.** A shared link carries a random code, and a weekly export counts new listeners who arrived through one. Built and switched off until the steps in [`29-share-count.md`](./29-share-count.md) are done.
- [x] **FT4, the consent banner.** Google Analytics and PostHog load only after a yes. Live since 26 December 2026 (pull request 164) by Krish's ruling, before counsel has checked the wording; the open questions are in [`11-legal.md`](./11-legal.md).

## Delivery sequence

### 1. Finish the beta surfaces

- Done 2026-09-27: Teams lists the twenty clubs of the current Premier League season, with no league row and no coming-later leagues (the three-team prompt went on 2026-09-06). Old non-Premier-League follows stay stored outside the count.
- Done in code 2026-10-16: Settings carries **Send feedback**, an email to krish@fulltime.fm with the three beta questions written in. Next for the beta: confirm `?utm_source=beta` reaches PostHog with one test visit, then invite the first testers ([`22-vision-and-beta.md`](./22-vision-and-beta.md)).
- The `/receipts` page shows checked results with individual links. Revisit discovery only once there are eligible records and an approved public data contract.
- Reconcile metadata, legal copy, sitemap, and machine-facing docs to AI Pundit language. Settings was done on 2026-09-27.

### 2. Rights and data

- Confirm licensed structured-data coverage and two-season history.
- Build the research-source whitelist with permission, use, attribution, and expiry.
- Approve original concept cards and test the corpus for overlap.
- Complete the human-verified launch pronunciation list.

### 3. Forecast proof

- Backfill history in bounded batches.
- Train without activation.
- Compare against league base rates on held-out data.
- Activate and expose scores only after a documented win.

### 4. Editorial proof

- Founder approves the 60-match set and anti-examples.
- Run all 360 persona scripts with frozen harness versions.
- Collect blind fan and analyst comprehension, preference, persona, humour, and quality scores.
- Repair failed layers without lowering thresholds.

### 5. Voice proof

- License at least two full-length candidates per pundit.
- Run identical held-out scripts blind.
- Verify authority, naturalness, timing, listenability, persona identity, and name accuracy.
- Record founder selections and capacity of at least 1.5 million approved characters per month.

### 6. Operational proof

- Enable private rehearsals only.
- Complete seven consecutive six-variant days before the UK deadline.
- Verify player, transcript, artwork, share card, RSS, receipts, monitoring, and rollback every day.
- Record failures visibly; never substitute personas.

### 7. Launch decision

- Record legal, privacy, accessibility, editorial, audio, forecast, monitoring, rollback, and feed sign-offs against one revision.
- Store a passing release snapshot.
- Verify a preview, then perform a controlled production rollout.
- Public launch and billing remain separate decisions.

## After launch, not before

- Ask Your Pundit, subject to [`16-ask-your-pundit.md`](./16-ask-your-pundit.md).
- Additional leagues and competitions with licensed evidence and evaluation coverage, by a new founder decision: the 2026-09-27 ruling makes the product Premier League only.
- Deeper personalization and account sync.
- Sponsor or membership experiments that preserve editorial independence.
- Richer tactical claims only after licensed film or tracking evidence and new gates.

## Deliberately out of scope

| Idea                          | Reason                                                |
| ----------------------------- | ----------------------------------------------------- |
| Live commentary               | Different rights, latency, and safety product         |
| Betting integration           | Conflicts with brand and prediction integrity         |
| Living-pundit imitation       | Trust, rights, and originality risk                   |
| Comments/community            | Moderation burden and diluted morning-show focus      |
| Six podcast feeds             | Fragments subscribers, reviews, charts, and analytics |
| Required account              | Breaks the immediate-listening promise                |
| Unlicensed tactical certainty | Current data cannot prove it                          |
| Paid launch gate              | Product quality, not checkout, defines readiness      |

## Decision log

Use: **Decision - Context - Tradeoff - Reversible?** Add new entries at the top.

### 2026-12-30 - Share on Today, no release date until the bar is met, two older rules settled

- **Decision:** Four rulings (Krish, 2026-12-30), each chosen from a written question.
  1. "Add it now (Recommended)": Today gets a **Share** button beside **Show me why** and **Read**. It opens the phone's own share menu with a link to that exact show.
  2. "Posts may invite (Recommended)": his 27 October ruling stands. Organic Full Time posts may recruit pilot testers before release, on the terms in the 27 October entry below.
  3. "No date until the bar is met (Recommended)": the December 2026 date was missed, and no new date is set. Release happens when the bar in [`22-vision-and-beta.md`](./22-vision-and-beta.md) is met.
  4. "Signed-in only for now (Recommended)": the count of listeners who come back stays a count of signed-in listeners. Guests can still hear everything and are not counted.
- **Context:** The growth number counts new listeners who arrive through a link a fan shared, and the screen where people listen had no way to share. This log had never recorded the 27 October ruling, so the product said personal invitations only while the growth engine said posts were allowed.
- **Tradeoff:** Shared links are plain and uncounted until the steps in [`29-share-count.md`](./29-share-count.md) are done. Without a date nothing presses on the calendar, so the weekly reading of the bar has to show the distance left. Leaving guests out keeps the returning number lower than the truth, and easy to trust.
- **Reversible?** Yes, each by a new ruling recorded here.

### 2026-12-28 - You're on goes live as a fourth tab

- **Decision:** Ruling (Krish, 2026-12-28): "get this feature live in a separate tab on the fulltime app", and then "merge everthing to main when ready". He had used the private prototype the same day.
- **Context:** He asked for a product "for football fans to feel like a part of the conversation, with virality and human sharing at the epicentre". Match facts fully settled 11 of every 100 fan arguments we sorted, so the rest needs another person. The host therefore keeps what it checked to itself until a mate answers. Three names go on each call because the Ice Bucket Challenge, which asked for three, brought in 1.43 more people for each one who took part ([BMJ, 2014](https://pmc.ncbi.nlm.nih.gov/articles/PMC4267700/)). The daily shows carry on beside it.
- **Tradeoff:** Everything stays on the fan's device, so there is no voice to store, moderate or lose. The price is that a friend cannot answer on fulltime.fm yet, and a call does not count towards listeners who come back. Letting friends answer here would store voices and let one fan hear another on our site, which reverses "no comment section" and needs Krish and counsel.
- **What would change our mind:** three real calls after Manchester United play Sunderland on 30 December. If nobody answers by 1 January, change the idea before building the link.
- **Reversible?** Yes. Revert the pull request. It added no database change and no setting.

### 2026-12-28 - The Reporter's voice passes, the show does not

- **Decision:** Ruling (Krish, 2026-12-28): "reporters voice sounds good, in all the ways you asked. I find it very difficult to enjoy though, it's not attention grabbing enough or easy to follow enough, it doesnt take the listener on a journey".
- **Context:** He heard the full Reporter show for 19 October. The four voice answers are saved against that exact recording. The script has 637 words and moves through about a dozen subjects, most of them match statistics. It opens with the final score, so nothing is left to find out. The writing rules changed on 27 October, after that show was written, and still do not ask for tension or a payoff. No show written under them has been heard.
- **Tradeoff:** The voice check no longer stops the nightly run. Only the refused match data does. Renewing that plan before the writing is fixed would pay for shows he does not enjoy.
- **Reversible?** Yes. The four answers can be withdrawn on the voice's record.

### 2026-12-27 - A public night may go out with one to five shows

- **Decision:** Ruling (Krish, 2026-12-27): a public Full Time night may go out with one to five shows: "Approved voices are enough".
- **Context:** The live database accepts a public night only with all six shows. The run was already allowed to start with one approved voice, so a smaller night would have been written, paid for and then refused. Until 27 December 2026 the run stopped before any paid call unless six voices were approved. On that day Krish approved two database changes and they were applied: `20261227120000_public_draft_one_to_six_shows.sql` lets a public night be saved with one to six shows, and `20261227121500_release_one_to_six_shows.sql` lets such a night be released or retired ([data model](./04-data-model.md#a-public-night-with-fewer-than-six-shows)). The limit is now one approved voice.
- **Tradeoff:** Some mornings will carry fewer than six points of view. Every show still passes its own checks, and nothing is released without Krish hearing it. The three functions that release or retire a night no longer notice that a stored show was deleted after saving, unless that show is being released.
- **Reversible?** Yes. Put the limit in `src/lib/pundit/preflight.ts` back to six, then restore the four earlier functions.

### 2026-12-26 - The nightly run may spend about $6 on models each match day

- **Decision:** Ruling (Krish, 2026-12-26): once match data is back, the nightly run may spend about $6 on models each match day.
- **Context:** The 16 waiting database changes went live that evening, so the 04:45 UTC run can work again once a match is stored and one voice passes the voice check. About $6 was this repository's older figure. Read after the ruling, the four October runs with a recorded cost came to $5.12 to $8.99. His yes covers about $6 and nothing above it.
- **Tradeoff:** Money is spent on days when no show passes its checks. The code caps each step, not the whole run (since then it also stops each run at $6). Nothing is released without Krish hearing it.
- **Reversible?** Yes. Pause the 04:45 UTC schedule.

### 2026-12-25 - The club-colour split look

- **Decision:** Ruling (Krish, 2026-12-25): this venture takes the look he approved from
  pictures ("The rest you can upgrade"). The match is a board split into the two clubs'
  colours with the score in the seal over the seam. Ancizar Serif replaces the earlier serif,
  play and progress are cream, lime stays on the brand mark only, and corners are square.
- **Context:** He approved rendered pictures of Today at desktop and phone size and five
  social cards. No two of his ventures share a headline font.
- **Tradeoff:** It replaces the serif and the lime play button of 2 October 2026. In about one
  pairing in five the away club is shown in its second colour so the two halves can be told
  apart; nothing on screen says it is a kit. The look does not move the returning-listener
  number, and a published show still comes first.
- **Reversible?** Yes. It is styling and one pure colour module; no data changed.

### 2026-10-27 - Organic brand posts may recruit pilot testers before release, per-take gate

- **Decision:** Ruling (Krish, 2026-10-27): "Go now, per-take gate (Recommended). Reserve all, push three (Recommended)." He confirmed on 2026-12-30 that it stands, and it was written here that day.
- **What it allows:** an organic post from a Full Time account may recruit pilot testers before release, once the exact AI Pundit show it links to is released and its facts check. Promoting a whole match still needs four of the six AI Pundits.
- **What it does not change:** the release decision, paid promotion, which stays off, or consent. A lawyer's check of the consent banner ([`11-legal.md`](./11-legal.md)) comes before the first public post, and Krish approves each post.
- **Reversible?** Yes, by a new ruling.

### 2026-10-26 - Solo analysis first; paid conversation after quality and adoption

- **Decision:** Ruling (Krish, 2026-10-26): the alpha delivers one pundit's
  two-to-three-minute, sharp match analysis and opinion in their voice, without drowning the
  review in personality. Conversations between pundits are a paid expansion
  after adoption and proof that the solo experience is reliably good. This
  governs the pundits' evolution.
- **Context:** Krish found the audition casts acceptable but their delivery
  synthetic and insufficiently fluid, and their writing insufficiently useful.
  The agent proposed an immediate shared panel or a lead with a guest. Krish
  rejected that timing and clarified the staged roadmap. His distinction
  between blunt comic acquisition work and valuable product analysis remains.
- **Tradeoff:** Delay ensemble novelty and its monetisation until one voice
  earns repeat listening. A solo show must carry the insight on its own;
  dialogue cannot be used to cover weak analysis. No dissent was recorded
  against Krish's final call.
- **Reversible?** By a new founder ruling. Revisit the paid conversation phase
  when reviewed full solo shows establish reliable quality and measured
  adoption supports expansion. Thresholds are not yet defined. Recording this
  ruling authorises no spending, publication, deployment or billing activation.

### 2026-10-16 - A pilot beta for fans, a December target, one feedback inbox

- **Decision:** Three rulings (Krish, 2026-10-16), and one fact he supplied. Full Time is a B2C product for football fans, run now as a pilot beta for invited Premier League fans; it replaces the framing in `NOW.md` that it "is not sold" and exists as proof. Public release is targeted for December 2026, with written criteria for ready. Testers send feedback through one named channel, and krish@fulltime.fm is the product inbox. [`22-vision-and-beta.md`](./22-vision-and-beta.md) carries the vision, the beta, the three tester questions, and the draft December bar; Settings carries a **Send feedback** row that opens that inbox with the questions written in (`src/lib/feedback.ts`).
- **Context:** Asked whether the documentation described the product with vision and gave its current status, the review found that it did neither for this purpose. The docs carried a tagline and a contract but no direction; `NOW.md` still called Full Time proof that is not sold, ten days after the 2026-10-06 Control Center ruling that it is "a B2C monetisation experiment app, ready for pilot users"; December appeared nowhere, `product-state.json` listed a launch date as not available, and the app had no way for a listener to send feedback.
- **Tradeoff:** A date brings back the schedule pressure the 2026-08-08 decision "Launch by evidence, not date" exists to stop. The bar answers it: December holds only if the bar is met, and the bar does not move to rescue the date. The release claims none of the gates the 2026-09-04 override waived. Feedback by email is low-friction and unstructured; the three questions give it a shape the bar can read. Krish confirmed the bar's numbers the same day; they change only by founder ruling.
- **Reversible?** Yes. The date and the bar move by a new ruling recorded here. The inbox lives in one constant (`src/lib/feedback.ts`), read by Settings and the privacy page.

### 2026-09-27 - Premier League only, one match, no scroll

- **Decision:** Four rulings (Krish, 2026-09-27). Premier League teams only, across the whole product. Today shows one match at a time, says plainly which game it is, and carries one select novelty element: the six AI Pundits for that match as a rail. The app is a completely no-scroll experience. Club crests are shown from the data provider's public imagery, accepting the trademark exposure ("I accept exposure, we are just using public imagery"); the Premier League's own mark is still not used and the competition is named in text only.
- **Context:** Krish: "This whole product is supposed to be for Premier League teams only but the settings show different teams." Today was "so hard to figure out what game I'm looking at. It's just full of verbal diarrhoea and trying too hard to be cool. It just needs to show what game it is and maybe then something like one really select thing that shows its novelty. It's also supposed to be a completely no-scroll experience in this whole entire app." The daily pick had no league filter: the 2026-08-31 published show was Barcelona v Rayo Vallecano and 2026-09-03 picked Toulouse v Lille. Today's fallback ordered by publication time and widened to any match, so four of six AI Pundits opened on Tottenham v Aston Villa (19 September) while the newer Man City 5-3 Sunderland (20 September) sat in a list below.
- **Tradeoff:** A day without a finished Premier League match publishes nothing; it fails selection before any paid step, so it costs nothing. The ingest and prediction sync pull the Premier League only. The published La Liga edition stays in the database and no longer reaches Today. Today loses the model-written headline and dek, the More to play list, and the How did they do? entry, so `/receipts` has no in-app entry. Crests carry a trademark exposure the founder accepted knowingly. Legacy direct-URL routes still scroll inside the screen region until they are re-laid-out.
- **Reversible?** Yes. A league comes back through `src/lib/premier-league.ts` and the ingest, by a new founder decision; crests come out through `src/components/ClubCrest.tsx`; the frame and Today layout are layout. This entry supersedes the league-visibility part of the 2026-08-11 decision "Premier League first, staged personalization" below: there are no coming-later leagues and no league rows. The crest ruling overrides the prohibition on club crests without recorded permission in [`11-legal.md`](./11-legal.md) and [`01-brand.md`](./01-brand.md); league and broadcaster marks stay prohibited. Recorded from the code and commit record on 2026-09-27.

### 2026-09-05 - Publish the pundits that passed

- **Decision:** A daily drop publishes every AI Pundit edition that passed all of its own gates and withholds the ones that did not. A drop with no clean edition still fails.
- **Context:** Every gate is per edition. Requiring all six to clear every gate at the same moment compounded six independent standards into one, and the last full run before the change had one clean edition and five short and produced nothing (migration `20260905060000_publish_the_variants_that_passed.sql`, commit `d4bc163`).
- **Tradeoff:** On a day their own AI Pundit was withheld, a listener is offered another AI Pundit's edition, named as such. No gate was loosened.
- **Reversible?** Yes, by migration. Recorded by the docs steward on 2026-09-07 from the code and commit record.

### 2026-09-04 - Launch by founder override

- **Decision:** Launch the live beta before the external launch gates are met. Migration `20260904120000_founder_launch_override.sql` records the override gate snapshot and the waived gates; [`19-release-state.md`](./19-release-state.md) lists them.
- **Context:** Live readback on 2026-09-04 showed the ingest healthy and the six-variant workflow never admitted past its flag check (commit `8928687`).
- **Tradeoff:** Editorial, voice, rights, rehearsal, forecast, legal, and accessibility sign-offs become open work after launch rather than conditions of it. The automated evidence, harness, transcript, audio, and publication checks stay enforced on every edition.
- **Reversible?** Yes: set release state to `paused` and turn the publication flags off ([`06-ops.md`](./06-ops.md), Rollback). This entry overrides the 2026-08-08 decision "Launch by evidence, not date" below, which is kept as the record of the standard the product is still held to. Recorded by the docs steward on 2026-09-07.

### 2026-08-10 - One documentation hierarchy

- **Decision:** Product doctrine, implemented system, and release state are the three governing documents. Historical plans cannot override them.
- **Context:** Old role guides carried contradictory legacy instructions under warning banners.
- **Tradeoff:** Historical detail is summarized rather than repeated throughout current docs.
- **Reversible?** Yes, but multiple competing truth sources are prohibited.

### 2026-08-08 - Six minds, not six voices

- **Decision:** One evidence base produces six separate theses, scripts, humour systems, performances, and prediction ledgers.
- **Context:** Presentation-only personas could not deliver meaningful choice or product differentiation.
- **Tradeoff:** Sixfold editorial and narration cost, plus a much larger evaluation burden.
- **Reversible?** Technically, but it would remove the core proposition.

### 2026-08-08 - Prediction and accountability as proof

- **Decision:** Register forecasts before kickoff and publish immutable receipts, including wrong calls.
- **Context:** Retrospective punditry can explain any result after the fact.
- **Tradeoff:** Public mistakes and an ongoing calibration obligation.
- **Reversible?** No without breaking trust in the record.

### 2026-08-08 - Launch by evidence, not date

- **Decision:** No public date until every editorial, narration, forecast, operational, legal, accessibility, and human gate passes.
- **Context:** Safe but generic output is not a launchable product.
- **Tradeoff:** Longer private verification and no schedule-based pressure release.
- **Reversible?** Only through a new founder decision that accepts the identified risk.
- **Overridden:** 2026-09-04, by the founder decision recorded above. The standard itself is unchanged and lives in [`00-product.md`](./00-product.md).

### 2026-08-08 - Free pundit choice and billing off

- **Decision:** All six pundits are free during pre-launch; new checkout and Pro claims are disabled.
- **Context:** Persona quality and choice need broad evaluation, while the paid value proposition is not approved.
- **Tradeoff:** No near-term subscription revenue.
- **Reversible?** Yes, after a separate post-readiness product and legal decision.

Older June and July plans are retained in [`14-build-plan.md`](./14-build-plan.md) and [`15-access-and-waitlist-plan.md`](./15-access-and-waitlist-plan.md) as historical records.

### 2026-08-11 - AI-native, player-first product

- **Decision:** Full Time should feel valuable because it is AI. Today opens on the playable show, and the six public products are called AI Pundits.
- **Context:** The prior surface felt like a serious product-marketing page and too closely resembled a conventional human podcast.
- **Tradeoff:** The product must visibly own synthetic production while keeping the factual and rights boundary unusually strict.
- **Reversible?** The layout is reversible. The AI-native positioning is current product doctrine.

### 2026-08-11 - Three-tab shell

- **Decision:** Public navigation contains Today, Teams, and Settings. `/feed` redirects to Today, and the track record remains unlisted.
- **Context:** Feed and Receipts duplicated or distracted from the player-first experience.
- **Tradeoff:** Archive, RSS, and track-record discovery depend on contextual links instead of permanent tabs.
- **Reversible?** Yes, if observed demand later earns another destination.

### 2026-08-11 - Premier League first, staged personalization

- **Decision:** The intended beta is Premier League first. Other leagues appear as coming later. Saved teams may affect approved ordering only when exact metadata supports it; personal show generation is deferred.
- **Context:** Broad league choice implied coverage and personalization the pipeline could not yet approve.
- **Tradeoff:** Narrower beta scope and preserved but hidden non-Premier-League follows.
- **Reversible?** Yes, after data, evaluation, and production coverage expand.
- **Overridden:** in part, 2026-09-27, by the Premier League only decision above. Other leagues no longer appear as coming later; Teams shows the Premier League clubs alone. Preserved non-Premier-League follows and staged personalization stand.

### 2026-08-11 - Quiet accountability

- **Decision:** Accountability appears as `How did they do?` only for settled records. No user predictions, odds, betting actions, or open pre-match calls belong in the primary product.
- **Context:** The old receipt ledger read like a betting or performance dashboard and pulled focus from listening.
- **Tradeoff:** Less visible forecasting detail and fewer filters until enough settled records exist.
- **Reversible?** The presentation is reversible. The no-betting boundary is not. The direct `/receipts` route remains to be replaced.
