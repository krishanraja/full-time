import { z } from "zod";
import { clubDisplayName } from "@/lib/premier-league";
import { publicReceipt, type PublicReceipt } from "@/lib/public-receipt";
import { confirmedResult, resultFields, type ResultMatch } from "./match-result";
import { gradeCall, mostLikelyOutcome, evaluateSettlementRule } from "./predictions";
import type { PunditId } from "./types";

// Both the service report and the public reader validate the locked call
// against the actual result. The report retains rows with missing matches
// so a broken link cannot quietly disappear from the audit.
export const receiptColumns =
  "id,pundit_id,kickoff_at,locked_at,settled_at,shared_probabilities,pundit_probabilities,evidence_refs,adjustment_evidence_refs,evaluation_rule,settlement,receipt,status";
export const publicReceiptColumns = `${receiptColumns},match:matches!inner(${resultFields})`;
export const auditReceiptColumns = `${receiptColumns},match:matches(${resultFields})`;

const probability = z.number().min(0).max(1);
const probabilities = z
  .strictObject({ home: probability, draw: probability, away: probability })
  .refine(({ home, draw, away }) => Math.abs(home + draw + away - 1) <= 0.001);
const refs = z.array(z.string().trim().min(1));
const timestamp = z.iso.datetime({ offset: true });
// Only render the full-time checks that registration understands. Another
// rule needs a faithful description before it can be shown to a listener.
const rule = z.strictObject({
  metric: z.enum(["home_shot_margin", "away_shot_margin", "home_xg_margin", "away_xg_margin"]),
  operator: z.literal("gte"),
  value: z.literal(0),
});
const registration = z.object({
  id: publicReceipt.shape.id,
  pundit_id: publicReceipt.shape.pundit_id,
  kickoff_at: timestamp,
  locked_at: timestamp,
  settled_at: timestamp,
  shared_probabilities: probabilities,
  pundit_probabilities: probabilities,
  evidence_refs: refs.min(1),
  adjustment_evidence_refs: refs,
  evaluation_rule: rule,
  receipt: z.string().trim().min(1),
  status: publicReceipt.shape.status,
  settlement: z.object({ outcome: z.enum(["home", "draw", "away"]), rule, observed: z.number() }),
  match: z.custom<ResultMatch>((value) => !!value && typeof value === "object"),
});

// Rebuild the two-part call from immutable fields. A free-text thesis or
// receipt may include a probability or a model score, even when disabled.
export function checkedReceipt(
  input: unknown,
  pundit: PunditId,
  now: number,
): PublicReceipt | null {
  const parsed = registration.safeParse(input);
  if (!parsed.success) return null;
  const item = parsed.data;
  const { match, settlement, evaluation_rule: test, pundit_probabilities: forecast } = item;
  const kickoff = Date.parse(item.kickoff_at);
  if (
    item.pundit_id !== pundit ||
    Date.parse(item.locked_at) >= kickoff ||
    Date.parse(item.settled_at) <= kickoff ||
    Date.parse(item.settled_at) > now ||
    settlement.rule.metric !== test.metric ||
    (!item.adjustment_evidence_refs.length &&
      (["home", "draw", "away"] as const).some(
        (key) => Math.abs(forecast[key] - item.shared_probabilities[key]) > 0.050_001,
      ))
  )
    return null;
  const result = confirmedResult(match, item.kickoff_at, now);
  if (
    !result ||
    typeof match.home?.name !== "string" ||
    typeof match.away?.name !== "string" ||
    result.outcome !== settlement.outcome
  )
    return null;
  const home = clubDisplayName(match.home.name),
    away = clubDisplayName(match.away.name);
  if (!home || !away || home === away) return null;
  const actual = result.metrics[test.metric];
  const picked = mostLikelyOutcome(forecast);
  const gotResult = picked === result.outcome;
  const gotTest = evaluateSettlementRule(test, result.metrics);
  if (
    typeof actual !== "number" ||
    Math.abs(actual - settlement.observed) > 1e-7 ||
    gradeCall(gotTest, gotResult) !== item.status
  )
    return null;

  const expectedGoals = test.metric.endsWith("_xg_margin");
  if (expectedGoals && match.stats?.source !== "api-football") return null;
  const team = test.metric.startsWith("home_") ? home : away;
  const other = team === home ? away : home;
  const stat = expectedGoals ? "xg" : "shots";
  const left = result.metrics[`home_${stat}`],
    right = result.metrics[`away_${stat}`];
  if (
    typeof left !== "number" ||
    typeof right !== "number" ||
    left < 0 ||
    right < 0 ||
    (!expectedGoals && (!Number.isInteger(left) || !Number.isInteger(right)))
  )
    return null;
  const winner = picked === "draw" ? null : picked === "home" ? home : away;
  const direction = winner ? `${winner} to win` : "A draw";
  const call =
    winner === team
      ? expectedGoals
        ? `${direction} and finish at least level with ${other} on expected goals.`
        : `${direction} and take at least as many shots as ${other}.`
      : expectedGoals
        ? `${direction}, with ${team} at least level with ${other} on expected goals.`
        : `${direction}, with ${team} taking at least as many shots as ${other}.`;
  const observation = expectedGoals
    ? `API-Football estimated ${left} expected goals for ${home} and ${right} for ${away}.`
    : `${home} took ${left} ${left === 1 ? "shot" : "shots"}. ${away} took ${right}.`;
  const measure = expectedGoals ? "expected goals" : "shots";
  return {
    id: item.id,
    pundit_id: pundit,
    kickoff_at: item.kickoff_at,
    locked_at: item.locked_at,
    home,
    away,
    homeScore: result.home,
    awayScore: result.away,
    status: item.status,
    call,
    observation,
    verdict: gotResult
      ? gotTest
        ? "Both parts of the call were right."
        : `The result was right. The call on ${measure} was wrong.`
      : gotTest
        ? `The call on ${measure} was right. The result was wrong.`
        : "Both parts of the call were wrong.",
  };
}
