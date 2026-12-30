# 02 - Developer guide

- **Status:** Current
- **Owner:** Engineering
- **Purpose:** Provide a reliable setup path, repository map, invariants, and change checklist.
- **Last reviewed:** 2026-12-23

## Quick start

Use Node 24 and pnpm 11. The repository pins both.

```powershell
npm i -g pnpm@11.20.0  # only when pnpm is not already available
pnpm install
Copy-Item .env.example .env.local
pnpm run dev
```

Verification:

```powershell
pnpm run docs:check
pnpm run typecheck
pnpm test
pnpm run lint
pnpm run build
git diff --check
```

Do not weaken a gate, enable a production flag, or copy live secrets into `.env.local` merely to make local work pass.

### Check playback without an account

Run `pnpm run test:listener` with an installed Chromium or Chrome. Set `FT_TEST_CHROMIUM` to the full executable path if it is outside the usual locations. Leave `127.0.0.1:3480` free. The command uses a temporary copy with its own Vite cache and no project credentials or `.env` files. It shares installed dependencies with the checkout. It needs no database, browser download or scheduled workflow. It blocks unexpected browser requests and fails if it sees one.

The browser holds the initial script, checks the disabled Play button and presses Enter as soon as the player is ready. It checks actual unmuted playback, pause, the written show, proof, speed, seeking, keyboard focus and an earlier two-voice match. A separate loopback response rolls Today to a newer match after playback ends. Replay from Teams must restore the correct match and Pause. Withdrawing that recording must stop it and keep the newer edition silent. The timer also needs to clear a paused player on a visible tab without a focus change. A Resume during that check cannot cancel it. A blocked entry script must offer a keyboard reload that preserves the address without autoplay. Four viewport checks force separate paints as the HTML arrives. Keep the provisional row sizes in `src/styles.css` aligned with Today when the controls change.

After `pnpm run build`, run `pnpm run test:bundle` with the same browser. This checks the emitted server and browser files together. A broken split between scripts can pass the dev tests and leave the production player stuck. The server has no database credentials. Expect a failed opening read before the browser gets the synthetic match. The test checks the script-free page and a script outage. An explicit retry refreshes local script headers without a referrer or autoplay. The test measures the Settings label against the rendered floodlights in a scoring draw. It supplies a WAV, verifies progress, opens the Settings picker by its visible name, checks focus on return and exercises a private URL. It also delays scripts on a Settings reload, presses Back before the scripts arrive and checks that Today opens without a React error. It intercepts all browser requests, including both analytics loaders. No listening or measurement event leaves the browser.

To inspect the same guest journey, use a development server and open `/?fixture=today`. The dates, teams, evidence and scores are examples. The player makes a twelve-second tone. This check cannot establish the quality of a recording, the signed-in return count or the freshness of public coverage.

### Rehearse a morning on a throwaway database

Run `pnpm run test:operations` as a regular Linux user with `initdb`, `pg_ctl`, `psql`, `pg_dump` and `pg_restore` from PostgreSQL 17, its `pgcrypto` extension and `postgrest` 13 on `PATH`. Verified locally with 17.12 and 13.0.7. No project secrets or running database are needed. Leave `127.0.0.1:3483` available.

- The command creates a private PostgreSQL cluster under `/tmp`, applies the ordered migrations, and runs the `*.local.sql` transactions. Even the visibility policy experiments stay in that disposable cluster.
- A loopback gateway accepts the temporary test keys for this run only. PostgreSQL and PostgREST use private sockets. The runner ignores external project URLs, keys and database settings.
- The concurrency test checks rollback, distinct reader results and stale writers. The integration tests cover detection, refusal, recovery and repeat intake, the editorial claim, spend records, late recordings, the review gate and withdrawal. A synthetic reviewer exercises the path that skips without one.
- After the last writer exits, the command dumps the database and restores it into a second blank database in the same disposable cluster. It compares the schema, including policies and grants, then checks the sorted contents of each application table and sequence. Global roles are shared. Media objects and hosted service settings require a separate [recovery check](06-ops.md#rollback).
- The restored copy also tests `scripts/trace-coverage-day.sql` against both London clock changes, a held parent, absent records, historical nulls, restricted roles, malformed input and deliberately excluded fields. See [match intake and recovery](./06-ops.md#match-intake-and-recovery) for operational use. The same copy rehearses [ten match mornings](06-ops.md#check-ten-match-mornings) against an independent synthetic calendar. A missing intake, one late child or a held parent cannot disappear from the count. A separate fixture checks [signed-in returns](09-growth.md#weekly-returning-listeners), including mixed archive and daily starts, guests, future rows and two voices on the same date.
- A failed check exits nonzero. The runner stops its own processes and removes its test directory on exit, including a normal interruption. A port conflict fails before startup. Check for an interrupted process after a machine crash or hard kill.

This uses real PostgreSQL policies and PostgREST requests. The local Auth and Storage tables are stand-ins. External sources, model and narration services, review decisions and media are synthetic. Run `pnpm run test:listener` separately for browser behaviour. Neither command is scheduled.

## Stack

| Layer        | Choice                                                    |
| ------------ | --------------------------------------------------------- |
| Application  | TanStack Start, React 19, TypeScript                      |
| Routing      | TanStack file routes under `src/routes`                   |
| Build        | Vite 8, Nitro, Node 24                                    |
| UI           | Tailwind CSS 4, shadcn/ui, Radix, Lucide, CSS transitions   |
| Client data  | TanStack Query and small `useSyncExternalStore` stores    |
| Database     | Supabase Postgres, Auth, Storage, Realtime, RLS           |
| Editorial AI | Anthropic-compatible structured generation                |
| Narration    | ElevenLabs, transcription checks, FFmpeg mastering        |
| Durable work | Vercel Workflow SDK                                       |
| Hosting      | Vercel, configured in `vercel.ts`                         |
| Payments     | Stripe code retained; new checkout disabled in the live beta |
| Tests        | Vitest, TypeScript, ESLint, Playwright Core, production build |

## Repository map

```text
src/routes/                     pages and HTTP routes
src/workflows/                  durable daily-pundit workflow and retryable steps
src/components/                 product components and UI primitives
src/components/TodayShowPlayer.tsx  player-first Today experience
src/components/PunditCover.tsx      generated AI Pundit covers (src/lib/pundit-cover.ts)
src/components/MatchSeal.tsx        the engraved score seal (src/lib/match-seal.ts)
src/components/MatchSplit.tsx       the club-colour split board (src/lib/match-split.ts)
src/lib/pundit/share-card.server.ts the per-show share image, lettered from the fonts in share-card-fonts.ts (scripts/build-card-fonts.py)
src/hooks/                      auth, entitlement and feed hooks
src/lib/pundit/                 current six-pundit intelligence system
src/lib/api/                    application services and legacy recap path
src/lib/player-store.ts         real HTML audio, queue, MediaSession, analytics
src/lib/today-show-model.ts     published edition to playable episode projection
src/lib/launch-config.ts        client fail-closed launch and billing flags
src/integrations/supabase/      clients and generated database types
src/styles.css                  design tokens and Tailwind 4 configuration
supabase/migrations/            ordered schema, RLS and database functions
scripts/backfill-history.mjs    bounded historical data operator
.github/workflows/verify.yml    CI verification
vercel.ts                       production schedules
docs/                           operating handbook
docs/product-state.json         machine-readable product and commercial truth
```

Use [`src/routes/README.md`](../src/routes/README.md) for the route inventory and [`03-architecture.md`](./03-architecture.md) for system flow.

## Engineering invariants

These rules protect the product contract:

1. **Flags fail closed.** A missing flag denies checkout, rehearsals, forecasts, evaluation, snapshots, publication, and legacy on-demand narration. Production has run with `PRELAUNCH_MODE=false` and `PUNDIT_PUBLICATION_ENABLED=true` since the 2026-09-04 override; every other execution flag stays false.
2. **Facts precede prose.** Writers consume an immutable evidence pack and licensed claims.
3. **Hard gates are binary.** Do not average them with qualitative scores.
4. **Repair is targeted and bounded.** Passed beats stay frozen; failed beats receive at most `PUNDIT_MAX_ATTEMPTS` rounds (default two, ceiling ten), the first draft a free check refuses gives one round back, a run may only lower the limit, and the loop stops early when a round leaves the failed set unchanged.
5. **Scripts and performance plans are separate.** Code renders only allowlisted delivery directions.
6. **Audio verification fails closed.** Transcription or pronunciation outages cannot approve a take.
7. **Publication is per edition.** The workflow stops at listening review. Release requires distinct decisions for the exact approved revision, full private media verification and matching readback. See [the release runbook](./06-ops.md#review-and-release).
8. **Predictions are immutable after kickoff.** Settlement uses the original rule.
9. **Player analytics come from real media events.** Never restore timer-based progress or simulated completion.
10. **AI Pundit switching is transactional.** Load the requested media before committing UI state or saved preference.
11. **Proof cards are projections.** Use only sealed evidence and licensed claim IDs; never generate a request-time explanation.
12. **One AI Pundit never substitutes for another.** Failure stays visible.
13. **Public copy says AI Pundit.** Keep `PunditId` and persona terms only where technical compatibility needs them.

## Current pundit pipeline

| Stage                  | Canonical code                                                                           |
| ---------------------- | ---------------------------------------------------------------------------------------- |
| Evidence               | `src/lib/pundit/evidence.ts`, `structured-match.server.ts`                               |
| Claim licensing        | `src/lib/pundit/claim-lab.ts`, `quality-gates.test.ts`                                   |
| Persona definitions    | `src/lib/pundit/specs.ts`                                                                |
| Script generation      | `src/lib/pundit/pundit-generator.server.ts`                                              |
| Independent judges     | `src/lib/pundit/harness.ts`, `dimensions.ts`                                             |
| Performance            | `src/lib/pundit/performance.ts`                                                          |
| Narration              | `src/lib/api/narration.server.ts`, `pronunciation.server.ts`                             |
| Mastering and assets   | `audio-mastering.server.ts`, `asset-storage.server.ts`, `share-card.server.ts`           |
| Forecasts and receipts | `forecast-training.server.ts`, `prediction-orchestrator.server.ts`                       |
| Orchestration          | `src/workflows/daily-pundit.ts`, `daily-pundit.steps.ts`, `daily-orchestrator.server.ts` |
| Release gate           | `release-readiness.server.ts`                                                            |
| Private recording handoff | `scripts/listening-inbox.ts`, `listening-inbox.server.ts`, `20261222121500_reconcile_recording_hold.sql` and `20261222124500_supersede_listening_review.sql` |
| Publication decision | `promise-checks.server.ts`, `reviewed-publication.server.ts` and `20261222112000_reviewed_publication.sql` |
| Cost and stub          | `model-cost.ts`, `model-stub.server.ts`                                                  |
| Preflight and calibration | `preflight.ts`, `preflight.server.ts`, `judge-calibration.server.ts`, `calibration.ts` |

The older `recap-generator.server.ts` and `episode-pipeline.functions.ts` remain for archive and recovery compatibility. Keep `ENABLE_LEGACY_DAILY_DROP` off. The old cron and on-demand requests share that switch. Requests additionally require both prelaunch flags to be explicitly false, a verified allowance and a successful reservation. These safeguards do not qualify the old pipeline for release. New launch work belongs in `src/lib/pundit`.

## Routing and server code

- Routes are file-based. Never edit generated `routeTree.gen.ts`.
- The browser entry (`src/client.tsx`) compares the navigation URL to the selected address after TanStack Start prepares the router. Back or Forward during a reload can leave the browser holding HTML from a different route. Mount the selected page in that case. Preserve normal hydration for hash changes. Route identity in `__root.tsx` also separates pending React boundaries while keeping same-route playback alive.
- A `createServerFn` export is an RPC boundary, not a plain internal function. Put reusable work in a plain server function, then wrap it for clients.
- Privileged Supabase, Stripe, provider, and filesystem imports stay in server-only modules or inside server handlers.
- Public handlers validate method, inputs, and authorization before any privileged access.
- Cron and internal routes use the shared timing-safe `isCronAuthorized` helper. No public-key fallback is permitted.
- New pages include title, description, canonical URL, social metadata, and honest loading, empty, error, and unavailable states.
- `/feed` is a compatibility redirect to Today. Do not rebuild a standalone Feed tab.
- The public shell contains Today, You're on, Teams, and Settings only. The `/receipts` view stays unlisted and uses the settled-results endpoint. Do not equate a filtered page with database access control.

## Supabase rules

- Project reference: `hzadscrqmyilbisexvyz`.
- Never expose `SUPABASE_SERVICE_ROLE_KEY` or import the admin client into browser-reachable code.
- Every new public table gets explicit grants, RLS, and policies in the same migration.
- User writes combine `TO authenticated` with an ownership predicate. Role membership alone is not authorization.
- Update policies use both `USING` and `WITH CHECK` when ownership may change.
- Security-definer functions require a fixed `search_path`, explicit execution grants, and advisor review.
- Published variants, sealed evidence, registered predictions, and receipts preserve immutability.
- Do not hand-edit `src/integrations/supabase/types.ts`; regenerate it from the confirmed target after schema changes.

The 23 December type snapshot was generated from the public schema on a disposable database with the repository migrations through `20261223003000`, using `@supabase/postgres-meta@0.96.9` and the existing PostgREST 14.5 type setting. Those migrations were applied to the live database on 26 December 2026. Reconcile with an approved target before rollout and inspect any drift separately. Keep the matching schema probe in `daily-listen.ts` until that rollout is verified.

See [`04-data-model.md`](./04-data-model.md).

## UI rules

- Tailwind 4 configuration lives in `src/styles.css`; there is no `tailwind.config.js`.
- Use semantic tokens, `surface`, `hairline`, `eyebrow`, and `text-mono`.
- Do not hardcode brand colors in components.
- Prefer loaders or TanStack Query to `useEffect` data fetching.
- Preserve keyboard access, visible focus, reduced motion, pinch zoom, transcripts, and real error states.
- Treat Relume as a component-pattern reference, not source code or a design authority.

## Environment model

Use [`.env.example`](../.env.example) as the complete variable inventory. Variables fall into four groups:

- public client values: `VITE_*` only;
- server platform and database secrets;
- explicit execution flags, all false by default;
- provider credentials and voice IDs.

Read server environment variables inside functions or handlers. Never print a key, store one in documentation, or pass one through a `VITE_*` name.

The Vercel CLI is optional. Install it when an approved operator task requires it:

```powershell
npm i -g vercel
```

## Tests and change discipline

Add the smallest test that proves the contract you changed. High-risk changes need adversarial coverage for unsupported tactics, unlicensed entities or numbers, causal overreach, prediction timing, RLS, cron denial, audio identity, or atomic publication.

Before handoff:

1. run focused tests while developing;
2. run the full verification set;
3. inspect `git diff --check` and the final diff;
4. update the owning document and the route or data map when relevant;
5. update `product-state.json` when behavior, gaps, offer state, or claim boundaries change;
6. update [`19-release-state.md`](./19-release-state.md) only if live state changed;
7. record a product decision in [`12-roadmap.md`](./12-roadmap.md) only when doctrine changed.

## Common failures

| Symptom                              | Likely cause                                                 | Response                                                                                                |
| ------------------------------------ | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| Unknown Tailwind utility             | Tailwind 4 context or token missing                          | Add the correct CSS reference or semantic utility                                                       |
| Internal route returns `401`         | Missing or mismatched cron bearer                            | Reconcile `CRON_SECRET`; never add a fallback                                                           |
| Internal route returns `409`         | Safe feature flag is false                                   | Enable only for the approved operation                                                                  |
| Script is quarantined                | A hard or qualitative gate failed                            | Inspect evidence spans and repair failed beats only                                                     |
| Narration is quarantined             | Transcript, number, name, voice, quota, or mastering failure | Fix the named input; never accept unverified audio                                                      |
| Workflow manifest is empty locally   | Current Windows build integration registers zero workflows   | Treat the build as failed; reproduce on Linux CI or repair the Workflow/Vite integration before release |
| DB write returns no rows             | RLS ownership or missing select policy                       | Inspect policy and caller role; do not bypass with service role                                         |
| Audio appears to play with no media  | Regression to simulated state                                | Restore real `<audio>` events and show unavailable state                                                |
| AI Pundit changes before media loads | Switch committed before the preload transaction completed    | Keep the old edition and save only after successful load                                                |
| Proof card has an invented reason    | Request-time explanation or unlicensed claim escaped         | Project only sealed evidence referenced by a licensed claim                                             |
