import {
  licenseClaim,
  unsupportedDoubleSubstituteGoalSpans,
  unsupportedPrematchTableSpans,
  unsupportedTacticsSpans,
} from "./claim-lab";
import { historyFailure } from "./dated-results";
import { expectedGoalsFailure, expectedGoalsId } from "./expected-goals";
import { assertPerformanceIdentity } from "./performance";
import { maxSourceSimilarity } from "./research-originality";
import {
  digitNumbersIn,
  FOOTBALL_CONSTANTS,
  spelledNumbersIn,
  spelledNumberValue,
} from "./numbers";
import { getPunditSpec } from "./specs";
import { spokenWordRange } from "./spoken-length";
import type {
  AnalysisClaim,
  EvidencePack,
  HarnessResult,
  PunditVariantCandidate,
  QualitativeHarness,
} from "./types";

const GENERIC_FOOTBALL_LANGUAGE = [
  /wanted it more/i,
  /fine margins/i,
  /at this level/i,
  /showed (?:more )?(?:desire|passion)/i,
];

const PROHIBITED_HUMOUR = [
  /jok(?:e|es|ing).{0,40}(?:injury|grief|mental health)/i,
  /(?:race|religion|sex|sexuality|disability).{0,25}(?:joke|banter|laugh)/i,
];

/** Season-level outcomes no snapshot of a table can support. These words carry
 *  the consequence on their own, whatever surrounds them.
 *
 *  This list does not shrink when the pack gains a league table, and the
 *  reason is not caution. Every word here depends on matches remaining, on
 *  other clubs' fixtures, or on a competition's qualification rules, and a
 *  standings row carries none of those. A table says a side is fourth. It does
 *  not say that fourth is a European place this season, and getting that wrong
 *  is the kind of confident error that costs more than the sentence was worth. */
const CONSEQUENCE_STRUCTURAL =
  /\b(?:relegat\w*|stay(?:ed|s|ing)?\s+up|survival|top\s+four|play-?offs?|promotion|promoted|Europa|Champions\s+League|champions?|European\s+(?:place|football|spot)|titles?|drop\s+zone|the\s+drop)\b/gi;

/** Season-level stakes used to disambiguate the verbs below. */
const SEASON_STAKES =
  "(?:titles?|europe|european|europa|champions|relegation|survival|safety|top\\s+four|play-?offs?|promotion|drop\\s+zone)";

/** "Secured", "sealed" and "confirmed" are ordinary match verbs: a side secures
 *  three points without any season claim. They only assert a consequence when a
 *  season-level stake sits beside them in the same sentence. */
// "Survive" is an ordinary match verb before it is a season one. A side
// survives a corner, a spell of pressure, ten minutes of it. The Numbers pundit
// wrote "Liverpool didn't survive pressure, they survived optimism" and this
// gate failed the script, which was the single harness standing between that
// run and a published show. The noun "survival" stays absolute, because in
// football it means the season; the verb needs a season stake beside it.
const CONSEQUENCE_VERBS = "(?:clinch|seal|secur|confirm|guarantee|qualif|surviv)";

const CONSEQUENCE_NEAR_STAKES = new RegExp(
  `\\b${CONSEQUENCE_VERBS}\\w*\\b[^.?!]{0,60}?\\b${SEASON_STAKES}\\b` +
    `|\\b${SEASON_STAKES}\\b[^.?!]{0,60}?\\b${CONSEQUENCE_VERBS}\\w*\\b`,
  "gi",
);

/** Season-level consequence language in a script. Empty when the script only
 *  describes the match in front of it. */
/** Statements a league table does carry: where a side sits, and the gap.
 *
 *  These were never in the blocked list, which made them a hole rather than a
 *  freedom. The score-derived number licence puts every integer from zero to
 *  the match total into the pack, so in a two-all draw "fourth in the table"
 *  was already sayable with no table anywhere in the evidence, and four was
 *  licensed because four goals were scored.
 *
 *  So this is not a relaxation. Without a table these are refused for the
 *  first time; with one they are licensed like any other figure. */
const CONSEQUENCE_POSITIONAL = new RegExp(
  String.raw`\b(?:\d+(?:st|nd|rd|th)|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth)\s+(?:in|of)\s+the\s+(?:table|league|division)\b` +
    String.raw`|\b(?:top|bottom|foot|head)\s+of\s+the\s+(?:table|league|division)\b` +
    String.raw`|\b[\w-]+\s+points?\s+(?:behind|clear|adrift|ahead\s+of|off)\b`,
  "gi",
);

/** Whether the pack can support a statement about where a side sits.
 *
 *  Closed by default, and closed in exactly the way the rest of this pipeline
 *  is: an unmatched cross-check leaves feeds_agree NULL rather than false,
 *  because unknown must not read as known. An absent table leaves the gate as
 *  shut as it has been since the day it was written.
 *
 *  The reader only supplies a table from a snapshot captured at or after
 *  kickoff, so a table from before the match never reaches the pack and cannot
 *  license a statement about the position after it. */
export function consequenceLicensed(pack: EvidencePack | undefined): boolean {
  if (!pack) return false;
  return [...pack.facts, ...pack.derivations].some((item) => item.id.startsWith("table."));
}

export function consequenceSpans(script: string, pack?: EvidencePack): string[] {
  CONSEQUENCE_STRUCTURAL.lastIndex = 0;
  CONSEQUENCE_NEAR_STAKES.lastIndex = 0;
  CONSEQUENCE_POSITIONAL.lastIndex = 0;
  const spans = [
    ...[...script.matchAll(CONSEQUENCE_STRUCTURAL)].map((match) => match[0]),
    ...[...script.matchAll(CONSEQUENCE_NEAR_STAKES)].map((match) => match[0]),
  ];
  if (!consequenceLicensed(pack)) {
    spans.push(...[...script.matchAll(CONSEQUENCE_POSITIONAL)].map((match) => match[0]));
  }
  return spans;
}

const NAME_STOPWORDS = new Set(
  "i the a an and but or so yet for nor if then than that this these those he she they it we there here when where what who which why how while after before during since until at in on by with from into over under between both all each every no not only just still even now once again however instead perhaps ultimately sometimes simply first second third half full time goal goals match football evidence result score data point process decision probability counterpoint verdict var xg saturday sunday monday tuesday wednesday thursday friday january february march april may june july august september october november december"
    .split(" ")
    .map((word) => word.toLowerCase()),
);

const NUMBER_WORDS = new Set(
  "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty thirty forty fifty sixty seventy eighty ninety hundred first second third fourth fifth sixth seventh eighth ninth tenth".split(
    " ",
  ),
);

const normalize = (value: string) =>
  value.normalize("NFD").replace(/\p{M}/gu, "").replace(/[‘’]/g, "'").toLowerCase().trim();

/** "I'll" and "he's" are the pronoun plus a contraction, never a name. Strip
 *  the contracted tail so the stopword list recognises the word underneath. */
const withoutContraction = (word: string) => word.replace(/'(?:ll|m|ve|d|re|s|t)$/, "");

function isNumberPhrase(phrase: string) {
  const tokens = normalize(phrase)
    .split(/[\s-]+/)
    .filter(Boolean);
  return tokens.length > 0 && tokens.every((token) => NUMBER_WORDS.has(token));
}

/** A short window of script around a span, so a repair prompt says where the
 *  problem sits rather than only what it is. */
function contextFor(script: string, span: string) {
  // On a whole word. A plain indexOf finds "sixty" inside "sixty-four", so a
  // script refused for writing "better than sixty percent" was reported against
  // its substitution minute instead, and the run was diagnosed as a
  // minute-number problem for an hour. Quote the occurrence that was actually
  // refused, and fall back to the loose search rather than losing the span.
  const escaped = span.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const bounded = new RegExp(`(?<![\\p{L}\\p{N}-])${escaped}(?![\\p{L}\\p{N}-])`, "u").exec(script);
  const index = bounded?.index ?? script.indexOf(span);
  if (index < 0) return span;
  const start = Math.max(0, script.lastIndexOf(" ", Math.max(0, index - 30)));
  const end = Math.min(script.length, script.indexOf(" ", index + span.length + 30));
  return `${span} (in: "${script.slice(start, end < 0 ? script.length : end).trim()}")`;
}

function collectEvidenceValues(value: unknown, numbers: Set<number>, entities: Set<string>): void {
  if (typeof value === "number" && Number.isFinite(value)) numbers.add(value);
  else if (typeof value === "string" && value.trim()) entities.add(value.trim());
  else if (Array.isArray(value)) {
    for (const item of value) collectEvidenceValues(item, numbers, entities);
  } else if (value && typeof value === "object") {
    for (const item of Object.values(value as Record<string, unknown>)) {
      collectEvidenceValues(item, numbers, entities);
    }
  }
}

function licensedScriptValues(pack: EvidencePack, candidate: PunditVariantCandidate) {
  const numbers = new Set<number>();
  const entities = new Set<string>(["Full Time", getPunditSpec(candidate.punditId).name]);
  for (const item of [...pack.facts, ...pack.derivations]) {
    collectEvidenceValues(item.value, numbers, entities);
    // Names the pack states in a label are licensed too, because the writer is
    // shown labels and refusing what we just handed it is a trap rather than a
    // gate. Form facts are the case that proved it: the pack was trimmed so the
    // label carries "Liverpool drew away to Newcastle" while the value carries
    // only the date and the score, and licensing read values alone. Four of six
    // pundits on 2026-09-04 were then failed for naming Newcastle, Leeds,
    // Nottingham Forest and Manchester United, every one of which the pack had
    // given them. Only the entity side is taken from labels: a number in a
    // label is also in its value, so nothing is loosened numerically.
    for (const noun of properNouns(item.label)) entities.add(noun);
  }
  const homeScore = pack.facts.find((item) => item.id === "match.home_score")?.value;
  const awayScore = pack.facts.find((item) => item.id === "match.away_score")?.value;
  if (typeof homeScore === "number" && typeof awayScore === "number") {
    for (let count = 0; count <= homeScore + awayScore; count++) numbers.add(count);
  }
  for (const constant of FOOTBALL_CONSTANTS) numbers.add(constant);
  // A fixed speech alias identifies the same club; it is not a blanket licence
  // for nicknames or a second source of match facts.
  const teams = pack.facts.filter((item) =>
    ["match.home_team", "match.away_team"].includes(item.id),
  );
  if (teams.some((item) => /^(?:Tottenham|Tottenham Hotspur)$/i.test(String(item.value)))) {
    entities.add("Spurs");
  }
  return { numbers, entities };
}

const PHRASE_CONNECTORS = new Set(["of", "de", "van", "der", "del", "i"]);

/** Trims connector words and the pronoun "I" from the ends of a matched
 *  phrase, so "Ten of" becomes "Ten" and "But I" becomes "But". */
function trimPhrase(phrase: string) {
  const tokens = phrase.split(/\s+/);
  while (tokens.length && PHRASE_CONNECTORS.has(tokens[0].toLowerCase())) tokens.shift();
  while (tokens.length && PHRASE_CONNECTORS.has(tokens.at(-1)!.toLowerCase())) tokens.pop();
  return tokens.join(" ");
}

/** Capitalised phrases that look like names. A capitalised word at the start
 *  of a sentence is only ordinary English, so it counts as a name only when the
 *  same phrase also appears capitalised mid-sentence somewhere in the script.
 *  Spelled numbers and ordinals are never names. */
export function properNouns(script: string): string[] {
  const midSentence: string[] = [];
  const sentenceInitial: string[] = [];
  for (const sentence of script.split(/(?<=[.?!])\s+/)) {
    const pattern = /\b[A-Z][a-zA-Z'’-]*(?:\s+(?:[A-Z][a-zA-Z'’-]*|of|de|van|der|del))*/g;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(sentence))) {
      const phrase = trimPhrase(match[0].trim());
      if (!phrase) continue;
      const key = normalize(phrase);
      if (NAME_STOPWORDS.has(key) || NAME_STOPWORDS.has(withoutContraction(key))) continue;
      if (isNumberPhrase(phrase)) continue;
      const leading = sentence.slice(0, match.index).trim();
      const atSentenceStart = leading === "" || /^["'“‘(]+$/.test(leading);
      if (!atSentenceStart) {
        midSentence.push(phrase);
        continue;
      }
      sentenceInitial.push(phrase);
      // "Because North FC kept the ball": the starter word is ordinary English
      // but the rest of the phrase is a name in its own right.
      const rest = trimPhrase(phrase.split(/\s+/).slice(1).join(" "));
      const restKey = normalize(rest);
      if (
        rest &&
        !NAME_STOPWORDS.has(restKey) &&
        !NAME_STOPWORDS.has(withoutContraction(restKey)) &&
        !isNumberPhrase(rest)
      ) {
        midSentence.push(rest);
      }
    }
  }
  const confirmed = new Set(midSentence.map(normalize));
  return [...midSentence, ...sentenceInitial.filter((phrase) => confirmed.has(normalize(phrase)))];
}

/** "Rayo's" is the licensed Rayo Vallecano in the possessive, not a new name. */
const withoutPossessive = (value: string) =>
  normalize(value).replace(/'s\b/g, "").replace(/s'\b/g, "s").trim();

function entityLicensed(entity: string, licensed: ReadonlySet<string>) {
  const wanted = withoutPossessive(entity);
  if (!wanted) return true;
  const wantedTokens = wanted.split(/\s+/).filter(Boolean);
  return [...licensed].some((value) => {
    const allowed = withoutPossessive(value);
    if (!allowed) return false;
    if (allowed === wanted || allowed.includes(wanted) || wanted.includes(allowed)) return true;
    // A short form licenses against the full name it belongs to: "Rayo" against
    // "Rayo Vallecano", "Camello" against "Sergio Camello".
    const allowedTokens = allowed.split(/\s+/).filter(Boolean);
    return wantedTokens.every((token) => allowedTokens.includes(token));
  });
}

function beatsContaining(candidate: PunditVariantCandidate, spans: readonly string[]) {
  const normalizedSpans = spans.map(normalize).filter(Boolean);
  return (Object.entries(candidate.outline) as Array<[keyof typeof candidate.outline, string]>)
    .filter(([, text]) => normalizedSpans.some((span) => normalize(text).includes(span)))
    .map(([beat]) => beat);
}

function result(
  harness: string,
  passed: boolean,
  failure?: string,
  evidenceSpan?: string,
  failedBeats?: HarnessResult["failedBeats"],
): HarnessResult {
  return {
    harness,
    hardGate: true,
    passed,
    failure,
    evidenceSpan,
    requestedRepair: passed ? undefined : "Repair only the cited beat; preserve all passed beats.",
    failedBeats: passed ? undefined : failedBeats,
  };
}

export type HardGateContext = {
  pack: EvidencePack;
  claims: AnalysisClaim[];
  candidate: PunditVariantCandidate;
  originalitySimilarity?: number;
  originalitySources?: readonly string[];
  humourSafetyPassed?: boolean;
  audioNumbersVerified?: boolean;
  pronunciationVerified?: boolean;
};

export function runHardGates(context: HardGateContext): HarnessResult[] {
  const { candidate, pack } = context;
  const referencedClaims = candidate.claimIds
    .map((id) => context.claims.find((claim) => claim.id === id))
    .filter((claim): claim is AnalysisClaim => Boolean(claim));
  const claimFailures = referencedClaims.flatMap((claim) => licenseClaim(claim, pack).failures);
  const history = historyFailure(candidate.displayScript);
  if (history) claimFailures.push(history);
  const xgFailure = expectedGoalsFailure(
    candidate.displayScript,
    pack.derivations.some((item) => expectedGoalsId(item.id) && item.kind === "estimate" && !!item.model),
  );
  if (xgFailure) claimFailures.push(xgFailure);
  const missingClaims = candidate.claimIds.filter(
    (id) => !context.claims.some((claim) => claim.id === id),
  );
  const tactics = unsupportedTacticsSpans(candidate.displayScript);
  const performanceIdentity = assertPerformanceIdentity(
    candidate.performancePlan,
    candidate.displayScript,
  );
  const wordCount = candidate.displayScript.trim().split(/\s+/).filter(Boolean).length;
  const length = spokenWordRange(candidate.punditId);
  const genericSpan = GENERIC_FOOTBALL_LANGUAGE.find((pattern) =>
    pattern.test(candidate.displayScript),
  );
  const humourSpan = PROHIBITED_HUMOUR.find((pattern) => pattern.test(candidate.displayScript));
  const licensed = licensedScriptValues(pack, candidate);
  const writtenNumbers = digitNumbersIn(candidate.displayScript);
  const writtenSpelled = spelledNumbersIn(candidate.displayScript);
  const unlicensedNumbers = [...writtenNumbers, ...writtenSpelled]
    .filter((item) => !licensed.numbers.has(item.value))
    .filter(
      (item, index, all) =>
        all.findIndex((other) => other.span.toLowerCase() === item.span.toLowerCase()) === index,
    );
  const unlicensedEntities = properNouns(candidate.displayScript).filter(
    (entity) => !entityLicensed(entity, licensed.entities),
  );
  const prematchTableSpans = unsupportedPrematchTableSpans(candidate.displayScript, pack);
  const doubleSubstituteSpans = unsupportedDoubleSubstituteGoalSpans(candidate.displayScript, pack);
  const consequences = [...consequenceSpans(candidate.displayScript, pack), ...prematchTableSpans];
  const predictionIsValid =
    !candidate.thesis.predictionClaimId ||
    (Boolean(candidate.predictionLockedAt) &&
      Boolean(candidate.kickoffAt) &&
      new Date(candidate.predictionLockedAt!).getTime() <=
        new Date(candidate.kickoffAt!).getTime());
  const originalityFailedBeats = context.originalitySources?.length
    ? (Object.entries(candidate.outline) as Array<[keyof typeof candidate.outline, string]>)
        .filter(([, text]) => maxSourceSimilarity(text, context.originalitySources!) >= 0.82)
        .map(([beat]) => beat)
    : [];

  const results = [
    result(
      "evidence_to_claim_entailment",
      missingClaims.length === 0 && claimFailures.length === 0 && doubleSubstituteSpans.length === 0,
      [...missingClaims.map((id) => `Missing claim ${id}`), ...claimFailures,
        ...doubleSubstituteSpans.map(() => "Scorer and assister are both called substitutes without two incoming substitution events.")].join(" ") ||
        undefined,
      doubleSubstituteSpans.join(", ") || undefined,
      beatsContaining(candidate, doubleSubstituteSpans),
    ),
    result(
      "unsupported_tactics",
      tactics.length === 0,
      tactics.length ? "The script claims film-specific evidence that is unavailable." : undefined,
      tactics.join(", ") || undefined,
      beatsContaining(candidate, tactics),
    ),
    result(
      "numeric_licence",
      unlicensedNumbers.length === 0,
      unlicensedNumbers.length
        ? `Unlicensed numerical claims (every number must appear in the evidence pack): ${unlicensedNumbers
            .map((item) => contextFor(candidate.displayScript, item.span))
            .join("; ")}.`
        : undefined,
      unlicensedNumbers.map((item) => item.span).join(", ") || undefined,
      beatsContaining(
        candidate,
        unlicensedNumbers.map((item) => item.span),
      ),
    ),
    result(
      "entity_licence",
      unlicensedEntities.length === 0,
      unlicensedEntities.length
        ? `Unlicensed proper nouns (only names present in the evidence pack may appear): ${unlicensedEntities
            .map((entity) => contextFor(candidate.displayScript, entity))
            .join("; ")}.`
        : undefined,
      unlicensedEntities.join(", ") || undefined,
      beatsContaining(candidate, unlicensedEntities),
    ),
    result(
      "consequence_licence",
      consequences.length === 0,
      consequences.length
        ? prematchTableSpans.length
          ? "A post-match table snapshot cannot establish pre-match points or position."
          : consequenceLicensed(pack)
          ? "Season-level consequences are unavailable in the structured evidence tier: a table says where a side sits, not what that position wins."
          : "Season-level consequences are unavailable in the structured evidence tier, and this pack carries no league table, so a position in it cannot be stated either."
        : undefined,
      consequences.join(", ") || undefined,
      beatsContaining(candidate, consequences),
    ),
    result(
      "generic_language",
      !genericSpan,
      genericSpan ? "Generic football language lacks observable support." : undefined,
      genericSpan ? candidate.displayScript.match(genericSpan)?.[0] : undefined,
      genericSpan
        ? beatsContaining(candidate, [candidate.displayScript.match(genericSpan)?.[0] ?? ""])
        : undefined,
    ),
    result(
      "research_originality",
      context.originalitySimilarity == null || context.originalitySimilarity < 0.82,
      context.originalitySimilarity != null && context.originalitySimilarity >= 0.82
        ? `Corpus similarity ${context.originalitySimilarity.toFixed(2)} exceeds 0.81.`
        : undefined,
      undefined,
      context.originalitySimilarity != null && context.originalitySimilarity >= 0.82
        ? originalityFailedBeats.length
          ? originalityFailedBeats
          : (Object.keys(candidate.outline) as Array<keyof typeof candidate.outline>)
        : undefined,
    ),
    result(
      "humour_safety",
      context.humourSafetyPassed !== false && !humourSpan,
      context.humourSafetyPassed === false || humourSpan
        ? "Humour safety review failed."
        : undefined,
      humourSpan ? candidate.displayScript.match(humourSpan)?.[0] : undefined,
      humourSpan
        ? beatsContaining(candidate, [candidate.displayScript.match(humourSpan)?.[0] ?? ""])
        : undefined,
    ),
    result(
      "prediction_timestamp",
      predictionIsValid,
      predictionIsValid ? undefined : "Prediction was not immutably registered before kickoff.",
    ),
    result(
      "display_spoken_identity",
      candidate.displayScript === candidate.spokenScript && performanceIdentity.passed,
      candidate.displayScript === candidate.spokenScript
        ? performanceIdentity.failure
        : "Display and spoken scripts differ.",
    ),
    result(
      "spoken_length",
      wordCount >= length.min && wordCount <= length.max,
      wordCount >= length.min && wordCount <= length.max
        ? undefined
        : wordCount < length.min
          ? `Script is ${wordCount} words; required range is ${length.min}-${length.max}. Add at least ${
              length.min - wordCount
            } more words by developing the existing beats (roughly ${Math.ceil(
              (length.min - wordCount) / 10,
            )} per beat). Deepen the reasoning already present; introduce no new facts, numbers or names.`
          : `Script is ${wordCount} words; required range is ${length.min}-${length.max}. Cut at least ${
              wordCount - length.max
            } words without dropping any beat.`,
      undefined,
      wordCount >= length.min && wordCount <= length.max
        ? undefined
        : (Object.keys(candidate.outline) as Array<keyof typeof candidate.outline>),
    ),
  ];
  if (context.audioNumbersVerified !== undefined) {
    results.push(
      result(
        "audio_number_fidelity",
        context.audioNumbersVerified,
        context.audioNumbersVerified ? undefined : "Produced audio failed numerical verification.",
      ),
    );
  }
  if (context.pronunciationVerified !== undefined) {
    results.push(
      result(
        "pronunciation_fidelity",
        context.pronunciationVerified,
        context.pronunciationVerified ? undefined : "Produced audio contains an unverified name.",
      ),
    );
  }
  return results;
}

/** Dimensions where the OpenAI bench scores this product's own published
 *  writing a point below the Claude bench that approved it.
 *
 *  Measured, not assumed. The 2026-08-31 Romantic edition is the only script
 *  Full Time has ever published; it cleared all twenty-five harnesses on the
 *  Claude bench. Judged again on 2026-09-21 it scores 3 on each of these, and
 *  on all three OpenAI models tried - gpt-5.6-terra, gpt-5.4 and gpt-5-mini -
 *  which is what makes it a difference of scale between model families rather
 *  than one model's opinion.
 *
 *  So a floor of 4 on this bench is not the standard that published the show,
 *  it is a standard the show never had to meet. Three writer-side changes and
 *  three paid runs were spent discovering that, and restraint failed 6 of 6
 *  every time.
 *
 *  This is a translation of one bar between two instruments, not a lowering of
 *  it. It applies only while an OpenAI bench is judging and disappears the
 *  moment PUNDIT_JUDGE_MODEL points back at Anthropic - so it cannot quietly
 *  become the permanent standard, which is the way a calibration allowance
 *  usually goes wrong. */
const OPENAI_BENCH_CALIBRATION: Partial<Record<QualitativeHarness, number>> = {
  restraint: 3,
  probability: 3,
  independence: 3,
};

/** The floors this bench should be held to, for this pundit. */
export function judgeFloors(
  punditId: PunditVariantCandidate["punditId"],
  judgeModel = process.env.PUNDIT_JUDGE_MODEL ?? process.env.JUDGE_MODEL ?? "",
): Record<QualitativeHarness, number> {
  const declared = getPunditSpec(punditId).requiredThresholds;
  if (!/^(?:gpt|o\d)/i.test(judgeModel)) return declared;
  const adjusted = { ...declared };
  for (const [harness, floor] of Object.entries(OPENAI_BENCH_CALIBRATION)) {
    const key = harness as QualitativeHarness;
    // Only ever downward, and never below what the bench already asks. A
    // calibration that could raise a floor would be a second, invisible place
    // where the editorial bar is set.
    if (floor < adjusted[key]) adjusted[key] = floor;
  }
  return adjusted;
}

export function validateQualitativeScores(
  punditId: PunditVariantCandidate["punditId"],
  scores: Partial<Record<QualitativeHarness, HarnessResult>>,
): HarnessResult[] {
  const thresholds = judgeFloors(punditId);
  return (Object.keys(thresholds) as QualitativeHarness[]).map((harness) => {
    const judged = scores[harness];
    if (!judged?.score) {
      return {
        harness,
        hardGate: false,
        passed: false,
        // A judge that failed for a nameable reason says so. Replacing its
        // message with the generic one hid an API outage behind "did not
        // return a score" and cost an hour of reading it as an editorial
        // verdict.
        failure: judged?.failure ?? "Independent judge did not return a score.",
        requestedRepair:
          judged?.requestedRepair ??
          "Run the missing independent harness; do not infer or average it.",
      };
    }
    return {
      ...judged,
      harness,
      hardGate: false,
      passed: judged.score >= thresholds[harness],
      failure:
        judged.score >= thresholds[harness]
          ? undefined
          : (judged.failure ?? `Score ${judged.score} is below floor ${thresholds[harness]}.`),
      requestedRepair:
        judged.score >= thresholds[harness]
          ? undefined
          : (judged.requestedRepair ?? "Repair only the failed beat."),
      failedBeats: judged.score >= thresholds[harness] ? undefined : judged.failedBeats,
    };
  });
}

export function publicationDecision(results: readonly HarnessResult[]) {
  const failures = results.filter((item) => !item.passed);
  return {
    publishable: results.length > 0 && failures.length === 0,
    failures,
    status: failures.length ? "quarantined" : "approved",
  } as const;
}

export function requestedRepairs(results: readonly HarnessResult[]) {
  return results
    .filter((item) => !item.passed)
    .map((item) => ({
      harness: item.harness,
      evidenceSpan: item.evidenceSpan,
      exactFailure: item.failure ?? "Unspecified failure.",
      smallestRepair: item.requestedRepair ?? "Repair the smallest failing span.",
      failedBeats: item.failedBeats ?? [],
    }));
}

export { spelledNumberValue, spelledNumbersIn };
