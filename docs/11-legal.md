# 11 - Legal and privacy posture

- **Status:** Current operating posture; final launch requires qualified counsel
- **Owner:** Founder and legal
- **Purpose:** Record data, rights, disclosure, billing, processor, and incident requirements.
- **Last reviewed:** 2026-12-28

> This document is an internal operating record, not legal advice.

The product inbox is krish@fulltime.fm (Ruling, Krish, 2026-10-16). The privacy page names it for deletion requests and says that a feedback email keeps the sender's address and message so we can reply (`src/routes/legal.privacy.tsx`). Open marketing waits on the PostHog and Google Analytics consent items below ([`22-vision-and-beta.md`](./22-vision-and-beta.md)).

## Launch rule

Public launch and new billing remain blocked until legal, privacy, consumer, accessibility, data-rights, voice-rights, and research-rights sign-offs are recorded against the exact release revision.

The public pages are:

- `/legal/privacy`
- `/legal/terms`

Any change to collection, retention, processors, billing, rights, or disclosure updates this document and the public pages in the same release.

## Local account corrections · 22 December 2026

The revised notices describe the beta, guest storage, account choices, the launch email and existing billing. They are live on the site. Counsel has not signed them off. No sign-off or change in the production privacy posture is implied. The header skips both analytics loaders on documents returning sign-in tokens, errors or checkout session IDs. This addresses a specific disclosure risk. The consent, retention and processor work below remains open.

The account link restores sign-in. A separate button records consent to the launch note. A failed status check offers Retry. A confirmed member can still see confirmation without a queue position when the count cannot be verified. An existing browser subscription can be removed while the legacy recap sender is paused. Settings displays only the active account’s own subscription for this endpoint. Preserve the configured deletion and withdrawal contact.

## Analytics consent banner · 26 December 2026

Ruling (Krish, 2026-12-26): put the banner live before counsel has checked it. No counsel has reviewed the wording or answered the questions below, so the consent item stays open and this is not a sign-off. Counsel's changes go in when they arrive.

What it does:

- Google Analytics and PostHog load only after a yes. No answer counts as a no. Events before a yes are dropped, not saved up.
- The server draws the question, so the page does not move when it appears. A small script in the head reads only whether an answer is stored and hides the question if one is; it loads nothing.
- The question sits at the foot of the screen and does not cover the player. The two buttons look the same, and shows play either way.
- The Privacy page shows the current answer and changes it. A no stops both services on that page and removes their cookies and storage from the device.
- The answer is kept on the device only (`full-time:analytics-consent`), so each browser asks once.

The wording for counsel to check is in `src/components/ConsentBanner.tsx` and the analytics paragraph of `src/routes/legal.privacy.tsx`.

Questions for counsel:

1. Is one question enough for both services, or does each need its own?
2. Does the wording say enough about who receives the data and that it goes to the United States?
3. How long does an answer last before we ask again?
4. Is a signed-in listener's play record, which we use to count returns, covered by this answer? The banner does not change it.
5. Are the choices we store on the device without asking (teams, AI Pundit, place in a show, and this answer) all exempt?
6. Must we record that someone said yes? Today nothing leaves the device.
7. May cookies set before the banner ships stay on the device of someone who does not answer? They are not read, but only a no removes them.

## You're on · 28 December 2026

Ruling (Krish, 2026-12-28): "get this feature live in a separate tab on the fulltime app". No counsel has reviewed it.

The browser asks for the microphone only when a fan presses to record. The recordings, the names and the typed words stay on the fan's device: the call in progress is kept in the browser's own storage (`full-time-calls`) until the fan deletes it, and a friend's voice note is never kept once the page closes. The video leaves only through the phone's own share sheet, to an app the fan chooses. The server is asked for one thing, a club's line of the league table (`src/lib/api/call.functions.ts`). `tests/youre-on.local.mjs` fails if anything else is sent. PostHog's automatic recording of button text is switched off on this screen (`ph-no-capture`), because a button there can carry a friend's name; only the events in the [growth guide](./09-growth.md) are sent, and only after a yes.

So Full Time does not receive or hold a voice, and one fan's words do not reach another fan through Full Time. A link that lets a friend listen and answer on fulltime.fm would change both. It needs Krish's decision and counsel first.

Questions for counsel:

1. A fan adds a friend's voice note on their own device. Is the line that says to ask first enough?
2. The Privacy page asks for adults only and nothing checks an age. Is that enough while no recording reaches us?
3. The video carries friends' first names, typed by the fan who sends it. Does anything more need saying?
4. The Terms do not mention You're on. Do they need to?

The voices of Sam, Priya and the host are made by a computer, from computer-made samples. The page says so, and `public/licenses/youre-on-voices.txt` carries the credits.

## Data inventory

| Data                           | Purpose                                | Default retention posture                                               |
| ------------------------------ | -------------------------------------- | ----------------------------------------------------------------------- |
| Email and auth identifiers     | Account and magic-link sign-in         | Until verified deletion request                                         |
| Optional display name          | Profile                                | Until deletion                                                          |
| AI Pundit preference           | Personalization                        | Local device; synced profile when signed in                             |
| Follows                        | Remember selected clubs               | Until deletion                                                          |
| Last archive filter, recording ID, account ID and history key | Return to the selected recording | A single tab session. Clear on sign-out, owner change or clearing the search. |
| Push endpoint and keys         | Opt-in notification delivery           | Until unsubscribe or deletion                                           |
| Waitlist/launch-note record    | Launch communication and attribution   | Until fulfilled, withdrawn, or deleted                                  |
| Listen and completion events   | Product reliability and usage analysis | Define and publish a bounded retention period before launch             |
| Prediction and receipt records | Public accountability                  | Retained as editorial records; remove personal linkage where applicable |
| Stripe identifiers and status  | Existing billing management            | Legal/accounting period, then deletion or minimization                  |
| PostHog identifiers and events | Product analytics                      | Confirm project region, consent mode, and retention before launch       |
| Google Analytics page views    | Web traffic and acquisition analytics  | Confirm consent mode and data retention setting                         |
| You're on recordings, names and typed words | Make the fan's own video on their device | Never received. The fan's device keeps one call until they delete it |
| Support correspondence         | Resolve requests and incidents         | Define category-specific retention before launch                        |
| Beta feedback email            | Read and reply to tester feedback      | Keep only to read and reply; set a retention period before open marketing |

Do not collect card data, contacts, microphone audio, camera, precise location, or cross-site profiles in the current product.

## Privacy actions before launch

- document controller identity and contact route (named on 2026-10-19: the privacy page says Mindmaker LLC and Mindmaker Ltd are responsible and gives krish@fulltime.fm; no controller split, company numbers or registered addresses are published yet);
- confirm UK/EU legal bases and consent behavior with counsel;
- configure and record PostHog region, retention, cookie behavior, and opt-out;
- configure and record Google Analytics consent mode, retention, and cookie behavior (tag `G-W2QL8RKFJ1`, introduced 2026-09-27, with the local callback exception above);
- document international transfers and processor agreements;
- publish deletion, access, correction, portability, and objection procedures;
- test account export and deletion end to end;
- define backup and log deletion behavior;
- minimize support and analytics payloads;
- complete accessibility and age/audience review.

## Rights posture

Full Time may use only data, research, voices, and assets covered by a recorded permission, license, or counsel-approved legal basis.

### Free-to-access sources, from 2026-09-21

Ruling (Krish, 2026-09-21): ingest the free-to-access analytics tier for production evidence, accepting the rights exposure. The recommendation was against it and is recorded here rather than relitigated.

What that means in plain terms. These sources are free to read and were never licensed for reuse. No permission was sought or granted for automated collection or commercial use, and at least one of them states that its data is for private individuals and not for commercial or AI products using automated collection. The founder override of 2026-09-04 waived the data-rights sign-off; it did not close it, and this keeps it open by choice rather than by backlog.

The record stays honest about that. Every such source carries `basis: "unlicensed"` with its restriction written out in full, and no `research_sources` row will claim a permission nobody granted. A fabricated audit record would cost more than the data is worth, because the audit trail is the whole basis of this product's editorial claim.

Two consequences follow in the code rather than only here:

- a number from one of these sources enters the evidence pack as an estimate with its model named, never as a counted fact, because who may use a number and what the number is are separate questions;
- every such source is fail-soft, so nothing a listener hears depends on one being reachable, and every line derived from one is individually identifiable for removal if the posture changes.

The code in `main` since 23 December 2026 preserves the scope and risk of that decision. The listening inbox shows the model and declared basis for each supplemental expected goals source in the pack. A change of basis stops release against the old evidence. Verify the current terms and scope with legal before any broader use. An attribution or an internal database label grants no additional rights.

The product:

- uses structured match facts and original prose;
- records provenance and unavailable evidence;
- uses commercially licensed synthetic voices selected through full-length testing;
- preserves source permission, attribution, and expiry in `research_sources`;
- avoids living-pundit style and voice imitation;
- does not use broadcast audio, highlight footage, transcripts, league marks, or broadcaster marks without permission;
- shows club crests from the data provider's public imagery without permission, by founder ruling (below).

NotebookLM is an internal research workbench. It is not a production writer or a substitute for source rights.

### Club crests, from 2026-09-27

Ruling (Krish, 2026-09-27): show club crests from the provider's public imagery, accepting the trademark exposure. This replaces the earlier rule that no club crest is used without recorded permission.

What that means in plain terms. A club crest is the club's mark. No club granted permission and none was sought. The image is API-Football's team logo, stored by the ingest as `teams.crest_url` and rendered by `src/components/ClubCrest.tsx` beside the club's name on Today and Teams. It is decorative, carries no alt text, and a crest that fails to load leaves initials where the page supplies them. `crestUrl` in `src/lib/premier-league.ts` passes only an https URL to an image tag.

What stays prohibited. League marks, the Premier League logo included, and broadcaster marks are still not used; the competition is named in text only. If the posture changes, crests are removed in one place, because every crest on screen goes through `ClubCrest`.

## AI disclosure

The user must be able to understand that:

- AI Pundit scripts are AI-generated from checked structured match data and licensed research context;
- voices are synthetic;
- automated and human quality controls can still fail;
- predictions are probabilistic, not guarantees;
- no copyrighted broadcast audio is used.

Disclosure appears in Settings and on relevant player or transcript surfaces, in the morning push body, and burned into every soundbite or opener clip ([`05-content-safety.md`](./05-content-safety.md), "User disclosure"). It is not removable through experimentation.

## Billing and consumer terms

New checkout is disabled. All six AI Pundits are free during the beta. Existing subscriber management remains available.

Before any paid offer:

- approve the exact product, included features, price, currency, renewal cadence, and taxes;
- publish subscription, cancellation, refund, and cooling-off terms;
- verify clear pre-contract information and affirmative consent;
- confirm accessible checkout and support routes;
- verify live Stripe configuration and webhooks against the release revision;
- define complaint, cancellation, failed-payment, and refund runbooks;
- separate product launch approval from billing approval.

Do not charge for roadmap items or imply that a disabled paid surface is currently available.

## Processors

Current or retained integrations include:

| Provider   | Role                                                     | Data category                                                                     |
| ---------- | -------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Supabase   | Database, auth, storage, realtime                        | Account, preference, editorial, operational, media data                           |
| Vercel     | Hosting, functions, workflow, delivery                   | Request metadata and server workloads                                             |
| Anthropic  | Script and judge generation                              | Match evidence, research concepts, persona instructions; no account PII by design |
| ElevenLabs | TTS and transcription services                           | Approved script and pronunciation context; no account PII by design               |
| Stripe     | Existing billing management and future reviewed checkout | Email, customer, subscription, and provider-held payment data                     |
| PostHog    | Product analytics                                        | Pseudonymous usage events and request metadata                                    |
| Google     | Web analytics (Google Analytics 4, gtag.js)              | Pseudonymous page views, referrer and device metadata, first-party `_ga` cookies  |
| FotMob     | Second expected-goals model, read-only, unlicensed       | No data sent; match identifiers requested. See the free-to-access note above      |

Since 2026-12-25 the app uses Ancizar Serif and Schibsted Grotesk, both under the SIL Open Font License 1.1, bundled from the `@fontsource-variable` packages and served from Full Time's own origin, with each licence at `public/licenses/`. No request goes to Google Fonts or any other web-font provider, so there is no font processor to list. The share image of a show is drawn on the server from fixed-weight copies of the same two faces stored in the code (`src/lib/pundit/share-card-fonts.ts`, which names both projects and the licence); no font file is sent with the image.

Confirm contracts, regions, retention, subprocessors, and deletion behavior before launch. The public privacy page must match reality.

## Data subject request

1. Record the request without asking for a password or token.
2. Verify identity proportionately.
3. Search auth, profile, follows, listens, push, waitlist, billing identifiers, analytics, and support records.
4. Preserve legally required financial or security records while minimizing linkage.
5. Complete the action within the applicable legal period.
6. Record the operator, scope, timestamps, exceptions, and confirmation.

Never execute deletion from an unverified email alone.

## Takedown or rights complaint

1. Acknowledge receipt without admitting liability.
2. Identify the exact variant, asset, source, voice, mark, or wording challenged.
3. Pause or quarantine the affected material when continued exposure creates risk.
4. Preserve evidence, permissions, provenance, model versions, and audit records.
5. Notify founder and counsel before a substantive response.
6. Correct the product and source records; do not silently replace history.

## Non-negotiable refusals

Full Time will not sell user data, hide synthetic-media disclosure, imitate a living pundit, remove a wrong receipt for reputation management, use unlicensed footage or transcripts, accept sponsor control of editorial conclusions, or activate billing before consumer terms are approved.
