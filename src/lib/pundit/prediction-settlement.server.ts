import { requestTimeout } from "@/lib/api/request-budget";
import { serviceRest } from "./service-rest.server";
import {
  settlePrediction,
  validatePrediction,
  type OutcomeProbabilities,
  type RegisteredPrediction,
} from "./predictions";
import { confirmedResult, resultFields, type ResultMatch } from "./match-result";
import type { PunditId, StructuredRule } from "./types";

type LedgerRow = {
  id: string;
  pundit_id: PunditId;
  match_id: string;
  kickoff_at: string;
  locked_at: string;
  shared_probabilities: OutcomeProbabilities;
  pundit_probabilities: OutcomeProbabilities;
  thesis: string;
  measurable_advantage: string;
  indicator: string;
  expected_turning_point: string;
  evidence_refs: string[];
  adjustment_evidence_refs: string[];
  match: ResultMatch | null;
  falsifier: string;
  evaluation_rule: StructuredRule;
};

function toPrediction(row: LedgerRow): RegisteredPrediction {
  return {
    punditId: row.pundit_id,
    matchId: row.match_id,
    kickoffAt: row.kickoff_at,
    lockedAt: row.locked_at,
    shared: row.shared_probabilities,
    pundit: row.pundit_probabilities,
    thesis: row.thesis,
    measurableAdvantage: row.measurable_advantage,
    indicator: row.indicator,
    expectedTurningPoint: row.expected_turning_point,
    evidenceRefs: row.evidence_refs,
    adjustmentEvidenceRefs: row.adjustment_evidence_refs,
    falsifier: row.falsifier,
    settlementRule: row.evaluation_rule,
  };
}

export async function settleOpenPredictionsForMatches(
  matchIds: readonly string[],
  deadline?: number,
) {
  const rest = <T>(path: string, init?: Parameters<typeof serviceRest>[1]) =>
    serviceRest<T>(path, { ...init, timeoutMs: requestTimeout(deadline) });
  const uniqueIds = [...new Set(matchIds)];
  let settled = 0;
  let unjudgeable = 0;
  for (const matchId of uniqueIds) {
    const id = encodeURIComponent(matchId);
    const predictions = await rest<LedgerRow[]>(
      `prediction_ledger?status=eq.open&match_id=eq.${id}&select=id,pundit_id,match_id,kickoff_at,locked_at,shared_probabilities,pundit_probabilities,thesis,measurable_advantage,indicator,expected_turning_point,evidence_refs,adjustment_evidence_refs,falsifier,evaluation_rule,match:matches!inner(${resultFields})`,
    );
    for (const row of predictions) {
      const prediction = toPrediction(row);
      const current = confirmedResult(row.match, row.kickoff_at, Date.now());
      if (!current || validatePrediction(prediction).length) {
        throw new Error("The locked call or the confirmed result could not be verified.");
      }
      const { outcome, metrics: observedMetrics, home, away } = current;
      const result = settlePrediction({
        prediction,
        outcome,
        observedMetrics,
        observedSummary: `The match finished ${home}-${away}. The registered result was ${outcome}.`,
        missedOrOverweighted: `We checked the original ${row.evaluation_rule.metric} rule.`,
      });
      // One winner if intake and recovery process the same match.
      const saved = await rest<Array<{ id: string }>>(
        `prediction_ledger?id=eq.${encodeURIComponent(row.id)}&status=eq.open&select=id`,
        {
          method: "PATCH",
          prefer: "return=representation",
          body: {
            status: result.status,
            settlement: {
              rule: row.evaluation_rule,
              observed: observedMetrics[row.evaluation_rule.metric] ?? null,
              outcome,
            },
            brier_score: result.brierScore,
            log_loss: result.logLoss,
            receipt: result.receipt,
            settled_at: new Date().toISOString(),
          },
        },
      );
      if (!saved.length) continue;
      if (saved.length !== 1 || saved[0].id !== row.id)
        throw new Error("Unconfirmed prediction settlement.");
      settled += 1;
      if (result.status === "unjudgeable") unjudgeable += 1;
    }
  }
  return { settled, unjudgeable, matches: uniqueIds.length };
}
