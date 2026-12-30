# 18 - AI Pundit system

- **Status:** Current implementation map
- **Owner:** Product and engineering
- **Purpose:** Describe what the repository implements, how Today reaches the production pipeline, and where its safety controls live.
- **Last reviewed:** 2026-12-22

## Implementation state

Full Time has six solo AI Pundits and a player-first Today surface. Production was recorded as a live beta under the [September override](./19-release-state.md). Since 23 December 2026 the code has a private listening hold for the exact recording and an [independent release decision](./06-ops.md#review-and-release). The migrations it needs are live. No show made this way has been approved or released yet.

The app keeps its four tabs and one Premier League match at a time. All six solo voices are free. Each printed cover represents a different reading of the same match. A dimmed cover has no released edition for this match. A single available recording is named directly. The match chevrons change the fixture. The initial scoreboard uses the coverage date, with Archive and the year for older shows.

Play, pause, resume and seek work on the actual recording. A listener can read the script when available, check up to three proof cards, change speed or skip 15 seconds. Switching preloads the requested recording. On success it starts at zero with the same play or pause intent. On failure the current recording stays available with a retry. A shared match or voice that cannot be opened gets an explanation. A confirmed withdrawal stops playback and any replacement waits for Play.

The web app keeps the tabbed frame on one screen at ordinary sizes. The screen region and longer sheets allow scrolling where needed for text size and short viewports. `/feed` redirects to Today. The Reporter RSS endpoint remains separate. See [the route guide](../src/routes/README.md) for the supported states and [product state](./product-state.json) for dated release observations.

## Public Today flow

```mermaid
flowchart TD
    O["Open Today"] --> P["Load saved AI Pundit"]
    P --> C["Request current published edition"]
    C -->|"current exists"| V["Render current edition"]
    C -->|"current missing"| L["Open newest Premier League match with a show, requested AI Pundit else canonical"]
    C -->|"nothing exists"| E["Honest empty state"]
    V --> A["Play real audio"]
    L --> A
    V --> Q["Show me why"]
    Q --> R["Licensed claim + sealed evidence + boundary"]
    A --> S["Choose another AI Pundit or match"]
    S --> T["Preload requested edition"]
    T -->|"success"| U["Commit, save, restart at zero"]
    T -->|"failure"| K["Keep old edition and offer retry"]
```

Key code:

| Concern                                                     | Canonical path                                                      |
| ----------------------------------------------------------- | ------------------------------------------------------------------- |
| Today route and data state                                  | `src/routes/index.tsx`                                              |
| Match line, scoreboard, AI Pundit rail, player, proof sheet | `src/components/TodayShowPlayer.tsx`                                |
| Real audio and transactional switching                      | `src/lib/player-store.ts`                                           |
| Current, latest, proof, fixture, and match list response    | `src/lib/api/editorial-public.server.ts`                            |
| Which AI Pundit's edition a match opens on                  | `src/lib/edition-pundit.ts`                                         |
| Premier League scope, short names, crest URLs               | `src/lib/premier-league.ts`, `src/components/ClubCrest.tsx`         |
| Edition-to-player model                                     | `src/lib/today-show-model.ts`                                       |
| Public AI Pundit copy                                       | `src/components/PersonalitySelector.tsx`                            |
| Generated visual model                                      | `src/lib/pundit-cover.ts`, `src/components/PunditCover.tsx`         |
| Public APIs                                                 | `src/routes/api/public`                                             |

## Current public response

`GET /api/public/drops/today?pundit=<id>[&drop=<uuid>]` returns:

- `coverageDate`;
- `state`: `prelaunch`, `off_day`, `variant_unavailable`, or `published`;
- the current `drop`, and the requested `variant` when today's drop is the match shown and the requested AI Pundit published for it;
- `latest`, otherwise: the edition for the newest Premier League match with a published show (or the `drop` parameter's own match, when it is still one Today can show), by the requested AI Pundit when they made one, else the drop's canonical AI Pundit, else the first that did (`src/lib/edition-pundit.ts`). The old fallback ordered by publication time and widened to any match, so switching AI Pundit could silently switch match;
- `matchId` and `teamIds` from the sealed evidence pack;
- `fixture`: both team names and, when the pack carries them, both scores and the competition, read from the same sealed evidence pack as the proof cards, plus both club crests from `teams.crest_url`; null rather than a half-filled fixture when either team name is missing (`fixtureFromPack`, `cb59be3`), and rendered on Today as the scoreboard. Placeholder sides "Home", "Away", and "Competition" are never rendered as a result;
- `proofCards`, capped at three;
- `matches`: Premier League matches with at least one published show, newest first by coverage date, at most eight, plus the requested older match if available. Each lists `dropId`, `coverageDate`, `fixture`, `pundits` and `canonicalPundit`. `pundits` lists who published in the fixed six-AI-Pundit order. A well-formed link to an unavailable match returns no edition. The listener can open the newest one explicitly.

Newly reviewed editions use the evidence pack recorded on the release. The internal pack ID stays off the public response. Older editions without that link use the pack named by licensed claims, falling back to the latest sealed pack (`editionPack`). The historical 31 August La Liga edition falls outside Today’s Premier League list.

The shareable variant route applies the same proof-card projection. A card needs a licensed claim and a recorded, referenced value in the sealed pack. Empty entries and duplicate lines are omitted. Zero is a recorded value. A model estimate must name its model. Equal claim counts prefer the most recent available sealed pack.

Since 23 December 2026 the code requires a released parent and edition, a completed London coverage date, a publication time no later than the request and positive audio duration and size on Today, shared links and Reporter RSS. Web playback requires HTTPS, apart from a local test bridge. Metadata validation cannot establish that an audio file plays. The separate show alarm probes the newest recording. A stale match shows Archive and the year even if a suspended tab resumes after midnight. A refresh updates navigation without replacing an active show. The test-tone marker is confined to the explicit development fixture. A failed feed read yields a non-cacheable 503 with a 60-second retry hint. A successful empty feed remains valid RSS.

Today joins the match to the sealed pack when it builds the list and again when it reads the selected voice. Conflicting fixture IDs in the list withhold that drop. A different selected fixture at read time requires a refresh. A confirmed other league is excluded on direct links and in Reporter RSS too. If the service read fails, Today retains its existing degraded behaviour for coverage from 1 September 2026, when the Premier League became the only selection. Direct links use the same boundary. These recent shows can be playable without a verified scoreboard or proof during an outage. Earlier direct links need positive league evidence.

RSS checks the league across all listed editions in one additional query. Its projection leaves out the script, transcript, performance plan and thesis. Every item identifies the coverage date, links to its own Reporter show and carries the synthetic-voice disclosure. Items are ordered by match day. An older match published late still updates the channel build time. Each item's publication timestamp stays unchanged. A failed league query returns a temporary error. An omitted item stays in the database. The read decisions here only describe the application routes.

## Generated visual model

Each AI Pundit's cover is deterministic procedural art. `coverArt` seeds a generator with `punditId|dropId` and draws that AI Pundit's motif on its own paper colour, reading the score and the clubs' colours (The Gaffer's board marks one O per goal). `PunditAvatar`, the earlier orbit-and-dot avatar, is no longer rendered.

This gives each match a fresh but stable identity without a runtime image-generation provider. `src/lib/premium-art.test.ts` verifies stable output for the same match, a new cover for a new match, each AI Pundit's paper, and that no markup is built from anything but numbers and fixed colours.

## Production pipeline

```mermaid
flowchart LR
    I["Structured match data"] --> E["Immutable evidence pack"]
    E --> C["Licensed claims"]
    C --> T["Six independent theses"]
    T --> S["Six complete scripts"]
    S --> H["Hard gates and independent judges"]
    H --> P["Performance plans"]
    P --> A["Narration and asset gates"]
    A --> B["Private recording held for review"]
    B --> Q["Evidence, rights and editorial checks plus full founder listen"]
    Q --> X["Authorise the exact editions and recheck stored media"]
    X --> W["Today and Reporter RSS"]
    I --> R["Separate forecast registration and settlement controls"]
```

| Concern                           | Canonical path                                                                 |
| --------------------------------- | ------------------------------------------------------------------------------ |
| Types and contracts               | `src/lib/pundit/types.ts`                                                      |
| Internal AI Pundit specifications | `src/lib/pundit/specs.ts`                                                      |
| Evidence and claims               | `src/lib/pundit/evidence.ts`, `claim-lab.ts`                                   |
| Generation and judges             | `pundit-generator.server.ts`, `harness.ts`, `dimensions.ts`                    |
| Performance and narration         | `performance.ts`, `src/lib/api/narration.server.ts`                            |
| Audio and assets                  | `audio-mastering.server.ts`, `asset-storage.server.ts`, `share-card.server.ts` |
| Forecasts and registered claims   | `forecast.ts`, `prediction-orchestrator.server.ts`                             |
| Daily orchestration               | `daily-orchestrator.server.ts`, `variant-production.server.ts`                 |
| Release evaluation                | `release-readiness.server.ts`                                                  |
| Durable workflow                  | `src/workflows/daily-pundit.ts`, `daily-pundit.steps.ts`                       |
| Publication decision | `promise-checks.server.ts`, `reviewed-publication.server.ts` and `20261222112000_reviewed_publication.sql` |
| Cost, stub, preflight, calibration | `model-cost.ts`, `model-stub.server.ts`, `preflight.ts`, `judge-calibration.server.ts` |

Selection and ingest are Premier League only (Ruling, Krish, 2026-09-27). `selectFeatureMatch` ranks finished fixtures for the London date and checks each timeline and score before spending. An explicit `matchId` skips ranking and still requires eligibility. Publication needs agreement from the second feed. A dispute blocks even private work. A recorded discrepancy can hold a previously released day and its legacy clips. See [match intake and recovery](./06-ops.md#match-intake-and-recovery).

## Safety switches

```text
VITE_PRELAUNCH_MODE=true
PRELAUNCH_MODE=true
VITE_BILLING_ENABLED=false
BILLING_ENABLED=false
ENABLE_PRIVATE_REHEARSALS=false
ENABLE_LEGACY_DAILY_DROP=false
PUNDIT_PUBLICATION_ENABLED=false
PUBLIC_FORECAST_SCORES_ENABLED=false
ENABLE_FORECAST_TRAINING=false
ENABLE_PREDICTION_REGISTRATION=false
ENABLE_EVALUATION_RUNS=false
ENABLE_RELEASE_SNAPSHOT_WRITE=false
```

Missing flags deny work. Checkout needs pre-launch explicitly false and both billing flags true. Each production capability has its own server flag. The block above is the `.env.example` default; the production baseline since the override is in [`06-ops.md`](./06-ops.md).

## Current secondary-surface gaps

### Teams

`getPremierLeagueClubs` uses a complete current-season table when available, then checks this season's fixtures and finally the previous season. Teams labels previous-season or incomplete coverage. Device and account choices are separate. Existing follows outside the current list stay in storage and out of the count. Teams do not change the match offered on Today.

### Track record

Today has no track-record link. The unlisted `/receipts` page calls `/api/public/pundits/:id/receipts` and checks locked, settled calls against the result before displaying them. A shared link can select an older call. Direct reads of the underlying table have been limited to settled calls since 27 December 2026. The older `/predictions` endpoint still exposes more. Keep registration, training and public scoring off pending the [separate access decision](./06-ops.md#raw-forecast-access).

### Settings

A listener can choose an AI Pundit, sign in by email, inspect recap availability, send feedback or read the AI disclosure and legal drafts. Existing linked billing accounts can reach management even when Pro access has ended. New checkout stays off.

## Schedules

[`vercel.ts`](../vercel.ts) schedules:

| UTC             | Endpoint                             | Responsibility                                        |
| --------------- | ------------------------------------ | ----------------------------------------------------- |
| 00:15           | `/api/public/cron/ingest`            | Premier League ingest and settlement                  |
| 04:45           | `/api/internal/daily-rehearsal`      | Durable workflow, private rehearsal or listening hold |
| 06:30 and 16:30 | `/api/internal/predictions-register` | Pre-kickoff registration                              |

All three handlers require the exact cron bearer. Rehearsal, release and registration have separate controls. GitHub handles manual recovery and independently runs the secret-free show alarm at 09:47 UTC. See [Schedules](./06-ops.md#schedules).

## Database and release state

Production targets Supabase project `hzadscrqmyilbisexvyz`. Migrations are the schema authority. The available connector may lack access; never target a similarly named project.

Run:

```powershell
pnpm run docs:check
pnpm run typecheck
pnpm test
pnpm run lint
pnpm run build
git diff --check
```

Code cannot approve rights-cleared research, voices, provider capacity, forecast superiority, 360 scripts, blind review, seven daily rehearsals, or revision-bound legal and accessibility gates. See [`19-release-state.md`](./19-release-state.md).
