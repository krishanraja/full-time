# 05 - Editorial quality and content safety

- **Status:** Current and binding
- **Owner:** Editorial, product, engineering, and legal
- **Purpose:** Define what Full Time may claim, how humour works, what blocks publication, and how incidents are handled.
- **Last reviewed:** 2026-12-24

## Core rule

Full Time can be bold about judgments only because it is strict about facts.

> Facts are closed-world and verified. Interpretations may differ. Predictions are timestamped. Mistakes are acknowledged plainly.

The system publishes nothing rather than publish a factual error, unsupported tactical claim, unlicensed entity or number, unsafe joke, copied expression, broken narration, or evasive receipt.

Public copy calls the six products AI Pundits. The playful surface does not lower the evidence standard.

## Evidence licensing

Every factual or analytical statement points to evidence IDs. A claim is rejected before prose if it:

- has no evidence reference;
- is stronger than its evidence;
- needs film, tracking, reporting, or private context that is absent;
- turns correlation into intent;
- uses a number, entity, score state, or consequence outside the licensed pack;
- treats a good outcome as proof of a good decision;
- presents an unfalsifiable counterfactual or prediction;
- hides missing evidence that would materially change the judgment.

Structured match data may support recorded events, statistics, game state, variance, and calibrated expectations. It does not prove pressing shapes, spacing, body position, coaching intent, confidence, effort, leadership, or dressing-room politics.

### Match measurements

Check related counts together before calculating a rate or attaching a proof line. A location split must add up to the shot total when all three are available. Shots on target and blocked shots are separate parts of that total. Possession can differ from a combined 100 by one point for rounding. A conflicting group removes the affected inputs and dependent calculations from a new pack. Check the combined primary and supplementary evidence. Never use an additional source to bypass a known disagreement. A historical proof card that relies on inconsistent figures is withheld in full. Sealed records stay intact.

### Earlier results

Treat a dated score as one example. A missing fixture leaves no row, even if both feeds agree on every score we hold. Use the date and opponent, or limit a points comparison to the recorded sample. Never infer the last meeting or a winning streak. This applies to old recap templates, the daily writers and public proof. Review paraphrases by ear, particularly when a writer drops the words that limit a comparison.

### Expected goals

A recorded goal is a fact. Expected goals and differences between estimates need an identified provider or model. Preserve zero, omit negative or unattributed figures and compare the same side across distinct models. The private pack records a supplemental source’s declared rights basis. Keep that field out of model prompts and public proof.

Check the team, figure and attribution while listening. A model cannot prove who deserved to win. A decimal estimate cannot stand in for a shot count. The automated checks catch common phrasings and leave judgment to the reviewer. Public proof keeps attributed lines in view, recomputes differences from the cited figures and drops an unsupported comparison, including on older editions.

### League position

From 2026-09-21 the evidence pack may carry a league table for the two clubs in the match, taken from a standings snapshot captured at or after kickoff. It licenses exactly what the snapshot states: a position, a points total, matches played, and the gap between the two. A positional statement is licensed the same way a number is, by citing the evidence that carries it, and is refused when the pack carries no table. That is a tightening as well as an unlock: the score-derived number licence makes small integers available, so "fourth in the table" was sayable before with no table in the evidence at all.

Season-level outcomes stay unavailable whatever the table says. Relegation, survival, the title, European qualification, promotion and the play-offs all depend on matches remaining, on other clubs' fixtures, or on a competition's qualification rules, and a standings snapshot carries none of those. A table says a side is fourth; it does not say that fourth is a European place this season.

Ruling (Krish, 2026-09-21): licence it, do not open it.

## Public proof cards

New releases carry the exact reviewed pack. Withdrawing a claim removes that line from the public reader. The scoreboard continues to use the version the recording describes, even when a later repair exists or the claim lookup fails. For earlier editions without a stored review reference, licensed claims still identify the pack where possible.

`Show me why` is a deterministic projection from licensed claims and sealed evidence. A public card contains a plain claim, one to three supporting fact lines, and an evidence boundary. It never exposes raw provider payloads, private research, internal prompts, or a request-time model explanation. A claim with no supporting referenced evidence produces no card.

The local 22 December change formats the existing sealed rows for supporters. An event names the minute including any added time, the club and the players whose roles the row supports. A substitution and an own goal preserve direction. A running score must match the linked goal's time and both scores in the label. An ambiguous identifier, inconsistent event or impossible date contributes no line. Earlier results carry a date and keep the named side's score first for form. The display cannot amend a pack, supply missing evidence or clear a review.

## Claim and script sequence

1. Code constructs and seals the evidence pack.
2. The claim laboratory licenses candidate analysis.
3. Each pundit selects a thesis and states what would change its mind.
4. A ten-beat outline separates story, evidence, judgment, counterpoint, humour, and prediction.
5. The writer realizes the approved outline in 220 to 500 spoken words for The Reporter, or 330 to 450 for the other personas. A Reporter recording lasts 60 to 180 seconds and the others 120 to 180. The versioned profiles hold these limits ([`24-listening-standard.md`](./24-listening-standard.md)); factual, editorial, audio and publication checks still apply.
6. Hard gates and independent qualitative harnesses review the same candidate.
7. Only failed beats may change, for a bounded number of rounds (`PUNDIT_MAX_ATTEMPTS`, default two, ceiling ten). The first draft that a free check refuses before any judge reads it does not use up a round; the loop stops early when a round changes the prose without changing the verdict.
8. Persistent safe-but-forgettable output is quarantined.

Independent judges never rewrite the whole script. The showrunner owns repairs so personality does not dissolve through serial rewrites.

## Hard gates

Any failure blocks publication:

- factual accuracy and licensed entities;
- score, number, event, attribution, and consequence identity;
- evidence-to-claim entailment and causal strength;
- unsupported-tactics and unavailable-context prohibition;
- outcome-versus-decision separation;
- falsifier, kickoff timestamp, and settlement-rule validity;
- research originality and recognizable-imitation prohibition;
- humour safety;
- display-script and spoken-script semantic identity;
- transcription, numerical, pronunciation, and selected-voice fidelity;
- required asset and publication promises.

## Qualitative harnesses

| Dimension                 | Floor | Passing behavior                                    |
| ------------------------- | ----: | --------------------------------------------------- |
| Insight                   |   4/5 | Finds a non-obvious, supported implication          |
| Clarity                   |   4/5 | A casual fan can restate the claim after one listen |
| Judgment                  |   4/5 | Makes a decision and gives its reason               |
| Outcome separation        |   4/5 | Separates process from result when relevant         |
| Probability               |   4/5 | Handles uncertainty and sample size correctly       |
| Independence              |   4/5 | Does more than repeat consensus                     |
| Story                     |   4/5 | Has setup, turn, consequence, and close             |
| Persona                   |   4/5 | Could plausibly come only from the selected pundit  |
| Humour                    |   3/5 | Earned, original, relevant, and persona-specific    |
| Memorability              |   4/5 | Leaves one useful line or concept                   |
| Restraint                 |   4/5 | Stops where the evidence stops                      |
| Prediction/accountability |   4/5 | Registers or grades a falsifiable thesis plainly    |

Scores never average across dimensions. A joke cannot compensate for weak football intelligence.

Since 2026-09-05 the writer and every judge read the same written standard per dimension (`src/lib/pundit/dimensions.ts`), taken from what the judges had actually rejected on real scripts. Since 2026-09-06 the scale is anchored: four is the standard of a good professional match report with real shortcomings, not a flawless one. The judge calibration harness in [`06-ops.md`](./06-ops.md) checks the bar against writing already agreed to be good before a failed run is read as six bad scripts.

## Humour policy

Good humour sharpens the argument. It uses surprise, specificity, timing, relevance, and persona fit.

Allowed targets:

- decisions and contradictions;
- institutions and club PR;
- match situations and statistical absurdity;
- rivalry, status, and football culture;
- the pundit's own habits or analytical limitations.

Prohibited targets:

- injuries, grief, protected traits, private lives, or mental health;
- personal humiliation, dehumanization, cruelty, or abuse;
- unsupported claims about character, effort, confidence, or leadership;
- recognizable jokes, phrasing, or performance copied from a living pundit or research source.

The Wind-Up may sting. The Doomer may escalate. Both return immediately to evidence.

## Research originality

NotebookLM and approved video sources are research workbenches, not production writers or match-data sources.

- Every research source records permission, allowed use, attribution, approval, and expiry.
- Only approved `ConceptCard` records enter the corpus.
- Cards abstract a technique or mechanism; they do not copy source language.
- Originality checks retain source-language spans so the comparison is auditable.
- No general YouTube transcript scraper is permitted.
- Corpus changes trigger the held-out editorial suite.

The 23 December local worker checks each accepted card against its recorded source IDs. Every referenced source needs a current approval, a recorded basis and `internal_evaluation` permission. The comparison needs at least one usable five-word span on each card. The worker stops if an accepted card cannot be checked. An empty set contributes no comparison and cannot pass the launch evidence check. Nothing about this check grants quotation or public reuse.

Private excerpts stay in the worker doing the comparison. The durable handoff carries a fingerprint of the comparison inputs. Before writing, the queued worker or direct rehearsal checks that fingerprint and the permissions again after the claim step. The shared draft store checks the fingerprint before saving. A recovery checks it before commissioning a judge. A script awaiting narration, reuse or a new release is checked against the current approved material again. A new overlap at the existing 0.82 threshold or a lapsed permission stops it. Keep the sources stable through review. If a source changes during a run, hold the result and reconcile all decisions with the rights owner. Historical audit records remain private.

## Prediction integrity

- Public predictions lock before kickoff.
- Every claim includes a measurable rule and falsifier.
- Settlement uses the registered rule, not a post-match reinterpretation.
- Wrong predictions remain public.
- The language gate rejects evasions such as claiming to be right "in principle" after the test failed.
- `unjudgeable` requires missing settlement evidence, not embarrassment.

## Narration integrity

- Display and spoken scripts must preserve meaning.
- Code, not the writer, renders allowlisted delivery directions.
- A transcription outage blocks approval.
- A missing or unverified proper name blocks the affected narration.
- Numbers must survive synthesis exactly.
- Wrong voice, clipped words, repetition, monotone, overacting, misplaced emphasis, and synthesis artifacts trigger quarantine.
- Full-length samples, not demos alone, determine voice approval.
- Living-pundit voice cloning or imitation is prohibited.

## User disclosure

Public settings and player surfaces must make clear that AI Pundits generate scripts from checked structured match data, voices are synthetic, and no copyrighted broadcast audio is used. Do not hide or soften that disclosure in an experiment.

The same three facts travel with the audio wherever it goes outside the player (2026-12-04):

- **The morning push** says them in its body, because it is the first thing a subscriber sees of a new show (`src/lib/api/push-payload.ts`, `SYNTHETIC_VOICE_DISCLOSURE`; the service worker's fallback body in `public/sw.js` carries the same line, and `push-payload.test.ts` holds both).
- **Every soundbite and club opener clip** has the disclosure burned into the picture for its whole length and written into the file's comment tag (`src/lib/voice/soundbites.ts`, `CLIP_DISCLOSURE`). The voice vendor and the match data providers are never named in clip metadata, captions or the clip manifest; the renderer refuses to write them. See [`27-voice-tools.md`](./27-voice-tools.md).

## Incident response

If harmful, unsupported, copied, or factually wrong content appears:

1. pause release state and disable publication flags;
2. preserve the drop, variant, evidence pack, claims, harness versions, script, audio, and registered prediction;
3. quarantine the affected item without substituting another persona;
4. identify the smallest failed control;
5. add an adversarial regression case;
6. rerun the held-out suite and required human review;
7. publish a correction or receipt when users saw the failure;
8. resume only after the relevant editorial, legal, and founder sign-offs.

Never delete a prediction or receipt to make the record look better.
