import { onStepMeter } from "./model-cost";
import { loadRightsClearedOriginalityCorpus } from "./research-originality.server";
import { requireWritingModels } from "./model-selection.server";
import { buildEvidencePack } from "./evidence";
import { generateAllPundits, generateClaimLaboratory } from "./pundit-generator.server";
import { persistEditorialRehearsal, recordDraftOutcome } from "./editorial-repository.server";
import { producePunditVariant } from "./variant-production.server";
import { runDropPromiseChecks } from "./promise-checks.server";
import { loadStructuredMatch } from "./structured-match.server";

async function mapLimit<T, R>(items: T[], limit: number, run: (item: T) => Promise<R>) {
  const results: R[] = new Array(items.length);
  let cursor = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (cursor < items.length) {
        const index = cursor++;
        results[index] = await run(items[index]);
      }
    }),
  );
  return results;
}

export async function runPrivatePunditRehearsal(
  matchId: string,
  options: { includeAudio?: boolean; requireConfirmation?: boolean; claimToken?: string } = {},
) {
  const startedAt = Date.now();
  const { input, entities, coverageDate } = await loadStructuredMatch(matchId, {
    forShow: true,
    requireConfirmation: options.requireConfirmation,
  });
  if (options.includeAudio) {
    const { requireRecordingPath } = await import("./preflight.server");
    await requireRecordingPath({ coverageDate, matchId }, options.requireConfirmation === true);
  } else {
    requireWritingModels();
  }
  const pack = buildEvidencePack(input);
  const originalityCorpus = await loadRightsClearedOriginalityCorpus();
  // The synchronous rehearsal is one step. Each edition also gets an individual
  // reading that excludes the shared claim laboratory and the other writers.
  const { result } = await onStepMeter(async () => {
    const claims = await generateClaimLaboratory(pack);
    const variants = await generateAllPundits({ pack, claims, originalityCorpus });
    return { claims, variants };
  }, startedAt);
  const { claims, variants } = result;
  const persisted = await persistEditorialRehearsal({
    coverageDate,
    pack,
    claims,
    variants,
    publicationRequested: options.requireConfirmation === true,
    claimToken: options.claimToken,
  });
  if (!options.includeAudio || persisted.status !== "narration_review") {
    return {
      ...persisted,
      matchId,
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
  const production = await mapLimit(variants, 3, (generated) =>
    producePunditVariant({
      dropId: persisted.dropId,
      coverageDate,
      revision: persisted.revision,
      variantId: variantIdByPundit.get(generated.candidate.punditId)!,
      generated,
      entities,
    }),
  );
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
    variants: variants.map((variant) => ({
      pundit: variant.candidate.punditId,
      status: variant.status,
      attempts: variant.attempts,
      failures: variant.results.filter((item) => !item.passed).map((item) => item.harness),
      production: production.find((item) => item.punditId === variant.candidate.punditId),
    })),
  };
}
