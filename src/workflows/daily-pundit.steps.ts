import { getStepMetadata } from "workflow";
import type { EditorialOwner } from "@/lib/pundit/editorial-step.server";
import type { GeneratedPunditVariant } from "@/lib/pundit/pundit-generator.server";
import type { PunditId } from "@/lib/pundit/types";

type DailyRunMode = "full_rehearsal" | "publication";

function assertCoverageDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error("Coverage date must be YYYY-MM-DD.");
  return value;
}

// A missing share must stop the step, never leave it unlimited.
function requiredLimit(limitUsd: unknown): number {
  if (typeof limitUsd !== "number" || !Number.isFinite(limitUsd) || limitUsd <= 0)
    throw new Error("The run has no model spending left for this step.");
  return limitUsd;
}

export async function claimEditorialRunStep(input: {
  coverageDate: string;
  mode: DailyRunMode;
  runToken?: string;
}) {
  "use step";
  const { claimRun } = await import("@/lib/pundit/daily-orchestrator.server");
  return claimRun({
    coverageDate: assertCoverageDate(input.coverageDate),
    mode: input.mode,
    requestId: input.runToken ?? getStepMetadata().stepId,
  });
}

export async function selectFeatureMatchStep(coverageDate: string, requireConfirmation = true) {
  "use step";
  const { selectFeatureMatch } = await import("@/lib/pundit/daily-orchestrator.server");
  return selectFeatureMatch(assertCoverageDate(coverageDate), requireConfirmation);
}

export async function prepareEditorialStep(
  matchId: string,
  requestedCoverageDate: string,
  owner: EditorialOwner,
  pundits: PunditId[] | undefined,
  limitUsd: number,
) {
  "use step";
  const startedAt = Date.now();
  const share = requiredLimit(limitUsd);
  const { EditorialInputError } = await import("@/lib/pundit/show-eligibility");
  const ready = await loadInputs(
    matchId,
    requestedCoverageDate,
    owner?.mode === "publication",
    pundits,
  ).catch((error: unknown) => ({
    failed: true as const,
    failure:
      error instanceof EditorialInputError
        ? error.message
        : "Match preparation failed before model work.",
    costUsd: 0,
    unpricedRequests: 0,
  }));
  if ("failed" in ready) return ready;

  const [{ generateClaimLaboratory }, { measureModelStep }, { startEditorialStep }] =
    await Promise.all([
      import("@/lib/pundit/pundit-generator.server"),
      import("@/lib/pundit/model-cost"),
      import("@/lib/pundit/editorial-step.server"),
    ]);
  await startEditorialStep(owner, requestedCoverageDate, "claims");
  const reading = await measureModelStep(
    () => generateClaimLaboratory(ready.pack),
    startedAt,
    share,
  );
  if (reading.failed) return reading;
  return { ...ready, claimCostUsd: reading.costUsd, claims: reading.value };
}
prepareEditorialStep.maxRetries = 0;

// Keep the free checks separate. A specific block before generation has a
// known zero cost. An interrupted step without a reply remains unconfirmed.
async function loadInputs(
  matchId: string,
  requestedCoverageDate: string,
  requireConfirmation: boolean,
  pundits?: PunditId[],
) {
  const [
    { loadStructuredMatch },
    { buildEvidencePack },
    { EditorialInputError },
    { verifiedOriginality },
    { loadRecentlyPublishedLines },
  ] = await Promise.all([
    import("@/lib/pundit/structured-match.server"),
    import("@/lib/pundit/evidence"),
    import("@/lib/pundit/show-eligibility"),
    import("@/lib/pundit/research-originality.server"),
    import("@/lib/pundit/self-originality.server"),
  ]);
  const structured = await loadStructuredMatch(matchId, { forShow: true, requireConfirmation });
  if (structured.coverageDate !== requestedCoverageDate) {
    throw new EditorialInputError(
      `Selected match belongs to ${structured.coverageDate}, not ${requestedCoverageDate}.`,
    );
  }
  const { requireRecordingPath } = await import("@/lib/pundit/preflight.server");
  const clearedPundits = await requireRecordingPath(
    { coverageDate: requestedCoverageDate, matchId, punditIds: pundits },
    requireConfirmation,
  );
  const pack = buildEvidencePack(structured.input);
  const [originality, recentLines] = await Promise.all([
    verifiedOriginality(),
    // What this product published in the last fortnight. The corpus above asks
    // whether a script is too close to someone else's writing; this asks
    // whether it is too close to ours, which nothing has ever asked.
    loadRecentlyPublishedLines(structured.coverageDate),
  ]);
  return {
    clearedPundits,
    coverageDate: structured.coverageDate,
    entities: structured.entities,
    pack,
    originalityVersion: originality.version,
    recentLines,
  };
}
type Prepared = Exclude<Awaited<ReturnType<typeof prepareEditorialStep>>, { failed: true }>;

export async function generatePunditStep(input: {
  owner: EditorialOwner;
  punditId: PunditId;
  pack: Prepared["pack"];
  claims: Prepared["claims"];
  originalityVersion: string;
  /** Everything the product published in the last fortnight, for every
   *  pundit. Narrowed to this one inside the step. */
  recentLines?: Prepared["recentLines"];
  coverageDate: string;
  /** Fewer repair rounds than the environment allows, for a diagnostic run. */
  maxAttempts?: number;
  /** This edition's share of the run's model limit. */
  limitUsd: number;
}) {
  "use step";
  const startedAt = Date.now();
  const { owner, originalityVersion, limitUsd, ...writing } = input;
  const share = requiredLimit(limitUsd);
  // Never put private comparison text in the queue. Each worker confirms
  // the same reviewed wording and current rights before spending.
  const { unchangedOriginality } = await import("@/lib/pundit/research-originality.server");
  const originalityCorpus = await unchangedOriginality(originalityVersion).catch(() => null);
  if (!originalityCorpus) {
    return {
      failed: true as const,
      failure: "Originality references changed or could not be verified.",
      costUsd: 0,
      unpricedRequests: 0,
    };
  }
  const [{ generateMeasuredVariant }, { linesToAvoid }, { startEditorialStep }] = await Promise.all(
    [
      import("@/lib/pundit/pundit-generator.server"),
      import("@/lib/pundit/self-originality"),
      import("@/lib/pundit/editorial-step.server"),
    ],
  );
  // Only this pundit's own lines. A persona is supposed to sound like itself,
  // so holding one pundit to another's phrasing would punish it for having a
  // voice.
  const recentlyUsedLines =
    input.recentLines?.length && input.coverageDate
      ? linesToAvoid(input.punditId, input.recentLines, input.coverageDate)
      : undefined;
  await startEditorialStep(owner, input.coverageDate, `write:${input.punditId}`);
  return generateMeasuredVariant(
    { ...writing, recentlyUsedLines, originalityCorpus },
    startedAt,
    share,
  );
}
generatePunditStep.maxRetries = 0;

export async function persistEditorialStep(input: {
  claimToken: string;
  publicationRequested: boolean;
  coverageDate: string;
  prepared: Prepared;
  variants: GeneratedPunditVariant[];
}) {
  "use step";
  const [{ persistEditorialRehearsal }, { convergentVariants }] = await Promise.all([
    import("@/lib/pundit/editorial-repository.server"),
    import("@/lib/pundit/self-originality"),
  ]);

  // Six pundits share one evidence pack and one claim set and have never been
  // compared to each other. On 2026-09-04 the claim laboratory returned
  // thirty-five claims holding about ten ideas, all six built the same
  // argument and five were failed for a truism - and the only record of it was
  // five separate insight failures that each looked like one writer's problem.
  //
  // Reported, never failed. Convergence is a fact about the shared input, so
  // the fix is upstream in the claim laboratory and refusing the writers would
  // be blaming them for what they were given.
  const echoes = convergentVariants(
    input.variants.map((variant) => ({
      punditId: variant.candidate.punditId,
      text: variant.candidate.thesis.judgment,
    })),
  );
  if (echoes.length) {
    console.error(
      JSON.stringify({
        level: "error",
        message: "pundits_converged",
        coverageDate: input.coverageDate,
        pairs: echoes.map((echo) => `${echo.left}/${echo.right}`),
        worst: echoes[0].similarity,
        hint: "Read the claim set before touching a prompt.",
      }),
    );
  }

  return persistEditorialRehearsal({
    originalityVersion: input.prepared.originalityVersion,
    coverageDate: input.coverageDate,
    pack: input.prepared.pack,
    claims: input.prepared.claims,
    claimCostUsd: input.prepared.claimCostUsd,
    variants: input.variants,
    publicationRequested: input.publicationRequested,
    claimToken: input.claimToken,
  });
}

type ProducedVariant = {
  punditId: PunditId;
  passed: boolean;
  failures?: readonly string[];
};

/** Production runs in the Nitro server function, which is the only runtime
 *  that ships sharp and the ffmpeg binary. The step bundle calls it over HTTP
 *  with the cron bearer instead of importing the native modules itself. */
export async function producePunditStep(input: {
  owner: EditorialOwner;
  dropId: string;
  coverageDate: string;
  variantId: string;
  revision: string;
  generated: GeneratedPunditVariant;
  entities: string[];
}): Promise<ProducedVariant> {
  "use step";
  const base = (process.env.APP_URL ?? "https://fulltime.fm").replace(/\/$/, "");
  const secret = process.env.CRON_SECRET;
  if (!secret) throw new Error("CRON_SECRET is required to call variant production.");
  const { owner, ...recording } = input;
  const { startEditorialStep } = await import("@/lib/pundit/editorial-step.server");
  const punditId = input.generated.candidate.punditId;
  await startEditorialStep(owner, input.coverageDate, `record:${punditId}`, input.revision);
  const response = await fetch(`${base}/api/internal/produce-variant`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${secret}` },
    body: JSON.stringify(recording),
    signal: AbortSignal.timeout(800_000),
    redirect: "error",
  });
  // An explicit refusal can be reported. A gateway failure or an unknown
  // response leaves the take unconfirmed until we check the saved revision.
  if ([400, 401, 403, 404, 409, 422].includes(response.status)) {
    await response.body?.cancel();
    return {
      punditId,
      passed: false,
      failures: [`Recording request refused (HTTP ${response.status}).`],
    };
  }
  const { readJsonObject } = await import("@/lib/api/json-response.server");
  const problem = "Invalid production receipt.";
  const reply = await readJsonObject(response, 64 * 1024, problem);
  if (reply.punditId !== punditId || typeof reply.passed !== "boolean") throw new Error(problem);
  return reply.passed
    ? { punditId, passed: true }
    : { punditId, passed: false, failures: ["Recording did not pass. Check the private edition."] };
}
producePunditStep.maxRetries = 0;

// This step can safely retry a database read. It has no speech or model calls.
// The normal checks still verify the asset digests and final harness results.
export async function confirmRecordingStep(input: {
  coverageDate: string;
  dropId: string;
  revision: string;
  variantId: string;
  punditId: PunditId;
  publicationRequested: boolean;
}): Promise<ProducedVariant | null> {
  "use step";
  const { readProductionRecord } = await import("@/lib/pundit/variant-rehydrate.server");
  const { stored, parent, editorialPassed } = await readProductionRecord(input.variantId);
  if (
    parent.coverage_date !== input.coverageDate ||
    parent.status !== "narration_review" ||
    parent.publication_requested !== input.publicationRequested ||
    parent.editorial_revision !== input.revision ||
    stored.id !== input.variantId ||
    stored.drop_id !== input.dropId ||
    stored.pundit_id !== input.punditId ||
    stored.editorial_revision !== input.revision ||
    !stored.production_token
  )
    return null;
  const { punditId } = input;
  if (stored.status === "quarantined" && stored.audio_quality?.passed === false)
    return { punditId, passed: false, failures: ["The recording was quarantined."] };
  if (
    stored.status !== "approved" ||
    !editorialPassed ||
    !stored.script_identity_verified ||
    !stored.audio_url ||
    !stored.share_image_url ||
    stored.audio_quality?.passed !== true ||
    stored.audio_quality.revision !== input.revision
  )
    return null;
  return { punditId, passed: true };
}

export async function quarantineEditorialDropStep(
  dropId: string,
  revision: string,
  reason: string,
) {
  "use step";
  const { recordDraftOutcome } = await import("@/lib/pundit/editorial-repository.server");
  const promise = {
    passed: false,
    checks: [{ name: "editorial", passed: false, detail: reason }],
  };
  await recordDraftOutcome(dropId, revision, promise);
  return promise;
}

export async function finalizeProducedDropStep(input: {
  publicationRequested: boolean;
  revision: string;
  dropId: string;
  coverageDate: string;
  production: Array<{ punditId: PunditId; passed: boolean; failures?: readonly string[] }>;
}) {
  "use step";
  const [{ runDropPromiseChecks }, { recordDraftOutcome }] = await Promise.all([
    import("@/lib/pundit/promise-checks.server"),
    import("@/lib/pundit/editorial-repository.server"),
  ]);
  // A production failure withholds that pundit, not the show. The promise
  // checks read the database rather than this list, so a variant whose audio
  // never landed simply is not publishable, and the reason is recorded here.
  const failures = input.production.flatMap((item) =>
    item.passed
      ? []
      : [
          {
            name: `${item.punditId}_withheld`,
            passed: true,
            detail: `Withheld from this drop: ${item.failures?.join(" ") ?? "production failed closed"}.`,
          },
        ],
  );
  const promise = input.production.some((item) => item.passed)
    ? await runDropPromiseChecks({
        dropId: input.dropId,
        revision: input.revision,
        coverageDate: input.coverageDate,
      })
    : { passed: false, checks: [] };
  promise.checks = [...promise.checks, ...failures];
  if (!input.publicationRequested || !promise.passed)
    await recordDraftOutcome(input.dropId, input.revision, promise);
  return promise;
}

export async function queueListeningReviewStep(
  input: import("@/lib/pundit/daily-orchestrator.server").ListeningReviewInput,
) {
  "use step";
  const { queueListeningReview } = await import("@/lib/pundit/daily-orchestrator.server");
  return queueListeningReview(input);
}

export async function completeRunStep(input: {
  claimToken: string;
  runId: string;
  coverageDate: string;
  mode: DailyRunMode;
  status: "passed" | "quarantined" | "failed";
  matchId?: string;
  dropId?: string;
  successfulVariants: number;
  promiseChecks?: unknown;
  failure?: string;
}) {
  "use step";
  const { finishRun } = await import("@/lib/pundit/daily-orchestrator.server");
  await finishRun(input);
}
