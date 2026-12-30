import type { HarnessResult } from "./types";

export type ReviewedRun = {
  request_id: string | null;
  mode: string;
  status: string;
  draft_revision: string | null;
  promise_checks: {
    costUsd?: number;
    editorialChecks?: HarnessResult[];
  } | null;
};

export const reviewRequestId = (scriptSha256: string) => `manual:recovery-${scriptSha256}`;

/** A paid review that passed, but whose script could not then be saved. It may
 * be used once more for exactly the same words, so they are not paid for twice.
 * The caller reads the run for one day, which holds one match.
 * A refused review, another script or a run that saved its script gives null. */
export function savedReview(
  run: ReviewedRun | undefined,
  scriptSha256: string,
  required: readonly string[],
) {
  const checks = run?.promise_checks?.editorialChecks;
  const costUsd = run?.promise_checks?.costUsd;
  if (
    !run ||
    run.request_id !== reviewRequestId(scriptSha256) ||
    run.mode !== "publication" ||
    run.status !== "quarantined" ||
    run.draft_revision !== null ||
    !Array.isArray(checks) ||
    typeof costUsd !== "number" ||
    !(costUsd > 0) ||
    !checks.every((check) => check.passed === true) ||
    !required.every((name) => checks.some((check) => check.harness === name))
  )
    return null;
  return { checks, costUsd };
}
