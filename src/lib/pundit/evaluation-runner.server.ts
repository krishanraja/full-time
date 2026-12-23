import { createHash } from "node:crypto";
import { assertWithinBudget, onStepMeter } from "./model-cost";
import { requireWritingModels } from "./model-selection.server";
import { stubEnabled } from "./model-stub.server";
import { buildEvidencePack, evidenceHash } from "./evidence";
import { validateEvaluationManifest, type EvaluationMatch } from "./evaluation";
import { evaluationCoverage, type EvaluationSlot } from "./evaluation-coverage";
import { generateClaimLaboratory, generateEvaluationPundits } from "./pundit-generator.server";
import { unchangedOriginality, verifiedOriginality } from "./research-originality.server";
import { serviceRest, serviceRestAll } from "./service-rest.server";
import { getPunditSpec } from "./specs";
import { loadStructuredMatch } from "./structured-match.server";
import type { PunditId } from "./types";

type EvaluationMatchRow = {
  match_id: string;
  scenarios: EvaluationMatch["scenarios"];
  partition: EvaluationMatch["partition"];
  prompt_visible: boolean;
  founder_approved: boolean;
};

export class EvaluationHold extends Error {}

function blindLabel(matchId: string, punditId: string) {
  return `candidate-${createHash("sha256")
    .update(`${matchId}:${punditId}:blind-v1`)
    .digest("hex")
    .slice(0, 10)}`;
}

async function loadManifest() {
  const rows = await serviceRestAll<EvaluationMatchRow>(
    "evaluation_matches?select=match_id,scenarios,partition,prompt_visible,founder_approved&order=created_at.asc",
    { key: "match_id" },
  );
  const manifest = rows.map((row) => ({
    matchId: row.match_id,
    scenarios: row.scenarios,
    partition: row.partition,
    promptVisible: row.prompt_visible,
  }));
  const validation = validateEvaluationManifest(manifest);
  if (!validation.passed || !rows.every((row) => row.founder_approved)) {
    throw new EvaluationHold("Verify the 60 approved matches before starting.");
  }
  return manifest.map((match) => match.matchId);
}

type ScriptRow = EvaluationSlot & { id: string; status: string };

async function progress(manifest: string[], harness: string) {
  const rows = await serviceRestAll<ScriptRow>(
    `evaluation_runs?harness_version=eq.${harness}&select=id,match_id,pundit_id,spec_version,status`,
  );
  const coverage = evaluationCoverage(manifest, rows);
  if (coverage.duplicate) throw new EvaluationHold("Verify the duplicate script versions.");
  const pending = coverage.current.filter((row) => row.status === "reserved");
  const held = new Set(pending.map((row) => row.match_id));
  return {
    missing: coverage.missing,
    held,
    reservedScripts: pending.length,
    remainingMatches: new Set([...coverage.missing.keys(), ...held]).size,
  };
}

// One insert for the entire missing subset. Two workers cannot both own it.
// Any conflict or lost reply stops before the first model call.
async function reserve(matchId: string, harness: string, punditIds: PunditId[]) {
  const body = punditIds.map((punditId) => ({
    match_id: matchId,
    pundit_id: punditId,
    harness_version: harness,
    spec_version: getPunditSpec(punditId).version,
    blind_label: blindLabel(matchId, punditId),
    status: "reserved",
    attempts: 0,
    hard_gate_pass: false,
    candidate: {},
    qualitative_scores: {},
  }));
  const reserved = await serviceRest<ScriptRow[]>(
    "evaluation_runs?select=id,match_id,pundit_id,spec_version,status",
    { method: "POST", prefer: "return=representation", body },
  ).catch(() => []);
  if (
    reserved.length !== body.length ||
    body.some(
      (row) =>
        !reserved.some(
          (result) =>
            result.id &&
            result.status === "reserved" &&
            result.match_id === row.match_id &&
            result.pundit_id === row.pundit_id &&
            result.spec_version === row.spec_version,
        ),
    )
  ) {
    throw new EvaluationHold("Check existing reservations before another evaluation.");
  }
  return new Map(reserved.map((row) => [row.pundit_id, row]));
}

type BatchOptions = { matchId?: string; limit?: number };
export async function runEvaluationBatch(options: BatchOptions = {}) {
  requireWritingModels();
  const harness = stubEnabled() ? "pundit-v1-stub" : "pundit-v1";
  const run = await onStepMeter(() => evaluate(options, harness));
  return { ...run.result, costUsd: run.costUsd };
}

async function evaluate(options: BatchOptions, harness: string) {
  const manifest = await loadManifest();
  const initial = await progress(manifest, harness);
  if (
    options.matchId &&
    (!manifest.includes(options.matchId) || initial.held.has(options.matchId))
  ) {
    throw new EvaluationHold("Verify the requested match and any unconfirmed evaluation.");
  }
  const targets = [...initial.missing]
    .filter(([id]) => (!options.matchId || options.matchId === id) && !initial.held.has(id))
    .slice(0, Math.min(3, Math.max(1, options.limit ?? 1)));
  const summaries = [];
  for (const [matchId, voices] of targets) {
    const { input } = await loadStructuredMatch(matchId);
    // Reapply the corpus rule after selection. Sparse evidence is a deliberate
    // test case, but an explicit dispute invalidates even a signed manifest.
    if (input.feedsAgree === false) {
      throw new EvaluationHold("Resolve the disputed match before evaluating scripts.");
    }
    const pack = buildEvidencePack(input);
    const punditIds = [...voices];
    const { version } = await verifiedOriginality().catch(() => {
      throw new EvaluationHold("Check current source rights before reserving scripts.");
    });
    const expected = await evidenceHash(pack);
    // Each long step can outlast an approval, correction or permission.
    // A hold leaves the reservation for an operator to reconcile.
    const recheck = async () => {
      try {
        const [approved, current, spans] = await Promise.all([
          loadManifest(),
          loadStructuredMatch(matchId),
          unchangedOriginality(version),
        ]);
        if (
          approved.includes(matchId) &&
          current.input.feedsAgree !== false &&
          (await evidenceHash(buildEvidencePack(current.input))) === expected
        )
          return spans;
      } catch {
        // Treat unreadable inputs exactly like changes. Never log source text.
      }
      throw new EvaluationHold("Verify the match, approval, source rights and reserved scripts.");
    };
    assertWithinBudget();
    const reservations = await reserve(matchId, harness, punditIds);
    await recheck();
    const claims = await generateClaimLaboratory(pack);
    const originalityCorpus = await recheck();
    const variants = await generateEvaluationPundits({
      pack,
      claims,
      punditIds,
      originalityCorpus,
    });
    await recheck();
    const completed = await Promise.allSettled(
      variants.map(async (variant) => {
        const row = reservations.get(variant.candidate.punditId);
        if (!row || variant.candidate.specVersion !== row.spec_version)
          throw Error("Candidate changed.");
        const hard = variant.results.filter((r) => r.hardGate);
        const qualitative = variant.results.filter((r) => !r.hardGate);
        const saved = await serviceRest<Array<{ id: string; status: string }>>(
          `evaluation_runs?id=eq.${row.id}&status=eq.reserved&select=id,status`,
          {
            method: "PATCH",
            prefer: "return=representation",
            body: {
              candidate: variant.candidate,
              hard_gate_pass: hard.length > 0 && hard.every((result) => result.passed),
              qualitative_scores: Object.fromEntries(
                qualitative.map((r) => [r.harness, r.score ?? null]),
              ),
              status: variant.status,
              attempts: variant.attempts,
            },
          },
        );
        if (saved.length !== 1 || saved[0].id !== row.id || saved[0].status !== variant.status) {
          throw Error("Evaluation result was not confirmed.");
        }
      }),
    );
    if (
      completed.length !== punditIds.length ||
      completed.some((item) => item.status === "rejected")
    ) {
      throw new EvaluationHold("Inspect the exact scripts and costs before retrying.");
    }
    summaries.push({
      matchId,
      variants: variants.length,
      approved: variants.filter((v) => v.status === "approved").length,
    });
  }
  const current = targets.length ? await progress(manifest, harness) : initial;
  return {
    processed: summaries.length,
    remainingMatches: current.remainingMatches,
    reservedScripts: current.reservedScripts,
    summaries,
  };
}
