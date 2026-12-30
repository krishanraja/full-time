/** One operator-approved review of a saved script, then its recording. Never
 * writes new prose, regenerates claims, weakens a gate or repeats a paid pass.
 * A recording that passes joins the listening queue like any daily show; it is
 * published only after Krish has heard it. */
import { readFile, writeFile } from "node:fs/promises";
import { resolve, relative } from "node:path";
import { createHash } from "node:crypto";
import { loadSealedEvidence } from "../src/lib/pundit/judge-calibration.server";
import { serviceRest } from "../src/lib/pundit/service-rest.server";
import { runHardGates, publicationDecision } from "../src/lib/pundit/harness";
import { measureModelStep } from "../src/lib/pundit/model-cost";
import { judgeCandidate } from "../src/lib/pundit/pundit-generator.server";
import {
  persistEditorialRehearsal,
  recordDraftOutcome,
} from "../src/lib/pundit/editorial-repository.server";
import { startEditorialStep } from "../src/lib/pundit/editorial-step.server";
import {
  REQUIRED_HARNESS_NAMES,
  runDropPromiseChecks,
} from "../src/lib/pundit/promise-checks.server";
import { compilePersonalityBaseline } from "../src/lib/pundit/personality/registry";
import {
  verifiedOriginality,
  unchangedOriginality,
} from "../src/lib/pundit/research-originality.server";
import { maxSourceSimilarity } from "../src/lib/pundit/research-originality";
import {
  claimRun,
  finishRun,
  queueListeningReview,
} from "../src/lib/pundit/daily-orchestrator.server";
import {
  savedReview,
  recordingRequestId,
  reviewRequestId,
  type ReviewedRun,
} from "../src/lib/pundit/saved-review";
import type { HarnessResult, PunditVariantCandidate } from "../src/lib/pundit/types";

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const root = resolve("scripts/editorial-recovery");
const file = resolve(root, process.env.RECOVERY_CANDIDATE ?? "");
if (relative(root, file).startsWith("..") || !file.endsWith(".json"))
  throw Error("Invalid recovery manifest path.");
const manifest = JSON.parse(await readFile(file, "utf8")) as {
  dropId: string;
  matchId: string;
  evidencePackId: string;
  /** 2 or more: record a reviewed script again. Such a run never pays for a review. */
  recording?: number;
  coverageDate: string;
  originalScriptSha256: string;
  /** The most this one review may spend on models. */
  reviewBudgetUsd: number;
  candidate: PunditVariantCandidate;
};
const { dropId, coverageDate, reviewBudgetUsd, recording = 1 } = manifest;
if (!Number.isSafeInteger(recording) || recording < 1 || recording > 5)
  throw Error("Invalid recording number.");
if (!(reviewBudgetUsd > 0 && reviewBudgetUsd <= 1))
  throw Error("The manifest needs a review budget of at most one dollar.");
const candidate: PunditVariantCandidate = {
  ...manifest.candidate,
  personalityBaseline: await compilePersonalityBaseline(manifest.candidate.punditId),
};
const base = process.env.FULL_TIME_URL?.replace(/\/$/, "");
if (
  base !== "https://fulltime.fm" ||
  process.env.SUPABASE_URL !== "https://hzadscrqmyilbisexvyz.supabase.co"
)
  throw Error("Recovery target mismatch.");
if (candidate.punditId !== "zen" || candidate.spokenScript.length * 3 > 20_000)
  throw Error("Outside single Reporter narration approval.");
const report: Record<string, unknown> = {
  dropId,
  matchId: manifest.matchId,
  punditId: candidate.punditId,
  approvedModelCapUsd: reviewBudgetUsd,
  published: false,
};
let savedRevision: string | undefined;
let runId: string | undefined;
let claimToken: string | undefined;
/** Null means a call was made and its charge is not known, never zero. */
function spend() {
  const totalUsd = (report.costUsd as number | undefined) ?? null;
  return { totalUsd, knownUsd: totalUsd ?? 0, claimCostUsd: 0, byPundit: { zen: totalUsd } };
}
async function runtime(path: string, body?: unknown, accept: number[] = []) {
  const response = await fetch(base + path, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      Authorization: `Bearer ${process.env.CRON_SECRET}`,
      "Content-Type": "application/json",
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    redirect: "error",
    signal: AbortSignal.timeout(780_000),
  });
  const result = await response.json();
  if (!response.ok && !accept.includes(response.status))
    throw Error(`Runtime operation failed (${response.status}).`);
  return result;
}
try {
  const drops = await serviceRest<Array<{ status: string; generation_cost_usd: number }>>(
    `daily_drops?id=eq.${dropId}&select=status,generation_cost_usd`,
  );
  if (drops.length !== 1 || drops[0].status !== "quarantined")
    throw Error("Only the reviewed quarantined drop may be recovered.");
  const stored = await serviceRest<Array<{ id: string; display_script: string; status: string }>>(
    `pundit_variants?drop_id=eq.${dropId}&pundit_id=eq.zen&select=id,display_script,status`,
  );
  if (
    stored.length !== 1 ||
    stored[0].status !== "quarantined" ||
    hash(stored[0].display_script) !== manifest.originalScriptSha256
  )
    throw Error("Saved script changed since review.");
  // "Ready" needs all six voices, and the route answers 409 without them. A
  // nightly run asks whether it can start with the voices it has; so does this.
  const preflight = await runtime(
    `/api/internal/preflight?date=${coverageDate}&matchId=${manifest.matchId}`,
    undefined,
    [409],
  );
  if (
    preflight.canStart !== true ||
    preflight.mode !== "publication" ||
    !preflight.punditsWithSelectedVoice?.includes("zen")
  )
    throw Error(`Production preflight is not ready. ${preflight.blockers?.join(" ") ?? ""}`);
  const { pack, claims } = await loadSealedEvidence(dropId, manifest.evidencePackId);
  if (pack.id !== manifest.evidencePackId || !claims.length)
    throw Error("The sealed evidence or its claims are missing.");
  if (pack.matchId !== manifest.matchId) throw Error("Sealed match mismatch.");
  const { spans: originalitySources, version: originalityVersion } = await verifiedOriginality();
  const hard = runHardGates({
    candidate,
    pack,
    claims,
    originalitySources,
    originalitySimilarity: maxSourceSimilarity(candidate.displayScript, originalitySources),
  });
  report.hardChecks = hard;
  if (hard.some((item) => !item.passed)) throw Error("Free publication gates refused the repair.");
  // Claiming the day clears the last receipt, so read a saved review first.
  const scriptSha256 = hash(candidate.displayScript);
  const freeChecks = new Set<string>(hard.map((item) => item.harness));
  const [lastRun] = await serviceRest<ReviewedRun[]>(
    `editorial_runs?coverage_date=eq.${coverageDate}&mode=eq.publication&select=request_id,mode,status,draft_revision,promise_checks&limit=1`,
  );
  const reviewed = savedReview(
    lastRun,
    scriptSha256,
    REQUIRED_HARNESS_NAMES.filter((name) => !freeChecks.has(name)),
    recording,
  );
  report.reusedReview = reviewed !== null;
  if (recording > 1 && !reviewed)
    throw Error("A further recording needs the passing review of the same words.");
  // The day lock excludes other writers. This request name comes from the exact
  // words, so the database refuses a second paid review of the same script.
  const run = await claimRun({
    coverageDate,
    mode: "publication",
    requestId: reviewed
      ? recordingRequestId(scriptSha256, recording)
      : reviewRequestId(scriptSha256),
  });
  if (!run) throw Error("Recovery was not claimed.");
  runId = run.id;
  claimToken = run.claim_token;
  // A previous writer could have finished between preflight and our claim.
  const [current] = await serviceRest<{ display_script: string }[]>(
    `pundit_variants?id=eq.${stored[0].id}&status=eq.quarantined&daily_drops.status=eq.quarantined&select=display_script,daily_drops!inner(status)`,
  );
  if (!current || hash(current.display_script) !== manifest.originalScriptSha256)
    throw Error("The reviewed script changed before recovery.");
  await unchangedOriginality(originalityVersion);
  // The database accepts a recording only after the claims and writing steps
  // are logged. Both are reused here, so logging them costs nothing.
  const owner = { runId, claimToken, mode: "publication" as const };
  await startEditorialStep(owner, coverageDate, "claims");
  await startEditorialStep(owner, coverageDate, "write:zen");
  let review = reviewed;
  if (reviewed) report.costUsd = 0;
  else {
    // The approved amount is set aside before each call, so it cannot be passed.
    const judged = await measureModelStep(
      () => judgeCandidate({ candidate, pack, claims }),
      Date.now(),
      reviewBudgetUsd,
    );
    if (!judged.failed || !judged.unpricedRequests) report.costUsd = judged.costUsd;
    if (judged.failed) throw Error(judged.failure);
    review = { checks: judged.value, costUsd: judged.costUsd };
  }
  if (!review) throw Error("No editorial review is available.");
  report.editorialChecks = review.checks;
  const results = [...hard, ...review.checks];
  if (!publicationDecision(results).publishable)
    throw Error("Independent editorial checks refused the repair.");
  const prior = await serviceRest<Array<{ attempt: number; result: HarnessResult }>>(
    `harness_runs?variant_id=eq.${stored[0].id}&select=attempt,result&order=attempt.asc`,
  );
  const attempts = [...new Set(prior.map((row) => row.attempt))];
  const attempt = Math.max(0, ...attempts) + 1;
  const persisted = await persistEditorialRehearsal({
    originalityVersion,
    claimToken,
    publicationRequested: true,
    sealedPackId: pack.id,
    coverageDate,
    pack,
    claims,
    variants: [
      {
        candidate,
        status: "approved",
        attempts: attempt,
        costUsd: Number(drops[0].generation_cost_usd ?? 0) + review.costUsd,
        results,
        attemptResults: [
          ...attempts.map((value) => ({
            attempt: value,
            results: prior.filter((row) => row.attempt === value).map((row) => row.result),
          })),
          { attempt, results },
        ],
      },
    ],
  });
  if (persisted.dropId !== dropId || persisted.approvedPundits.join() !== "zen")
    throw Error("Recovery persistence mismatch.");
  const { revision } = persisted;
  savedRevision = revision;
  const variantId = persisted.variantIds[0].variantId;
  report.variantId = variantId;
  report.revision = revision;
  await startEditorialStep(owner, coverageDate, "record:zen", revision);
  report.production = await runtime("/api/internal/produce-variant", { variantId });
  if (!(report.production as { passed: boolean }).passed)
    throw Error("Audio production refused the edition.");
  const promise = await runDropPromiseChecks({ dropId, revision, coverageDate });
  report.promise = promise;
  if (!promise.passed) throw Error("The finished edition did not pass the promise checks.");
  await queueListeningReview({
    claimToken,
    runId,
    dropId,
    revision,
    report: { ...promise, spend: spend(), revision },
  });
  report.awaitingListeningReview = true;
} catch (error) {
  report.failure = error instanceof Error ? error.message : "Recovery failed closed.";
  if (savedRevision)
    await recordDraftOutcome(dropId, savedRevision, {
      passed: false,
      checks: [{ name: "zen_withheld", passed: true, detail: report.failure }],
    });
  if (runId && claimToken)
    await finishRun({
      claimToken,
      runId,
      status: "quarantined",
      matchId: manifest.matchId,
      promiseChecks: { passed: false, ...report, spend: spend() },
      failure: String(report.failure),
    });
  process.exitCode = 1;
} finally {
  await writeFile("recovery-report.json", JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify(report));
}
