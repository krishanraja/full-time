# 18 - AI Pundit system

- **Status:** Current implementation map
- **Owner:** Product and engineering
- **Purpose:** Describe what the repository implements, how Today reaches the production pipeline, and where its safety controls live.
- **Last reviewed:** 2026-12-22

## Implementation state

Full Time has six solo AI Pundits and a player-first Today surface. Production was recorded as a live beta under the [September override](./19-release-state.md). The local branch adds a private listening hold for the exact recording and an [independent release decision](./06-ops.md#review-and-release). Deployment, founder listening and public recovery remain unverified.

The current product includes:

- six versioned internal `PunditSpec` records exposed publicly as six AI Pundits;
- a Today screen that shows one Premier League match at a time and never scrolls: competition and short date with earlier and later match chevrons, then a scoreboard with club crests, short club names, and the score;
- the six AI Pundits as a rail for that match (the one novelty element), with any that made no show for it dimmed, then the AI Pundit's name and tag, play or pause, seek, real-media progress, and playback failure states;
- safe AI Pundit and match switching as one transaction that preloads requested media, restarts at zero, preserves play or pause intent, commits after load, and keeps the old edition on failure; switching AI Pundit never changes match;
- local and signed-in AI Pundit preference persistence after successful switching;
- a match-first fallback: the newest Premier League match with a published show, by the requested AI Pundit when they made one, else the drop's canonical AI Pundit, else the first that did, named on the rail;
- up to three public proof cards, shown one at a time in a **Show me why** bottom sheet, projected from sealed evidence and licensed claim IDs;
- deterministic generated SVG avatars seeded by drop ID and AI Pundit ID;
- three public navigation items: Today, Teams, and Settings, in a full-height frame where the document never scrolls;
- a redirect from `/feed` to Today and a retained Reporter RSS endpoint;
- immutable evidence packs, licensed claims, independent judges with written standards, bounded targeted repairs, audio checks, forecasts, settlement, per-edition publication, a per-step spend ceiling, a free preflight, a judge calibration harness, and release readiness controls.

[`product-state.json`](./product-state.json) records the exact shipped behaviors and known product gaps.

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
- `matches`: Premier League matches with at least one published show, newest first by coverage date, at most eight, each `{dropId, coverageDate, fixture, pundits, canonicalPundit}`, where `pundits` lists who published in the fixed six-AI-Pundit order.

The `recent` field is removed. The evidence pack an edition reads is deterministic: the pack its licensed claims name, else the latest sealed pack for the drop (`editionPack`). Before, the query took `limit=1` with no order across up to four sealed packs per drop. The 2026-08-31 La Liga edition stays published in the database but no longer reaches Today.

The shareable variant route applies the same proof-card projection. A card needs a licensed claim and a recorded, referenced value in the sealed pack. Empty entries and duplicate lines are omitted. Zero is a recorded value. A model estimate must name its model. Equal claim counts prefer the most recent available sealed pack.

Local changes on 22 December 2026 require a released parent and edition, a completed London coverage date, a publication time no later than the request and positive audio duration and size on Today, shared links and Reporter RSS. Web playback requires HTTPS, apart from a local test bridge. Metadata validation cannot establish that an audio file plays. The separate show alarm probes the newest recording. A stale match shows Archive and the year even if a suspended tab resumes after midnight. A refresh updates navigation without replacing an active show. The test-tone marker is confined to the explicit development fixture. A failed feed read yields a non-cacheable 503 with a 60-second retry hint. A successful empty feed remains valid RSS.

On the same local branch Today joins the match to the sealed pack when it builds the list and again when it reads the selected voice. Conflicting fixture IDs in the list withhold that drop. A different selected fixture at read time requires a refresh. A confirmed other league is excluded on direct links and in Reporter RSS too. If the service read fails, Today retains its existing degraded behaviour for coverage from 1 September 2026, when the Premier League became the only selection. Direct links use the same boundary. These recent shows can be playable without a verified scoreboard or proof during an outage. Earlier direct links need positive league evidence.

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
    A --> X["Per-edition publication"]
    X --> W["Today and Reporter RSS"]
    X --> R["Registered claims and settlement"]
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

Selection and ingest are Premier League only (Ruling, Krish, 2026-09-27). `selectFeatureMatch` in `daily-orchestrator.server.ts` filters to `league_id = af_39` (`PREMIER_LEAGUE_ID` in `src/lib/premier-league.ts`), so a day without a finished Premier League match fails selection before any paid step, at zero spend. The operator `?matchId=` override still bypasses selection. The ingest (`src/routes/api/public/cron.ingest.ts`) and prediction sync (`prediction-orchestrator.server.ts`) pull the Premier League only, because enrichment takes the top twelve fixtures across every ingested league and left three of four Premier League matches unenriched on 2026-08-29. Before this, the 2026-08-31 published show was Barcelona v Rayo Vallecano (La Liga) and 2026-09-03 picked Toulouse v Lille.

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

The shell says Teams and keeps `/following` for compatibility. `getPremierLeagueClubs` in `src/lib/api/feed.functions.ts` (which replaced `getTeamsAndLeagues`) returns the twenty clubs of the current Premier League season, with crests, on one screen; `league_id = af_39` alone returns 25, relegated clubs included. There are no league rows and no coming-later leagues, which supersedes the 2026-08-11 roadmap decision. The page says in one line that a follow is saved for later and everyone hears the same show. Follows saved before the change (other leagues' clubs, `league:` ids, and legacy ids) stay in storage and out of the count.

### Track record

Today no longer carries the **How did they do?** entry. It was removed on 2026-09-27 and had never rendered in production, because the prediction ledger is empty and registration is disabled, so `/receipts` has no in-app entry. The direct `/receipts` page still calls the predictions endpoint, shows search and filters, and includes open-record logic. It is unlisted in navigation but is not yet the simplified settled-only page.

### Settings

Settings is one card of rows: Your AI Pundit (which opens a picker drawer), account, the morning recap, and billing for existing Pro subscribers only. The AI disclosure required by [`05-content-safety.md`](./05-content-safety.md) and [`11-legal.md`](./11-legal.md) stays beneath it, shorter but not softer. The private-verification waitlist card, the Pro upsell priced while checkout is disabled, and six tall AI Pundit cards were cut on 2026-09-27.

## Schedules

[`vercel.ts`](../vercel.ts) schedules:

| UTC             | Endpoint                             | Responsibility                                        |
| --------------- | ------------------------------------ | ----------------------------------------------------- |
| 00:15           | `/api/public/cron/ingest`            | Premier League ingest and settlement                  |
| 04:45           | `/api/internal/daily-rehearsal`      | Durable six-variant rehearsal or approved publication |
| 06:30 and 16:30 | `/api/internal/predictions-register` | Pre-kickoff registration                              |

Every request needs the exact cron bearer and its feature flag. GitHub workflows are manual recovery only.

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
