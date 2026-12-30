# Route map

- **Status:** Current
- **Owner:** Engineering
- **Purpose:** Explain TanStack Start file routing and identify the exact public, compatibility, crawler, and operator surfaces.
- **Last reviewed:** 2026-12-26

TanStack Start generates routes from files in this directory. Do not create `src/pages`, `app`, or a second root layout. [`__root.tsx`](./__root.tsx) owns the document shell, the no-scroll frame, Today/You're on/Teams/Settings navigation, providers, shared player, and error boundaries. Never edit generated `routeTree.gen.ts`.

## File naming

| File pattern       | URL shape                         |
| ------------------------------------ | -------------------------------------------------------------------------------------- |
| `index.tsx`        | `/`                               |
| `episode.$id.tsx`  | `/episode/:id`                    |
| `feed[.]rss.ts`    | `/feed.rss`                       |
| `llms[.]txt.ts`    | `/llms.txt`                       |
| `sitemap[.]xml.ts` | `/sitemap.xml`                    |
| `answers.index.tsx`| `/answers/` (served at `/answers`)|
| `files/$.tsx`      | `/files/*`, read from `_splat`    |
| `_layout.tsx`      | Pathless layout with `<Outlet />` |
| `__root.tsx`       | Global document and shell         |

Use a bare `$` for a dynamic segment. Square brackets escape a literal character.

## Public navigation

Only four destinations appear in the app shell:

| Label    | URL          | File            | Current purpose                                                                                                                                                            |
| -------- | ------------ | --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Today    | `/`          | `index.tsx`     | One Premier League match at a time: competition and date with earlier and later chevrons, crests and score, the six AI Pundits as a rail, the player, written show and proof |
| You're on | `/youre-on` | `youre-on.tsx` | A call made on the fan's own device: Sam's call, a call of your own as a video, and the host's result from the league table |
| Teams    | `/following` | `following.tsx` | Follow Premier League clubs. A partial list or an older season is labelled.                                                                                              |
| Settings | `/settings`  | `settings.tsx`  | AI Pundit picker, account, recap, feedback, eligible billing management, AI disclosure and legal links                      |

The route remains `/following` to preserve stored links and compatibility. The user-facing label is Teams. Guest follows stay on the device and signing in leaves the account list alone. Signed-in saves use an explicit state and readback through `setFollow`. A failed read blocks changes to that account until Retry succeeds. A failed save retains the prior state and offers the same intent again. The four tabs use the existing desktop header on short landscape phones to keep the player and clubs reachable.

The app is a completely no-scroll experience (Ruling, Krish, 2026-09-27). The document never scrolls: `__root.tsx` holds the header, the screen region (`#screen`), the mini player, and the tab bar in normal flow inside the `app-frame` utility (100dvh, with a 100vh fallback, in `src/styles.css`). `#screen` scrolls only as a last resort, for legal text or zoom. Off Today, the mini player names the match once a listener requests playback. It can pause a pending start or retry a failed stream. Silently preloading a different edition never opens it. The speed button on Today opens the same player dialog as the mini player. The dialog keeps focus until closed, supports a one-second keyboard seek, 15-second skips and speed changes, and returns focus to its opener. Opening the dialog before Play is silent. A new match arriving during that choice waits in the background. On short landscape screens the score and player sit beside the AI Pundits and proof. At larger text sizes the date and score wrap. Legacy direct-URL routes (`/receipts`, `/archive`, `/episode/:id`, `/pro`, `/waitlist`, and the legal pages) were not re-laid-out and scroll inside the screen region.

Signing in also leaves the account’s AI Pundit preference alone. If there is no saved account choice, Settings lets the listener save the current device pick by choosing it again. The row shows Saved only after a confirmed response. Its options grow with their descriptions and scroll within the picker at larger text sizes.

Club buttons and the Settings AI Pundit picker take their accessible names from the visible text in reading order. The club crest and initials are decorative. Selection is announced by the pressed state. Keep the picker action separate from its name so a spoken command can use the words on screen.

The proof and AI Pundit drawers move focus inside on opening. Tab and Shift+Tab stay in the drawer. Escape returns to the trigger when it still exists. A reduced-motion preference disables layout transitions, including across a landscape resize.

Read opens the released display script in a dialog. It names the date, match, AI Pundit and synthetic voice. With no written version the button says About, and the dialog explains the omission. Neither plays audio or records a listen. Share opens the phone's own share menu with a link to that exact show, or copies the link where there is no such menu. The dialog controls the same player as Today. A newer match waits while the listener reads or checks the proof. If that match has no proof, closing the old proof returns keyboard focus to the adjacent playback controls.

If JavaScript is off and the server supplied a released recording, the opening page offers browser audio controls, a direct link to the same file and the released script where available. These controls do not send receipts or look up a preference. An open copy cannot observe later corrections. New requests for reviewed media still go through the release check. A missing or slow script exposes a reload link after twelve seconds. It preserves the match and AI Pundit in the address. WebKit can remember a failed preload across a reload. Only on a deliberate retry, a small inline handler refreshes the headers of up to twelve local script assets. It sends no credentials or referrer and allows 900 ms for the requests. If the app attaches in the meantime, the retry stands down. If inline scripts are blocked the normal link still works. The listener can also open the exact recording directly when it came with the page.

### Coming back to Today

A starting or playing edition keeps its controls on return from another tab. Back and Forward restore the requested match and voice. If the linked choice differs from an active recording, Today explains how to pause and open the link. A deliberate switch within this visit still takes priority. Leaving Today discards a silent preload. Cancelling an unstarted play away from Today also releases its source and system metadata. The saved choice and any earlier bookmark survive. On a fresh visit, finished, paused, failed and silent selections yield to the requested match and saved AI Pundit. A paused daily recording keeps its place for up to seven days. On return after that, clear the saved position and paused player, even if there is no newer match or the refresh fails. The live screen keeps an in-progress listen during a date change. Once it finishes, a newer match can appear without starting audio. A deliberate step back through the archive survives a refresh of the same list.

The initial Today document may contain one already-public projection. The server waits up to 450 ms for the database reads, cancels them on timeout, and falls back to the normal browser query. A shared link and a validated voice cookie are hints for that first view. Account preferences are fetched in the browser. Do not personalise the server query with an account, put account parameters in the loader key or cache the HTML. A server can group simultaneous opens of the latest match for one AI Pundit and London coverage day for five milliseconds before reading the database. As soon as that read begins, a new caller gets a fresh publication check. The public JSON and RSS endpoints follow the same rule, including for conditional requests. See `src/lib/api/today-opening.server.ts`.

The public query asks for up to twelve published dates plus room for today’s explicit off day. It includes only the voice metadata needed to check playable releases. In parallel a separate server request maps the same published dates to sealed matches. Restrict the result to public parents and children, then display up to eight dates. For a deep link outside the first window, repeat the lookup for that exact ID. If the list takes over one second, start that lookup in parallel. Check the chosen recording and parent again in one public read before retrieving the script’s supporting details. If the recording vanished between reads, discard the list and redo selection once. A second disagreement returns a retryable 503. Both attempts share a 13.5 second budget inside the browser’s 15 second timeout. The shorter opening HTML deadline still applies. Only the selected script and its public proof can enter the opening response. Keep the service projection, unpublished voices and internal pack IDs off the client.

Today refreshes on the London date change. Before the player holds a daily recording, it refreshes the visible match and evidence every five minutes. This includes days without a current edition. A missing direct link waits for an explicit retry. A failed background check keeps the last usable show and offers Retry. On the newest archived match, the date doubles as a manual refresh control. Explicit match links stay on their requested match. If it cannot be opened, the listener can check again or choose the latest show. A missing requested AI Pundit is explained on that same match. A manual check on an empty day reports the result and returns keyboard focus to Play if a recording arrives. A successful profile retry restores the account pick. Returning to a tab under the same account keeps pending club and voice choices intact.

Switching matches or AI Pundits checks that exact edition again. A confirmed unavailable voice drops out of the current choices. Retry checks immediately, even after an earlier refusal. The original show and the saved pick stay in place until a new recording is ready. Resume and Replay keep any availability check in progress. A preloaded bookmark still offers Resume in both players.

While the player holds a daily recording, the visible tab checks availability every minute, including when paused, ready to replay or prepared for a switch. A successful Today refresh updates proof for that recording even in an open drawer. When the recording no longer appears or the list fails to load, recheck the exact match and voice. Continue the one-minute check through a failed request. Only a direct `404` with `code=variant_unavailable` clears the matching recording and system metadata. An inconclusive check leaves the player usable. The mini player on Teams or Settings also checks on stale returns. A confirmed removal replaces it with a message. If focus was inside the player, it moves to Dismiss and then back to the screen. A listener editing a different control keeps focus there. The offline fixture skips release checks.

A returning email link may carry a bearer session in its URL fragment. The browser removes this fragment from the original history entry before starting the router. It gives the credentials to Supabase for validation and waits for the result before using account data. A failed, expired or incomplete grant opens the email form again with an explanation and a fixed local destination. It sends no new email. Analytics remain suppressed on the callback document. Test with local credentials and a private browser. Never paste a real link into a ticket or keep it in a trace.

## Other product routes

| URL                    | File                       | Current state                                                           |
| ------------------------------------------------------- | ------------------------------------------ | ----------------------------------------------------------- |
| `/feed`          | `feed.tsx`          | Redirects to Today; no standalone Feed page                                                      |
| `/receipts`      | `receipts.tsx`      | Unlisted settled results. A shared `?pundit=<id>&receipt=<uuid>` selects one call without changing the saved AI Pundit. |
| `/episode/:id`   | `episode.$id.tsx` | Labelled, released Premier League archive recap. An unavailable score stays unknown. Recheck a visible recap or mini player every minute, including while paused. The player keeps checking when the recap page fails to load. A confirmed hold clears audio and metadata. Published text can remain without audio. |
| `/archive` | `archive.tsx` | Search up to 200 recent finished Premier League matches after signing in. This tab keeps one search and link per visit for the same account. Browser Back and the recap’s Back to Archive link restore the original entry and focus the recording, or the search if it disappears. Directly opened recaps retain Back to Today. The filter stays out of links. The old `ENABLE_LEGACY_DAILY_DROP` switch remains off. |
| `/auth`          | `auth.tsx`          | Optional email sign-in with a fixed set of return paths                                                               |
| `/waitlist`      | `waitlist.tsx`      | One launch email after sign-in and explicit confirmation. Opening a saved link never joins.                                                                         |
| `/pro`           | `pro.tsx`           | Manage linked billing separately from paid access. New checkout stays off.                             |
| `/legal/privacy` | `legal.privacy.tsx` | Public privacy notice                                                                            |
| `/legal/terms`   | `legal.terms.tsx`   | Public terms notice                                                                              |
| `/answers`       | `answers.index.tsx` | Answer hub index; public and indexable, deliberately not in the shell navigation ([`docs/23-answer-hub.md`](../../docs/23-answer-hub.md)) |
| `/answers/:slug` | `answers.$slug.tsx` | One answer-hub post from `src/content/answers/posts/<slug>.ts`, with Article, FAQPage and BreadcrumbList JSON-LD |

## Crawler and distribution routes

| URL                    | File                       | Current state                                                           |
| ------------------------------------------------------- | ------------------------------------------ | ----------------------------------------------------------- |
| `/api/public/feed.rss` | `api/public/feed[.]rss.ts` | Canonical Reporter RSS feed                                             |
| `/cards/:id/:file` | `cards.$id.$file.ts` | The picture a shared show link previews, drawn on request for a public show; nothing is stored |
| `/llms.txt` | `llms[.]txt.ts` | Product orientation, answer hub and recent playable archive entries from the shared release filter |
| `/sitemap.xml` | `sitemap[.]xml.ts` | Indexable routes, the answer hub and released playable archive pages |
| `/llms-full.txt`       | `llms-full[.]txt.ts`       | `llms.txt` orientation plus every answer-hub post in full; static       |
| `/answers/feed.xml`    | `answers.feed[.]xml.ts`    | Atom feed of the answer hub, newest first; static                       |
| `/answers.md`          | `answers[.]md.ts`          | Markdown copy of `/answers`: the same words in the same order, `text/markdown`, canonical to the page; not in the sitemap |
| `/answers/{$slug}.md`  | `answers.{$slug}[.]md.ts`  | Markdown copy of each answer post, built by `answerMarkdown()` from the same post file; a test proves its words equal the rendered page |
| `/robots.txt`          | `public/robots.txt`        | Crawler rules and sitemap pointer                                       |

## Public AI Pundit API

The reader sends the released `display_script` and licensed proof cards. Voice directions, the provider transcription and the writer’s notes are excluded from Today, the opening HTML and direct variants. The old response keys remain with empty values (`performance_plan: []`, `transcript: null`, `thesis: {}`). Check consumers outside this repository before promotion. Claim selection stays on the server. This change does not restrict direct database access.

Today, direct variants and Reporter RSS recheck the origin before reusing an HTTP response. The origin returns an ETag and only sends 304 after confirming the current release and matching the response body. Failures and withdrawn variants cannot return 304. Simultaneous arrivals for the same endpoint, London coverage date, match and voice can share a read only before the first query starts. No result is kept. The app still uses its own one-minute refresh for a visible listen.

| Method and URL                                          | File                                       | Response job                                                |
| ------------------------------------------------------- | ------------------------------------------ | ----------------------------------------------------------- |
| `GET /api/public/pundits`                               | `api/public/pundits.ts`                    | Six versioned AI Pundit specs with public fields            |
| `GET /api/public/drops/today?pundit=<id>[&drop=<uuid>]` | `api/public/drops.today.ts`                | Current variant, or `latest`: the newest Premier League match's edition (or the `drop` parameter's match), by the requested AI Pundit, else the canonical one, else the first that published; match/team IDs, fixture with crests, proof cards, and `matches` (the eight newest eligible games plus an older requested match when available). A valid missing `drop` returns neither `variant` nor `latest`. The public list remains available. `recent` is removed |
| `GET HEAD /api/public/media/:id/:pundit/:file` | `api/public/media.$id.$pundit.$file.ts` | Released audio and artwork for the exact revision, with single byte ranges and no storage credentials |
| `GET /api/public/drops/:id/variants/:pundit`            | `api/public/drops.$id.variants.$pundit.ts` | Shareable published variant with the same proof projection  |
| `GET /api/public/pundits/:id/predictions`               | `api/public/pundits.$id.predictions.ts`    | Compatibility list with open calls and probabilities. Score columns omitted by default. Uncached. A failed read returns 503. |
| `GET /api/public/pundits/:id/receipts`                  | `api/public/pundits.$id.receipts.ts`       | No-store list of checked results. Accepts one receipt ID or one numeric offset. |
| `GET /api/profile/pundit` | `api/profile/pundit.ts` | Private, uncached preference. Verified account, then signed device cookie. No profile mutation. |
| `PUT /api/profile/pundit`                               | `api/profile/pundit.ts`                    | Explicit choice in a signed device cookie, plus a checked write for a signed-in account        |
| `POST /api/stripe/webhook`                              | `api/stripe/webhook.ts`                    | Existing billing state synchronization                      |

The direct variant path returns `400` for an unknown voice or malformed drop ID and `404` for a missing published variant. On the Today endpoint an unrecognised `pundit` defaults to The Reporter and a malformed `drop` is ignored. A valid `drop` that is unavailable leaves both `variant` and `latest` empty. Today offers the newest match separately and waits for the listener to choose it. An unavailable Today, direct edition or podcast read returns `503`. An empty catalogue still returns valid RSS. Today and direct links check released parent and child together, including dates and media metadata. A match keeps one identity across sealed repairs. A conflicting match or confirmed outside league is ineligible. Direct links use the same September 2026 boundary as Today when the match cannot be verified. The Reporter feed checks all listed matches together and keeps the day of coverage separate from publication. See [public edition contract](../../docs/18-world-class-pundit-system.md).

## Protected operator API

| Endpoint                             | Purpose                                                                                |
| ------------------------------------ | -------------------------------------------------------------------------------------- |
| `/api/public/cron/ingest`            | Scheduled GET defaults to yesterday in London. It then refills up to five missed match days, storing facts only, and leaves alone any day whose show is published. A recovery POST requires `date` in the query, optional `season` and an empty body or `{}`. Score observations precede detail writes. Stop on a hold or unconfirmed `ledgerConfirmed`, even after score recovery. |
| `/api/public/cron/daily-drop`        | Disabled legacy recovery generator                                                     |
| `/api/public/share-count`            | Records a first visit, first finish or new share link. Switched off: answers 404 without reading the request (`docs/29-share-count.md`) |
| `/api/internal/daily-rehearsal`      | One scheduled claim per day and mode. Manual POST needs a completed London date. Repeated options reuse the attempt unless a fresh token is supplied.                                                           |
| `/api/internal/preflight`            | Checks the requested voices, providers, release, match and existing evidence on that date. No dispatch                             |
| `/api/internal/evidence-intake`      | Authenticated read-only verification of Drive evidence through the product match loader |
| `/api/internal/judge-calibration`    | Score scripts of known quality against the live judges, to check the publication bar   |
| `/api/internal/gaffer-adversarial`   | V15 Gaffer text test: 40 adversarial questions, counts and cost only, capped at $0.25    |
| `POST /api/internal/publish-drop` | Exact JSON drop, revision and listening decision IDs. Service rechecks staged editions and confirms the publication receipt. See [operations](../../docs/06-ops.md#review-and-release). |
| `/api/internal/rehearsal`            | Private six-script rehearsal. One attempt per match unless a new token is supplied. Shared lock, spend receipt, no narration.                                                       |
| `/api/internal/produce-variant`      | Narration, mastering and share card for one AI Pundit edition (called by the workflow) |
| `/api/internal/predictions-register` | Pre-kickoff registration                                                               |
| `/api/internal/forecast-train`       | Held-out forecast training                                                             |
| `/api/internal/evaluation-corpus`    | Initial evaluation set only. Any existing selection stops work.                        |
| `/api/internal/evaluation-run`       | Private evaluation of missing current scripts on approved matches                       |
| `/api/internal/release-readiness`    | GET survey. POST records a private check for the deployed revision only                 |
| `/api/internal/share-week`           | `?start=YYYY-MM-DD` returns the weekly shared-link count for seven finished London days. A week not fully covered is missing, never zero |

Internal and cron handlers use the shared timing-safe bearer validator. The release, evaluation, training and rehearsal features also have explicit controls. See [Operations](../../docs/06-ops.md).

## Known route gaps

- The `/receipts` view uses `/api/public/pundits/:id/receipts`. Each page checks up to 25 original records. `X-Results-More` and `X-Results-Withheld` distinguish additional pages and held records from a genuine empty history. A missing ID cannot select another result. Today has no entry. The legacy predictions endpoint still needs a separate access decision before activation.
- Longer direct pages (`/receipts`, `/archive`, `/episode/:id`, `/pro`, `/waitlist` and the legal pages) can scroll inside the screen region.
- The account and legal copy reflects the free beta. Privacy and terms still need counsel review.

Record a gap in `docs/product-state.json` until code and live readback close it.

## Route checklist

For a new or changed page:

- keep Today, You're on, Teams, Settings as the only shell navigation unless doctrine changes;
- use AI Pundit in user-facing copy;
- add accurate title, description, canonical, and social metadata;
- provide loading, empty, unavailable, error, and recovery states;
- preserve keyboard access, focus restoration, 44-pixel targets, pinch zoom, safe areas, reduced motion, contrast, and natural text wrapping;
- keep privileged data in server code;
- update this map, `docs/product-state.json`, and the owning guide.

For a new or changed endpoint:

- validate method, path, query, and body;
- authenticate before privileged reads or writes;
- return the smallest public projection;
- make retried writes idempotent;
- return an explicit non-2xx response for disabled, missing, or quarantined work;
- add a focused test and documentation update.
