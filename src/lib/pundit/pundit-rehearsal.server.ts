import { collectWriting, modelSpend, type ModelLedger } from "@/workflows/model-spend";
import { PUNDIT_IDS } from "./types";
import { measureModelStep, onStepMeter } from "./model-cost";
import { loadRightsClearedOriginalityCorpus } from "./research-originality.server";
import { requireWritingModels } from "./model-selection.server";
import { buildEvidencePack } from "./evidence";
import {
  generateMeasuredVariant,
  generateClaimLaboratory,
  type GeneratedPunditVariant,
} from "./pundit-generator.server";
import { persistEditorialRehearsal, recordDraftOutcome } from "./editorial-repository.server";
import { producePunditVariant } from "./variant-production.server";
import { runDropPromiseChecks } from "./promise-checks.server";
import { loadStructuredMatch } from "./structured-match.server";

async function mapLimit<T, R>(items: T[], limit: number, run: (item: T) => Promise<R>) {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  let stopped = false;
  const workers = await Promise.allSettled(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (!stopped && cursor < items.length) {
        const index = cursor++;
        try {
          results[index] = await run(items[index]);
        } catch (error) {
          stopped = true;
          throw error;
        }
      }
    }),
  );
  for (const worker of workers) if (worker.status === "rejected") throw worker.reason;
  return results;
}

type RehearsalOptions = {
  includeAudio: boolean;
  requireConfirmation?: boolean;
  claimToken?: string;
  ledger?: ModelLedger;
};

export async function runPrivatePunditRehearsal(
  matchId: string,
  options: RehearsalOptions & { includeAudio: true },
) {
  const startedAt = Date.now();
  const structured = await loadStructuredMatch(matchId, {
    forShow: true,
    requireConfirmation: options.requireConfirmation,
  });
  return rehearse(matchId, options, structured, startedAt);
}

// A text-only rehearsal still commissions the claim lab and writers. Reserve
// the same day as production, without recording a full audio rehearsal.
export async function runScriptRehearsal(matchId: string, requestId: string) {
  const startedAt = Date.now();
  const structured = await loadStructuredMatch(matchId, { forShow: true });
  const { claimRun, finishRun } = await import("./daily-orchestrator.server");
  const run = await claimRun({
    coverageDate: structured.coverageDate,
    mode: "editorial",
    requestId,
  });
  if (!run) return null;
  const owner = { runId: run.id, claimToken: run.claim_token, matchId };
  const ledger: ModelLedger = { editions: {}, production: {} };
  let result: Awaited<ReturnType<typeof rehearse>>;
  try {
    result = await rehearse(
      matchId,
      {
        includeAudio: false,
        claimToken: run.claim_token,
        ledger,
      },
      structured,
      startedAt,
    );
  } catch (error) {
    await finishRun({
      ...owner,
      status: "failed",
      failure: "Private script rehearsal failed.",
      promiseChecks: { passed: false, spend: modelSpend(ledger) },
    });
    throw error;
  }
  const passed = result.status === "narration_review";
  await finishRun({
    ...owner,
    status: passed ? "passed" : "quarantined",
    dropId: result.dropId,
    promiseChecks: { passed, revision: result.revision, spend: result.spend },
  });
  return result;
}

async function rehearse(
  matchId: string,
  options: RehearsalOptions,
  structured: Awaited<ReturnType<typeof loadStructuredMatch>>,
  startedAt: number,
) {
  const ledger: ModelLedger = options.ledger ?? { editions: {}, production: {} };
  const { input, entities, coverageDate } = structured;
  if (options.includeAudio) {
    const { requireRecordingPath } = await import("./preflight.server");
    await requireRecordingPath({ coverageDate, matchId }, options.requireConfirmation === true);
  } else {
    requireWritingModels();
    const { requireWritingSlot } = await import("./preflight.server");
    await requireWritingSlot(coverageDate, matchId);
  }
  const pack = buildEvidencePack(input);
  const originalityCorpus = await loadRightsClearedOriginalityCorpus();
  // The synchronous rehearsal is one step. Each edition also gets an individual
  // reading that excludes the shared claim laboratory and the other writers.
  const { result } = await onStepMeter(async () => {
    ledger.claim = null;
    const reading = await measureModelStep(() => generateClaimLaboratory(pack));
    ledger.claim = { costUsd: reading.costUsd, unpricedRequests: reading.unpricedRequests };
    if (reading.failed) throw new Error(reading.failure);
    const claims = reading.value;
    const replies = await Promise.allSettled(
      PUNDIT_IDS.map((punditId) =>
        generateMeasuredVariant({ punditId, pack, claims, originalityCorpus }),
      ),
    );
    const variants = collectWriting<GeneratedPunditVariant>(ledger, PUNDIT_IDS, replies);
    return { claims, variants, claimCostUsd: reading.costUsd };
  }, startedAt);
  const { claims, variants, claimCostUsd } = result;
  const persisted = await persistEditorialRehearsal({
    coverageDate,
    pack,
    claims,
    claimCostUsd,
    variants,
    publicationRequested: options.requireConfirmation === true,
    claimToken: options.claimToken,
  });
  if (!options.includeAudio || persisted.status !== "narration_review") {
    return {
      ...persisted,
      matchId,
      spend: modelSpend(ledger),
      promise: undefined,
      variants: variants.map((variant) => ({
        pundit: variant.candidate.punditId,
        status: variant.status,
        attempts: variant.attempts,
        failures: variant.results.filter((item) => !item.passed).map((item) => item.harness),
        production: undefined,
      })),
    };
  }

  const variantIdByPundit = new Map(
    persisted.variantIds.map((item) => [item.punditId, item.variantId]),
  );
  const eligible = variants.filter((item) =>
    persisted.approvedPundits.includes(item.candidate.punditId),
  );
  const production = await mapLimit(eligible, 3, async (generated) => {
    const id = generated.candidate.punditId;
    ledger.production[id] = "unconfirmed";
    const take = await producePunditVariant({
      dropId: persisted.dropId,
      coverageDate,
      revision: persisted.revision,
      variantId: variantIdByPundit.get(generated.candidate.punditId)!,
      generated,
      entities,
    });
    if (take.punditId !== id) throw new Error("Recording confirmation is missing.");
    ledger.production[id] = take.passed ? "passed" : "failed";
    return take;
  });
  const promise = production.some((item) => item.passed)
    ? await runDropPromiseChecks({
        dropId: persisted.dropId,
        revision: persisted.revision,
        coverageDate,
      })
    : {
        passed: false,
        checks: production.flatMap((item) =>
          item.passed
            ? []
            : [
                {
                  name: `${item.punditId}_production`,
                  passed: false,
                  detail: item.failures.join(" "),
                },
              ],
        ),
      };
  if (!options.requireConfirmation || !promise.passed)
    await recordDraftOutcome(persisted.dropId, persisted.revision, promise);
  return {
    ...persisted,
    matchId,
    status: promise.passed ? "approved" : "quarantined",
    promise,
    spend: modelSpend(ledger),
    variants: variants.map((variant) => ({
      pundit: variant.candidate.punditId,
      status: variant.status,
      attempts: variant.attempts,
      failures: variant.results.filter((item) => !item.passed).map((item) => item.harness),
      production: production.find((item) => item.punditId === variant.candidate.punditId),
    })),
  };
}
