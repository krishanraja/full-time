# 04 - Data model

- **Status:** Current
- **Owner:** Data and engineering
- **Purpose:** Map the production schema, ownership, immutability, RLS, and migration rules.
- **Last reviewed:** 2026-12-27

## Authority

The ordered SQL files in [`supabase/migrations`](../supabase/migrations) are the schema authority. This document is a navigation map, not a substitute for the migration that defines a column, constraint, policy, trigger, or function.

Production project: `hzadscrqmyilbisexvyz`. Confirm the project name and reference before every write.

## Domain map

```mermaid
erDiagram
    matches ||--o{ match_events : records
    matches ||--o| match_stats : summarizes
    matches ||--o{ evidence_packs : grounds
    daily_drops ||--o{ evidence_packs : contains
    evidence_packs ||--o{ analysis_claims : licenses
    daily_drops ||--o{ pundit_variants : publishes
    pundit_specs ||--o{ pundit_variants : configures
    pundit_variants ||--o{ harness_runs : judged_by
    matches ||--o{ prediction_ledger : predicts
    research_sources ||--o{ concept_cards : yields
    editorial_runs ||--o| rehearsal_runs : produces
    release_state ||--o{ release_gate_runs : evaluates
```

## Table catalog

### Football and legacy application data

| Tables                                    | Purpose                                                | Public access                             |
| ----------------------------------------- | ------------------------------------------------------ | ----------------------------------------- |
| `leagues`, `teams`, `players`             | Licensed entity registry                               | Readable reference data                   |
| `matches`, `match_events`, `match_stats`  | Fixtures, results, recorded events, statistics, season | Readable match data                       |
| `episodes`, `drops`, `synthesis_insights` | Legacy recap and archive publication                   | Published/shipped rows only               |
| `live_commentary`                         | Reserved legacy phase-two shape                        | Read policy exists; feature is not active |
| `voice_corpus`                            | Legacy persona corpus                                  | Internal only                             |

`episodes` and `drops` do not define the current six-pundit release. They remain for archive compatibility.

`20261223000000_ingest_receipt.sql` adds one nullable JSON object to the existing service-only `ingest_runs` table. Deploy the schema before the corresponding handler. The receipt distinguishes a returned empty calendar, a day with no finals, a stored result, a content hold and incomplete or interrupted work. It includes the HTTP method, season, completed score comparison and observed rejection, unconfirmed write and hold counts. A null receipt on historical rows is unknown. A null score comparison means no completed comparison. The existing result, event and editorial records still decide what can be used in a show.

`20261222123000_estimate_changes.sql` serializes an estimate with the match intake that requested it. Only `store_match_estimate` is used by the new importer. If a number is unavailable, an older value may carry forward within the same model and rights basis. A missing response is never an instruction to delete. The table trigger checks updates and removals, including direct edits, against the released edition’s actual evidence pack. An altered source, estimate, model or rights basis on a cited row quarantines the released parent and linked legacy clips. `match_estimate_changes` keeps both versions, timing and held IDs for the operator. It is service-only. A concurrent direct edit may fail if a publication owns the day. Recheck the committed version before retry.

`20261222084500_observed_results.sql` adds `match_score_observations`. The service can append and read each primary result and any explicit secondary disagreement. `observe_finished_scores` runs before detailed intake, keeps the prior score and timeline intact on a conflict and sets the existing fixture’s confirmation to false. A linked published day becomes quarantined and a published archive clip becomes held. The receipt names the affected records. The original published variants and sealed evidence remain immutable. A successful repair never automatically restores published content.

The `store_finished_match` function in `20261222090000_atomic_match_ingest.sql` accepts a service-only match snapshot. An exact primary result observation is required for that attempt. The observation and detailed writer serialize by fixture. A newer observation or conflicting simultaneous result prevents a late write. The parent upsert locks that fixture. Its score, players, provider events, measurements and context commit together. Identical provider events retain their IDs. An older snapshot, a score mismatch or an unconfirmed replacement of a disputed score aborts the transaction. Provider omissions preserve earlier numeric measurements when their context remains consistent. A reduction in recorded non-goal events by club and event type stops the replacement, even at equal total length. A reduction in goals needs positive corroboration. An uncertain substitution or keeper dismissal suppresses individual goalkeeper credit. Confirm corrections with the operator before replaying. League and club references, optional caches and run receipts remain separate writes.

A shorter replay that contains only unchanged events cannot erase the missing details. If it also contradicts previously accepted facts, the transaction keeps both normalized timelines in the service-only `match_timeline_conflicts` ledger. It retains the complete event IDs, records the editorial veto under `api-football:partial-events` and holds affected releases. A repeated call at that timestamp returns the same refusal. The independent score counts describe the two score feeds. The broader `match_context.feeds_agree` eligibility check can also be false after an event conflict.

The same transaction compares stored events by their provider fields, ignoring row order and treating an omitted optional key like a null. A changed timeline, kickoff, known round, goalkeeper attribution or previously recorded measurement can invalidate a published script without altering the score. The writer locks the linked days before the match, quarantines any released parents and holds legacy episodes. The service-only `match_detail_changes` table keeps the fixture, attempt start, changed groups and exact held IDs. Repeating that write returns the original held count. The approved recording and sealed evidence stay unchanged.

When a lineup is unavailable, the live match context omits the keeper. The same private table retains the last name and substitution status for comparison when a new confirmed lineup arrives. These rows can have empty held lists. They never supply a name to the evidence builder. A new optional measurement or a missing lineup alone does not withdraw a show.

The same transaction groups shots, shots on target, blocks and locations by side. Possession is a separate pair. A partial report can repeat a value without erasing other fields. Changing a known value retires omitted companions from that group. An internally inconsistent group is unavailable. The private `match_stat_holds` table keeps normalized prior and incoming values on a hold. The RPC returns the stored event count and affected groups. No raw response or key belongs in these records.

The show loader reads score, timeline, statistics and context together. The ranker skips ineligible timelines. Form uses only same-season matches and stops at the first stored gap in score confirmation. A missing fixture leaves no row. The pack groups earlier results by London day, omits ambiguous dates and links sample points to each dated score. Public proof recomputes these totals for both current and older IDs. The ranking uses only a table captured in the preceding seven London dates. Post-match standings must have been captured between kickoff and noon in London the following day. Prior meetings are filtered by pairing, league, season of the cache and kickoff. Historical evidence stays sealed.

### User, access, and commercial data

| Tables                | Purpose                                   | Access rule                                              |
| --------------------- | ----------------------------------------- | -------------------------------------------------------- |
| `profiles`            | User preference and retained Stripe state | Owner-scoped; billing columns protected from user writes |
| `follows`             | Team and league follows                   | Owner-scoped                                             |
| `listens`             | Real playback and completion events       | Owner-scoped or constrained anonymous insert             |
| `push_subscriptions`  | Web Push endpoints and delivery state     | Owner-scoped                                             |
| `waitlist`            | Launch-note membership and attribution    | Owner-scoped with guarded ops fields                     |
| `share_links`, `share_first_visits` | Shared-link count, proposed and switched off ([`29-share-count.md`](./29-share-count.md)) | Service only |
| `generation_requests` | Legacy on-demand usage ledger             | User-visible allowance, privileged writes                |

`20261222130000_archive_reservation.sql` checks each new running request under locks on the account and match. At the normal PostgREST read committed isolation level, one match takes at most one place, including when different accounts request it. An existing episode of any status also blocks a new request. The database clock determines the UTC day. Running and completed requests count toward three per day or 25 for current active or trialling Pro accounts with a future period end. A failed request frees its place. This trigger grants no access and leaves previous records alone. See [archive checks](06-ops.md#archive-and-indexes--local-verification-on-22-december).

A daily listen identifies one `pundit_variants` row. An archive clip uses `episode_id`. The database requires exactly one target. The player records the signed-in start of playback. A unique index deduplicates a daily edition per account per UTC day. Counting distinct days per account avoids treating two voices on one day as a return. Playback is client-reported and does not prove completion or voluntary return.

The player captures the UTC day when playback actually starts. Session lookup, schema check and write share eight seconds. The first schema check requests zero rows and the exact count for the edition and UTC day. Self-read policies restrict it to the signed-in account. One existing start skips the write. If the count header is unavailable, two tabs race, or a later edition already has a start, the unique index still prevents a duplicate. A timeout releases the in-page reservation for the next genuine play. The proposed `20261222114500_listen_start_day.sql` adds `listens.started_on`. If a request crosses midnight, the database refuses the new client's mismatched day. The client cannot move the server's timestamp backwards. This intentionally favours a missed measurement over a false second day. Old rows and clients without a day have no such evidence. Apply and verify the schema before shipping the client. A missing column leaves playback available and skips measurement.

`20261222093000_daily_listen_validation.sql` requires the signed-in token to carry `is_anonymous=false`, the account to match, a server timestamp, and both the edition and its parent to have been published for a completed London day. The rule also rejects a publication dated before the covered match, missing or unsafe byte counts, missing duration, and a missing or malformed HTTPS media location. The metadata checks cannot prove that a file played. Check older hosts and ports for compatibility before approval. An HTTP-only local sample is unsuitable for a signed-in receipt rehearsal. The proposal leaves archive rules and historical rows intact. Verify the claim with a permitted test account before any rollout. Use `tests/daily-listens.local.sql` on a fresh migrated local database to exercise the rule and roll back the fixtures. Production application and real signed-in playback remain unverified.

New checkout is disabled. Retained billing columns support existing subscriber management. Signed Stripe events identify a subscription to retrieve. The current provider record, a confirmed customer, a matching owner and the configured Pro price or the same subscription’s known price must agree before an upgrade. Concurrent profile edits fail the `updated_at` check and request a retry. An identical update writes nothing. An old cancellation cannot replace the current subscription. Conflicting owners or simultaneous active subscriptions require operator reconciliation. Use `tests/billing-guard.local.sql` in a disposable migrated database to verify the existing account guard and rollback.

Teams covers the Premier League only (Krish, 2026-09-27). The league id is `PREMIER_LEAGUE_ID` (`af_39`) in `src/lib/premier-league.ts`. Team `af_39` is Wolves. Compare league ids only with league ids. Filtering clubs on `teams.league_id` alone returned 25 on 2026-09-27, including relegated sides.

`getPremierLeagueClubs` first reads the current season’s standings, with a July boundary in London and exactly twenty distinct provider ids. Fallback uses this and last season’s matches, preferring a complete season and then the latest of equally complete seasons. A previous or partial list is labelled. Legacy clubs and league ids stay in storage and are excluded from the visible count.

`follows` uses the existing owner, entity type and entity id key. An explicit team save upserts with conflict ignored or deletes the exact row, then reads the same key under the verified account. A lost reply can be retried without reversing the first operation. Account reads never update the guest list. The existing device key may contain pre-change data of unknown origin. Preserve it locally without copying it into an account. A guest whose storage is unavailable sees a tab-only warning.

### Editorial intelligence

| Table                   | Responsibility                                                 | Key invariant                                    |
| ----------------------- | -------------------------------------------------------------- | ------------------------------------------------ |
| `daily_drops`           | Coverage date, publication state, promise checks, model spend  | One release object per date                      |
| `source_match_estimates` | Supplemental expected goals by fixture, provider and side      | Service only. Retain the stated rights basis     |
| `evidence_packs`        | Facts, derivations, provenance, missing evidence               | Sealed packs cannot mutate                       |
| `analysis_claims`       | Evidence-linked facts, judgments, counterfactuals, predictions | Evidence refs and status required                |
| `pundit_specs`          | Versioned persona doctrine                                     | Only active public specs are readable            |
| `pundit_variants`       | Thesis, script, performance, audio, assets, status             | Published variants cannot mutate                 |
| `harness_runs`          | Judge version, score, evidence span, failure, repair           | Every attempt remains auditable                  |
| `prediction_ledger`     | Pre-kickoff claims, probabilities, rules, settlement, receipt  | Registration locks at kickoff                    |
| `research_sources`      | Rights, use, attribution, approval, expiry                     | Internal only                                    |
| `concept_cards`         | Original analytical concepts linked to sources                 | Approval and source-language comparison retained |
| `pronunciation_lexicon` | Entity pronunciation and verification                          | Launch names need human verification             |

A database built from the historic migrations has only version 1 for all six AI Pundits. The pinned Reporter, Romantic, Doomer and Wind-Up profiles require version 2. The migration `20261222103000_draft_spec_references.sql` adds missing draft foreign keys with pointers into the pinned personality registry. It leaves existing and active rows alone. Keep those reference rows private. The registry and each recorded baseline govern the script. No release or voice approval follows from a matching number. Verify a clean database with `tests/spec-versions.local.ts` and compare any differing existing rows before rollout.

Primary expected goals retain their existing `stats.*_xg` IDs in the sealed derivations. Supplemental estimates bind the model, source key, value and rights basis to the pack. The review digest includes the linked source rows except for collection time. The release function locks the rows and checks them against the immutable pack. Changing a cited figure, model or basis invalidates release even after a fresh digest.

`20261222104500_editorial_revision.sql` binds a draft to one sealed pack and a single editorial revision. Its service-only writer checks the coverage date and licensed claim IDs, replaces scripts and their attempt histories in one transaction, clears old production fields and resets the parent verdict. Claim IDs for new runs incorporate the evidence hash and complete claim. Each new performance reserves the current script once. A delayed save must match both revision and production token. Publication retires that worker identifier in the same transaction. A published edition cannot carry it. The review digest omits it and remains verifiable. A prior recording cannot license new speech. A review of a voice remains separate from approval of the actual edition.

Krish decided on 27 December 2026 that a public night may go out with one to five shows. The live database has accepted that since the same day, when two migrations were applied: `20261227120000_public_draft_one_to_six_shows.sql` lets a public night be saved with one to six shows, and `20261227121500_release_one_to_six_shows.sql` lets such a night be released or retired ([what changed](#a-public-night-with-fewer-than-six-shows)). Each listener hears one solo edition. Failed editions can be withheld individually. A small diagnostic stays private. All existing publications retain their historical identifiers. Never run a legacy writer against a partially upgraded release.

The review transaction locks the selected pack’s claims before release. The release retains its evidence, coverage date, revision and publication time through withdrawal. A published take protects the claims it used against edits, deletion and reinstatement. A service operator can quarantine a disputed line while preserving its original wording. A material issue with the recording still requires the [content incident procedure](06-ops.md#content-incident).

### Operational release gates

| Table                | Responsibility                                                |
| -------------------- | ------------------------------------------------------------- |
| `voice_candidates`   | Licensed auditions and one selected voice per pundit          |
| `audio_reviews`      | Full-length human audio scores and notes                      |
| `forecast_models`    | Training window, baseline, held-out metrics, activation       |
| `team_season_status` | Promoted-team and season priors                               |
| `evaluation_matches` | Founder-approved 60-match corpus                              |
| `evaluation_runs`    | Resumable script-generation batches                           |
| `evaluation_reviews` | Blind persona, preference, comprehension, and quality results |
| `editorial_runs`     | Idempotent daily-run claims and workflow state                |
| `rehearsal_runs`     | Deadline and promise-check outcomes                           |
| `release_signoffs`   | Human and operational approvals tied to revision              |
| `release_state`      | Current product release mode and revision                     |
| `release_gate_runs`  | Immutable readiness evaluations                               |

`20261223003000_evaluation_reservations.sql` adds a `reserved` state to the private script ledger. It has zero completed attempts, an empty candidate, no scores and a failed hard gate. The existing unique key reserves a match, AI Pundit, harness and spec version. In one insert a worker acquires the entire missing subset or none of it. At reservation and completion the database checks founder approval and locks any existing match context to reject a disputed result. It refuses to change the identity, retarget a review or overwrite a completed script. A pending reservation stays visible for reconciliation. The stub uses a different harness key. Old rows and their linked reviews stay intact.

`20261223001500_current_audio_reviews.sql` adds the service-only view `current_audio_reviews`. It matches each panel response to the current script revision and release digest, including the recorded take, voice and match facts. It excludes held parents, replaced recordings, stale decisions and impossible timestamps. It preserves negative ratings and keeps notes, reviewer identities and media addresses out of this read. It cannot authorise publication. The underlying audit history is unchanged.

## Database protections

Key functions and triggers:

- `prevent_sealed_evidence_mutation`: protects sealed evidence packs;
- `20261222120000_prediction_lock.sql` reuses `protect_prediction_registration`. PostgreSQL stamps pre-kickoff calls against the scheduled Premier League fixture. The original fields stay locked, including before kickoff. A single settlement must use a finished match, agreeing feeds, the same rule and a matching observation. A missing observation may only produce an unjudgeable record. No historical results are rewritten.
- `protect_published_variant`: protects published scripts and assets;
- `20261222110000_editorial_claims.sql` keeps `claim_editorial_run` atomic across jobs on a coverage date. A non-null `daily_drops.published_at` closes that day to all new claims, even if the parent is later quarantined. The existing service-only `editorial_runs` row holds the current report plus `previous_attempts` for deliberate retries. These summaries retain request and match identifiers, status, start and finish times, and any measured model spend. Missing receipts stay null. Repeat request IDs cannot restart a failed or interrupted run. `daily_drops.generation_cost_usd` covers the shared claim step and scripts in that draft, rounded to four decimal places. `editorial_runs.promise_checks.spend` keeps up to eight decimals and can also account for work that failed before persistence. Neither field includes audio costs.
- The service-only `start_editorial_step` function records the time each paid step was reserved in `editorial_runs.step_starts`. The run ID, owner token, day and mode must still match. A claim check can run once. Each voice can then have one writing step and one recording step on its exact persisted revision. A replacement attempt moves the old timestamps to `previous_attempts[].stepStarts`. An entry shows authorisation to begin. Only the provider receipt can confirm a charge.
- `finish_editorial_attempt` in the same claims migration records a closed attempt and the private rehearsal report together under the active owner. The database computes the next London morning deadline and stores the same completion time for both rows. A failed request for an absent fixture keeps the requested match ID in the report with a null match foreign key. The same owner can reconfirm an identical completion. A publication request cannot complete successfully through this function.
- `20261222112000_reviewed_publication.sql` closes `publish_daily_drop`. Service-only `queue_listening_review` binds the approved machine report and waiting editorial run in one transaction. `edition_review_digest` binds the exact inputs to an `audio_reviews` record. `publish_reviewed_drop` locks and verifies a completed day, the live snapshot, confirmed score, licensed claims, current checks, measurements, voice clearance and named founder decisions. Replaying identical IDs returns the original receipt. No decision or rights assertion is backfilled. See [Review and release](./06-ops.md#review-and-release).
- `20261222121500_reconcile_recording_hold.sql` lets a service operator resolve an interrupted recording. `editorial_runs.draft_revision` ties the run to one set of scripts. It is cleared on a new claim. A failed or expired production can be retired or checked against the current digests and queued for private listening. Either decision preserves the spend receipt or marks an unknown amount. Neither writes a listening approval or releases a file. `tests/recording-hold.local.sql` exercises stale owners and retirement on a disposable database.
- `20261222124500_supersede_listening_review.sql` records `editorial_runs.draft_source_hash` at script storage for a confirmed, unpublished production. It compares local source rows separately from the application’s sealed pack. Only an explicit operator decision on that exact revision and changed pack can retire a pending listening review. The service-only `superseded_reviews` ledger keeps the original report, source and pack hashes, private scripts, object references, checks and review IDs across reuse of the six recording slots. Treat it like private production storage. It excludes production tokens and reviewer identities. The original `audio_reviews` still belongs to the old revision. See [the operator procedure](06-ops.md#retire-a-review-after-a-correction).
- `enforce_profile_billing_guard`: prevents `anon` and `authenticated` callers from self-granting billing state;
- `waitlist_guard`: protects join order and operator fields;
- fixed-search-path migrations harden privileged functions;
- optimized policies cache `auth.uid()` evaluation without widening access.

### The Reporter's shorter show

`20261228150000_release_story_length.sql` replaces `publish_reviewed_drop` once more. For the Reporter only, a show can be released from 60 seconds, where it was 120, and from 165 words a minute, where it was 175. Every other line, the grants and all stored rows stay the same. Krish approved it and it was applied to the live database on 28 December 2026. The function was read back afterwards and matches the file. To undo it, run the same function's create statement from `20261227121500_release_one_to_six_shows.sql` as `create or replace function`.

### A public night with fewer than six shows

Two migrations let a public night go out with one to six shows (Ruling, Krish, 2026-12-27). Krish approved both, and they were applied to the live database on 27 December 2026. The four functions were read back afterwards and match the files. Each migration replaces functions only and changes how many shows a function accepts. No table, stored row or grant changes, and every other line of the four functions is the same.

| Migration | Function | Change |
| --- | --- | --- |
| `20261227120000_public_draft_one_to_six_shows.sql` | `store_editorial_draft` | A public draft may hold one to six scripts, as a private draft already could. None and seven are still refused. |
| `20261227121500_release_one_to_six_shows.sql` | `publish_reviewed_drop` | The reviewed takes can be released from a night of one to six shows. |
| `20261227121500_release_one_to_six_shows.sql` | `resolve_recording_hold`, `supersede_listening_review` | An interrupted night of any size can be sent back for listening or retired, and a corrected one can be retired, unless it holds no show or one that is already released. |

**The second migration gives up one check.** Its three functions counted six stored shows, so each stopped when one had been deleted after the night was saved. None of the three notices that any more: a night with a deleted show can be released, sent back for listening or retired, and the function does not say that a show is missing. A release still stops when the deleted show is one it was asked to release. No product code deletes a stored show. This was run on a throwaway database on 27 December, with the earlier functions and with the new ones.

A database built from these files needs both, in order. With the first alone, a smaller night can be written, paid for and recorded, and its release is then refused with `Incomplete publication request`. `PUBLIC_NIGHT_MIN_VOICES` in `src/lib/pundit/preflight.ts` is 1 since both were applied and read back, and one test pins it. A public night with no approved voice still stops before any paid call.

`pnpm run test:operations` checks every count from none to seven, then releases a night of one and a night of five on a throwaway database, and tries to release a show that was deleted after saving. `src/lib/pundit/migration-contract.test.ts` holds each function to its earlier text with only the count changed.

To undo the change:

1. Set `PUBLIC_NIGHT_MIN_VOICES` back to 6 and deploy it, so no smaller night can start.
2. Let any smaller night that is under way finish or be retired. The earlier functions can do neither.
3. In one transaction, run the earlier `create function` statement for each function again as `create or replace function`: `publish_reviewed_drop` from `20261222112000_reviewed_publication.sql`, `resolve_recording_hold` from `20261222121500_reconcile_recording_hold.sql`, `supersede_listening_review` from `20261222124500_supersede_listening_review.sql` and `store_editorial_draft` from `20261222104500_editorial_revision.sql`.

Replacing a function keeps its owner and its grants. This was run on a throwaway database on 27 December, and the schema afterwards was identical to the one before. Shows already released are not touched.

## RLS and grants

All exposed public tables use RLS. The general policy is:

- public reference and published content: `SELECT` only;
- user data: `auth.uid()` ownership in both policy and query path;
- internal editorial, research, evaluation, and release data: service role only;
- public storage: approved media can be read, while writes require privileged server code.

Never use `user_metadata` for authorization. Never rely on `TO authenticated` without a row ownership condition. Never add `SECURITY DEFINER` to bypass a permission problem.

### What a listener role can read directly

Two migrations close the direct reads. Both were applied to the live database on 27 December 2026 with Krish's yes, and read back.

`20261227090000_released_reads_only.sql` applies to the signed-out role (`anon`) and the signed-in role (`authenticated`):

| Table | Rows a listener role can read | Columns kept private |
| --- | --- | --- |
| `daily_drops` | A completed day that is published, or a rest day | Cost, promise checks, review references |
| `pundit_variants` | A released recording whose day is also released | Raw transcript, voice directions, writer's notes, storage paths, audio checks |
| `episodes` | A released Premier League recap of a finished match with no score dispute | Spoken script, model, voice and verification details |
| `prediction_ledger` | Settled calls only | Both scores and the parent day |
| `forecast_models` | None | All |

`20261227091500_no_public_file_listing.sql` stops both roles listing the files in the two public buckets. A public file still opens from its full address, so existing players, the podcast feed and shared links keep working. A replaced take also still opens for anyone who already has its address. Removing a file is a separate decision.

A new column on these tables is private until a migration grants it. If a page needs one, add the grant and update `tests/listener-reads.local.sql`. `PUBLIC_FORECAST_SCORES_ENABLED` must stay false, because the scores are no longer readable by the public role and `/predictions` would return an error.

`pnpm run test:operations` checks the rows, the columns, the file listing and the public pages for both roles. To undo the change, drop the four restrictive policies, revoke the column grants, then restore the table grants and the two storage policies. That reopens the gap, so hold publication first.

### Local publication boundary check · 22 December 2026

This is the record that led to the change above. The policies it calls proposed are now in the migration chain.

The app checks the public status and publication time of both the day and the recording. The existing table policy on `pundit_variants` tests its own status only. A direct public table read can therefore reach a row marked published even when its parent is withheld or its timestamp is in the future. The example at [tests/release-visibility.local.sql](../tests/release-visibility.local.sql) creates nineteen synthetic rows, tests direct receipt eligibility and exercises two proposed restrictive policies on both listener roles inside a rollback. The local direct reader saw 18 rows. The trial admitted two to each listener role, with all 19 still accessible to the service. It is outside the migration chain. An access change needs separate approval, a review of historical rows and staging checks, including existing public media URLs, which table policies cannot withdraw. No change to the live read policies is implied.

**Checked on a local database, 23 December 2026.** Row visibility and field visibility are separate decisions. A direct anonymous read on a restored synthetic database included the transcript, storage path, provider voice reference and audio checks for two released children, one of them under a subsequently withdrawn parent. The published parent also exposed the generation cost. A row rule alone cannot limit which columns travel with an eligible recording. Test both read boundaries, the media bucket and the current and older clients before deployment. The worker identifier change above addresses one field only. On 23 December the local Today and direct edition readers stopped requesting the raw transcript and performance plan, request only the selected claim IDs from the thesis, and send none of those worker fields to the client. A JSON path still requires column access to `thesis`. Only the existing server evidence reader retrieves that path and the parent’s `review_pack_id` in this revision. It must match the exact day, edition, AI Pundit and release timestamps read by the public role. A private response cannot supply a script or URL to a listener. Test the older reader before narrowing either column. This is a finding on the proposed local schema. Deployed access remains unverified.

## Storage

| Bucket     | Content                     | Access                        |
| ---------- | --------------------------- | ----------------------------- |
| `episodes` | Legacy and mastered audio   | Public read, privileged write |
| `share`    | Share cards and share media | Public read, privileged write |
| `ft-review` | Recordings and artwork awaiting or after release, served through the app | No public access, service only |

The delivery path uses the private bucket `ft-review`, or another named in `FT_REVIEW_BUCKET`. Krish approved `ft-review` on 28 December 2026. It was created that day with no access policies, and signed-out and signed-in roles were refused reads and writes. The application has no bucket creation, policy or public upload fallback. The storage owner must confirm on a disposable canary that anonymous and ordinary signed-in accounts cannot list, read, overwrite or delete objects. A private bucket flag cannot prove row policies. All access changes require approval.

New recordings and artwork use full SHA-256 digests. The writer reads the bytes back and checks identity even on a conflict. It stores a delivery address, never a signed URL. The app checks release, date, revision, digest and path before serving `/api/public/media/:id/:pundit/:file`. Whole-file reads verify the digest. Range requests check the type, boundaries and total size against the verified private object. Legacy public objects remain public. Never overwrite a published file in place.

AI Pundit avatars do not use storage. The public component derives stable SVG geometry from the daily-drop and `PunditId` values.

## Migration order

The schema evolves additively:

1. June base schema and magic-engine extension;
2. July billing, waitlist, generation-request, and audio-byte additions;
3. August enrichment and narration additions;
4. `20260808194138_pundit_intelligence_system.sql`;
5. `20260808200000_operational_release_gates.sql`;
6. search-path and auth-RLS hardening migrations;
7. `20260904120000_founder_launch_override.sql`;
8. `20260905010000_widen_harness_attempt_limit.sql`, `20260905020000_record_drop_generation_cost.sql`, `20260905060000_publish_the_variants_that_passed.sql`, and `20260905080000_keep_shot_location_from_the_provider.sql`.
9. September intake receipts and source estimates, then `20261220120000_daily_listens.sql`.

Sixteen ordered migrations follow those 21 files. They were applied to the live database on 26 December 2026. They include intake and match storage, listen validation, private voice references, the editorial transaction and review, prediction and archive controls, correction handling and the three 23 December reporting and evaluation changes. Six more follow them: the switched-off share count, the two direct-read limits, the two that allow a night of one to six shows, and The Reporter's shorter show. Rehearse the full sequence on a disposable database. Current readers need the corresponding schema. See [operations](06-ops.md#deployment) before planning a transition.

For a new change:

1. create a timestamped migration with the Supabase CLI;
2. define constraints before policies depend on them;
3. add explicit grants, RLS, and least-privilege policies;
4. add immutability or idempotency protections where publication or audit data is involved;
5. run focused contract tests, migration verification, and database advisors;
6. apply only to the confirmed target;
7. read the result back and regenerate TypeScript types.

Do not drop audit, prediction, receipt, or published-content records during incident response.
