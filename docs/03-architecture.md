# 03 - Architecture

- **Status:** Current
- **Owner:** Engineering and operations
- **Purpose:** Explain system boundaries, data flow, trust, orchestration, and failure behavior.
- **Last reviewed:** 2026-12-22

## System view

```mermaid
flowchart TD
    F["Licensed football providers"] --> I["Ingest and normalization"]
    I --> D["Supabase football data"]
    D --> E["Immutable evidence pack"]
    E --> C["Claim laboratory"]
    C --> G["Six AI Pundit generators"]
    G --> H["Hard gates and 12 independent harnesses"]
    H --> N["Performance and narration"]
    N --> Q["Transcript, pronunciation, number and audio gates"]
    Q --> A["Content-addressed audio and share assets"]
    A --> L["Machine checks and private listening review"]
    L --> P["Explicit release decision and atomic publication"]
    P --> W["Player-first Today and Reporter RSS"]
    D --> M["Forecast model"]
    M --> R["Pre-kickoff predictions"]
    R --> S["Settlement and receipts"]
    S --> W
```

The application is a TanStack Start service running on Vercel's Node runtime. Supabase owns durable data, auth, RLS, and media storage. Provider work runs server-side. The browser reads published records and user-scoped preferences only.

## Bounded contexts

| Context              | Responsibility                                                  | Primary code/data                                      |
| -------------------- | --------------------------------------------------------------- | ------------------------------------------------------ |
| Football data        | Normalize Premier League fixtures, results, events, and stats   | `matches`, `match_events`, `match_stats`, ingest route |
| Editorial evidence   | Seal facts, derivations, provenance, and absent evidence        | `evidence_packs`, `analysis_claims`                    |
| Pundit production    | Select thesis, write, judge, repair, quarantine                 | `pundit_specs`, `pundit_variants`, `harness_runs`      |
| Narration            | Plan delivery, synthesize, verify, master, and store            | voice, lexicon, audio review, asset services           |
| Forecasting          | Train, calibrate, activate, register, and settle                | `forecast_models`, `prediction_ledger`                 |
| Evaluation           | Build held-out corpus and collect blinded reviews               | `evaluation_*` tables and runners                      |
| Release control      | Claim runs, record rehearsals and sign-offs, publish atomically | `editorial_runs`, `rehearsal_runs`, `release_*`        |
| Listener product     | Select pundit, play real media, follow, share, view receipts    | routes, components, user tables                        |
| Legacy compatibility | Archive and old episode generation                              | `episodes`, `drops`, legacy API services               |

## Daily orchestration

[`vercel.ts`](../vercel.ts) schedules ingest, daily rehearsal, and prediction registration. Each HTTP entry point performs two checks:

1. timing-safe bearer authentication using `CRON_SECRET`;
2. a feature-specific execution flag.

The rehearsal route returns `202` with a run ID. Acceptance does not mean success. The durable workflow then:

1. claims the coverage date idempotently;
2. selects the feature match from the day's finished Premier League matches and builds one evidence pack (a day without one fails here, before any paid step);
3. generates and judges six editorial variants in parallel under a provider semaphore;
4. persists every harness result and repair attempt;
5. renders and verifies narration, in parallel, only for the variants that passed their harnesses;
6. uploads content-addressed assets;
7. runs the complete publication promise set;
8. records a private rehearsal result or atomically queues the exact revision for listening review.

Only a running claim can expire. A waiting review survives retries. The production token prevents a retry from commissioning the same narration twice. A lost response must be reconciled against the source ledger.

## Editorial trust boundary

The writer does not receive an open web context. It receives licensed evidence, permitted research concepts, a pundit spec, and failed-beat feedback.

Hard gates cover:

- match, score, entity, number, and consequence identity;
- evidence-to-claim entailment and causal strength;
- unsupported tactics and unavailable context;
- falsifiability and prediction timestamps;
- research originality and prohibited imitation;
- display-script and spoken-script meaning;
- transcript, pronunciation, and audio fidelity.

Qualitative judges score one dimension each. A high humour score cannot rescue weak insight. A high story score cannot rescue an unsupported claim.

## Data and access boundary

```mermaid
flowchart LR
    B["Browser"] -->|"publishable key and RLS"| S["Supabase public/user rows"]
    B -->|"validated HTTP"| V["Vercel server handlers"]
    V -->|"service role"| I["Internal editorial and release rows"]
    V -->|"server credentials"| X["AI, TTS, data and payment providers"]
    X --> V
```

- Browser code never receives service-role, model, TTS, cron, or payment secrets.
- The public app requires released parent and child records. Direct database reads follow [their own rules](./04-data-model.md#what-a-listener-role-can-read-directly).
- User rows are owner-scoped with RLS.
- Internal editorial, research, evaluation, voice, and release tables are service-role only.
- Older media may still use public storage paths. New candidate recordings and artwork require a separately verified private review bucket. Public requests for those files go through the release check, including byte ranges.
- TanStack server functions require a same-origin browser request through the framework's CSRF middleware. Public navigation, the feed and media routes use ordinary HTTP handlers. Scheduled and manual HTTP handlers verify their own credentials.
- Stripe webhooks authenticate with the raw-body signature. New checkout is separately disabled by launch and billing flags.

The 22 December local branch can open Today and play as a guest without downloading the account client. A stored project session key, a sign-in callback or a sign-in in another tab prompts a session check. The presence of a key grants no access. The browser uses the generated Supabase client to resolve the account, and every private server function still authenticates its caller. The global function middleware delegates to the generated token attachment on demand. Recheck the storage key convention and delayed sign-in tests when updating the SDK.

The browser replaces a sign-in fragment in the current history entry before loading the account client. A declined link keeps the previous account out of listener receipts and private server functions for that attempt. When navigation has already moved on, public playback continues and Settings offers a new link. A successful email return in another tab can wake that document using a same-origin `BroadcastChannel`. Only the account ID travels on that channel. The observer resumes only on a matching signed-in SDK session. For five seconds after that confirmation, storage changes can trigger a recheck in browsers that update storage later. A newer confirmation cancels the earlier check. A storage event, tab focus or an anonymous session alone cannot undo the failure. Without channel support, use the successful return tab. This handoff never sends an email.

## Publication model

`daily_drops` is the current release object. `pundit_variants` is the per-persona product. A variant may be drafted, judged, quarantined, approved, or published. Published variants are protected from mutation.

The proposed 22 December release path leaves every machine pass private until the exact edition is heard and authorised. The service rechecks the current sealed match, editorial judgment, personality baseline, voice and stored bytes. The `publish_reviewed_drop` transaction validates the release snapshot and named listening decisions, releases the chosen editions together and withholds all others. The service reads the actual children back before reporting success. The earlier one-argument command is closed. See [Review and release](./06-ops.md#review-and-release).

Legacy `drops` and `episodes` support archive behavior. They are not the current six-pundit publication contract.

## Public Today boundary

The browser requests one AI Pundit edition for one match and can name the match by `drop`. It receives the current edition or the latest published Premier League match, the available AI Pundits, match and team IDs, the fixture, up to three proof cards and a list of recent matches with their available voices. A match link stays on that match. If a preferred voice did not record it, Today names the available canonical or first voice. The scoreboard reads the team names, known scores and competition from the same sealed evidence as the cards. Crests come from `teams.crest_url`.

On the 22 December local branch, a new release pins `daily_drops.review_pack_id`. For older editions, licensed claims select the pack with the latest eligible sealed version as a fallback. Server code returns plain evidence lines and card IDs. It omits review pointers, raw provider payloads, writing notes and sealed evidence objects. The direct variant route distinguishes a confirmed absence from a failed league lookup. See [Returning to Today](../src/routes/README.md#coming-back-to-today).

The 23 December local reader uses the public role for release, match dates, text and playback. The existing private evidence reader requests the reviewed pack reference and selected claim IDs for one published edition. Today overlaps that request with a final public read only after checking a listed voice. A direct link waits for the public read first. An absent or mismatched edition is withheld. A closed public read has no private fallback. A proof outage can leave a recent edition playable without cards. The public table policies are a separate [release blocker](04-data-model.md#local-publication-boundary-check--22-december-2026).

An AI Pundit or match switch is one media transaction, and an AI Pundit switch never changes match. The client preloads the requested audio in a new element, commits the edition and saved preference only after readiness, then releases the previous element. A failure leaves the old edition and preference intact.

Generated avatars are deterministic client-side SVGs seeded by daily-drop and AI Pundit IDs. They require no image provider or new durable data.

## Prediction model

One calibrated forecast supplies shared win/draw/loss probabilities. Pundits can adjust them by no more than five points without extra licensed evidence. Registration must occur before kickoff, and database protection prevents retrospective edits.

Settlement compares the original structured rule to recorded data. Public receipts retain wrong and partly correct calls. `unjudgeable` is valid only when the registered evidence cannot settle the rule.

## Failure semantics

| Failure                  | Product behavior                                                  |
| ------------------------ | ----------------------------------------------------------------- |
| Missing data             | No candidate or an explicit restraint claim                       |
| Unsupported analysis     | Claim rejected before prose                                       |
| Weak qualitative score   | Failed beats repaired or variant quarantined                      |
| Provider outage          | Run remains failed/retryable; nothing silently approves           |
| One persona fails | Hold that edition with its reason. Review the other eligible editions independently. |
| Asset promise fails      | Atomic publication denied                                         |
| Forecast underperforms   | Model stays inactive and public scores remain hidden              |
| Release evidence missing | Readiness remains blocked                                         |
| Runtime regression       | Roll back app; preserve audit and receipts                        |

## Deployment

- Production: [fulltime.fm](https://fulltime.fm), Vercel project `full-time`.
- Current deployment state: live beta by founder override since 2026-09-04 ([`19-release-state.md`](./19-release-state.md)).
- Runtime target: Node 24 on Vercel.
- Schedule configuration: `vercel.ts`.
- Database: Supabase project `hzadscrqmyilbisexvyz`.
- Production and billing changes are explicit operator actions, not build side effects.

See [`06-ops.md`](./06-ops.md) for runbooks and [`19-release-state.md`](./19-release-state.md) for current live evidence.
