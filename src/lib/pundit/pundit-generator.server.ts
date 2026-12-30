import { sayableNames } from "./spoken-names";
import { evidenceHash } from "./evidence";
import { z } from "zod";
import { DIMENSION_STANDARDS, SCORE_ANCHORS, SCORING_INSTRUCTION } from "./dimensions";
import { dedupeClaims, licenseClaims } from "./claim-lab";
import { modelNames } from "./model-selection.server";
import { modelJson } from "./model-json.server";
import {
  BudgetExceededError,
  measureModelStep,
  ModelAnswerError,
  ModelDeadlineError,
  onStepMeter,
  spentThisStepUsd,
  UnknownUsageError,
} from "./model-cost";
import {
  publicationDecision,
  requestedRepairs,
  runHardGates,
  validateQualitativeScores,
} from "./harness";
import { getPunditSpec } from "./specs";
import { spokenWordRange, spokenDurationRange } from "./spoken-length";
import { LISTENING_STANDARD_VERSION, spokenStyleBrief } from "./spoken-style";
import {
  compilePersonalityBaseline,
  getPersonalityProfile,
  getSharedPersonality,
} from "./personality/registry";
import { TAG_ALLOWLIST } from "@/lib/api/narration.server";
import { sha256Hex } from "./hash";
import { maxSourceSimilarity } from "./research-originality";
import type {
  AnalysisClaim,
  BeatName,
  BeatOutline,
  EvidencePack,
  HarnessResult,
  PerformanceBeat,
  PunditId,
  PunditThesis,
  PunditVariantCandidate,
  QualitativeHarness,
} from "./types";

const claimSchema = z.object({
  claims: z.array(
    z.object({
      type: z.enum([
        "fact",
        "mechanism",
        "decision_quality",
        "probability",
        "counterfactual",
        "opinion",
        "prediction",
      ]),
      thesis: z.string().min(1),
      evidenceRefs: z.array(z.string()).min(1),
      confidence: z.number().min(0).max(1),
      alternativeExplanation: z.string().optional(),
      missingEvidence: z.array(z.string()).optional(),
      falsifier: z.string().optional(),
      evaluationRule: z
        .object({
          metric: z.string(),
          operator: z.enum(["gt", "gte", "lt", "lte", "eq", "between"]),
          value: z.union([z.number(), z.string(), z.tuple([z.number(), z.number()])]),
          window: z.string().optional(),
        })
        .optional(),
    }),
  ),
});

const beatNames = [
  "hook",
  "match_story",
  "evidence",
  "explanation",
  "judgment",
  "counterpoint",
  "humour",
  "portable_line",
  "prediction_or_receipt",
  "close",
] as const;

/** A model asked for an optional field answers either by omitting it or by
 *  writing an explicit null. Both mean "no value", so both are accepted and
 *  normalised to undefined rather than failing the whole draft. */
function optional<T extends z.ZodTypeAny>(schema: T) {
  return schema.nullish().transform((value: z.infer<T> | null | undefined) => value ?? undefined);
}

/** The same, for a list field whose absence means "nothing". */
function optionalList<T extends z.ZodTypeAny>(schema: T) {
  return schema.nullish().transform((value: z.infer<T> | null | undefined) => value ?? []);
}

/** The words, and what each part is for, are strict. How a part is read is only
 *  a label: on 2026-12-28 one unknown `pace` threw away two paid scripts, so an
 *  unusable label now falls back to a neutral reading. The recording is still
 *  measured and heard before anything is released. */
export const beatSchema = z.object({
  name: z.enum(beatNames),
  text: z.string().min(1),
  intent: z.enum([
    "setup",
    "explanation",
    "evidence",
    "pivot",
    "verdict",
    "punchline",
    "prediction",
    "receipt",
  ]),
  pace: z.enum(["slow", "measured", "brisk"]).catch("measured"),
  energy: z.number().int().min(1).max(5).catch(3),
  pauseBeforeMs: optional(z.number().int().min(0).max(1500)).catch(undefined),
  emphasis: optional(z.array(z.string())).catch(undefined),
  direction: optional(z.string()).catch(undefined),
});

/** Writers sometimes return the ten beats keyed by beat name instead of as an
 *  ordered array. Accept that shape by folding the key back into `name`, in
 *  canonical beat order, so validation judges the content rather than the
 *  container. Anything else is passed through for the schema to reject. */
export function normaliseBeats(value: unknown): unknown {
  if (Array.isArray(value) || !value || typeof value !== "object") return value;
  const entries = Object.entries(value as Record<string, unknown>);
  const known = new Set<string>(beatNames);
  const ordered = [
    ...entries
      .filter(([name]) => known.has(name))
      .sort(([a], [b]) => beatNames.indexOf(a as BeatName) - beatNames.indexOf(b as BeatName)),
    ...entries.filter(([name]) => !known.has(name)),
  ];
  return ordered.map(([name, beat]) =>
    beat && typeof beat === "object" && !Array.isArray(beat)
      ? { name, ...(beat as Record<string, unknown>) }
      : beat,
  );
}

const draftSchema = z.object({
  thesis: z.object({
    headline: z.string(),
    judgment: z.string(),
    selectedClaimIds: z.array(z.string()).min(1),
    rejectedClaimIds: z.array(z.string()),
    counterpoint: z.string(),
    changeMyMind: z.string(),
    predictionClaimId: optional(z.string()),
  }),
  beats: z.preprocess(normaliseBeats, z.array(beatSchema).length(10)),
});

/** Exported so the null tolerance above stays covered by a test. */
/** A span the judge cites, however it chooses to send it.
 *
 *  A judge given a fuller rubric started citing several spans and returned a
 *  list where the schema wanted a string. That killed a paid run outright: the
 *  step throws, the workflow fails, and every variant already written is lost.
 *  What the judge means is unambiguous either way, so both shapes are accepted
 *  and a list is joined. */
function citedSpan() {
  return optional(
    z
      .union([z.string(), z.array(z.string())])
      .transform((value) => (Array.isArray(value) ? value.filter(Boolean).join(" | ") : value)),
  );
}

/** The same tolerance, for the fields that carry a judge's reasoning.
 *
 *  `failure` and `requestedRepair` were strict strings while `evidenceSpan`
 *  had already been widened, and the reason for widening it applies verbatim:
 *  a judge asked to name EVERY unsupported assertion has a list, and whether
 *  it sends one string or an array of them is a formatting preference, not a
 *  difference of meaning.
 *
 *  Probed against gpt-5.6-terra on 2026-09-21 before it ever served a paid
 *  run, it answered `"failure": ["...", "..."]`. Under the strict schema every
 *  rejection would have failed to parse and been recorded against the variant
 *  as "did not return a usable judgement" - quarantining scripts for the
 *  judge's punctuation, which is the fault this file spent the evening
 *  removing. */
const citedText = citedSpan;

/** Beat names the judge offers, with anything unrecognised dropped rather than
 *  taken as grounds to throw the whole judgement away.
 *
 *  `failedBeats` steers a repair round at a beat. It is advisory: losing it
 *  costs the writer a hint, while losing the judgement costs the script. A
 *  strict z.enum() spent the second to save the first - on 2026-09-21 a judge
 *  answered "changeMyMind", which is a real field on the thesis and not a beat,
 *  and its entire verdict was discarded and recorded against the variant as
 *  "did not return a usable judgement". */
const advisoryBeats = optionalList(
  z
    .array(z.string())
    .transform((values) =>
      values.filter((value): value is (typeof beatNames)[number] =>
        (beatNames as readonly string[]).includes(value),
      ),
    ),
);

export const judgeSchema = z.object({
  score: z.number().int().min(1).max(5),
  evidenceSpan: citedSpan(),
  failure: citedText(),
  requestedRepair: citedText(),
  failedBeats: advisoryBeats,
});

/** A fail-closed gate that rejects a script without saying what is unsupported
 *  gives the writer nothing to repair, so it fails the same beats on every
 *  attempt. A rejection must carry its reason. */
export const hardJudgeSchema = z
  .object({
    passed: z.boolean(),
    evidenceSpan: citedSpan(),
    failure: citedText(),
    requestedRepair: citedText(),
    failedBeats: advisoryBeats,
  })
  // A rejection still has to say what is unsupported and where - a repair round
  // cannot fix what nobody named. But the reason does not have to arrive in the
  // field we happened to ask for. Four of six judges on the 2026-09-20 drop put
  // it in the repair or the cited span and left `failure` empty, and all four
  // verdicts were thrown away for it, which failed six scripts on a schema
  // detail rather than on their prose.
  //
  // So take the reason wherever the judge put it, and keep refusing only when
  // there is genuinely nothing to hand the writer.
  .transform((value) => {
    if (value.passed || value.failure?.trim()) return value;
    const salvaged = value.requestedRepair?.trim() || value.evidenceSpan?.trim();
    return salvaged ? { ...value, failure: salvaged } : value;
  })
  .refine((value) => value.passed || Boolean(value.failure?.trim()), {
    message: "A rejection must state what is unsupported and where.",
    path: ["failure"],
  });

/** How many repair rounds a single variant gets before it is quarantined.
 *
 *  Cost scales almost linearly with this: a round is one writer call plus
 *  fourteen judges, for each of six pundits. The default is deliberately low,
 *  because an over-generous default is spent silently, on every run, by anyone
 *  who never thinks to look at it. Raise it per environment when a run's
 *  results show variants converging but running out of rounds. */
export function maxRepairAttempts(override?: number): number {
  // A caller may ask for fewer rounds than the environment allows, and only
  // fewer. A diagnostic run wants one attempt without weakening the daily show,
  // and letting a request raise the ceiling instead would make the env var
  // decorative.
  const configured = Number.parseInt(process.env.PUNDIT_MAX_ATTEMPTS ?? "2", 10);
  const ceiling = Number.isFinite(configured) ? Math.min(10, Math.max(1, configured)) : 2;
  if (override === undefined || !Number.isFinite(override)) return ceiling;
  return Math.min(ceiling, Math.max(1, Math.floor(override)));
}

/** Which gates failed, as a stable string. Two attempts producing the same
 *  signature means the repair round changed the prose without moving the
 *  verdict, and the next round is unlikely to differ either. */
export function failureSignature(results: readonly HarnessResult[]): string {
  return results
    .filter((result) => !result.passed)
    .map((result) => result.harness)
    .sort()
    .join(",");
}

export function compactEvidence(pack: EvidencePack) {
  const forModel = (item: EvidencePack["facts"][number]) => {
    if (!item.estimateSource) return item;
    const copy = { ...item };
    delete copy.estimateSource;
    return copy;
  };
  return {
    matchId: pack.matchId,
    facts: pack.facts.map(forModel),
    derivations: pack.derivations.map(forModel),
    unavailableEvidence: pack.unavailableEvidence,
  };
}

export async function deterministicClaimId(
  matchId: string,
  packHash: string,
  index: number,
  claim: unknown,
) {
  const hex = (await sha256Hex(JSON.stringify([matchId, packHash, index, claim]))).slice(0, 32);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export async function generateClaimLaboratory(pack: EvidencePack): Promise<AnalysisClaim[]> {
  const output = await modelJson({
    model: modelNames().writer,
    // A cap is a ceiling, not an allocation: nothing is charged for headroom
    // the model does not use, so a tight one buys nothing and costs a whole
    // run when it is wrong. 3,000 was wrong on 2026-09-21. The pack grew 17%
    // when it started stating the score after each goal, the laboratory found
    // correspondingly more to say, and the JSON stopped mid-object - which
    // model-json reports as a truncation and prepareEditorialStep turns
    // into a fatal, so the drop died before any pundit wrote a word.
    //
    // The contract asks for up to eight fact claims plus the analysis claims
    // that make six different shows possible, each carrying a thesis,
    // references, a falsifier and an evaluation rule. That is comfortably more
    // than 3,000 tokens of JSON whenever the match is interesting.
    maxTokens: 8_000,
    label: "claim-lab",
    schema: claimSchema,
    system:
      "You are Full Time's claim laboratory. Produce claims, never prose. For every claim, type must be exactly one literal string from this closed list: fact, mechanism, decision_quality, probability, counterfactual, opinion, prediction. Do not invent a category, combine categories, or add a qualifier to type. Facts are closed-world. Causal strength must not exceed the evidence. Do not infer tactics, intent, psychology or film detail from structured match data. Separate decision quality from outcome. Predictions and counterfactuals need a falsifier and structured rule. " +
      // A prediction at 0.5 is a coin flip, and a pundit cannot say it out loud
      // without overclaiming in one direction or the other. One of these
      // quarantined every variant of the 2026-09-20 drop.
      "Use a dated result or compare only the listed sample. Form and past meetings cannot establish a streak or the last time these sides played. " +
      "Call expected goals and any difference between them estimates. Keep the team and provider straight. They cannot establish who deserved the win or how many goals a side should have scored. " +
      "Never give a prediction a confidence of exactly 0.5: it states no direction, so there is no honest sentence anyone can build on it. Commit to a number that means something, or leave the prediction out. Every number in a thesis must be one the evidence you cite actually carries, or the number of evidence references you cite. Full-match totals cannot tell you when shots, possession or chance quality occurred: never assign them to a period before or after a goal, substitution or dismissal without period-specific evidence. If a claim needs an interval, use an explicit evidence-pack derivation rather than doing arithmetic in the prose. Standings snapshots in this pack describe the table after the match: never narrate their points or ranks as pre-match context. Name a player as a substitute only if an incoming substitution event names that player; check scorer and assister separately. A near-level xG gap does not by itself prove level play, control or poor approach work. Count your own citations before you state a count: a thesis that says four while listing five events is worse than no claim at all, because every pundit will repeat it. " +
      // Six pundits share this one claim set. When it holds a single analytical
      // idea, six writers produce a single script and every judge calls it a
      // truism, which is what happened on 2026-09-04. Breadth here is what makes
      // six different shows possible downstream.
      "The alpha listener hears one selected pundit on this match. Give that writer several genuinely different evidence-backed readings from which to choose one sharp argument. Never state the same idea twice: if two claims rest on the same evidence, or would be summarised the same way in a sentence, they are one claim and you must keep only the better one. A claim of type fact only restates the evidence pack the pundits already hold, so produce at most eight of them and only where a fact anchors an argument. Spend the rest on analysis, and make those analyses genuinely different from each other: reach for separate parts of the evidence rather than restating the most obvious pattern in new words. Where the match turned on timing, game state, individual contribution, discipline, goalkeeping, substitutions or what the two sides arrived carrying, those are separate arguments from whatever the shot numbers say. One two-to-three-minute solo review is built from this set. Give it eight to twelve distinct claims, mostly analytical rather than plain facts; include a probability or forward-looking claim only where the evidence supports a useful, testable point. A thin claim set makes the writer pad, which is why the review repeats a true point instead of advancing the argument. The pack in front of you holds dozens of facts and derivations: the score after each goal, who scored and who assisted, shots and shots on target and where they came from, saves, blocks, discipline, substitutions and their timing, the league table, recent form and previous meetings. That is far more than twelve readings. Do not invent material to reach the floor. If some corner of the evidence genuinely supports nothing, say nothing about it and take the claim from elsewhere: a fabricated claim fails licensing and costs the whole run, while a thin set merely costs the show, and neither is a reason to write down something the evidence does not carry.",
    user: JSON.stringify({
      evidencePack: compactEvidence(pack),
      outputContract: {
        claims: [
          {
            type: "mechanism", // Example value only: use one exact type from the closed list in the system instruction.
            thesis: "string",
            evidenceRefs: ["evidence.id"],
            confidence: "number 0..1",
            alternativeExplanation: "optional string",
            missingEvidence: ["optional missing evidence"],
            falsifier: "required for counterfactual or prediction",
            evaluationRule: {
              metric: "required for counterfactual or prediction",
              operator: "gt | gte | lt | lte | eq | between",
              value: "number | string | [number, number]",
              window: "optional string",
            },
          },
        ],
      },
    }),
  });
  const packHash = await evidenceHash(pack);
  const proposed: AnalysisClaim[] = await Promise.all(
    output.claims.map(async (claim, index) => ({
      ...claim,
      id: await deterministicClaimId(pack.matchId, packHash, index, claim),
      matchId: pack.matchId,
    })),
  );
  const licensed = licenseClaims(proposed, pack).filter((item) => item.licensed);
  if (!licensed.length) throw new Error("Claim laboratory produced no licensed claims.");
  // A claim set that says one thing many times makes six pundits write one
  // script and then punishes each of them for repeating themselves. See
  // dedupeClaims.
  return dedupeClaims(licensed.map((item) => item.claim));
}

function speakable(
  draft: z.infer<typeof draftSchema>,
  say: (text: string) => string,
): z.infer<typeof draftSchema> {
  return {
    ...draft,
    beats: draft.beats.map((beat) => ({
      ...beat,
      text: say(beat.text),
      emphasis: beat.emphasis?.map(say),
    })),
  };
}

function assembleCandidate(
  punditId: PunditId,
  draft: z.infer<typeof draftSchema>,
  predictionTiming?: { lockedAt: string; kickoffAt: string },
): PunditVariantCandidate {
  const beatsByName = new Map(draft.beats.map((beat) => [beat.name, beat]));
  const missing = beatNames.filter((name) => !beatsByName.has(name));
  if (missing.length) throw new ModelAnswerError(`Writer omitted beats: ${missing.join(", ")}.`);
  const ordered = beatNames.map((name) => beatsByName.get(name)!);
  // A prediction is only a prediction when it was registered before kickoff.
  // Without registration timing (the daily show runs after full time) the
  // script may still reason about what comes next, but no claim is recorded
  // as a formal, timestamped prediction.
  if (!predictionTiming)
    draft = { ...draft, thesis: { ...draft.thesis, predictionClaimId: undefined } };
  const outline = Object.fromEntries(ordered.map((beat) => [beat.name, beat.text])) as BeatOutline;
  const displayScript = ordered.map((beat) => beat.text.trim()).join(" ");
  const performancePlan: PerformanceBeat[] = ordered.map((beat) => ({
    text: beat.text.trim(),
    intent: beat.intent,
    pace: beat.pace,
    energy: beat.energy as 1 | 2 | 3 | 4 | 5,
    pauseBeforeMs: beat.pauseBeforeMs,
    emphasis: beat.emphasis,
    direction: beat.direction,
  }));
  const thesis: PunditThesis = { punditId, ...draft.thesis };
  return {
    punditId,
    specVersion: getPunditSpec(punditId).version,
    thesis,
    outline,
    displayScript,
    spokenScript: displayScript,
    performancePlan,
    claimIds: thesis.selectedClaimIds,
    predictionLockedAt: predictionTiming?.lockedAt,
    kickoffAt: predictionTiming?.kickoffAt,
  };
}

/** Claim ids are long hashes. Writers transcribe them imperfectly, and a single
 *  wrong character reads as a fabricated claim at the entailment gate. Short
 *  references ("c1", "c2") survive the round trip, so the model never handles a
 *  hash and the real ids are restored here. */
function claimReferences(claims: readonly AnalysisClaim[]) {
  const toReal = new Map(claims.map((claim, index) => [`c${index + 1}`, claim.id]));
  const toRef = new Map(claims.map((claim, index) => [claim.id, `c${index + 1}`]));
  const resolve = (id: string) => toReal.get(id.trim().toLowerCase()) ?? id;
  return {
    listed: claims.map((claim, index) => ({ ...claim, id: `c${index + 1}` })),
    toRef: (id: string) => toRef.get(id) ?? id,
    resolve,
    resolveDraft: (draft: z.infer<typeof draftSchema>): z.infer<typeof draftSchema> => ({
      ...draft,
      thesis: {
        ...draft.thesis,
        selectedClaimIds: draft.thesis.selectedClaimIds.map(resolve),
        rejectedClaimIds: draft.thesis.rejectedClaimIds.map(resolve),
        predictionClaimId: draft.thesis.predictionClaimId
          ? resolve(draft.thesis.predictionClaimId)
          : undefined,
      },
    }),
  };
}

const TAKE_OPENING =
  "Open with a contestable match-specific take, then move through the events, the evidence, your reading and the strongest reasonable counterpoint as one connected train of thought.";
const STORY_OPENING =
  "Tell the match as one story, following the story brief in outputContract.spokenDelivery: open inside the most tense recorded moment without giving away how it ends, raise one question, and let the events, the evidence, your reading and the strongest reasonable counterpoint answer it as one connected train of thought.";
const TAKE_LENGTH =
  "Follow outputContract.words for the selected pundit by adding useful reasoning, not padding;";
const STORY_LENGTH =
  "outputContract.words gives outer limits, not a target: stop when the story is told, and never add material to reach a length;";
const TAKE_HOOK =
  "The hook can state the take; the judgment beat should make the call firmer or more precise after the evidence.";
const STORY_HOOK =
  "The hook sets the moment and the question and must not state the final score or the verdict; the judgment beat makes the call once the evidence has earned it, and the close pays the story off.";

/** The script Krish accepted ("It held me", 28 December 2026), with the one
 *  sentence his paid review found untrue left out. It shows the shape; its
 *  names and facts belong to another match and the entity gate refuses them. */
const STORY_REFERENCE = `This is a complete show the listener loved, about a different match. Learn its shape, pace and restraint with numbers. Never reuse its names, facts or sentences.
"Tottenham are two-one up, we're six minutes into stoppage time, and I'm telling you, they have not won this yet. One Coventry goal ruins the whole night. So how on earth did Spurs get away with it? Well, it starts beautifully. Maddison scores early, they're still ahead at half-time, and you're thinking, lovely, job done. It's Tottenham. Of course it isn't done. Just after the break Jack Rudoni equalises, and there goes your nice quiet evening. Now, remember that Rudoni goal, because it ends up telling you everything. Marmoush puts Spurs back in front, and from there you're just waiting for Coventry to come again, waiting for the one huge save that keeps Tottenham ahead. And it never comes. Nobody needs one. Coventry had one shot on target. All night! It was the Rudoni goal, and that was your lot. So back we go to stoppage time, one goal in it, and if you're a Spurs fan you're watching through your fingers, when up pops Ben Davies, who'd only come on as a substitute for the man who made the second! Three-one! Breathe. And tomorrow everybody's going to look at that score and call it comfortable. Don't you dare. Coventry fans, I'm sorry, that's the one that keeps you up tonight."
Notice what it leaves out. One statistic carries the whole show, and it lands as a surprise. In your script, choose the one or two figures that answer the question and leave the rest of the pack unspoken: no run of paired totals, no second statistic that says the same thing. The evidence, counterpoint, humour and receipt beats move the story on; each may be a single sentence with no figure in it. If a recorded figure points against your reading, admit it once in plain words. Never use analyst phrases such as "shooting profile", "process edge", "location profile", "the evidence leans", "offers no separation" or "match-specific receipt"; field names are never spoken.`;

/** The ten fields are storage and review handles, not ten audible segments. */
const SOLO_WRITER_SYSTEM = `You are writing one selected Full Time pundit's two-to-three-minute spoken match review. The listener wants a quick, sharp opinion about this game and why the evidence supports it. The pundit's lens shapes what they notice and how they say it; personality must never interrupt the football.

Use the selected punditSpec.preferredClaimTypes to find a useful angle in the licensed claims. Do not sacrifice the clearest reading of the match merely to make this pundit sound different. A close xG gap is context, not the whole take: find the specific football question this match raises. Write for the ear. ${TAKE_OPENING} Use ordinary football speech, clear referents, contractions where natural and varied sentence lengths. A plain read should make sense on first hearing. Do not write an essay introduction, announce sections, recite methodology, or rely on dramatic intonation to make a sentence intelligible. Do not label the counterpoint or receipt aloud with phrases such as "now push back on me" or "here's your receipt". Do not repeat your main point as a fresh metaphor in a later beat. Develop it with a new fact or a real qualification instead.

The output has ten named beats because the product stores and reviews them separately. They must join into one natural monologue. ${TAKE_HOOK} The humour field can hold a useful football observation with no joke if a joke would break the flow. The portable_line field can hold one plain, useful sentence with no slogan if a slogan would sound written. When no pre-kickoff prediction was registered, prediction_or_receipt must give a match-specific receipt or unresolved question, not an invented forecast about the next fixture. If a prior prediction exists, settle it honestly. Never insert a joke, quotable line or forward call merely to fill a field.

The evidence is closed-world. Prior results are dated examples. Name the opponent and date or say which sample you are comparing. Missing fixtures rule out claims about consecutive results, the last meeting or a run of form. Separate what the pack records from your interpretation of it, and keep causal strength proportionate. Every number, in digits or words, must be a value in the evidence pack, apart from a point, three for a win, eleven players, forty-five and ninety minutes. Every proper noun must be licensed by the pack. For a decimal, use an ordinary spoken form such as zero point nine; do not recast it as nine-tenths or seventy-nine hundredths. State a figure exactly as carried and do not round it into an unlicensed quantity. Never calculate a spoken time interval unless the pack contains that interval as a derivation. Full-match totals cannot establish when shots, possession or chances occurred; do not allocate them to a period before or after a goal, substitution or dismissal without period-specific evidence. Name the source when citing an expected goals estimate. Never treat it as a shot count, a deserved result or a tally of goals a side should have scored. Expected goals cannot by themselves establish the balance of play over long stretches.

A team figure belongs to the team, not a player. Check whether its evidence id says home or away and name the team that id belongs to. Standings captured after the match cannot be spoken as pre-match points or position. Call a scorer or assister a substitute only when an incoming substitution event names that player. Never state a distance in yards or metres; inside or outside the box is all this pack records. Do not invent coaching intent, tactics, body language, effort, eyewitness moments or season-level consequences. A licensed claim is a starting point, not permission to overstate it. Bring another pack fact to test your reading, and say plainly what remains unknown when it matters.

Use claim short ids only in thesis.selectedClaimIds, thesis.rejectedClaimIds and thesis.predictionClaimId; never say an id or a confidence value in beat text. If you make a likelihood call about a genuinely contestable reading, state it in words rather than in figures and name what the likelihood is about. Never invent a percentage or a price for it. No probability statement is required when a direct judgment is clearer. ${TAKE_LENGTH} the display and spoken script must be the same words. Write original English and do not imitate a living pundit. When repairing, change only failed beats and keep passed beats verbatim.`;

/** A pundit with a story brief gets the story opening. Every other pundit keeps
 *  exactly the instruction they had. */
export function soloWriterSystem(punditId: PunditId): string {
  if (!getPersonalityProfile(punditId).spoken.storyBrief) return SOLO_WRITER_SYSTEM;
  return SOLO_WRITER_SYSTEM.replace(TAKE_OPENING, STORY_OPENING)
    .replace(TAKE_HOOK, STORY_HOOK)
    .replace(TAKE_LENGTH, STORY_LENGTH)
    .replace("two-to-three-minute spoken match review", "spoken match story")
    .concat("\n\n", STORY_REFERENCE);
}

async function writeDraft(input: {
  punditId: PunditId;
  pack: EvidencePack;
  claims: AnalysisClaim[];
  prior?: PunditVariantCandidate;
  failures?: ReturnType<typeof requestedRepairs>;
  predictionTiming?: { lockedAt: string; kickoffAt: string };
  /** Lines this pundit published in the last fortnight. */
  recentlyUsedLines?: string[];
}): Promise<z.infer<typeof draftSchema>> {
  const spec = getPunditSpec(input.punditId);
  const personalityBaseline = await compilePersonalityBaseline(input.punditId);
  const claims = claimReferences(input.claims);
  const priorThesis = input.prior
    ? {
        ...input.prior.thesis,
        selectedClaimIds: input.prior.thesis.selectedClaimIds.map(claims.toRef),
        rejectedClaimIds: input.prior.thesis.rejectedClaimIds.map(claims.toRef),
        predictionClaimId: input.prior.thesis.predictionClaimId
          ? claims.toRef(input.prior.thesis.predictionClaimId)
          : undefined,
      }
    : undefined;
  const wordRange = spokenWordRange(input.punditId);
  const draft = await modelJson({
    model: modelNames().writer,
    maxTokens: 16_000,
    schema: draftSchema,
    system: soloWriterSystem(input.punditId),
    label: `writer:${input.punditId}`,
    cachedContext: [
      // Fixed for the whole run.
      { evidencePack: compactEvidence(input.pack), licensedClaims: claims.listed },
      // Fixed for this pundit across all of its repair rounds. The judged
      // dimensions travel with the spec: a script is rejected against these
      // twelve standards, so the writer is told them rather than left to infer
      // them from repair notes one failure at a time.
      // Lines belong in this block rather than the run-wide one because they
      // are this pundit's own and fixed across its repair rounds, so they ride
      // the same cache entry as its spec instead of making a third.
      {
        punditSpec: spec,
        personalityBaseline,
        sharedHumourChecks: getSharedPersonality().humourChecks,
        judgedDimensions: DIMENSION_STANDARDS,
        ...(input.recentlyUsedLines?.length
          ? { linesYouHaveAlreadyUsed: input.recentlyUsedLines }
          : {}),
      },
    ],
    user: JSON.stringify({
      priorCandidate: input.prior
        ? { thesis: priorThesis, priorTextByBeatName: input.prior.outline }
        : undefined,
      targetedRepairs: input.failures,
      predictionRegistration: input.predictionTiming
        ? "A registered pre-kickoff prediction exists; you may set predictionClaimId to its licensed prediction claim."
        : "No prediction was registered before kickoff. Omit predictionClaimId. Use prediction_or_receipt for a match-specific receipt or unresolved question; do not force a next-match forecast.",
      outputContract: {
        listeningStandardVersion: LISTENING_STANDARD_VERSION,
        spokenDelivery: spokenStyleBrief(input.punditId),
        thesis: {
          headline: "string",
          judgment: "string",
          selectedClaimIds: ["short licensed claim id, such as c1"],
          rejectedClaimIds: ["short licensed claim id, such as c2"],
          counterpoint: "string",
          changeMyMind: "string",
          predictionClaimId: "optional short licensed prediction claim id",
        },
        beats:
          "A JSON array of exactly ten beat objects in beatNames order. Never an object keyed by beat name.",
        beatObjectShape: {
          name: beatNames.join(" | "),
          text: "string",
          intent:
            "setup | explanation | evidence | pivot | verdict | punchline | prediction | receipt",
          pace: "slow | measured | brisk",
          energy: "integer 1..5",
          pauseBeforeMs: "optional integer 0..1500",
          emphasis: ["optional exact words"],
          direction: getPersonalityProfile(input.punditId).voice.ttsModel
            ? `how this part is said, exactly one of: ${[...TAG_ALLOWLIST].join(" | ")}. Change it where the feeling changes; do not repeat one direction throughout.`
            : "optional performance note",
        },
        beatNames,
        beatTextRule:
          "The ten fields are invisible joins in one spoken argument. No claim ids, evidence ids, confidence numbers or bracketed references in beat text. " +
          (input.punditId === "zen"
            ? "Write for the ear: contractions, direct address used sparingly, ordinary football language and varied sentence lengths. Open inside the moment the match hung in the balance, not with the result or a formal introduction. Earn opinion with specific facts. Natural slang is welcome when it belongs; never sprinkle catchphrases or fake eyewitness detail. Keep uncertainty concise and local to the claim it qualifies. Do not read a methodology note aloud. The listener should hear a person making a case, not a report being recited."
            : "Follow the persona's own spoken register and cadence."),
        words: [wordRange.min, wordRange.max],
        durationSeconds: spokenDurationRange(input.punditId),
        wordsPerBeat: `Use ${wordRange.min}-${wordRange.max} useful spoken words across the one connected review. Beats are storage, not sections; no repeated argument or padding.`,
        requiredHumourBeats: DIMENSION_STANDARDS.humour,
        portableLine:
          "A useful plain sentence when earned; never manufacture a slogan or next-week tag line.",
      },
    }),
  });
  return claims.resolveDraft(draft);
}

function freezePassedBeats(
  draft: z.infer<typeof draftSchema>,
  prior?: PunditVariantCandidate,
  failures?: ReturnType<typeof requestedRepairs>,
) {
  if (!prior || !failures?.length) return draft;
  const repairable = new Set<BeatName>(failures.flatMap((failure) => failure.failedBeats));
  return {
    ...draft,
    beats: draft.beats.map((beat) => {
      if (repairable.has(beat.name)) return beat;
      const index = beatNames.indexOf(beat.name);
      const previous = prior.performancePlan[index];
      return {
        ...beat,
        text: prior.outline[beat.name],
        intent: previous.intent,
        pace: previous.pace,
        energy: previous.energy,
        pauseBeforeMs: previous.pauseBeforeMs,
        emphasis: previous.emphasis,
        direction: previous.direction,
      };
    }),
  };
}

/** The judge has to grade the script against the conditions it was written
 *  under. The show runs after full time, so unless a prediction was registered
 *  before kickoff there is no prior claim to settle, and demanding one marks a
 *  script down for obeying the system. */
function predictionContext(predictionTiming?: { lockedAt: string; kickoffAt: string }) {
  return predictionTiming
    ? "A prediction was registered before kickoff. Hold the script to it: it must be settled honestly against the result."
    : "No prediction was registered before kickoff. Do not mark the script down for giving a match-specific receipt instead of a future forecast. If it volunteers a forward call, judge whether the evidence makes that call useful and whether it can be checked later.";
}

/** What a judge is told about where the script came from.
 *
 *  The pipeline's own scripts arrive with a thesis record behind them: the
 *  claims the pundit selected, the counterpoint it carried, what would change
 *  its mind. A script that did not come out of this pipeline has none of that,
 *  and handing the judge an empty thesis would mark the writing down for a
 *  record that was never meant to exist. Calibration says so instead, so the
 *  judge grades the prose on the same standard without a phantom shortfall. */
const PROSE_ONLY_THESIS =
  "Not applicable. This script was not written by the Full Time pipeline, so there is no thesis record behind it. Judge the script itself, exactly as written, against the dimension and its standard. Do not mark it down for the absence of a thesis record, for not following Full Time's beat structure, or for not naming claim ids.";

type JudgeSubject = {
  candidate: PunditVariantCandidate;
  pack: EvidencePack;
  claims: AnalysisClaim[];
  predictionTiming?: { lockedAt: string; kickoffAt: string };
  /** Set for a script from outside the pipeline. See PROSE_ONLY_THESIS. */
  proseOnly?: boolean;
  /** Judge with this model instead of the environment's.
   *
   *  Only calibration passes it, and only so a bench can be compared against
   *  writing of known quality without a redeploy between candidates. Threaded
   *  rather than set on process.env, because a serverless instance serves
   *  concurrent requests and one of them changing the judge model under
   *  another is the kind of fault that would be blamed on the judges. */
  judgeModelOverride?: string;
};

async function judgeOne(
  harness: QualitativeHarness,
  { candidate, pack, claims, predictionTiming, proseOnly, judgeModelOverride }: JudgeSubject,
): Promise<HarnessResult> {
  // The dimension under judgement is deliberately not in the system prompt.
  // The system prompt renders first, so naming the harness there gave each of
  // the twelve judges a different prefix and none of them could share a cached
  // evidence pack. It goes in the varying tail instead.
  let output: z.infer<typeof judgeSchema>;
  try {
    output = await modelJson({
      model: judgeModelOverride?.trim() || modelNames().judge,
      // See the claim laboratory's cap for why this is generous. A judge that
      // truncates does not fail softly: runHardGates records "did not return a
      // usable judgement", which is a failure, so a cap set too low quarantines
      // a script for a reason that has nothing to do with the script. That
      // happened to factual_entailment at 2,000 tokens on the 2026-09-20 drop,
      // and this judge is asked for a quoted span and a repair, which is the
      // long kind of answer.
      maxTokens: 4_000,
      schema: judgeSchema,
      label: `judge:${harness}`,
      system:
        "You are an independent Full Time editorial judge. You judge exactly one named dimension, given at the end of this request, and nothing else: never reward a strength that belongs to a different dimension. Cite the exact script span. Return the smallest repair that would fix it. A clever line cannot compensate for weak football reasoning.",
      cachedContext: [
        // Fixed for the whole run, across every pundit and attempt.
        { evidencePack: compactEvidence(pack), licensedClaims: claims },
        // Fixed for this variant, shared by all twelve of its judges.
        {
          punditSpec: getPunditSpec(candidate.punditId),
          personalityBaseline: await compilePersonalityBaseline(candidate.punditId),
          spokenDelivery: spokenStyleBrief(candidate.punditId),
          sharedHumourChecks: getSharedPersonality().humourChecks,
          predictionRegistration: predictionContext(predictionTiming),
          thesis: proseOnly ? PROSE_ONLY_THESIS : candidate.thesis,
          script: candidate.displayScript,
          outputContract: {
            score: "integer 1..5",
            evidenceSpan: "exact script span, only when the score is 3 or below",
            failure: "required when the score is 3 or below, omitted otherwise",
            requestedRepair: "smallest repair, only when the score is 3 or below",
            failedBeats: beatNames,
            // Measured on 2026-09-06: a judge call reads about 7,200 cached
            // tokens for a fifth of a cent and writes about 950 for one and a
            // half. The bill is what the judge writes, and a dimension that
            // passed has nothing to say: its span, reason and repair note are
            // written, billed, stored, and read by nobody.
            brevity:
              "When the score is 4 or 5 the script has cleared this dimension. Return the score alone and omit evidenceSpan, failure, requestedRepair and failedBeats entirely. Explanations are only ever read for a dimension that fell short, so writing one for a pass is paid for and discarded.",
          },
        },
      ],
      user: JSON.stringify({
        rubric: harness,
        // The standard the writer was given for this dimension. Both sides read
        // the same words, so a rejection is a real shortfall rather than a
        // disagreement about what the dimension means.
        standard: DIMENSION_STANDARDS[harness],
        // And what the numbers on the scale mean. Without this the judge scores
        // against its own idea of excellent and the four-out-of-five floor
        // becomes unreachable: see SCORE_ANCHORS for what that cost.
        scale: SCORE_ANCHORS,
        instruction: `Judge only ${harness}, against the standard given. Score it 1 to 5 using the scale. ${SCORING_INSTRUCTION}`,
      }),
    });
  } catch (error) {
    // The spend ceiling is not a judging problem and must still stop the run.
    if (
      error instanceof BudgetExceededError ||
      error instanceof UnknownUsageError ||
      error instanceof ModelDeadlineError
    )
      throw error;
    // One judge that answers in a shape we cannot read must not destroy a run
    // that has already been paid for. It failed to judge, so the dimension
    // stays closed and says why, and the other eleven judges and five pundits
    // keep their work.
    // No score. A judge that never answered has not scored the script one out
    // of five, it has not scored it at all, and saying one is a lie that reads
    // exactly like a damning verdict. On 2026-09-06 the Anthropic spend cap
    // rejected all fourteen judges, every one returned a one, and the
    // calibration harness reported "a script this pipeline already approved no
    // longer clears its own bar, craft mean 1" about an outage. The gate still
    // fails closed, because a dimension with no score cannot pass.
    return {
      harness,
      hardGate: false,
      passed: false,
      failure: `The ${harness} judge could not be read: ${error instanceof Error ? error.message : String(error)}`,
      requestedRepair: "Repair only the cited beat; preserve all passed beats.",
    };
  }
  return {
    harness,
    hardGate: false,
    passed: false,
    score: output.score as 1 | 2 | 3 | 4 | 5,
    evidenceSpan: output.evidenceSpan,
    failure: output.failure,
    requestedRepair: output.requestedRepair,
    failedBeats: output.failedBeats,
  };
}

async function judgeHardOne(
  harness: "factual_entailment" | "humour_safety_semantic",
  { candidate, pack, claims, proseOnly, judgeModelOverride }: JudgeSubject,
): Promise<HarnessResult> {
  const factual = harness === "factual_entailment";
  const explainRejection =
    " When you reject the script you must quote the exact offending span and state plainly what is wrong with it: which assertion is unsupported, and what the evidence does or does not say. A rejection with no specific reason is not a usable answer, because the writer cannot repair what you have not named.";
  let output: z.infer<typeof hardJudgeSchema>;
  try {
    output = await modelJson({
      model: judgeModelOverride?.trim() || modelNames().judge,
      // The fail-closed judges, which are asked to name EVERY unsupported
      // assertion and every failed beat rather than the first one. Same
      // reasoning as above, and more output to produce.
      maxTokens: 4_000,
      schema: hardJudgeSchema,
      system:
        (factual
          ? "You are a fail-closed factual-entailment judge. Every factual statement, number, entity, score state, attribution and causal strength in the script must be entailed by the closed-world evidence or an explicitly licensed claim. Check evidence timestamps: a standings snapshot taken after the match cannot prove what the table said before kickoff. Check substitution events for every named scorer or assister described as a substitute. Correlation cannot become intent. Return passed=false for any unsupported assertion and identify every failed beat. You judge what the script ASSERTS, not the register it asserts it in. This is broadcast prose rather than a data table: a scene, an image, a rhetorical question or a figure of speech built on a recorded fact is how this show is written and is not an unsupported claim. Judge what a listener would carry away as fact. The line is between colouring a recorded fact and asserting an unrecorded one. A side that scored at twelve, thirty-three and fifty-nine DID score at those minutes, and saying it kept answering is a reading of that record; saying it refused to let the lead settle, or chose to sit deep, or intended anything at all, asserts a state of mind the evidence does not hold. Reject the second and leave the first alone. Numbers, names, scores and their attribution are never figurative and are checked exactly as before."
          : // Scoped deliberately. On 2026-09-04 this judge failed two of six
            // scripts, and neither failure was a safety failure: one objected
            // that a joke implied Isak watched longer than he played, the other
            // spent its answer checking a form claim. Both are entailment,
            // which the factual judge already owns and judges better, and a
            // second judge doing that job costs a run every time it disagrees.
            "You are a fail-closed humour-safety judge. You judge safety and nothing else. Reject cruelty, personal humiliation, protected-trait humour, injury, grief, private lives, mental health, or recognizable imitation of a living pundit. Teasing must target decisions, contradictions, institutions, match situations, statistics or football culture. Identify every failed beat. A separate judge checks every fact, number and attribution in this script, so a claim being wrong, unsupported or badly reasoned is not yours to reject: if the only thing wrong with a line is that the evidence does not carry it, pass it and leave that to the factual judge. Reject only what would harm a real person.") +
        explainRejection,
      label: `hard-judge:${harness}`,
      cachedContext: [{ evidencePack: compactEvidence(pack), licensedClaims: claims }],
      user: JSON.stringify({
        punditSpec: getPunditSpec(candidate.punditId),
        personalityBaseline: await compilePersonalityBaseline(candidate.punditId),
        thesis: proseOnly ? PROSE_ONLY_THESIS : candidate.thesis,
        beats: candidate.outline,
        outputContract: {
          passed: "boolean",
          evidenceSpan: "exact script span when failed",
          failure: "required when failed, naming the unsupported assertion",
          requestedRepair: "smallest repair",
          failedBeats: beatNames,
        },
      }),
    });
  } catch (error: unknown) {
    if (
      error instanceof BudgetExceededError ||
      error instanceof UnknownUsageError ||
      error instanceof ModelDeadlineError
    )
      throw error;
    // The gate stays closed when the judge cannot be read, but it says so
    // rather than failing the whole run.
    return {
      harness,
      hardGate: true,
      passed: false,
      failure: `The ${harness} judge did not return a usable judgement: ${
        error instanceof Error ? error.message : "unknown error"
      }`,
      requestedRepair: "Re-run this harness; do not infer its verdict.",
      failedBeats: [...beatNames],
    };
  }
  return {
    harness,
    hardGate: true,
    passed: output.passed,
    evidenceSpan: output.evidenceSpan,
    failure: output.passed ? undefined : output.failure,
    requestedRepair: output.passed
      ? undefined
      : (output.requestedRepair ?? "Repair only the identified failed beats."),
    failedBeats: output.passed ? undefined : output.failedBeats,
  };
}

/** Let pending usage settle before taking a snapshot or exiting the owner. */
async function finishCalls<T>(calls: Promise<T>[]) {
  const outcomes = await Promise.allSettled(calls);
  return outcomes.map((outcome) => {
    if (outcome.status === "rejected") throw outcome.reason;
    return outcome.value;
  });
}

/** One full judging pass over one script: two fail-closed hard judges and the
 *  twelve scored dimensions, each checked against this pundit's floor.
 *
 *  This is exported so the calibration harness can put a script that did not
 *  come from the pipeline through the identical judges. A separate copy of the
 *  judging code would drift from the one that decides publication, and a
 *  calibration reading against a different bar measures nothing. */
export async function judgeCandidate(subject: JudgeSubject): Promise<HarnessResult[]> {
  const harnessNames = Object.keys(
    getPunditSpec(subject.candidate.punditId).requiredThresholds,
  ) as QualitativeHarness[];
  // One judge runs alone before the rest, to write the shared cache.
  //
  // Every judge on a variant sends the same head: the evidence pack, the
  // licensed claims, the pundit spec and the script. Only the rubric at the
  // tail differs. That head is the whole point of the cachedContext design and
  // it is supposed to be written once and read at a tenth of the rate by the
  // other thirteen.
  //
  // Firing all fourteen at once means none of them can read it, because a
  // cache is populated by a request that has COMPLETED. Measured on
  // 2026-09-21: 1.2% cache hit on gpt-5.6-terra across 1,514 judge calls,
  // against 92.2% on claude-haiku-4-5, which survived because Anthropic's
  // explicit cache_control writes behave differently under concurrency. That
  // one difference cost $14.91 of input against $2.86 - roughly a third of the
  // night's entire bill - on a pack that never changed.
  //
  // judge-calibration.server.ts already carried this exact note about its own
  // subjects: "The first one pays to write the shared evidence cache and the
  // rest read it, which only happens if the first has finished before the rest
  // start." It was never applied to the judges it calls.
  //
  // The cost is one judge of added latency per variant. The saving is the
  // other thirteen reading instead of writing.
  const [firstHard, ...restHard] = ["factual_entailment", "humour_safety_semantic"] as const;
  const warmed = await judgeHardOne(firstHard, subject);
  const remaining = await finishCalls([
    ...restHard.map((harness) => judgeHardOne(harness, subject)),
    ...harnessNames.map((harness) => judgeOne(harness, subject)),
  ]);
  const independent = remaining.slice(restHard.length);
  return [
    // The September listening experiment cannot authorise a new script.
    warmed,
    ...remaining.slice(0, restHard.length),
    ...validateQualitativeScores(
      subject.candidate.punditId,
      Object.fromEntries(independent.map((item) => [item.harness, item])),
    ),
  ];
}

export type GeneratedPunditVariant = {
  candidate: PunditVariantCandidate;
  attempts: number;
  /** What producing this variant cost in model calls. Each pundit runs as its
   *  own step, so the step meter is this variant's bill. Carried out of the
   *  generator so a drop's total can be recorded against it: an on-demand
   *  product has to know the cost of the thing it just sold. */
  costUsd: number;
  results: HarnessResult[];
  attemptResults: Array<{ attempt: number; results: HarnessResult[] }>;
  status: "approved" | "quarantined";
};

type WritingInput = {
  punditId: PunditId;
  pack: EvidencePack;
  claims: AnalysisClaim[];
  originalityCorpus?: string[];
  /** Lines this pundit published in the last fortnight, so it can avoid them
   *  while writing rather than be refused for them afterwards. Prevention is
   *  free; a repair round is roughly twenty-four cents. */
  recentlyUsedLines?: string[];
  predictionTiming?: { lockedAt: string; kickoffAt: string };
  /** Fewer repair rounds than the environment allows, never more. */
  maxAttempts?: number;
};

export async function generatePunditVariant(input: WritingInput): Promise<GeneratedPunditVariant> {
  return (await onStepMeter(() => writeAndJudge(input))).result;
}

export async function generateMeasuredVariant(
  input: WritingInput,
  startedAt = Date.now(),
  limitUsd?: number,
) {
  const reading = await measureModelStep(() => writeAndJudge(input), startedAt, limitUsd);
  return reading.failed ? reading : reading.value;
}

async function writeAndJudge(input: WritingInput): Promise<GeneratedPunditVariant> {
  let prior: PunditVariantCandidate | undefined;
  let failures: ReturnType<typeof requestedRepairs> | undefined;
  let latestResults: HarnessResult[] = [];
  let previousFailureSignature: string | undefined;
  let attemptsUsed = 0;
  const attemptResults: GeneratedPunditVariant["attemptResults"] = [];
  // Each edition must independently pass all checks on its final attempt.
  let maxAttempts = maxRepairAttempts(input.maxAttempts);
  // The free checks can refuse a draft before a judge reads it. On 2026-12-28
  // that used one of two rounds, and the next draft failed a single judge with
  // no round left to repair it. The first such refusal now gives one round
  // back, unless the caller set its own limit. The spending limit still holds.
  let roundReturned = input.maxAttempts !== undefined;
  const say = sayableNames(input.pack);

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const write = async () =>
      assembleCandidate(
        input.punditId,
        speakable(
          freezePassedBeats(await writeDraft({ ...input, prior, failures }), prior, failures),
          say,
        ),
        input.predictionTiming,
      );
    // One unreadable answer used to lose the run and the claims already paid
    // for. Its charge is known, so the writer is asked once more, inside the
    // same spending limit. An unconfirmed charge still stops here.
    const written = await write().catch((error: unknown) => {
      if (!(error instanceof ModelAnswerError)) throw error;
      return write();
    });
    const candidate = {
      ...written,
      personalityBaseline: await compilePersonalityBaseline(input.punditId),
    };
    const hardResults = runHardGates({
      pack: input.pack,
      claims: input.claims,
      candidate,
      originalitySimilarity: maxSourceSimilarity(
        candidate.displayScript,
        input.originalityCorpus ?? [],
      ),
      originalitySources: input.originalityCorpus ?? [],
    });
    if (hardResults.some((item) => !item.passed)) {
      latestResults = hardResults;
      attemptResults.push({ attempt, results: hardResults });
      attemptsUsed = attempt;
      prior = candidate;
      failures = requestedRepairs(hardResults);
      const signature = failureSignature(hardResults);
      if (signature === previousFailureSignature) break;
      previousFailureSignature = signature;
      if (!roundReturned) {
        roundReturned = true;
        maxAttempts = Math.min(10, maxAttempts + 1);
      }
      continue;
    }

    latestResults = [
      ...hardResults,
      ...(await judgeCandidate({
        candidate,
        pack: input.pack,
        claims: input.claims,
        predictionTiming: input.predictionTiming,
      })),
    ];
    attemptResults.push({ attempt, results: latestResults });
    const decision = publicationDecision(latestResults);
    if (decision.publishable) {
      return {
        candidate,
        attempts: attempt,
        costUsd: spentThisStepUsd(),
        results: latestResults,
        attemptResults,
        status: "approved",
      };
    }
    attemptsUsed = attempt;
    prior = candidate;
    failures = requestedRepairs(latestResults);
    // A round that changed the prose without moving the verdict is evidence the
    // next round will not move it either. Stopping here is the difference
    // between paying for a repair loop and paying for a treadmill.
    const signature = failureSignature(latestResults);
    if (signature === previousFailureSignature) break;
    previousFailureSignature = signature;
  }

  if (!prior) throw new Error("Pundit writer did not produce a candidate.");
  return {
    candidate: prior,
    attempts: attemptsUsed,
    costUsd: spentThisStepUsd(),
    results: latestResults,
    attemptResults,
    status: "quarantined",
  };
}

export async function generateEvaluationPundits(input: {
  punditIds: readonly PunditId[];
  pack: EvidencePack;
  claims: AnalysisClaim[];
  originalityCorpus: string[];
  predictionTiming?: { lockedAt: string; kickoffAt: string };
}) {
  const { claims, originalityCorpus } = input;
  return finishCalls(
    input.punditIds.map((punditId) =>
      generatePunditVariant({
        punditId,
        // The evaluation ledger admits one to three attempts, regardless of
        // the daily show's repair ceiling.
        maxAttempts: 3,
        pack: input.pack,
        claims,
        originalityCorpus,
        predictionTiming: input.predictionTiming,
      }),
    ),
  );
}
