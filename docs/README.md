# Full Time documentation

**Every page here serves one outcome: listeners who come back within the same week (target and deadline: [`NORTH_STAR.md`](./NORTH_STAR.md)). Where that stands today, and the next step, is in [`../NOW.md`](../NOW.md).**

For the current coverage gap, see the [engineering closeout](19-release-state.md#match-mornings-engineering-closeout), [release checklist](launch-checklist.md) and [rollback steps](06-ops.md#rollback).

This handbook is the operating contract for Full Time. It serves founders, product and engineering agents, operators, reviewers, support, marketers, sellers, and partners who need current answers without guessing from the codebase.

- **Status:** Current documentation index
- **Owner:** Founder and product
- **Purpose:** Route every reader and autonomous agent to the right source of truth.
- **Last reviewed:** 2026-12-26
- **Production authority:** GitHub `main` plus observed behavior on the current Vercel production deployment

## Source-of-truth order

When two records conflict, use this order:

1. Code, migrations, tests, and live readback for implemented or deployed facts.
2. [`product-state.json`](./product-state.json) for the machine-readable product, commercial state, known gaps, claim boundaries, and source paths.
3. [`00-product.md`](./00-product.md) for product doctrine and intended experience.
4. [`18-world-class-pundit-system.md`](./18-world-class-pundit-system.md) for the current implementation map.
5. [`19-release-state.md`](./19-release-state.md) for what is live, disabled, blocked, or awaiting evidence.
6. The role-specific current guide below.
7. Historical and proposed records, which never direct current work.

Never convert a roadmap decision into a live claim. Never convert an implemented control into proof that the product is reliable, loved, licensed, or ready to sell.

## Read by task

Before you raise the quality of any part, or review work on one, read the [quality manual](./QUALITY_MANUAL.md). It opens with the six steps between today and one published show.

Where a guide calls work of 22 or 23 December 2026 local, a branch or proposed, that work was merged to `main` on 23 December. The [engineering closeout](./19-release-state.md#match-mornings-engineering-closeout) says what is still read live.

For scripts, voice performance and growth audio selection, read the [spoken production and listening standard](./24-listening-standard.md). It distinguishes an implementation candidate, an approved audition and a full-length listening verdict.

For persona ownership, versioning and how creative feedback reaches the real pipeline, read the [product personality system](./25-personality-system.md).

For the current alpha sprint, read the [alpha readiness handoff](./26-alpha-readiness-handoff.md) before changing the writer or evidence intake. It connects the product decision, the latest run evidence, and the next actions; `NOW.md` remains the current status router.

| Need                          | Read first                                               | Then                                                                                   |
| ---------------------------------------------------------------------- | -------------------------------- | -------------------------------------------------------------------------------------- |
| Know what outcome to push     | [`NORTH_STAR.md`](./NORTH_STAR.md)                       | [`../NOW.md`](../NOW.md), "What is next"                                             |
| Know where it is right now    | [`../NOW.md`](../NOW.md)                                 | [`19-release-state.md`](./19-release-state.md), [`product-state.json`](./product-state.json) |
| Know where it is going        | [`22-vision-and-beta.md`](./22-vision-and-beta.md)       | [`12-roadmap.md`](./12-roadmap.md), [`00-product.md`](./00-product.md)                 |
| Explain the product           | [`product-state.json`](./product-state.json)             | [`00-product.md`](./00-product.md), [`01-brand.md`](./01-brand.md)                     |
| Change the product            | [`00-product.md`](./00-product.md)                       | [`02-developer.md`](./02-developer.md), owning code and tests                          |
| Market the live beta          | [`21-go-to-market-agent.md`](./21-go-to-market-agent.md) | [`07-marketing.md`](./07-marketing.md), [`01-brand.md`](./01-brand.md)                 |
| Sell or discuss a partnership | [`21-go-to-market-agent.md`](./21-go-to-market-agent.md) | [`08-sales.md`](./08-sales.md), [`11-legal.md`](./11-legal.md)                         |
| Answer a user                 | [`10-support.md`](./10-support.md)                       | owning product or legal guide                                                          |
| Operate or release            | [`19-release-state.md`](./19-release-state.md)           | [`06-ops.md`](./06-ops.md)                                                             |
| Review evidence or safety     | [`05-content-safety.md`](./05-content-safety.md)         | [`03-architecture.md`](./03-architecture.md), [`04-data-model.md`](./04-data-model.md) |
| Join the project as an agent  | [`13-agent-handoff.md`](./13-agent-handoff.md)           | role-specific guide                                                                    |

## Document catalog

| File                                                                   | Status                           | Owner and use                                                                          |
| ---------------------------------------------------------------------- | -------------------------------- | -------------------------------------------------------------------------------------- |
| [`../NOW.md`](../NOW.md)                                               | Current, steward-maintained      | Router: what Full Time is, where it is at the recorded head, what changed, and where the detail and history live |
| [`NORTH_STAR.md`](./NORTH_STAR.md)                                     | Current, only Krish changes it   | The outcome, its number, target, deadline and weekly ladder |
| [`QUALITY_MANUAL.md`](./QUALITY_MANUAL.md)                             | Current                          | What good means for each live part, the check that holds it, and what stands before the next show |
| [`HARNESS_CONTEXT.md`](./HARNESS_CONTEXT.md)                           | Generated, do not edit           | This repository's operating context, written by the ai-harness workflow |
| [`product-state.json`](./product-state.json)                           | Current, machine-readable        | Product facts, shipped behavior, known gaps, offer state, claims, and evidence paths   |
| [`00-product.md`](./00-product.md)                                     | Current                          | Product promise, user experience, doctrine, scope, and launch standard                 |
| [`01-brand.md`](./01-brand.md)                                         | Current                          | Playful AI-native voice, visual system, generated avatars, terminology, and copy rules |
| [`02-developer.md`](./02-developer.md)                                 | Current                          | Setup, repository map, invariants, tests, and safe change patterns                     |
| [`03-architecture.md`](./03-architecture.md)                           | Current                          | System topology, Today response, trust boundaries, workflows, and failure behavior     |
| [`04-data-model.md`](./04-data-model.md)                               | Current                          | Schema, ownership, RLS, immutability, and migration map                                |
| [`05-content-safety.md`](./05-content-safety.md)                       | Current and binding              | Evidence licensing, proof cards, humour safety, disclosure, and incidents              |
| [`06-ops.md`](./06-ops.md)                                             | Current runbook                  | Schedules, rehearsals, publication, deployment, incidents, and rollback                |
| [`launch-checklist.md`](./launch-checklist.md)                         | Proposed release checks          | Verify the coverage gap, direct access, review decisions and two match mornings         |
| [`07-marketing.md`](./07-marketing.md)                                 | Current pilot-beta playbook      | Audience, positioning, channel rules, proof, copy, and launch discipline               |
| [`08-sales.md`](./08-sales.md)                                         | Current commercial posture       | What can be offered, qualified, promised, declined, or escalated                       |
| [`09-growth.md`](./09-growth.md)                                       | Current                          | Product metrics, events, loops, and experiment policy                                  |
| [`10-support.md`](./10-support.md)                                     | Current                          | Approved answers, diagnosis, current gaps, and escalation                              |
| [`11-legal.md`](./11-legal.md)                                         | Current posture, counsel pending | Privacy, rights, disclosure, processors, billing, and takedown rules                   |
| [`12-roadmap.md`](./12-roadmap.md)                                     | Current                          | Remaining work, implementation gaps, deferrals, and decisions                          |
| [`13-agent-handoff.md`](./13-agent-handoff.md)                         | Current                          | Fast orientation and safe handoff for engineering and commercial agents                |
| [`18-world-class-pundit-system.md`](./18-world-class-pundit-system.md) | Current                          | Implemented AI Pundit system and release controls                                      |
| [`19-release-state.md`](./19-release-state.md)                         | Current                          | Live source, enabled state, gaps, blockers, and next operator sequence                 |
| [`20-research-intake.md`](./20-research-intake.md)                     | Current                          | Private source intake, rights attestation, and corpus procedure                        |
| [`21-go-to-market-agent.md`](./21-go-to-market-agent.md)               | Current and binding              | Autonomous marketing and sales briefing, proof map, objections, and action limits      |
| [`22-vision-and-beta.md`](./22-vision-and-beta.md)                     | Current                          | Why Full Time exists, where it is going, the pilot beta, feedback, and the December release bar |
| [`23-answer-hub.md`](./23-answer-hub.md)                               | Current                          | The `/answers` hub: quality bar, question sourcing, weekly brief, and how to add a post |
| [`24-listening-standard.md`](./24-listening-standard.md)               | Current                          | Spoken writing, audition, recording and complete listening review bar                 |
| [`25-personality-system.md`](./25-personality-system.md)               | Current                          | Versioned product persona ownership, voice continuity and growth boundary            |
| [`26-alpha-readiness-handoff.md`](./26-alpha-readiness-handoff.md)     | Current continuation route       | Alpha decisions, evidence intake history, editorial limits and next sequence         |
| [`27-voice-tools.md`](./27-voice-tools.md)                             | Current, local tools only        | Soundbites and the club opener cut at pauses with the disclosure burned in, the morning push disclosure, and the audio critic stop |
| [`28-match-data-access.md`](./28-match-data-access.md)                       | Restored 28 December 2026        | Why the match-data service has refused requests from October to December, and how it came back                                     |
| [`29-share-count.md`](./29-share-count.md) | Built, switched off | Counting new listeners who arrive from a shared link: the rules, the two locks, what it would store and what must happen first |
| [`premier-league-evidence-actions.md`](./premier-league-evidence-actions.md) | Current, internal only | Scheduled private evidence intake to Drive: cadence, secrets by name, failure modes, cutover |
| [`../src/routes/README.md`](../src/routes/README.md)                   | Current                          | Every route, who can reach it and what it returns |
| [`../codex/README.md`](../codex/README.md)                             | Current                          | How a session queues art, motion and animation work for the build computer |
| [`history/LOG.md`](./history/LOG.md)                                   | Append-only log                  | Dated record of reconciliations, moves, and archived documents; never describes current behavior |

Three files in this folder never direct current work: `14-build-plan.md` and `15-access-and-waitlist-plan.md` are historical, and `16-ask-your-pundit.md` is a proposal that was not built. Number 17 remains intentionally unused.

## Shared vocabulary

| Term               | Meaning                                                                                                 |
| ------------------ | ------------------------------------------------------------------------------------------------------- |
| AI Pundit          | The user-facing name for one of the six AI-made football perspectives                                   |
| Coverage date      | The London calendar date represented by a daily drop                                                    |
| Daily drop         | One coverage date, shared evidence, and up to six AI Pundit variants                                    |
| Variant or edition | One AI Pundit's thesis, script, performance, audio, assets, and status                                  |
| Proof card         | A public plain-English claim, supporting sealed facts, and an evidence boundary                         |
| Evidence pack      | Immutable facts, derivations, provenance, and unavailable evidence for one match                        |
| Hard gate          | A binary rule whose failure blocks publication                                                          |
| Harness            | An internal independent review of one qualitative dimension; never primary public copy                  |
| Settled record     | A completed AI Pundit claim showing what was said, what happened, and what was missed                   |
| Pre-launch         | The state before 2026-09-04: preview visible while automated publication, billing, and public launch stayed disabled |
| Live beta          | The state since the 2026-09-04 founder override: public, free, each edition released by a person after listening, external launch gates waived and open                                                                                         |
| Pilot beta         | The live beta run as a B2C pilot since 2026-10-16: invited Premier League fans, feedback to krish@fulltime.fm, and a written bar for the release, which will miss its December 2026 target ([`22-vision-and-beta.md`](./22-vision-and-beta.md)) |
| Launch-ready       | Every revision-bound editorial, audio, operational, rights, legal, accessibility, and human gate passes |

## Documentation rules

Every current Markdown guide must state status, owner, purpose, and a review date. Current claims must link to code, a migration, a live readback, or `product-state.json`. Public terminology uses **AI Pundit**, while technical identifiers stay unchanged when compatibility requires it.

Run:

```powershell
pnpm run docs:check
```

The check validates the product-state schema, current-document metadata, navigation contract, `/feed` redirect, core terminology, relative links, and that this index names every guide in the folder. Since 2026-12-24 it runs on every pull request in `verify.yml`, with the check on the quality manual. It supplements review; it does not prove deployment parity or commercial readiness.

## Maintaining the handbook

1. Change behavior and its owning document together.
2. Update `product-state.json` when shipped behavior, a known gap, offer state, or claim boundary changes.
3. Update [`19-release-state.md`](./19-release-state.md) only when live state or release evidence changes.
4. Add a dated record to [`12-roadmap.md`](./12-roadmap.md) when doctrine changes.
5. Update [`21-go-to-market-agent.md`](./21-go-to-market-agent.md) when an offer, audience, proof, objection, or autonomy boundary changes.
6. Run documentation and repository checks before merging.
7. The docs steward validates [`../NOW.md`](../NOW.md) on every push to `main` and reconciles it and [`history/LOG.md`](./history/LOG.md) against the code nightly. It never edits source and never deletes a document; superseded documents move to `history/` with a banner.
