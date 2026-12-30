import type { GeneratedPunditVariant } from "@/lib/pundit/pundit-generator.server";
import { collectWriting, modelSpend, type ModelLedger } from "./model-spend";
import type { PunditId } from "@/lib/pundit/types";
import {
  claimEditorialRunStep,
  completeRunStep,
  confirmRecordingStep,
  finalizeProducedDropStep,
  generatePunditStep,
  persistEditorialStep,
  prepareEditorialStep,
  producePunditStep,
  queueListeningReviewStep,
  quarantineEditorialDropStep,
  selectFeatureMatchStep,
} from "./daily-pundit.steps";

// Keep workflow constants local. Importing this tiny list from the shared app
// graph makes Vite reuse the router chunk, which leaks Node-only server helpers
// into the deterministic workflow bundle before step isolation can occur.
const PUNDIT_IDS = ["zen", "gaffer", "stats", "romantic", "doomer", "banter"] as const;

/** Ruling (Krish, 2026-12-26): one nightly run spends at most $6 on models.
 *  The shared claim step may use all of it. What it leaves is divided between
 *  the editions before any of them starts, so steps on separate machines need
 *  no shared counter. Speech credits are not included. */
const RUN_MODEL_LIMIT_USD = 6;

export type DailyPunditWorkflowInput = {
  coverageDate: string;
  mode: DailyRunMode;
  /** Same-day cron redeliveries and manual retries carrying the same token
   * share the database request ID, even with distinct SDK workflow IDs. */
  runToken?: string;
  /** Produce this exact match instead of the day's most important one.
   *
   *  The daily show covers one featured match, chosen by importance. Selling a
   *  specific match on demand, or battle-testing one that a listener actually
   *  cares about, needs the caller to name it. Everything downstream already
   *  works from a match id, so this only bypasses the selection step. */
  matchId?: string;
  /** Write only these pundits instead of all six.
   *
   *  Six variants is the product. One variant is a test, and telling the two
   *  apart is worth roughly six sevenths of the bill. Measured on the run of
   *  2026-09-06: $2.14, of which the writer took $1.06 across twelve Opus calls
   *  and the judges took $0.99 across eighty four Sonnet calls, both dominated
   *  by output tokens rather than by the cached evidence pack. Every one of
   *  those calls except a seventh of them existed to confirm a fix that one
   *  pundit would have shown just as clearly, and a week of debugging at full
   *  price is most of how a month of budget went.
   *
   *  A named set or an explicit repair cap marks a private diagnostic.
   *  This is independent of how many editions clear a normal daily run. */
  punditIds?: PunditId[];
  /** Cap the repair rounds for this run. Only ever lowers the environment's
   *  ceiling, so a diagnostic cannot quietly make the daily show cheaper. */
  maxAttempts?: number;
  /** Spend at most this many dollars on models, never more than the run limit.
   *  It changes no check, so a run with a budget can still go to review. */
  budgetUsd?: number;
};

export type DailyRunMode = "full_rehearsal" | "publication";

function assertCoverageDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error("Coverage date must be YYYY-MM-DD.");
  const day = new Date(value + "T00:00:00Z");
  if (!Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== value)
    throw new Error("Invalid coverage date.");
  return value;
}

function validateRun({
  mode,
  punditIds,
  maxAttempts,
  matchId,
  budgetUsd,
}: DailyPunditWorkflowInput) {
  if (mode !== "full_rehearsal" && mode !== "publication") throw new Error("Unknown run mode.");
  if (mode === "publication" && (punditIds !== undefined || maxAttempts !== undefined))
    throw new Error("An explicit diagnostic cannot publish.");
  if (
    punditIds !== undefined &&
    (!Array.isArray(punditIds) ||
      punditIds.length < 1 ||
      new Set(punditIds).size !== punditIds.length ||
      !punditIds.every((id) => PUNDIT_IDS.includes(id)))
  )
    throw new Error("Invalid diagnostic selection.");
  if (
    maxAttempts !== undefined &&
    (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 10)
  )
    throw new Error("Invalid attempt limit.");
  if (
    budgetUsd !== undefined &&
    (typeof budgetUsd !== "number" || !(budgetUsd > 0 && budgetUsd <= RUN_MODEL_LIMIT_USD))
  )
    throw new Error("Invalid model budget.");
  if (
    matchId !== undefined &&
    (typeof matchId !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(matchId))
  )
    throw new Error("Invalid match ID.");
}

export async function dailyPunditWorkflow(input: DailyPunditWorkflowInput) {
  "use workflow";
  validateRun(input);
  const coverageDate = assertCoverageDate(input.coverageDate);
  const runLimitUsd = input.budgetUsd ?? RUN_MODEL_LIMIT_USD;
  const run = await claimEditorialRunStep({ ...input, coverageDate });
  if (!run) return { skipped: true, reason: "An idempotent run is already active or passed." };

  const owner = { runId: run.id, claimToken: run.claim_token, mode: input.mode };
  let matchId: string | undefined;
  let dropId: string | undefined;
  let revision: string | undefined;
  const ledger: ModelLedger = { editions: {}, production: {} };
  try {
    const requireConfirmation = input.mode === "publication";
    matchId = input.matchId ?? (await selectFeatureMatchStep(coverageDate, requireConfirmation));
    ledger.claim = null;
    const prepared = await prepareEditorialStep(
      matchId,
      coverageDate,
      owner,
      input.punditIds,
      runLimitUsd,
    );
    if ("failed" in prepared) {
      ledger.claim = prepared;
      throw new Error(prepared.failure);
    }
    ledger.claim = { costUsd: prepared.claimCostUsd };
    // Preparation returns only the requested pundits whose voice is cleared.
    const writing = PUNDIT_IDS.filter((punditId) => prepared.clearedPundits.includes(punditId));
    if (!writing.length) throw new Error("No requested AI Pundit has a cleared voice.");
    const limitUsd = (runLimitUsd - prepared.claimCostUsd) / writing.length;
    const replies = await Promise.allSettled(
      writing.map((punditId) =>
        generatePunditStep({
          owner,
          punditId,
          pack: prepared.pack,
          claims: prepared.claims,
          originalityVersion: prepared.originalityVersion,
          // Narrowed to this pundit inside the step, not here. The comment at
          // the top of this file is the reason: pulling a module out of the
          // shared app graph into the workflow bundle makes Vite reuse the
          // router chunk and leaks Node-only helpers past step isolation.
          recentLines: prepared.recentLines,
          coverageDate,
          maxAttempts: input.maxAttempts,
          limitUsd,
        }),
      ),
    );
    const variants = collectWriting<GeneratedPunditVariant>(ledger, writing, replies);
    const persisted = await persistEditorialStep({
      claimToken: run.claim_token,
      coverageDate,
      prepared,
      variants,
      publicationRequested: input.mode === "publication",
    });
    dropId = persisted.dropId;
    revision = persisted.revision;
    if (persisted.status !== "narration_review") {
      const shared =
        variants.length > 1 && persisted.sharedFailures.length
          ? ` Check the shared inputs for ${persisted.sharedFailures.join(", ")}.`
          : "";
      const promise = await quarantineEditorialDropStep(
        persisted.dropId,
        persisted.revision,
        `No pundit script passed its independent editorial harnesses.${shared}`,
      );
      await completeRunStep({
        claimToken: run.claim_token,
        runId: run.id,
        coverageDate,
        mode: input.mode,
        status: "quarantined",
        matchId,
        dropId,
        successfulVariants: 0,
        promiseChecks: { ...promise, spend: modelSpend(ledger) },
        failure: `No variant passed the editorial harnesses.${shared}`,
      });
      return { dropId, matchId, published: false, promise };
    }

    const variantIds = new Map(persisted.variantIds.map((item) => [item.punditId, item.variantId]));
    // Only the pundits that passed their own harnesses are narrated. Paying
    // ElevenLabs to voice a script that can never publish is money spent on
    // nothing, and a quarantined variant with audio attached reads as ready.
    const approved = new Set<string>(persisted.approvedPundits);
    const selected = variants.filter((variant) => approved.has(variant.candidate.punditId));
    const recordings = await Promise.allSettled(
      selected.map((generated) =>
        producePunditStep({
          owner,
          dropId: persisted.dropId,
          coverageDate,
          revision: persisted.revision,
          variantId: variantIds.get(generated.candidate.punditId)!,
          generated,
          entities: prepared.entities,
        }),
      ),
    );
    const production: Awaited<ReturnType<typeof producePunditStep>>[] = [];
    for (const [index, result] of recordings.entries()) {
      const id = selected[index].candidate.punditId;
      if (
        result.status === "rejected" ||
        result.value?.punditId !== id ||
        typeof result.value.passed !== "boolean"
      ) {
        ledger.production[id] = "unconfirmed";
        continue;
      }
      ledger.production[id] = result.value.passed ? "passed" : "failed";
      production.push(result.value);
    }
    // Do not retry narration. A dropped response may follow a successful
    // commit. Resolve only the missing receipts with a read-only step.
    for (const { candidate } of selected) {
      const id = candidate.punditId;
      if (ledger.production[id] !== "unconfirmed") continue;
      const recovered = await confirmRecordingStep({
        dropId: persisted.dropId,
        revision: persisted.revision,
        variantId: variantIds.get(id)!,
        punditId: id,
        publicationRequested: requireConfirmation,
        coverageDate,
      });
      if (!recovered || recovered.punditId !== id) continue;
      ledger.production[id] = recovered.passed ? "recovered" : "failed";
      production.push(recovered);
    }
    if (production.length !== selected.length)
      throw new Error("Recording confirmation is missing.");
    const spend = modelSpend(ledger);

    const promise = await finalizeProducedDropStep({
      publicationRequested: input.mode === "publication",
      revision: persisted.revision,
      dropId: persisted.dropId,
      coverageDate,
      production,
    });
    const successfulVariants = production.filter((item) => item.passed).length;
    if (!promise.passed) {
      await completeRunStep({
        claimToken: run.claim_token,
        runId: run.id,
        coverageDate,
        mode: input.mode,
        status: "quarantined",
        matchId,
        dropId,
        successfulVariants,
        promiseChecks: { ...promise, spend },
        failure: "No variant survived production and the promise checks.",
      });
      return { dropId, matchId, published: false, promise };
    }

    // The automated run is complete. A human decision can only name a take
    // after these exact bytes exist and have been heard in full.
    if (input.mode === "publication") {
      await queueListeningReviewStep({
        claimToken: run.claim_token,
        runId: run.id,
        dropId,
        revision: persisted.revision,
        report: { ...promise, spend, revision: persisted.revision },
      });
      return { dropId, matchId, published: false, awaitingReview: true, promise };
    }
    await completeRunStep({
      claimToken: run.claim_token,
      runId: run.id,
      coverageDate,
      mode: input.mode,
      status: "passed",
      matchId,
      dropId,
      successfulVariants,
      promiseChecks: { ...promise, spend },
    });
    return {
      dropId,
      matchId,
      published: false,
      promise,
    };
  } catch (error) {
    const failure = error instanceof Error ? error.message : String(error);
    await completeRunStep({
      claimToken: run.claim_token,
      runId: run.id,
      coverageDate,
      mode: input.mode,
      status: "failed",
      matchId,
      dropId,
      successfulVariants: 0,
      promiseChecks: { passed: false, failure, revision, spend: modelSpend(ledger) },
      failure,
    });
    throw error;
  }
}
