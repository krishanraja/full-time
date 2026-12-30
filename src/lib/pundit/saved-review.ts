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
/** One name for each approved recording, so none can run twice. */
export const recordingRequestId = (scriptSha256: string, recording = 1) =>
  `manual:recorded-${scriptSha256}${recording > 1 ? `-${recording}` : ""}`;

/** A paid review that passed, but whose script could not then be saved or
 * recorded. It stands for exactly the same words, so they are not paid for twice.
 * Pass the recording number when Krish approved a further recording.
 * The caller reads the run for one day, which holds one match.
 * A refused review, another script or an unapproved further recording gives null. */
export function savedReview(
  run: ReviewedRun | undefined,
  scriptSha256: string,
  required: readonly string[],
  recording = 1,
) {
  const checks = run?.promise_checks?.editorialChecks;
  const costUsd = run?.promise_checks?.costUsd;
  if (
    !run ||
    run.request_id !==
      (recording > 1
        ? recordingRequestId(scriptSha256, recording - 1)
        : reviewRequestId(scriptSha256)) ||
    run.mode !== "publication" ||
    run.status !== "quarantined" ||
    (recording === 1 && run.draft_revision !== null) ||
    !Array.isArray(checks) ||
    typeof costUsd !== "number" ||
    !(costUsd >= 0) ||
    !checks.every((check) => check.passed === true) ||
    !required.every((name) => checks.some((check) => check.harness === name))
  )
    return null;
  return { checks, costUsd };
}
