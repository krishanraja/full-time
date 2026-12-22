import type { PunditId, StructuredRule } from "./types";

export type OutcomeProbabilities = { home: number; draw: number; away: number };

export type RegisteredPrediction = {
  punditId: PunditId;
  matchId: string;
  kickoffAt: string;
  lockedAt: string;
  shared: OutcomeProbabilities;
  pundit: OutcomeProbabilities;
  thesis: string;
  measurableAdvantage: string;
  indicator: string;
  expectedTurningPoint: string;
  evidenceRefs: string[];
  adjustmentEvidenceRefs?: string[];
  falsifier: string;
  settlementRule: StructuredRule;
};

// Registration receives home, draw, away in that order. JSONB returns
// different key order, so keep the same tie break when settling a call.
const outcomes = ["home", "draw", "away"] as const;

export function mostLikelyOutcome(probabilities: OutcomeProbabilities): keyof OutcomeProbabilities {
  return outcomes.reduce((best, key) => (probabilities[key] > probabilities[best] ? key : best));
}

export function applyPersonaRiskTilt(
  shared: OutcomeProbabilities,
  punditId: PunditId,
): OutcomeProbabilities {
  const favourite = mostLikelyOutcome(shared);
  const tilt = {
    zen: 0,
    gaffer: 0.015,
    stats: 0,
    romantic: -0.03,
    doomer: -0.025,
    banter: -0.015,
  }[punditId];
  if (tilt === 0) return { ...shared };
  const others = outcomes.filter((key) => key !== favourite);
  const available = others.reduce((sum, key) => sum + shared[key], 0);
  const result = { ...shared };
  const change = Math.min(tilt, 1 - shared[favourite], available);
  result[favourite] += change;
  for (const key of others) {
    result[key] = available ? shared[key] * (1 - change / available) : -change / others.length;
  }
  return result;
}

function total(probabilities: OutcomeProbabilities): number {
  return probabilities.home + probabilities.draw + probabilities.away;
}

export function validatePrediction(prediction: RegisteredPrediction): string[] {
  const failures: string[] = [];
  if (!(Date.parse(prediction.lockedAt) < Date.parse(prediction.kickoffAt))) {
    failures.push("Prediction must be locked before kickoff.");
  }
  for (const [label, probabilities] of [
    ["shared", prediction.shared],
    ["pundit", prediction.pundit],
  ] as const) {
    if (
      !probabilities ||
      Object.keys(probabilities).length !== outcomes.length ||
      outcomes.some(
        (key) =>
          !Number.isFinite(probabilities[key]) || probabilities[key] < 0 || probabilities[key] > 1,
      )
    ) {
      failures.push(`${label} probabilities for home, draw and away must be between 0 and 1.`);
      continue;
    }
    if (Math.abs(total(probabilities) - 1) > 0.001) {
      failures.push(`${label} probabilities must sum to 1.`);
    }
  }
  if (failures.length) return failures;
  for (const outcome of outcomes) {
    if (
      Math.abs(prediction.pundit[outcome] - prediction.shared[outcome]) > 0.050_001 &&
      !prediction.adjustmentEvidenceRefs?.some((ref) => ref.trim())
    ) {
      failures.push(
        `${outcome} probability differs from the shared model by more than five points without additional licensed evidence.`,
      );
    }
  }
  if (!prediction.evidenceRefs.some((ref) => ref.trim()))
    failures.push("Prediction requires licensed evidence.");
  return failures;
}

export function brierScore(
  probabilities: OutcomeProbabilities,
  outcome: keyof OutcomeProbabilities,
): number {
  return outcomes.reduce((sum, key) => {
    const observed = key === outcome ? 1 : 0;
    return sum + (probabilities[key] - observed) ** 2;
  }, 0);
}

export function logLoss(
  probabilities: OutcomeProbabilities,
  outcome: keyof OutcomeProbabilities,
): number {
  const safe = Math.min(1 - 1e-15, Math.max(1e-15, probabilities[outcome]));
  return -Math.log(safe);
}

export function buildReceipt(input: {
  thesis: string;
  result: "correct" | "partly_correct" | "wrong" | "unjudgeable";
  observed: string;
  missedOrOverweighted: string;
}): string {
  return `We believed: ${input.thesis} What happened: ${input.observed} Settlement: ${input.result}. What we missed or overweighted: ${input.missedOrOverweighted}`;
}

export function evaluateSettlementRule(
  rule: StructuredRule,
  observedMetrics: Readonly<Record<string, number | string | null | undefined>>,
): boolean | null {
  const observed = observedMetrics[rule.metric];
  if (
    observed === null ||
    observed === undefined ||
    (typeof observed === "number" && !Number.isFinite(observed))
  )
    return null;
  if (rule.operator === "eq") return String(observed) === String(rule.value);
  if (typeof observed !== "number") return null;
  if (rule.operator === "between") {
    if (
      !Array.isArray(rule.value) ||
      rule.value.length !== 2 ||
      !rule.value.every(Number.isFinite) ||
      rule.value[0] > rule.value[1]
    )
      return null;
    return observed >= Number(rule.value[0]) && observed <= Number(rule.value[1]);
  }
  if (typeof rule.value !== "number" || !Number.isFinite(rule.value)) return null;
  if (rule.operator === "gt") return observed > rule.value;
  if (rule.operator === "gte") return observed >= rule.value;
  if (rule.operator === "lt") return observed < rule.value;
  if (rule.operator === "lte") return observed <= rule.value;
  return null;
}

export function gradeCall(evaluation: boolean | null, directionalCall: boolean) {
  if (evaluation === null) return "unjudgeable";
  if (evaluation && directionalCall) return "correct";
  if (evaluation || directionalCall) return "partly_correct";
  return "wrong";
}

export function settlePrediction(input: {
  prediction: RegisteredPrediction;
  outcome: keyof OutcomeProbabilities;
  observedMetrics: Readonly<Record<string, number | string | null | undefined>>;
  observedSummary: string;
  missedOrOverweighted: string;
}) {
  const evaluation = evaluateSettlementRule(input.prediction.settlementRule, input.observedMetrics);
  const directionalCall = mostLikelyOutcome(input.prediction.pundit) === input.outcome;
  const result = gradeCall(evaluation, directionalCall);
  return {
    status: result,
    brierScore: brierScore(input.prediction.pundit, input.outcome),
    logLoss: logLoss(input.prediction.pundit, input.outcome),
    receipt: buildReceipt({
      thesis: input.prediction.thesis,
      result,
      observed: input.observedSummary,
      missedOrOverweighted: input.missedOrOverweighted,
    }),
  } as const;
}
